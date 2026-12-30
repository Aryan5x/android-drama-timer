import DramaTimer from "./DramaTimer";
import { getDrama, getTotalDramas } from "./lib/drama";

// Always fetch the latest data from Redis on each request — never cache.
export const dynamic = "force-dynamic";
export const revalidate = 0;

const SITE_CREATED_DATE = "2026-07-10T00:00:00Z";

export default async function Page() {
  const drama = await getDrama();

  return (
    <DramaTimer
      lastDramaDateIST={drama.lastDramaDateIST}
      dramaNumber={getTotalDramas(drama)}
      sourceUrl={drama.sourceUrl}
      history={drama.history}
      renderedAt={Date.now()}
      siteCreatedDate={SITE_CREATED_DATE}
    />
  );
}
