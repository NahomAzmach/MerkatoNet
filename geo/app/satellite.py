"""Real satellite evidence from public, keyless archives.

* Sentinel-2 L2A (Copernicus / Element84 on AWS): what the plot looked like around the
  31 December 2020 cut-off and now, plus the change in canopy greenness (NDVI) measured
  against the land right around it, so a dry year isn't mistaken for thinning.
* ESA WorldCover 2020 and Hansen/UMD Global Forest Change: inputs for the local pre-screen.
"""
from __future__ import annotations

import base64
import datetime as dt
import io
import math
import os
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from typing import Any
from xml.etree import ElementTree

import httpx
import mgrs
import numpy as np
import rasterio
from PIL import Image, ImageDraw, ImageFont
from pyproj import Transformer
from rasterio.features import geometry_mask
from rasterio.windows import Window, from_bounds
from shapely.geometry import mapping, shape
from shapely.ops import transform as shapely_transform

GDAL_ENV = dict(
    GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", VSI_CACHE=True, GDAL_HTTP_MERGE_CONSECUTIVE_RANGES="YES",
    GDAL_HTTP_MAX_RETRY=3, GDAL_HTTP_RETRY_DELAY=1, GDAL_HTTP_TIMEOUT=40, CPL_VSIL_CURL_CACHE_SIZE=100_000_000,
)
S2_BUCKET = os.getenv("S2_BUCKET_URL", "https://sentinel-cogs.s3.us-west-2.amazonaws.com")
WORLDCOVER = os.getenv("WORLDCOVER_URL", "https://esa-worldcover.s3.eu-central-1.amazonaws.com")
HANSEN = os.getenv("HANSEN_URL", "https://storage.googleapis.com/earthenginepartners-hansen")
HANSEN_VERSION = os.getenv("HANSEN_VERSION", "GFC-2025-v1.13")

# Scene classes that mean we are looking at the ground: vegetation, bare soil, unclassified.
SCL_CLEAR = (4, 5, 7)


def canopy_signal(change: float, relative: float) -> str:
    """Thinning shows as a drop the surroundings don't share. A very large drop counts on its own,
    because the neighbours may have been cleared at the same time."""
    return "possible_thinning" if (change < -0.05 and relative < -0.05) or change < -0.2 else "stable"


