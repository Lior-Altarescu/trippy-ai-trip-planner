import OpeningHours from "opening_hours";
import { cached, get } from "./places";
import type { Day } from "./visits";
type Stop = Day["activities"][number];
export function checkHours(rule: string | undefined, date: string, a: Stop) {
  if (!rule || rule.length > 512 || /PH|SH|sunrise|sunset|dawn|dusk/.test(rule))
    return "unknown";
  try {
    const hours = new OpeningHours(rule);
    const start = new Date(date + "T00:00:00");
    start.setHours(a.startHour, a.startMinute ?? 0);
    const end = new Date(+start + a.durationHours * 3600000);
    for (
      let t: Date | undefined = start;
      t && t < end;
      t = hours.getNextChange(t, end)
    ) {
      if (hours.getUnknown(t)) return "unknown";
      if (!hours.getState(t)) return "closed";
    }
    return "open";
  } catch {
    return "unknown";
  }
}
export async function availability(stops: Stop[], date: string) {
  const rules = new Map<string, string>();
  await Promise.all(
    ["node", "way", "relation"].map(async (type) => {
      const ids = stops
        .map((a) => a.place?.osm)
        .filter((id) => id?.startsWith(type + "/"))
        .map((id) => id!.split("/")[1])
        .sort();
      if (!ids.length) return;
      const url =
        "https://api.openstreetmap.org/api/0.6/" +
        type +
        "s.json?" +
        type +
        "s=" +
        ids.join(",");
      const data = await cached(url, () =>
        get<{ elements: { id: number; tags?: Record<string, string> }[] }>(url),
      ).catch(() => null);
      for (const e of data?.elements ?? [])
        if (e.tags?.opening_hours)
          rules.set(type + "/" + e.id, e.tags.opening_hours);
    }),
  );
  return stops.map((a) => checkHours(rules.get(a.place?.osm ?? ""), date, a));
}
