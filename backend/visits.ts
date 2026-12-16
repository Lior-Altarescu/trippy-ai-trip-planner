import { availability } from "./hours";
import timezone from "tz-lookup";
import { distance, walkingLegs } from "./places";
import { retrievePlaces, type Candidate } from "./place-retriever";
import { scheduleWalks } from "./planner";
import type { Trip } from "./storage";
import { resolveCity } from "./cities";
export type Day = Trip["plan"]["itinerary"][number];
type Stop = Day["activities"][number];
export function zone(trip: Trip) {
  const city = resolveCity(trip.brief.destination, trip.brief.cityId);
  return city ? timezone(city.latitude, city.longitude) : undefined;
}
function same(a: { name: string; place?: Candidate["place"] }, b: Stop) {
  return (
    a.name.toLowerCase() === b.name.toLowerCase() ||
    (!!a.place && a.place.osm === b.place?.osm)
  );
}
export function rank(trip: Trip, day: Day, i: number, pool: Candidate[]) {
  const current = day.activities[i];
  const neighbors = [day.activities[i - 1], day.activities[i + 1]].filter(
    (a) => a?.place,
  );
  if (!neighbors.length && current.place) neighbors.push(current);
  const prefs = [
    trip.brief.preferences,
    ...(trip.brief.answers ?? []).map((a) => a.answer),
  ]
    .join(" ")
    .toLowerCase();
  const used = trip.plan.itinerary.flatMap((d) => d.activities);
  return pool
    .filter((p) => {
      if (
        used.some((a) => same(p, a)) ||
        (current.meal && !["restaurant", "cafe"].includes(p.place.kind))
      )
        return false;
      used.push({ ...current, ...p });
      return true;
    })
    .map((p) => {
      const meters = Math.round(
        neighbors.reduce(
          (sum, n) => sum + distance(n.place!.point, p.place.point),
          0,
        ),
      );
      const match =
        prefs.includes(p.place.kind.replaceAll("_", " ")) ||
        (p.place.kind === "cafe" && prefs.includes("coffee"));
      return {
        ...p,
        meters,
        score:
          meters -
          (current.category === p.category ? 1250 : 0) -
          (match ? 1800 : 0),
      };
    })
    .sort((a, b) => a.score - b.score);
}
export async function alternatives(trip: Trip, day: Day, i: number) {
  const saved = (trip.plan.recommendations ?? []).flatMap((a) =>
    a.place ? [{ name: a.name, place: a.place, category: a.category }] : [],
  );
  const more = await retrievePlaces(
    { ...trip.brief, meals: [] },
    1,
    undefined,
    {
      exclude: trip.plan.itinerary.flatMap((d) =>
        d.activities.map((a) => a.name),
      ),
      context:
        trip.brief.preferences + " " + (day.activities[i].category ?? ""),
    },
  ).catch(() => []);
  const ranked = rank(trip, day, i, [...saved, ...more]).slice(0, 10);
  const status = await availability(
    ranked.map((p) => ({ ...day.activities[i], place: p.place })),
    day.date,
  );
  return ranked
    .map((p, j) => ({ ...p, status: status[j] }))
    .filter((p) => p.status !== "closed")
    .slice(0, 3);
}
export async function rebalance(stops: Stop[]) {
  if (!stops.length || stops.length > 8 || stops.some((a) => !a.place))
    throw Error("Missing pins");
  const legs = await walkingLegs(stops.map((a) => a.place!.point));
  return scheduleWalks(
    stops.map(({ walkFromPrevious, ...a }) => a),
    stops.map((a) => !a.locked && !a.meal),
    legs,
  );
}
export async function preserve(day: Day, generated: Stop[]) {
  const kept = day.activities.filter((a) => a.locked);
  if (!kept.length) return generated;
  const rest = generated.filter(
    (a) => !kept.some((k) => same(k, a) || (k.meal && a.meal === k.meal)),
  );
  while (rest.length + kept.length > 8) {
    const index = rest.findLastIndex((a) => !a.meal);
    if (index < 0) throw Error("Too many stops");
    rest.splice(index, 1);
  }
  const time = (a: Stop) => 60 * a.startHour + (a.startMinute ?? 0);
  return rebalance([...kept, ...rest].sort((a, b) => time(a) - time(b)));
}
