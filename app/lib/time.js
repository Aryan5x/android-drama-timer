const SECOND = 1000;
const MINUTE = SECOND * 60;
const HOUR = MINUTE * 60;
const DAY = HOUR * 24;
const WEEK = DAY * 7;

// Parses a "YYYY-MM-DD HH:mm:ss" string as IST.
export function parseIST(istString) {
  const isoLike = istString.trim().replace(" ", "T") + "+05:30";
  return new Date(isoLike).getTime();
}

// True only for a real date and time written as "YYYY-MM-DD HH:mm:ss".
export function isValidIST(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) {
    return false;
  }
  // Date turns 30 February into March, so check that nothing moved.
  const isoLike = value.replace(" ", "T");
  const date = new Date(`${isoLike}Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(isoLike);
}

// Splits a duration into the units shown by the timer.
export function splitDuration(totalMs) {
  let diff = totalMs;

  const weeks = Math.floor(diff / WEEK);
  diff -= weeks * WEEK;

  const days = Math.floor(diff / DAY);
  diff -= days * DAY;

  const hours = Math.floor(diff / HOUR);
  diff -= hours * HOUR;

  const minutes = Math.floor(diff / MINUTE);
  diff -= minutes * MINUTE;

  const seconds = Math.floor(diff / SECOND);

  return { weeks, days, hours, minutes, seconds, totalMs };
}

// Calculates elapsed time from the given IST date until `now`.
export function getElapsed(fromDateIST, now = Date.now()) {
  return splitDuration(Math.max(0, now - parseIST(fromDateIST)));
}

// Writes a duration using its three largest non-zero units,
// e.g. "1 week, 2 days, 3 hours".
export function formatDuration(totalMs) {
  const { weeks, days, hours, minutes, seconds } = splitDuration(totalMs);
  const parts = [
    [weeks, "week"],
    [days, "day"],
    [hours, "hour"],
    [minutes, "minute"],
    [seconds, "second"],
  ]
    .filter(([value]) => value > 0)
    .slice(0, 3)
    .map(([value, unit]) => `${value} ${unit}${value === 1 ? "" : "s"}`);

  return parts.join(", ") || "0 seconds";
}

// Red means the latest drama happened less than 24 hours ago.
export function getDramaColor(totalMs) {
  return totalMs < DAY ? "red" : "green";
}