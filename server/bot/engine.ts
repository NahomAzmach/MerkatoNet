import { and, eq } from "drizzle-orm";
import QRCode from "qrcode";
import { LANE_OF, type Answers, type Lang, type Lane, type YesNo } from "@shared/domain";
import { errorText, issueText, say, sayReason, type MessageKey } from "@shared/messages";
import { chats, deliveries, media, users, farmers as farmersTable } from "@shared/schema";
import { config } from "../config";
import { db } from "../db";
import { record } from "../core/audit";
import { loadActor, type Actor } from "../core/auth";
import { AppError } from "../core/errors";
import { appeal, reviewEvidence, submitEvidence } from "../core/evidence";
import { readMedia, saveMedia, sniff } from "../core/files";
import { geo } from "../core/geo";
import { holdOutcome, moveDelivery, recordDelivery } from "../core/ledger";
import { addFarmer, farmerRegistrations, findFarmer, importFile, mapImage, mapPlot, roster, rosterRow, stationSeason, type RosterRow } from "../core/roster";

export interface Upload { name: string; data: Buffer }
export interface Incoming { text?: string; data?: string; location?: [number, number]; file?: Upload; photo?: Upload; voice?: Upload }
export interface Button { label: string; data: string }
export interface Outgoing { text: string; buttons?: Button[][]; image?: Buffer; audio?: Buffer; askLocation?: boolean }

interface State {
  step?: string;
  farmerId?: number; code?: string; label?: string; kg?: number; regIds?: number[]; next?: "deliver" | "map";
  pins?: [number, number][]; areaHa?: number;
  fileId?: string; fileName?: string; consent?: boolean;
  regId?: number; photoId?: number; voiceId?: number; statement?: string; answers?: Partial<Answers>;
  decision?: "approve" | "ask_again" | "quarantine";
}

/** Uploaded lists wait here only while the clerk answers a question about them. */
const waitingFiles = new Map<string, Upload>();

class Talk {
  out: Outgoing[] = [];
  constructor(readonly chatId: string, public actor: Actor | null, public lang: Lang, public state: State) {}
  t = (k: MessageKey, v?: Record<string, string | number>) => say(this.lang, k, v);
  send(text: string, buttons?: Button[][], extra: Partial<Outgoing> = {}) { this.out.push({ text, buttons, ...extra }); }
  b = (k: MessageKey, data: string, v?: Record<string, string | number>): Button => ({ label: this.t(k, v), data });
  cancel = () => [this.b("btn_cancel", "menu")];
  menu(intro: MessageKey = "menu") {
    this.state = {};
    this.send(this.t(intro), [
      [this.b("btn_deliver", "deliver")],
      [this.b("btn_map", "map"), this.b("btn_upload", "upload")],
      [this.b("btn_evidence", "evidence"), this.b("btn_hold", "hold")],
      [this.b("btn_status", "status"), this.b("btn_lang", "lang")],
      ...(this.actor?.user.role === "manager" ? [[this.b("btn_review", "review")]] : []),
    ]);
  }
  /** Spoken as well as written: many scouts would rather listen. */
  async speak(key: MessageKey, vars?: Record<string, string | number>): Promise<Buffer | undefined> {
    try { return await geo.speak(key, this.t(key, vars).replace(/[📎→“”]/gu, " "), this.lang); } catch { return undefined; }
  }
}

const queues = new Map<string, Promise<unknown>>();
/** Messages in one chat are handled strictly one after another, so a double tap can't save twice. */
export function handle(chatId: string, actor: Actor | null, input: Incoming): Promise<Outgoing[]> {
  const run = (queues.get(chatId) ?? Promise.resolve()).then(() => process(chatId, actor, input));
  const settled = run.catch(() => {}).finally(() => { if (queues.get(chatId) === settled) queues.delete(chatId); });
  queues.set(chatId, settled);
  return run;
}

