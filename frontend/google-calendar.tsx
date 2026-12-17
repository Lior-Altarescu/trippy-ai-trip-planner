import { useState, useRef } from "react";
import { CalendarDays, X } from "lucide-react";
import { request } from "./client";
import { track } from "./telemetry";
import type { calendarEvents } from "../backend/calendar";
import type { Trip } from "../backend/storage";

type Identity = {
  accounts: {
    oauth2: {
      initTokenClient(options: {
        client_id: string;
        scope: string;
        include_granted_scopes: boolean;
        callback: (data: {
          access_token?: string;
          error?: string;
          scope?: string;
        }) => void;
        error_callback: (e: { type?: string }) => void;
      }): { requestAccessToken(): void };
    };
  };
};
let loading: Promise<Identity> | undefined;
function loadGoogle() {
  return (loading ??= new Promise<Identity>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.onload = () =>
      resolve((window as Window & { google?: Identity }).google!);
    script.onerror = () => {
      loading = undefined;
      reject(Error("Couldn’t load Google Calendar. Please retry."));
    };
    document.head.append(script);
  }));
}
const scope = "https://www.googleapis.com/auth/calendar.events.owned";
const authErrors = {
  popup_failed_to_open:
    "Your browser blocked Google’s sign-in window. Allow popups for Trippy, then try again.",
  popup_closed:
    "The Google window closed before authorization finished. If Google showed an error, check that your account has access to Trippy.",
  access_denied:
    "Google didn’t grant calendar access. Choose an allowed account and approve calendar access, or add stops individually.",
  invalid_client:
    "Google rejected Trippy’s OAuth client. Check the Google Cloud web client configuration.",
  origin_mismatch:
    "This site isn’t an authorized JavaScript origin for Trippy’s Google client.",
  invalid_scope: "Google rejected the requested Calendar permission.",
  unknown:
    "Google couldn’t authorize this connection. Try opening Trippy in a regular browser window.",
};
function authorize(google: Identity) {
  return new Promise<string>((resolve, reject) => {
    const stop = (code?: string) => {
      const reason =
        code && Object.hasOwn(authErrors, code)
          ? (code as keyof typeof authErrors)
          : "unknown";
      track(
        ("calendar_auth_" +
          reason) as `calendar_auth_${keyof typeof authErrors}`,
      );
      reject(Error(authErrors[reason]));
    };
    google.accounts.oauth2
      .initTokenClient({
        client_id: import.meta.env.VITE_GOOGLE_CLIENT_ID!,
        scope,
        include_granted_scopes: false,
        callback: (result) => {
          if (result.error || !result.access_token) return stop(result.error);
          if (
            result.scope &&
            !result.scope
              .split(" ")
              .some((s) =>
                [
                  scope,
                  "https://www.googleapis.com/auth/calendar.events",
                  "https://www.googleapis.com/auth/calendar",
                ].includes(s),
              )
          )
            return stop("access_denied");
          resolve(result.access_token);
        },
        error_callback: (e) => stop(e?.type),
      })
      .requestAccessToken();
  });
}
type Events = ReturnType<typeof calendarEvents>;
function draft(event: Events[number]) {
  const stamp = (iso: string) =>
    new Date(iso).toISOString().replace(/[-:]/g, "").replace(".000Z", "Z");
  return (
    "https://calendar.google.com/calendar/render?" +
    new URLSearchParams({
      action: "TEMPLATE",
      text: event.summary,
      location: event.location,
      dates: stamp(event.start.dateTime) + "/" + stamp(event.end.dateTime),
      ctz: event.start.timeZone,
    })
  );
}
export function GoogleCalendar({
  trip,
  busy,
  lock,
}: {
  trip: Trip;
  busy: boolean;
  lock: (value: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [google, setGoogle] = useState<Identity>();
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [drafts, setDrafts] = useState<Events>();
  const [done, setDone] = useState(false);
  const total = trip.plan.itinerary.reduce(
    (n, d) => n + d.activities.length,
    0,
  );
  async function open() {
    setDrafts(undefined);
    setDone(false);
    setError("");
    setProgress("");
    dialog.current?.showModal();
    if (!import.meta.env.VITE_GOOGLE_CLIENT_ID) {
      setError("Google Calendar is not configured for this environment.");
      return;
    }
    try {
      setGoogle(await loadGoogle());
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function individual() {
    lock(true);
    try {
      setDrafts(
        (await request<{ events: Events }>("/" + trip.id + "/calendar")).events,
      );
    } catch {
      setError(
        "Couldn’t load your saved stops. Please reopen the trip and try again.",
      );
    } finally {
      lock(false);
    }
  }
  async function add() {
    if (!google || busy) return;
    lock(true);
    setError("");
    setProgress("Waiting for Google…");
    let completed = 0;
    try {
      const token = await authorize(google);
      setProgress("Loading saved stops…");
      const { events } = await request<{
        events: ReturnType<typeof calendarEvents>;
      }>("/" + trip.id + "/calendar");
      for (const event of events) {
        setProgress(
          "Adding stop " + (completed + 1) + " of " + events.length + "…",
        );
        const result = await fetch(
          "https://www.googleapis.com/calendar/v3/calendars/primary/events",
          {
            method: "POST",
            headers: {
              Authorization: "Bearer " + token,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(event),
            redirect: "error",
            signal: AbortSignal.timeout(15000),
          },
        );
        if (!result.ok) {
          const reason = (await result.json().catch(() => null))?.error
            ?.errors?.[0]?.reason;
          if (result.status === 409 && reason === "duplicate") {
            completed++;
            continue;
          }
          throw Error(
            reason === "accessNotConfigured"
              ? "The Google Calendar API needs to be enabled for Trippy."
              : "Google couldn’t add this stop. Check calendar permissions and retry.",
          );
        }
        completed++;
      }
      track("calendar_exported");
      setDone(true);
    } catch (e) {
      setError(
        (completed ? completed + " stops processed. " : "") +
          (e as Error).message,
      );
    } finally {
      lock(false);
      setProgress("");
    }
  }
  return (
    <>
      <button disabled={busy} onClick={open}>
        <CalendarDays />
        Export to Calendar
      </button>
      <dialog
        className="calendarConnect"
        ref={dialog}
        data-private
        aria-label="Export to Calendar"
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <button
          disabled={busy}
          className="close"
          aria-label="Close calendar"
          onClick={() => dialog.current?.close()}
        >
          <X />
        </button>
        <h3>
          {done ? "Your trip is on Google Calendar" : "Export to Calendar"}
        </h3>
        {done ? (
          <a
            href="https://calendar.google.com/calendar/"
            target="_blank"
            rel="noreferrer"
          >
            Open Google Calendar ↗
          </a>
        ) : (
          <>
            <p>
              Add {total} saved stops to your primary Google Calendar in{" "}
              {trip.brief.destination} local time. Choose your Google account in
              the next step.
            </p>
            <p>This is a one-time copy. Later edits won’t sync.</p>
            {error && <p role="alert">{error}</p>}
            <button
              className="primary"
              disabled={busy || !google}
              onClick={add}
            >
              {progress || "Connect Google Calendar"}
            </button>
            {error &&
              !busy &&
              (drafts ? (
                <div className="calendarDrafts">
                  <p>Open each stop in Google Calendar and choose Save.</p>
                  {drafts.map((event) => (
                    <a
                      key={event.id}
                      href={draft(event)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {new Date(event.start.dateTime).toLocaleString("en-US", {
                        timeZone: event.start.timeZone,
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}{" "}
                      · {event.summary} ↗
                    </a>
                  ))}
                </div>
              ) : (
                <button className="individualEvents" onClick={individual}>
                  Add stops individually
                </button>
              ))}
          </>
        )}
      </dialog>
    </>
  );
}
