import type { Trip } from "./storage";
import { zone } from "./visits";

function escapeText(s: string) {
  return s.replace(/[\\;,]/g, "\\$&").replace(/\r\n?|\n/g, "\\n");
}
function fold(line: string) {
  let bytes = 0,
    result = "";
  for (const char of line) {
    const size = Buffer.byteLength(char);
    if (bytes + size > 75) {
      result += "\r\n ";
      bytes = 1;
    }
    result += char;
    bytes += size;
  }
  return result;
}
export function calendarFile(trip: Trip) {
  const timeZone = zone(trip);
  if (!timeZone) throw Error("Unknown city");
  const compact = (s: string) => s.replace(/[-:]/g, "");
  const now = compact(new Date().toISOString().slice(0, 19)) + "Z";
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Trippy//Trip planner//EN",
  ];
  for (const day of trip.plan.itinerary) {
    day.activities.forEach((a, i) => {
      const start = Temporal.PlainDate.from(day.date)
        .toZonedDateTime({
          timeZone,
          plainTime: { hour: a.startHour, minute: a.startMinute ?? 0 },
        })
        .toInstant();
      lines.push(
        "BEGIN:VEVENT",
        "UID:" + trip.id + "-" + day.date + "-" + i + "@trippy",
        "DTSTAMP:" + now,
        "DTSTART:" + compact(start.toString()),
        "DTEND:" + compact(start.add({ hours: a.durationHours }).toString()),
        "SUMMARY:" + escapeText(a.name),
        "LOCATION:" +
          escapeText(
            a.name + ", " + (trip.brief.cityLabel ?? trip.brief.destination),
          ),
        "END:VEVENT",
      );
    });
  }
  return [...lines, "END:VCALENDAR", ""].map(fold).join("\r\n");
}
