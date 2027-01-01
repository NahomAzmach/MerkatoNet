import clsx from "clsx";
import { Mic, Square } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { LANE_OF, type Answers, type Lang, type YesNo } from "@shared/domain";
import { FIXES, issueText } from "@shared/messages";
import { api, formData, useAct, useGet, useMe, type PlotDetail } from "../api";
import { clock, useRecorder } from "../device";
import { LANG_NAMES, useT } from "../lang";
import { PlotMap } from "../map";
import { Button, day, Dialog, Field, LANE_BG, LANE_TEXT, LANE_WASH, LaneMark, Load, num, time, useFail, useToast } from "../ui";
import { MapDialog } from "./Plots";
import { strings } from "./words";

const QUESTIONS = [["coffeeBefore2021", "q_before"], ["treesCut", "q_cut"], ["landRight", "q_right"]] as const;

export function PlotPage({ id }: { id: number }) {
  const q = useGet<PlotDetail>(`/plots/${id}`, { every: 6000 });
  return <Load q={q}>{(p) => <Detail p={p} />}</Load>;
}

const Card = ({ title, children }: { title: string; children: ReactNode }) => <section className="card p-5"><h2 className="mb-3 text-xl">{title}</h2>{children}</section>;

function Detail({ p }: { p: PlotDetail }) {
  const { t, reason } = useT(), me = useMe()!, fail = useFail(), toast = useToast(), [, go] = useLocation();
  const [fix, setFix] = useState(false), [ask, setAsk] = useState<"appeal" | "quarantine" | "reset" | null>(null);
  const boss = me.user!.role === "manager", lane = LANE_OF[p.state], i = p.imagery;
  const again = useAct((_: void) => api("POST", "/plots/rescreen", { ids: [p.id] }), { onError: fail });
  const remove = useAct((_: void) => api("DELETE", `/plots/${p.id}`), { onError: fail, onSuccess: () => go("/plots") });
  const submitted = p.evidence?.status === "submitted";
  const wants = p.state === "needs_evidence" || (p.state === "under_appeal" && !submitted);
  return (
    <div className="space-y-5">
      <Link href="/plots" className="link">{t("nav_plots")}</Link>
      <header className={clsx("overflow-hidden rounded-lg border border-line", LANE_WASH[lane])}>
        <div className={clsx("h-2", LANE_BG[lane])} />
        <div className="flex flex-wrap items-center gap-5 p-5"><LaneMark lane={lane} size="lg" />
          <div className="min-w-[14rem] flex-1"><h1 className="text-2xl sm:text-3xl">{p.label}</h1><p className="text-lg">{p.farmer.code} {p.farmer.name}{p.areaHa ? `, ${t("ha", { n: num(p.areaHa, 2) })}` : ""}</p></div>
          <div className="max-w-md"><p className={clsx("text-lg font-semibold", LANE_TEXT[lane])}>{t(`st_${p.state}`)}</p><p>{reason(p.state)}</p></div>
        </div>
      </header>

      {p.details?.indicators.Location_check === "buildings or water" && <p className="rounded-lg bg-hold-wash px-4 py-3 font-medium">{t("built_up")}</p>}
      {p.state === "fix_geometry" && <div className="card flex flex-wrap items-center justify-between gap-4 p-5"><ul>{p.blocking.map((x) => <li key={x}>{issueText(x)}</li>)}</ul><Button onClick={() => setFix(true)}>{t("fix_location")}</Button></div>}

      <div className="grid gap-5 xl:grid-cols-[1.25fr_1fr]">
        <div className="space-y-5">
          <Card title={t("sat_title")}>
            {p.hasImage ? <img src={`/api/plots/${p.id}/imagery?${p.hash.slice(0, 8)}`} width={968} height={480} alt={`${i?.before_date} / ${i?.after_date}`} className="w-full rounded" /> : <p className="text-soft">{p.imageryStatus === "pending" || p.imageryStatus === "running" ? t("sat_wait") : t("sat_none")}</p>}
            {i?.status === "ok" && <p className={clsx("mt-3", i.canopy_signal === "possible_thinning" && "font-medium text-hold-deep")}>{t(i.canopy_signal === "possible_thinning" ? "sat_thinning" : "sat_stable")}</p>}
          </Card>
          {wants && <EvidenceForm p={p} />}
          {p.evidence?.submittedAt && <Evidence p={p} review={boss && submitted} />}
        </div>
        <div className="space-y-5">
          <PlotMap plots={[p]} className="h-72 rounded-lg border border-line" />
          {(p.state === "flagged" || p.state === "quarantined") && <Card title={t("appeal_title")}><p className="mb-4 text-soft">{t("appeal_body")}</p><Button onClick={() => setAsk("appeal")}>{t("appeal_do")}</Button></Card>}
          {p.appeal && <Card title={t("st_under_appeal")}><p>{day(p.appeal.at)}: {p.appeal.note || "–"}</p><p className="mt-1 text-soft">{{ open: t("st_evidence_submitted"), upheld: t("st_cleared_by_review"), rejected: t("st_quarantined") }[p.appeal.status]}</p></Card>}
          {p.decision && <Card title={p.decision.kind === "cleared" ? t("st_cleared_by_review") : t("st_quarantined")}><p>{p.decision.note || "–"}</p><p className="mt-1 text-soft">{day(p.decision.at)}</p></Card>}
          <Facts p={p} />
          <div className="flex flex-wrap gap-2">
            {p.state !== "fix_geometry" && <Button kind="secondary" onClick={() => setFix(true)}>{t("fix_location")}</Button>}
            <Button kind="secondary" busy={again.isPending} disabled={p.state === "checking"} onClick={() => again.mutate()}>{t("check_again")}</Button>
            {boss && p.decision?.kind !== "quarantined" && p.state !== "quarantined" && <Button kind="danger" onClick={() => setAsk("quarantine")}>Keep out of Lot A</Button>}
            {boss && p.decision && <Button kind="secondary" onClick={() => setAsk("reset")}>Withdraw decision</Button>}
            {!p.evidence?.submittedAt && <Button kind="danger" busy={remove.isPending} onClick={() => remove.mutate()}>{t("remove_plot")}</Button>}
          </div>
          <Card title={t("history")}><ol className="space-y-3">{p.history.map((h) => <li key={h.at + h.action}><p className="font-medium">{strings.action[h.action] ?? h.action}</p><p className="text-sm text-soft">{time(h.at)}, {h.actor}</p>{typeof h.data.note === "string" && h.data.note && <p className="text-soft">{h.data.note}</p>}</li>)}</ol></Card>
        </div>
      </div>
      {fix && <MapDialog fix={p} onClose={() => setFix(false)} />}
      {ask && <NoteDialog ask={ask} p={p} onClose={() => setAsk(null)} onDone={() => { setAsk(null); toast(t(ask === "appeal" ? "st_under_appeal" : "status")); }} />}
    </div>
  );
}

