import { useState, useRef, useEffect } from "react";
import { CalendarDays, X } from "lucide-react";
import { connectCalendar, takeCalendarReturn } from "./account";
import { request } from "./client";
import { track } from "./telemetry";
import type { calendarEvents } from "../backend/calendar";
import type { Trip } from "../backend/storage";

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
  const [connection, setConnection] = useState<{
    token: string;
    email?: string;
  }>();
  useEffect(() => {
    const returned = takeCalendarReturn();
    if (!returned || returned.tripId !== trip.id) return;
    if (returned.token)
      setConnection({ token: returned.token, email: returned.email });
    if (returned.error) {
      setError(returned.error);
      track("calendar_authorization_failed");
    }
    dialog.current?.showModal();
  }, [trip.id]);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");

  const [done, setDone] = useState(false);
  const total = trip.plan.itinerary.reduce(
    (n, d) => n + d.activities.length,
    0,
  );
  function open() {
    setDone(false);
    setError("");
    setProgress("");
    dialog.current?.showModal();
  }
  async function add() {
    if (busy) return;
    if (!connection) {
      lock(true);
      try {
        await connectCalendar(trip.id);
      } catch {
        setError("Couldn’t connect to Google Calendar. Try again.");
      } finally {
        lock(false);
      }
      return;
    }
    lock(true);
    setError("");

    let completed = 0;
    try {
      const token = connection.token;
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
          if (result.status === 401 || result.status === 403)
            setConnection(undefined);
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
      setConnection(undefined);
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
        onClose={() => setConnection(undefined)}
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
              {trip.brief.destination} local time.{" "}
              {connection
                ? "Connected to " +
                  (connection.email || "Google Calendar") +
                  "."
                : "You’ll return here after choosing your Google account."}
            </p>
            <p>This is a one-time copy. Later edits won’t sync.</p>
            {error && <p role="alert">{error}</p>}
            <button className="primary" disabled={busy} onClick={add}>
              {progress ||
                (connection
                  ? "Add Trip to Calendar"
                  : "Connect Google Calendar")}
            </button>
          </>
        )}
      </dialog>
    </>
  );
}
