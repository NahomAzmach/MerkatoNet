import clsx from "clsx";
import { AlertTriangle, Ban, Download } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";
import { LABEL_PRESCREENED } from "@shared/domain";
import { api, useAct, useGet, useMe, type LotView } from "../api";
import { useT } from "../lang";
import { Button, day, Dialog, Empty, Field, kg, LANE_BG, LaneMark, Load, num, Title, usd, useFail, useToast } from "../ui";
import { strings } from "./words";

export function Lots() {
  const { t } = useT();
  const q = useGet<LotView[]>("/lots", { every: 15_000 });
  return <><Title>{t("nav_lots")}</Title><Load q={q}>{(lots) => lots.length ? <div className="space-y-5">{lots.map((l) => <LotCard key={l.id} l={l} />)}</div> : <Empty>{t("lane_empty")}</Empty>}</Load></>;
}

function LotCard({ l }: { l: LotView }) {
  const { t } = useT(), me = useMe()!, fail = useFail(), toast = useToast();
  const [ask, setAsk] = useState<"seal" | "down" | "list" | null>(null);
  const boss = me.user!.role === "manager", c = l.check;
  const seal = useAct((_: void) => api("POST", `/lots/${l.id}/seal`), { onError: fail, onSuccess: () => { setAsk(null); toast(`${l.code} is sealed.`); } });
  const pack = useAct((_: void) => api("POST", `/lots/${l.id}/pack`), { onError: fail });
  const withdraw = useAct((_: void) => api("DELETE", `/lots/${l.id}/listing`), { onError: fail });
  return (
    <section className="card overflow-hidden">
      <div className={clsx("h-2", LANE_BG[l.lane])} />
      <div className="p-5">
        <div className="flex flex-wrap items-start gap-4">
          <LaneMark lane={l.lane} size="lg" />
          <div className="min-w-[14rem] flex-1"><h2 className="tagno text-xl sm:text-2xl">{l.code}</h2>
            <p className="text-soft">{t("deliveries_n", { n: l.deliveries })}, {t("plots_n", { n: l.plots })}{l.sealedAt ? `. Sealed ${day(l.sealedAt)}, records kept until ${day(l.retainUntil)}` : ""}</p>
            {l.lane !== l.originalLane && <p className="font-medium text-b-deep">Started as Lot A and was moved to Lot B.</p>}
            {l.status === "sealed" && l.lane === "A" && <p className="mt-1 font-medium text-a-deep">{LABEL_PRESCREENED}</p>}</div>
          <p className="tagno text-3xl">{kg(l.kg)}</p>
        </div>
        {c && (c.blockers.length > 0 || c.warnings.length > 0) && (
          <ul className="mt-4 space-y-2">{[...c.blockers.map((x) => ({ ...x, stop: true })), ...c.warnings.map((x) => ({ ...x, stop: false }))].map((x) => (
            <li key={x.code} className={clsx("flex gap-3 rounded-md px-3 py-2.5", x.stop ? "bg-b-wash" : "bg-mist")}>{x.stop ? <Ban aria-label="Stops sealing" className="mt-0.5 h-5 w-5 shrink-0 text-b-deep" /> : <AlertTriangle aria-label="To look at" className="mt-0.5 h-5 w-5 shrink-0 text-hold-deep" />}
              <p>{strings.check[x.code] ?? x.code}{x.items && <span className="text-soft"> {x.items.slice(0, 6).join(", ")}{(x.count ?? 0) > 6 ? ` and ${x.count! - 6} more` : ""}</span>}</p></li>
          ))}</ul>
        )}
        {l.listing && l.listing.status !== "withdrawn" && <p className="mt-4">{l.listing.status === "committed" ? "Sold" : "On the market"}: {kg(l.listing.greenKg)} green at {usd(l.listing.askUsdPerKg)} per kg. <a href={`/market/${l.listing.id}`} className="link">See the public page</a></p>}
        <div className="mt-4 flex flex-wrap gap-2">
          {boss && l.status === "open" && <Button disabled={!!c?.blockers.length} onClick={() => setAsk("seal")}>Seal lot</Button>}
          {boss && l.status === "open" && l.lane === "A" && <Button kind="danger" onClick={() => setAsk("down")}>Move whole lot to Lot B</Button>}
          {l.packFile && <a href={`/api/lots/${l.id}/pack`} className="inline-flex min-h-11 items-center gap-2 rounded-md border border-[#93a39a] bg-white px-4 font-medium hover:bg-forest-light"><Download className="h-5 w-5" />Evidence pack ({num(l.packSize! / 1e6)} MB)</a>}
          {boss && l.status === "sealed" && l.lane === "A" && (!l.listing || l.listing.status !== "committed") && <><Button kind={l.packFile ? "quiet" : "primary"} busy={pack.isPending} onClick={() => pack.mutate()}>{l.packFile ? "Rebuild pack" : "Build evidence pack"}</Button>{l.packFile && <Button onClick={() => setAsk("list")}>{l.listing?.status === "active" ? "Change listing" : "List on the market"}</Button>}</>}
          {boss && l.listing?.status === "active" && <Button kind="quiet" busy={withdraw.isPending} onClick={() => withdraw.mutate()}>Take off the market</Button>}
          <a href={`/r/${l.token}`} target="_blank" rel="noreferrer" className="link self-center px-2 py-2">Bag label with QR code</a>
        </div>
      </div>
      {ask === "seal" && <Dialog title={`Seal ${l.code}?`} onClose={() => setAsk(null)}>
        <p>No cherry can be added or taken out afterwards. {l.lane === "A" && "The evidence pack is built now and its records are kept for five years."}</p>
        {!!c?.warnings.length && <p className="mt-3 font-medium text-hold-deep">{c.warnings.length} {c.warnings.length === 1 ? "point" : "points"} on this lot still deserve a look. They go into the log.</p>}
        <div className="mt-5 flex justify-end gap-2"><Button kind="quiet" onClick={() => setAsk(null)}>{t("cancel")}</Button><Button busy={seal.isPending} onClick={() => seal.mutate()}>Seal lot</Button></div>
      </Dialog>}
      {ask === "down" && <Downgrade l={l} onClose={() => setAsk(null)} />}
      {ask === "list" && <ListForm l={l} onClose={() => setAsk(null)} />}
    </section>
  );
}