async function process(chatId: string, actor: Actor | null, input: Incoming): Promise<Outgoing[]> {
  const [saved] = await db.select().from(chats).where(eq(chats.id, chatId));
  const talk = new Talk(chatId, actor, saved?.lang ?? actor?.user.lang ?? "en", (saved?.state as State) ?? {});
  try {
    await route(talk, input);
  } catch (e) {
    if (e instanceof AppError) talk.send(errorText(talk.lang, e.code, e.message), [[talk.b("btn_menu", "menu")]]);
    else {
      console.error("[bot]", e);
      talk.send(talk.t("error"), [[talk.b("btn_menu", "menu")]]);
    }
  }
  const row = { userId: talk.actor?.user.id ?? null, lang: talk.lang, state: talk.state as Record<string, unknown>, updatedAt: new Date() };
  await db.insert(chats).values({ id: chatId, ...row }).onConflictDoUpdate({ target: chats.id, set: row });
  return talk.out;
}

const LANGS: Button[][] = [[{ label: "Afaan Oromoo", data: "lang:om" }], [{ label: "አማርኛ", data: "lang:am" }], [{ label: "English", data: "lang:en" }]];

async function route(k: Talk, input: Incoming): Promise<void> {
  const text = input.text?.trim();
  const command = input.data ?? (text?.startsWith("/") ? text.slice(1).split("@")[0] : undefined);
  if (!k.actor) return joinStation(k, text, input.data);

  // A picture or recording sent "as a file" arrives as a document. Look at what it is, not how it came.
  if (input.file) {
    const kind = sniff(input.file.data)?.mime.split("/")[0];
    if (kind === "image") input = { ...input, photo: input.file, file: undefined };
    else if (kind === "audio") input = { ...input, voice: input.file, file: undefined };
  }
  if (command) return onCommand(k, command);
  if (input.file) return onFile(k, input.file);

  const s = k.state;
  switch (s.step) {
    case "farmer": return text ? onFarmerCode(k, text) : askFarmer(k, s.next!);
    case "name": return text ? createFarmer(k, text) : k.send(k.t("ask_name"), [[k.b("btn_skip", "noname")]]);
    case "kg": return onKg(k, text);
    case "pin": return input.location ? onPin(k, input.location) : askPin(k);
    case "area": return onArea(k, text);
    case "corners": return input.location ? onCorner(k, input.location) : k.send(k.t("need_boundary"), [k.cancel()], { askLocation: true });
    case "photo": return input.photo ? onPhoto(k, input.photo) : askPhoto(k);
    case "voice": return input.voice || text ? onStatement(k, input.voice, text) : k.send(k.t("voice_or_text"), [k.cancel()]);
    case "note": return text ? onReviewNote(k, text) : k.send(k.t("review_note"), [k.cancel()]);
  }
  // Fast entry for a busy queue: "F-0012 120".
  const quick = text?.match(/^(\S+)\s+(\d+(?:[.,]\d+)?)\s*(?:kg|ኪ\.?ግ\.?)?$/i);
  if (quick) {
    const f = await findFarmer(k.actor, quick[1]);
    if (f) { k.state = { step: "kg", next: "deliver", farmerId: f.id, code: f.code }; return onKg(k, quick[2]); }
  }
  k.menu(text || input.photo || input.voice || input.location ? "not_understood" : "menu");
}

