import { useState } from "react";
import type { Trip } from "../backend/storage";
import type { Day, alternatives } from "../backend/visits";
import { request } from "./client";
export type Editor = {
  trip: Trip;
  busy: boolean;
  lock: (v: boolean) => void;
  apply: (t: Trip) => void;
};
type Options = Awaited<ReturnType<typeof alternatives>>;
function stamp(date: string, minutes: number) {
  return new Date(Date.parse(date) + minutes * 60000)
    .toISOString()
    .slice(0, 19)
    .replace(/[-:]/g, "");
}
export function calendar(day: Day, index: number, city: string, zone: string) {
  const a = day.activities[index],
    start = a.startHour * 60 + (a.startMinute ?? 0);
  return (
    "https://calendar.google.com/calendar/render?" +
    new URLSearchParams({
      action: "TEMPLATE",
      text: a.name,
      location: a.name + ", " + city,
      ctz: zone,
      dates:
        stamp(day.date, start) +
        "/" +
        stamp(day.date, start + a.durationHours * 60),
      details: a.reason ?? "",
    })
  );
}
export function StopTools({
  editor,
  day,
  index: i,
  zone,
}: {
  editor: Editor;
  day: Day;
  index: number;
  zone?: string;
}) {
  const { trip, busy, lock, apply } = editor;
  const [options, setOptions] = useState<Options>();
  const [message, setMessage] = useState("");
  const a = day.activities[i];
  async function edit(action: string, osm?: string) {
    if (
      action === "remove" &&
      !confirm("Remove " + a.name + " and adjust the day?")
    )
      return;
    lock(true);
    setMessage(
      action === "options" ? "Checking nearby places…" : "Updating schedule…",
    );
    try {
      const result = await request<Trip | Options>(
        "/" + trip.id + "/days/" + day.date + "/edit",
        "POST",
        { index: i, name: a.name, action, osm },
      );
      if (Array.isArray(result)) {
        setOptions(result);
        setMessage(
          result.length ? "" : "No suitable mapped alternatives found.",
        );
      } else {
        apply(result);
        setOptions(undefined);
        setMessage("");
      }
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      lock(false);
    }
  }
  const canMove = (j: number) =>
    day.activities[j] &&
    !day.activities[j].locked &&
    !day.activities[j].meal &&
    !a.meal;
  return (
    <div className="stopTools" onClick={(e) => e.stopPropagation()}>
      {zone && (
        <a
          href={calendar(
            day,
            i,
            trip.brief.cityLabel ?? trip.brief.destination,
            zone,
          )}
          target="_blank"
          rel="noreferrer"
        >
          Google Calendar ↗
        </a>
      )}
      {a.place && (
        <details>
          <summary>{a.locked ? "Kept · Unlock" : "Edit stop"}</summary>
          <div className="stopActions">
            <button disabled={busy} onClick={() => edit("keep")}>
              {a.locked ? "Unlock" : "Keep"}
            </button>
            {!a.locked && (
              <>
                <button disabled={busy} onClick={() => edit("options")}>
                  Replace
                </button>
                {canMove(i - 1) && (
                  <button disabled={busy} onClick={() => edit("up")}>
                    Move up
                  </button>
                )}
                {canMove(i + 1) && (
                  <button disabled={busy} onClick={() => edit("down")}>
                    Move down
                  </button>
                )}
                {day.activities.length > 1 &&
                  !(a.meal && trip.brief.meals?.includes(a.meal)) && (
                    <button disabled={busy} onClick={() => edit("remove")}>
                      Remove
                    </button>
                  )}
              </>
            )}
          </div>
          {options?.map((o) => (
            <button
              className="optionStop"
              disabled={busy}
              key={o.place.osm}
              onClick={() => edit("replace", o.place.osm)}
            >
              {o.name} · {o.category} ·{" "}
              {o.status === "open" ? "Within hours" : "Hours unknown"}
            </button>
          ))}
          {message && <p role="status">{message}</p>}
        </details>
      )}
    </div>
  );
}
