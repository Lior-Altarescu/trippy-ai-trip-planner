import { readFileSync } from "node:fs";
const { rows, requests } = JSON.parse(
  readFileSync(process.argv[2] || "benchmark-results.json", "utf8"),
);
const models = [...new Set(rows.map((r) => r.model))];
if (models.length !== 4 || requests.length !== 5)
  throw Error("Expected four models and five requests");
console.log(
  "| OpenRouter model | Valid plans | Full matches | Median latency | Mean cost per reply |",
);
console.log("| --- | ---: | ---: | ---: | ---: |");
for (const model of models) {
  const all = rows.filter((r) => r.model === model);
  if (
    all.length !== requests.length ||
    !requests.every((_, i) => all.some((r) => r.case === i + 1))
  )
    throw Error("Incomplete results for " + model);
  const replies = all.filter((r) => r.usd !== null && r.seconds !== null);
  const times = replies.map((r) => r.seconds).sort((a, b) => a - b);
  const median =
    (times[Math.floor((times.length - 1) / 2)] +
      times[Math.floor(times.length / 2)]) /
    2;
  const cost = replies.reduce((sum, r) => sum + r.usd, 0) / replies.length;
  const matches = all.filter(
    (r) => r.valid && r.checks.length === 3 && r.checks.every(Boolean),
  );
  console.log(
    "| `" +
      model +
      "` | " +
      all.filter((r) => r.valid).length +
      "/5 | " +
      matches.length +
      "/5 | " +
      (replies.length
        ? median.toFixed(2) + " s | $" + cost.toFixed(6)
        : "— | —") +
      " |",
  );
}