async function joinStation(k: Talk, text?: string, data?: string): Promise<void> {
  if (data?.startsWith("lang:")) {
    k.lang = data.slice(5) as Lang;
    k.state = { step: "invite" };
    return k.send(k.t("invite_needed"));
  }
  const code = text?.replace(/^\/start(@\S+)?/, "").trim().toUpperCase();
  if (!code) {
    k.send(`${k.t("welcome")}`);
    return k.send(k.t("pick_lang"), LANGS);
  }
  if (!k.chatId.startsWith("tg:")) return k.send(k.t("invite_bad"));
  const [found] = await db.select().from(users).where(and(eq(users.inviteCode, code), eq(users.active, true)));
  if (!found) return k.send(k.t("invite_bad"));
  const telegramId = k.chatId.slice(3);
  await db.transaction(async (tx) => {
    // One phone, one person: re-linking moves the phone instead of failing on the unique key.
    await tx.update(users).set({ telegramId: null }).where(eq(users.telegramId, telegramId));
    await tx.update(users).set({ telegramId, inviteCode: null }).where(eq(users.id, found.id));
    await record(tx, found.stationId, `${found.name} (${found.role} #${found.id})`, "team.telegram_linked", `user #${found.id}`);
  });
  k.actor = await loadActor(found.id);
  if (k.state.step !== "invite") k.lang = found.lang;
  k.send(k.t("linked", { station: k.actor!.station.name }));
  k.menu();
}

async function onCommand(k: Talk, command: string): Promise<void> {
  const [name, arg, arg2] = command.split(/[:\s]/);
  const a = k.actor!;
  switch (name) {
    case "start": case "menu": case "cancel": return k.menu();
    case "language": k.state = {}; return k.send(k.t("pick_lang"), LANGS);
    case "lang":
      if (!arg) { k.state = {}; return k.send(k.t("pick_lang"), LANGS); }
      if (["en", "am", "om"].includes(arg)) k.lang = arg as Lang;
      return k.menu();
    case "deliver": return askFarmer(k, "deliver");
    case "map": return askFarmer(k, "map");
    case "upload": k.state = { step: "file" }; return k.send(k.t("ask_file"), [k.cancel()]);
    case "newfarmer": k.state = { step: "consent", next: k.state.next ?? "deliver" }; return k.send(k.t("ask_consent"), [[k.b("btn_yes", "consent:yes"), k.b("btn_no", "consent:no")]], { audio: await k.speak("ask_consent") });
    case "consent":
      if (k.state.step !== "consent") return k.menu();
      if (arg !== "yes") { k.send(k.t("consent_no")); return k.menu(); }
      k.state.step = "name";
      return k.send(k.t("ask_name"), [[k.b("btn_skip", "noname")]]);
    case "noname": return k.state.step === "name" ? createFarmer(k) : k.menu();
    case "farmer": return onFarmerCode(k, arg);
    case "plot": {
      if (k.state.step !== "which") return k.menu();
      return confirmDelivery(k, arg === "all" ? undefined : [Number(arg)]);
    }
    case "save": return saveDelivery(k);
    case "done": return finishBoundary(k);
    case "listconsent":
      if (k.state.step !== "listconsent") return k.menu();
      k.state.consent = arg === "yes";
      return runImport(k);
    case "zone": return k.state.step === "zone" ? runImport(k, Number(arg)) : k.menu();
    case "evidence": return listEvidence(k);
    case "ev": {
      const row = await rosterRow(a, Number(arg));
      k.state = { step: "photo", regId: row.reg.id, code: row.reg.label };
      return askPhoto(k);
    }
    case "fix": {
      const row = await rosterRow(a, Number(arg));
      k.state = { step: "pin", next: "map", farmerId: row.farmer.id, code: row.farmer.code, label: row.reg.label };
      return askPin(k);
    }
    case "q": return onAnswer(k, arg, arg2 as YesNo);
    case "hold": return listHolds(k);
    case "move": {
      const r = await moveDelivery(a, Number(arg), arg2 === "A" ? "A" : "B");
      k.send(k.t("moved", { id: r.delivery.id, lot: r.lot!.code }));
      return listHolds(k);
    }
    case "status": return showStatus(k);
    case "appeal": {
      const row = await appeal(a, Number(arg), "");
      return k.send(k.t("appeal_done", { label: row.reg.label }), [[k.b("btn_evidence", `ev:${row.reg.id}`)], [k.b("btn_menu", "menu")]]);
    }
    case "review": return nextReview(k);
    case "decide": {
      const row = await rosterRow(a, Number(arg2));
      k.state = { step: "note", decision: arg as State["decision"], regId: row.reg.id, code: row.reg.label };
      return k.send(k.t("review_note"), [k.cancel()]);
    }
    default: return k.menu("not_understood");
  }
}

