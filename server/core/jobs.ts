import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import { LANE_OF } from "@shared/domain";
import { evidence, media, plots, registrations, stations, type Plot } from "@shared/schema";
import { db } from "../db";
import { aiReady, readEvidence } from "./ai";
import { record } from "./audit";
import { requestEvidence } from "./evidence";
import { readMedia, saveMedia } from "./files";
import { geo } from "./geo";
import { applyLexicon } from "./lexicon";
import { flushSms, queueSms } from "./notify";
import { roster, type RosterRow } from "./roster";
import { smsText } from "@shared/messages";

const SYSTEM = "MerkatoNet (automatic)";
const MAX_ATTEMPTS = 5;
const asInput = (p: Plot) => ({ hash: p.hash, geometry: p.geometry, area_ha: p.areaHa });

/** Called when a plot's result matters to someone who is not looking at the screen. */
type Notifier = (userId: number, rows: RosterRow[]) => Promise<void>;
let notifyUser: Notifier = async () => {};
export const onResults = (f: Notifier) => { notifyUser = f; };

/** Work left "running" by a crash is picked up again. */
export async function resumeJobs() {
  await db.update(plots).set({ status: "pending" }).where(eq(plots.status, "running"));
  await db.update(plots).set({ imageryStatus: "pending" }).where(eq(plots.imageryStatus, "running"));
}

export async function screenPending(): Promise<number> {
  const due = await db.select().from(plots).where(and(eq(plots.status, "pending"), lte(plots.nextAttemptAt, new Date())))
    .orderBy(asc(plots.createdAt)).limit(200);
  if (!due.length) return 0;
  const hashes = due.map((p) => p.hash);
  await db.update(plots).set({ status: "running" }).where(inArray(plots.hash, hashes));
  let results: Awaited<ReturnType<typeof geo.screen>>["results"];
  try {
    results = (await geo.screen(due.map(asInput))).results;
  } catch (e) {
    results = hashes.map((hash) => ({ hash, error: (e as Error).message }));
  }
  const byHash = new Map(results.map((r) => [r.hash, r]));
  for (const p of due) {
    const r = byHash.get(p.hash);
    if (!r?.risk) {
      const attempts = p.attempts + 1;
      await db.update(plots).set({
        attempts, error: r?.error ?? "No result came back.", status: attempts >= MAX_ATTEMPTS ? "error" : "pending",
        nextAttemptAt: new Date(Date.now() + 2 ** attempts * 15_000),
      }).where(eq(plots.hash, p.hash));
      continue;
    }
    await db.update(plots).set({
      status: "done", risk: r.risk, engine: r.engine, screenedAt: new Date(), attempts: 0, error: null,
      details: { indicators: r.indicators ?? {}, stats: r.stats ?? {}, engineVersion: r.engine_version ?? r.engine ?? "", token: r.token },
    }).where(eq(plots.hash, p.hash));
  }
  return due.length;
}

/** Turn fresh results into evidence requests, log entries and messages. Also covers already-screened plots on a new roster. */
export async function announceResults(): Promise<number> {
  const rows = (await roster(db, sql`(${registrations.notifiedState} is null or ${registrations.notifiedState} = 'checking') and ${plots.status} in ('done', 'error')`))
    .filter((r) => r.state !== "checking").slice(0, 500);
  if (!rows.length) return 0;
  const people = new Map<number, RosterRow[]>();
  const flaggedAt = new Map<number, RosterRow[]>();
  for (const r of rows) {
    const [station] = await db.select().from(stations).where(eq(stations.id, r.reg.stationId));
    await db.transaction(async (tx) => {
      await tx.update(registrations).set({ notifiedState: r.state }).where(eq(registrations.id, r.reg.id));
      await record(tx, r.reg.stationId, SYSTEM, "plot.screened", `plot #${r.reg.id}`, {
        plot: r.plot.hash, risk: r.plot.risk, engine: r.plot.details?.engineVersion ?? null, state: r.state,
      });
      if (r.state === "needs_evidence" && (!r.evidence || r.evidence.status === "rejected")) await requestEvidence(tx, r.reg, station.defaultLang, SYSTEM, "more_info_needed");
    });
    if (r.reg.createdBy) people.set(r.reg.createdBy, [...(people.get(r.reg.createdBy) ?? []), r]);
    if (LANE_OF[r.state] === "B") flaggedAt.set(station.id, [...(flaggedAt.get(station.id) ?? []), r]);
  }
  for (const [userId, list] of people) await notifyUser(userId, list).catch((e) => console.error("[notify]", e.message));
  for (const [stationId, list] of flaggedAt) {
    const [s] = await db.select().from(stations).where(eq(stations.id, stationId));
    if (s.alertPhone) await queueSms(stationId, s.alertPhone, smsText(s.defaultLang, list.map((r) => r.reg.label)));
  }
  return rows.length;
}

