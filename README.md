# Android Community Drama Timer

[![CI](https://github.com/ManOfDiamond/android-drama-timer/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/ManOfDiamond/android-drama-timer/actions/workflows/ci.yml)

A tiny dark-themed site that shows how long it's been since the last
Android community drama, updating live down to the second.

- 🔴 Red timer if the last drama was less than 24 hours ago
- 🟢 Green timer otherwise
- Shows total drama count since the site's creation (10 July 2026)
- Timestamps are entered in **IST**
- Data lives in **Redis (Upstash / Vercel KV)** — no GitHub commits needed to update it

## How it works

The latest drama (`dramaNumber`, `lastDramaDateIST`, and `sourceUrl`) and a `history` array of
the earlier ones are stored as a single JSON value under the key `drama:latest` in Redis. The `sourceUrl` field is optional (it can be left out or `null`)
and contains the original drama source URL when provided. The homepage reads
it fresh on every request (no caching), so updates show up basically
instantly — no redeploy required.

## Drama history

Logging a new drama with `POST /api/drama` keeps the earlier ones. They are shown
in a "Past dramas" table below the timer, each with its number, date, source link and the
streak it broke. The section is hidden until there is a drama before the latest one.

- The drama with the newest date is always the one the timer counts from, so older
  dramas can be added later without resetting the timer.
- Posting a `dramaNumber` or a date that is already saved corrects that entry. If the
  number and the date belong to two different entries, the API returns `409` and saves nothing.
- Data saved before history existed still works. Its one drama becomes the first entry.

`GET /api/drama` returns the latest drama, the current streak, and every logged drama
(newest first, including the latest). Durations are in milliseconds, and the oldest
drama has a `brokenStreakMs` of `null` because nothing came before it:

```json
{
  "dramaNumber": 2,
  "lastDramaDateIST": "2026-07-15 20:02:00",
  "currentStreakMs": 86400000,
  "history": [
    { "dramaNumber": 2, "lastDramaDateIST": "2026-07-15 20:02:00", "brokenStreakMs": 417720000 },
    { "dramaNumber": 1, "lastDramaDateIST": "2026-07-11 00:00:00", "brokenStreakMs": null }
  ]
}
```

## Testing

This project uses [Vitest](https://vitest.dev/) for unit testing.

### Run tests

Install dependencies:

```bash
npm install
```

Run all unit tests:

```bash
npm test
```

The tests cover:
- IST to UTC timestamp conversion (`parseIST`)
- Elapsed time calculation (`getElapsed`)
- Timer colour threshold around 24 hours (`getDramaColor`)
- Saving, correcting and reading the drama history

### Run linting

```bash
npm run lint
```

## Source Links

Each recorded drama can include a source URL so visitors can
verify the original discussion or announcement.

- Source URLs must use HTTP or HTTPS.
- Invalid URLs and unsupported protocols are rejected by the API.
- A "View Original Source" link appears below the drama timestamp
  when a source URL is available.
- The link opens the original source in a new browser tab.
- The link is hidden when no source URL has been provided.