function NoteDialog({ ask, p, onClose, onDone }: { ask: "appeal" | "quarantine" | "reset"; p: PlotDetail; onClose: () => void; onDone: () => void }) {
  const { t, error } = useT();
  const [note, setNote] = useState("");
  const send = useAct((_: void) => ask === "appeal" ? api("POST", `/plots/${p.id}/appeal`, { note }) : api("POST", `/plots/${p.id}/quarantine`, { on: ask === "quarantine", note }), { onSuccess: onDone });
  const title = { appeal: t("appeal_do"), quarantine: "Keep this plot out of Lot A", reset: "Withdraw the decision" }[ask];
  return (
    <Dialog title={title} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); send.mutate(); }}>
        {ask === "reset" && <p>The plot goes back to what the maps say. The earlier decision stays in the log.</p>}
        <Field label={ask === "appeal" ? t("appeal_reason") : "Reason the farmer can be told"} error={send.error && error(send.error)}>{(f) => <textarea {...f} rows={3} value={note} onChange={(e) => setNote(e.target.value)} className="field" />}</Field>
        <Button type="submit" kind={ask === "quarantine" ? "danger" : "primary"} busy={send.isPending} className="w-full">{title}</Button>
      </form>
    </Dialog>
  );
}

function Facts({ p }: { p: PlotDetail }) {
  const { t } = useT(), s = p.details?.stats ?? {}, ind = p.details?.indicators ?? {};
  const pct = (k: string) => (typeof s[k] === "number" ? `${num(s[k] as number)}%` : null);
  const rows: [string, ReactNode][] = [
    ["Result", p.risk && { low: "Low", high: "High", more_info_needed: "More info needed" }[p.risk]],
    ["Checked with", p.details?.engineVersion], ["Checked on", day(p.screenedAt)],
    ["Tree cover in 2020", pct("ESA_WorldCover_2020_tree_pct") ?? ind.Ind_01_treecover], ["Cropland in 2020", pct("ESA_WorldCover_2020_cropland_pct") ?? ind.Ind_02_commodities],
    ["Tree loss after 2020", pct("Hansen_loss_after_2020_pct") ?? ind.Ind_04_disturbance_after_2020],
    [t("repaired"), p.fixes.map((f) => FIXES[f] ?? f).join(", ")], [t("open_notes"), p.issues.map(issueText).join(", ")], ["Error", p.error],
  ];
  return <Card title={t("status")}><dl className="space-y-2">{rows.filter(([, v]) => v).map(([k, v]) => <div key={k} className="grid grid-cols-[9rem_1fr] gap-3"><dt className="text-soft">{k}</dt><dd>{v}</dd></div>)}</dl></Card>;
}