export async function loadImagery(batch = 2): Promise<number> {
  // Plots a person has to judge come first.
  const due = await db.select().from(plots).where(and(eq(plots.imageryStatus, "pending"), eq(plots.status, "done")))
    .orderBy(sql`case ${plots.risk} when 'low' then 1 else 0 end`, asc(plots.imageryAttempts), asc(plots.createdAt)).limit(batch);
  await Promise.all(due.map(async (p) => {
    await db.update(plots).set({ imageryStatus: "running" }).where(eq(plots.hash, p.hash));
    try {
      const { jpeg, ...imagery } = await geo.imagery(asInput(p));
      const file = jpeg ? await saveMedia(null, "imagery", `${p.hash.slice(0, 12)}.jpg`, Buffer.from(jpeg, "base64")) : null;
      await db.update(plots).set({ imagery, imageryMediaId: file?.id ?? null, imageryStatus: "done" }).where(eq(plots.hash, p.hash));
    } catch {
      const n = p.imageryAttempts + 1;
      await db.update(plots).set({ imageryAttempts: n, imageryStatus: n >= 3 ? "error" : "pending" }).where(eq(plots.hash, p.hash));
    }
  }));
  return due.length;
}

/** Transcript, glossary and optional AI reading. All of it helps the reviewer; none of it changes a plot's state. */
export async function enrichEvidence(): Promise<number> {
  const due = await db.select({ ev: evidence, reg: registrations }).from(evidence).innerJoin(registrations, eq(evidence.registrationId, registrations.id))
    .where(and(eq(evidence.status, "submitted"), eq(evidence.enriched, false))).limit(3);
  for (const { ev } of due) {
    let { statement, statementSource } = ev;
    if (!statement && ev.voiceId) {
      const [voice] = await db.select().from(media).where(eq(media.id, ev.voiceId));
      try {
        statement = (await geo.transcribe(await readMedia(voice), ev.lang)) || null;
        statementSource = statement ? "asr" : null;
      } catch { /* no recogniser installed: a person types the transcript */ }
    }
    const lex = applyLexicon(statement ?? "", ev.lang);
    if (statementSource === "asr") statement = lex.text;
    let ai: Awaited<ReturnType<typeof readEvidence>> | null = null;
    if (aiReady() && ev.photoId && ev.answers) {
      try {
        const [photo] = await db.select().from(media).where(eq(media.id, ev.photoId));
        ai = await readEvidence({ photoJpeg: await readMedia(photo, true), statement, lang: ev.lang, answers: ev.answers, terms: lex.terms });
      } catch (e) { console.error("[ai]", (e as Error).message); }
    }
    // The submittedAt guard drops this result if the clerk sent new evidence meanwhile.
    await db.update(evidence).set({
      statement, statementSource, terms: lex.terms, enriched: true,
      ...(ai ? { aiReview: ai.review, ...(ai.translation ? { translation: ai.translation, translationSource: "ai" as const } : {}) } : {}),
      ...(ev.lang === "en" && statement && !ai ? { translation: statement, translationSource: "person" as const } : {}),
    }).where(and(eq(evidence.id, ev.id), eq(evidence.enriched, false), eq(evidence.submittedAt, ev.submittedAt!)));
  }
  return due.length;
}

export function startJobs(): () => void {
  let stopped = false;
  const loop = (name: string, work: () => Promise<number | void>, idleMs: number) => {
    const tick = async () => {
      if (stopped) return;
      let n: number | void = 0;
      try { n = await work(); } catch (e) { if (!stopped) console.error(`[${name}]`, (e as Error).message); }
      if (!stopped) setTimeout(tick, n ? 50 : idleMs);
    };
    void tick();
  };
  loop("screening", async () => (await screenPending()) + (await announceResults()), 1500);
  loop("imagery", () => loadImagery(), 3000);
  loop("evidence", enrichEvidence, 2000);
  loop("sms", flushSms, 5000);
  return () => { stopped = true; };
}

export async function rescreen(hashes: string[]) {
  await db.update(plots).set({ status: "pending", attempts: 0, error: null, nextAttemptAt: new Date() })
    .where(and(inArray(plots.hash, hashes), sql`${plots.status} <> 'running'`));
  await db.update(registrations).set({ notifiedState: "checking" }).where(inArray(registrations.plotHash, hashes));
}
