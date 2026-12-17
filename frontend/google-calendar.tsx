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
        callback: (data: { access_token?: string }) => void;
        error_callback: () => void;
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
function authorize(google: Identity) {
  return new Promise<string>((resolve, reject) => {
    const stop = () =>
      reject(
        Error(
          "Google Calendar wasn’t connected. Allow the popup and approve calendar access to continue.",
        ),
      );
    google.accounts.oauth2
      .initTokenClient({
        client_id: import.meta.env.VITE_GOOGLE_CLIENT_ID!,
        scope: "https://www.googleapis.com/auth/calendar.events.owned",
        include_granted_scopes: false,
        callback: (result) =>
          result.access_token ? resolve(result.access_token) : stop(),
        error_callback: stop,
      })
      .requestAccessToken();
  });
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
  const [done, setDone] = useState(false);
  const total = trip.plan.itinerary.reduce(
    (n, d) => n + d.activities.length,
    0,
  );
  async function open() {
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
  async function add() {
    if (!google || busy) return;
    lock(true);
    setError("");
    setProgress("Waiting for Google…");
    let completed = 0;
    try {
      const token = await authorize(google);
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
        Google Calendar
      </button>
      <dialog
        className="calendarConnect"
        ref={dialog}
        data-private
        aria-label="Google Calendar"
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
          {done
            ? "Your trip is on Google Calendar"
            : "Add trip to Google Calendar"}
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
              Add {total} saved stops to your primary calendar in{" "}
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
              {progress || "Connect and add trip"}
            </button>
          </>
        )}
      </dialog>
    </>
  );
}
