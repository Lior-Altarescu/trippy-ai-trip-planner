import type { Trip } from "./storage";
import { zone } from "./visits";

export function calendarEvents(trip: Trip) {
  const timeZone = zone(trip);
  if (!timeZone) throw Error("Unknown city");
  return trip.plan.itinerary.flatMap((day) =>
    day.activities.map((a, i) => {
      const start = Temporal.PlainDate.from(day.date)
        .toZonedDateTime({
          timeZone,
          plainTime: { hour: a.startHour, minute: a.startMinute ?? 0 },
        })
        .toInstant();
      // Google accepts lower-case base32hex. Stable IDs make retries idempotent.
      const id = new Bun.CryptoHasher("sha256")
        .update(
          JSON.stringify([
            trip.id,
            day.date,
            i,
            a.name,
            start.toString(),
            a.durationHours,
          ]),
        )
        .digest("hex");
      return {
        id,
        summary: a.name,
        location:
          a.name + ", " + (trip.brief.cityLabel ?? trip.brief.destination),
        start: { dateTime: start.toString(), timeZone },
        end: {
          dateTime: start.add({ hours: a.durationHours }).toString(),
          timeZone,
        },
      };
    }),
  );
}
