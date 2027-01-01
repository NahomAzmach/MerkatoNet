import { useEffect, useRef, useState } from "react";

export const position = () => new Promise<[number, number]>((ok, fail) =>
  navigator.geolocation
    ? navigator.geolocation.getCurrentPosition((p) => ok([p.coords.longitude, p.coords.latitude]), fail, { enableHighAccuracy: true, timeout: 20_000 })
    : fail(new Error("no geolocation")));

/** Hold-free recording: one tap starts, one tap stops. */
export function useRecorder(onDone: (b: Blob) => void) {
  const [seconds, setSeconds] = useState<number | null>(null);
  const rec = useRef<MediaRecorder>();
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (seconds === null) return;
    if (seconds >= 180) return rec.current?.stop();
    const id = setTimeout(() => setSeconds(seconds + 1), 1000);
    return () => clearTimeout(id);
  }, [seconds]);
  useEffect(() => () => { if (rec.current?.state === "recording") { rec.current.onstop = null; rec.current.stop(); rec.current.stream.getTracks().forEach((t) => t.stop()); } }, []);
  const start = async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = ["audio/ogg;codecs=opus", "audio/webm;codecs=opus", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported(m));
    const r = (rec.current = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 24_000 }));
    const parts: Blob[] = [];
    r.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    r.onstop = () => { stream.getTracks().forEach((t) => t.stop()); setSeconds(null); done.current(new Blob(parts, { type: r.mimeType })); };
    r.start();
    setSeconds(0);
  };
  return { seconds, recording: seconds !== null, start, stop: () => rec.current?.stop() };
}
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