function EvidenceForm({ p }: { p: PlotDetail }) {
  const { t, lang, error } = useT(), toast = useToast();
  const [photo, setPhoto] = useState<File | null>(null), [voice, setVoice] = useState<Blob | null>(null), [text, setText] = useState(""), [a, setA] = useState<Partial<Answers>>({}), [spoken, setSpoken] = useState<Lang>(lang);
  const rec = useRecorder(setVoice);
  const [url, setUrl] = useState("");
  useEffect(() => { if (!voice) return setUrl(""); const u = URL.createObjectURL(voice); setUrl(u); return () => URL.revokeObjectURL(u); }, [voice]);
  const send = useAct((_: void) => api("POST", `/plots/${p.id}/evidence`, formData({ photo, voice, statement: text, lang: spoken, answers: JSON.stringify(a) })), { onSuccess: () => toast(t("evidence_sent")) });
  const ready = photo && (voice || text.trim()) && QUESTIONS.every(([k]) => a[k]);
  return (
    <Card title={t("evidence_title")}>
      <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); send.mutate(); }}>
        <Field label={t("photo_label")}>{(f) => <input {...f} type="file" accept="image/*" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} className="field file:mr-3 file:rounded file:border-0 file:bg-forest-light file:px-3 file:py-1.5 file:font-medium" />}</Field>
        <div>
          <p className="text-sm font-medium">{t("voice_label")}</p><p className="mb-3 text-soft">{t("voice_hint")}</p>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            {rec.recording ? <Button kind="danger" onClick={rec.stop}><Square className="h-4 w-4" fill="currentColor" />{t("stop")} {clock(rec.seconds!)}</Button>
              : <Button kind="secondary" onClick={() => rec.start().catch(() => toast(t("mic_failed"), true))}><Mic className="h-5 w-5" />{t("record")}</Button>}
            {url && !rec.recording && <audio controls src={url} className="h-11 max-w-full" />}
            <select aria-label="Language" value={spoken} onChange={(e) => setSpoken(e.target.value as Lang)} className="field w-auto">{(Object.keys(LANG_NAMES) as Lang[]).map((l) => <option key={l} value={l}>{LANG_NAMES[l]}</option>)}</select>
          </div>
          <Field label={t("or_write")}>{(f) => <textarea {...f} rows={2} value={text} onChange={(e) => setText(e.target.value)} className="field" />}</Field>
        </div>
        {QUESTIONS.map(([k, label]) => (
          <fieldset key={k}><legend className="mb-2 font-medium">{t(label)}</legend><div className="flex flex-wrap gap-2">{(["yes", "no", "unsure"] as YesNo[]).map((v) => (
            <label key={v} className={clsx("inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-4 has-[:focus-visible]:outline has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-forest-mid", a[k] === v ? "border-forest bg-forest text-white" : "border-[#93a39a] bg-white hover:bg-forest-light")}><input type="radio" name={k} className="sr-only" checked={a[k] === v} onChange={() => setA({ ...a, [k]: v })} />{t(v)}</label>
          ))}</div></fieldset>
        ))}
        {send.error && <p role="alert" className="text-b-deep">{error(send.error)}</p>}
        <Button type="submit" busy={send.isPending} disabled={!ready || rec.recording} className="w-full">{t("send_evidence")}</Button>
      </form>
    </Card>
  );
}

