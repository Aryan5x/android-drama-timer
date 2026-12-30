import { Redis } from "@upstash/redis";
import { isValidIST, parseIST } from "./time";

// Reads standard Upstash/Vercel KV env vars. Works whether the DB was
// provisioned via Vercel's Upstash integration (KV_REST_API_*) or a
// standalone Upstash account (UPSTASH_REDIS_REST_*).
// A URL only works with the token from the same pair, so they are never mixed.
const credentials = [
  [process.env.KV_REST_API_URL, process.env.KV_REST_API_TOKEN],
  [process.env.UPSTASH_REDIS_REST_URL, process.env.UPSTASH_REDIS_REST_TOKEN],
];
const [url, token] = credentials.find(([url, token]) => url && token) ?? [];
// If anything is filled in, Redis was meant to be used.
const wantsRedis = credentials.flat().some(Boolean);

// Without a limit, a Redis that never replies would stall every request.
const REDIS_TIMEOUT_MS = 5000;

function createRedis(options) {
  if (!url || !token) return null;
  try {
    return new Redis({
      url,
      token,
      signal: () => AbortSignal.timeout(REDIS_TIMEOUT_MS),
      ...options,
    });
  } catch (err) {
    console.error("Redis is misconfigured:", err);
    return null;
  }
}

export const redis = createRedis();

// Returns saved values as the exact text in Redis instead of parsing them, so
// that text can be compared later to see whether anything has changed.
const rawRedis = redis && createRedis({ automaticDeserialization: false });

const DRAMA_KEY =
  process.env.VERCEL_ENV === "production"
    ? "drama:latest"
    : `drama:preview:${
        process.env.VERCEL_GIT_PULL_REQUEST_ID
          ? `pr-${process.env.VERCEL_GIT_PULL_REQUEST_ID}`
          : process.env.VERCEL_GIT_COMMIT_REF || "local"
      }`;

// Saves the new value only if the old one is still what we read. Redis runs a
// script as a single step, so nothing can change in between.
const SAVE_IF_UNCHANGED = `
if (redis.call("GET", KEYS[1]) or "") ~= ARGV[1] then return 0 end
redis.call("SET", KEYS[1], ARGV[2])
return 1
`;
const MAX_SAVE_ATTEMPTS = 5;

// Thrown when a drama matches two saved entries, so it is unclear which one
// to correct.
export class DramaConflictError extends Error {}

export function isValidSourceUrl(value) {
  if (typeof value !== "string") return false;

  try {
    const url = new URL(value.trim());

    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      url.hostname.length > 0
    );
  } catch {
    return false;
  }
}


const DEFAULT_DRAMA = {
  dramaNumber: 1,
  lastDramaDateIST: "2026-07-10 00:00:00",
  // This is a placeholder, not a logged drama, so it has no history.
  history: [],
};

function isValidDrama(value) {
  return (
    Number.isFinite(value?.dramaNumber) &&
    typeof value.lastDramaDateIST === "string" &&
    isValidIST(value.lastDramaDateIST.trim())
  );
}

// Keeps only the known fields. A bad source link is dropped on its own, so
// the rest still shows.
function toEntry({ dramaNumber, lastDramaDateIST, sourceUrl }) {
  const entry = { dramaNumber, lastDramaDateIST };
  return isValidSourceUrl(sourceUrl) ? { ...entry, sourceUrl } : entry;
}

// Every usable drama in the saved value, newest first. Values saved before
// history existed have no `history`, and broken entries are skipped.
function savedEntries(data) {
  const older = Array.isArray(data?.history) ? data.history : [];
  return [data, ...older].filter(isValidDrama).map(toEntry).sort(newestFirst);
}

function newestFirst(a, b) {
  return parseIST(b.lastDramaDateIST) - parseIST(a.lastDramaDateIST);
}

// Turns entries (newest first) into the latest drama plus the full history.
// `brokenStreakMs` is the calm that each drama ended. The oldest one has
// nothing before it to measure from, so it gets null.
function withHistory(entries) {
  const history = entries.map((entry, i) => {
    const previous = entries[i + 1];
    return {
      ...entry,
      brokenStreakMs: previous
        ? parseIST(entry.lastDramaDateIST) - parseIST(previous.lastDramaDateIST)
        : null,
    };
  });
  return { ...entries[0], history };
}

// The highest number logged so far. The latest drama does not always have it,
// because an older drama can be added later with a higher number.
export function getTotalDramas({ dramaNumber, history }) {
  return Math.max(dramaNumber, ...history.map((drama) => drama.dramaNumber));
}

// Every drama before the latest one. The timer already shows the latest, so it
// is not a past drama yet.
export function getPastDramas({ history }) {
  return history.slice(1);
}

// Like getDrama(), but throws when Redis cannot be reached.
export async function readDrama() {
  if (!redis) {
    if (wantsRedis) {
      throw new Error("Redis is misconfigured. Check the URL and the token.");
    }
    // No DB configured yet — fall back to a sane default so the site
    // still renders instead of crashing.
    return DEFAULT_DRAMA;
  }
  const data = await redis.get(DRAMA_KEY);
  if (!data) {
    return DEFAULT_DRAMA;
  }
  const entries = savedEntries(data);
  if (entries.length === 0) {
    console.error("Stored drama data is malformed, using the default.");
    return DEFAULT_DRAMA;
  }
  return withHistory(entries);
}

export async function getDrama() {
  try {
    return await readDrama();
  } catch (err) {
    console.error("Could not read from Redis:", err);
    return DEFAULT_DRAMA;
  }
}

// Logs a drama and keeps the earlier ones. The newest date is always the
// latest drama, so an older drama can be added without resetting the timer.
// Posting a number or a date that is already saved corrects that entry. If
// they belong to two different entries, nothing is saved.
export async function setDrama({ dramaNumber, lastDramaDateIST, sourceUrl }) {
  if (!redis) {
    throw new Error("Redis is not configured. Set KV_REST_API_URL and KV_REST_API_TOKEN.");
  }
  const drama = toEntry({ dramaNumber, lastDramaDateIST, sourceUrl });

  // Another request may save while this one is working. When that happens,
  // start again from the new data so neither drama is lost.
  for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt++) {
    // If this read fails, it throws before the write, so a Redis hiccup can
    // never replace the saved history with an empty one.
    const before = (await rawRedis.get(DRAMA_KEY)) ?? "";
    const entries = mergeDrama(savedEntries(parseSaved(before)), drama);

    const [latest, ...history] = entries;
    const after = JSON.stringify({ ...latest, history });
    const saved = await rawRedis.eval(SAVE_IF_UNCHANGED, [DRAMA_KEY], [before, after]);
    if (saved === 1) return withHistory(entries);
  }
  throw new Error("The saved dramas kept changing, so nothing was saved.");
}

function parseSaved(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// Adds a drama to the saved entries, or replaces the one it corrects.
function mergeDrama(entries, drama) {
  const time = parseIST(drama.lastDramaDateIST);
  const isSame = (entry) =>
    entry.dramaNumber === drama.dramaNumber ||
    parseIST(entry.lastDramaDateIST) === time;

  if (entries.filter(isSame).length > 1) {
    throw new DramaConflictError(
      `Drama #${drama.dramaNumber} is already saved with another date, and ` +
        `${drama.lastDramaDateIST} already belongs to another drama. ` +
        "Change the number or the date."
    );
  }
  return [drama, ...entries.filter((entry) => !isSame(entry))].sort(newestFirst);
}
