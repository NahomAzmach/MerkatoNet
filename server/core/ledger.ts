import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { LANE_OF, laneFor, MAX_CHERRY_KG_PER_HA, type Lane } from "@shared/domain";
import { deliveries, farmers, lots, media, registrations, type Delivery, type Farmer, type Lot } from "@shared/schema";
import { db, type Conn, type Tx } from "../db";
import { record } from "./audit";
import { actorName, newToken, requireManager, type Actor } from "./auth";
import { AppError, notFound } from "./errors";
import { farmerRegistrations, roster, type RosterRow } from "./roster";

const lockStation = (tx: Tx, a: Actor) => tx.execute(sql`select pg_advisory_xact_lock(7302, ${a.station.id}::int)`);

async function openLot(tx: Tx, a: Actor, lane: "A" | "B"): Promise<Lot> {
  const here = and(eq(lots.stationId, a.station.id), eq(lots.season, a.station.season));
  const [open] = await tx.select().from(lots).where(and(here, eq(lots.lane, lane), eq(lots.status, "open"))).orderBy(desc(lots.id)).limit(1);
  if (open) return open;
  const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(lots).where(and(here, eq(lots.originalLane, lane)));
  const code = `${a.station.code}-${a.station.season.slice(2).replace("/", "")}-${lane}${n + 1}`;
  const [lot] = await tx.insert(lots).values({
    stationId: a.station.id, season: a.station.season, lane, originalLane: lane, code, token: newToken(),
  }).returning();
  await record(tx, a.station.id, actorName(a), "lot.opened", code);
  return lot;
}

async function yieldWarnings(tx: Conn, a: Actor, farmer: Farmer, rows: RosterRow[], kg: number): Promise<string[]> {
  if (!rows.length) return [];
  if (rows.some((r) => !r.plot.areaHa)) return ["area_unknown"];
  const area = rows.reduce((s, r) => s + r.plot.areaHa!, 0);
  const [{ total }] = await tx.select({ total: sql<number>`coalesce(sum(${deliveries.kg}), 0)::float8` }).from(deliveries)
    .where(and(eq(deliveries.farmerId, farmer.id), eq(deliveries.season, a.station.season)));
  return total + kg > area * MAX_CHERRY_KG_PER_HA ? ["yield_implausible"] : [];
}

export interface DeliveryResult { delivery: Delivery; lot: Lot | null; farmer: Farmer }

/** The gate. Nothing reaches Lot A unless every plot behind it is cleared at this moment. */
export async function recordDelivery(a: Actor, input: { farmerId: number; kg: number; registrationIds?: number[] }): Promise<DeliveryResult> {
  if (!(input.kg > 0 && input.kg <= 20_000)) throw new AppError("Enter a weight between 1 and 20,000 kg.", 400, "bad_weight");
  return db.transaction(async (tx) => {
    await lockStation(tx, a);
    const [farmer] = await tx.select().from(farmers).where(and(eq(farmers.id, input.farmerId), eq(farmers.stationId, a.station.id)));
    if (!farmer) throw notFound("Farmer");
    const all = await farmerRegistrations(tx, a, farmer.id);
    const rows = input.registrationIds?.length ? all.filter((r) => input.registrationIds!.includes(r.reg.id)) : all;
    if (input.registrationIds?.length && rows.length !== new Set(input.registrationIds).size) throw notFound("Plot");
    const { lane, reasons } = laneFor(rows.map((r) => r.state));
    const warnings = await yieldWarnings(tx, a, farmer, rows, input.kg);
    if (!farmer.consentAt) warnings.push("consent_missing");
    const lot = lane === "HOLD" ? null : await openLot(tx, a, lane);
    const [delivery] = await tx.insert(deliveries).values({
      stationId: a.station.id, season: a.station.season, farmerId: farmer.id, registrationIds: rows.map((r) => r.reg.id),
      kg: Math.round(input.kg * 10) / 10, lane, lotId: lot?.id ?? null, reasons, warnings, token: newToken(), recordedBy: a.user.id,
    }).returning();
    await record(tx, a.station.id, actorName(a), "delivery.recorded", `D-${delivery.id}`, {
      farmer: farmer.code, kg: delivery.kg, lane, lot: lot?.code ?? null, reasons, warnings, plots: rows.map((r) => r.plot.hash),
    });
    return { delivery, lot, farmer };
  });
}

