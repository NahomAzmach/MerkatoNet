import clsx from "clsx";
import { ClipboardCheck, Upload } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { laneFor, type Lane } from "@shared/domain";
import type { MessageKey } from "@shared/messages";
import { say } from "@shared/messages";
import type * as S from "@shared/schema";
import { api, useAct, useGet, useMe, type DeliveryView, type FarmerView, type LotView, type PlotView } from "../api";
import { useT } from "../lang";
import { PlotMap } from "../map";
import { Button, Check, Dialog, Field, kg, LANE_BG, LANE_TEXT, LANE_WASH, LaneMark, Load, Title, useFail } from "../ui";

export function Board() {
  const { t } = useT(), me = useMe()!, [, go] = useLocation();
  const summary = useGet<{ toReview: number; checking: number }>("/summary", { every: 5000 }).data;
  const plots = useGet<PlotView[]>("/plots", { every: summary?.checking ? 4000 : 30_000 });
  const farmers = useGet<FarmerView[]>("/farmers");
  const deliveries = useGet<DeliveryView[]>("/deliveries", { every: 15_000 });
  const lots = useGet<LotView[]>("/lots", { every: 15_000 });
  return (
    <>
      <Title>{t("weigh_title")}</Title>
      <div className="mb-5 flex flex-wrap gap-3 empty:hidden">
        {!!summary?.checking && <p role="status" className="rounded-md bg-forest-light px-4 py-2.5">{t("checking_n", { n: summary.checking })}…</p>}
        {!!summary?.toReview && me.user!.role === "manager" && <Link href="/plots?show=review" className="inline-flex items-center gap-2 rounded-md bg-hold-wash px-4 py-2.5 font-medium text-hold-deep hover:underline"><ClipboardCheck className="h-5 w-5" />{t("to_review", { n: summary.toReview })}</Link>}
      </div>
      <Load q={farmers}>{(f) => <Load q={plots}>{(p) => f.length === 0 ? <FirstRun /> : (
        <div className="space-y-6">
          <Scale farmers={f} plots={p} />
          <Load q={lots}>{(l) => <Load q={deliveries}>{(d) => <Lanes lots={l} deliveries={d} plots={p} />}</Load>}</Load>
          {p.length > 0 && <section><h2 className="mb-3 text-xl">{t("map_title")}</h2><PlotMap plots={p} onPick={(id) => go(`/plots/${id}`)} className="h-96 rounded-lg border border-line" /></section>}
        </div>
      )}</Load>}</Load>
    </>
  );
}

function FirstRun() {
  const { t } = useT();
  return (
    <div className="card max-w-2xl p-6 sm:p-8">
      <h2 className="text-2xl">{t("first_title")}</h2>
      <p className="mb-6 mt-2 text-lg text-soft">{t("first_body")}</p>
      <div className="flex flex-wrap gap-3">
        <Link href="/plots?do=upload" className="inline-flex min-h-11 items-center gap-2 rounded-md bg-forest px-4 font-medium text-white hover:bg-forest-mid"><Upload className="h-5 w-5" />{t("upload_list")}</Link>
        <Link href="/farmers" className="inline-flex min-h-11 items-center rounded-md border border-[#93a39a] bg-white px-4 font-medium hover:bg-forest-light">{t("add_farmer")}</Link>
      </div>
    </div>
  );
}

