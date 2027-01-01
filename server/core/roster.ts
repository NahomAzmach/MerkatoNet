import { and, desc, eq, inArray, isNotNull, ne, sql, type SQL } from "drizzle-orm";
import { LANE_OF, plotState, type Geometry, type PlotState } from "@shared/domain";
import { deliveries, evidence, farmers, lots, plots, registrations, type Evidence, type Farmer, type Plot, type Registration } from "@shared/schema";
import { db, type Conn } from "../db";
import { record } from "./audit";
import { actorName, type Actor } from "./auth";
import { AppError, notFound } from "./errors";
import { geo, type NormalizedPlot } from "./geo";

export interface RosterRow { reg: Registration; plot: Plot; farmer: Farmer; evidence: Evidence | null; state: PlotState }

export async function roster(conn: Conn, where: SQL | undefined): Promise<RosterRow[]> {
  const rows = await conn.select({ reg: registrations, plot: plots, farmer: farmers }).from(registrations)
    .innerJoin(plots, eq(registrations.plotHash, plots.hash))
    .innerJoin(farmers, eq(registrations.farmerId, farmers.id))
    .where(where).orderBy(registrations.id);
  const latest = new Map<number, Evidence>();
  const ids = rows.map((r) => r.reg.id);
  for (let i = 0; i < ids.length; i += 5000) {
    const ev = await conn.select().from(evidence).where(inArray(evidence.registrationId, ids.slice(i, i + 5000))).orderBy(evidence.id);
    for (const e of ev) latest.set(e.registrationId, e);
  }
  return rows.map((r) => {
    const e = latest.get(r.reg.id) ?? null;
    return { ...r, evidence: e, state: plotState(r.reg, r.plot, e?.status) };
  });
}

export const stationSeason = (a: Actor) =>
  and(eq(registrations.stationId, a.station.id), eq(registrations.season, a.station.season));

export async function rosterRow(a: Actor, id: number): Promise<RosterRow> {
  const [row] = await roster(db, and(eq(registrations.id, id), eq(registrations.stationId, a.station.id)));
  if (!row) throw notFound("Plot");
  return row;
}

export const cleanCode = (s: string) => s.trim().toUpperCase().replace(/\s+/g, "-").slice(0, 40);

export async function findFarmer(a: Actor, code: string): Promise<Farmer | null> {
  const [f] = await db.select().from(farmers).where(and(eq(farmers.stationId, a.station.id), eq(farmers.code, cleanCode(code))));
  return f ?? null;
}

