import { monitoredFetch } from "./telemetry";
import { apiBase } from "./client";
import { useEffect, useState } from "react";
import { MapPin, Check } from "lucide-react";
import type { City } from "../backend/cities";
import type { Brief } from "../backend/planner";

export function Destination({ initial }: { initial?: Brief }) {
  const [text, setText] = useState(
    initial?.cityLabel ?? initial?.destination ?? "",
  );
  const [choice, setChoice] = useState(
    initial?.cityId
      ? { name: initial.destination, id: initial.cityId }
      : undefined,
  );
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [matches, setMatches] = useState<City[]>([]);
  const [status, setStatus] = useState("");
  const query = text.trim();
  const visible = open && !choice && query.length >= 2;
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    setStatus("Looking up cities…");
    const timer = setTimeout(async () => {
      try {
        const res = await monitoredFetch(
          "city_search",
          apiBase + "/cities?q=" + encodeURIComponent(query),
          {
            signal: controller.signal,
          },
        );
        if (!res.ok) throw Error();
        const cities: City[] = await res.json();
        if (controller.signal.aborted) return;
        setMatches(cities);
        setStatus(
          cities.length ? "" : "No cities found. Try another spelling.",
        );
      } catch {
        if (!controller.signal.aborted)
          setStatus("City search unavailable. Try again.");
      }
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, visible]);
  function select(city: City) {
    setChoice(city);
    setText([city.name, city.region, city.country].filter(Boolean).join(", "));
    setOpen(false);
    setActive(-1);
  }
  return (
    <div className="destination">
      <label htmlFor="destination">Destination</label>
      <div className="field">
        <MapPin />
        <input
          id="destination"
          name="destination"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={visible}
          aria-controls="cities"
          aria-activedescendant={
            visible && active >= 0 ? "city-" + active : undefined
          }
          autoComplete="off"
          required
          maxLength={120}
          placeholder="Where do you want to go?"
          value={text}
          ref={(input) => {
            input?.setCustomValidity(
              choice || !text ? "" : "Choose a city from the suggestions.",
            );
          }}
          onFocus={(e) => {
            if (choice) e.currentTarget.select();
            setOpen(true);
          }}
          onBlur={() => setOpen(false)}
          onChange={(e) => {
            setText(e.target.value);
            setChoice(undefined);
            setOpen(true);
            setActive(-1);
            setMatches([]);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setOpen(false);
              return;
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setOpen(true);
              if (matches.length)
                setActive(
                  e.key === "ArrowDown"
                    ? (active + 1) % matches.length
                    : active <= 0
                      ? matches.length - 1
                      : active - 1,
                );
            }
            if (visible && e.key === "Enter") {
              e.preventDefault();
              const city = matches[Math.max(active, 0)];
              if (city) select(city);
            }
          }}
        />
        {choice && <Check color="#16825a" aria-label="Verified city" />}
      </div>
      <input type="hidden" name="cityId" value={choice?.id ?? ""} />
      <input type="hidden" name="cityName" value={choice?.name ?? ""} />
      <div className="cities" hidden={!visible}>
        <div role="listbox" id="cities" aria-label="City suggestions">
          {matches.map((c, i) => (
            <button
              type="button"
              role="option"
              tabIndex={-1}
              key={c.id}
              id={"city-" + i}
              aria-selected={i === active}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => select(c)}
            >
              <MapPin />
              <span>
                {c.name}
                <small>
                  {[c.region, c.country].filter(Boolean).join(", ")}
                </small>
              </span>
            </button>
          ))}
        </div>
        {status && <p role="status">{status}</p>}
        <a
          href="https://www.geonames.org/"
          target="_blank"
          rel="noreferrer"
          onMouseDown={(e) => e.preventDefault()}
        >
          City data · GeoNames
        </a>
      </div>
    </div>
  );
}
