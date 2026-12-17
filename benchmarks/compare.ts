import { openRouter, type Brief } from "../backend/planner";
import { operations } from "../backend/operations";
import { distance } from "../backend/places";
import { category, source } from "../backend/place-retriever";
import { z } from "zod";
import data from "./paris.json";

const venues = z
  .array(z.object({ name: z.string(), category, place: source }))
  .parse(data);
const models = [
  "z-ai/glm-5.3-flash",
  "qwen/qwen3.8-flash",
  "google/gemini-2.5-flash-lite",
  "openai/gpt-4.1-nano",
];
const cases = [
  {
    prompt:
      "Exactly three stops. Start with The Cluny Museum, then a cafe, then a park.",
    kinds: "museum cafe park",
    first: "The Cluny Museum",
  },
  {
    prompt: "Exactly two stops, both museums. Start no earlier than 14:00.",
    kinds: "museum museum",
    start: 14,
  },
  {
    prompt:
      "Exactly three stops. A park, lunch at a cafe at 13:00, then a museum.",
    kinds: "park cafe museum",
    lunch: true,
  },
  {
    prompt:
      "Exactly three stops. Start at the Eiffel Tower, visit a museum, then a cafe. Finish by 17:00.",
    kinds: "tower museum cafe",
    first: "Eiffel Tower",
    end: 17,
  },
  {
    prompt:
      "Two days. Exactly two stops per day. Day one a museum then a park. Day two a cafe then a museum. Start each day at 11:00 or later.",
    kinds: "museum park/cafe museum",
    start: 11,
  },
];
type Row = {
  model: string;
  case: number;
  seconds: number | null;
  usd: number | null;
  valid: boolean;
  checks: boolean[];
  outcome: string;
  provider?: string;
  served?: string;
  promptVersion?: string;
  days?: string[][];
};
const key = process.env.OPENROUTER_API_KEY;
if (
  !key ||
  process.argv[2] !== "--live" ||
  process.env.AI_DISABLED === "true" ||
  process.env.CI ||
  process.env.RENDER
)
  throw Error(
    "Local paid benchmark only. Pass --live with a configured development environment.",
  );
const rows: Row[] = [];
const started = new Date().toISOString();
for (const [index, c] of cases.entries())
  for (let j = 0; j < models.length; j++) {
    const model = models[(j + index) % models.length];
    const row: Row = {
      model,
      case: index + 1,
      seconds: null,
      usd: null,
      valid: false,
      checks: [],
      outcome: "rejected",
    };
    const brief: Brief = {
      destination: "Paris",
      start: "2027-04-03",
      end: c.kinds.includes("/") ? "2027-04-04" : "2027-04-03",
      currency: "EUR",
      preferences: c.prompt,
      meals: c.lunch ? ["Lunch"] : [],
    };
    let attempted = false,
      fatal = false;
    const plan = openRouter(
      key,
      model,
      async (url, init) => {
        if (attempted) throw Error("First attempt only");
        attempted = true;
        const body = JSON.parse(String(init.body));
        delete body.reasoning;
        body.provider.max_price = {
          prompt: "0.20",
          completion: "0.60",
          request: "0",
        };
        const json = JSON.stringify(body);
        if (json.length > 30000 || body.max_tokens > 5000)
          throw Error("Benchmark size exceeded");
        fatal = true;
        const ticket = await operations<string | null>("rpc/reserve_ai", {});
        if (!ticket) throw Error("Daily budget exhausted");
        const start = performance.now();
        const response = await fetch(url, {
          ...init,
          redirect: "error",
          body: json,
        });
        const bytes = await response.arrayBuffer();
        row.seconds = +((performance.now() - start) / 1000).toFixed(3);
        const result = JSON.parse(new TextDecoder().decode(bytes));
        const cost = result.usage?.cost;
        if (!response.ok || !Number.isFinite(cost) || cost < 0 || cost > 0.12)
          throw Error(
            "Unconfirmed cost or HTTP " + response.status + " for " + model,
          );
        row.usd = cost;
        row.provider = result.provider;
        row.served = result.model;
        await operations("rpc/settle_ai", { p_id: ticket, p_cost: cost });
        fatal = false;
        return new Response(bytes);
      },
      (event) => {
        row.promptVersion = event.prompt_version;
        if (event.$ai_error && event.$ai_error !== "network")
          row.outcome = event.$ai_error;
      },
      async () => venues,
      async (points) =>
        points.slice(1).map((point, i) => {
          const meters = Math.ceil(distance(points[i], point) * 1.35);
          return { meters, minutes: Math.ceil(meters / 75), estimated: true };
        }),
    );
    try {
      const { itinerary } = await plan(brief);
      const days = itinerary.map((d) => d.activities);
      const kinds = days
        .map((day) => day.map((a) => a.place?.kind).join(" "))
        .join("/");
      row.days = days.map((day) =>
        day.map(
          (a) =>
            a.name +
            " @ " +
            a.startHour +
            ":" +
            String(a.startMinute ?? 0).padStart(2, "0"),
        ),
      );
      row.valid = true;
      row.checks = [
        days.every(
          (day, i) => day.length === c.kinds.split("/")[i].split(" ").length,
        ),
        kinds === c.kinds,
        (!c.first || days[0][0].name === c.first) &&
          (!c.start || days.every((d) => d[0].startHour >= c.start!)) &&
          (!c.end ||
            days
              .flat()
              .every(
                (a) =>
                  a.startHour + a.durationHours + (a.startMinute ?? 0) / 60 <=
                  c.end!,
              )) &&
          (!c.lunch ||
            days[0].some(
              (a) => a.meal === "Lunch" && a.startHour === 13 && !a.startMinute,
            )),
      ];
      row.outcome = row.checks.every(Boolean) ? "pass" : "miss";
    } catch (e) {
      if (e instanceof Error && e.name === "TimeoutError" && row.usd === null)
        row.outcome = "timeout";
      else if (fatal || row.usd === null) throw e;
    }
    rows.push(row);
    console.log(row.model, row.case, row.seconds, row.usd, row.outcome);
    await Bun.write(
      "benchmark-results.json",
      JSON.stringify(
        { started, requests: cases.map((c) => c.prompt), rows },
        null,
        2,
      ) + "\n",
    );
  }