export async function addFarmer(a: Actor, input: { code?: string; name?: string; phone?: string; consent: boolean }): Promise<Farmer> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(7302, ${a.station.id}::int)`);
    let code = input.code ? cleanCode(input.code) : "";
    if (!code) {
      const [{ n }] = await tx.select({ n: sql<number>`coalesce(max(substring(${farmers.code} from '^F-([0-9]{1,8})$')::int), 0)::int` })
        .from(farmers).where(eq(farmers.stationId, a.station.id));
      code = `F-${String(n + 1).padStart(4, "0")}`;
    }
    const [exists] = await tx.select({ id: farmers.id }).from(farmers).where(and(eq(farmers.stationId, a.station.id), eq(farmers.code, code)));
    if (exists) throw new AppError(`Farmer ${code} is already on the list.`, 409, "farmer_exists");
    const [f] = await tx.insert(farmers).values({
      stationId: a.station.id, code,
      name: input.consent ? input.name?.trim().slice(0, 120) || null : null,
      phone: input.consent ? input.phone?.trim().slice(0, 30) || null : null,
      consentAt: input.consent ? new Date() : null, consentBy: input.consent ? a.user.id : null,
    }).returning();
    await record(tx, a.station.id, actorName(a), "farmer.added", code, { consent: input.consent });
    return f;
  });
}

export async function recordConsent(a: Actor, farmerIds: number[]): Promise<number> {
  return db.transaction(async (tx) => {
    const done = await tx.update(farmers).set({ consentAt: new Date(), consentBy: a.user.id, erasedAt: null })
      .where(and(eq(farmers.stationId, a.station.id), inArray(farmers.id, farmerIds), sql`${farmers.consentAt} is null`)).returning();
    for (const f of done) await record(tx, a.station.id, actorName(a), "farmer.consent_recorded", f.code);
    return done.length;
  });
}

/** Removes who the person is. The code, plot and lot history stay: EU buyers must be able to audit them for five years. */
export async function erasePersonalData(a: Actor, farmerId: number): Promise<void> {
  await db.transaction(async (tx) => {
    const [f] = await tx.update(farmers).set({ name: null, phone: null, consentAt: null, consentBy: null, erasedAt: new Date() })
      .where(and(eq(farmers.id, farmerId), eq(farmers.stationId, a.station.id))).returning();
    if (!f) throw notFound("Farmer");
    await record(tx, a.station.id, actorName(a), "farmer.personal_data_erased", f.code);
  });
}

export interface ImportReport {
  added: number; updated: number; farmersAdded: number; totalRows: number;
  rejected: { ref: string; label: string | null; issues: string[] }[];
  fixes: Record<string, number>; issues: Record<string, number>; registrationIds: number[];
}

const truthy = (s: string | null) => /^(y|yes|true|1|eyyee|አዎ)$/i.test(s?.trim() ?? "");
const tally = (into: Record<string, number>, keys: string[]) => keys.forEach((k) => { into[k] = (into[k] ?? 0) + 1; });

export async function importFile(
  a: Actor, data: Buffer, filename: string, opts: { utmZone?: number; consentConfirmed?: boolean; farmer?: Farmer; source?: string } = {},
): Promise<ImportReport> {
  const current = await roster(db, and(stationSeason(a), eq(plots.kind, "polygon")));
  const existing = current.map((r) => ({ hash: r.plot.hash, geometry: r.plot.geometry, plot_label: r.reg.label }));
  const n = await geo.normalize(data, filename, existing, opts.utmZone);
  return register(a, n.plots, {
    ...opts, source: opts.source ?? filename.split(".").pop()!.toLowerCase().slice(0, 10), total: n.total_rows,
    rejected: n.rejected.map((r) => ({ ref: r.ref, label: r.plot_label ?? r.farmer_code, issues: r.issues })),
  });
}

/** One pin is a point plot; three or more pins are the corners of a boundary. */
export async function mapPlot(
  a: Actor, farmer: Farmer, pins: [number, number][], opts: { areaHa?: number; label?: string } = {},
): Promise<ImportReport> {
  if (pins.length !== 1 && pins.length < 3) throw new AppError("A boundary needs at least three corners.", 400, "too_few_corners");
  const geometry = pins.length === 1 ? { type: "Point", coordinates: pins[0] } : { type: "Polygon", coordinates: [[...pins, pins[0]]] };
  const fc = { type: "FeatureCollection", features: [{ type: "Feature", geometry, properties: { plot_label: opts.label, area_ha: opts.areaHa } }] };
  const report = await importFile(a, Buffer.from(JSON.stringify(fc)), "pin.geojson", { farmer, source: "pin" });
  if (report.rejected.length) throw new AppError(describeIssues(report.rejected[0].issues), 400, report.rejected[0].issues[0]);
  return report;
}

const ISSUE_TEXT: Record<string, string> = {
  outside_ethiopia: "This location is outside Ethiopia.",
  too_few_corners: "A boundary needs at least three different corners.",
  in_sealed_lot: "This plot is in a sealed lot, so its location can't change.",
  claimed_by_other_farmer: "This exact plot is already registered to another farmer this season.",
};
const describeIssues = (i: string[]) => ISSUE_TEXT[i[0]] ?? "This location could not be used.";

async function register(
  a: Actor, list: NormalizedPlot[],
  opts: { consentConfirmed?: boolean; farmer?: Farmer; source: string; total: number; rejected: ImportReport["rejected"] },
): Promise<ImportReport> {
  const report: ImportReport = { added: 0, updated: 0, farmersAdded: 0, totalRows: opts.total, rejected: [...opts.rejected], fixes: {}, issues: {}, registrationIds: [] };
  const fromPin = opts.source === "pin";
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(7302, ${a.station.id}::int)`);
    const known = new Map((await tx.select().from(farmers).where(eq(farmers.stationId, a.station.id))).map((f) => [f.code, f]));
    for (const p of list) {
      // A pin comes from the phone's GPS, so a short decimal there is chance, not a rounded list.
      const issues = fromPin ? p.issues.filter((i) => !i.startsWith("low_precision")) : p.issues;
      const blocking = p.blocking.filter((i) => issues.includes(i));
      let farmer = opts.farmer;
      if (!farmer) {
        const code = cleanCode(p.farmer_code ?? p.plot_label ?? `PLOT-${p.hash.slice(0, 6)}`);
        if (!p.farmer_code) issues.push("no_farmer_code");
        farmer = known.get(code);
        if (!farmer) {
          const consent = !!opts.consentConfirmed || truthy(p.consent);
          [farmer] = await tx.insert(farmers).values({
            stationId: a.station.id, code, name: consent ? p.farmer_name : null, phone: consent ? p.phone : null,
            consentAt: consent ? new Date() : null, consentBy: consent ? a.user.id : null,
          }).returning();
          known.set(code, farmer);
          report.farmersAdded++;
        }
      }
      await tx.insert(plots).values({ hash: p.hash, geometry: p.geometry, kind: p.kind, areaHa: p.area_ha, areaSource: p.area_source })
        .onConflictDoUpdate({
          target: plots.hash,
          set: { areaHa: sql`coalesce(${plots.areaHa}, excluded.area_ha)`, areaSource: sql`coalesce(${plots.areaSource}, excluded.area_source)` },
        });
      const [elsewhere] = await tx.select({ id: registrations.id }).from(registrations)
        .where(and(eq(registrations.plotHash, p.hash), eq(registrations.season, a.station.season), ne(registrations.stationId, a.station.id))).limit(1);
      if (elsewhere) issues.push("also_at_another_station");
      const key = and(eq(registrations.plotHash, p.hash), eq(registrations.season, a.station.season), eq(registrations.stationId, a.station.id));
      const [old] = await tx.select().from(registrations).where(key);
      if (old && old.farmerId !== farmer.id) {
        report.rejected.push({ ref: p.ref, label: p.plot_label, issues: ["claimed_by_other_farmer"] });
        continue;
      }
      let id: number;
      // The same farmer and plot name with a new shape is a corrected location, not a second plot.
      const [moved] = old || !p.plot_label ? [] : await tx.select().from(registrations)
        .where(and(stationSeason(a), eq(registrations.farmerId, farmer.id), eq(registrations.label, p.plot_label)));
      if (moved) {
        if (await inSealedLot(tx, moved.id)) {
          report.rejected.push({ ref: p.ref, label: p.plot_label, issues: ["in_sealed_lot"] });
          continue;
        }
        // Decisions and evidence were about the old ground.
        await tx.update(evidence).set({ status: "rejected", reviewNote: "The plot's location was changed." })
          .where(eq(evidence.registrationId, moved.id));
        await tx.update(registrations).set({
          plotHash: p.hash, source: opts.source, fixes: p.fixes, issues, blocking, override: null, overrideRisk: null, overrideNote: null,
          overrideBy: null, overrideAt: null, appealStatus: null, appealNote: null, appealAt: null, notifiedState: null, createdBy: a.user.id,
        }).where(eq(registrations.id, moved.id));
        await record(tx, a.station.id, actorName(a), "plot.location_changed", `plot #${moved.id}`, { from: moved.plotHash, to: p.hash });
        id = moved.id;
        report.updated++;
      } else if (old) {
        await tx.update(registrations).set({ issues, blocking, fixes: p.fixes, label: p.plot_label ?? old.label }).where(eq(registrations.id, old.id));
        id = old.id;
        report.updated++;
      } else {
        const [{ count }] = await tx.select({ count: sql<number>`count(*)::int` }).from(registrations)
          .where(and(eq(registrations.farmerId, farmer.id), eq(registrations.season, a.station.season)));
        const [reg] = await tx.insert(registrations).values({
          plotHash: p.hash, season: a.station.season, stationId: a.station.id, farmerId: farmer.id,
          label: p.plot_label ?? `${farmer.code}/${count + 1}`, place: p.place, source: opts.source,
          fixes: p.fixes, issues, blocking, createdBy: a.user.id,
        }).returning();
        id = reg.id;
        report.added++;
      }
      report.registrationIds.push(id);
      tally(report.fixes, p.fixes);
      tally(report.issues, issues);
    }
    await record(tx, a.station.id, actorName(a), fromPin ? "plot.mapped" : "plots.imported", `${report.added + report.updated} plot(s)`, {
      source: opts.source, added: report.added, updated: report.updated, rejected: report.rejected.length, season: a.station.season,
    });
  });
  return report;
}