function Downgrade({ l, onClose }: { l: LotView; onClose: () => void }) {
  const { error } = useT(), [note, setNote] = useState("");
  const send = useAct((_: void) => api("POST", `/lots/${l.id}/downgrade`, { note }), { onSuccess: onClose });
  return <Dialog title={`Move ${l.code} to Lot B?`} onClose={onClose}><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); send.mutate(); }}>
    <p>All {kg(l.kg)} lose EU-ready status. This can't be undone, because mixed cherry can't be separated.</p>
    <Field label="Reason" error={send.error && error(send.error)}>{(p) => <textarea {...p} rows={3} required minLength={10} value={note} onChange={(e) => setNote(e.target.value)} className="field" />}</Field>
    <Button type="submit" kind="danger" busy={send.isPending} className="w-full">Move whole lot to Lot B</Button></form></Dialog>;
}

function ListForm({ l, onClose }: { l: LotView; onClose: () => void }) {
  const { error } = useT(), x = l.listing;
  const send = useAct((f: object) => api("PUT", `/lots/${l.id}/listing`, f), { onSuccess: onClose });
  return <Dialog title={`List ${l.code}`} onClose={onClose}><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget)); send.mutate({ ...f, greenKg: Number(f.greenKg), askUsdPerKg: Number(f.askUsdPerKg) }); }}>
    <p className="text-soft">Buyers see the lot, the station and the totals. Farmers and farm locations stay hidden until you accept an offer.</p>
    <Field label="Process">{(p) => <select {...p} name="process" defaultValue={x?.process ?? "washed"} className="field">{Object.entries(strings.process).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
    <div className="grid grid-cols-2 gap-3">
      <Field label="Green coffee (kg)" hint={`From ${kg(l.kg)} of cherry`}>{(p) => <input {...p} name="greenKg" type="number" step="any" min={1} required defaultValue={x?.greenKg ?? Math.floor(l.kg * 0.16)} className="field" />}</Field>
      <Field label="Asking price (USD/kg)">{(p) => <input {...p} name="askUsdPerKg" type="number" step="0.01" min="0.01" required defaultValue={x?.askUsdPerKg} className="field" />}</Field>
    </div>
    <Field label="Notes for buyers (optional)">{(p) => <textarea {...p} name="notes" rows={3} maxLength={1000} defaultValue={x?.notes} className="field" />}</Field>
    {send.error && <p role="alert" className="text-b-deep">{error(send.error)}</p>}
    <Button type="submit" busy={send.isPending} className="w-full">{x?.status === "active" ? "Save listing" : "List on the market"}</Button>
    <p className="text-sm text-soft">Document missing? Add it under <Link href="/documents" className="link">Documents</Link> and rebuild the pack first.</p></form></Dialog>;
}
