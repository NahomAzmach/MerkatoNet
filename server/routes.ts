import fs from "node:fs";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import QRCode from "qrcode";
import { z, ZodError } from "zod";
import { DOCUMENT_CATEGORIES, LANE_OF, type Answers } from "@shared/domain";
import { audit, deliveries, evidence, farmers, listings, lots, media, notifications, plots, registrations, stations, users } from "@shared/schema";
import { config } from "./config";
import { db } from "./db";
import { aiReady } from "./core/ai";
import { record, verifyChain } from "./core/audit";
import {
  actorName, attachActor, checkPassword, createStation, endSession, hashPassword, invite, newInvite, requireManager, requireUser, startSession, type Actor,
} from "./core/auth";
import { AppError, notFound } from "./core/errors";
import { appeal, editStatement, reviewEvidence, setQuarantine, submitEvidence } from "./core/evidence";
import { getMedia, readMedia, saveMedia } from "./core/files";
import { geo } from "./core/geo";
import { rescreen } from "./core/jobs";
import { downgradeLot, getLot, holdOutcome, lotContents, moveDelivery, recordDelivery, sealCheck, sealLot } from "./core/ledger";
import { listLot, makeOffer, offerByToken, priceBoard, publicListings, receipt, respondToOffer, stationOffers, withdrawListing } from "./core/market";
import { smsReady } from "./core/notify";
import { buildPack, packPath } from "./core/pack";
import { addFarmer, carryForward, erasePersonalData, importFile, mapPlot, recordConsent, removePlot, roster, rosterRow, stationSeason, type RosterRow } from "./core/roster";
import { handle, pushDecision, type Incoming } from "./bot/engine";
import { telegramName } from "./bot/telegram";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 2, fields: 20 } });
const str = (max = 200) => z.string().trim().min(1).max(max);
const opt = (max = 200) => z.string().trim().max(max).default("");
const lang = z.enum(["en", "am", "om"]);
const yesNo = z.enum(["yes", "no", "unsure"]);
const answers = z.object({ coffeeBefore2021: yesNo, treesCut: yesNo, landRight: yesNo });
const credentials = { username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,40}$/, "Use 3 to 40 letters, digits, dots or dashes."), password: z.string().min(8, "Use at least 8 characters.").max(200) };
const idOf = (req: Request) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1 || id > 2_147_483_647) throw notFound("Item");
  return id;
};
const me = (req: Request): Actor => req.actor!;

type Handler = (req: Request, res: Response) => Promise<unknown>;
/** Sends what the handler returns. A handler that has already answered (a file, for example) returns nothing. */
const on = (h: Handler) => (req: Request, res: Response, next: NextFunction) =>
  void h(req, res).then((v) => { if (!res.headersSent) res.json(v ?? { ok: true }); }).catch(next);

/** Slows down password guessing and offer spam. Held in memory: one server process runs one installation. */
function limit(max: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (req: Request, _res: Response, next: NextFunction) => {
    const now = Date.now(), key = req.ip ?? "";
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= max) return next(new AppError("Too many tries. Wait a few minutes.", 429, "slow_down"));
    hits.set(key, [...recent, now]);
    if (hits.size > 10_000) hits.clear();
    next();
  };
}

function plotView({ reg, plot, farmer, evidence: e, state }: RosterRow) {
  return {
    id: reg.id, label: reg.label, place: reg.place, source: reg.source, season: reg.season, fixes: reg.fixes, issues: reg.issues, blocking: reg.blocking,
    state, lane: LANE_OF[state], farmer: { id: farmer.id, code: farmer.code, name: farmer.name, consent: !!farmer.consentAt },
    hash: plot.hash, geometry: plot.geometry, kind: plot.kind, areaHa: plot.areaHa, areaSource: plot.areaSource,
    risk: plot.risk, engine: plot.engine, screenedAt: plot.screenedAt, error: plot.status === "done" ? null : plot.error,
    imageryStatus: plot.imageryStatus, imagery: plot.imagery, hasImage: !!plot.imageryMediaId,
    appeal: reg.appealStatus ? { status: reg.appealStatus, note: reg.appealNote, at: reg.appealAt } : null,
    decision: reg.override ? { kind: reg.override, note: reg.overrideNote, at: reg.overrideAt } : null,
    evidenceStatus: e?.status ?? null, createdAt: reg.createdAt,
  };
}

