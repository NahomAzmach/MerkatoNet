import { createHash } from "node:crypto";
import fs from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import express from "express";
import type { Geometry, Risk } from "../shared/domain";

export const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "merkatonet-test-"));
process.env.DATA_DIR = dataDir;
process.env.SESSION_SECRET = "test";
process.env.PUBLIC_URL = "http://station.test";
process.env.AI_ASSIST = "off";
for (const k of ["DATABASE_URL", "TELEGRAM_BOT_TOKEN", "AFRICASTALKING_API_KEY", "AFRICASTALKING_USERNAME"]) process.env[k] = "";

/** Risk per plot hash; anything not listed comes back "low". */
export const risks = new Map<string, Risk | "error">();
export const hashOf = (g: Geometry) => createHash("sha256").update(JSON.stringify(g)).digest("hex");
export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200)]);
export const OGG = Buffer.concat([Buffer.from("OggS"), Buffer.alloc(200)]);
export const PDF = Buffer.from("%PDF-1.4 sample");
export const photoPlace = { lat: 5.9, lon: 38.9 } as { lat: number | null; lon: number | null };

/** Answers like the Python service, without maps. The real one has its own tests under geo/tests. */
const geoServer = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks);
  const json = (v: unknown) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(v)); };
  const request = new Request("http://x", { method: "POST", headers: req.headers as Record<string, string>, body: raw.length ? new Uint8Array(raw) : undefined });
  switch (req.url) {
    case "/normalize": {
      const file = (await request.formData()).get("file") as File;
      const fc = JSON.parse(await file.text());
      return json({
        rejected: [], total_rows: fc.features.length,
        plots: fc.features.map((f: any, i: number) => {
          const p = f.properties ?? {};
          return {
            ref: String(i + 1), hash: hashOf(f.geometry), geometry: f.geometry, kind: f.geometry.type === "Point" ? "point" : "polygon",
            area_ha: p.area_ha ?? null, area_source: p.area_ha ? "declared" : null, farmer_code: p.farmer_code ?? null, farmer_name: p.farmer_name ?? null,
            phone: null, consent: p.consent ?? null, plot_label: p.plot_label ?? null, place: null, fixes: [], issues: p.issues ?? [], blocking: p.blocking ?? [],
          };
        }),
      });
    }
    case "/screen": {
      const { plots } = (await request.json()) as { plots: { hash: string }[] };
      return json({
        engine: "local", results: plots.map(({ hash }) => {
          const risk = risks.get(hash) ?? "low";
          return risk === "error" ? { hash, error: "down" } : { hash, risk, engine: "local", engine_version: "test-engine", indicators: {}, stats: {} };
        }),
      });
    }
    case "/imagery": return json({ status: "ok", canopy_signal: "stable", ndvi_change: 0, ndvi_relative_change: 0, before_date: "20201214", after_date: "20261213", jpeg: JPEG.toString("base64") });
    case "/photo": return json({ taken_at: null, ...photoPlace, width: 10, height: 10, jpeg: JPEG.toString("base64") });
    case "/speak": return void res.end(OGG);
    case "/map": return void res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    default: res.statusCode = req.url === "/transcribe" ? 501 : 200; return json(req.url === "/health" ? { ok: true, engine: "local", speech_out: true, speech_in: false } : { detail: { code: "no_asr", message: "none" } });
  }
});
await new Promise<void>((ok) => geoServer.listen(0, "127.0.0.1", ok));
process.env.GEO_URL = `http://127.0.0.1:${(geoServer.address() as AddressInfo).port}`;

// Everything below reads the settings above, so it is imported afterwards.
export const { openDb, shutdownDb } = await import("../server/db");
const dbModule = await import("../server/db");
export const auth = await import("../server/core/auth");
export const rosterCore = await import("../server/core/roster");
export const ledger = await import("../server/core/ledger");
export const evidenceCore = await import("../server/core/evidence");
export const jobs = await import("../server/core/jobs");
export const files = await import("../server/core/files");
export const packCore = await import("../server/core/pack");
export const market = await import("../server/core/market");
export const auditCore = await import("../server/core/audit");
export const schema = await import("../shared/schema");
export const engine = await import("../server/bot/engine");
const { registerRoutes } = await import("../server/routes");
export const db = () => dbModule.db;
type Actor = import("../server/core/auth").Actor;

