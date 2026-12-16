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
export async function publishedRules(stops: Pick<Stop, "place">[]) {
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
      const data = await cached(url, async () =>
        (
          await get<{
            elements: { id: number; tags?: Record<string, string> }[];
          }>(url)
        ).elements.map((e) => ({ id: e.id, rule: e.tags?.opening_hours })),
      ).catch(() => null);
      for (const e of data ?? [])
        if (e.rule) rules.set(type + "/" + e.id, e.rule);
    }),
  );
  return rules;
}
export async function availability(stops: Stop[], date: string) {
  const rules = await publishedRules(stops);
  return stops.map((a) => checkHours(rules.get(a.place?.osm ?? ""), date, a));
}

export function openingWindows(
  rule: string | undefined,
  start: string,
  count: number,
) {
  if (!rule || rule.length > 512 || /PH|SH|sunrise|sunset|dawn|dusk/.test(rule))
    return;
  try {
    const hours = new OpeningHours(rule);
    const windows: Record<string, string> = {};
    const from = new Date(start + "T00:00:00");
    for (let i = 0; i < count; i++) {
      const end = new Date(from);
      end.setDate(end.getDate() + 1);
      const intervals = hours.getOpenIntervals(from, end);
      const date = new Date(Date.parse(start) + 86400000 * i)
        .toISOString()
        .slice(0, 10);
      if (!intervals.some(([, , unknown]) => unknown)) {
        windows[date] =
          intervals
            .map(
              ([a, b]) =>
                a.toTimeString().slice(0, 5) +
                "-" +
                (+b === +end ? "24:00" : b.toTimeString().slice(0, 5)),
            )
            .join(", ") || "closed";
      }
      from.setTime(+end);
    }
    return Object.keys(windows).length ? windows : undefined;
  } catch {
    return;
  }
}