def metric(geom: dict[str, Any], area_ha: float | None = None) -> tuple[Any, int]:
    """Plot footprint in UTM metres. A point stands for a circle of its declared area (or 0.25 ha)."""
    g = shape(geom)
    c = g.centroid
    epsg = 32600 + int((c.x + 180) // 6) + 1
    to_utm = Transformer.from_crs(4326, epsg, always_xy=True).transform
    u = shapely_transform(to_utm, g)
    if u.geom_type == "Point":
        u = u.buffer(math.sqrt((area_ha or 0.25) * 10_000 / math.pi))
    return u, epsg


def footprint(geom: dict[str, Any], area_ha: float | None = None) -> Any:
    u, epsg = metric(geom, area_ha)
    return shapely_transform(Transformer.from_crs(epsg, 4326, always_xy=True).transform, u)


# ------------------------------------------------------------------ 2020 land cover / loss

def _tile_name(lon: float, lat: float, step: int) -> tuple[int, int]:
    return int(math.floor(lon / step) * step), int(math.floor(lat / step) * step)


def _masked_values(url: str, geom: Any) -> np.ndarray:
    with rasterio.Env(**GDAL_ENV), rasterio.open(url) as d:
        w = from_bounds(*geom.bounds, transform=d.transform)
        col, row = math.floor(w.col_off), math.floor(w.row_off)
        win = Window(col, row, max(1, math.ceil(w.col_off + w.width) - col), max(1, math.ceil(w.row_off + w.height) - row))
        data = d.read(1, window=win, boundless=True, fill_value=0)
        mask = geometry_mask([mapping(geom)], data.shape, d.window_transform(win), invert=True)
        if not mask.any():  # smaller than one pixel
            mask = geometry_mask([mapping(geom)], data.shape, d.window_transform(win), all_touched=True, invert=True)
        return data[mask]


def land_cover_stats(geom: dict[str, Any], area_ha: float | None) -> dict[str, float]:
    """Share (%) of the plot in each class that the perennial-crop decision tree needs."""
    fp = footprint(geom, area_ha)
    c = fp.centroid
    lon3, lat3 = _tile_name(c.x, c.y, 3)
    lon10, lat10 = _tile_name(c.x, c.y, 10)
    wc_url = (f"{WORLDCOVER}/v100/2020/map/ESA_WorldCover_10m_2020_v100_"
              f"N{lat3:02d}E{lon3:03d}_Map.tif")
    h = f"{HANSEN}/{HANSEN_VERSION}/Hansen_{HANSEN_VERSION}"
    tile = f"{lat10 + 10:02d}N_{lon10:03d}E"  # named by top-left corner
    with ThreadPoolExecutor(3) as pool:
        wc, loss, tc = pool.map(
            lambda u: _masked_values(u, fp),
            (wc_url, f"{h}_lossyear_{tile}.tif", f"{h}_treecover2000_{tile}.tif"),
        )

    def pct(m: np.ndarray) -> float:
        return round(float(m.mean() * 100), 1) if m.size else 0.0

    return {
        "ESA_WorldCover_2020_tree_pct": pct(wc == 10),
        "ESA_WorldCover_2020_cropland_pct": pct(wc == 40),
        "ESA_WorldCover_2020_built_or_water_pct": pct((wc == 50) | (wc == 80)),
        "Hansen_tree_2020_pct": pct((tc >= 10) & ~((loss >= 1) & (loss <= 20))),
        "Hansen_loss_2001_2020_pct": pct((loss >= 1) & (loss <= 20)),
        "Hansen_loss_after_2020_pct": pct(loss >= 21),
        "Hansen_latest_loss_year": 2000 + int(loss.max()) if (loss > 0).any() else 0,
    }


# ------------------------------------------------------------------ Sentinel-2 before / after

def _mgrs_path(lon: float, lat: float) -> str:
    sq = mgrs.MGRS().toMGRS(lat, lon, MGRSPrecision=0)
    return f"{int(sq[:-3])}/{sq[-3]}/{sq[-2:]}"


@lru_cache(maxsize=512)
def _list_scenes(path: str, year: int, month: int, _day: str) -> tuple[str, ...]:
    r = httpx.get(S2_BUCKET, timeout=30, params={
        "list-type": "2", "delimiter": "/", "prefix": f"sentinel-s2-l2a-cogs/{path}/{year}/{month}/"})
    r.raise_for_status()
    ns = "{http://s3.amazonaws.com/doc/2006-03-01/}"
    return tuple(e.text or "" for e in ElementTree.fromstring(r.content).iter(f"{ns}Prefix"))[1:]


@lru_cache(maxsize=4096)
def _scene_meta(prefix: str) -> dict[str, Any] | None:
    name = prefix.rstrip("/").split("/")[-1]
    r = httpx.get(f"{S2_BUCKET}/{prefix}{name}.json", timeout=30)
    if r.status_code != 200:
        return None
    p = r.json()["properties"]
    return {
        "id": name, "prefix": prefix, "date": name.split("_")[2], "cloud": p.get("eo:cloud_cover", 100),
        # Since January 2022 ESA adds 1000 to reflectance; the archive says whether it was removed.
        "offset": 0 if p.get("earthsearch:boa_offset_applied", False)
        or float(p.get("s2:processing_baseline", "0") or 0) < 4 else 1000,
    }


def _candidates(path: str, months: list[tuple[int, int]]) -> list[dict[str, Any]]:
    today = dt.date.today().isoformat()
    with ThreadPoolExecutor(8) as pool:
        listed = [p for ps in pool.map(lambda m: _list_scenes(path, m[0], m[1], today), months) for p in ps]
        metas = [m for m in pool.map(_scene_meta, listed) if m]
    best: dict[str, dict] = {}  # reprocessed scenes appear twice for a date; keep the newest processing
    for m in sorted(metas, key=lambda m: m["id"]):
        best[m["date"] + m["id"][:3]] = m
    return sorted(best.values(), key=lambda m: m["cloud"])


def _read(scene: dict[str, Any], band: str, bounds: tuple, size: int, resample: Any = None) -> np.ndarray:
    from rasterio.enums import Resampling

    with rasterio.open(f"{S2_BUCKET}/{scene['prefix']}{band}.tif") as d:
        out = (3, size, size) if band == "TCI" else (size, size)
        return d.read(indexes=None if band == "TCI" else 1, window=from_bounds(*bounds, transform=d.transform),
                      out_shape=out, boundless=True, fill_value=0, resampling=resample or Resampling.nearest)


def _epoch(path: str, months: list[tuple[int, int]], plot: Any, epsg: int, half: float, want: int = 3,
           tries: int = 10) -> dict[str, Any] | None:
    """Up to `want` scenes that are clear over this plot, the clearest first."""
    c = plot.centroid
    bounds = (c.x - half, c.y - half, c.x + half, c.y + half)
    n = int(half * 2 / 10)
    transform = rasterio.transform.from_bounds(*bounds, n, n)
    inside = geometry_mask([mapping(plot)], (n, n), transform, all_touched=plot.area < 2000, invert=True)
    if not inside.any():
        inside = geometry_mask([mapping(plot)], (n, n), transform, all_touched=True, invert=True)
    around = geometry_mask([mapping(plot.buffer(30))], (n, n), transform, all_touched=True)

    def load(scene: dict[str, Any]) -> dict[str, Any] | None:
        with rasterio.Env(**GDAL_ENV):
            try:
                scl = _read(scene, "SCL", bounds, n)
                clear = np.isin(scl, SCL_CLEAR)
                if clear[inside].mean() < 0.9 or clear[around].mean() < 0.5:
                    return None
                red = _read(scene, "B04", bounds, n).astype("f4") - scene["offset"]
                nir = _read(scene, "B08", bounds, n).astype("f4") - scene["offset"]
            except rasterio.errors.RasterioError:
                return None
        ndvi = (nir - red) / np.maximum(nir + red, 1)
        return {"scene": scene, "plot": float(np.median(ndvi[inside & clear])),
                "ring": float(np.median(ndvi[around & clear])), "clear": float(clear.mean())}

    found: list[dict[str, Any]] = []
    scenes = [s for s in _candidates(path, months) if s["cloud"] < 85][:tries]
    with ThreadPoolExecutor(5) as pool:
        for i in range(0, len(scenes), 5):
            found += [r for r in pool.map(load, scenes[i:i + 5]) if r]
            if len(found) >= want:
                break
    if not found:
        return None
    found.sort(key=lambda r: -r["clear"])
    found = found[:want]
    with rasterio.Env(**GDAL_ENV):
        from rasterio.enums import Resampling

        rgb = _read(found[0]["scene"], "TCI", bounds, 480, Resampling.bilinear)
    return {
        "rgb": np.moveaxis(rgb, 0, -1), "date": found[0]["scene"]["date"], "scene": found[0]["scene"]["id"],
        "dates": [f["scene"]["date"] for f in found], "bounds": bounds,
        "ndvi_plot": float(np.median([f["plot"] for f in found])),
        "ndvi_ring": float(np.median([f["ring"] for f in found])),
    }


def season_months(today: dt.date) -> tuple[list[tuple[int, int]], list[tuple[int, int]]]:
    """Compare like with like: the same months in 2020 and in the latest year that has them.

    November and December are used first: they end at the cut-off date and follow the rains.
    """
    year = today.year if today.month == 12 and today.day > 15 else today.year - 1
    return [(2020, m) for m in (11, 12)], [(year, m) for m in (11, 12)]


def _fmt(d: str) -> str:
    return dt.datetime.strptime(d, "%Y%m%d").strftime("%d %b %Y")


def _stretch(a: np.ndarray, ref: tuple[float, float]) -> np.ndarray:
    lo, hi = ref
    return np.clip((a.astype("f4") - lo) / max(hi - lo, 1) * 235 + 10, 0, 255).astype("u1")


def _panel(ep: dict[str, Any], plot: Any, label: str) -> Image.Image:
    valid = ep["rgb"][ep["rgb"].max(axis=-1) > 0]
    ref = tuple(np.percentile(valid, (1, 99))) if valid.size else (0, 255)
    img = Image.fromarray(_stretch(ep["rgb"], ref))
    d = ImageDraw.Draw(img)
    x0, y0, x1, y1 = ep["bounds"]
    s = img.width / (x1 - x0)
    pts = [((x - x0) * s, (y1 - y) * s) for x, y in plot.exterior.coords]
    d.line(pts, fill=(0, 0, 0), width=5, joint="curve")
    d.line(pts, fill=(255, 214, 10), width=3, joint="curve")
    d.rectangle((0, 0, img.width, 34), fill=(12, 26, 20))
    d.text((12, 8), label, font=ImageFont.load_default(17), fill=(255, 255, 255))
    bar = 100 * s
    d.rectangle((12, img.height - 20, 12 + bar, img.height - 15), fill=(255, 255, 255))
    d.text((18 + bar, img.height - 27), "100 m", font=ImageFont.load_default(14), fill=(255, 255, 255))
    return img


def before_after(geom: dict[str, Any], area_ha: float | None, today: dt.date | None = None) -> dict[str, Any]:
    plot, epsg = metric(geom, area_ha)
    ll = shape(geom).centroid
    path = _mgrs_path(ll.x, ll.y)
    minx, miny, maxx, maxy = plot.bounds
    half = min(max(250.0, math.ceil(max(maxx - minx, maxy - miny) * 1.3 / 20) * 10), 2000.0)
    base_m, now_m = season_months(today or dt.date.today())
    # Widen month by month only if the first window is cloudy; always the same months on both sides.
    for extra in ([], [10], [1, 2]):
        b = base_m + [(2020, m) for m in extra]
        n = now_m + [(now_m[0][0], m) for m in extra]
        before, after = _epoch(path, b, plot, epsg, half), _epoch(path, n, plot, epsg, half)
        if before and after:
            break
    if not before or not after:
        return {"status": "no_clear_scene", "mgrs": path.replace("/", "")}
    change = after["ndvi_plot"] - before["ndvi_plot"]
    relative = change - (after["ndvi_ring"] - before["ndvi_ring"])
    left, right = _panel(before, plot, f"Before cut-off: {_fmt(before['date'])}"), _panel(after, plot, f"Now: {_fmt(after['date'])}")
    sheet = Image.new("RGB", (left.width * 2 + 8, left.height), (255, 255, 255))
    sheet.paste(left, (0, 0))
    sheet.paste(right, (left.width + 8, 0))
    buf = io.BytesIO()
    sheet.save(buf, "JPEG", quality=86)
    return {
        "status": "ok", "mgrs": path.replace("/", ""), "before_date": before["date"], "after_date": after["date"],
        "before_scene": before["scene"], "after_scene": after["scene"],
        "before_dates": before["dates"], "after_dates": after["dates"],
        "ndvi_before": round(before["ndvi_plot"], 3), "ndvi_after": round(after["ndvi_plot"], 3),
        "ndvi_surroundings_change": round(after["ndvi_ring"] - before["ndvi_ring"], 3),
        "ndvi_change": round(change, 3), "ndvi_relative_change": round(relative, 3),
        "canopy_signal": canopy_signal(change, relative),
        "jpeg": base64.b64encode(buf.getvalue()).decode(),
        "source": "Contains modified Copernicus Sentinel data, via Element84 / AWS Open Data",
    }


# ------------------------------------------------------------------ map summary for chat

LANE_COLOURS = {"A": (38, 166, 91), "HOLD": (245, 166, 35), "B": (211, 62, 54)}


def map_summary(plots: list[dict[str, Any]], labels: dict[str, str], title: str) -> bytes:
    """One picture a clerk can read on a phone: every plot, coloured by where its cherry goes."""
    W, H, pad, foot = 1000, 820, 70, 70
    img = Image.new("RGB", (W, H), (226, 232, 224))
    shapes = [(shape(p["geometry"]), p) for p in plots]
    xs = [v for g, _ in shapes for v in (g.bounds[0], g.bounds[2])]
    ys = [v for g, _ in shapes for v in (g.bounds[1], g.bounds[3])]
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    k = math.cos(math.radians(cy))
    map_h = H - foot - 50
    span = max((max(xs) - min(xs)) * k / (W - 2 * pad), (max(ys) - min(ys)) / (map_h - 2 * pad), 0.004 / (W - 2 * pad))

    def xy(x: float, y: float) -> tuple[float, float]:
        return W / 2 + (x - cx) * k / span, 50 + map_h / 2 - (y - cy) / span

    _backdrop(img, cx, cy, span, k, map_h)
    d = ImageDraw.Draw(img)
    for g, p in shapes:
        col = LANE_COLOURS.get(p["lane"], (120, 120, 120))
        if g.geom_type == "Polygon":
            pts = [xy(*c) for c in g.exterior.coords]
            d.polygon(pts, fill=col)
            d.line(pts, fill=(255, 255, 255), width=3)
        px, py = xy(g.centroid.x, g.centroid.y)
        d.ellipse((px - 9, py - 9, px + 9, py + 9), fill=col, outline=(255, 255, 255), width=3)
        if len(shapes) <= 25 and p.get("label"):
            f = ImageFont.load_default(18)
            d.text((px + 13, py - 11), str(p["label"]), font=f, fill=(255, 255, 255), stroke_width=3, stroke_fill=(20, 32, 26))
    d.rectangle((0, 0, W, 50), fill=(16, 40, 30))
    d.text((20, 13), title, font=ImageFont.load_default(22), fill=(255, 255, 255))
    d.rectangle((0, H - foot, W, H), fill=(255, 255, 255))
    x = 24.0
    for lane in ("A", "HOLD", "B"):
        n = sum(p["lane"] == lane for p in plots)
        d.ellipse((x, H - 46, x + 22, H - 24), fill=LANE_COLOURS[lane])
        text = f"{labels.get(lane, lane)}: {n}"
        f = ImageFont.load_default(20)
        d.text((x + 31, H - 47), text, font=f, fill=(20, 32, 26))
        x += 31 + d.textlength(text, font=f) + 36
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


def _backdrop(img: Image.Image, cx: float, cy: float, span: float, k: float, map_h: int) -> None:
    """Recent Sentinel-2 picture behind the plots. The map still works without it."""
    half_x, half_y = img.width / 2 * span / k, map_h / 2 * span
    if half_y > 0.25:
        return
    try:
        _, now_m = season_months(dt.date.today())
        scene = next((s for s in _candidates(_mgrs_path(cx, cy), now_m)), None)
        if not scene:
            return
        from rasterio.vrt import WarpedVRT

        with rasterio.Env(**GDAL_ENV), rasterio.open(f"{S2_BUCKET}/{scene['prefix']}TCI.tif") as src:
            with WarpedVRT(src, crs="EPSG:4326") as vrt:
                a = vrt.read(window=from_bounds(cx - half_x, cy - half_y, cx + half_x, cy + half_y, vrt.transform),
                             out_shape=(3, map_h, img.width), boundless=True, fill_value=0)
        rgb = np.moveaxis(a, 0, -1)
        if (rgb.max(axis=-1) == 0).mean() > 0.3:
            return
        img.paste(Image.fromarray(np.clip(rgb.astype("f4") * 1.15, 0, 255).astype("u1")), (0, 50))
    except Exception:  # decorative only
        return
