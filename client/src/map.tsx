import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect, useRef } from "react";
import type { PlotView } from "./api";
import { LANE_HEX } from "./ui";

const ADDIS: [number, number] = [6.2, 38.4];
function base(el: HTMLElement) {
  const map = L.map(el, { scrollWheelZoom: false }).setView(ADDIS, 8);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
  L.control.scale({ imperial: false }).addTo(map);
  return map;
}
const flip = ([x, y]: [number, number]) => [y, x] as [number, number];

/** Plots as shapes coloured by lane. A point plot is drawn as a dot: its true outline isn't known. */
export function PlotMap({ plots, onPick, className }: { plots: PlotView[]; onPick?: (id: number) => void; className?: string }) {
  const el = useRef<HTMLDivElement>(null), map = useRef<L.Map>(), layer = useRef<L.FeatureGroup>(), fitted = useRef("");
  const pick = useRef(onPick);
  pick.current = onPick;
  useEffect(() => {
    map.current = base(el.current!);
    layer.current = L.featureGroup().addTo(map.current);
    return () => { map.current!.remove(); };
  }, []);
  useEffect(() => {
    const g = layer.current!.clearLayers();
    for (const p of plots) {
      const style = { color: "#14211b", weight: 1.5, fillColor: LANE_HEX[p.lane], fillOpacity: 0.85 };
      const shape = p.geometry.type === "Point" ? L.circleMarker(flip(p.geometry.coordinates), { ...style, radius: 8 }) : L.polygon(p.geometry.coordinates[0].map(flip), style);
      shape.bindTooltip(document.createTextNode(`${p.label} (${p.farmer.code})`) as unknown as HTMLElement).on("click", () => pick.current?.(p.id)).addTo(g);
      // A field of a hectare vanishes at district zoom, so each boundary also gets a dot.
      if (p.geometry.type === "Polygon" && plots.length > 1) {
        L.circleMarker(shape instanceof L.Polygon ? shape.getBounds().getCenter() : [0, 0], { ...style, radius: 6 }).on("click", () => pick.current?.(p.id)).addTo(g);
      }
    }
    const key = plots.map((p) => p.id).join();
    if (plots.length && key !== fitted.current) {
      fitted.current = key;
      map.current!.fitBounds(g.getBounds().pad(0.15), { maxZoom: 17 });
    }
  }, [plots]);
  return <div ref={el} className={className} role="group" aria-label="Map" />;
}

/** Tap to place corners. Points are [lon, lat]. */
export function PinMap({ pins, onPin, className }: { pins: [number, number][]; onPin: (p: [number, number]) => void; className?: string }) {
  const el = useRef<HTMLDivElement>(null), map = useRef<L.Map>(), layer = useRef<L.FeatureGroup>();
  const cb = useRef(onPin);
  cb.current = onPin;
  useEffect(() => {
    const m = (map.current = base(el.current!));
    m.scrollWheelZoom.enable();
    layer.current = L.featureGroup().addTo(m);
    m.on("click", (e) => { const p = e.latlng.wrap(); cb.current([Number(p.lng.toFixed(7)), Number(p.lat.toFixed(7))]); });
    return () => { m.remove(); };
  }, []);
  useEffect(() => {
    const g = layer.current!.clearLayers(), style = { color: "#14211b", fillColor: "#f5a623", fillOpacity: 0.5, weight: 2 };
    if (pins.length > 2) L.polygon(pins.map(flip), style).addTo(g);
    pins.forEach((p) => L.circleMarker(flip(p), { ...style, radius: 7, fillOpacity: 1 }).addTo(g));
    const last = pins.at(-1);
    if (last && !map.current!.getBounds().pad(-0.1).contains(flip(last))) map.current!.setView(flip(last), Math.max(map.current!.getZoom(), 16));
  }, [pins]);
  return <div ref={el} className={className} role="group" aria-label="Map" />;
}