async function inSealedLot(tx: Conn, registrationId: number): Promise<boolean> {
  const [hit] = await tx.select({ id: deliveries.id }).from(deliveries).innerJoin(lots, eq(deliveries.lotId, lots.id))
    .where(and(eq(lots.status, "sealed"), sql`${deliveries.registrationIds} @> ${JSON.stringify([registrationId])}::jsonb`)).limit(1);
  return !!hit;
}

/** For entries made by mistake. Anything that already has cherry or evidence behind it stays on record. */
export async function removePlot(a: Actor, id: number): Promise<void> {
  const row = await rosterRow(a, id);
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(7302, ${a.station.id}::int)`);
    const [used] = await tx.select({ id: deliveries.id }).from(deliveries).where(sql`${deliveries.registrationIds} @> ${JSON.stringify([id])}::jsonb`).limit(1);
    const [told] = await tx.select({ id: evidence.id }).from(evidence).where(and(eq(evidence.registrationId, id), isNotNull(evidence.submittedAt))).limit(1);
    if (used || told) throw new AppError("This plot has deliveries or evidence, so it stays on record. Map it again to correct its location.", 409, "in_use");
    await tx.delete(evidence).where(eq(evidence.registrationId, id));
    await tx.delete(registrations).where(eq(registrations.id, id));
    await record(tx, a.station.id, actorName(a), "plot.removed", `plot #${id}`, { label: row.reg.label, plot: row.plot.hash });
  });
}

