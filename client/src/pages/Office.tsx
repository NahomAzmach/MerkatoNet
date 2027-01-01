import { useState } from "react";
import { Link } from "wouter";
import type { Lang, Role } from "@shared/domain";
import { DOCUMENT_CATEGORIES } from "@shared/domain";
import type * as S from "@shared/schema";
import { api, formData, useAct, useGet, useMe, type Status } from "../api";
import { LANG_NAMES, useT } from "../lang";
import { Button, day, Dialog, Empty, Field, kg, Load, num, time, Title, usd, useFail, useToast } from "../ui";
import { strings } from "./words";

/** Screens for the manager's desk. English only, see strings.ts. */
export function Offers() {
  const q = useGet<{ offer: S.Offer; lotCode: string; askUsdPerKg: number; listingStatus: string }[]>("/offers", { every: 15_000 });
  const [pick, setPick] = useState<{ o: S.Offer; lot: string; accept: boolean } | null>(null), [reply, setReply] = useState(""), { error } = useT();
  const send = useAct((_: void) => api("POST", `/offers/${pick!.o.id}/respond`, { accept: pick!.accept, reply }), { onSuccess: () => { setPick(null); setReply(""); } });
  return (
    <>
      <Title>Offers</Title>
      <Load q={q}>{(rows) => !rows.length ? <Empty>No offers yet. Seal a lot and list it under <Link href="/lots" className="link">Lots</Link>; buyers' offers arrive here.</Empty> : (
        <ul className="space-y-4">{rows.map(({ offer: o, lotCode, askUsdPerKg }) => (
          <li key={o.id} className="card p-5">
            <div className="flex flex-wrap justify-between gap-3"><div><h2 className="text-xl">{o.company}, {o.country}</h2><p className="text-soft">{o.buyerName}, <a className="link" href={`mailto:${o.buyerEmail}`}>{o.buyerEmail}</a>, {strings.size[o.operatorSize].toLowerCase()} company</p></div>
              <div className="sm:text-right"><p className="text-xl font-semibold">{usd(o.usdPerKg)} per kg</p><p className="text-soft">{kg(o.kg)} of <span className="tagno">{lotCode}</span>, asking {usd(askUsdPerKg)}</p></div></div>
            {o.message && <p className="mt-3">{o.message}</p>}
            {o.status === "open" ? <div className="mt-4 flex gap-2"><Button onClick={() => setPick({ o, lot: lotCode, accept: true })}>Accept</Button><Button kind="secondary" onClick={() => setPick({ o, lot: lotCode, accept: false })}>Decline</Button></div>
              : <p className="mt-3 font-medium">{o.status === "accepted" ? "Accepted. The buyer can download the evidence pack." : "Declined"}</p>}
          </li>
        ))}</ul>
      )}</Load>
      {pick && <Dialog title={pick.accept ? `Accept the offer from ${pick.o.company}?` : `Decline the offer from ${pick.o.company}?`} onClose={() => { setPick(null); send.reset(); }}>
        {pick.accept && <p className="mb-4">{kg(pick.o.kg)} at {usd(pick.o.usdPerKg)}, {usd(pick.o.kg * pick.o.usdPerKg)} in total. The buyer gets the evidence pack with farm locations. Other open offers on {pick.lot} are declined. Agree payment and delivery with the buyer directly.</p>}
        <Field label="Message to the buyer (optional)" error={send.error && error(send.error)}>{(p) => <textarea {...p} rows={3} value={reply} onChange={(e) => setReply(e.target.value)} className="field" />}</Field>
        <Button className="mt-4 w-full" kind={pick.accept ? "primary" : "danger"} busy={send.isPending} onClick={() => send.mutate()}>{pick.accept ? "Accept offer" : "Decline offer"}</Button>
      </Dialog>}
    </>
  );
}