// ---------------------------------------------------------------- deliveries

async function askFarmer(k: Talk, next: "deliver" | "map") {
  k.state = { step: "farmer", next };
  k.send(k.t("ask_farmer"), [[k.b("btn_new_farmer", "newfarmer")], k.cancel()]);
}

async function onFarmerCode(k: Talk, code: string) {
  const next = k.state.next ?? "deliver";
  const asNumber = /^\d{1,4}$/.test(code.trim()) ? `F-${code.trim().padStart(4, "0")}` : code;
  const f = (await findFarmer(k.actor!, code)) ?? (await findFarmer(k.actor!, asNumber));
  if (!f) {
    k.state = { step: "farmer", next };
    return k.send(k.t("farmer_unknown", { code }), [[k.b("btn_new_farmer", "newfarmer")], k.cancel()]);
  }
  await withFarmer(k, f.id, f.code, next);
}

async function createFarmer(k: Talk, name?: string) {
  const next = k.state.next ?? "deliver";
  const f = await addFarmer(k.actor!, { name, consent: true });
  k.send(k.t("farmer_added", { code: f.code }));
  await withFarmer(k, f.id, f.code, next);
}

async function withFarmer(k: Talk, farmerId: number, code: string, next: "deliver" | "map") {
  k.state = { step: next === "deliver" ? "kg" : "pin", next, farmerId, code };
  return next === "deliver" ? k.send(k.t("ask_kg", { code }), [k.cancel()]) : askPin(k);
}

const number = (t?: string) => {
  const m = t?.replace(",", ".").match(/^\s*(\d+(?:\.\d+)?)\s*(?:kg|ha|ኪ\.?ግ\.?)?\s*$/i);
  return m ? Number(m[1]) : NaN;
};

async function onKg(k: Talk, text?: string) {
  const kg = number(text);
  if (!(kg > 0 && kg <= 20_000)) return k.send(k.t("bad_kg"), [k.cancel()]);
  k.state.kg = kg;
  const rows = await farmerRegistrations(db, k.actor!, k.state.farmerId!);
  if (rows.length < 2) return confirmDelivery(k);
  k.state.step = "which";
  k.send(k.t("ask_which"), [...rows.slice(0, 20).map((r) => [{ label: r.reg.label, data: `plot:${r.reg.id}` }]), [k.b("btn_all_plots", "plot:all")], k.cancel()]);
}

async function confirmDelivery(k: Talk, regIds?: number[]) {
  const rows = (await farmerRegistrations(db, k.actor!, k.state.farmerId!)).filter((r) => !regIds || regIds.includes(r.reg.id));
  k.state = { ...k.state, step: "confirm", regIds };
  k.send(k.t("confirm_delivery", { code: k.state.code!, kg: k.state.kg!, plots: rows.map((r) => r.reg.label).slice(0, 6).join(", ") || k.t("no_plots") }),
    [[k.b("btn_save", "save"), k.b("btn_cancel", "menu")]]);
}