/** The gate itself: the panel takes the lane's colour before anything is poured. */
function Scale({ farmers, plots }: { farmers: FarmerView[]; plots: PlotView[] }) {
  const { t, reason, lang } = useT(), fail = useFail();
  const [text, setText] = useState(""), [farmerId, setFarmer] = useState<number | null>(null), [weight, setWeight] = useState(""), [off, setOff] = useState<number[]>([]);
  const weightBox = useRef<HTMLInputElement>(null);
  const farmer = farmers.find((f) => f.id === farmerId);
  const own = plots.filter((p) => p.farmer.id === farmerId);
  const used = own.filter((p) => !off.includes(p.id));
  const verdict = farmer ? laneFor(used.map((p) => p.state)) : null;
  const matches = useMemo(() => {
    const q = text.trim().toLowerCase();
    if (!q) return [];
    const digits = /^\d+$/.test(q) ? `f-${q.padStart(4, "0")}` : null;
    const exact = (f: FarmerView) => Number(f.code.toLowerCase() === q || f.code.toLowerCase() === digits);
    return farmers.filter((f) => exact(f) || f.code.toLowerCase().includes(q) || f.name?.toLowerCase().includes(q)).sort((a, b) => exact(b) - exact(a)).slice(0, 6);
  }, [text, farmers]);
  const save = useAct((_: void) => api<{ delivery: S.Delivery; lot: S.Lot | null }>("POST", "/deliveries", {
    farmerId, kg: Number(weight.replace(",", ".")), registrationIds: off.length ? used.map((p) => p.id) : undefined,
  }), { onError: fail });
  const pick = (f: FarmerView) => { setFarmer(f.id); setOff([]); setText(""); setTimeout(() => weightBox.current?.focus()); };
  const reset = () => { save.reset(); setFarmer(null); setWeight(""); setOff([]); setText(""); };

  if (save.data) {
    const { delivery: d, lot } = save.data;
    return (
      <section role="status" className={clsx("overflow-hidden rounded-lg border border-line", LANE_WASH[d.lane])}>
        <div className={clsx("h-2", LANE_BG[d.lane])} />
        <div className="flex flex-wrap items-center gap-x-8 gap-y-5 p-5 sm:p-6">
          <LaneMark lane={d.lane} size="lg" />
          <div className="min-w-[16rem] flex-1">
            <h2 className={clsx("text-3xl", LANE_TEXT[d.lane])}>{t(`do_${d.lane}`)}</h2>
            <p className="mt-1 text-lg"><span className="tagno">{kg(d.kg)}</span>, D-{d.id}{lot && <>, <span className="tagno">{lot.code}</span></>}</p>
            <ul className="mt-2">{d.reasons.map((r) => <li key={r}>{reason(r)}</li>)}{d.warnings.map((w) => <li key={w} className="mt-1 font-medium">{say(lang, `warn_${w}` as MessageKey).replace(/^⚠️ /, "")}</li>)}</ul>
          </div>
          <img src={`/api/public/receipts/${d.token}/qr`} width={120} height={120} alt="QR" className="rounded" />
          <div className="flex flex-col gap-2"><Button onClick={reset} autoFocus>{t("next_delivery")}</Button><a href={`/r/${d.token}`} target="_blank" rel="noreferrer" className="link py-2 text-center">{t("print_slip")}</a></div>
        </div>
      </section>
    );
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (farmer) save.mutate(); else if (matches[0]) pick(matches[0]); }}
      className={clsx("overflow-hidden rounded-lg border border-line transition-colors", verdict ? LANE_WASH[verdict.lane] : "bg-white")}>
      <div className={clsx("h-2 transition-colors", verdict ? LANE_BG[verdict.lane] : "bg-line")} />
      <div className="grid gap-5 p-5 sm:p-6 md:grid-cols-[1.3fr_1fr]">
        {farmer ? (
          <div>
            <p className="mb-1.5 text-sm font-medium">{t("farmer")}</p>
            <p className="flex min-h-11 flex-wrap items-center gap-x-3 text-2xl"><span className="tagno">{farmer.code}</span><span>{farmer.name}</span><button type="button" onClick={reset} className="link text-base">{t("change")}</button></p>
          </div>
        ) : (
          <div>
            <Field label={t("farmer")} hint={text && !matches.length ? t("farmer_none") : t("farmer_hint")}>{(p) => <input {...p} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" className="field text-xl" />}</Field>
            {matches.length > 0 && <ul className="mt-2 divide-y divide-line rounded-md border border-line bg-white">{matches.map((f) => (
              <li key={f.id}><button type="button" onClick={() => pick(f)} className="flex min-h-12 w-full items-center gap-3 px-3 text-left hover:bg-forest-light"><span className="tagno">{f.code}</span><span className="flex-1">{f.name}</span><LaneMark lane={laneFor(plots.filter((p) => p.farmer.id === f.id).map((p) => p.state)).lane} size="sm" /></button></li>
            ))}</ul>}
          </div>
        )}
        <Field label={t("weight_kg")}>{(p) => <input {...p} ref={weightBox} value={weight} onChange={(e) => setWeight(e.target.value.replace(/[^\d.,]/g, ""))} inputMode="decimal" autoComplete="off" required={!!farmer} className="field tagno text-3xl" />}</Field>
        {own.length > 1 && <fieldset className="md:col-span-2"><legend className="mb-2 text-sm font-medium">{t("from_plots")}</legend><div className="flex flex-wrap gap-x-6 gap-y-3">{own.map((p) => <Check key={p.id} checked={!off.includes(p.id)} onChange={(v) => setOff(v ? off.filter((x) => x !== p.id) : [...off, p.id])}><span className="inline-flex items-center gap-2">{p.label}<LaneMark lane={p.lane} size="sm" /></span></Check>)}</div></fieldset>}
        {verdict && (
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-ink/10 pt-4 md:col-span-2" aria-live="polite">
            <div className="flex min-w-[15rem] flex-1 items-start gap-4"><LaneMark lane={verdict.lane} size="lg" /><div><p className={clsx("text-xl font-semibold", LANE_TEXT[verdict.lane])}>{t(`lane_${verdict.lane}`)}</p>{verdict.reasons.map((r) => <p key={r}>{reason(r)}</p>)}</div></div>
            <Button type="submit" lane={verdict.lane} busy={save.isPending} disabled={!weight || !used.length !== !own.length} className="min-h-14 px-6 text-lg">{t(`pour_${verdict.lane}`)}</Button>
          </div>
        )}
      </div>
    </form>
  );
}

