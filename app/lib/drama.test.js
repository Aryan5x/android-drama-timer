import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const DAY = 24 * 60 * 60 * 1000;

let saved;
let redis;

// A tiny in-memory Redis with the calls that a valid request makes. `eval`
// stands in for the script that saves only if nothing has changed.
beforeEach(() => {
  saved = null;
  const text = () => (saved === null ? null : JSON.stringify(saved));
  redis = {
    get: vi.fn(async () => text()),
    eval: vi.fn(async (script, keys, [before, after]) => {
      if ((text() ?? "") !== before) return 0;
      saved = JSON.parse(after);
      return 1;
    }),
    del: vi.fn(),
  };
  vi.resetModules();
  vi.stubEnv("KV_REST_API_URL", "https://redis.example");
  vi.stubEnv("KV_REST_API_TOKEN", "test-token");
  vi.stubEnv("DRAMA_ADMIN_SECRET", "test-secret");
  vi.doMock("@upstash/redis", () => ({
    Redis: class {
      constructor({ automaticDeserialization = true }) {
        if (!automaticDeserialization) return redis;
        return { ...redis, get: async (key) => JSON.parse(await redis.get(key)) };
      }
    },
  }));
});

afterEach(() => {
  vi.doUnmock("@upstash/redis");
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function post(body) {
  const { POST } = await import("../api/drama/route");
  return POST(
    new Request("http://localhost/api/drama", {
      method: "POST",
      headers: { authorization: "Bearer test-secret" },
      body: JSON.stringify(body),
    })
  );
}

async function get() {
  const { GET } = await import("../api/drama/route");
  return (await GET()).json();
}

const log = (dramaNumber, lastDramaDateIST, sourceUrl) =>
  post({ dramaNumber, lastDramaDateIST, sourceUrl });

describe("drama history", () => {
  it("returns the current streak and every drama, newest first", async () => {
    await log(1, "2026-12-01 00:00:00");
    await log(2, "2026-12-04 00:00:00", "https://example.com/two");
    await log(3, "2026-12-05 00:00:00");
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-07T00:00:00+05:30"));

    expect(await get()).toEqual({
      dramaNumber: 3,
      lastDramaDateIST: "2026-12-05 00:00:00",
      currentStreakMs: 2 * DAY,
      history: [
        { dramaNumber: 3, lastDramaDateIST: "2026-12-05 00:00:00", brokenStreakMs: DAY },
        {
          dramaNumber: 2,
          lastDramaDateIST: "2026-12-04 00:00:00",
          sourceUrl: "https://example.com/two",
          brokenStreakMs: 3 * DAY,
        },
        { dramaNumber: 1, lastDramaDateIST: "2026-12-01 00:00:00", brokenStreakMs: null },
      ],
    });
  });

  it("keeps a drama that was saved before history existed", async () => {
    saved = { dramaNumber: 7, lastDramaDateIST: "2026-12-01 00:00:00" };
    expect((await get()).history).toHaveLength(1);

    await log(8, "2026-12-03 00:00:00");

    const { history } = await get();
    expect(history.map((d) => d.dramaNumber)).toEqual([8, 7]);
    expect(history[0].brokenStreakMs).toBe(2 * DAY);
  });

  it("adds an older drama without resetting the timer", async () => {
    await log(1, "2026-12-01 00:00:00");
    await log(3, "2026-12-05 00:00:00");
    await log(2, "2026-12-04 00:00:00");

    const { dramaNumber, history } = await get();
    expect(dramaNumber).toBe(3);
    expect(history.map((d) => d.brokenStreakMs)).toEqual([DAY, 3 * DAY, null]);
  });

  it("counts an older drama that was added with a higher number", async () => {
    const { getDrama, getTotalDramas } = await import("./drama");
    expect(getTotalDramas(await getDrama())).toBe(1);

    await log(1, "2026-12-05 00:00:00");
    await log(2, "2026-12-01 00:00:00");

    const drama = await getDrama();
    expect(drama.dramaNumber).toBe(1);
    expect(getTotalDramas(drama)).toBe(2);
  });

  it("corrects the entry with the same number or the same date", async () => {
    await log(1, "2026-12-01 00:00:00");
    await log(2, "2026-12-09 00:00:00");
    await log(2, "2026-12-04 00:00:00");
    expect((await get()).history.map((d) => d.lastDramaDateIST)).toEqual([
      "2026-12-04 00:00:00",
      "2026-12-01 00:00:00",
    ]);

    await log(3, "2026-12-04 00:00:00");
    expect((await get()).history.map((d) => d.dramaNumber)).toEqual([3, 1]);
  });

  it("does not log the placeholder that shows before the first drama", async () => {
    expect((await get()).history).toEqual([]);
    await log(1, "2026-12-01 00:00:00");
    expect((await get()).history).toHaveLength(1);
  });

  it("does not count the latest drama as a past one", async () => {
    const { getDrama, getPastDramas } = await import("./drama");
    expect(getPastDramas(await getDrama())).toEqual([]);

    await log(1, "2026-12-01 00:00:00");
    expect(getPastDramas(await getDrama())).toEqual([]);

    await log(2, "2026-12-04 00:00:00");
    await log(3, "2026-12-05 00:00:00");
    const past = getPastDramas(await getDrama());
    expect(past.map((d) => d.dramaNumber)).toEqual([2, 1]);
    expect(past[0].brokenStreakMs).toBe(3 * DAY);
  });

  it("accepts a drama without a source link", async () => {
    saved = { dramaNumber: 1, lastDramaDateIST: "2026-12-01 00:00:00", sourceUrl: null };
    expect((await log(2, "2026-12-02 00:00:00", null)).status).toBe(200);
    expect((await log(3, "2026-12-03 00:00:00")).status).toBe(200);
    expect((await log(4, "2026-12-04 00:00:00", "not a link")).status).toBe(400);

    const { history } = await get();
    expect(history.map((d) => d.dramaNumber)).toEqual([3, 2, 1]);
    expect(history.some((d) => "sourceUrl" in d)).toBe(false);
  });

  it("skips broken entries and drops bad source links", async () => {
    saved = {
      dramaNumber: 3,
      lastDramaDateIST: "2026-12-05 00:00:00",
      history: [
        null,
        { dramaNumber: 2, lastDramaDateIST: "2026-02-30 00:00:00" },
        {
          dramaNumber: 1,
          lastDramaDateIST: "2026-12-01 00:00:00",
          sourceUrl: "javascript:alert(1)",
        },
      ],
    };

    expect((await get()).history).toEqual([
      { dramaNumber: 3, lastDramaDateIST: "2026-12-05 00:00:00", brokenStreakMs: 4 * DAY },
      { dramaNumber: 1, lastDramaDateIST: "2026-12-01 00:00:00", brokenStreakMs: null },
    ]);
  });

  it("falls back to the history when the latest drama is broken", async () => {
    saved = {
      dramaNumber: 2,
      lastDramaDateIST: "not a date",
      history: [{ dramaNumber: 1, lastDramaDateIST: "2026-12-01 00:00:00" }],
    };
    expect((await get()).dramaNumber).toBe(1);

    vi.spyOn(console, "error").mockImplementation(() => {});
    saved.history = [];
    expect((await get()).history).toEqual([]);
  });

  it("writes nothing when the saved history cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    redis.get.mockRejectedValue(new Error("Redis is down"));

    expect((await log(1, "2026-12-01 00:00:00")).status).toBe(503);
    expect(redis.eval).not.toHaveBeenCalled();
  });

  it("keeps both dramas when two are posted at the same time", async () => {
    await log(1, "2026-12-01 00:00:00");
    const responses = await Promise.all([
      log(2, "2026-12-02 00:00:00"),
      log(3, "2026-12-03 00:00:00"),
    ]);

    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    expect((await get()).history.map((d) => d.dramaNumber)).toEqual([3, 2, 1]);
    // One of the two had to start again, so there was a real clash.
    expect(redis.eval).toHaveBeenCalledTimes(4);
  });

  it("gives up without saving when the data keeps changing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    redis.eval.mockResolvedValue(0);

    expect((await log(1, "2026-12-01 00:00:00")).status).toBe(503);
    expect(redis.eval).toHaveBeenCalledTimes(5);
  });

  it("rejects a correction that matches two different dramas", async () => {
    await log(1, "2026-12-01 00:00:00");
    await log(2, "2026-12-02 00:00:00");
    const before = structuredClone(saved);

    const response = await log(2, "2026-12-01 00:00:00");

    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("Drama #2");
    expect(saved).toEqual(before);
  });
});
