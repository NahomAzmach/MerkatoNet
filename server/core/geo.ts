import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Geometry, Imagery, Lang, Risk } from "@shared/domain";
import { config } from "../config";
import { AppError } from "./errors";

const LOCAL_PORT = Number(process.env.GEO_PORT ?? 8077);
const base = () => config.geoUrl ?? `http://127.0.0.1:${LOCAL_PORT}`;

/** When GEO_URL isn't set, run the Python service as a child process so one command starts everything. */
export function startGeoService(): ChildProcess | null {
  if (config.geoUrl) return null;
  const python = path.resolve("geo/.venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  if (!fs.existsSync(python)) {
    console.warn("[geo] geo/.venv is missing. Run `npm run geo:setup`; file intake and screening are off until then.");
    return null;
  }
  const child = spawn(python, ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", String(LOCAL_PORT), "--log-level", "warning"],
    { cwd: path.resolve("geo"), stdio: "inherit" });
  child.on("exit", (code) => code && console.error(`[geo] service stopped (code ${code})`));
  return child;
}

async function call(pathname: string, init: RequestInit & { timeout?: number } = {}): Promise<Response> {
  let r: Response;
  try {
    r = await fetch(base() + pathname, { ...init, signal: AbortSignal.timeout(init.timeout ?? 60_000) });
  } catch {
    throw new AppError("The map service is not answering. Try again in a minute.", 503, "geo_down");
  }
  if (!r.ok) {
    const detail = (await r.json().catch(() => null))?.detail;
    const readable = typeof detail?.message === "string";
    throw new AppError(readable ? detail.message : "The map service could not do this.", r.status === 422 ? 400 : 502, readable ? detail.code : "geo_error");
  }
  return r;
}
const post = (p: string, body: unknown, timeout?: number) =>
  call(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), timeout });

export interface NormalizedPlot {
  ref: string; hash: string; geometry: Geometry; kind: "point" | "polygon"; area_ha: number | null; area_source: string | null;
  farmer_code: string | null; farmer_name: string | null; phone: string | null; consent: string | null;
  plot_label: string | null; place: string | null; fixes: string[]; issues: string[]; blocking: string[];
}
export interface Normalized {
  plots: NormalizedPlot[];
  rejected: { ref: string; farmer_code: string | null; plot_label: string | null; issues: string[] }[];
  total_rows: number;
}
export interface ScreenResult {
  hash: string; risk?: Risk; engine?: string; engine_version?: string; token?: string;
  indicators?: Record<string, string>; stats?: Record<string, unknown>; error?: string;
}
export interface GeoHealth { ok: boolean; engine: "whisp" | "local"; speech_out: boolean; speech_in: boolean }

const form = (data: Buffer, name: string, fields: Record<string, string> = {}) => {
  const f = new FormData();
  f.set("file", new Blob([new Uint8Array(data)]), name);
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

export const geo = {
  health: async (): Promise<GeoHealth | null> => {
    try { return await (await call("/health", { timeout: 4000 })).json() as GeoHealth; } catch { return null; }
  },
  normalize: async (data: Buffer, name: string, existing: unknown[], utmZone?: number) =>
    await (await call("/normalize", {
      method: "POST", timeout: 120_000,
      body: form(data, name, { existing: JSON.stringify(existing), ...(utmZone ? { utm_zone: String(utmZone) } : {}) }),
    })).json() as Normalized,
  screen: async (plots: { hash: string; geometry: Geometry; area_ha: number | null }[]) =>
    await (await post("/screen", { plots }, 35 * 60_000)).json() as { engine: string; results: ScreenResult[] },
  imagery: async (p: { hash: string; geometry: Geometry; area_ha: number | null }) =>
    await (await post("/imagery", p, 180_000)).json() as Imagery & { jpeg?: string },
  map: async (plots: unknown[], title: string, labels: Record<string, string>) =>
    Buffer.from(await (await post("/map", { plots, title, labels }, 60_000)).arrayBuffer()),
  photo: async (data: Buffer) => await (await call("/photo", { method: "POST", body: form(data, "photo.jpg") })).json() as
    { taken_at: string | null; lat: number | null; lon: number | null; width: number; height: number; jpeg: string },
  speak: async (name: string, text: string, lang: Lang) =>
    Buffer.from(await (await post("/speak", { name, text, lang })).arrayBuffer()),
  transcribe: async (data: Buffer, lang: Lang) =>
    ((await (await call("/transcribe", { method: "POST", body: form(data, "voice.ogg", { lang }), timeout: 300_000 })).json()) as { text: string }).text,
};