const sendFile = (res: Response, data: Buffer, mime: string, name: string, attachment = false) =>
  res.type(mime).set("Content-Disposition", `${attachment ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(name)}`)
    .set("Cache-Control", "private, max-age=3600").send(data);

const sendPack = (res: Response, lot: { packFile: string | null }) => {
  if (!lot.packFile || !fs.existsSync(packPath(lot.packFile))) throw new AppError("The evidence pack hasn't been built yet.", 409, "no_pack");
  // Waited for, because a handler that returns before answering gets a JSON reply.
  return new Promise<void>((ok, fail) => res.download(packPath(lot.packFile!), lot.packFile!, (e) => (e && !res.headersSent ? fail(e) : ok())));
};

export function registerRoutes(app: Express) {
  const r = express.Router();
  r.use(express.json({ limit: "200kb" }));
  r.use((req, res, next) => void attachActor(req, res, next).catch(next));

  // ---------------------------------------------------------------- open to everyone
  r.get("/status", on(async () => {
    const health = await geo.health();
    return { geo: !!health, engine: health?.engine ?? null, speechOut: !!health?.speech_out, speechIn: !!health?.speech_in, telegram: telegramName, sms: smsReady(), ai: aiReady() };
  }));
  r.get("/public/listings", on(async () => ({ listings: await publicListings(), prices: await priceBoard() })));
  r.get("/public/listings/:id", on(async (req) => {
    const [l] = await publicListings(idOf(req));
    if (!l) throw notFound("Lot");
    return l;
  }));
  r.post("/public/listings/:id/offers", limit(20, 3600_000), on(async (req) => {
    const input = z.object({
      buyerName: str(120), buyerEmail: z.string().trim().email("Enter a valid email address.").max(200), company: str(160), country: str(80),
      operatorSize: z.enum(["micro", "small", "medium", "large"]), kg: z.number().positive().max(1e6), usdPerKg: z.number().positive().max(1000), message: opt(2000),
    }).parse(req.body);
    return { token: (await makeOffer(idOf(req), input)).token };
  }));
  r.get("/public/offers/:token", on(async (req) => {
    const { offer, listing, view } = await offerByToken(req.params.token);
    return { offer, listing, lot: view };
  }));
  r.get("/public/offers/:token/pack", on(async (req, res) => {
    const { offer, lot } = await offerByToken(req.params.token);
    if (offer.status !== "accepted") throw new AppError("The evidence pack opens when the station accepts your offer.", 403, "not_accepted");
    await sendPack(res, lot);
  }));
  r.get("/public/receipts/:token", on((req) => receipt(req.params.token)));
  r.get("/public/receipts/:token/qr", on(async (req, res) => {
    await receipt(req.params.token);
    sendFile(res, await QRCode.toBuffer(`${config.publicUrl}/r/${req.params.token}`, { width: 360, margin: 1 }), "image/png", "qr.png");
  }));

  // ---------------------------------------------------------------- accounts
  const guard = limit(30, 15 * 60_000);
  r.post("/auth/signup", guard, on(async (req, res) => {
    const input = z.object({ station: str(120), cooperative: opt(), region: opt(80), woreda: opt(80), name: str(120), lang, ...credentials }).parse(req.body);
    startSession(res, (await createStation(input)).user);
  }));
  r.post("/auth/login", guard, on(async (req, res) => {
    const input = z.object({ username: z.string().trim().toLowerCase().max(40), password: z.string().max(200) }).parse(req.body);
    const [u] = await db.select().from(users).where(and(eq(users.username, input.username), eq(users.active, true)));
    if (!u?.passwordHash || !(await checkPassword(input.password, u.passwordHash))) throw new AppError("The username or password is wrong.", 401, "bad_login");
    startSession(res, u);
  }));
  r.post("/auth/join", guard, on(async (req, res) => {
    const input = z.object({ code: str(20).transform((s) => s.toUpperCase()), ...credentials }).parse(req.body);
    const passwordHash = await hashPassword(input.password);
    const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.username, input.username));
    if (taken) throw new AppError("This username is taken. Choose another.", 409, "username_taken");
    const [u] = await db.update(users).set({ username: input.username, passwordHash, inviteCode: null })
      .where(and(eq(users.inviteCode, input.code), eq(users.active, true))).returning();
    if (!u) throw new AppError("This invite code doesn't work. Ask your manager for a new one.", 404, "bad_invite");
    startSession(res, u);
  }));
  r.post("/auth/logout", on(async (_req, res) => { endSession(res); }));
  r.get("/me", on(async (req) => {
    if (!req.actor) return { user: null };
    const { user, station } = req.actor;
    return { user: { id: user.id, name: user.name, role: user.role, lang: user.lang, telegram: !!user.telegramId, inviteCode: user.inviteCode }, station };
  }));

  // ---------------------------------------------------------------- station staff only
  r.use(requireUser);

  r.patch("/me", on(async (req) => { await db.update(users).set(z.object({ lang }).parse(req.body)).where(eq(users.id, me(req).user.id)); }));
  r.patch("/station", on(async (req) => {
    const a = me(req);
    requireManager(a);
    const input = z.object({
      name: str(120), cooperative: opt(), region: opt(80), woreda: opt(80), defaultLang: lang,
      season: z.string().regex(/^20\d\d\/\d\d$/, "Write the season like 2026/27.").refine((s) => (Number(s.slice(2, 4)) + 1) % 100 === Number(s.slice(5)), "Write the season like 2026/27."),
      alertPhone: z.union([z.literal("").transform(() => null), z.string().trim().regex(/^\+\d{8,15}$/, "Write the phone number with the country code, like +251911234567.")]).nullable(),
    }).partial().parse(req.body);
    await db.transaction(async (tx) => {
      await tx.update(stations).set(input).where(eq(stations.id, a.station.id));
      await record(tx, a.station.id, actorName(a), "station.updated", a.station.code, { fields: Object.keys(input), ...(input.season ? { season: input.season } : {}) });
    });
  }));
  r.post("/station/carry-forward", on(async (req) => {
    requireManager(me(req));
    return { plots: await carryForward(me(req), z.object({ from: str(7) }).parse(req.body).from) };
  }));
  r.get("/seasons", on(async (req) =>
    (await db.selectDistinct({ s: registrations.season }).from(registrations).where(eq(registrations.stationId, me(req).station.id))).map((x) => x.s).sort().reverse()));

  // farmers
  r.get("/farmers", on(async (req) => {
    const a = me(req);
    const list = await db.select().from(farmers).where(eq(farmers.stationId, a.station.id)).orderBy(farmers.code);
    const count = new Map<number, number>();
    const regs = await db.select({ f: registrations.farmerId }).from(registrations).where(stationSeason(a));
    for (const { f } of regs) count.set(f, (count.get(f) ?? 0) + 1);
    return list.map((f) => ({ id: f.id, code: f.code, name: f.name, phone: f.phone, consentAt: f.consentAt, erasedAt: f.erasedAt, plots: count.get(f.id) ?? 0 }));
  }));
  r.post("/farmers", on(async (req) => addFarmer(me(req), z.object({ code: opt(40), name: opt(120), phone: opt(30), consent: z.boolean() }).parse(req.body))));
  r.post("/farmers/consent", on(async (req) => ({ recorded: await recordConsent(me(req), z.object({ ids: z.array(z.number().int()).min(1).max(10_000) }).parse(req.body).ids) })));
  r.delete("/farmers/:id/personal-data", on(async (req) => { requireManager(me(req)); await erasePersonalData(me(req), idOf(req)); }));

  // plots
  r.get("/plots", on(async (req) => (await roster(db, stationSeason(me(req)))).map(plotView)));
  r.post("/plots/import", upload.single("file"), on(async (req) => {
    if (!req.file) throw new AppError("Choose a file first.");
    const zone = req.body.utmZone ? Number(req.body.utmZone) : undefined;
    // Multer hands over the name as Latin-1 bytes.
    const name = Buffer.from(req.file.originalname, "latin1").toString("utf8");
    return importFile(me(req), req.file.buffer, name, { utmZone: zone, consentConfirmed: req.body.consent === "true" });
  }));
  r.post("/plots/map", on(async (req) => {
    const a = me(req);
    const input = z.object({
      farmerId: z.number().int(), pins: z.array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])).min(1).max(500),
      areaHa: z.number().positive().max(1000).optional(), label: opt(60),
    }).parse(req.body);
    const [f] = await db.select().from(farmers).where(and(eq(farmers.id, input.farmerId), eq(farmers.stationId, a.station.id)));
    if (!f) throw notFound("Farmer");
    return mapPlot(a, f, input.pins, { areaHa: input.areaHa, label: input.label || undefined });
  }));
  r.post("/plots/rescreen", on(async (req) => {
    const ids = z.object({ ids: z.array(z.number().int()).min(1).max(10_000) }).parse(req.body).ids;
    const rows = await db.select({ h: registrations.plotHash }).from(registrations).where(and(inArray(registrations.id, ids), eq(registrations.stationId, me(req).station.id)));
    if (rows.length) await rescreen([...new Set(rows.map((x) => x.h))]);
  }));
  r.get("/plots/:id", on(async (req) => {
    const row = await rosterRow(me(req), idOf(req));
    const history = await db.select().from(audit).where(and(eq(audit.stationId, me(req).station.id), eq(audit.subject, `plot #${row.reg.id}`))).orderBy(desc(audit.id)).limit(50);
    const files = [row.evidence?.photoId, row.evidence?.voiceId].filter((x): x is number => !!x);
    const found = files.length ? await db.select().from(media).where(inArray(media.id, files)) : [];
    return {
      ...plotView(row), details: row.plot.details,
      evidence: row.evidence && { ...row.evidence, photo: found.find((m) => m.id === row.evidence!.photoId)?.meta ?? null, mine: row.evidence.submittedBy === me(req).user.id },
      history: history.map((h) => ({ at: h.at, actor: h.actor, action: h.action, data: h.data })),
    };
  }));
  r.delete("/plots/:id", on((req) => removePlot(me(req), idOf(req))));
  r.get("/plots/:id/imagery", on(async (req, res) => {
    const row = await rosterRow(me(req), idOf(req));
    if (!row.plot.imageryMediaId) throw notFound("Image");
    const m = await getMedia(row.plot.imageryMediaId);
    sendFile(res, await readMedia(m), m.mime, m.name);
  }));
  r.post("/plots/:id/evidence", upload.fields([{ name: "photo", maxCount: 1 }, { name: "voice", maxCount: 1 }]), on(async (req) => {
    const a = me(req), files = req.files as Record<string, Express.Multer.File[]>;
    const input = z.object({ statement: opt(4000), lang, answers: z.string().transform((s, c) => { try { return JSON.parse(s); } catch { c.addIssue({ code: "custom", message: "Answer all three questions." }); return z.NEVER; } }).pipe(answers) }).parse(req.body);
    await rosterRow(a, idOf(req));
    if (!files.photo) throw new AppError("Add a photo of the plot.", 400, "no_photo");
    const photo = await saveMedia(a.station.id, "photo", files.photo[0].originalname, files.photo[0].buffer);
    const voice = files.voice ? await saveMedia(a.station.id, "voice", files.voice[0].originalname, files.voice[0].buffer) : null;
    return plotView(await submitEvidence(a, idOf(req), { photo, voice, statement: input.statement, answers: input.answers as Answers, lang: input.lang }));
  }));
  r.patch("/plots/:id/statement", on(async (req) =>
    plotView(await editStatement(me(req), idOf(req), z.object({ statement: opt(4000), translation: opt(4000) }).parse(req.body)))));
  r.post("/plots/:id/review", on(async (req) => {
    const { decision, note } = z.object({ decision: z.enum(["approve", "ask_again", "quarantine"]), note: opt(1000) }).parse(req.body);
    const before = await rosterRow(me(req), idOf(req));
    const after = await reviewEvidence(me(req), idOf(req), decision, note);
    void pushDecision(before, after, note);
    return plotView(after);
  }));
  r.post("/plots/:id/quarantine", on(async (req) => {
    const { on: active, note } = z.object({ on: z.boolean(), note: opt(1000) }).parse(req.body);
    return plotView(await setQuarantine(me(req), idOf(req), active, note));
  }));
  r.post("/plots/:id/appeal", on(async (req) => plotView(await appeal(me(req), idOf(req), z.object({ note: opt(1000) }).parse(req.body).note))));

  // deliveries
  r.get("/deliveries", on(async (req) => {
    const a = me(req);
    const rows = await db.select().from(deliveries).innerJoin(farmers, eq(deliveries.farmerId, farmers.id)).leftJoin(lots, eq(deliveries.lotId, lots.id))
      .where(and(eq(deliveries.stationId, a.station.id), eq(deliveries.season, a.station.season))).orderBy(desc(deliveries.id)).limit(1000);
    return Promise.all(rows.map(async (x) => ({
      ...x.deliveries, farmer: { code: x.farmers.code, name: x.farmers.name }, lot: x.lots && { id: x.lots.id, code: x.lots.code, status: x.lots.status },
      now: x.deliveries.lane === "HOLD" ? await holdOutcome(db, a, x.deliveries) : null,
    })));
  }));
  r.post("/deliveries", on(async (req) => recordDelivery(me(req), z.object({ farmerId: z.number().int(), kg: z.number(), registrationIds: z.array(z.number().int()).max(100).optional() }).parse(req.body))));
  r.post("/deliveries/:id/move", on(async (req) => moveDelivery(me(req), idOf(req), z.object({ to: z.enum(["A", "B"]) }).parse(req.body).to)));

  // lots
  r.get("/lots", on(async (req) => {
    const a = me(req);
    const rows = await db.select().from(lots).leftJoin(listings, eq(listings.lotId, lots.id)).where(and(eq(lots.stationId, a.station.id), eq(lots.season, a.station.season))).orderBy(desc(lots.id));
    return Promise.all(rows.map(async ({ lots: l, listings: li }) => {
      const c = await lotContents(db, l);
      return { ...l, kg: c.kg, deliveries: c.items.length, plots: c.rows.length, check: l.status === "open" ? await sealCheck(db, a, l) : null, listing: li };
    }));
  }));
  r.post("/lots/:id/seal", on(async (req) => {
    const lot = await sealLot(me(req), idOf(req));
    return lot.lane === "A" ? buildPack(lot.id) : lot;
  }));
  r.post("/lots/:id/pack", on(async (req) => {
    const lot = await getLot(me(req), idOf(req));
    if (lot.status !== "sealed" || lot.lane !== "A") throw new AppError("Seal the lot first.", 409, "not_sealed");
    return buildPack(lot.id);
  }));
  r.get("/lots/:id/pack", on(async (req, res) => sendPack(res, await getLot(me(req), idOf(req)))));
  r.post("/lots/:id/downgrade", on(async (req) => downgradeLot(me(req), idOf(req), z.object({ note: z.string().trim().min(10, "Write a short reason.").max(1000) }).parse(req.body).note)));
  r.put("/lots/:id/listing", on(async (req) => listLot(me(req), idOf(req), z.object({
    process: z.enum(["washed", "natural", "honey"]), greenKg: z.number().positive().max(1e6), askUsdPerKg: z.number().positive().max(1000), notes: opt(1000),
  }).parse(req.body))));
  r.delete("/lots/:id/listing", on(async (req) => withdrawListing(me(req), idOf(req))));
  r.get("/offers", on((req) => stationOffers(me(req))));
  r.post("/offers/:id/respond", on(async (req) => {
    const { accept, reply } = z.object({ accept: z.boolean(), reply: opt(1000) }).parse(req.body);
    await respondToOffer(me(req), idOf(req), accept, reply);
  }));

  // files
  r.get("/documents", on((req) => db.select({ id: media.id, name: media.name, category: media.category, size: media.size, createdAt: media.createdAt, sha256: media.sha256 }).from(media)
    .where(and(eq(media.stationId, me(req).station.id), eq(media.kind, "document"), isNull(media.deletedAt))).orderBy(desc(media.id))));
  r.post("/documents", upload.single("file"), on(async (req) => {
    const a = me(req);
    requireManager(a);
    if (!req.file) throw new AppError("Choose a file first.");
    const category = z.enum(DOCUMENT_CATEGORIES).parse(req.body.category);
    const m = await saveMedia(a.station.id, "document", Buffer.from(req.file.originalname, "latin1").toString("utf8"), req.file.buffer, { category });
    await db.transaction((tx) => record(tx, a.station.id, actorName(a), "document.added", `file #${m.id}`, { category, sha256: m.sha256 }));
  }));
  r.delete("/documents/:id", on(async (req) => {
    const a = me(req);
    requireManager(a);
    // The bytes stay on disk: a sealed lot may already rely on this document for its five years.
    const done = await db.update(media).set({ deletedAt: new Date() }).where(and(eq(media.id, idOf(req)), eq(media.stationId, a.station.id), eq(media.kind, "document"), isNull(media.deletedAt))).returning();
    if (!done.length) throw notFound("Document");
    await db.transaction((tx) => record(tx, a.station.id, actorName(a), "document.removed", `file #${done[0].id}`, { sha256: done[0].sha256 }));
  }));
  r.get("/media/:id", on(async (req, res) => {
    const m = await getMedia(idOf(req));
    if (m.stationId !== me(req).station.id) throw notFound("File");
    const light = req.query.light === "1" && !!m.lightFile;
    sendFile(res, await readMedia(m, light), light ? "image/jpeg" : m.mime, m.name);
  }));

  // team, log, messages
  r.get("/team", on(async (req) => (await db.select().from(users).where(eq(users.stationId, me(req).station.id)).orderBy(users.id)).map((u) => ({
    id: u.id, name: u.name, role: u.role, lang: u.lang, active: u.active, telegram: !!u.telegramId, web: !!u.username, inviteCode: me(req).user.role === "manager" ? u.inviteCode : null,
  }))));
  r.post("/team", on(async (req) => ({ inviteCode: (await invite(me(req), z.object({ name: str(120), role: z.enum(["manager", "clerk"]), lang }).parse(req.body))).inviteCode })));
  // A code is used once. A new one lets a person join on the web as well as Telegram, or set a new password.
  r.post("/team/:id/code", on(async (req) => {
    const a = me(req);
    if (idOf(req) !== a.user.id) requireManager(a);
    return db.transaction(async (tx) => {
      const inviteCode = newInvite();
      const done = await tx.update(users).set({ inviteCode }).where(and(eq(users.id, idOf(req)), eq(users.stationId, a.station.id), eq(users.active, true))).returning();
      if (!done.length) throw notFound("Person");
      await record(tx, a.station.id, actorName(a), "team.code_issued", `user #${done[0].id}`);
      return { inviteCode };
    });
  }));
  r.post("/team/:id/deactivate", on(async (req) => {
    const a = me(req);
    requireManager(a);
    if (idOf(req) === a.user.id) throw new AppError("You can't remove yourself.");
    await db.transaction(async (tx) => {
      const done = await tx.update(users).set({ active: false, telegramId: null, inviteCode: null }).where(and(eq(users.id, idOf(req)), eq(users.stationId, a.station.id))).returning();
      if (!done.length) throw notFound("Person");
      await record(tx, a.station.id, actorName(a), "team.removed", `user #${done[0].id}`);
    });
  }));
  r.get("/audit", on(async (req) => ({
    chain: await verifyChain(me(req).station.id),
    entries: await db.select().from(audit).where(eq(audit.stationId, me(req).station.id)).orderBy(desc(audit.id)).limit(200),
  })));
  r.get("/notifications", on((req) => db.select().from(notifications).where(eq(notifications.stationId, me(req).station.id)).orderBy(desc(notifications.id)).limit(50)));
  r.get("/summary", on(async (req) => {
    const a = me(req);
    const [e] = await db.select({ n: sql<number>`count(*)::int` }).from(evidence).innerJoin(registrations, eq(evidence.registrationId, registrations.id)).where(and(stationSeason(a), eq(evidence.status, "submitted")));
    const [p] = await db.select({ n: sql<number>`count(*)::int` }).from(registrations).innerJoin(plots, eq(registrations.plotHash, plots.hash)).where(and(stationSeason(a), inArray(plots.status, ["pending", "running"])));
    return { toReview: e.n, checking: p.n };
  }));

  // The same conversation clerks have on Telegram, inside the console.
  r.post("/chat", upload.single("file"), on(async (req) => {
    const b = z.object({ text: z.string().max(4000).optional(), data: z.string().max(64).optional(), lon: z.coerce.number().optional(), lat: z.coerce.number().optional(), kind: z.enum(["photo", "voice", "file"]).optional() }).parse(req.body);
    const input: Incoming = { text: b.text, data: b.data };
    if (b.lon != null && b.lat != null) input.location = [b.lon, b.lat];
    if (req.file && b.kind) input[b.kind] = { name: Buffer.from(req.file.originalname, "latin1").toString("utf8"), data: req.file.buffer };
    const out = await handle(`web:${me(req).user.id}`, me(req), input);
    return out.map((m) => ({
      text: m.text, buttons: m.buttons, askLocation: m.askLocation,
      image: m.image && `data:${m.image[0] === 0xff ? "image/jpeg" : "image/png"};base64,${m.image.toString("base64")}`,
      audio: m.audio && `data:audio/ogg;base64,${m.audio.toString("base64")}`,
    }));
  }));

  r.use((_req, _res, next) => next(notFound("Page")));
  app.use("/api", r);
  app.use("/api", (err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    if (err instanceof AppError) return res.status(err.status).json({ message: err.message, code: err.code, details: err.details });
    if (err instanceof ZodError) {
      const i = err.issues[0];
      return res.status(400).json({ message: /^(Invalid|Too|Expected)/.test(i.message) ? `Check “${i.path.join(".") || "the form"}”.` : i.message, code: "invalid" });
    }
    if (err instanceof multer.MulterError) return res.status(413).json({ message: err.code === "LIMIT_FILE_SIZE" ? "The file is over 20 MB." : "That upload isn't valid.", code: "upload" });
    const status = (err as { status?: number })?.status;
    if (status && status >= 400 && status < 500) return res.status(status).json({ message: "That request isn't valid.", code: "invalid" });
    console.error("[api]", err);
    res.status(500).json({ message: "Something went wrong. Nothing was saved.", code: "internal" });
  });
}
