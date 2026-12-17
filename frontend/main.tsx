import { startMonitoring, track, pageView } from "./telemetry";
import { callback, signedIn, calendarReturn } from "./account";
import { AccountMenu, defaultsForTrips } from "./account-menu";
import { GoogleCalendar } from "./google-calendar";
import { StopTools } from "./stop-tools";
import { DayMap, useRoute, links, mapsUrl } from "./day-map";
import type { Route } from "../backend/places";
import { Fragment } from "react";
import { Destination } from "./destination";
import { Voice } from "./voice";

import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { DayPicker, type DateRange } from "react-day-picker";
import {
  Send,
  SlidersHorizontal,
  Compass,
  BriefcaseBusiness,
  MapPin,
  Footprints,
  CalendarDays,
  Gamepad2,
  Gem,
  Music,
  Camera,
  Wine,
  ChevronDown,
  Utensils,
  Coffee,
  Landmark,
  Trees,
  Sun,
  ShoppingBag,
  Mountain,
  Sparkles,
  ArrowRight,
  Trash2,
  Pencil,
  LoaderCircle,
  Bookmark,
  ChevronRight,
  X,
} from "lucide-react";
import "react-day-picker/style.css";
import "@fontsource-variable/dm-sans";
import "./style.css";
import { apiBase, request } from "./client";
import type { Trip } from "../backend/storage";
import type { Brief } from "../backend/planner";

