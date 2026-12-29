// Exercise the browser, API and planner validation without any model credentials.
import { api } from "../backend/app";
import { ground } from "../backend/planner";
import { memory } from "../backend/storage";

const app = api(
  memory(),
  async (brief, operation) => {
    const preview = operation === "replan_day";
    const places = [1, 2, 3, 4, 5, 6].map((id) => ({
      name: "Museum " + id,
      category: "Sightseeing" as const,
      place: {
        kind: "museum",
        osm: "node/" + id,
        point: (brief.destination === "Rome"
          ? [12.49, 41.9]
          : [2.35, 48.86]) as [number, number],
      },
    }));
    return ground(
      brief,
      {
        days: (preview ? [6] : [1, 2]).map((placeId) => ({
          activities: [
            {
              placeId,
              reason: "Art",
              meal: null,
              flexible: false,
              startHour: preview ? 14 : 10,
              durationHours: 2,
              costCents: 500,
            },
          ],
        })),
        recommendations: preview
          ? []
          : [3, 4, 5].map((placeId) => ({ placeId, reason: "Art" })),
      },
      places,
      preview,
    ).plan;
  },
  "fixture",
);
Bun.serve({ hostname: "127.0.0.1", port: 3001, fetch: app.fetch });
