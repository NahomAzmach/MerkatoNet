import { and, eq } from "drizzle-orm";
import type { Answers, Geometry, Lang } from "@shared/domain";
import { evidence, media, registrations, type Evidence, type Media } from "@shared/schema";
import { db, type Tx } from "../db";
import { record } from "./audit";
import { actorName, requireManager, type Actor } from "./auth";
import { AppError } from "./errors";
import { rosterRow, type RosterRow } from "./roster";

const toRad = (d: number) => (d * Math.PI) / 180;
export function distanceM([lon1, lat1]: [number, number], [lon2, lat2]: [number, number]): number {
  const h = Math.sin(toRad(lat2 - lat1) / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(toRad(lon2 - lon1) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}
function inside([x, y]: [number, number], ring: [number, number][]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
/** Metres from a position to the plot: 0 inside, otherwise to the nearest corner or edge midpoint. */
export function distanceToPlot(p: [number, number], g: Geometry): number {
  if (g.type === "Point") return Math.round(distanceM(p, g.coordinates));
  const ring = g.coordinates[0];
  if (inside(p, ring)) return 0;
  const pts = ring.flatMap((c, i) => (i ? [c, [(c[0] + ring[i - 1][0]) / 2, (c[1] + ring[i - 1][1]) / 2] as [number, number]] : [c]));
  return Math.round(Math.min(...pts.map((c) => distanceM(p, c))));
}

export const adverse = (x: Answers) => x.coffeeBefore2021 !== "yes" || x.treesCut !== "no" || x.landRight !== "yes";

export async function requestEvidence(tx: Tx, reg: { id: number; stationId: number }, lang: Lang, actor: string, why: string): Promise<Evidence> {
  const [e] = await tx.insert(evidence).values({ registrationId: reg.id, lang }).returning();
  await record(tx, reg.stationId, actor, "evidence.requested", `plot #${reg.id}`, { why });
  return e;
}

export interface EvidenceInput { photo: Media; voice?: Media | null; statement?: string; answers: Answers; lang: Lang }

export async function submitEvidence(a: Actor, registrationId: number, input: EvidenceInput): Promise<RosterRow> {
  const row = await rosterRow(a, registrationId);
  const open = row.evidence && ["requested", "submitted"].includes(row.evidence.status) ? row.evidence : null;
  if (!open && row.state !== "needs_evidence" && row.state !== "under_appeal") {
    throw new AppError("No evidence is being asked for on this plot.", 409, "not_requested");
  }
  if (!input.voice && !input.statement?.trim()) throw new AppError("Add a voice note or write what the farmer said.", 400, "no_statement");
  for (const m of [input.photo, input.voice]) if (m && m.stationId !== a.station.id) throw new AppError("That file belongs to another station.", 403);
  const meta = input.photo.meta;
  const distance = meta?.lat != null && meta.lon != null ? distanceToPlot([meta.lon, meta.lat], row.plot.geometry) : null;
  await db.transaction(async (tx) => {
    const current = open ?? await requestEvidence(tx, row.reg, input.lang, actorName(a), "offered");
    if (meta) await tx.update(media).set({ meta: { ...meta, distanceM: distance } }).where(eq(media.id, input.photo.id));
    await tx.update(evidence).set({
      status: "submitted", lang: input.lang, photoId: input.photo.id, voiceId: input.voice?.id ?? null,
      statement: input.statement?.trim().slice(0, 4000) || null, statementSource: input.statement?.trim() ? "typed" : null,
      translation: null, translationSource: null, aiReview: null, terms: [], answers: input.answers,
      enriched: false, submittedBy: a.user.id, submittedAt: new Date(),
    }).where(eq(evidence.id, current.id));
    await record(tx, a.station.id, actorName(a), "evidence.submitted", `plot #${registrationId}`, {
      answers: { ...input.answers }, photo: input.photo.sha256, voice: input.voice?.sha256 ?? null, photoDistanceM: distance,
    });
  });
  return rosterRow(a, registrationId);
}

export async function reviewEvidence(a: Actor, registrationId: number, decision: "approve" | "ask_again" | "quarantine", note: string): Promise<RosterRow> {
  requireManager(a);
  const row = await rosterRow(a, registrationId);
  const e = row.evidence;
  if (!e || e.status !== "submitted") throw new AppError("There is no new evidence to review on this plot.", 409, "nothing_to_review");
  const selfReview = e.submittedBy === a.user.id;
  const risky = row.plot.risk === "high" || (e.answers && adverse(e.answers)) || selfReview || row.plot.imagery?.canopy_signal === "possible_thinning";
  const text = note.trim();
  if (text.length < (decision === "approve" && !risky ? 0 : 10)) {
    throw new AppError(
      decision === "approve"
        ? "Write why you are clearing this plot. The maps, the answers or the reviewer call for an explanation the buyer can read."
        : "Write a short reason the farmer can be told.",
      400, "note_required",
    );
  }
  await db.transaction(async (tx) => {
    const now = new Date();
    await tx.update(evidence).set({
      status: decision === "approve" ? "approved" : "rejected", reviewedBy: a.user.id, reviewedAt: now, reviewNote: text || null,
    }).where(eq(evidence.id, e.id));
    const appeal = row.reg.appealStatus === "open" && decision !== "ask_again"
      ? { appealStatus: decision === "approve" ? "upheld" as const : "rejected" as const } : {};
    if (decision === "ask_again") await requestEvidence(tx, row.reg, e.lang, actorName(a), text);
    else {
      await tx.update(registrations).set({
        override: decision === "approve" ? "cleared" : "quarantined", overrideRisk: row.plot.risk, overrideNote: text || null,
        overrideBy: a.user.id, overrideAt: now, ...appeal,
      }).where(eq(registrations.id, registrationId));
    }
    await record(tx, a.station.id, actorName(a), `evidence.${decision}`, `plot #${registrationId}`, { note: text, selfReview, risk: row.plot.risk });
  });
  return rosterRow(a, registrationId);
}

/** Quarantine needs no evidence; going back to what the maps say needs a reason. */
export async function setQuarantine(a: Actor, registrationId: number, on: boolean, note: string): Promise<RosterRow> {
  requireManager(a);
  if (note.trim().length < 10) throw new AppError("Write a short reason the farmer can be told.", 400, "note_required");
  const row = await rosterRow(a, registrationId);
  await db.transaction(async (tx) => {
    await tx.update(registrations).set({
      override: on ? "quarantined" : null, overrideRisk: on ? row.plot.risk : null, overrideNote: note.trim(), overrideBy: a.user.id, overrideAt: new Date(),
      ...(on && row.reg.appealStatus === "open" ? { appealStatus: "rejected" as const } : {}),
    }).where(eq(registrations.id, registrationId));
    await record(tx, a.station.id, actorName(a), on ? "plot.quarantined" : "plot.decision_reset", `plot #${registrationId}`, { note: note.trim() });
  });
  return rosterRow(a, registrationId);
}

/** A farmer can ask for a person to decide. Until then their cherry is held, not sent to Lot B. */
export async function appeal(a: Actor, registrationId: number, note: string): Promise<RosterRow> {
  const row = await rosterRow(a, registrationId);
  if (row.state !== "flagged" && row.state !== "quarantined") throw new AppError("Only a flagged or quarantined plot can be appealed.", 409, "not_flagged");
  await db.transaction(async (tx) => {
    await tx.update(registrations).set({ appealStatus: "open", appealAt: new Date(), appealNote: note.trim().slice(0, 1000) || null })
      .where(and(eq(registrations.id, registrationId), eq(registrations.stationId, a.station.id)));
    await record(tx, a.station.id, actorName(a), "plot.appealed", `plot #${registrationId}`, { note: note.trim() });
    if (!row.evidence || row.evidence.status === "approved" || row.evidence.status === "rejected") {
      await requestEvidence(tx, row.reg, a.user.lang, actorName(a), "appeal");
    }
  });
  return rosterRow(a, registrationId);
}

/** A person's transcript always wins over a machine's. */
export async function editStatement(a: Actor, registrationId: number, input: { statement: string; translation: string }): Promise<RosterRow> {
  const row = await rosterRow(a, registrationId);
  if (!row.evidence?.submittedAt) throw new AppError("There is no statement on this plot yet.", 409, "nothing_to_edit");
  await db.transaction(async (tx) => {
    await tx.update(evidence).set({
      statement: input.statement.trim() || null, statementSource: input.statement.trim() === row.evidence!.statement ? row.evidence!.statementSource : "person",
      translation: input.translation.trim() || null, translationSource: input.translation.trim() === row.evidence!.translation ? row.evidence!.translationSource : "person",
    }).where(eq(evidence.id, row.evidence!.id));
    await record(tx, a.station.id, actorName(a), "evidence.statement_edited", `plot #${registrationId}`);
  });
  return rosterRow(a, registrationId);
}
