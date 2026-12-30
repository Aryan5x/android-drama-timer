import { NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import {
  readDrama,
  setDrama,
  DramaConflictError,
  isValidSourceUrl,
  redis,
} from "../../lib/drama";
import { getElapsed, isValidIST } from "../../lib/time";

const MAX_FAILURES = 5;
const WINDOW_SECONDS = 60;

function safeEqual(a, b) {
  const hash = (value) => createHash("sha256").update(value).digest();
  return timingSafeEqual(hash(a), hash(b));
}

export const dynamic = "force-dynamic";

// GET: returns the latest drama, how long the current streak has lasted, and
// every logged drama, newest first.
export async function GET() {
  try {
    const { history, ...latest } = await readDrama();
    return NextResponse.json({
      ...latest,
      currentStreakMs: getElapsed(latest.lastDramaDateIST).totalMs,
      history,
    });
  } catch (err) {
    console.error("Could not read from Redis:", err);
    return NextResponse.json(
      { error: "Storage is unreachable." },
      { status: 503 }
    );
  }
}

// POST: logs a drama, or corrects one that has the same number or date.
// Requires a matching secret token.
//
// Example:
// curl -X POST https://your-site.vercel.app/api/drama \
//   -H "Content-Type: application/json" \
//   -H "Authorization: Bearer YOUR_SECRET" \
//   -d '{"dramaNumber": 2, "lastDramaDateIST": "2026-07-15 20:02:00"}'
async function updateDrama(request) {
  // Failed attempts are counted in Redis. Without it there is no limit to
  // enforce, so refuse the request instead of checking secrets unprotected.
  if (!redis) {
    console.error("Redis is not set up correctly, so POST /api/drama is disabled.");
    return NextResponse.json({ error: "Service unavailable." }, { status: 503 });
  }

  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
  const failKey = `drama:authfail:${ip}`;

  const expectedSecret = process.env.DRAMA_ADMIN_SECRET;
  const authHeader = request.headers.get("authorization") || "";
  const providedSecret = authHeader.replace(/^Bearer\s+/i, "").trim();

  if (!expectedSecret || !safeEqual(providedSecret, expectedSecret)) {
    if (!expectedSecret) console.error("DRAMA_ADMIN_SECRET is not set.");
    // INCR is atomic, so parallel guesses each get their own number and
    // cannot all slip under the limit.
    const [, failures] = await redis
      .multi()
      .set(failKey, 0, { nx: true, ex: WINDOW_SECONDS })
      .incr(failKey)
      .exec();
    if (failures > MAX_FAILURES) {
      return NextResponse.json({ error: "Too many attempts." }, { status: 429 });
    }
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  // The correct secret is never blocked, and it clears earlier failures.
  await redis.del(failKey);

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const { dramaNumber, lastDramaDateIST, sourceUrl } = body ?? {};

  if (typeof dramaNumber !== "number" || !Number.isFinite(dramaNumber)) {
    return NextResponse.json(
      { error: "dramaNumber must be a number." },
      { status: 400 }
    );
  }

  if (
    typeof lastDramaDateIST !== "string" ||
    !isValidIST(lastDramaDateIST.trim())
  ) {
    return NextResponse.json(
      { error: "lastDramaDateIST must be a real date in the format 'YYYY-MM-DD HH:mm:ss'." },
      { status: 400 }
    );
  }

  // The link is optional, so it can be left out or null.
  if (sourceUrl != null && !isValidSourceUrl(sourceUrl)) {
    return NextResponse.json(
      { error: "sourceUrl must be a valid HTTP or HTTPS URL." },
      { status: 400 }
    );
  }

  const updated = await setDrama({
    dramaNumber,
    lastDramaDateIST: lastDramaDateIST.trim(),
    sourceUrl: typeof sourceUrl === "string" ? sourceUrl.trim() : undefined,
  });

  return NextResponse.json({ ok: true, drama: updated });
}

export async function POST(request) {
  try {
    return await updateDrama(request);
  } catch (err) {
    if (err instanceof DramaConflictError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    console.error("Could not update the drama:", err);
    return NextResponse.json(
      { error: "Storage is unreachable." },
      { status: 503 }
    );
  }
}