async function saveDelivery(k: Talk) {
  const s = k.state;
  if (s.step !== "confirm") return k.menu();
  const { delivery: d, lot, farmer } = await recordDelivery(k.actor!, { farmerId: s.farmerId!, kg: s.kg!, registrationIds: s.regIds });
  const url = `${config.publicUrl}/r/${d.token}`;
  const lines = [
    k.t(`result_${d.lane}`, { kg: d.kg, code: farmer.code, lot: lot?.code ?? "", id: d.id }),
    k.t("why", { reason: d.reasons.map((r) => sayReason(k.lang, r)).join("; ") }),
    ...d.warnings.map((w) => k.t(`warn_${w}` as MessageKey)),
    k.t("slip", { url }),
  ];
  const fix: Button[] = [];
  if (d.reasons.includes("unmapped")) fix.push(k.b("btn_map", "map"));
  if (d.reasons.includes("needs_evidence")) fix.push(k.b("btn_evidence", "evidence"));
  const flagged = d.lane === "B" ? (await farmerRegistrations(db, k.actor!, farmer.id)).find((r) => d.registrationIds.includes(r.reg.id) && LANE_OF[r.state] === "B") : undefined;
  if (flagged) fix.push(k.b("btn_appeal", `appeal:${flagged.reg.id}`));
  k.state = {};
  k.send(lines.join("\n\n"), [...(fix.length ? [fix] : []), [k.b("btn_deliver", "deliver"), k.b("btn_menu", "menu")]],
    { image: await QRCode.toBuffer(url, { width: 360, margin: 2 }) });
}

async function listHolds(k: Talk) {
  const a = k.actor!;
  k.state = {};
  const held = await db.select().from(deliveries).innerJoin(farmersTable, eq(deliveries.farmerId, farmersTable.id))
    .where(and(eq(deliveries.stationId, a.station.id), eq(deliveries.season, a.station.season), eq(deliveries.lane, "HOLD"))).orderBy(deliveries.id).limit(12);
  if (!held.length) return k.send(k.t("hold_none"), [[k.b("btn_menu", "menu")]]);
  const lines: string[] = [], buttons: Button[][] = [];
  for (const { deliveries: d, farmers: f } of held) {
    const now = await holdOutcome(db, a, d);
    lines.push(k.t("hold_line", { id: d.id, code: f.code, kg: d.kg, why: now.reasons.map((r) => sayReason(k.lang, r)).join("; ") }));
    if (now.lane === "A") buttons.push([k.b("btn_to_a", `move:${d.id}:A`, { id: d.id })]);
    else buttons.push([k.b("btn_to_b", `move:${d.id}:B`, { id: d.id })]);
  }
  k.send([...lines, "", k.t("hold_help")].join("\n"), [...buttons, [k.b("btn_menu", "menu")]]);
}

// ---------------------------------------------------------------- mapping

const askPin = (k: Talk) => k.send(k.t("ask_pin", { code: k.state.code! }), [k.cancel()], { askLocation: true });

function onPin(k: Talk, p: [number, number]) {
  k.state = { ...k.state, step: "area", pins: [p] };
  k.send(k.t("ask_area"), [k.cancel()]);
}

async function onArea(k: Talk, text?: string) {
  const ha = number(text);
  if (!(ha > 0 && ha < 1000)) return k.send(k.t("bad_area"), [k.cancel()]);
  if (ha > 4) {
    k.state = { ...k.state, step: "corners", areaHa: ha, pins: [] };
    return k.send(k.t("need_boundary"), [k.cancel()], { askLocation: true, audio: await k.speak("need_boundary") });
  }
  k.state.areaHa = ha;
  await savePlot(k);
}

function onCorner(k: Talk, p: [number, number]) {
  const pins = [...(k.state.pins ?? []), p];
  k.state.pins = pins;
  k.send(k.t("corner_added", { n: pins.length }), [...(pins.length >= 3 ? [[k.b("btn_done", "done")]] : []), k.cancel()], { askLocation: true });
}

async function finishBoundary(k: Talk) {
  if (k.state.step !== "corners" || (k.state.pins?.length ?? 0) < 3) return k.menu();
  await savePlot(k);
}