export async function closeAll() {
  await shutdownDb();
  geoServer.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
}

let n = 0;
export async function station(name = "Test station") {
  n++;
  const manager = await auth.createStation({ station: name, cooperative: "", region: "Guji", woreda: "Adola", name: "Manager Name", username: `manager${n}`, password: "long enough", lang: "en" });
  const clerkUser = await auth.invite(manager, { name: "Clerk Name", role: "clerk", lang: "om" });
  return { manager, clerk: (await auth.loadActor(clerkUser.id))! };
}

let east = 38;
export interface PlotSpec { farmer: string; label?: string; risk?: Risk | "error"; area?: number; blocking?: string[]; consent?: boolean; geometry?: Geometry }
/** Imports plots, runs the background work once, and returns the roster rows in order. */
export async function addPlots(a: Actor, specs: PlotSpec[]) {
  const features = specs.map((s) => {
    const geometry = s.geometry ?? { type: "Point" as const, coordinates: [Math.round((east += 0.01) * 1e6) / 1e6, 5.9] as [number, number] };
    risks.set(hashOf(geometry), s.risk ?? "low");
    return {
      type: "Feature", geometry, properties: {
        farmer_code: s.farmer, plot_label: s.label ?? `${s.farmer} plot`, farmer_name: `Secret Name ${s.farmer}`, area_ha: s.area ?? 1,
        consent: s.consent === false ? null : "yes", issues: s.blocking ?? [], blocking: s.blocking ?? [],
      },
    };
  });
  const r = await rosterCore.importFile(a, Buffer.from(JSON.stringify({ type: "FeatureCollection", features })), "list.geojson");
  await settle();
  return Promise.all(r.registrationIds.map((id) => rosterCore.rosterRow(a, id)));
}
export async function settle() {
  while (await jobs.screenPending());
  while (await jobs.announceResults());
  while (await jobs.loadImagery(10));
  while (await jobs.enrichEvidence());
}

export const GOOD = { coffeeBefore2021: "yes", treesCut: "no", landRight: "yes" } as const;
export async function giveEvidence(a: Actor, id: number, answers: Record<string, string> = GOOD, statement = "Buna kana abbaa kootu dhaabe") {
  const photo = await files.saveMedia(a.station.id, "photo", "p.jpg", JPEG);
  const voice = await files.saveMedia(a.station.id, "voice", "v.ogg", OGG);
  return evidenceCore.submitEvidence(a, id, { photo, voice, statement, answers: answers as any, lang: "om" });
}
export const reload = async (a: Actor) => (await auth.loadActor(a.user.id))!;
export const setStation = async (a: Actor, patch: Record<string, unknown>) => {
  await db().update(schema.stations).set(patch).where(eq(schema.stations.id, a.station.id));
  return reload(a);
};

export async function startApi(): Promise<{ server: Server; client: () => Client }> {
  const app = express();
  registerRoutes(app);
  const server = createServer(app);
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  return { server, client: () => new Client(base) };
}
export class Client {
  cookie = "";
  constructor(private base: string) {}
  async raw(method: string, url: string, body?: unknown) {
    const isForm = body instanceof FormData;
    const r = await fetch(this.base + url, {
      method, headers: { cookie: this.cookie, ...(body && !isForm ? { "content-type": "application/json" } : {}) }, body: isForm ? body : body ? JSON.stringify(body) : undefined,
    });
    const set = r.headers.getSetCookie().find((c) => c.startsWith("merkatonet="));
    if (set) this.cookie = set.split(";")[0];
    return r;
  }
  async call(method: string, url: string, body?: unknown): Promise<{ status: number; body: any }> {
    const r = await this.raw(method, url, body);
    return { status: r.status, body: await r.json() };
  }
}
export const code = (p: Promise<unknown>) => p.then(() => "ok", (e) => e.code ?? e.message);
