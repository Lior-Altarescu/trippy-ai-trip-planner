type RecordCity = {
  cityId: number;
  name: string;
  country: string;
  adminCode: string;
  population: number;
  loc: { coordinates: [number, number] };
};
const records: RecordCity[] = require("all-the-cities");
const countries = new Intl.DisplayNames(["en"], { type: "region" });
const normalize = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const cities = records
  .map((c) => ({ record: c, key: normalize(c.name) }))
  .sort((a, b) => b.record.population - a.record.population);
const byId = new Map(cities.map((c) => [c.record.cityId, c]));
function describe(c: RecordCity) {
  const [longitude, latitude] = c.loc.coordinates;
  return {
    id: c.cityId,
    countryCode: c.country,
    name: c.name,
    country: countries.of(c.country) ?? c.country,
    region: ["US", "CA", "AU"].includes(c.country) ? c.adminCode : "",
    latitude,
    longitude,
  };
}
export function searchCities(query: string) {
  const q = normalize(query);
  if (q.length < 2) return [];
  const matches = [];
  for (const { record, key } of cities) {
    if (!key.startsWith(q) && !q.startsWith(key + " ")) continue;
    const city = describe(record);
    if (
      !key.startsWith(q) &&
      !normalize(city.name + " " + city.country).startsWith(q) &&
      !normalize(city.name + " " + city.region + " " + city.country).startsWith(
        q,
      )
    )
      continue;
    matches.push(city);
    if (matches.length === 6) break;
  }
  return matches;
}
export function resolveCity(name: string, id?: number) {
  const key = normalize(name);
  const match =
    id === undefined ? cities.find((c) => c.key === key) : byId.get(id);
  return match && match.key === key ? describe(match.record) : undefined;
}
export type City = ReturnType<typeof describe>;