async function savePlot(k: Talk) {
  const farmer = (await findFarmer(k.actor!, k.state.code!))!;
  const r = await mapPlot(k.actor!, farmer, k.state.pins!, { areaHa: k.state.areaHa, label: k.state.label });
  const row = await rosterRow(k.actor!, r.registrationIds[0]);
  k.state = {};
  k.send(k.t("plot_saved", { label: row.reg.label }), [[k.b("btn_deliver", "deliver"), k.b("btn_menu", "menu")]]);
}

// ---------------------------------------------------------------- plot lists

function onFile(k: Talk, file: Upload) {
  for (const old of waitingFiles.keys()) if (old === k.chatId || waitingFiles.size > 50) waitingFiles.delete(old);
  waitingFiles.set(k.chatId, file);
  k.state = { step: "listconsent" };
  k.send(k.t("ask_import_consent"), [[k.b("btn_yes", "listconsent:yes"), k.b("btn_no", "listconsent:no")]]);
}

async function runImport(k: Talk, utmZone?: number) {
  const file = waitingFiles.get(k.chatId);
  if (!file) { k.state = { step: "file" }; return k.send(k.t("ask_file"), [k.cancel()]); }
  try {
    const r = await importFile(k.actor!, file.data, file.name, { utmZone, consentConfirmed: k.state.consent });
    waitingFiles.delete(k.chatId);
    k.state = {};
    const fixed = Object.values(r.fixes).reduce((s, n) => s + n, 0);
    k.send([
      k.t("import_done", { n: r.added + r.updated, fixed, rejected: r.rejected.length }),
      ...r.rejected.slice(0, 8).map((x) => k.t("rejected_row", { ref: x.label ?? x.ref, why: x.issues.map(issueText).join(", ") })),
    ].join("\n"), [[k.b("btn_status", "status"), k.b("btn_menu", "menu")]]);
  } catch (e) {
    if (e instanceof AppError && e.code === "utm_zone_required") {
      k.state.step = "zone";
      return k.send(k.t("ask_zone"), [[36, 37, 38].map((z) => ({ label: String(z), data: `zone:${z}` })), k.cancel()]);
    }
    throw e;
  }
}

async function showStatus(k: Talk) {
  const a = k.actor!;
  k.state = {};
  const rows = await roster(db, stationSeason(a));
  if (!rows.length) return k.send(k.t("status_empty"), [[k.b("btn_upload", "upload"), k.b("btn_map", "map")]]);
  const n = (l: Lane) => rows.filter((r) => LANE_OF[r.state] === l).length;
  // The picture is drawn with a Latin font, so its labels stay in English letters.
  const image = await mapImage(a, `${a.station.code}  ${a.station.season}`, { A: "Lot A", HOLD: "Hold", B: "Lot B" }).catch(() => null);
  k.send(k.t("status_line", { station: a.station.name, season: a.station.season, a: n("A"), hold: n("HOLD"), b: n("B") }),
    [[k.b("btn_evidence", "evidence"), k.b("btn_menu", "menu")]], image ? { image } : {});
}

// ---------------------------------------------------------------- shade-coffee evidence

async function listEvidence(k: Talk) {
  k.state = {};
  const rows = await roster(db, stationSeason(k.actor!));
  const need = rows.filter((r) => r.state === "needs_evidence" || (r.state === "under_appeal" && r.evidence?.status !== "submitted")).slice(0, 20);
  const unplaced = rows.filter((r) => r.state === "fix_geometry").slice(0, 10);
  const out = rows.filter((r) => r.state === "flagged" || r.state === "quarantined").slice(0, 10);
  if (need.length) k.send(k.t("evidence_pick"), [...need.map((r) => [{ label: r.reg.label, data: `ev:${r.reg.id}` }]), [k.b("btn_menu", "menu")]]);
  if (unplaced.length) k.send(k.t("fix_pick"), unplaced.map((r) => [{ label: r.reg.label, data: `fix:${r.reg.id}` }]));
  if (out.length) k.send(k.t("appeal_pick"), out.map((r) => [{ label: `${r.reg.label}: ${k.t("btn_appeal")}`, data: `appeal:${r.reg.id}` }]));
  if (!need.length && !out.length && !unplaced.length) k.send(k.t("evidence_none"), [[k.b("btn_menu", "menu")]]);
}