/** Bring last season's list forward. Plots keep their screening; decisions are made again. */
export async function carryForward(a: Actor, fromSeason: string): Promise<number> {
  return db.transaction(async (tx) => {
    const old = await tx.select().from(registrations).where(and(eq(registrations.stationId, a.station.id), eq(registrations.season, fromSeason)));
    let n = 0;
    for (const r of old) {
      const done = await tx.insert(registrations).values({
        plotHash: r.plotHash, season: a.station.season, stationId: r.stationId, farmerId: r.farmerId, label: r.label, place: r.place,
        source: "carried", fixes: r.fixes, issues: r.issues, blocking: r.blocking, createdBy: a.user.id,
      }).onConflictDoNothing().returning({ id: registrations.id });
      n += done.length;
    }
    await record(tx, a.station.id, actorName(a), "roster.carried_forward", a.station.season, { from: fromSeason, plots: n });
    return n;
  });
}

export function farmerRegistrations(conn: Conn, a: Actor, farmerId: number): Promise<RosterRow[]> {
  return roster(conn, and(stationSeason(a), eq(registrations.farmerId, farmerId)));
}

export async function mapImage(a: Actor, title: string, labels: Record<string, string>): Promise<Buffer | null> {
  const rows = await roster(db, stationSeason(a));
  if (!rows.length) return null;
  return geo.map(rows.map((r) => ({ hash: r.plot.hash, geometry: r.plot.geometry as Geometry, label: r.reg.label, lane: LANE_OF[r.state] })), title, labels);
}

export const recentFarmers = (a: Actor, limit = 8) =>
  db.select().from(farmers).where(eq(farmers.stationId, a.station.id)).orderBy(desc(farmers.id)).limit(limit);
