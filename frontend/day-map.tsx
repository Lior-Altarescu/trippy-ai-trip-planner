import { track } from "./telemetry";
import { useEffect, useRef, useState, useMemo } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Globe, MapPin } from "lucide-react";
import type { Route } from "../backend/places";
import type { Trip } from "../backend/storage";
import { request } from "./client";
type Day = Trip["plan"]["itinerary"][number];
const latlng = ([lon, lat]: [number, number]): [number, number] => [lat, lon];
export function useRoute(
  id: string,
  saved: Day,
  preview?: Day & { previewPath?: Route["path"] },
) {
  const day = preview ?? saved;
  const [state, setState] = useState<{ day: Day; route: Route | null }>();
  useEffect(() => {
    let stale = false;
    request<Route>("/" + id + "/days/" + saved.date + "/route")
      .then((route) => {
        if (!stale) setState({ day: saved, route });
      })
      .catch(() => {
        if (!stale) setState({ day: saved, route: null });
      });
    return () => {
      stale = true;
    };
  }, [id, saved]);
  // Display saved pins immediately while walking geometry and websites load.
  const pins = useMemo<Route | undefined>(() => {
    const places = day.activities.map((a) =>
      a.place ? { name: a.name, point: a.place.point } : null,
    );
    const first = places.find((p) => p !== null);
    if (!first) return;
    return {
      places,
      center: first.point,
      path: preview?.previewPath ?? [],
      legs: day.activities.slice(1).map((a) => a.walkFromPrevious ?? null),
    };
  }, [day, preview]);
  return state?.day === day ? (state.route ?? pins ?? null) : pins;
}
export function mapsUrl(name: string, city: string) {
  return (
    "https://www.google.com/maps/search/?api=1&query=" +
    encodeURIComponent(name + ", " + city)
  );
}
export function links(name: string, city: string, website?: string) {
  const title = name.trim().split(/\s+/).slice(0, 2).join(" ") + " website";
  return (
    <div className="links">
      <a
        className="mapsLink"
        title="Google Maps"
        aria-label={"Open " + name + " in Google Maps"}
        target="_blank"
        rel="noreferrer"
        href={mapsUrl(name, city)}
      >
        <MapPin aria-hidden="true" />
      </a>
      <a
        className="website"
        target="_blank"
        rel="noreferrer"
        title={title}
        aria-label={
          website ? name + " website" : "Search for " + name + " website"
        }
        href={
          website ??
          "https://www.google.com/search?q=" +
            encodeURIComponent(name + " " + city + " official website")
        }
      >
        <Globe aria-hidden="true" />
      </a>
    </div>
  );
}
export function DayMap({
  day,
  route,
  mapFocus,
  onSelect,
}: {
  day: Day;
  route?: Route | null;
  onSelect: (index: number | null) => void;
  mapFocus: React.RefObject<((index: number) => void) | null>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const selected = useRef<{ day: Day; index: number } | null>(null);
  const controls = useRef<{
    focus: (index: number) => void;
    reset: () => void;
    drag: (enabled: boolean) => void;
  } | null>(null);
  const [moving, setMoving] = useState(false);

  const touch =
    navigator.maxTouchPoints > 0 ||
    window.matchMedia("(pointer: coarse)").matches;

  useEffect(() => {
    if (!ref.current || !route) return;
    setMoving(false);

    const map = L.map(ref.current, {
      scrollWheelZoom: false,
      dragging: !touch,
      touchZoom: false,
      keyboard: false,
    });
    const markers = new Map<number, L.Marker>();
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution:
        '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · <a href="https://openfreemap.org/">OpenFreeMap</a> · <a href="https://openmaptiles.org/">OpenMapTiles</a>',
    }).addTo(map);
    const bounds = L.latLngBounds([]);
    let line: L.Polyline | undefined;
    if (route.path.length) {
      line = L.polyline(route.path.map(latlng), {
        weight: 4,
        color: "#2463eb",
      }).addTo(map);
    }
    route.places.forEach((place, i) => {
      if (!place) return;
      const pos = latlng(place.point);
      bounds.extend(pos);
      const title = document.createElement("strong");
      title.textContent = place.name;
      const marker = L.marker(pos, {
        alt: place.name,
        icon: L.divIcon({
          className: "pin",
          html: String(i + 1),
          iconSize: [32, 32],
        }),
      }).addTo(map);
      const namePin = () =>
        marker.getElement()?.setAttribute("aria-label", place.name);
      marker.on("add", namePin);
      namePin();
      markers.set(i, marker);
      const label = document.createElement("span");
      label.textContent = place.name;
      const bindLabel = () =>
        marker.bindTooltip(label, {
          direction: "auto",
          offset: [0, -4],
          className: "placeLabel",
          opacity: 1,
        });
      bindLabel();
      marker.bindPopup(title, { autoPan: false, offset: [0, -10] });
      marker.on("popupopen", () => {
        selected.current = { day, index: i };
        onSelect(i);
        marker.unbindTooltip();
        line?.remove();
        for (const other of markers.values())
          if (other !== marker) other.remove();
      });
      marker.on("popupclose", () => {
        selected.current = null;
        onSelect(null);
        line?.addTo(map);
        for (const stop of markers.values()) stop.addTo(map);
        bindLabel();
      });
      marker.on("click", () => {
        track("stop_selected");
        controls.current?.focus(i);
        document.getElementById("stop-" + i)?.scrollIntoView({
          block: "center",
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)")
            .matches
            ? "instant"
            : "smooth",
        });
      });
    });
    function reset() {
      map.closePopup();
      if (bounds.isValid())
        map.fitBounds(bounds, {
          paddingTopLeft: [56, 55],
          paddingBottomRight: [43, 54],
          maxZoom: 19,
          animate: false,
        });
      else map.setView(latlng(route!.center), 12);
    }
    reset();
    controls.current = {
      reset,
      focus(i) {
        const marker = markers.get(i);
        if (!marker) return;
        if (!map.hasLayer(marker)) map.closePopup();
        map.setView(marker.getLatLng(), Math.max(17, map.getZoom()), {
          animate: false,
        });
        marker.openPopup();
      },
      drag(enabled) {
        if (enabled) {
          map.dragging.enable();
          map.touchZoom.enable();
        } else {
          map.dragging.disable();
          map.touchZoom.disable();
        }
      },
    };
    if (selected.current?.day === day)
      controls.current.focus(selected.current.index);
    mapFocus.current = (i) => {
      controls.current?.focus(i);
      const bounds = ref.current?.getBoundingClientRect();
      if (bounds && (bounds.top < 0 || bounds.bottom > window.innerHeight))
        ref.current?.scrollIntoView({ block: "center", behavior: "instant" });
    };
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(ref.current);
    return () => {
      observer.disconnect();
      onSelect(null);
      mapFocus.current = null;
      controls.current = null;
      for (const marker of markers.values()) marker.off("popupclose");
      map.remove();
    };
  }, [day, route, touch, mapFocus, onSelect]);
  const count = route?.places.filter(Boolean).length ?? 0;

  return (
    <div className="mapPanel">
      <div className="mapTitle">
        <strong>Day map</strong>
        {count > 0 && (
          <button type="button" onClick={() => controls.current?.reset()}>
            Show all stops
          </button>
        )}
        <span>
          {count} of {day.activities.length} stops
        </span>
      </div>
      {route ? (
        <div
          ref={ref}
          className="leafMap"
          aria-label="Map of this day's activities"
        />
      ) : (
        <div role="status" className="mapWait">
          {route === null
            ? "Map unavailable. Use the Google Maps links."
            : "Finding stops and walking routes…"}
        </div>
      )}
      {route && (
        <div className="mapFoot">
          {touch && (
            <button
              className="moveMap"
              aria-pressed={moving}
              onClick={() => {
                controls.current?.drag(!moving);
                setMoving(!moving);
              }}
            >
              {moving ? "Done moving map" : "Move map"}
            </button>
          )}
          {count < day.activities.length && (
            <p>
              Only matched stops are pinned. Check the others on Google Maps.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