const askPhoto = async (k: Talk) => k.send(k.t("ask_photo", { label: k.state.code! }), [k.cancel()], { audio: await k.speak("ask_photo", { label: "" }) });

async function onPhoto(k: Talk, photo: Upload) {
  const m = await saveMedia(k.actor!.station.id, "photo", photo.name, photo.data);
  k.state = { ...k.state, step: "voice", photoId: m.id };
  const note = m.meta?.lat == null ? `${k.t("photo_no_place")}\n\n` : "";
  k.send(note + k.t("ask_voice"), [k.cancel()], { audio: await k.speak("ask_voice") });
}

async function onStatement(k: Talk, voice?: Upload, text?: string) {
  const m = voice ? await saveMedia(k.actor!.station.id, "voice", voice.name, voice.data) : null;
  k.state = { ...k.state, step: "q1", voiceId: m?.id, statement: voice ? undefined : text, answers: {} };
  ask(k, "q_before");
}

const QUESTIONS = [
  { step: "q1", key: "q_before", field: "coffeeBefore2021" }, { step: "q2", key: "q_cut", field: "treesCut" }, { step: "q3", key: "q_right", field: "landRight" },
] as const;

const ask = (k: Talk, key: (typeof QUESTIONS)[number]["key"]) => {
  const step = QUESTIONS.find((q) => q.key === key)!.step;
  k.send(k.t(key), [[k.b("btn_yes", `q:${step}:yes`), k.b("btn_no", `q:${step}:no`), k.b("btn_unsure", `q:${step}:unsure`)]]);
};

async function onAnswer(k: Talk, step: string, value: YesNo) {
  const i = QUESTIONS.findIndex((q) => q.step === step);
  // An old button pressed twice must not answer the next question.
  if (i < 0 || k.state.step !== step || !["yes", "no", "unsure"].includes(value)) return;
  const answers = { ...k.state.answers, [QUESTIONS[i].field]: value };
  if (QUESTIONS[i + 1]) {
    k.state = { ...k.state, step: QUESTIONS[i + 1].step, answers };
    return ask(k, QUESTIONS[i + 1].key);
  }
  const s = k.state;
  const load = async (id?: number) => (id ? (await db.select().from(media).where(eq(media.id, id)))[0] : null);
  const row = await submitEvidence(k.actor!, s.regId!, {
    photo: (await load(s.photoId))!, voice: await load(s.voiceId), statement: s.statement, answers: answers as Answers, lang: k.lang,
  });
  k.state = {};
  k.send(k.t("evidence_sent", { label: row.reg.label }), [[k.b("btn_evidence", "evidence"), k.b("btn_menu", "menu")]]);
  await pushToManagers(row);
}

// ---------------------------------------------------------------- manager review