export function Documents() {
  const q = useGet<{ id: number; name: string; category: string; size: number; createdAt: string }[]>("/documents"), { error } = useT(), fail = useFail();
  const [file, setFile] = useState<File | null>(null), [category, setCategory] = useState<string>(DOCUMENT_CATEGORIES[0]), [n, setN] = useState(0);
  const add = useAct((_: void) => api("POST", "/documents", formData({ file, category })), { onSuccess: () => { setFile(null); setN(n + 1); } });
  const del = useAct((id: number) => api("DELETE", `/documents/${id}`), { onError: fail });
  return (
    <>
      <Title>Documents</Title>
      <p className="mb-5 max-w-2xl text-lg text-soft">EU buyers must also show that the coffee was grown legally. These files go into every evidence pack built after you add them.</p>
      <form className="card mb-5 grid items-end gap-4 p-5 md:grid-cols-[1fr_1fr_auto]" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <Field label="Kind of document">{(p) => <select {...p} value={category} onChange={(e) => setCategory(e.target.value)} className="field">{DOCUMENT_CATEGORIES.map((c) => <option key={c} value={c}>{strings.category[c]}</option>)}</select>}</Field>
        <Field label="PDF or photo" error={add.error && error(add.error)}>{(p) => <input key={n} {...p} type="file" accept="application/pdf,image/*" required onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="field file:mr-3 file:rounded file:border-0 file:bg-forest-light file:px-3 file:py-1.5 file:font-medium" />}</Field>
        <Button type="submit" busy={add.isPending} disabled={!file}>Add document</Button>
      </form>
      <Load q={q}>{(rows) => rows.length ? <ul className="card divide-y divide-line">{rows.map((d) => <li key={d.id} className="flex flex-wrap items-center gap-x-5 gap-y-1 px-4 py-3"><div className="min-w-[14rem] flex-1"><a href={`/api/media/${d.id}`} target="_blank" rel="noreferrer" className="link">{d.name}</a><p className="text-soft">{strings.category[d.category]}</p></div><span className="text-soft">{num(d.size / 1e6, 2)} MB, {day(d.createdAt)}</span><Button kind="quiet" busy={del.isPending} onClick={() => del.mutate(d.id)}>Remove</Button></li>)}</ul> : <Empty>No documents yet.</Empty>}</Load>
    </>
  );
}

export function Log() {
  const q = useGet<{ chain: { ok: boolean; entries: number; brokenAt?: number; head: string }; entries: { id: number; at: string; actor: string; action: string; subject: string; data: Record<string, unknown> }[] }>("/audit");
  return (
    <>
      <Title>Log</Title>
      <Load q={q}>{({ chain, entries }) => <>
        <p className={`mb-5 rounded-lg px-4 py-3 ${chain.ok ? "bg-a-wash" : "bg-b-wash font-medium"}`}>{chain.ok ? `All ${chain.entries} entries are intact. Each one is tied to the one before, so a later change would show.` : `Entry ${chain.brokenAt} doesn't match the one before it. Someone changed the database directly.`}</p>
        <ul className="card divide-y divide-line">{entries.map((e) => { const note = e.data.note ?? e.data.reasons; return <li key={e.id} className="grid gap-x-5 px-4 py-3 md:grid-cols-[9rem_1fr_16rem]"><span className="text-soft">{time(e.at)}</span><span><b className="font-medium">{strings.action[e.action] ?? e.action}</b> {e.subject}{typeof note === "string" && note && <span className="block text-soft">{note}</span>}</span><span className="text-soft">{e.actor}</span></li>; })}</ul>
      </>}</Load>
    </>
  );
}