/** Where a held delivery could go now that its plots may have changed. */
export async function holdOutcome(conn: Conn, a: Actor, d: Delivery): Promise<{ lane: Lane; reasons: string[] }> {
  // A farmer who was unmapped on the day may have been mapped since.
  const rows = d.registrationIds.length
    ? await roster(conn, and(inArray(registrations.id, d.registrationIds), eq(registrations.stationId, a.station.id)))
    : await farmerRegistrations(conn, a, d.farmerId);
  return laneFor(rows.map((r) => r.state));
}

/** Move a held delivery once the bag has physically moved. Mixed cherry can't be unmixed, so nothing leaves Lot B. */
export async function moveDelivery(a: Actor, id: number, to: "A" | "B"): Promise<DeliveryResult> {
  return db.transaction(async (tx) => {
    await lockStation(tx, a);
    const [d] = await tx.select().from(deliveries).where(and(eq(deliveries.id, id), eq(deliveries.stationId, a.station.id)));
    if (!d) throw notFound("Delivery");
    if (d.lane !== "HOLD") throw new AppError("This delivery has already been pooled, so it can't move.", 409, "already_pooled");
    if (d.season !== a.station.season) throw new AppError("This delivery belongs to another season.", 409, "other_season");
    const now = await holdOutcome(tx, a, d);
    if (to === "A" && now.lane !== "A") {
      throw new AppError("This delivery can't join Lot A: not every plot behind it is cleared.", 409, "gate_closed", now.reasons);
    }
    const regIds = d.registrationIds.length ? d.registrationIds : (await farmerRegistrations(tx, a, d.farmerId)).map((r) => r.reg.id);
    const lot = await openLot(tx, a, to);
    const [delivery] = await tx.update(deliveries).set({ lane: to, lotId: lot.id, registrationIds: regIds, reasons: now.reasons, movedAt: new Date() })
      .where(eq(deliveries.id, id)).returning();
    const [farmer] = await tx.select().from(farmers).where(eq(farmers.id, d.farmerId));
    await record(tx, a.station.id, actorName(a), "delivery.moved", `D-${id}`, { from: "HOLD", to, lot: lot.code });
    return { delivery, lot, farmer };
  });
}

export async function getLot(a: Actor, id: number, conn: Conn = db): Promise<Lot> {
  const [lot] = await conn.select().from(lots).where(and(eq(lots.id, id), eq(lots.stationId, a.station.id)));
  if (!lot) throw notFound("Lot");
  return lot;
}

export interface LotContents { lot: Lot; items: { delivery: Delivery; farmer: Farmer }[]; rows: RosterRow[]; kg: number }

export async function lotContents(conn: Conn, lot: Lot): Promise<LotContents> {
  const items = await conn.select({ delivery: deliveries, farmer: farmers }).from(deliveries)
    .innerJoin(farmers, eq(deliveries.farmerId, farmers.id)).where(eq(deliveries.lotId, lot.id)).orderBy(deliveries.id);
  const ids = [...new Set(items.flatMap((i) => i.delivery.registrationIds))];
  const rows = ids.length ? await roster(conn, inArray(registrations.id, ids)) : [];
  return { lot, items, rows, kg: Math.round(items.reduce((s, i) => s + i.delivery.kg, 0) * 10) / 10 };
}

export interface Check { code: string; count?: number; items?: string[] }

