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
  return (input: Generation) => {
    // Only explicit metrics may reach logs or analytics, even for wider input objects.
    const event: Generation = {
      $ai_trace_id: input.$ai_trace_id,
      $ai_model: input.$ai_model,
      $ai_provider: input.$ai_provider,
      $ai_http_status: input.$ai_http_status,
      $ai_input_tokens: input.$ai_input_tokens,
      $ai_output_tokens: input.$ai_output_tokens,
      $ai_total_cost_usd: input.$ai_total_cost_usd,
      $ai_error: input.$ai_error,
      $ai_latency: input.$ai_latency,
      $ai_is_error: input.$ai_is_error,
      retrieval_ms: input.retrieval_ms,
      candidate_count: input.candidate_count,
      operation: input.operation,
      prompt_version: input.prompt_version,
    };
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

// Route templates only. Do not send URLs, headers, request bodies or exception messages.
export function requestMonitor(
  key = process.env.POSTHOG_PROJECT_KEY,
  host = process.env.POSTHOG_HOST,
) {
  if (!key) return;
  const client = new PostHog(key, {
    host: host || "https://us.i.posthog.com",
    disableGeoip: true,
    flushAt: 1,
    logs: {
      serviceName: "trippy-api",
      serviceVersion: process.env.RENDER_GIT_COMMIT?.slice(0, 10),
      environment: process.env.NODE_ENV || "development",
      flushIntervalMs: 3000,
      rateCap: { maxLogs: 60, windowMs: 60000 },
    },
  });
  let nextLimitReport = 0;
  let minute = 0,
    reported = 0;
  return {
    record(
      method: string,
      route: string,
      status: number,
      elapsed: number,
      requestId: string,
    ) {
      // Keep blocked traffic from generating unbounded analytics events.
      if (status === 429 && Date.now() >= nextLimitReport) {
        nextLimitReport = Date.now() + 300000;
        client.capture({
          distinctId: "trippy-backend",
          event: "api_rate_limited",
          properties: { method, route, $process_person_profile: false },
        });
      }
      if (
        method === "OPTIONS" ||
        route === "/health" ||
        route === "/telemetry" ||
        route === "*" ||
        (route === "/cities" && status < 400)
      )
        return;
      const properties = {
        method,
        route,
        status,
        duration_ms: Math.round(elapsed),
        request_id: requestId,
      };
      client.captureLog({
        body: "HTTP " + method + " " + route,
        level: status >= 500 ? "error" : status >= 400 ? "warn" : "info",
        attributes: properties,
      });
      if (status >= 500) {
        const now = Math.floor(Date.now() / 60000);
        if (now !== minute) {
          minute = now;
          reported = 0;
        }
        if (reported++ < 2)
          client.captureException(
            new Error("Trippy API " + status + " " + route),
            {
              distinctId: "trippy-backend",
              properties: { ...properties, $process_person_profile: false },
            },
          );
      }
    },
    shutdown: () => client.shutdown(),
  };
}