export function Settings() {
  const me = useMe()!, boss = me.user!.role === "manager", { t } = useT();
  const status = useGet<Status>("/status").data;
  return (
    <>
      <Title>{t("nav_settings")}</Title>
      <div className="grid gap-5 xl:grid-cols-2">
        <Telegram status={status} />
        {boss && <><StationForm /><Team /><Seasons /></>}
        <section className="card p-5"><h2 className="mb-3 text-xl">Connected services</h2>
          {status && <dl className="divide-y divide-line">{([
            ["Plot checks", status.geo ? (status.engine === "whisp" ? "FAO Whisp" : "Two public forest maps. Add a Whisp key for the check EU buyers expect.") : "Not running"],
            ["Telegram bot", status.telegram ? `@${status.telegram}` : "Not connected"], ["Text message alerts", status.sms ? "On" : "Not connected"],
            ["Spoken prompts", status.speechOut ? "On" : "Off"], ["Voice to text", status.speechIn ? "On, for a person to check" : "Off. A person writes the transcript."], ["AI reading aid", status.ai ? "On. Photos and statements are sent abroad." : "Off"],
          ] as const).map(([k, v]) => <div key={k} className="grid gap-x-4 py-2.5 sm:grid-cols-[11rem_1fr]"><dt className="text-soft">{k}</dt><dd>{v}</dd></div>)}</dl>}
        </section>
      </div>
    </>
  );
}

function Telegram({ status }: { status?: Status }) {
  const me = useMe()!, fail = useFail();
  const fresh = useAct((_: void) => api("POST", `/team/${me.user!.id}/code`), { onError: fail });
  const code = me.user!.inviteCode;
  return <section className="card p-5"><h2 className="mb-3 text-xl">Your Telegram</h2>
    {me.user!.telegram ? <p>Connected{status?.telegram ? ` to @${status.telegram}` : ""}.</p>
      : !status?.telegram ? <p>The bot isn't connected on this server yet. Until then, the same conversation runs under <Link href="/chat" className="link">Copilot</Link>.</p>
        : code ? <p>Open <a className="link" href={`https://t.me/${status.telegram}?start=${code}`}>@{status.telegram}</a> on your phone, or send it this code: <span className="tagno select-all">{code}</span></p>
          : <Button kind="secondary" busy={fresh.isPending} onClick={() => fresh.mutate()}>Get a code for my phone</Button>}</section>;
}

function StationForm() {
  const s = useMe()!.station!, { error } = useT(), toast = useToast();
  const save = useAct((f: object) => api("PATCH", "/station", f), { onSuccess: () => toast("Station saved.") });
  return <section className="card p-5"><h2 className="mb-3 text-xl">Station <span className="tagno text-base text-soft">{s.code}</span></h2><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(Object.fromEntries(new FormData(e.currentTarget))); }}>
    <Field label="Name">{(p) => <input {...p} name="name" required defaultValue={s.name} className="field" />}</Field>
    <Field label="Cooperative or company">{(p) => <input {...p} name="cooperative" defaultValue={s.cooperative} className="field" />}</Field>
    <div className="grid gap-4 sm:grid-cols-2"><Field label="Region or zone">{(p) => <input {...p} name="region" defaultValue={s.region} className="field" />}</Field><Field label="Woreda">{(p) => <input {...p} name="woreda" defaultValue={s.woreda} className="field" />}</Field></div>
    <div className="grid gap-4 sm:grid-cols-2"><Field label="Harvest season" hint="Changing it starts a new plot list.">{(p) => <input {...p} name="season" required pattern="20\d\d/\d\d" defaultValue={s.season} className="field" />}</Field>
      <Field label="Language for alerts">{(p) => <select {...p} name="defaultLang" defaultValue={s.defaultLang} className="field">{(Object.keys(LANG_NAMES) as Lang[]).map((l) => <option key={l} value={l}>{LANG_NAMES[l]}</option>)}</select>}</Field></div>
    <Field label="Phone for text alerts (optional)" hint="Gets a message when a plot is flagged. Write it like +251911234567.">{(p) => <input {...p} name="alertPhone" type="tel" defaultValue={s.alertPhone ?? ""} className="field" />}</Field>
    {save.error && <p role="alert" className="text-b-deep">{error(save.error)}</p>}<Button type="submit" busy={save.isPending}>Save station</Button></form></section>;
}

