import fs from "node:fs/promises";
import path from "node:path";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { strToU8, zip, type Zippable } from "fflate";
import { LABEL_PRESCREENED, type Geometry } from "@shared/domain";
import { audit, lots, media, stations, users, type Lot, type Media, type Station } from "@shared/schema";
import { config } from "../config";
import { db } from "../db";
import { verifyChain } from "./audit";
import { readMedia, sha256 } from "./files";
import { lotContents, type LotContents } from "./ledger";
import type { RosterRow } from "./roster";

/** The EU Information System accepts 25 MB. Stay below it so zip overhead never tips a pack over. */
export const PACK_LIMIT = 25_000_000;
const MEDIA_BUDGET = 24_000_000;

const DISCLAIMER =
  "This is a pre-screening record, not a certificate and not a due diligence statement. Forest maps are screening tools. " +
  "The EU operator who places the coffee on the market must review this evidence, decide whether the risk is negligible, " +
  "and file the statement in the EU Information System.";

/** JSON would print 38.5 for 38.500000. The EU system asks for six decimals, so coordinates are written out in full. */
const coords = (c: unknown): string => (Array.isArray(c) ? `[${c.map(coords).join(",")}]` : Number(c).toFixed(6));
const geometryJson = (g: Geometry) => `{"type":"${g.type}","coordinates":${coords(g.coordinates)}}`;

export function euGeoJson(rows: RosterRow[], station: Station): string {
  const where = [station.woreda, station.region].filter(Boolean).join(", ");
  const features = rows.map((r) => {
    const properties = {
      ProducerName: r.farmer.code, ProducerCountry: "ET", ProductionPlace: [r.reg.place, where].filter(Boolean).join(", "),
      ...(r.plot.areaHa ? { Area: Math.round(r.plot.areaHa * 10_000) / 10_000 } : {}), PlotRef: r.reg.label,
    };
    return `{"type":"Feature","properties":${JSON.stringify(properties)},"geometry":${geometryJson(r.plot.geometry)}}`;
  });
  return `{"type":"FeatureCollection","features":[\n${features.join(",\n")}\n]}`;
}

/** A leading =, +, - or @ would run as a formula when a buyer opens the file in Excel. */
export function csv(rows: unknown[][]): string {
  const cell = (v: unknown) => {
    let s = v == null ? "" : String(v);
    if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n");
}

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const safe = (s: string) => s.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}_-]+/gu, "_").slice(0, 60) || "plot";
const day = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : "");
const ymd = (s?: string) => (s ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : "");
const RISK = { low: "Low", high: "High", more_info_needed: "More info needed" } as const;

interface Attachment { path: string; media: Media; priority: number }

export interface Manifest {
  lot: string; status: string; createdAt: string; retainUntil: string; disclaimer: string;
  files: { path: string; sha256: string; bytes: number; original?: string }[];
  omitted: { path: string; sha256: string; bytes: number; reason: string }[];
  auditHead: string;
}

