import { cacheStats } from "./place-cache";
import { writeFileSync } from "node:fs";
import { PostHog } from "posthog-node";
export type Generation = {
  $ai_trace_id: string;
  $ai_model: string;
  $ai_provider: string;
  $ai_http_status?: number;
  $ai_input_tokens?: number;
  $ai_output_tokens?: number;
  $ai_total_cost_usd?: number;
  $ai_error?: string;
  $ai_latency: number;
  $ai_is_error: boolean;
  retrieval_ms: number;
  candidate_count: number;
  operation: string;
  prompt_version: string;
};
export function monitor(
  key = process.env.POSTHOG_PROJECT_KEY,
  host = process.env.POSTHOG_HOST,
) {
  const client = key
    ? new PostHog(key, {
        host: host || "https://us.i.posthog.com",
        flushAt: 1,
        disableGeoip: true,
      })
    : null;
  const calls: object[] = [];
  return (event: Generation) => {
    if (
      process.env.NODE_ENV !== "production" &&
      process.env.NODE_ENV !== "test"
    ) {
      calls.unshift({
        at: new Date(),
        seconds: event.$ai_latency,
        model: event.$ai_model,
        error: event.$ai_is_error,
        operation: event.operation,
        count: event.candidate_count,
      });
      calls.length = Math.min(100, calls.length);
      try {
        writeFileSync(".trippy-calls.json", JSON.stringify(calls), {
          mode: 0o600,
        });
      } catch {
        console.warn("Local dashboard unavailable");
      }
    }
    console.info("ai_generation", JSON.stringify(event));
    client?.capture({
      distinctId: "trippy-backend",
      event: "$ai_generation",
      properties: {
        ...event,
        venue_cache_totals: cacheStats(),
        $ai_session_id: null,
        $ai_span_name: event.operation,
        $process_person_profile: false,
      },
    });
  };
}