function Seasons() {
  const s = useMe()!.station!, toast = useToast(), fail = useFail();
  const old = (useGet<string[]>("/seasons").data ?? []).filter((x) => x !== s.season);
  const bring = useAct((from: string) => api<{ plots: number }>("POST", "/station/carry-forward", { from }), { onError: fail, onSuccess: (r) => toast(`${r.plots} plots brought into ${s.season}.`) });
  if (!old.length) return null;
  return <section className="card p-5"><h2 className="mb-2 text-xl">Earlier seasons</h2><p className="mb-4 text-soft">Farmers often change stations between harvests. Bring last season's plots forward, then correct the list. Evidence decisions are made again.</p><div className="flex flex-wrap gap-2">{old.map((x) => <Button key={x} kind="secondary" busy={bring.isPending} onClick={() => bring.mutate(x)}>Bring plots from {x}</Button>)}</div></section>;
}

interface Person { id: number; name: string; role: Role; active: boolean; telegram: boolean; web: boolean; inviteCode: string | null }
function Team() {
  const me = useMe()!, q = useGet<Person[]>("/team"), { error } = useT(), fail = useFail();
  const [add, setAdd] = useState(false), [gone, setGone] = useState<Person | null>(null);
  const invite = useAct((f: object) => api("POST", "/team", f), { onSuccess: () => setAdd(false) });
  const act = useAct((v: { id: number; what: "code" | "deactivate" }) => api("POST", `/team/${v.id}/${v.what}`), { onError: fail, onSuccess: () => setGone(null) });
  return <section className="card p-5"><div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-xl">People</h2><Button kind="secondary" onClick={() => setAdd(true)}>Invite someone</Button></div>
    <Load q={q}>{(rows) => <ul className="divide-y divide-line">{rows.filter((u) => u.active).map((u) => <li key={u.id} className="py-3">
      <p className="flex flex-wrap items-baseline justify-between gap-2"><b className="font-medium">{u.name}</b><span className="text-soft">{u.role === "manager" ? "Manager" : "Clerk"}{u.telegram ? ", on Telegram" : ""}{u.web ? ", on the web" : ""}</span></p>
      {u.id !== me.user!.id && <div className="mt-1 flex flex-wrap items-center gap-x-4">{u.inviteCode ? <p>Code: <span className="tagno select-all">{u.inviteCode}</span> <span className="text-soft">(send to the bot, or enter at /join)</span></p> : <button className="link py-2" onClick={() => act.mutate({ id: u.id, what: "code" })}>New code or password</button>}<button className="link py-2 text-b-deep" onClick={() => setGone(u)}>Remove</button></div>}
    </li>)}</ul>}</Load>
    {add && <Dialog title="Invite someone" onClose={() => setAdd(false)}><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); invite.mutate(Object.fromEntries(new FormData(e.currentTarget))); }}>
      <Field label="Name">{(p) => <input {...p} name="name" required className="field" />}</Field>
      <Field label="Role" hint="Clerks record deliveries and collect evidence. Managers also decide on evidence, seal lots and answer buyers.">{(p) => <select {...p} name="role" className="field"><option value="clerk">Clerk</option><option value="manager">Manager</option></select>}</Field>
      <Field label="Language">{(p) => <select {...p} name="lang" defaultValue="om" className="field">{(Object.keys(LANG_NAMES) as Lang[]).map((l) => <option key={l} value={l}>{LANG_NAMES[l]}</option>)}</select>}</Field>
      {invite.error && <p role="alert" className="text-b-deep">{error(invite.error)}</p>}<Button type="submit" busy={invite.isPending} className="w-full">Create invite code</Button></form></Dialog>}
    {gone && <Dialog title={`Remove ${gone.name}?`} onClose={() => setGone(null)}><p>They lose access at once, on the web and on Telegram. What they recorded stays.</p><Button kind="danger" className="mt-5 w-full" busy={act.isPending} onClick={() => act.mutate({ id: gone.id, what: "deactivate" })}>Remove {gone.name}</Button></Dialog>}
  </section>;
}
