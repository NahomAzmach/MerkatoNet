"""Deforestation pre-screening: FAO Whisp when a key is configured, otherwise a local pre-screen.

Both end in Whisp's vocabulary (low / high / more_info_needed) for perennial crops, which is
the `risk_pcrop` column. The engine that produced a result always travels with it.
"""
from __future__ import annotations

import os
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import httpx

from . import satellite

WHISP_URL = os.getenv("WHISP_API_URL", "https://whisp.openforis.org/api").rstrip("/")
WHISP_BATCH = 1000
RUNNING = {"analysis_queued", "analysis_processing"}
LEVELS = {"low", "high", "more_info_needed"}


class ScreeningError(RuntimeError):
    pass


def perennial_risk(treecover: bool, commodities: bool, before: bool, after: bool) -> str:
    """Whisp's published perennial-crop decision tree (version of December 2026)."""
    if not treecover or commodities:
        return "low"
    if before:
        return "more_info_needed" if after else "low"
    return "high" if after else "more_info_needed"


def local_risk(stats: dict[str, float]) -> dict[str, Any]:
    """Same tree, fewer maps. Because fewer maps can miss things, recent loss never ends in `low`."""
    tree = stats["ESA_WorldCover_2020_tree_pct"] > 10 or stats["Hansen_tree_2020_pct"] > 10
    crop = stats["ESA_WorldCover_2020_cropland_pct"] > 50
    before = stats["Hansen_loss_2001_2020_pct"] > 50
    after = stats["Hansen_loss_after_2020_pct"] > 10
    risk = perennial_risk(tree, crop, before, after)
    if after and risk == "low":
        risk = "more_info_needed"
    yn = lambda v: "yes" if v else "no"  # noqa: E731
    return {
        "risk": risk,
        "indicators": {
            "Ind_01_treecover": yn(tree), "Ind_02_commodities": yn(crop),
            "Ind_03_disturbance_before_2020": yn(before), "Ind_04_disturbance_after_2020": yn(after),
        },
    }


def screen_local(plots: list[dict[str, Any]]) -> list[dict[str, Any]]:
    def one(p: dict[str, Any]) -> dict[str, Any]:
        try:
            stats = satellite.land_cover_stats(p["geometry"], p.get("area_ha"))
        except Exception as e:
            return {"hash": p["hash"], "error": f"Satellite maps could not be read: {type(e).__name__}"}
        return {
            "hash": p["hash"], **local_risk(stats), "stats": stats, "engine": "local",
            "engine_version": f"merkatonet-local-1 (ESA WorldCover 2020 v100, Hansen {satellite.HANSEN_VERSION})",
        }

    with ThreadPoolExecutor(6) as pool:
        return list(pool.map(one, plots))


def _whisp_call(client: httpx.Client, method: str, path: str, **kw: Any) -> dict[str, Any]:
    for attempt in range(4):
        try:
            r = client.request(method, f"{WHISP_URL}{path}", **kw)
        except httpx.TransportError as e:
            # Resending a submit could start the job twice, so only reads are retried.
            if method == "POST" or attempt == 3:
                raise ScreeningError("Whisp could not be reached.") from e
            time.sleep(2 ** attempt)
            continue
        if r.status_code == 429 and attempt < 3:
            time.sleep(min(int(r.headers.get("retry-after", "0") or 0) or 5 * (attempt + 1), 60))
            continue
        try:
            body = r.json()
        except ValueError as e:
            raise ScreeningError(f"Whisp answered with HTTP {r.status_code}.") from e
        if r.status_code >= 400:
            raise ScreeningError(f"Whisp: {body.get('message') or r.status_code}")
        return body
    raise ScreeningError("Whisp is busy. Try again later.")


