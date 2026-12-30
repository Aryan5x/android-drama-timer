"use client";

import { useEffect, useState } from "react";
import { formatDuration, getElapsed, getDramaColor } from "./lib/time";

function PastDramas({ dramas }) {
  if (dramas.length === 0) return null;

  return (
    <details className="history">
      <summary>Past dramas: {dramas.length}</summary>
      <ol className="history-list" tabIndex={0} aria-label="Past dramas, newest first">
        {dramas.map((drama) => (
          <li key={drama.lastDramaDateIST} className="history-item">
            <div className="history-date">
              <strong>{drama.dramaNumber}.</strong> {drama.lastDramaDateIST} IST
              {drama.sourceUrl && (
                <>
                  {", "}
                  <a
                    href={drama.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Source for drama #${drama.dramaNumber} (opens in a new tab)`}
                  >
                    Source ↗
                  </a>
                </>
              )}
            </div>
            <div className="history-streak">
              {drama.brokenStreakMs === null
                ? "No earlier drama on record"
                : `Broke a streak of ${formatDuration(drama.brokenStreakMs)}`}
            </div>
          </li>
        ))}
      </ol>
    </details>
  );
}

export default function DramaTimer({
  lastDramaDateIST,
  dramaNumber,
  sourceUrl,
  pastDramas,
  renderedAt,
  siteCreatedDate,
}) {
  // The first render uses the server's time, so the browser produces the same
  // text as the server. The browser's own clock takes over right after.
  const [elapsed, setElapsed] = useState(() =>
    getElapsed(lastDramaDateIST, renderedAt)
  );

  useEffect(() => {
    const tick = () => setElapsed(getElapsed(lastDramaDateIST));
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [lastDramaDateIST]);

  const colorClass = getDramaColor(elapsed.totalMs);
  const isRecent = colorClass === "red";

  const siteCreated = new Date(siteCreatedDate);
  const formattedSiteDate = siteCreated.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    // Same date everywhere, whatever time zone the server or visitor is in.
    timeZone: "UTC",
  });

  return (
    <main className={`card ${colorClass}`}>
      <div className="eyebrow">Android Community Drama Watch</div>
      <h1 className="headline">
        Last drama in the Android community happened
      </h1>
      <div className="ist-stamp">At {lastDramaDateIST} IST</div>

      {sourceUrl && (
        <div className="source-link">
          <a
            href={sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="View the original drama source (opens in a new tab)"
          >
            <span>View Original Source</span>
            <span className="source-arrow" aria-hidden="true">↗</span>
          </a>
        </div>
      )}

      <div className="timer-grid">
        <div className="unit">
          <div className="unit-value">{elapsed.weeks}</div>
          <div className="unit-label">Weeks</div>
        </div>
        <div className="unit">
          <div className="unit-value">{elapsed.days}</div>
          <div className="unit-label">Days</div>
        </div>
        <div className="unit">
          <div className="unit-value">{elapsed.hours}</div>
          <div className="unit-label">Hours</div>
        </div>
        <div className="unit">
          <div className="unit-value">{elapsed.minutes}</div>
          <div className="unit-label">Minutes</div>
        </div>
        <div className="unit">
          <div className="unit-value">{elapsed.seconds}</div>
          <div className="unit-label">Seconds</div>
        </div>
      </div>

      <div className={`status-line ${isRecent ? "pulse" : ""}`}>
        {isRecent ? "⚠️ Still fresh. Touch grass." : "✅ It's been calm... for now."}
      </div>

      <PastDramas dramas={pastDramas} />

      <div className="footer">
        <div className="drama-count">
          Total dramas logged: <strong>{dramaNumber}</strong>
        </div>
        <div className="since">Tracking since {formattedSiteDate}</div>
      </div>
    </main>
  );
}
