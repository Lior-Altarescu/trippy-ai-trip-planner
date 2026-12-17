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
  useEffect(() => {
    const returned = takeCalendarReturn();
    if (!returned || returned.tripId !== trip.id) return;
    if (returned.token) void exportStops(returned.token);
    if (returned.error) {
      setError(returned.error);
      track("calendar_authorization_failed");
    }
    dialog.current?.showModal();
  }, [trip.id]);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");

  const [exported, setExported] = useState<Trip>();
  const done = exported === trip;
  const total = trip.plan.itinerary.reduce(
    (n, d) => n + d.activities.length,
    0,
  );
  function open() {
    setError("");
    setProgress("");
    dialog.current?.showModal();
  }
  async function add() {
    if (busy) return;
    lock(true);
    try {
      await connectCalendar(trip.id);
    } catch {
      setError("Couldn’t connect to Google Calendar. Try again.");
      lock(false);
    }
  }
  async function exportStops(token: string) {
    lock(true);
    setError("");

    let completed = 0;
    try {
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
      setExported(trip);
      dialog.current?.close();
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
      {done ? (
        <a
          href="https://calendar.google.com/calendar/"
          target="_blank"
          rel="noreferrer"
        >
          Trip added · Open Google Calendar ↗
        </a>
      ) : (
        <button disabled={busy} onClick={open}>
          <CalendarDays />
          Export to Calendar
        </button>
      )}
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
        <h3>Export to Calendar</h3>
        {progress ? (
          <p role="status">{progress}</p>
        ) : (
          <>
            <p>
              After you approve access, Trippy will add {total} saved stops to
              your selected Google account’s primary calendar in{" "}
              {trip.brief.destination} local time.
            </p>
            <p>This is a one-time copy. Later edits won’t sync.</p>
            {error && <p role="alert">{error}</p>}
            <button className="primary" disabled={busy} onClick={add}>
              Connect and Export
            </button>
          </>
        )}
      </dialog>
    </>
  );
}