function Evidence({ p, review }: { p: PlotDetail; review: boolean }) {
  const { t } = useT(), e = p.evidence!, fail = useFail();
  const [edit, setEdit] = useState(false), [st, setSt] = useState(""), [tr, setTr] = useState("");
  const save = useAct((_: void) => api("PATCH", `/plots/${p.id}/statement`, { statement: st, translation: tr }), { onError: fail, onSuccess: () => setEdit(false) });
  const d = e.photo?.distanceM;
  const source = { typed: "Written down by the scout", asr: "Machine transcript: check it against the recording", person: "Written down by a person" };
  return (
    <Card title={t("evidence_title")}>
      <div className="grid gap-4 sm:grid-cols-2">
        {e.photoId && <a href={`/api/media/${e.photoId}`} target="_blank" rel="noreferrer"><img src={`/api/media/${e.photoId}?light=1`} alt={t("photo_label")} className="w-full rounded" /></a>}
        <div className="space-y-3">
          {d != null ? <p className={d > 250 ? "font-medium text-b-deep" : ""}>{d === 0 ? "Photo taken on the plot" : `Photo taken ${num(d / (d >= 1000 ? 1000 : 1))} ${d >= 1000 ? "km" : "m"} from the plot`}{e.photo?.takenAt ? `, ${day(e.photo.takenAt)}` : ""}.</p> : <p className="text-soft">The photo carries no position, so its place can't be confirmed.</p>}
          {e.voiceId && <audio controls src={`/api/media/${e.voiceId}`} className="w-full" />}
          <dl className="space-y-1">{e.answers && QUESTIONS.map(([k, label]) => <div key={k}><dt className="text-soft">{t(label)}</dt><dd className="font-medium">{t(e.answers![k])}</dd></div>)}</dl>
        </div>
      </div>
      {edit ? (
        <form className="mt-4 space-y-3" onSubmit={(x) => { x.preventDefault(); save.mutate(); }}>
          <Field label={`${t("voice_label")} (${LANG_NAMES[e.lang]})`}>{(f) => <textarea {...f} lang={e.lang} rows={3} value={st} onChange={(x) => setSt(x.target.value)} className="field" />}</Field>
          <Field label="In English, for the buyer">{(f) => <textarea {...f} rows={3} value={tr} onChange={(x) => setTr(x.target.value)} className="field" />}</Field>
          <div className="flex gap-2"><Button type="submit" busy={save.isPending}>{t("save")}</Button><Button kind="quiet" onClick={() => setEdit(false)}>{t("cancel")}</Button></div>
        </form>
      ) : (
        <div className="mt-4 space-y-3">
          {e.statement ? <blockquote lang={e.lang} className="border-l-4 border-forest-mid pl-4 text-lg">{e.statement}<footer className="mt-1 text-sm text-soft">{e.statementSource && source[e.statementSource]}</footer></blockquote> : <p className="text-soft">No transcript yet. Listen to the recording and write it down.</p>}
          {e.translation && e.translation !== e.statement && <blockquote className="border-l-4 border-line pl-4">{e.translation}<footer className="mt-1 text-sm text-soft">{e.translationSource === "ai" ? "Machine translation: have a speaker check it" : "Translated by a person"}</footer></blockquote>}
          {e.terms.length > 0 && <p className="text-soft">Mentions: {e.terms.join(", ")}</p>}
          <Button kind="secondary" onClick={() => { setSt(e.statement ?? ""); setTr(e.translation ?? ""); setEdit(true); }}>Edit transcript and translation</Button>
        </div>
      )}
      {e.aiReview && <div className="mt-4 rounded-md bg-mist p-4"><p className="font-medium">Notes from the reading aid. It can be wrong and decides nothing.</p><p>Coffee visible: {e.aiReview.coffeeVisible}. Shade canopy visible: {e.aiReview.shadeCanopyVisible}.</p>{[...e.aiReview.concerns, ...e.aiReview.contradictions].map((c) => <p key={c} className="text-soft">{c}</p>)}</div>}
      {e.reviewNote && <p className="mt-4"><b className="font-medium">Reviewer:</b> {e.reviewNote}</p>}
      {review && <Review p={p} />}
    </Card>
  );
}

function Review({ p }: { p: PlotDetail }) {
  const { error } = useT();
  const [note, setNote] = useState("");
  const send = useAct((decision: string) => api("POST", `/plots/${p.id}/review`, { decision, note }));
  return (
    <div className="mt-6 border-t border-line pt-5">
      <h3 className="text-lg">Your decision</h3>
      {p.evidence!.mine && <p className="mt-1 font-medium text-hold-deep">You collected this evidence yourself. The pack will say so; ask a colleague to review it if you can.</p>}
      <Field className="mt-3" label="Reason" hint="Goes into the evidence pack and back to the scout." error={send.error && error(send.error)}>{(f) => <textarea {...f} rows={3} value={note} onChange={(e) => setNote(e.target.value)} className="field" />}</Field>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button lane="A" busy={send.isPending} onClick={() => send.mutate("approve")}>Clear this plot for Lot A</Button>
        <Button kind="secondary" busy={send.isPending} onClick={() => send.mutate("ask_again")}>Ask for better evidence</Button>
        <Button kind="danger" busy={send.isPending} onClick={() => send.mutate("quarantine")}>Keep out of Lot A</Button>
      </div>
    </div>
  );
}