def screen_whisp(plots: list[dict[str, Any]], api_key: str, timeout: float = 1800, poll: float = 4) -> list[dict[str, Any]]:
    """Submit one async job per batch. Only shapes and hashes are sent: no names, no farmer codes."""
    out: list[dict[str, Any]] = []
    with httpx.Client(headers={"X-API-KEY": api_key}, timeout=60, follow_redirects=True) as client:
        for i in range(0, len(plots), WHISP_BATCH):
            batch = plots[i:i + WHISP_BATCH]
            body = _whisp_call(client, "POST", "/submit/geojson", json={
                "type": "FeatureCollection",
                "features": [{"type": "Feature", "properties": {"plot_ref": p["hash"]}, "geometry": p["geometry"]} for p in batch],
                "analysisOptions": {"externalIdColumn": "plot_ref", "unitType": "ha", "async": True},
            })
            deadline = time.monotonic() + timeout
            token = (body.get("data") or {}).get("token")
            while body.get("code") in RUNNING:
                if not token or time.monotonic() > deadline:
                    raise ScreeningError("Whisp did not finish in time.")
                time.sleep(poll)
                body = _whisp_call(client, "GET", f"/status/{token}")
            if body.get("code") != "analysis_completed":
                raise ScreeningError(f"Whisp: {body.get('message') or body.get('code')}")
            out += _whisp_results(batch, body.get("data") or {}, token)
    return out


def _whisp_results(batch: list[dict[str, Any]], fc: dict[str, Any], token: str | None) -> list[dict[str, Any]]:
    by_hash: dict[str, dict[str, Any]] = {}
    for f in fc.get("features") or []:
        props = f.get("properties") or {}
        ref = props.get("external_id") or props.get("plot_ref")
        if ref:
            by_hash[str(ref)] = props
    results = []
    for p in batch:
        props = by_hash.get(p["hash"])
        risk = str((props or {}).get("risk_pcrop", "")).lower().replace(" ", "_")
        if not props or risk not in LEVELS:
            results.append({"hash": p["hash"], "error": "Whisp returned no result for this plot."})
            continue
        meta = props.get("whisp_processing_metadata") or {}
        results.append({
            "hash": p["hash"], "risk": risk, "engine": "whisp", "token": token,
            "engine_version": f"FAO Whisp {meta.get('whisp_version', '')}".strip() if isinstance(meta, dict) else "FAO Whisp",
            "indicators": {k: v for k, v in props.items() if k.startswith("Ind_0") and k[4:6] in ("01", "02", "03", "04")},
            "stats": {k: v for k, v in props.items()
                      if isinstance(v, (int, float, str, bool)) and k not in ("external_id", "plot_ref") and not k.startswith("Ind_")},
        })
    return results


def check_location(plot: dict[str, Any], result: dict[str, Any]) -> dict[str, Any]:
    """A town has no forest to lose, so a pin dropped at the office instead of the farm screens as `low`.

    Forest maps can't see that mistake. Where the 2020 map shows buildings or water, a person looks first.
    """
    if result.get("risk") != "low":
        return result
    stats = result.get("stats") or {}
    share = stats.get("ESA_WorldCover_2020_built_or_water_pct")
    if share is None:
        try:
            share = satellite.land_cover_stats(plot["geometry"], plot.get("area_ha"))["ESA_WorldCover_2020_built_or_water_pct"]
        except Exception:
            return {**result, "indicators": {**result.get("indicators", {}), "Location_check": "not done"}}
    if share <= 50:
        return result
    return {**result, "risk": "more_info_needed", "stats": {**stats, "ESA_WorldCover_2020_built_or_water_pct": share},
            "indicators": {**result.get("indicators", {}), "Location_check": "buildings or water"}}


def screen(plots: list[dict[str, Any]]) -> dict[str, Any]:
    key = os.getenv("WHISP_API_KEY", "").strip()
    engine, results = ("whisp", screen_whisp(plots, key)) if key else ("local", screen_local(plots))
    by_hash = {p["hash"]: p for p in plots}
    with ThreadPoolExecutor(6) as pool:
        return {"engine": engine, "results": list(pool.map(lambda r: check_location(by_hash[r["hash"]], r), results))}