async function nextReview(k: Talk) {
  k.state = {};
  if (k.actor!.user.role !== "manager") return k.menu();
  const row = (await roster(db, stationSeason(k.actor!))).find((r) => r.evidence?.status === "submitted");
  if (!row) return k.send(k.t("review_none"), [[k.b("btn_menu", "menu")]]);
  const e = row.evidence!, a = e.answers!;
  const yn = (v: YesNo) => k.t(`btn_${v}`);
  const load = async (id: number | null, light = false) => {
    const [m] = id ? await db.select().from(media).where(eq(media.id, id)) : [];
    return m ? readMedia(m, light) : undefined;
  };
  const sat = await load(row.plot.imageryMediaId);
  if (sat) k.send(row.reg.label, undefined, { image: sat });
  const lines = [
    k.t("review_intro", {
      label: row.reg.label, code: row.farmer.code, risk: sayReason(k.lang, row.plot.risk === "high" ? "flagged" : "needs_evidence"),
      q1: yn(a.coffeeBefore2021), q2: yn(a.treesCut), q3: yn(a.landRight),
    }),
    ...(e.statement ? [k.t("review_statement", { text: e.statement })] : []),
    ...(e.translation && e.translation !== e.statement ? [`EN: ${e.translation}`] : []),
    ...(row.plot.imagery?.canopy_signal === "possible_thinning" ? [k.t("review_thinning")] : []),
  ];
  k.send(lines.join("\n\n"), [
    [k.b("btn_approve", `decide:approve:${row.reg.id}`)], [k.b("btn_ask_again", `decide:ask_again:${row.reg.id}`)], [k.b("btn_quarantine", `decide:quarantine:${row.reg.id}`)], [k.b("btn_menu", "menu")],
  ], { image: await load(e.photoId, true), audio: await load(e.voiceId) });
}

async function onReviewNote(k: Talk, note: string) {
  const { regId, decision } = k.state;
  const before = await rosterRow(k.actor!, regId!);
  const row = await reviewEvidence(k.actor!, regId!, decision!, note);
  k.send(k.t("review_saved", { label: row.reg.label, state: sayReason(k.lang, row.state) }));
  await pushDecision(before, row, note);
  await nextReview(k);
}

// ---------------------------------------------------------------- messages we start ourselves

type Push = (telegramId: string, messages: Outgoing[]) => Promise<void>;
let push: Push | null = null;
export const setPush = (p: Push | null) => { push = p; };

async function pushTo(userId: number | null, build: (k: Talk) => void | Promise<void>) {
  const actor = userId && push ? await loadActor(userId) : null;
  if (!actor?.user.telegramId) return;
  const id = `tg:${actor.user.telegramId}`;
  const [chat] = await db.select().from(chats).where(eq(chats.id, id));
  // A fresh Talk, so a message of ours never disturbs what the clerk is in the middle of.
  const k = new Talk(id, actor, chat?.lang ?? actor.user.lang, {});
  await build(k);
  await push!(actor.user.telegramId, k.out);
}

export const pushResults = (userId: number, rows: RosterRow[]) => pushTo(userId, async (k) => {
  const n = (l: Lane) => rows.filter((r) => LANE_OF[r.state] === l).length;
  const named = rows.length <= 10 ? rows.map((r) => `• ${r.reg.label}: ${sayReason(k.lang, r.state)}`) : [];
  k.send([k.t("results", { a: n("A"), hold: n("HOLD"), b: n("B") }), ...named].join("\n"),
    [[...(n("HOLD") || n("B") ? [k.b("btn_evidence", "evidence")] : []), k.b("btn_status", "status")]]);
});

async function pushToManagers(row: RosterRow) {
  const managers = await db.select().from(users).where(and(eq(users.stationId, row.reg.stationId), eq(users.role, "manager"), eq(users.active, true)));
  for (const m of managers) if (m.id !== row.evidence?.submittedBy) {
    await pushTo(m.id, (k) => k.send(`${row.reg.label}: ${sayReason(k.lang, "evidence_submitted")}`, [[k.b("btn_review", "review")]])).catch((e) => console.error("[push]", e.message));
  }
}

export async function pushDecision(before: RosterRow, after: RosterRow, note: string) {
  const who = before.evidence?.submittedBy ?? null;
  if (!who || who === after.evidence?.reviewedBy) return;
  await pushTo(who, (k) => {
    if (after.evidence?.status === "requested") k.send(k.t("evidence_rejected", { label: after.reg.label, note }), [[k.b("btn_evidence", `ev:${after.reg.id}`)]]);
    else k.send(k.t("review_saved", { label: after.reg.label, state: sayReason(k.lang, after.state) }), [[k.b("btn_hold", "hold")]]);
  }).catch((e) => console.error("[push]", e.message));
}
