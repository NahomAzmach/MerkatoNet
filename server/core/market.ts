import { and, desc, eq, sql } from "drizzle-orm";
import { LABEL_PRESCREENED } from "@shared/domain";
import { deliveries, farmers, listings, lots, offers, stations, type Lot, type Offer, type Station } from "@shared/schema";
import { db } from "../db";
import { record } from "./audit";
import { actorName, newToken, requireManager, type Actor } from "./auth";
import { AppError, notFound } from "./errors";
import { getLot, lotContents } from "./ledger";

/** What a stranger may see: nothing that identifies or locates a farmer. */
async function publicLot(lot: Lot, station: Station) {
  const c = await lotContents(db, lot);
  return {
    code: lot.code, token: lot.token, lane: lot.lane, status: lot.status, season: lot.season, sealedAt: lot.sealedAt,
    label: lot.lane === "A" && lot.status === "sealed" ? LABEL_PRESCREENED : null,
    station: station.name, cooperative: station.cooperative, region: station.region, woreda: station.woreda,
    cherryKg: c.kg, deliveries: c.items.length, plots: c.rows.length, areaHa: Math.round(c.rows.reduce((s, r) => s + (r.plot.areaHa ?? 0), 0) * 100) / 100,
    clearedByMaps: c.rows.filter((r) => r.state === "cleared").length,
    clearedByReview: c.rows.filter((r) => r.state === "cleared_by_review").length,
    whispScreened: c.rows.length > 0 && c.rows.every((r) => r.plot.engine === "whisp"),
    packSha256: lot.packSha256,
  };
}

export async function publicListings(id?: number) {
  const rows = await db.select().from(listings).innerJoin(lots, eq(listings.lotId, lots.id)).innerJoin(stations, eq(lots.stationId, stations.id))
    .where(id ? eq(listings.id, id) : sql`${listings.status} <> 'withdrawn'`).orderBy(desc(listings.id)).limit(100);
  return Promise.all(rows.filter((r) => r.listings.status !== "withdrawn").map(async (r) => {
    const [p] = await db.select({
      count: sql<number>`count(*)::int`, best: sql<number | null>`max(${offers.usdPerKg})`,
    }).from(offers).where(and(eq(offers.listingId, r.listings.id), sql`${offers.status} <> 'declined'`));
    return { ...r.listings, lot: await publicLot(r.lots, r.stations), offers: p.count, bestOffer: p.best };
  }));
}

/** Prices buyers and stations actually agreed, so the next station knows what to ask for. */
export async function priceBoard() {
  return db.select({
    region: stations.region, process: listings.process, deals: sql<number>`count(*)::int`,
    low: sql<number>`min(${offers.usdPerKg})`, mid: sql<number>`percentile_cont(0.5) within group (order by ${offers.usdPerKg})`, high: sql<number>`max(${offers.usdPerKg})`,
  }).from(offers).innerJoin(listings, eq(offers.listingId, listings.id)).innerJoin(lots, eq(listings.lotId, lots.id)).innerJoin(stations, eq(lots.stationId, stations.id))
    .where(eq(offers.status, "accepted")).groupBy(stations.region, listings.process);
}

export async function listLot(a: Actor, lotId: number, input: { process: string; greenKg: number; askUsdPerKg: number; notes: string }) {
  requireManager(a);
  const lot = await getLot(a, lotId);
  if (lot.lane !== "A" || lot.status !== "sealed" || !lot.packFile) throw new AppError("Seal the lot and build its evidence pack first.", 409, "not_ready");
  const { kg } = await lotContents(db, lot);
  // Cherry loses over 80% of its weight on the way to green; more green than this means coffee was added.
  if (input.greenKg > kg * 0.25) throw new AppError(`${kg} kg of cherry can't yield ${input.greenKg} kg of green coffee. The most is about ${Math.floor(kg * 0.25)} kg.`, 400, "too_much_green");
  return db.transaction(async (tx) => {
    const [l] = await tx.insert(listings).values({ lotId, ...input })
      .onConflictDoUpdate({ target: listings.lotId, set: { ...input, status: "active" }, setWhere: sql`${listings.status} <> 'committed'` }).returning();
    if (!l) throw new AppError("This lot is already committed to a buyer.", 409, "committed");
    await record(tx, a.station.id, actorName(a), "lot.listed", lot.code, { greenKg: input.greenKg, askUsdPerKg: input.askUsdPerKg });
    return l;
  });
}

