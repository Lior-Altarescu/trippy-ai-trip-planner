// One free Render instance. Keep abuse traffic off Postgres and bound memory.
export function rollingLimit(limit: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  let sweep = 0;
  return (key: string, now = Date.now()) => {
    const cutoff = now - windowMs;
    if (now >= sweep) {
      for (const [id, times] of hits)
        if (times[times.length - 1] <= cutoff) hits.delete(id);
      sweep = now + 60000;
    }
    const times = hits.get(key) ?? [];
    while (times.length && times[0] <= cutoff) times.shift();
    if (times.length >= limit) return Math.ceil((times[0] - cutoff) / 1000);
    if (!times.length && !hits.has(key) && hits.size >= 10000) return 60;
    times.push(now);
    hits.set(key, times);
    return 0;
  };
}

export function generationSlots() {
  const active = new Set<string>();
  return async (subject: string, run: () => Promise<void>) => {
    if (active.has(subject)) return "Planning already in progress";
    if (active.size >= 5) return "Planner busy";
    active.add(subject);
    try {
      await run();
    } finally {
      active.delete(subject);
    }
  };
}