export async function buildPack(lotId: number): Promise<Lot> {
  const [lot] = await db.select().from(lots).where(eq(lots.id, lotId));
  const [station] = await db.select().from(stations).where(eq(stations.id, lot.stationId));
  const contents = await lotContents(db, lot);
  // Evidence given for an earlier location says nothing about this one.
  for (const r of contents.rows) if (r.evidence?.status === "rejected") r.evidence = null;
  const { rows, items } = contents;
  const people = new Map((await db.select().from(users).where(eq(users.stationId, station.id))).map((u) => [u.id, u]));
  // Reviewers are identified by role and number, like farmers by code. Names stay at the station.
  const who = (id: number | null) => (id ? `${people.get(id)?.role ?? "user"} #${id}` : "");

  const ids = new Set<number>();
  for (const r of rows) for (const id of [r.plot.imageryMediaId, r.evidence?.photoId, r.evidence?.voiceId]) if (id) ids.add(id);
  const found = ids.size ? await db.select().from(media).where(inArray(media.id, [...ids])) : [];
  const byId = new Map(found.map((m) => [m.id, m]));
  const documents = await db.select().from(media)
    .where(and(eq(media.stationId, station.id), eq(media.kind, "document"), isNull(media.deletedAt))).orderBy(asc(media.id));

  const name = new Map<number, string>();
  const used = new Set<string>();
  for (const r of rows) {
    let n = safe(`${r.farmer.code}-${r.reg.label}`);
    if (used.has(n.toLowerCase())) n += `-${r.reg.id}`;
    used.add(n.toLowerCase());
    name.set(r.reg.id, n);
  }
  const attachments: Attachment[] = [];
  const attach = (id: number | null | undefined, file: string, priority: number) => {
    const m = id ? byId.get(id) : undefined;
    if (m) attachments.push({ path: `${file}.${m.file.split(".").pop()}`, media: m, priority });
  };
  documents.forEach((m, i) => attachments.push({
    path: `documents/${String(i + 1).padStart(2, "0")}-${m.category ?? "other"}.${m.file.split(".").pop()}`, media: m, priority: 1,
  }));
  for (const r of rows) {
    const n = name.get(r.reg.id)!;
    const judged = r.state === "cleared_by_review";
    attach(r.evidence?.photoId, `evidence/${n}-photo`, 0);
    attach(r.evidence?.voiceId, `evidence/${n}-voice`, 2);
    attach(r.plot.imageryMediaId, `imagery/${n}-2020-vs-now`, judged ? 0 : 3);
  }

  const chain = await verifyChain(station.id);
  const log = await db.select().from(audit).where(eq(audit.stationId, station.id)).orderBy(asc(audit.id));
  const subjects = new Set([lot.code, ...rows.map((r) => `plot #${r.reg.id}`), ...items.map((i) => `D-${i.delivery.id}`)]);
  const text: Record<string, string> = {
    "lot.geojson": euGeoJson(rows, station),
    "plots.csv": csv([
      ["farmer_code", "plot", "type", "area_ha", "area_source", "risk", "screened_with", "screened_on", "state", "decision_note", "decided_by", "canopy_signal", "ndvi_change_vs_surroundings", "geometry_sha256"],
      ...rows.map((r) => [r.farmer.code, r.reg.label, r.plot.kind, r.plot.areaHa, r.plot.areaSource, r.plot.risk, r.plot.details?.engineVersion, day(r.plot.screenedAt),
        r.state, r.reg.overrideNote, who(r.reg.overrideBy), r.plot.imagery?.canopy_signal, r.plot.imagery?.ndvi_relative_change, r.plot.hash]),
    ]),
    "deliveries.csv": csv([
      ["delivery", "date", "farmer_code", "cherry_kg", "plots", "warnings"],
      ...items.map(({ delivery: d, farmer }) => [`D-${d.id}`, d.createdAt.toISOString(), farmer.code, d.kg,
        rows.filter((r) => d.registrationIds.includes(r.reg.id)).map((r) => r.reg.label).join("; "), d.warnings.join("; ")]),
    ]),
    "screening.json": JSON.stringify(rows.map((r) => ({
      plot: r.reg.label, geometry_sha256: r.plot.hash, risk_pcrop: r.plot.risk, engine: r.plot.engine, ...r.plot.details,
      screenedAt: r.plot.screenedAt, imagery: r.plot.imagery, repairs: r.reg.fixes, issues: r.reg.issues,
    })), null, 2),
    "statements.json": JSON.stringify(rows.filter((r) => r.evidence?.submittedAt).map(({ reg, evidence: e }) => ({
      plot: reg.label, language: e!.lang, statement: e!.statement, statementSource: e!.statementSource, english: e!.translation, englishSource: e!.translationSource,
      answers: e!.answers, submittedAt: e!.submittedAt, submittedBy: who(e!.submittedBy), reviewedBy: who(e!.reviewedBy), reviewedAt: e!.reviewedAt,
      reviewNote: e!.reviewNote, selfReviewed: e!.submittedBy === e!.reviewedBy, photo: byId.get(e!.photoId ?? 0)?.meta ?? null, aiNotes: e!.aiReview,
    })), null, 2),
    "audit-log.json": JSON.stringify({
      verified: chain.ok, entriesAtStation: chain.entries, head: chain.head,
      // Actor names are dropped here; the hashes cover the full entries kept at the station.
      entries: log.filter((l) => subjects.has(l.subject)).map((l) => ({
        at: l.at, actor: l.actor.match(/\(([^()]*)\)$/)?.[1] ?? "automatic", action: l.action, subject: l.subject, data: l.data, hash: l.hash,
      })),
    }, null, 2),
  };

  const manifest: Manifest = {
    lot: lot.code, status: LABEL_PRESCREENED, createdAt: new Date().toISOString(), retainUntil: day(lot.retainUntil), disclaimer: DISCLAIMER,
    files: [], omitted: [], auditHead: chain.head,
  };
  const files: Zippable = {};
  const put = (p: string, b: Uint8Array, original?: string) => {
    files[p] = [b, { level: /\.(json|geojson|csv|html|txt)$/.test(p) ? 6 : 0 }];
    manifest.files.push({ path: p, sha256: sha256(Buffer.from(b)), bytes: b.length, ...(original ? { original } : {}) });
  };
  let left = MEDIA_BUDGET - Object.values(text).reduce((s, t) => s + Buffer.byteLength(t), 0);
  const light = attachments.reduce((s, x) => s + x.media.size, 0) > left;
  for (const x of attachments.sort((p, q) => p.priority - q.priority)) {
    const reduced = light && !!x.media.lightFile;
    const b = await readMedia(x.media, reduced);
    if (b.length > left) {
      manifest.omitted.push({ path: x.path, sha256: x.media.sha256, bytes: x.media.size, reason: "Left out to stay within 25 MB. Ask the station for it." });
      continue;
    }
    left -= b.length;
    put(reduced ? x.path.replace(/\.\w+$/, ".jpg") : x.path, b, reduced ? x.media.sha256 : undefined);
  }
  for (const [p, t] of Object.entries(text)) put(p, strToU8(t));
  put("report.html", strToU8(report(station, contents, manifest, name, chain.ok)));
  files["manifest.json"] = strToU8(JSON.stringify(manifest, null, 2));

  const out = await new Promise<Uint8Array>((res, rej) => zip(files, (e, d) => (e ? rej(e) : res(d))));
  if (out.length > PACK_LIMIT) throw new Error(`Pack is ${out.length} bytes, over the EU limit`);
  const file = `${lot.code}.zip`;
  await fs.writeFile(packPath(file), out);
  const [done] = await db.update(lots).set({ packFile: file, packSha256: sha256(Buffer.from(out)), packSize: out.length }).where(eq(lots.id, lot.id)).returning();
  return done;
}

