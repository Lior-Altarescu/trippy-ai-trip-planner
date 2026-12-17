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
export function StopTools({
  editor,
  day,
  index: i,
}: {
  editor: Editor;
  day: Day;
  index: number;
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
      {a.place && (
        <details>
          <summary>{a.locked ? "Kept · Unlock" : "More actions"}</summary>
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
              {o.name} · {o.category}
            </button>
          ))}
          {message && <p role="status">{message}</p>}
        </details>
      )}
    </div>
  );
}
