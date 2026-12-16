import { distance, type Place } from "./places";

// The score is the extra straight-line distance at the cheapest insertion.
// Never bridge a missing pin or assume travel from an unknown hotel.
export function detour(stops: (Place | null)[], candidate: Place | null) {
  if (!candidate) return null;
  let best: { meters: number; before: number } | null = null;
  for (let i = 0; i <= stops.length; i++) {
    const left = stops[i - 1],
      right = stops[i];
    if ((i > 0 && !left) || (i < stops.length && !right) || (!left && !right))
      continue;
    const meters = Math.max(
      0,
      Math.round(
        (left ? distance(left.point, candidate.point) : 0) +
          (right ? distance(candidate.point, right.point) : 0) -
          (left && right ? distance(left.point, right.point) : 0),
      ),
    );
    if (!best || meters < best.meters) best = { meters, before: i };
  }
  return best;
}

// At most eight stops. Try all legal orders, retaining the original on ties.
export function shortestOrder(
  stops: Place[],
  flexible: boolean[],
  durations: number[],
) {
  const costs = stops.map((a) => stops.map((b) => distance(a.point, b.point)));
  const original = stops.map((_, i) => i);
  let best = original,
    limit = original.reduce((sum, i) => sum + (i ? costs[i - 1][i] : 0), 0);
  function visit(order: number[], length: number) {
    if (length >= limit) return;
    const slot = order.length;
    if (slot === stops.length) {
      best = order;
      limit = length;
      return;
    }
    for (const i of original) {
      if (order.includes(i)) continue;
      if (
        i !== slot &&
        (!flexible[i] || !flexible[slot] || durations[i] !== durations[slot])
      )
        continue;
      visit([...order, i], length + (slot ? costs[order[slot - 1]][i] : 0));
    }
  }
  visit([], 0);
  return best;
}