export const packPath = (file: string) => path.join(config.dataDir, "packs", path.basename(file));

function report(station: Station, c: LotContents, m: Manifest, name: Map<number, string>, chainOk: boolean): string {
  const area = c.rows.reduce((s, r) => s + (r.plot.areaHa ?? 0), 0);
  const reviewed = c.rows.filter((r) => r.state === "cleared_by_review");
  const local = c.rows.filter((r) => r.plot.engine !== "whisp").length;
  const file = (start: string) => m.files.find((f) => f.path.startsWith(start))?.path;
  const answer = (a: RosterRow["evidence"]) => a?.answers
    ? `Coffee here before 2021: <b>${a.answers.coffeeBefore2021}</b>. Shade or forest trees cut since 2021: <b>${a.answers.treesCut}</b>. Right to use the land: <b>${a.answers.landRight}</b>.` : "";
  const plotBlock = (r: RosterRow) => {
    const n = name.get(r.reg.id)!;
    const img = file(`imagery/${n}-2020`), photo = file(`evidence/${n}-photo`), voice = file(`evidence/${n}-voice`);
    const i = r.plot.imagery, e = r.evidence;
    return `<section><h3>${esc(r.reg.label)} <small>farmer ${esc(r.farmer.code)}</small></h3>
<p><b>${RISK[r.plot.risk!]}</b> from ${esc(r.plot.details?.engineVersion)} on ${day(r.plot.screenedAt)}${r.state === "cleared_by_review" ? `. <b>Cleared by a person</b>${r.reg.overrideNote ? `: “${esc(r.reg.overrideNote)}”` : ""}` : ""}.
${r.plot.areaHa ? `${r.plot.areaHa.toFixed(2)} ha (${esc(r.plot.areaSource)}).` : "Area not known."} ${r.reg.issues.length ? `Open notes: ${esc(r.reg.issues.join(", ").replace(/_/g, " "))}.` : ""}</p>
${e?.submittedAt ? `<p>${answer(e)}${e.submittedBy === e.reviewedBy ? " <b>The same person collected and reviewed this evidence.</b>" : ""}</p>${e.statement ? `<blockquote lang="${e.lang}">${esc(e.statement)}</blockquote>` : ""}${e.translation && e.translation !== e.statement ? `<blockquote>${esc(e.translation)} <small>(English, ${e.translationSource === "ai" ? "machine translation" : "translated by a person"})</small></blockquote>` : ""}` : ""}
${i?.status === "ok" ? `<p>Canopy greenness changed by ${i.ndvi_change} on the plot and ${(i.ndvi_change! - i.ndvi_relative_change!).toFixed(3)} around it (NDVI). Signal: <b>${i.canopy_signal === "stable" ? "stable" : "possible thinning"}</b>. Scenes: ${ymd(i.before_date)} and ${ymd(i.after_date)}.</p>` : ""}
<div class="media">${img ? `<img src="${esc(img)}" alt="Satellite view before the cut-off and now">` : ""}${photo ? `<img class="p" src="${esc(photo)}" alt="Ground photo">` : ""}</div>${voice ? `<audio controls src="${esc(voice)}"></audio>` : ""}</section>`;
  };
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(c.lot.code)}</title>
<style>body{font:16px/1.5 system-ui,"Noto Sans Ethiopic",sans-serif;max-width:960px;margin:2rem auto;padding:0 1rem;color:#14211b}h1{margin:0}.tag{display:inline-block;background:#dff3e5;color:#0f5a2e;padding:.3rem .7rem;border-radius:4px;font-weight:600}
table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #d5ddd8;padding:.4rem;text-align:left;vertical-align:top}section{border-top:2px solid #14211b;margin-top:2rem;break-inside:avoid}.media{display:flex;gap:8px;flex-wrap:wrap}.media img{max-height:280px;max-width:100%}.note{background:#fff4d6;padding:.8rem 1rem}blockquote{margin:.6rem 0;padding-left:1rem;border-left:4px solid #b9c6be}small{color:#526159;font-weight:400}</style>
<h1>${esc(c.lot.code)}</h1><p><span class="tag">${LABEL_PRESCREENED}</span></p><p class="note">${DISCLAIMER}</p>
<table><tr><th>Washing station</th><td>${esc(station.name)}${station.cooperative ? `, ${esc(station.cooperative)}` : ""}</td></tr>
<tr><th>Place</th><td>${esc([station.woreda, station.region, "Ethiopia"].filter(Boolean).join(", "))}</td></tr><tr><th>Season</th><td>${esc(c.lot.season)}</td></tr>
<tr><th>Cherry received</th><td>${c.kg.toLocaleString("en")} kg in ${c.items.length} deliveries</td></tr><tr><th>Plots</th><td>${c.rows.length}, ${area.toFixed(2)} ha in total</td></tr>
<tr><th>How plots were cleared</th><td>${c.rows.length - reviewed.length} by maps, ${reviewed.length} by a person after field evidence</td></tr>
<tr><th>Screening</th><td>${local ? `${local} of ${c.rows.length} plots were screened with MerkatoNet's local pre-screen (two map sources). Re-run them in FAO Whisp before filing.` : "All plots were screened with FAO Whisp."}</td></tr>
<tr><th>Sealed</th><td>${day(c.lot.sealedAt)}. Records are kept until ${m.retainUntil}.</td></tr><tr><th>Log</th><td>${chainOk ? "Hash chain verified" : "<b>Hash chain is broken</b>"}</td></tr></table>
${m.omitted.length ? `<p class="note">${m.omitted.length} file(s) were left out to stay within the EU's 25 MB limit. They are listed in manifest.json.</p>` : ""}
<h2>Plots</h2>${[...reviewed, ...c.rows.filter((r) => r.state !== "cleared_by_review")].map(plotBlock).join("\n")}
<p><small>Satellite images contain modified Copernicus Sentinel data, via Element84 / AWS Open Data. Land cover: ESA WorldCover 2020 (CC BY 4.0). Tree loss: Hansen/UMD/Google/USGS/NASA (CC BY 4.0).</small></p></html>`;
}