/** Everything is looked at again before sealing: a plot can change after its cherry was pooled. */
export async function sealCheck(conn: Conn, a: Actor, lot: Lot): Promise<{ blockers: Check[]; warnings: Check[] }> {
  const { items, rows } = await lotContents(conn, lot);
  const blockers: Check[] = [];
  const warnings: Check[] = [];
  const add = (to: Check[], code: string, list: string[]) => { if (list.length) to.push({ code, count: list.length, items: list.slice(0, 20) }); };
  if (!items.length) blockers.push({ code: "empty" });
  if (lot.lane === "B") return { blockers, warnings };
  add(blockers, "plots_not_cleared", rows.filter((r) => LANE_OF[r.state] !== "A").map((r) => r.reg.label));
  add(blockers, "deliveries_without_plot", items.filter((i) => !i.delivery.registrationIds.length).map((i) => `D-${i.delivery.id}`));
  add(blockers, "consent_missing", [...new Set(items.filter((i) => !i.farmer.consentAt).map((i) => i.farmer.code))]);
  add(warnings, "yield_implausible", [...new Set(items.filter((i) => i.delivery.warnings.includes("yield_implausible")).map((i) => i.farmer.code))]);
  add(warnings, "area_unknown", rows.filter((r) => !r.plot.areaHa).map((r) => r.reg.label));
  add(warnings, "also_at_another_station", rows.filter((r) => r.reg.issues.includes("also_at_another_station")).map((r) => r.reg.label));
  add(warnings, "overlapping_plots", rows.filter((r) => r.reg.issues.includes("overlaps_other_plot")).map((r) => r.reg.label));
  add(warnings, "shape_changed", rows.filter((r) => r.reg.issues.includes("shape_changed_check_boundary")).map((r) => r.reg.label));
  add(warnings, "possible_canopy_thinning", rows.filter((r) => r.plot.imagery?.canopy_signal === "possible_thinning").map((r) => r.reg.label));
  add(warnings, "local_screen_only", rows.filter((r) => r.plot.engine !== "whisp").map((r) => r.reg.label));
  add(warnings, "imagery_not_ready", rows.filter((r) => r.plot.imageryStatus === "pending" || r.plot.imageryStatus === "running").map((r) => r.reg.label));
  const docs = await conn.select({ id: media.id }).from(media)
    .where(and(eq(media.stationId, a.station.id), eq(media.kind, "document"), sql`${media.deletedAt} is null`)).limit(1);
  if (!docs.length) warnings.push({ code: "no_legality_documents" });
  return { blockers, warnings };
}

export const RETENTION_YEARS = 5;

export async function sealLot(a: Actor, id: number): Promise<Lot> {
  requireManager(a);
  return db.transaction(async (tx) => {
    await lockStation(tx, a);
    const lot = await getLot(a, id, tx);
    if (lot.status === "sealed") throw new AppError("This lot is already sealed.", 409, "already_sealed");
    const check = await sealCheck(tx, a, lot);
    if (check.blockers.length) throw new AppError("This lot can't be sealed yet.", 409, "seal_blocked", check);
    const now = new Date();
    const retainUntil = new Date(now);
    retainUntil.setUTCFullYear(now.getUTCFullYear() + RETENTION_YEARS);
    const [sealed] = await tx.update(lots).set({ status: "sealed", sealedAt: now, sealedBy: a.user.id, retainUntil }).where(eq(lots.id, id)).returning();
    const { kg, rows } = await lotContents(tx, sealed);
    await record(tx, a.station.id, actorName(a), "lot.sealed", lot.code, {
      lane: lot.lane, kg, plots: rows.length, warnings: check.warnings.map((w) => w.code),
    });
    return sealed;
  });
}

/** If a plot turns bad after pooling, the honest outcome is that the whole lot loses EU status. */
export async function downgradeLot(a: Actor, id: number, note: string): Promise<Lot> {
  requireManager(a);
  return db.transaction(async (tx) => {
    await lockStation(tx, a);
    const lot = await getLot(a, id, tx);
    if (lot.lane !== "A" || lot.status !== "open") throw new AppError("Only an open Lot A can be moved to Lot B.", 409, "not_open_a");
    const [done] = await tx.update(lots).set({ lane: "B" }).where(eq(lots.id, id)).returning();
    await tx.update(deliveries).set({ lane: "B" }).where(eq(deliveries.lotId, id));
    await record(tx, a.station.id, actorName(a), "lot.downgraded", lot.code, { note });
    return done;
  });
}
