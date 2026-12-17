import { monitoredFetch, track } from "./telemetry";
import { verifyPlanner } from "./turnstile";
export const apiBase = "/api";
const key = "trippy-session";
type Session = {
  google?: boolean;
  access_token: string;
  refresh_token?: string;
};
async function login(previous?: Session): Promise<Session> {
  const verification = previous
    ? undefined
    : await verifyPlanner(undefined, "signup");
  const res = await monitoredFetch(
    "session",
    apiBase + (previous ? "/auth/refresh" : "/auth/anonymous"),
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(verification ? { "X-Turnstile-Token": verification } : {}),
      },
      body: previous
        ? JSON.stringify({ refresh_token: previous.refresh_token })
        : undefined,
    },
  );
  if (res.status === 429)
    throw Error(
      "Too many requests from this network. Retry in " +
        (res.headers.get("Retry-After") || 60) +
        " seconds.",
    );
  if (!res.ok)
    throw Error(
      previous
        ? "Could not renew your session. Please retry."
        : "Could not start a guest session. Try again.",
    );
  const session = await res.json();
  if (previous?.google) session.google = true;
  if (
    previous &&
    JSON.parse(localStorage.getItem(key) ?? "null")?.access_token !==
      previous.access_token
  )
    throw Error("Account changed. Reload this page.");
  localStorage.setItem(key, JSON.stringify(session));
  return session;
}
export async function request<T>(
  path: string,
  method = "GET",
  data?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const send = async (s: Session) => {
    const token =
      (method === "PUT" || method === "POST") && !path.endsWith("/edit")
        ? await verifyPlanner(signal)
        : undefined;
    return monitoredFetch(
      path.endsWith("/route")
        ? "route"
        : path.endsWith("/edit")
          ? "edit"
          : path.endsWith("/calendar")
            ? "calendar"
            : path.includes("/days/")
              ? "day"
              : "trips",
      apiBase + "/trips" + path,
      {
        method,
        signal,
        headers: {
          Authorization: "Bearer " + s.access_token,
          ...(token ? { "X-Turnstile-Token": token } : {}),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(data),
      },
    );
  };
  const session =
    JSON.parse(localStorage.getItem(key) || "null") ?? (await login());
  let res = await send(session);
  if (res.status === 401) res = await send(await login(session));
  if (res.status === 403)
    throw Error("Verification failed. Please reload and try again.");
  if (res.status === 429) {
    const code = (await res.json().catch(() => null))?.error;
    if (code === "Planning already in progress")
      throw Error("A trip is already being planned. Wait for it to finish.");
    if (res.headers.has("Retry-After"))
      throw Error(
        "Too many requests. Try again in " +
          res.headers.get("Retry-After") +
          " seconds.",
      );
    if (code === "Guest AI limit reached")
      throw Error(
        "This network has used its 20 guest AI calls today. Sign in with Google or try again after midnight UTC.",
      );
    if (code === "Account AI limit reached")
      throw Error(
        "You’ve used your 50 AI calls today. Try again after midnight UTC.",
      );
    throw Error(
      "Trippy has reached its daily AI limit. Try again after midnight UTC. Your saved trips are still available.",
    );
  }
  if (res.status === 503) {
    const code = (await res.json().catch(() => null))?.error;
    if (code === "Place search unavailable")
      throw Error(
        "Place search is temporarily unavailable. Your trip hasn’t changed. Try again later.",
      );
    if (
      code === "AI planning paused" ||
      code === "Budget check unavailable" ||
      code === "Unsupported model limits"
    )
      throw Error(
        "AI planning is temporarily unavailable. Your trip hasn’t changed.",
      );
  }
  if (res.status === 409 && path.endsWith("/edit"))
    throw Error(
      "This stop or its alternatives changed. Reopen the trip and try again.",
    );
  if (res.status === 422) {
    const data = await res.json().catch(() => null);
    if (data?.error === "No suitable replacement")
      throw Error(
        "Couldn’t replace all selected stops. Try fewer stops or a different request.",
      );
    if (data?.error === "Unlock kept stops before replacing a trip")
      throw Error("Unlock kept stops before regenerating the full trip.");
    throw Error(
      data?.error === "Outside published hours"
        ? "This change conflicts with published hours."
        : "This change doesn’t fit the walking times, meal times or kept stops. Your day is unchanged.",
    );
  }
  if (!res.ok)
    throw Error(
      res.status === 409
        ? "This preview changed or expired. Discard it and preview the day again."
        : res.status === 424
          ? "Trippy couldn’t find enough mapped places. Try again or choose a nearby city."
          : res.status === 502
            ? "The planner couldn’t fit a valid itinerary to your request. Try again or change your preferences."
            : res.status === 400
              ? "Check the dates and destination and try again."
              : "Couldn’t access your trips. Check your connection and try again.",
    );
  if (method === "POST" && !path) track("trip_created");
  if (method === "PUT") track("trip_updated");
  if (method === "DELETE") track("trip_deleted");
  if (method === "PATCH") track("day_saved");
  if (method === "POST" && path.includes("/days/")) {
    if (!path.endsWith("/edit")) track("day_previewed");
    else if ((data as { action?: string })?.action !== "options")
      track("stop_edited");
  }

  return res.status === 204 ? (undefined as T) : res.json();
}