const interests = [
  ["Food", Utensils, "#ec7344"],
  ["Coffee", Coffee, "#a06133"],
  ["Sightseeing", Landmark, "#9564cf"],
  ["Fun & games", Gamepad2, "#dc5280"],
  ["Hidden gems", Gem, "#2579d9"],
  ["Outdoors", Trees, "#269961"],
  ["Relaxation", Sun, "#e59c15"],
  ["Live music", Music, "#aa54c6"],
  ["Bars", Wine, "#e47846"],
  ["Museums", Camera, "#2a948e"],
  ["Adventure", Mountain, "#347ee4"],
  ["Shopping", ShoppingBag, "#d75991"],
] as const;
const iso = (d: Date) =>
  [
    String(d.getFullYear()).padStart(4, "0"),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
const date = (s: string) => new Date(s + "T12:00:00");
const short = (d: Date) =>
  d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
function rangeLabel(from: Date, to: Date) {
  const start =
    short(from) +
    (from.getFullYear() !== to.getFullYear() ? ", " + from.getFullYear() : "");
  return (
    (iso(from) === iso(to) ? start : start + " – " + short(to)) +
    ", " +
    to.getFullYear()
  );
}
const dates = (b: Brief) => rangeLabel(date(b.start), date(b.end));
const numDays = (from: Date, to: Date) =>
  1 + (Date.parse(iso(to)) - Date.parse(iso(from))) / 86400000;
function Planner({
  initial,
  save,
  busy,
}: {
  initial?: Brief;
  save: (b: Brief, signal: AbortSignal) => void;
  busy: boolean;
}) {
  const [meals, setMeals] = useState<NonNullable<Brief["meals"]>>(
    initial?.meals ?? [],
  );
  const [range, setRange] = useState<DateRange | undefined>(
    initial ? { from: date(initial.start), to: date(initial.end) } : undefined,
  );
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(range);
  const [month, setMonth] = useState(new Date());
  function openDates() {
    setDraft(range);
    setMonth(range?.from ?? new Date());
    dialog.current?.showModal();
  }
  const duration = range?.from && range.to ? numDays(range.from, range.to) : 0;
  const generation = useRef<AbortController | null>(null);
  const [line, ...rest] = (initial?.preferences ?? "").split("\n");
  const [notes, setNotes] = useState(
    line.startsWith("Interests: ")
      ? rest.join("\n")
      : (initial?.preferences ?? ""),
  );
  const [tags, setTags] = useState(
    line.startsWith("Interests: ")
      ? line.slice(11).split(", ")
      : initial
        ? []
        : defaultsForTrips(),
  );
  const [panel, setPanel] = useState("");
  const paceQuestion = "How full should each day feel?";
  const [pace, setPace] = useState(
    initial?.answers?.find((a) => a.question === paceQuestion)?.answer ?? "",
  );
  const [previous, setPrevious] = useState(
    initial?.answers?.filter((a) => a.question !== paceQuestion) ?? [],
  );
  const preferences = [
    tags.length ? "Interests: " + tags.join(", ") : "",
    notes,
  ]
    .filter(Boolean)
    .join("\n");
  const answers = [
    ...previous,
    ...(pace ? [{ question: paceQuestion, answer: pace }] : []),
  ].slice(-3);
  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          if (!range?.from || !range.to) {
            openDates();
            return;
          }
          generation.current = new AbortController();
          save(
            {
              destination: String(f.get("cityName")),
              cityId: Number(f.get("cityId")),
              start: iso(range.from),
              end: iso(range.to),
              currency: initial?.currency ?? "USD",
              answers,
              preferences,
              meals,
            },
            generation.current.signal,
          );
        }}
      >
        <fieldset disabled={busy}>
          <div className="grid">
            <Destination initial={initial} />
            <div>
              Travel dates
              <button type="button" className="field" onClick={openDates}>
                <CalendarDays />
                {range?.from && range.to ? (
                  rangeLabel(range.from, range.to)
                ) : (
                  <span className="muted">Select dates</span>
                )}
                <ChevronDown className="end" />
              </button>
            </div>
          </div>
          <div className="tripNotes">
            <label htmlFor="trip-notes">
              What would you love to do? <small>Optional</small>
            </label>
            <div className="noteField">
              <textarea
                id="trip-notes"
                name="notes"
                autoComplete="off"
                maxLength={800}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Tell Trippy about the places, food or experiences you have in mind…"
              />
              <Voice
                compact
                disabled={busy}
                onText={(t) =>
                  setNotes((n) => (n + " " + t).trim().slice(0, 800))
                }
              />
            </div>
          </div>
          <div className="preferences">
            <div className="optionBar">
              {(
                [
                  ["Interests", Compass, tags.length],
                  ["Meals", Utensils, meals.length],
                  ["Travel style", SlidersHorizontal, answers.length],
                ] as const
              ).map(([label, Icon, count]) => (
                <button
                  type="button"
                  key={label}
                  aria-label={label}
                  aria-expanded={panel === label}
                  aria-controls={panel === label ? "trip-options" : undefined}
                  onClick={() => setPanel(panel === label ? "" : label)}
                >
                  <Icon />
                  {label}
                  {count > 0 ? <span>{count}</span> : <ChevronDown />}
                </button>
              ))}
            </div>
            {panel && (
              <div className="preferencesBody" id="trip-options">
                {panel === "Interests" && (
                  <div>
                    <div className="interestHeading">
                      <span id="interestLabel">What are you into?</span>
                      {tags.length > 0 && (
                        <button type="button" onClick={() => setTags([])}>
                          Clear ({tags.length})
                        </button>
                      )}
                    </div>
                    <div
                      className="tags interests"
                      id="interests"
                      role="group"
                      aria-labelledby="interestLabel"
                    >
                      {interests.map(([name, Icon, color]) => (
                        <button
                          type="button"
                          key={name}
                          aria-pressed={tags.includes(name)}
                          onClick={() =>
                            setTags(
                              tags.includes(name)
                                ? tags.filter((x) => x !== name)
                                : [...tags, name],
                            )
                          }
                        >
                          <Icon color={color} />
                          {name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {panel === "Meals" && (
                  <div>
                    Meals to plan each day
                    <div className="meals">
                      {(["Breakfast", "Lunch", "Dinner"] as const).map((m) => (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={meals.includes(m)}
                          key={m}
                          onClick={() =>
                            setMeals(
                              meals.includes(m)
                                ? meals.filter((x) => x !== m)
                                : [...meals, m],
                            )
                          }
                        >
                          {m}
                          <span />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {panel === "Travel style" && (
                  <div>
                    Daily pace
                    <div className="tags pace">
                      {["Take it slow", "A balanced day", "Pack it in"].map(
                        (p) => (
                          <button
                            type="button"
                            key={p}
                            aria-pressed={pace === p}
                            onClick={() => setPace(pace === p ? "" : p)}
                          >
                            {p}
                          </button>
                        ),
                      )}
                    </div>
                    {previous.length > 0 && (
                      <div className="tags">
                        {previous.map((a) => (
                          <button
                            type="button"
                            key={a.question}
                            aria-label={"Remove " + a.answer}
                            onClick={() =>
                              setPrevious(previous.filter((x) => x !== a))
                            }
                          >
                            {a.answer}
                            <X />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
          <button className="primary">
            {busy ? (
              <>
                <LoaderCircle className="spin" />
                {duration > 1
                  ? "Planning " + duration + " days…"
                  : "Planning your trip…"}
              </>
            ) : (
              <>
                <Sparkles />
                {initial ? "Update itinerary" : "Let’s plan my trip"}
                <ArrowRight />
              </>
            )}
          </button>
        </fieldset>
        {busy && generation.current && (
          <button
            type="button"
            className="clear-dates"
            onClick={() => generation.current?.abort()}
          >
            Cancel planning
          </button>
        )}
        <dialog ref={dialog}>
          <button
            aria-label="Close"
            type="button"
            className="close"
            onClick={() => dialog.current?.close()}
          >
            <X />
          </button>
          <h3>Travel dates</h3>
          <p aria-live="polite" className="date-hint">
            {!draft?.from ? (
              "Choose a start date"
            ) : !draft.to ? (
              <>
                Start {short(draft.from)} · Choose an end date
                <br />
                Apply now for a one-day trip.
              </>
            ) : (
              <>
                {" "}
                {numDays(draft.from, draft.to)}{" "}
                {numDays(draft.from, draft.to) === 1 ? "day" : "days"} ·{" "}
                {rangeLabel(draft.from, draft.to)}
                <br />
                Pick a date to start a new range.
              </>
            )}
          </p>
          <DayPicker
            mode="range"
            selected={draft}
            month={month}
            onMonthChange={setMonth}

            onSelect={(_, clicked) => {
              if (!draft?.from || draft.to || clicked < draft.from)
                setDraft({ from: clicked });
              else setDraft({ from: draft.from, to: clicked });
            }}
          />
          <button
            type="button"
            className="clear-dates"
            onClick={() => setDraft(undefined)}
          >
            Clear dates
          </button>
          <button
            type="button"
            className="primary"
            disabled={!draft?.from}
            onClick={() => {
              if (draft?.from)
                setRange({ from: draft.from, to: draft.to ?? draft.from });
              dialog.current?.close();
            }}
          >
            Apply dates
          </button>
        </dialog>
      </form>
    </>
  );
}
type Day = Trip["plan"]["itinerary"][number];
function stopTime(a: Day["activities"][number]) {
  return [a.startHour, a.startMinute ?? 0]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}
function Activities({
  day,
  brief,
  route,
  focusStop,
  selectedStop,
  main = false,
}: {
  day: Day;
  brief: Brief;
  route?: Route | null;
  selectedStop?: number | null;
  focusStop?: (i: number) => void;
  main?: boolean;
}) {
  const city = brief.cityLabel ?? brief.destination;
  return (
    <>
      {day.activities.map((a, i) => {
        const mapped = focusStop && route?.places[i];
        const leg = a.walkFromPrevious ?? route?.legs[i - 1];
        return (
          <Fragment key={stopTime(a)}>
            {i > 0 && leg && (
              <div className="transfer">
                <Footprints aria-hidden="true" />
                <span>
                  {leg.estimated ? "≈ " : ""}
                  {leg.minutes} min walk ·{" "}
                  {leg.meters < 1000
                    ? leg.meters + " m"
                    : (leg.meters / 1000).toFixed(1) + " km"}
                </span>
              </div>
            )}
            <div
              className={mapped ? "row mappedStop" : "row"}
              aria-current={selectedStop === i ? "location" : undefined}
              id={main ? "stop-" + i : undefined}
              onClick={
                mapped
                  ? (event) => {
                      if (!(event.target as Element).closest("a")) focusStop(i);
                    }
                  : undefined
              }
            >
              <time>{stopTime(a)}</time>
              <div>
                <small className="category">
                  {main && <span className="stopNumber">{i + 1}</span>}
                  {a.meal ?? a.category ?? "Activity"} · {a.durationHours} hr
                </small>
                {mapped ? (
                  <button
                    className="focusStop"
                    type="button"
                    title="Show on day map"
                  >
                    {a.name} <MapPin size={15} />
                  </button>
                ) : main && route !== undefined ? (
                  <a
                    className="focusStop"
                    href={mapsUrl(a.name, city)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {a.name} ↗
                  </a>
                ) : (
                  <strong>{a.name}</strong>
                )}
                {a.reason && <p>{a.reason}</p>}
                {links(a.name, city, route?.places[i]?.website)}
              </div>
            </div>
          </Fragment>
        );
      })}
    </>
  );
}
function Replan({
  trip,
  day,
  close,
  seed,
  suggest,
  scope,
  selected,
  apply,
  lock,
}: {
  trip: Trip;
  day: Day;
  seed: string;
  close: () => void;
  suggest: (day: Day, instruction: string) => void;
  scope: "day" | "stops" | "trip";
  selected: number[];
  apply: (trip: Trip) => void;
  lock: (busy: boolean) => void;
}) {
  const [instruction, setInstruction] = useState(seed);

  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    setPending(true);
    lock(true);
    setError("");
    const path = "/" + trip.id + "/days/" + day.date;
    try {
      if (scope === "trip") {
        if (
          !confirm(
            "Replace every day of this trip? This will overwrite the saved itinerary.",
          )
        )
          return;
        const preferences = [trip.brief.preferences, instruction.trim()]
          .filter(Boolean)
          .join("\n");
        if (preferences.length > 1000)
          throw Error(
            "Please shorten your request or edit the original trip notes.",
          );
        apply(
          await request<Trip>("/" + trip.id, "PUT", {
            ...trip.brief,
            preferences,
          }),
        );
        return;
      }
      suggest(
        await request<Day>(path, "POST", {
          instruction:
            instruction.trim() ||
            "Choose different nearby places matching my interests.",
          selected:
            scope === "stops"
              ? selected.map((index) => ({
                  index,
                  name: day.activities[index].name,
                }))
              : undefined,
        }),
        instruction,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Try again.");
    } finally {
      setPending(false);
      lock(false);
    }
  }
  return (
    <form
      className="replan"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <label>
        What would you change?{scope !== "day" && " (optional)"}
        <textarea
          autoFocus
          required={scope === "day"}
          disabled={pending}
          maxLength={400}
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          placeholder={
            scope === "stops"
              ? "Try a quieter café or a local museum…"
              : scope === "trip"
                ? "More outdoor activities and slower mornings…"
                : "Keep the morning free and find an indoor activity after lunch."
          }
        />
      </label>

      {scope === "day" && (
        <div className="dayHints">
          {["Less walking", "More hidden gems", "Make it more playful"].map(
            (text) => (
              <button
                key={text}
                type="button"
                disabled={pending}
                onClick={() =>
                  setInstruction((old) =>
                    [old, text].filter(Boolean).join(". ").slice(0, 400),
                  )
                }
              >
                {text}
              </button>
            ),
          )}
        </div>
      )}
      <Voice
        disabled={pending}
        onText={(t) =>
          setInstruction((n) => (n + " " + t).trim().slice(0, 400))
        }
      />
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button type="button" disabled={pending} onClick={close}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={
            pending ||
            (scope === "day" && !instruction.trim()) ||
            (scope === "stops" && !selected.length)
          }
        >
          {pending ? <LoaderCircle className="spin" /> : <Sparkles />}
          {pending
            ? "Replanning…"
            : scope === "trip"
              ? "Replan entire trip"
              : "Preview changes"}
        </button>
      </div>
    </form>
  );
}
function App({ authError }: { authError: string }) {
  const [page, setPage] = useState<"plan" | "list" | "detail" | "edit">("plan");

  const [trip, setTrip] = useState<Trip>();
  const [list, setList] = useState<Trip[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void startMonitoring(apiBase);
    const id = calendarReturn?.tripId;
    if (id) void run(async () => show("detail", await request<Trip>("/" + id)));
  }, []);
  useEffect(() => pageView(page), [page]);
  function show(p: typeof page, t?: Trip) {
    setError("");

    setTrip(t);
    setPage(p);
    window.scrollTo(0, 0);
  }
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      if (!(e instanceof Error && e.name === "AbortError"))
        setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }
  function saved() {
    run(async () => {
      setList(await request<Trip[]>(""));
      show("list");
    });
  }
  const planning = page === "plan" || page === "edit";
  return (
    <>
      <a className="skipLink" href="#main">
        Skip to content
      </a>
      <header>
        <nav>
          <button
            className="brand"
            disabled={busy}
            onClick={() => show("plan")}
          >
            <Send />
            Trippy
          </button>
          <div className="tabs">
            <button
              disabled={busy}
              className={planning ? "active" : ""}
              onClick={() => show("plan")}
            >
              <Compass />
              Plan a trip
            </button>
            <button
              disabled={busy}
              className={!planning ? "active" : ""}
              onClick={saved}
            >
              <BriefcaseBusiness />
              My trips
            </button>
          </div>
          <AccountMenu
            busy={busy}
            saved={saved}
            authError={authError}
            interests={interests.map(([name]) => name)}
          />
        </nav>
      </header>
      <main id="main">
        <div className="hero">
          <h1>
            {page === "plan"
              ? "Where to next?"
              : page === "list"
                ? "My trips"
                : page === "edit"
                  ? "Edit your trip"
                  : trip?.brief.destination}
          </h1>
          <p>
            {page === "plan"
              ? "Let’s find things you’ll love doing."
              : page === "list"
                ? signedIn
                  ? "Your saved trips are available across devices."
                  : "Guest trips are available in this browser."
                : page === "edit"
                  ? "Updating replaces all days. Use Replan day for smaller changes."
                  : trip && dates(trip.brief)}
          </p>
        </div>
        <section className={page === "detail" ? "workspace" : ""}>
          {planning && (
            <Planner
              key={page}
              initial={trip?.brief}
              busy={busy}
              save={(b, signal) =>
                run(async () =>
                  show(
                    "detail",
                    await request<Trip>(
                      trip ? "/" + trip.id : "",
                      trip ? "PUT" : "POST",
                      b,
                      signal,
                    ),
                  ),
                )
              }
            />
          )}
          {page === "list" &&
            (list.length ? (
              list.map((t) => (
                <button
                  key={t.id}
                  className="row"
                  disabled={busy}
                  onClick={() => show("detail", t)}
                >
                  <MapPin />
                  <div>
                    <b>{t.brief.cityLabel ?? t.brief.destination}</b>
                    <p>
                      {dates(t.brief)} · {t.plan.itinerary.length}{" "}
                      {t.plan.itinerary.length === 1 ? "day" : "days"}
                    </p>
                  </div>
                  <ChevronRight />
                </button>
              ))
            ) : (
              <div className="empty">
                <Bookmark />
                <h2>No trips yet</h2>
                <button className="primary" onClick={() => show("plan")}>
                  Plan your first trip
                </button>
              </div>
            ))}
          {page === "detail" && trip && (
            <>
              <div className="tools">
                <b>
                  {trip.plan.itinerary.length}{" "}
                  {trip.plan.itinerary.length === 1 ? "day" : "days"} in{" "}
                  {trip.brief.destination}
                </b>
                <GoogleCalendar trip={trip} lock={setBusy} busy={busy} />
                <button disabled={busy} onClick={() => show("edit", trip)}>
                  <Pencil />
                  Edit
                </button>
                <button
                  disabled={busy}
                  onClick={() => {
                    if (confirm("Delete this trip permanently?"))
                      run(async () => {
                        await request("/" + trip.id, "DELETE");
                        setList(await request<Trip[]>(""));
                        show("list");
                      });
                  }}
                >
                  <Trash2 />
                  Delete
                </button>
              </div>
              <Workspace
                key={trip.id}
                trip={trip}
                apply={setTrip}
                lock={setBusy}
                busy={busy}
              />
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <footer className="travelNotice">
            Trippy is a personal AI trip planner. Sign in with Google to access
            saved trips across devices or connect Google Calendar to export your
            itinerary.
            <br />
            AI suggestions may be wrong. Verify all details with official
            sources and use Trippy at your own risk.
            <br />
            Trippy uses masked session recordings to improve the planner.{" "}
            <a href="/privacy.html" target="_blank" rel="noreferrer">
              Privacy Policy
            </a>
          </footer>
        </section>
      </main>
    </>
  );
}
window.addEventListener("storage", (e) => {
  if (e.key === "trippy-session" || e.key === null) location.reload();
});
callback()
  .then(
    () => "",
    (e) => e.message,
  )
  .then((authError) =>
    createRoot(document.getElementById("root")!).render(
      <App authError={authError} />,
    ),
  );

function Workspace({
  trip,
  apply,
  lock,
  busy,
}: {
  trip: Trip;
  apply: (t: Trip) => void;
  lock: (busy: boolean) => void;
  busy: boolean;
}) {
  const [index, setIndex] = useState(0);
  const [filter, setFilter] = useState("");
  const [seed, setSeed] = useState<string>();
  const [scope, setScope] = useState<"day" | "stops" | "trip">("day");
  const [selected, setSelected] = useState<number[]>([]);
  const [preview, setPreview] = useState<Day>();
  const [saveError, setSaveError] = useState("");
  const review = useRef<HTMLDivElement>(null);
  const original = trip.plan.itinerary[index];
  const day = preview ?? original;
  useEffect(() => {
    setSelectedStop(null);
    if (preview) {
      review.current?.focus({ preventScroll: true });
      review.current?.scrollIntoView({ block: "start" });
    }
  }, [day, preview]);
  async function savePreview() {
    if (!preview || busy) return;
    lock(true);
    setSaveError("");
    try {
      const updated = await request<Trip>(
        "/" + trip.id + "/days/" + preview.date,
        "PATCH",
        { activities: preview.activities },
      );
      apply(updated);
      setPreview(undefined);
      setSeed(undefined);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Could not save this day.");
    } finally {
      lock(false);
    }
  }
  const [selectedStop, setSelectedStop] = useState<number | null>(null);
  const mapFocus = useRef<((index: number) => void) | null>(null);
  const route = useRoute(trip.id, original, preview);
  const [chat, setChat] = useState(false);
  function closeChat() {
    if (!busy) {
      setChat(false);
      setSeed(undefined);
    }
  }
  const ideas = (trip.plan.recommendations ?? [])
    .map((a, i) => ({ ...a, detour: route?.detours?.[i] }))
    .sort(
      (a, b) => (a.detour?.meters ?? Infinity) - (b.detour?.meters ?? Infinity),
    );
  const groups = [...new Set(ideas.map((a) => a.category))];
  function ask(message: string, mode: typeof scope = "day") {
    setScope(mode);
    setSelected([]);
    setFilter("");
    setChat(true);
    setSeed(message);
  }
  return (
    <div className="split">
      {!preview && (
        <button
          className="askButton"
          aria-label="Ask Trippy"
          aria-expanded={chat}
          disabled={busy}
          onClick={() => {
            if (chat) closeChat();
            else {
              track("assistant_opened");
              setChat(true);
            }
          }}
        >
          <Sparkles />
          <span>Ask Trippy</span>
        </button>
      )}
      {chat && (
        <div
          className="assistant"
          role="dialog"
          aria-label="Ask Trippy"
          onKeyDown={(e) => {
            if (e.key === "Escape") closeChat();
          }}
        >
          <button
            className="close"
            disabled={busy}
            aria-label="Close assistant"
            onClick={closeChat}
          >
            <X />
          </button>
          <h3>
            <Sparkles />
            Ask Trippy
          </h3>
          <p>
            {seed === undefined
              ? "What would you like to change?"
              : scope === "trip"
                ? "Replan every day of your trip"
                : scope === "stops"
                  ? "Choose stops to replace on day " + (index + 1)
                  : "Replan day " + (index + 1)}
          </p>
          {seed === undefined ? (
            <div className="suggestions">
              <button disabled={busy} onClick={() => ask("", "stops")}>
                <Pencil />
                Edit stops
              </button>
              <button disabled={busy} onClick={() => ask("")}>
                <CalendarDays />
                Replan day
              </button>
              <button disabled={busy} onClick={() => ask("", "trip")}>
                <BriefcaseBusiness />
                Replan entire trip
              </button>
            </div>
          ) : (
            <>
              {scope === "stops" && (
                <div className="stopPicker">
                  {original.activities.map((a, i) => (
                    <div className="pickStop" key={a.name + i}>
                      <label>
                        <input
                          type="checkbox"
                          disabled={busy || a.locked}
                          checked={selected.includes(i)}
                          onChange={() =>
                            setSelected((old) =>
                              old.includes(i)
                                ? old.filter((n) => n !== i)
                                : [...old, i],
                            )
                          }
                        />
                        <span>{a.name}</span>
                      </label>
                      <StopTools
                        editor={{
                          trip,
                          busy,
                          lock,
                          apply: (t) => {
                            setSelected([]);
                            apply(t);
                          },
                        }}
                        day={original}
                        index={i}
                      />
                    </div>
                  ))}
                </div>
              )}
              <Replan
                scope={scope}
                selected={selected}
                apply={(t) => {
                  apply(t);
                  setChat(false);
                  setSeed(undefined);
                  setIndex(0);
                }}
                key={day.date + seed}
                day={day}
                trip={trip}
                seed={seed}
                close={closeChat}
                lock={lock}
                suggest={(next, instruction) => {
                  setSeed(instruction);
                  setChat(false);
                  setSaveError("");
                  setPreview(next);
                }}
              />
            </>
          )}
        </div>
      )}
      <div className="schedule">
        <div className="switcher">
          <button
            disabled={busy}
            aria-pressed={!filter}
            onClick={() => setFilter("")}
          >
            Itinerary
          </button>
          <button
            disabled={busy || seed !== undefined}
            aria-pressed={!!filter}
            onClick={() => {
              track("recommendations_opened");
              setFilter("All");
            }}
          >
            Recommended
          </button>
        </div>
        <div className="days">
          {trip.plan.itinerary.map((d, i) => (
            <button
              key={d.date}
              disabled={busy || seed !== undefined}
              aria-pressed={index === i}
              onClick={() => {
                track("day_selected");
                setIndex(i);
              }}
            >
              <span>Day {i + 1}</span>
              {short(date(d.date))}
            </button>
          ))}
        </div>
        {preview && (
          <div
            className="dayReview"
            ref={review}
            tabIndex={-1}
            aria-label="Review suggested day"
            role="region"
          >
            <div>
              <Sparkles />
              <strong>Suggested day</strong>
              <span>Not saved</span>
            </div>
            <div className="reviewActions">
              <button
                disabled={busy}
                onClick={() => {
                  setPreview(undefined);
                  setSeed(undefined);
                }}
              >
                Discard
              </button>
              <button
                disabled={busy}
                onClick={() => {
                  setPreview(undefined);
                  setChat(true);
                }}
              >
                Revise
              </button>
              <button className="primary" disabled={busy} onClick={savePreview}>
                {busy && <LoaderCircle className="spin" />}Save day
              </button>
            </div>
            {saveError && <p role="alert">{saveError}</p>}
          </div>
        )}
        {filter ? (
          <div className="ideas">
            <p>
              Extra ideas for {short(date(day.date))}. Preview a change before
              adding it.
            </p>
            {!ideas.length ? (
              <p>
                No extra ideas saved for this trip. Edit the trip to generate
                new suggestions.
              </p>
            ) : (
              <>
                <details className="ranking">
                  <summary>How Trippy picks places</summary>
                  <p>
                    {ideas.some((a) => a.place)
                      ? "Trippy searches OpenStreetMap for nearby venues and ranks them by your interests, proximity and variety. The AI chooses from that shortlist. "
                      : ""}
                    For each suggestion, it checks how much distance it would
                    add before, between or after today’s stops. Smaller detours
                    come first within each category. Unmatched places come last.
                  </p>
                  <p>
                    These are straight-line estimates. The itinerary shows
                    walking routes where available. Meal times and fixed
                    activities stay in place when Trippy sorts flexible stops.
                  </p>
                </details>
                <div className="tags">
                  {["All", ...groups].map((g) => (
                    <button
                      key={g}
                      aria-pressed={filter === g}
                      onClick={() => setFilter(g)}
                    >
                      {g}
                    </button>
                  ))}
                </div>
                {groups
                  .filter((g) => filter === "All" || g === filter)
                  .map((g) => (
                    <article key={g}>
                      <h3>{g}</h3>
                      {ideas
                        .filter((a) => a.category === g)
                        .map((a) => (
                          <div className="idea" key={a.name}>
                            <strong>{a.name}</strong>
                            {a.detour && (
                              <small className="detour">
                                +
                                {a.detour.meters < 1000
                                  ? a.detour.meters + " m"
                                  : (a.detour.meters / 1000).toFixed(1) +
                                    " km"}{" "}
                                estimated ·{" "}
                                {a.detour.before === 0
                                  ? "Before stop 1"
                                  : a.detour.before === day.activities.length
                                    ? "After stop " + a.detour.before
                                    : "Between stops " +
                                      a.detour.before +
                                      " and " +
                                      (a.detour.before + 1)}
                              </small>
                            )}
                            <p>{a.reason}</p>
                            {links(
                              a.name,
                              trip.brief.cityLabel ?? trip.brief.destination,
                            )}
                            <button
                              disabled={busy}
                              onClick={() =>
                                ask(
                                  "Include " +
                                    a.name +
                                    " and keep the rest of the day as similar as possible.",
                                )
                              }
                            >
                              Try on day {index + 1}
                              <ArrowRight />
                            </button>
                          </div>
                        ))}
                    </article>
                  ))}
              </>
            )}
          </div>
        ) : (
          <div className="dayLayout">
            <article className="timeline">
              <h3>
                {date(day.date).toLocaleDateString("en-US", {
                  weekday: "long",
                  month: "long",
                  day: "numeric",
                })}
              </h3>
              <Voice
                key={day.date}
                prompt={day.activities
                  .map(
                    (a) =>
                      stopTime(a) + ". " + a.name + ". " + (a.reason ?? ""),
                  )
                  .join(" ")}
                disabled={seed !== undefined || busy}
              />
              <Activities
                day={day}
                brief={trip.brief}
                route={route}
                selectedStop={selectedStop}
                focusStop={(i) => {
                  track("stop_selected");
                  mapFocus.current?.(i);
                }}
                main
              />
            </article>
            <div className="side">
              <DayMap
                day={day}
                route={route}
                mapFocus={mapFocus}
                onSelect={setSelectedStop}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
