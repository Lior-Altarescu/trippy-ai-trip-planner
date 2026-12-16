import type { PostHog } from "posthog-js";

type Screen = "plan" | "list" | "detail" | "edit";
type Action =
  | "assistant_opened"
  | "day_selected"
  | "recommendations_opened"
  | "stop_selected"
  | "trip_created"
  | "trip_updated"
  | "trip_deleted"
  | "day_previewed"
  | "day_saved"
  | "stop_edited"
  | "calendar_exported";
const privacy =
  navigator.doNotTrack === "1" ||
  (navigator as Navigator & { globalPrivacyControl?: boolean })
    .globalPrivacyControl;
let client: PostHog | undefined,
  screen: Screen = "plan",
  remaining = 120,
  errors = 10;
const pending: Array<() => void> = [];
let loading = false;
function send(fn: () => void) {
  if (privacy || remaining <= 0) return;
  if (loading) {
    if (pending.length < 20) pending.push(fn);
    return;
  }
  if (!client) return;
  remaining--;
  try {
    fn();
  } catch {
    /* Diagnostics must never break planning. */
  }
}
export function pageView(page: Screen) {
  screen = page;
  send(() =>
    client?.capture(
      "$pageview",
      {
        screen: page,
        $current_url: location.origin + "/" + page,
        $pathname: "/" + page,
      },
      { send_instantly: true },
    ),
  );
}
export function track(action: Action) {
  const page = screen;
  send(() => client?.capture(action, { screen: page }));
}
type Endpoint =
  | "session"
  | "account"
  | "city_search"
  | "trips"
  | "day"
  | "route"
  | "edit"
  | "calendar";
function report(
  reason: "network" | "api" | "runtime" | "promise",
  operation?: Endpoint,
  status?: number,
  id?: string | null,
) {
  if (errors-- <= 0) return;
  const page = screen;
  send(() => {
    const properties = {
      screen: page,
      operation,
      status,
      request_id: id && /^[a-f0-9-]{36}$/.test(id) ? id : undefined,
      reason,
      service: "trippy-web",
    };
    if (operation) client?.capture("request_failed", properties);
    if (!status || status >= 500)
      client?.captureException(
        new Error("Trippy " + reason + " failure " + (operation ?? page)),
        properties,
      );
  });
}
export async function monitoredFetch(
  operation: Endpoint,
  url: string,
  init?: RequestInit,
) {
  try {
    const response = await fetch(url, init);
    if (!response.ok && response.status !== 401)
      report(
        "api",
        operation,
        response.status,
        response.headers.get("X-Request-ID"),
      );
    return response;
  } catch (error) {
    if (
      !init?.signal?.aborted &&
      !(error instanceof Error && error.name === "AbortError")
    ) {
      report("network", operation);
      throw Error(
        "Can’t reach Trippy. Check your connection and try again shortly. If you were saving a trip, check My trips first.",
      );
    }
    throw error;
  }
}
export function allowReplay(enabled: boolean) {
  if (!client) return;
  if (enabled) client.startSessionRecording();
  else client.stopSessionRecording();
}
export async function startMonitoring(api: string) {
  if (privacy || !import.meta.env.PROD || loading || client) return;
  loading = true;
  try {
    const res = await fetch(api + "/telemetry", {
      signal: AbortSignal.timeout(90000),
    });
    if (!res.ok) return;
    const { token, host } = await res.json();
    if (
      !/^phc_[a-zA-Z0-9_-]+$/.test(token) ||
      !["https://us.i.posthog.com", "https://eu.i.posthog.com"].includes(host)
    )
      return;
    const { default: ph } = await import("posthog-js");
    ph.init(token, {
      defaults: "2026-08-30",
      opt_out_useragent_filter:
        location.hostname === "127.0.0.1" && token === "phc_test_local",
      api_host: host,
      persistence: "memory",
      person_profiles: "never",
      capture_pageview: false,
      capture_pageleave: false,
      autocapture: false,
      capture_exceptions: false,
      capture_performance: false,
      disable_surveys: true,
      disable_session_recording: true,
      enable_recording_console_log: false,
      disable_product_tours: true,
      enable_heatmaps: false,
      session_recording: {
        streamNetworkBody: false,
        captureJsonLd: false,
        maskAllInputs: true,
        maskTextSelector: "*",
        blockSelector:
          "[href], [title], [aria-label^=Remove], .leafMap, .links, .stopTools, .assistant, .cities, [data-private]",
        recordHeaders: false,
        recordBody: false,
        maskNetworkRequestFn: () => null,
      },
      before_send(event) {
        if (!event) return null;
        const p = event.properties;
        if (p) {
          p.$geoip_disable = true;
          for (const k of [
            "$referrer",
            "$initial_referrer",
            "$initial_current_url",
            "$set",
            "$set_once",
          ])
            delete p[k];
          if (event.event !== "$pageview") p.$current_url = location.origin;
        }
        return event;
      },
    });
    client = ph;
    window.addEventListener("error", () => report("runtime"));
    window.addEventListener("unhandledrejection", (e) => {
      if (e.reason?.name !== "AbortError") report("promise");
    });
    window.dispatchEvent(new Event("trippy-monitoring-ready"));
  } catch {
    /* Ad blockers and offline mode are supported. */
  } finally {
    loading = false;
    for (const fn of pending.splice(0)) send(fn);
  }
}
export function monitoringReady() {
  return !!client;
}
