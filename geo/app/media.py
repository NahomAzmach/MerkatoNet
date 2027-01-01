"""Photos and voice: read what a file can prove about itself, and make light copies."""
from __future__ import annotations

import base64
import datetime as dt
import io
import os
import subprocess
import tempfile
from functools import lru_cache
from pathlib import Path
from typing import Any

from PIL import ExifTags, Image, ImageOps

Image.MAX_IMAGE_PIXELS = 80_000_000
VOICES = {"am": "am", "om": "om", "en": "en"}
PROMPTS = Path(os.getenv("VOICE_PROMPTS_DIR", Path(__file__).parent.parent / "voice_prompts"))


class MediaError(ValueError):
    pass


def _deg(v: Any, ref: Any) -> float | None:
    try:
        d = float(v[0]) + float(v[1]) / 60 + float(v[2]) / 3600
    except (TypeError, ValueError, IndexError, ZeroDivisionError):
        return None
    return round(-d if str(ref).upper() in ("S", "W") else d, 6)


def inspect_photo(data: bytes, max_side: int = 1600) -> dict[str, Any]:
    try:
        img = Image.open(io.BytesIO(data))
        exif = img.getexif()
        upright = ImageOps.exif_transpose(img).convert("RGB")
    except Exception as e:
        raise MediaError("This is not a photo that can be opened.") from e
    sub, gps = exif.get_ifd(ExifTags.IFD.Exif), exif.get_ifd(ExifTags.IFD.GPSInfo)
    taken = sub.get(36867) or exif.get(306)
    try:
        taken_at = dt.datetime.strptime(str(taken).strip("\x00 "), "%Y:%m:%d %H:%M:%S").isoformat()
    except ValueError:
        taken_at = None
    lat, lon = _deg(gps.get(2), gps.get(1)), _deg(gps.get(4), gps.get(3))
    if lat is None or lon is None or (lat == 0 and lon == 0):
        lat = lon = None
    size = upright.size
    upright.thumbnail((max_side, max_side))
    buf = io.BytesIO()
    upright.save(buf, "JPEG", quality=80)  # no EXIF is copied into the light version
    return {"taken_at": taken_at, "lat": lat, "lon": lon, "width": size[0], "height": size[1],
            "jpeg": base64.b64encode(buf.getvalue()).decode()}


def _ffmpeg(args: list[str], data: bytes) -> bytes:
    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp) / "in"
        src.write_bytes(data)
        r = subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-protocol_whitelist", "file,pipe", "-i", str(src), *args, "pipe:1"],
                           capture_output=True, timeout=120)
    if r.returncode or not r.stdout:
        raise MediaError("This audio could not be read.")
    return r.stdout


@lru_cache(maxsize=256)
def speak(text: str, lang: str) -> bytes:
    """Spoken prompt as OGG/Opus, the format chat apps play as a voice note.

    eSpeak NG covers both Amharic and Afaan Oromo offline. It sounds synthetic; drop a human
    recording in voice_prompts/<lang>/<name>.ogg to replace a fixed prompt.
    """
    import soundfile

    r = subprocess.run(["espeak-ng", "-v", VOICES[lang], "-s", "135", "--stdin", "--stdout"],
                       input=text.encode(), capture_output=True, timeout=30)
    if r.returncode or len(r.stdout) < 100:
        raise MediaError("Speech is not available on this server.")
    # eSpeak writes an unknown length into the WAV header when streaming.
    import numpy as np

    pcm = np.frombuffer(r.stdout[44:len(r.stdout) - (len(r.stdout) - 44) % 2], dtype="<i2")
    up = np.interp(np.linspace(0, len(pcm) - 1, int(len(pcm) * 24000 / 22050)), np.arange(len(pcm)), pcm / 32768)
    buf = io.BytesIO()
    soundfile.write(buf, up.astype("f4"), 24000, format="OGG", subtype="OPUS")
    return buf.getvalue()


def prompt(name: str, text: str, lang: str) -> bytes:
    if lang not in VOICES:
        raise MediaError("Unknown language.")
    recorded = PROMPTS / lang / f"{name}.ogg"
    if name.replace("_", "").isalnum() and recorded.is_file():
        return recorded.read_bytes()
    return speak(text, lang)


# ------------------------------------------------------------------ optional speech recognition

ASR_MODEL = os.getenv("ASR_MODEL", "")
MMS_LANG = {"am": "amh", "om": "orm", "en": "eng"}


def asr_available() -> bool:
    if not ASR_MODEL:
        return False
    try:
        import torch  # noqa: F401
        import transformers  # noqa: F401
    except ImportError:
        return False
    return True


@lru_cache(maxsize=3)
def _asr(lang: str) -> Any:
    from transformers import pipeline

    if "mms" in ASR_MODEL:
        return pipeline("automatic-speech-recognition", model=ASR_MODEL,
                        model_kwargs={"target_lang": MMS_LANG[lang], "ignore_mismatched_sizes": True})
    return pipeline("automatic-speech-recognition", model=ASR_MODEL)


def transcribe(data: bytes, lang: str) -> str:
    import numpy as np

    pcm = np.frombuffer(_ffmpeg(["-ac", "1", "-ar", "16000", "-af", "highpass=f=80,afftdn", "-f", "s16le"], data), "<i2")
    pipe = _asr(lang)
    if hasattr(pipe.tokenizer, "set_target_lang"):
        pipe.tokenizer.set_target_lang(MMS_LANG[lang])
    return pipe({"raw": pcm.astype("f4") / 32768, "sampling_rate": 16000}, chunk_length_s=20)["text"].strip()
