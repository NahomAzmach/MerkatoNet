import clsx from "clsx";
import { MapPin, Mic, Paperclip, Send, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, formData, queryClient, useGet, type Status } from "../api";
import { clock, position, useRecorder } from "../device";
import { useT } from "../lang";
import { PinMap } from "../map";
import { Button, Dialog, useFail, useToast } from "../ui";

interface Out { text: string; buttons?: { label: string; data: string }[][]; image?: string; audio?: string; askLocation?: boolean }
type Msg = Out & { id: number; mine?: boolean };
let log: Msg[] = []; // kept while moving between pages, gone on reload: the server remembers the step

/** The Telegram conversation in the browser, for stations without the bot or for practice. */
export function Copilot() {
  const { t, lang } = useT(), fail = useFail(), toast = useToast();
  const [msgs, setMsgs] = useState<Msg[]>(log), [text, setText] = useState(""), [busy, setBusy] = useState(false), [pin, setPin] = useState(false);
  const status = useGet<Status>("/status").data;
  const end = useRef<HTMLDivElement>(null), file = useRef<HTMLInputElement>(null), started = useRef(false);
  const add = (m: Omit<Msg, "id">[]) => { log = [...log, ...m.map((x, i) => ({ ...x, id: log.length + i }))]; setMsgs(log); };
  const send = async (body: Record<string, string | Blob>, mine?: Omit<Msg, "id">) => {
    if (busy) return;
    setBusy(true);
    if (mine) add([{ ...mine, mine: true }]);
    try { add(await api<Out[]>("POST", "/chat", formData(body))); void queryClient.invalidateQueries(); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const rec = useRecorder((b) => void send({ file: b, kind: "voice" }, { text: t("chat_voice"), audio: URL.createObjectURL(b) }));
  // The bot keeps its own language per chat; here it follows the page.
  useEffect(() => { if (!started.current) { started.current = true; if (!log.length) void send({ data: `lang:${lang}` }); } }, []);
  const spoken = useRef(lang);
  useEffect(() => { if (spoken.current !== lang) { spoken.current = lang; void send({ data: `lang:${lang}` }); } }, [lang]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs, busy]);
  const last = msgs.at(-1);
  const place = (p: [number, number]) => { setPin(false); void send({ lon: String(p[0]), lat: String(p[1]) }, { text: `${t("chat_pin")}: ${p[1].toFixed(5)}, ${p[0].toFixed(5)}` }); };
  return (
    <div className="mx-auto flex h-[calc(100dvh-11.5rem)] max-w-3xl flex-col lg:h-[calc(100dvh-5.5rem)]">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h1 className="text-2xl">{t("nav_chat")}</h1>{status?.telegram && <p className="text-soft">{t("chat_same")}: <a className="link" href={`https://t.me/${status.telegram}`}>@{status.telegram}</a></p>}</div>
      <div role="log" aria-live="polite" className="flex-1 space-y-3 overflow-y-auto rounded-lg border border-line bg-white p-3 sm:p-5">
        {msgs.map((m, i) => (
          <div key={m.id} className={clsx("max-w-[92%] sm:max-w-[80%]", m.mine && "ml-auto w-fit")}>
            <div className={clsx("overflow-hidden rounded-lg", m.mine ? "bg-forest text-white" : "bg-mist")}>
              {m.image && <img src={m.image} alt="" className="max-h-72 w-full object-contain" />}
              {m.text && <p className="whitespace-pre-wrap break-words px-4 py-3">{m.text}</p>}
              {m.audio && <audio controls src={m.audio} className="w-72 max-w-full px-2 pb-2" />}
            </div>
            {m.buttons && <div className="mt-2 space-y-2">{m.buttons.map((row, r) => <div key={r} className="flex flex-wrap gap-2">{row.map((b) => <Button key={b.data + b.label} kind="secondary" disabled={busy || i < msgs.findLastIndex((x) => x.mine)} onClick={() => void send({ data: b.data }, { text: b.label })} className="flex-1 whitespace-normal text-left">{b.label}</Button>)}</div>)}</div>}
          </div>
        ))}
        {busy && <p role="status" className="text-soft">…</p>}
        <div ref={end} />
      </div>
      {last?.askLocation && !last.mine && <div className="mt-3 flex flex-wrap gap-2"><Button onClick={() => position().then(place, () => toast(t("gps_failed"), true))}><MapPin className="h-5 w-5" />{t("use_gps")}</Button><Button kind="secondary" onClick={() => setPin(true)}>{t("chat_pick")}</Button></div>}
      <form className="mt-3 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); const s = text.trim(); if (s) { setText(""); void send({ text: s }, { text: s }); } }}>
        <input ref={file} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void send({ file: f, kind: f.type.startsWith("image/") ? "photo" : f.type.startsWith("audio/") ? "voice" : "file" }, f.type.startsWith("image/") ? { text: "", image: URL.createObjectURL(f) } : { text: f.name }); }} />
        <Button kind="secondary" className="!px-3" aria-label={t("chat_attach")} onClick={() => file.current!.click()}><Paperclip className="h-5 w-5" /></Button>
        {rec.recording ? <Button kind="danger" onClick={rec.stop} className="flex-1"><Square className="h-4 w-4" fill="currentColor" />{t("stop")} {clock(rec.seconds!)}</Button>
          : <><input aria-label={t("chat_hint")} placeholder={t("chat_hint")} value={text} onChange={(e) => setText(e.target.value)} className="field min-w-0 flex-1" />
            {text ? <Button type="submit" className="!px-3" aria-label={t("chat_send")}><Send className="h-5 w-5" /></Button> : <Button kind="secondary" className="!px-3" aria-label={t("record")} onClick={() => rec.start().catch(() => toast(t("mic_failed"), true))}><Mic className="h-5 w-5" /></Button>}</>}
      </form>
      {pin && <Dialog wide title={t("chat_pick")} onClose={() => setPin(false)}><PinMap pins={[]} onPin={place} className="h-[60dvh] rounded-lg" /></Dialog>}
    </div>
  );
}
