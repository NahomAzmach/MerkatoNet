from __future__ import annotations

import json
import os
import shutil
from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel

from . import media, normalize, satellite, screening

app = FastAPI(title="MerkatoNet geo service", docs_url="/docs")
MAX_UPLOAD = 10 * 1024 * 1024  # Whisp's own limit for one job


class PlotIn(BaseModel):
    hash: str
    geometry: dict[str, Any]
    area_ha: float | None = None
    label: str | None = None
    lane: str | None = None


class PlotsIn(BaseModel):
    plots: list[PlotIn]


class MapIn(PlotsIn):
    title: str
    labels: dict[str, str] = {}


class SpeakIn(BaseModel):
    name: str
    text: str
    lang: str


async def _bytes(file: UploadFile, limit: int = MAX_UPLOAD) -> bytes:
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, {"code": "too_large", "message": f"The file is over {limit // 1048576} MB."})
    return data


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "ok": True, "engine": "whisp" if os.getenv("WHISP_API_KEY", "").strip() else "local",
        "speech_out": shutil.which("espeak-ng") is not None, "speech_in": media.asr_available(),
    }


@app.post("/normalize")
async def normalize_file(file: UploadFile = File(...), utm_zone: int | None = Form(None), existing: str = Form("[]")) -> Any:
    data = await _bytes(file)
    if utm_zone is not None and utm_zone not in (36, 37, 38):
        raise HTTPException(422, {"code": "utm_zone_required", "message": "Choose zone 36, 37 or 38."})
    from starlette.concurrency import run_in_threadpool

    try:
        return await run_in_threadpool(normalize.normalize, data, file.filename or "", utm_zone, json.loads(existing))
    except normalize.IntakeError as e:
        return JSONResponse({"detail": {"code": e.code, "message": str(e)}}, 422)


@app.post("/screen")
def screen(body: PlotsIn) -> Any:
    try:
        return screening.screen([p.model_dump() for p in body.plots])
    except screening.ScreeningError as e:
        raise HTTPException(502, {"code": "screening_failed", "message": str(e)}) from e


@app.post("/imagery")
def imagery(plot: PlotIn) -> Any:
    try:
        return satellite.before_after(plot.geometry, plot.area_ha)
    except Exception as e:
        raise HTTPException(502, {"code": "imagery_failed", "message": f"Satellite archive error: {type(e).__name__}"}) from e


@app.post("/map")
def map_summary(body: MapIn) -> Response:
    if not body.plots:
        raise HTTPException(422, {"code": "no_plots", "message": "There are no plots to draw."})
    return Response(satellite.map_summary([p.model_dump() for p in body.plots], body.labels, body.title), media_type="image/png")


@app.post("/photo")
async def photo(file: UploadFile = File(...)) -> Any:
    from starlette.concurrency import run_in_threadpool

    data = await _bytes(file, 20 * 1024 * 1024)
    try:
        return await run_in_threadpool(media.inspect_photo, data)
    except media.MediaError as e:
        raise HTTPException(422, {"code": "bad_photo", "message": str(e)}) from e


@app.post("/speak")
def speak(body: SpeakIn) -> Response:
    try:
        return Response(media.prompt(body.name, body.text[:1500], body.lang), media_type="audio/ogg")
    except (media.MediaError, FileNotFoundError) as e:
        raise HTTPException(503, {"code": "speech_unavailable", "message": str(e)}) from e


@app.post("/transcribe")
async def transcribe(file: UploadFile = File(...), lang: str = Form(...)) -> Any:
    from starlette.concurrency import run_in_threadpool

    if lang not in media.VOICES:
        raise HTTPException(422, {"code": "bad_lang", "message": "Unknown language."})
    if not media.asr_available():
        raise HTTPException(501, {"code": "asr_off", "message": "Speech recognition is not installed."})
    try:
        return {"text": await run_in_threadpool(media.transcribe, await _bytes(file, 20 * 1024 * 1024), lang), "model": media.ASR_MODEL}
    except media.MediaError as e:
        raise HTTPException(422, {"code": "bad_audio", "message": str(e)}) from e
