import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  BriefcaseBusiness,
  ChevronDown,
  ChevronRight,
  LogOut,
  Settings2,
  UserRound,
} from "lucide-react";
import {
  sessionProfile,
  currentProfile,
  signedIn,
  google,
  logout,
} from "./account";
import { allowReplay, monitoringReady } from "./telemetry";

const initial = signedIn ? sessionProfile() : undefined;
const defaultsKey = "trippy-interests-" + (initial?.id ?? "guest");
export function defaultsForTrips(): string[] {
  try {
    const values = JSON.parse(localStorage.getItem(defaultsKey) ?? "[]");
    return Array.isArray(values)
      ? values.filter((v) => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

export function AccountMenu({
  busy,
  saved,
  authError,
  interests,
}: {
  busy: boolean;
  saved: () => void;
  authError: string;
  interests: string[];
}) {
  const [open, setOpen] = useState(!!authError);
  const [prefs, setPrefs] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(authError);
  const [person, setPerson] = useState(initial);
  const [retried, retry] = useState(false);
  const [failedPhoto, setFailedPhoto] = useState<string>();
  const [ready, setReady] = useState(monitoringReady);
  const [replay, setReplay] = useState(false);
  const [tags, setTags] = useState(defaultsForTrips);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const settings = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!signedIn || (initial?.photo && initial.email && !retried)) return;
    let active = true;
    currentProfile()
      .then((fresh) => {
        if (!active || !fresh) return;
        setPerson((old) => ({
          ...fresh,
          photo: fresh.photo || old?.photo || "",
          email: fresh.email || old?.email || "",
          name: fresh.name === "Traveler" && old ? old.name : fresh.name,
        }));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [retried]);
  useEffect(() => {
    const readyNow = () => setReady(true);
    window.addEventListener("trippy-monitoring-ready", readyNow);
    return () =>
      window.removeEventListener("trippy-monitoring-ready", readyNow);
  }, []);
  function close() {
    setOpen(false);
    setPrefs(false);
    setError("");
  }
  useEffect(() => {
    if (!open) return;
    function outside(e: Event) {
      if (!root.current?.contains(e.target as Node)) close();
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        close();
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  async function authenticate() {
    setPending(true);
    setError("");
    try {
      await (signedIn ? logout() : google());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  const photo = retried
    ? person?.photo.replace(/=s\d+(-c)?$/, "") + "=s128-c"
    : person?.photo;
  const face = (
    <span className="face" aria-hidden="true" data-private>
      {person?.photo && person.photo !== failedPhoto ? (
        <img
          key={photo}
          src={photo}
          referrerPolicy="no-referrer"
          alt=""
          onError={() => {
            if (!retried) retry(true);
            else setFailedPhoto(person.photo);
          }}
        />
      ) : person ? (
        person.name
          .split(/\s+/)
          .slice(0, 2)
          .map((n) => Array.from(n)[0])
          .join("")
          .toUpperCase()
      ) : (
        <UserRound />
      )}
    </span>
  );
  return (
    <div ref={root} className="accountBox" data-private>
      <button
        ref={trigger}
        className="guest"
        aria-label={signedIn ? "Account" : "Sign in"}
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {face}
        {!signedIn && "Sign in"}
        <ChevronDown />
      </button>
      {open && (
        <aside className="accountPanel" aria-label="Account options">
          {prefs ? (
            <>
              <button
                className="accountRow"
                ref={back}
                onClick={() => {
                  setPrefs(false);
                  requestAnimationFrame(() => settings.current?.focus());
                }}
              >
                <ArrowLeft />
                Preferences
              </button>
              <div className="prefBody">
                <label>
                  Dictation language
                  <select
                    defaultValue={
                      localStorage.getItem("trippy-dictation") || "en-US"
                    }
                    onChange={(e) =>
                      localStorage.setItem("trippy-dictation", e.target.value)
                    }
                  >
                    {Object.entries({
                      "en-US": "English",
                      "he-IL": "עברית",
                      "es-ES": "Español",
                      "fr-FR": "Français",
                      "de-DE": "Deutsch",
                      "it-IT": "Italiano",
                      "ar-SA": "العربية",
                    }).map(([v, n]) => (
                      <option key={v} value={v}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                <b>Default interests</b>
                <p>Applied when you open a new planner on this device.</p>
                <div className="prefTags">
                  {interests.map((name) => (
                    <button
                      key={name}
                      aria-pressed={tags.includes(name)}
                      onClick={() => {
                        const next = tags.includes(name)
                          ? tags.filter((t) => t !== name)
                          : [...tags, name];
                        setTags(next);
                        localStorage.setItem(defaultsKey, JSON.stringify(next));
                      }}
                    >
                      {name}
                    </button>
                  ))}
                </div>
                <b>Privacy</b>
                {ready ? (
                  <label className="replayConsent">
                    <input
                      type="checkbox"
                      checked={replay}
                      onChange={(e) => {
                        allowReplay(e.target.checked);
                        setReplay(e.target.checked);
                      }}
                    />
                    Share masked session replay until reload
                  </label>
                ) : (
                  <p>Session replay is off.</p>
                )}
              </div>
            </>
          ) : (
            <>
              {person ? (
                <div className="identity">
                  {face}
                  <div>
                    <strong>{person.name}</strong>
                    <small>{person.email}</small>
                  </div>
                </div>
              ) : (
                <div className="guestIntro">
                  <strong>Save your adventures</strong>
                  <p>Sign in to access new trips on any device.</p>
                  <button
                    className="googleLogin"
                    disabled={busy || pending}
                    onClick={authenticate}
                  >
                    <span aria-hidden="true">G</span>Continue with Google
                  </button>
                  <button className="stayGuest" onClick={close}>
                    Continue as guest
                  </button>
                </div>
              )}
              {signedIn && (
                <button
                  className="accountRow"
                  disabled={busy}
                  onClick={() => {
                    close();
                    saved();
                  }}
                >
                  <BriefcaseBusiness />
                  My trips
                </button>
              )}
              <button
                ref={settings}
                className="accountRow"
                onClick={() => {
                  setPrefs(true);
                  requestAnimationFrame(() => back.current?.focus());
                }}
              >
                <Settings2 />
                Preferences
                <ChevronRight className="end" />
              </button>
              {signedIn && (
                <button
                  className="accountRow signout"
                  disabled={busy || pending}
                  onClick={authenticate}
                >
                  <LogOut />
                  Sign out
                </button>
              )}
              {error && <p role="alert">{error}</p>}
            </>
          )}
        </aside>
      )}
    </div>
  );
}