function Lanes({ lots, deliveries, plots }: { lots: LotView[]; deliveries: DeliveryView[]; plots: PlotView[] }) {
  const { t } = useT();
  return <div className="grid gap-4 lg:grid-cols-3">{(["A", "HOLD", "B"] as Lane[]).map((lane) => {
    const lot = lane === "HOLD" ? null : lots.find((l) => l.lane === lane && l.status === "open");
    const list = deliveries.filter((d) => (lane === "HOLD" ? d.lane === "HOLD" : lot && d.lotId === lot.id));
    const total = list.reduce((s, d) => s + d.kg, 0);
    return (
      <section key={lane} className="card flex flex-col overflow-hidden">
        <div className={clsx("h-2", LANE_BG[lane])} />
        <header className="flex items-start gap-3 p-4">
          <LaneMark lane={lane} />
          <div className="min-w-0 flex-1"><h2 className="text-xl leading-tight">{t(`lane_${lane}`)}</h2><p className="text-soft">{t(`lane_${lane}_sub`)}</p></div>
          <p className="tagno whitespace-nowrap text-2xl">{kg(total)}</p>
        </header>
        {lot && <p className="flex items-center justify-between gap-3 px-4 pb-3 text-sm"><span className="tagno">{lot.code}</span><Link href="/lots" className="link">{t("see_lot")}</Link></p>}
        {list.length === 0 ? <p className="border-t border-line p-4 text-soft">{t(lane === "HOLD" ? "hold_empty" : "lane_empty")}</p> : (
          <ul className="max-h-96 divide-y divide-line overflow-y-auto border-t border-line">{list.map((d) => <DeliveryRow key={d.id} d={d} plots={plots} />)}</ul>
        )}
      </section>
    );
  })}</div>;
}

function DeliveryRow({ d, plots }: { d: DeliveryView; plots: PlotView[] }) {
  const { t, reason } = useT(), fail = useFail();
  const [ask, setAsk] = useState(false);
  const behind = plots.filter((p) => d.registrationIds.length ? d.registrationIds.includes(p.id) : p.farmer.id === d.farmerId).filter((p) => p.lane === "HOLD");
  const to = d.now?.lane === "A" ? "A" : "B";
  const move = useAct((_: void) => api("POST", `/deliveries/${d.id}/move`, { to }), { onError: (e) => { setAsk(false); fail(e); }, onSuccess: () => setAsk(false) });
  return (
    <li className="px-4 py-3">
      <p className="flex items-baseline justify-between gap-3"><span><span className="tagno">{d.farmer.code}</span> <span className="text-soft">{d.farmer.name}</span></span><a href={`/r/${d.token}`} target="_blank" rel="noreferrer" className="whitespace-nowrap font-medium hover:underline">{kg(d.kg)}</a></p>
      {d.now && <>
        {d.now.reasons.map((r) => <p key={r} className="mt-1 text-soft">{reason(r)}</p>)}
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
          {to === "B" && d.now.lane === "HOLD" && behind.map((p) => <Link key={p.id} href={`/plots/${p.id}`} className="inline-flex min-h-11 items-center rounded-md bg-hold px-3 font-medium text-ink hover:bg-[#e2951a]">{p.label}</Link>)}
          {to === "A" ? <Button lane="A" onClick={() => setAsk(true)} className="w-full">{t("do_A")}</Button> : <button onClick={() => setAsk(true)} className="link min-h-11">{t("do_B")}</button>}
        </div>
      </>}
      {ask && <Dialog title={`D-${d.id}, ${d.farmer.code}, ${kg(d.kg)}`} onClose={() => setAsk(false)}>
        <div className="flex items-center gap-4"><LaneMark lane={to} size="lg" /><p className="text-lg">{t("move_confirm")}</p></div>
        <div className="mt-5 flex justify-end gap-2"><Button kind="quiet" onClick={() => setAsk(false)}>{t("cancel")}</Button><Button lane={to} busy={move.isPending} onClick={() => move.mutate()}>{t(`move_${to}`)}</Button></div>
      </Dialog>}
    </li>
  );
}