export async function withdrawListing(a: Actor, lotId: number) {
  requireManager(a);
  const lot = await getLot(a, lotId);
  await db.transaction(async (tx) => {
    const done = await tx.update(listings).set({ status: "withdrawn" }).where(and(eq(listings.lotId, lotId), eq(listings.status, "active"))).returning();
    if (!done.length) throw new AppError("This lot has no open listing.", 409, "not_listed");
    await record(tx, a.station.id, actorName(a), "lot.withdrawn", lot.code);
  });
}

export type OfferInput = Pick<Offer, "buyerName" | "buyerEmail" | "company" | "country" | "operatorSize" | "kg" | "usdPerKg" | "message">;

export async function makeOffer(listingId: number, input: OfferInput): Promise<Offer> {
  const [l] = await db.select().from(listings).where(eq(listings.id, listingId));
  if (!l || l.status !== "active") throw new AppError("This lot is no longer open for offers.", 409, "closed");
  if (input.kg > l.greenKg) throw new AppError(`Only ${l.greenKg} kg is available.`, 400, "too_much");
  const [o] = await db.insert(offers).values({ listingId, ...input, token: newToken() }).returning();
  return o;
}

export const stationOffers = (a: Actor) =>
  db.select({ offer: offers, lotCode: lots.code, lotId: lots.id, askUsdPerKg: listings.askUsdPerKg, listingStatus: listings.status })
    .from(offers).innerJoin(listings, eq(offers.listingId, listings.id)).innerJoin(lots, eq(listings.lotId, lots.id))
    .where(eq(lots.stationId, a.station.id)).orderBy(desc(offers.id));

/** Accepting is what opens the evidence pack to the buyer: farm locations are not shared before that. */
export async function respondToOffer(a: Actor, offerId: number, accept: boolean, reply: string): Promise<void> {
  requireManager(a);
  const row = (await stationOffers(a)).find((o) => o.offer.id === offerId);
  if (!row) throw notFound("Offer");
  await db.transaction(async (tx) => {
    if (accept) {
      const taken = await tx.update(listings).set({ status: "committed" })
        .where(and(eq(listings.id, row.offer.listingId), eq(listings.status, "active"))).returning();
      if (!taken.length) throw new AppError("This lot is already committed or withdrawn.", 409, "closed");
    }
    const done = await tx.update(offers).set({ status: accept ? "accepted" : "declined", reply: reply.trim() || null, respondedAt: new Date() })
      .where(and(eq(offers.id, offerId), eq(offers.status, "open"))).returning();
    if (!done.length) throw new AppError("This offer has already been answered.", 409, "answered");
    if (accept) await tx.update(offers).set({ status: "declined", respondedAt: new Date() }).where(and(eq(offers.listingId, row.offer.listingId), eq(offers.status, "open")));
    await record(tx, a.station.id, actorName(a), accept ? "offer.accepted" : "offer.declined", row.lotCode, { offer: offerId, kg: row.offer.kg, usdPerKg: row.offer.usdPerKg });
  });
}

export async function offerByToken(token: string) {
  const [r] = await db.select().from(offers).innerJoin(listings, eq(offers.listingId, listings.id)).innerJoin(lots, eq(listings.lotId, lots.id))
    .innerJoin(stations, eq(lots.stationId, stations.id)).where(eq(offers.token, token));
  if (!r) throw notFound("Offer");
  return { offer: r.offers, listing: r.listings, lot: r.lots, view: await publicLot(r.lots, r.stations) };
}

/** The page behind a QR code. Works for a single delivery slip and for a whole lot. */
export async function receipt(token: string) {
  const [d] = await db.select().from(deliveries).innerJoin(farmers, eq(deliveries.farmerId, farmers.id)).innerJoin(stations, eq(deliveries.stationId, stations.id))
    .leftJoin(lots, eq(deliveries.lotId, lots.id)).where(eq(deliveries.token, token));
  if (d) {
    return {
      kind: "delivery" as const, number: `D-${d.deliveries.id}`, at: d.deliveries.createdAt, kg: d.deliveries.kg, lane: d.deliveries.lane,
      reasons: d.deliveries.reasons, farmerCode: d.farmers.code, station: d.stations.name, season: d.deliveries.season,
      lot: d.lots ? { code: d.lots.code, status: d.lots.status, token: d.lots.token } : null,
    };
  }
  const [l] = await db.select().from(lots).innerJoin(stations, eq(lots.stationId, stations.id)).where(eq(lots.token, token));
  if (l) return { kind: "lot" as const, ...(await publicLot(l.lots, l.stations)) };
  throw notFound("Receipt");
}
