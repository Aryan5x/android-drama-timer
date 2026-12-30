import { afterEach, describe, expect, it, vi } from "vitest";
import {
  parseIST,
  getElapsed,
  getDramaColor,
  isValidIST,
  formatDuration,
} from "./time";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("parseIST", () => {
  it("converts IST to UTC timestamp correctly", () => {
    const result = parseIST("2026-12-19 12:00:00");

    expect(result).toBe(Date.UTC(2026, 11, 19, 6, 30, 0));
  });
});

describe("isValidIST", () => {
  it.each([
    "2026-12-19 12:00:00",
    "2024-02-29 00:00:00",
    "2000-02-29 23:59:59",
    "2026-12-31 23:59:59",
  ])("accepts %s", (value) => {
    expect(isValidIST(value)).toBe(true);
  });

  it.each([
    "2024-02-30 12:00:00",
    "2023-02-29 12:00:00",
    "1900-02-29 12:00:00",
    "2026-04-31 12:00:00",
    "2026-13-01 12:00:00",
    "2026-00-10 12:00:00",
    "2026-01-00 12:00:00",
    "2026-01-01 24:00:00",
    "2026-01-01 12:60:00",
    "2026-01-01 12:00:60",
  ])("rejects the impossible date %s", (value) => {
    expect(isValidIST(value)).toBe(false);
  });

  it.each([
    "2026-12-19",
    "2026-12-19 12:00",
    "2026-12-19T12:00:00",
    "2026-12-19  12:00:00",
    "2026-2-3 1:00:00",
    "2026-12-19 12:00:00Z",
    "2026-12-19 12:00:00+05:30",
    " 2026-12-19 12:00:00",
    "2026-12-19 12:00:00\n",
    "",
    "not a date",
    undefined,
    null,
    1766125800000,
    ["2026-12-19 12:00:00"],
  ])("rejects the wrong format %j", (value) => {
    expect(isValidIST(value)).toBe(false);
  });
});

// isValidIST is strict, but the Redis read and POST trim before calling it.
describe("spaces around a date", () => {
  const padded = " 2026-12-19 12:00:00 ";

  async function withRedis(redis) {
    vi.resetModules();
    vi.stubEnv("KV_REST_API_URL", "https://redis.example");
    vi.stubEnv("KV_REST_API_TOKEN", "test-token");
    vi.stubEnv("DRAMA_ADMIN_SECRET", "test-secret");
    vi.doMock("@upstash/redis", () => ({
      Redis: class {
        constructor() {
          return redis;
        }
      },
    }));
  }

  afterEach(() => {
    vi.doUnmock("@upstash/redis");
    vi.unstubAllEnvs();
  });

  it("are accepted in a saved date", async () => {
    const saved = { dramaNumber: 2, lastDramaDateIST: padded };
    await withRedis({ get: async () => saved });
    const { readDrama } = await import("./drama");

    expect(await readDrama()).toMatchObject(saved);
    expect(parseIST(saved.lastDramaDateIST)).toBe(parseIST(padded.trim()));
  });

  it("are removed from a posted date before it is saved", async () => {
    const save = vi.fn(async () => 1);
    await withRedis({ get: async () => null, eval: save, del: vi.fn() });
    const { POST } = await import("../api/drama/route");

    const response = await POST(
      new Request("http://localhost/api/drama", {
        method: "POST",
        headers: { authorization: "Bearer test-secret" },
        body: JSON.stringify({ dramaNumber: 2, lastDramaDateIST: padded }),
      })
    );

    expect(response.status).toBe(200);
    const [, , [, saved]] = save.mock.calls[0];
    expect(JSON.parse(saved).lastDramaDateIST).toBe(padded.trim());
  });
});

describe("getElapsed", () => {
  it("calculates weeks, days, hours, minutes and seconds", () => {
    const start = parseIST("2026-12-01 00:00:00");
    const elapsedMs =
      1 * 7 * 24 * 60 * 60 * 1000 +
      2 * 24 * 60 * 60 * 1000 +
      3 * 60 * 60 * 1000 +
      4 * 60 * 1000 +
      5 * 1000;

    vi.spyOn(Date, "now").mockReturnValue(start + elapsedMs);

    expect(getElapsed("2026-12-01 00:00:00")).toEqual({
      weeks: 1,
      days: 2,
      hours: 3,
      minutes: 4,
      seconds: 5,
      totalMs: elapsedMs,
    });
  });

  it("measures until the given time instead of the current time", () => {
    const start = parseIST("2026-12-01 00:00:00");

    expect(getElapsed("2026-12-01 00:00:00", start + 45_000).seconds).toBe(45);
  });

  it("clamps future timestamps to zero elapsed time", () => {
    const now = parseIST("2026-12-19 12:00:00");

    vi.spyOn(Date, "now").mockReturnValue(now);

    const result = getElapsed("2026-12-20 12:00:00");

    expect(result).toEqual({
      weeks: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      totalMs: 0,
    });

    expect(getDramaColor(result.totalMs)).toBe("red");
  });
});

describe("formatDuration", () => {
  const SECOND = 1000;
  const HOUR = 60 * 60 * SECOND;
  const DAY = 24 * HOUR;

  it.each([
    [0, "0 seconds"],
    [SECOND, "1 second"],
    [DAY, "1 day"],
    [9 * DAY + 3 * HOUR + 5 * SECOND, "1 week, 2 days, 3 hours"],
    [14 * DAY + 5 * SECOND, "2 weeks, 5 seconds"],
  ])("writes %d ms as %s", (ms, text) => {
    expect(formatDuration(ms)).toBe(text);
  });
});

describe("getDramaColor", () => {
  const DAY = 24 * 60 * 60 * 1000;

  it("returns red just below 24 hours", () => {
    expect(getDramaColor(DAY - 1)).toBe("red");
  });

  it("returns green at exactly 24 hours", () => {
    expect(getDramaColor(DAY)).toBe("green");
  });

  it("returns green above 24 hours", () => {
    expect(getDramaColor(DAY + 1)).toBe("green");
  });
});
