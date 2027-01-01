"""Turn whatever plot list a washing station has into EU-ready WGS84 geometry.

Every change made to a shape is recorded in `fixes`; every problem a person has to
deal with is recorded in `issues`. Nothing is silently guessed: if a coordinate system
can't be established the row is rejected with a reason instead of being moved.
"""
from __future__ import annotations

import csv
import hashlib
import io
import json
import math
import re
import zipfile
from dataclasses import dataclass, field
from typing import Any, Iterable

from defusedxml import ElementTree
from pyproj import Geod, Transformer
from shapely import STRtree, wkt as shapely_wkt
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, shape
from shapely.geometry.polygon import orient
from shapely.ops import transform as shapely_transform
from shapely.validation import explain_validity, make_valid

GEOD = Geod(ellps="WGS84")
# Ethiopia with a small margin. Longitudes (33-48) and latitudes (3-15) do not overlap,
# so swapped axes can always be recognised.
LON_MIN, LON_MAX, LAT_MIN, LAT_MAX = 32.9, 48.1, 3.3, 15.0
POINT_MAX_HA = 4.0  # EUDR Art. 2(28): plots over 4 ha need a perimeter polygon
MAX_ROWS = 10_000
MAX_VERTICES = 20_000

# Problems that make a plot unusable for an EU lot until someone fixes them.
BLOCKING = {"polygon_required", "low_precision_unusable"}


class IntakeError(ValueError):
    """The file as a whole can't be used. `code` lets callers react (e.g. ask for a zone)."""

    def __init__(self, message: str, code: str = "unreadable"):
        super().__init__(message)
        self.code = code


@dataclass
class Row:
    ref: str
    geometry: Any = None
    props: dict[str, Any] = field(default_factory=dict)
    fixes: list[str] = field(default_factory=list)
    issues: list[str] = field(default_factory=list)
    decimals: int | None = None


# --------------------------------------------------------------------------- reading

COLUMN_ALIASES: dict[str, tuple[str, ...]] = {
    "farmer_code": ("farmer_code", "farmer_id", "farmerid", "farmercode", "producer_id", "producer_code",
                    "supplier_id", "member_id", "member_no", "farmer"),
    "farmer_name": ("farmer_name", "farmername", "producername", "producer_name", "producer", "full_name", "name"),
    "phone": ("phone", "phone_number", "mobile", "tel", "telephone"),
    "consent": ("consent", "farmer_consent", "data_consent"),
    "plot_label": ("plot_label", "plot_id", "plotid", "plot_code", "plot", "parcel_id", "parcel", "field_id", "id"),
    "area_ha": ("area_ha", "area", "hectares", "ha", "plot_area", "plot_size", "size_ha", "farm_size"),
    "lat": ("lat", "latitude", "gps_lat", "gps_latitude", "y_coord", "_gps_latitude"),
    "lon": ("lon", "lng", "long", "longitude", "gps_lon", "gps_long", "gps_longitude", "x_coord", "_gps_longitude"),
    "x": ("x", "easting", "utm_e", "utm_x", "east"),
    "y": ("y", "northing", "utm_n", "utm_y", "north"),
    "zone": ("zone", "utm_zone"),
    "latlon": ("gps", "gps_coordinates", "coordinates", "location", "latlon", "lat_lon", "lat_long", "coordinate"),
    "wkt": ("wkt", "geom", "geometry", "polygon", "the_geom", "boundary"),
    "vertex": ("vertex", "vertex_no", "point_no", "order", "seq", "sequence", "corner"),
    "place": ("productionplace", "production_place", "kebele", "village", "place", "woreda"),
}


def _slug(header: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", str(header).strip().lower()).strip("_")


def _map_columns(headers: Iterable[str]) -> dict[str, str]:
    slugs: dict[str, str] = {}
    for h in headers:
        slugs.setdefault(_slug(h), h)
    found = {}
    used: set[str] = set()
    for key, aliases in COLUMN_ALIASES.items():
        for alias in aliases:
            a = alias.strip("_")
            if a in slugs and slugs[a] not in used:
                found[key] = slugs[a]
                used.add(slugs[a])
                break
    return found


_DMS = re.compile(
    r"""^\s*([NSEW])?\s*(-?\d+(?:\.\d+)?)\s*[°ºd:\s]\s*(?:(\d+(?:\.\d+)?)\s*['′m:\s]\s*)?(?:(\d+(?:\.\d+)?)\s*(?:["″s]|'')?)?\s*([NSEW])?\s*$""",
    re.I,
)


def parse_number(raw: Any) -> tuple[float, int] | None:
    """Parse a coordinate in decimal (point or comma) or degrees-minutes-seconds.

    Returns (value, equivalent decimal places) so precision can be judged honestly.
    """
    if raw is None:
        return None
    if isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        if not math.isfinite(raw):
            return None
        text = repr(raw)
        return float(raw), len(text.split(".")[1]) if "." in text and "e" not in text else 0
    text = str(raw).strip().replace("\u00a0", " ")
    if not text:
        return None
    hemi = re.match(r"^([NSEW])?\s*(-?\d+(?:[.,]\d+)?)\s*°?\s*([NSEW])?$", text, re.I)
    if hemi:
        num = hemi.group(2).replace(",", ".")
        value = float(num)
        h = (hemi.group(1) or hemi.group(3) or "").upper()
        if h in ("S", "W"):
            value = -abs(value)
        return value, len(num.split(".")[1]) if "." in num else 0
    m = _DMS.match(text.replace(",", "."))
    if m and m.group(3):
        deg, minutes, seconds = float(m.group(2)), float(m.group(3)), float(m.group(4) or 0)
        if minutes >= 60 or seconds >= 60:
            return None
        value = abs(deg) + minutes / 60 + seconds / 3600
        h = (m.group(1) or m.group(5) or "").upper()
        if deg < 0 or h in ("S", "W"):
            value = -value
        sec = m.group(4)
        if sec:
            places = 4 + (len(sec.split(".")[1]) if "." in sec else 0)  # 1" ~ 31 m ~ 4th decimal
        else:
            places = 2 + (len(m.group(3).split(".")[1]) if "." in m.group(3) else 0)
        return value, places
    return None


def _read_table(data: bytes, filename: str) -> list[dict[str, Any]]:
    if filename.endswith((".xlsx", ".xlsm")):
        from openpyxl import load_workbook

        try:
            sheet = load_workbook(io.BytesIO(data), read_only=True, data_only=True).worksheets[0]
        except Exception as e:
            raise IntakeError("This Excel file could not be opened.") from e
        rows = [r for r in sheet.iter_rows(values_only=True) if any(c not in (None, "") for c in r)]
        if not rows:
            raise IntakeError("The spreadsheet is empty.")
        # Registry exports often carry title rows above the header.
        start = max(range(min(10, len(rows))), key=lambda i: (len(_map_columns([str(c or "") for c in rows[i]])), -i))
        headers = [str(c).strip() if c is not None else f"col{i}" for i, c in enumerate(rows[start])]
        return [dict(zip(headers, r)) for r in rows[start + 1:]]
    text = None
    for enc in ("utf-8-sig", "utf-16" if data[:2] in (b"\xff\xfe", b"\xfe\xff") else "utf-8", "cp1252"):
        try:
            text = data.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    if text is None or not text.strip():
        raise IntakeError("The file is empty or not text.")
    lines = [ln for ln in text.splitlines() if ln.strip(" ,;\t")]
    best = max(
        ((d, i) for d in ",;\t|" for i in range(min(10, len(lines)))),
        key=lambda c: (len(_map_columns(next(csv.reader([lines[c[1]]], delimiter=c[0])))), -c[1]),
    )
    reader = csv.DictReader(io.StringIO("\n".join(lines[best[1]:])), delimiter=best[0])
    return [dict(r) for r in reader]


def _common_props(raw: dict[str, Any], cols: dict[str, str]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for key in ("farmer_code", "farmer_name", "phone", "consent", "plot_label", "place"):
        value = raw.get(cols[key]) if key in cols else None
        if isinstance(value, float) and value.is_integer():
            value = int(value)
        if value not in (None, ""):
            out[key] = str(value).strip()[:120]
    area = parse_number(raw.get(cols["area_ha"])) if "area_ha" in cols else None
    if area and area[0] > 0:
        out["area_ha"] = area[0]
    return out


def rows_from_table(table: list[dict[str, Any]]) -> list[Row]:
    if not table:
        raise IntakeError("No data rows were found.")
    cols = _map_columns(table[0].keys())
    has_xy = ("lat" in cols and "lon" in cols) or ("x" in cols and "y" in cols)
    if not (has_xy or "latlon" in cols or "wkt" in cols):
        raise IntakeError(
            "No coordinate columns were found. Use columns named lat and lon, easting and northing, gps, or wkt.",
            "no_coordinates",
        )
    rows: list[Row] = []
    for i, raw in enumerate(table):
        props = _common_props(raw, cols)
        row = Row(ref=f"row {i + 2}", props=props)
        if "zone" in cols and raw.get(cols["zone"]):
            m = re.search(r"3[678]", str(raw[cols["zone"]]))
            if m:
                props["_zone"] = int(m.group())
        if "vertex" in cols:
            n = parse_number(raw.get(cols["vertex"]))
            props["_vertex"] = n[0] if n else None
        text = raw.get(cols["wkt"]) if "wkt" in cols else None
        if text:
            try:
                row.geometry = (
                    shape(json.loads(text)) if str(text).lstrip().startswith("{") else shapely_wkt.loads(str(text))
                )
                row.decimals = _text_decimals(str(text))
            except Exception:
                row.issues.append("unreadable_geometry")
            rows.append(row)
            continue
        pair = None
        if has_xy:
            a, b = ("lon", "lat") if "lat" in cols and "lon" in cols else ("x", "y")
            pair = parse_number(raw.get(cols[a])), parse_number(raw.get(cols[b]))
        elif raw.get(cols["latlon"]):
            parts = [p for p in re.split(r"[,;]\s*|\s+", str(raw[cols["latlon"]]).strip()) if p]
            if len(parts) >= 2:  # Kobo/ODK style "lat lon alt accuracy"
                pair = parse_number(parts[1]), parse_number(parts[0])
        if not pair or pair[0] is None or pair[1] is None:
            row.issues.append("missing_coordinates")
        else:
            row.geometry = Point(pair[0][0], pair[1][0])
            row.decimals = min(pair[0][1], pair[1][1])
        rows.append(row)
    return _join_vertices(rows)


def _join_vertices(rows: list[Row]) -> list[Row]:
    """Some lists carry one row per boundary corner. Join them into one polygon per plot."""
    groups: dict[tuple, list[Row]] = {}
    for r in rows:
        label = r.props.get("plot_label")
        if label and isinstance(r.geometry, Point):
            groups.setdefault((r.props.get("farmer_code"), label), []).append(r)
    out, done = [], set()
    for r in rows:
        key = (r.props.get("farmer_code"), r.props.get("plot_label"))
        members = groups.get(key, [])
        explicit = any(m.props.get("_vertex") is not None for m in members)
        if r not in members or len(members) < 3:
            out.append(r)
            continue
        if key in done:
            continue
        done.add(key)
        if explicit:
            members = sorted(members, key=lambda m: m.props.get("_vertex") or 0)
        first = members[0]
        out.append(Row(
            ref=first.ref, geometry=Polygon([(m.geometry.x, m.geometry.y) for m in members]),
            props=dict(first.props), fixes=["joined_vertices"],
            decimals=min(m.decimals or 0 for m in members),
        ))
    return out


def _text_decimals(text: str) -> int | None:
    found = [len(d) for d in re.findall(r"\d+\.(\d+)", text)]
    return max(found) if found else 0


def _geom_decimals(coords: Any) -> int:
    best = 0
    stack = [coords]
    while stack:
        c = stack.pop()
        if isinstance(c, (list, tuple)):
            stack.extend(c[:2] if c and isinstance(c[0], (int, float)) else c)
        elif isinstance(c, float):
            t = repr(c)
            if "." in t and "e" not in t:
                best = max(best, len(t.split(".")[1]))
    return best


def rows_from_geojson(doc: Any) -> list[Row]:
    if not isinstance(doc, dict):
        raise IntakeError("This is not a GeoJSON file.")
    kind = doc.get("type")
    if kind == "FeatureCollection":
        feats = doc.get("features") or []
    elif kind == "Feature":
        feats = [doc]
    elif kind:
        feats = [{"type": "Feature", "properties": {}, "geometry": doc}]
    else:
        raise IntakeError("This is not a GeoJSON file.")
    crs = str((((doc.get("crs") or {}).get("properties")) or {}).get("name", ""))
    # 326xx is WGS84 / UTM; 201xx is Adindan / UTM, the older Ethiopian national grid (~200 m datum shift).
    epsg = re.search(r"(326|201)(3[678])$", crs)
    rows = []
    for i, f in enumerate(feats):
        props = (f or {}).get("properties") or {}
        row = Row(ref=f"feature {i + 1}", props=_common_props(props, _map_columns(props.keys())))
        if epsg:
            row.props["_epsg"] = int(epsg.group())
        geom = (f or {}).get("geometry")
        if not geom:
            row.issues.append("missing_coordinates")
        else:
            try:
                row.geometry = _lenient_shape(geom, row)
                row.decimals = _geom_decimals(geom.get("coordinates"))
            except Exception:
                row.issues.append("unreadable_geometry")
        rows.append(row)
    return rows


def _lenient_shape(geom: dict, row: Row) -> Any:
    """Like shapely.shape, but notes rings the EU system would reject as open."""
    if geom.get("type") in ("Polygon", "MultiPolygon"):
        polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
        for poly in polys:
            for ring in poly:
                if ring and ring[0][:2] != ring[-1][:2]:
                    ring.append(ring[0])
                    if "closed_ring" not in row.fixes:
                        row.fixes.append("closed_ring")
    return shape(geom)


def rows_from_kml(data: bytes) -> list[Row]:
    try:
        root = ElementTree.fromstring(data)
    except Exception as e:
        raise IntakeError("This KML file could not be read.") from e
    for el in root.iter():
        if isinstance(el.tag, str):
            el.tag = el.tag.rsplit("}", 1)[-1]

    def coords(el: Any) -> list[tuple[float, float]]:
        pts = []
        for token in (el.text or "").split():
            parts = token.split(",")
            if len(parts) >= 2:
                pts.append((float(parts[0]), float(parts[1])))
        return pts

    rows = []
    for i, pm in enumerate(root.iter("Placemark")):
        raw: dict[str, Any] = {}
        for d in pm.iter("Data"):
            raw[d.get("name") or ""] = d.findtext("value")
        for d in pm.iter("SimpleData"):
            raw[d.get("name") or ""] = d.text
        props = _common_props(raw, _map_columns(raw.keys()))
        title = (pm.findtext("name") or "").strip()
        if title and "plot_label" not in props:
            props["plot_label"] = title[:120]
        found = 0
        for tag in ("Polygon", "LineString", "Point"):
            for g in pm.iter(tag):
                row = Row(ref=f"placemark {i + 1}", props=dict(props))
                try:
                    if tag == "Polygon":
                        outer = coords(g.find(".//outerBoundaryIs//coordinates"))
                        inner = [coords(c) for c in g.findall(".//innerBoundaryIs//coordinates")]
                        if outer and outer[0] != outer[-1]:
                            row.fixes.append("closed_ring")
                        row.geometry = Polygon(outer, inner)
                    else:
                        pts = coords(g.find("coordinates"))
                        row.geometry = LineString(pts) if tag == "LineString" else Point(pts[0])
                    row.decimals = max((_text_decimals(c.text or "") or 0) for c in g.iter("coordinates"))
                except Exception:
                    row.issues.append("unreadable_geometry")
                rows.append(row)
                found += 1
        if not found:
            rows.append(Row(ref=f"placemark {i + 1}", props=props, issues=["missing_coordinates"]))
    return rows


def read_rows(data: bytes, filename: str) -> list[Row]:
    name = filename.lower()
    if name.endswith(".kmz"):
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                info = next(i for i in z.infolist() if i.filename.lower().endswith(".kml"))
                if info.file_size > 50_000_000:
                    raise IntakeError("The KML inside this KMZ is too large.", "too_large")
                data = z.read(info)
        except (zipfile.BadZipFile, StopIteration) as e:
            raise IntakeError("This KMZ file could not be read.") from e
        name = "doc.kml"
    head = data[:2000].lstrip(b"\xef\xbb\xbf \r\n\t")
    if name.endswith((".xlsx", ".xlsm")):
        return rows_from_table(_read_table(data, name))
    if name.endswith(".kml") or (head.startswith(b"<") and b"kml" in head.lower()):
        return rows_from_kml(data)
    if name.endswith((".geojson", ".json")) or head.startswith(b"{"):
        try:
            return rows_from_geojson(json.loads(data.decode("utf-8-sig")))
        except (UnicodeDecodeError, json.JSONDecodeError) as e:
            raise IntakeError("This GeoJSON file is not valid JSON.") from e
    if name.endswith((".csv", ".tsv", ".txt")):
        return rows_from_table(_read_table(data, name))
    raise IntakeError("Use a CSV, Excel, KML, KMZ or GeoJSON file.", "unsupported_type")


# --------------------------------------------------------------------------- repairing

def in_ethiopia(x: float, y: float) -> bool:
    return LON_MIN <= x <= LON_MAX and LAT_MIN <= y <= LAT_MAX


def _to_wgs84(row: Row, utm_zone: int | None) -> None:
    g = row.geometry
    if g.has_z:
        g = shapely_transform(lambda x, y, z=None: (x, y), g)
        row.fixes.append("dropped_elevation")
    c = g.representative_point() if not g.is_empty and g.geom_type != "Point" else g
    x, y = c.x, c.y
    if max(abs(x), abs(y)) > 180:  # metres, so a projected grid
        zone = row.props.get("_zone") or utm_zone
        epsg = row.props.get("_epsg") or (32600 + int(zone) if zone else None)
        if not epsg:
            row.geometry = None
            row.issues.append("utm_zone_required")
            return
        t = Transformer.from_crs(epsg, 4326, always_xy=True)
        for swap in (False, True):
            cand = shapely_transform((lambda a, b: t.transform(b, a)) if swap else t.transform, g)
            p = cand.representative_point() if cand.geom_type != "Point" else cand
            if in_ethiopia(p.x, p.y):
                row.geometry = cand
                row.fixes.append(f"reprojected_utm{epsg % 100}")
                if swap:
                    row.fixes.append("swapped_axes")
                row.decimals = 6  # metre-level grid readings are finer than the 5th decimal
                return
        row.geometry = None
        row.issues.append("outside_ethiopia")
        return
    if in_ethiopia(x, y):
        row.geometry = g
    elif in_ethiopia(y, x):
        row.geometry = shapely_transform(lambda a, b: (b, a), g)
        row.fixes.append("swapped_axes")
    else:
        row.geometry = None
        row.issues.append("outside_ethiopia")


def area_ha(geom: Any) -> float:
    return abs(GEOD.geometry_area_perimeter(geom)[0]) / 10_000


def _repair_polygon(row: Row, poly: Polygon) -> Polygon | None:
    if len(poly.exterior.coords) > MAX_VERTICES:
        row.issues.append("too_many_vertices")
        return None
    deduped = [c for i, c in enumerate(poly.exterior.coords) if i == 0 or c != poly.exterior.coords[i - 1]]
    if len(set(deduped)) < 3:
        row.issues.append("too_few_corners")
        return None
    if len(deduped) < len(poly.exterior.coords):
        row.fixes.append("removed_duplicate_points")
    poly = Polygon(deduped, [r.coords for r in poly.interiors])
    if poly.interiors:
        poly = Polygon(poly.exterior)
        row.fixes.append("filled_holes")
    if not poly.is_valid:
        reason = explain_validity(poly).split("[")[0].strip().lower()
        fixed = make_valid(poly)
        parts = [p for p in getattr(fixed, "geoms", [fixed]) if isinstance(p, Polygon)]
        parts += [q for p in getattr(fixed, "geoms", []) if isinstance(p, MultiPolygon) for q in p.geoms]
        parts.sort(key=lambda p: p.area, reverse=True)
        if not parts:
            row.issues.append("unrepairable_shape")
            return None
        total = sum(p.area for p in parts)
        poly = Polygon(parts[0].exterior)
        row.fixes.append("untangled_self_crossing" if "self" in reason or "nested" in reason else "repaired_shape")
        if parts[0].area < 0.95 * total:
            # Dropping a real chunk of the farm needs a human look, not a silent repair.
            row.issues.append("shape_changed_check_boundary")
    return poly


def canonical(geom: Any) -> dict[str, Any]:
    """Six-decimal, longitude-first geometry with a stable vertex order."""
    if geom.geom_type == "Point":
        return {"type": "Point", "coordinates": [round(geom.x, 6), round(geom.y, 6)]}
    ring = [(round(x, 6), round(y, 6)) for x, y in orient(geom, 1.0).exterior.coords[:-1]]
    ring = [c for i, c in enumerate(ring) if c != ring[i - 1]]
    start = ring.index(min(ring))
    ring = ring[start:] + ring[:start]
    return {"type": "Polygon", "coordinates": [[list(c) for c in ring + ring[:1]]]}


def geometry_hash(geom: dict[str, Any]) -> str:
    def fmt(c: Any) -> Any:
        return [fmt(i) for i in c] if isinstance(c, (list, tuple)) else f"{c:.6f}"

    body = json.dumps([geom["type"], fmt(geom["coordinates"])], separators=(",", ":"))
    return hashlib.sha256(body.encode()).hexdigest()


def _finish(row: Row) -> list[dict[str, Any]]:
    """Apply shape repair and EU thresholds. One row can yield several plots (multipolygons)."""
    if row.geometry is None:
        return []
    g = row.geometry
    if g.is_empty:
        row.issues.append("missing_coordinates")
        return []
    if g.geom_type == "LineString":
        if len(g.coords) < 3:
            row.issues.append("too_few_corners")
            return []
        g = Polygon(g.coords)
        row.fixes.append("closed_ring")
    parts = list(g.geoms) if g.geom_type in ("MultiPolygon", "MultiPoint", "GeometryCollection") else [g]
    parts = [p for p in parts if p.geom_type in ("Polygon", "Point")]
    if not parts:
        row.issues.append("unreadable_geometry")
        return []
    if len(parts) > 1:
        row.fixes.append("split_multipart")
    declared = row.props.get("area_ha")
    out = []
    for n, part in enumerate(parts):
        sub = Row(row.ref, part, dict(row.props), list(row.fixes), list(row.issues), row.decimals)
        if isinstance(part, Polygon):
            part = _repair_polygon(sub, part)
            if part is None:
                row.issues = sub.issues
                continue
            geom = canonical(part)
            if len(geom["coordinates"][0]) < 4:
                row.issues.append("too_few_corners")
                continue
            size, source = area_ha(shape(geom)), "measured"
            if size < 0.005:
                sub.issues.append("very_small_check")
            if size > 50:
                sub.issues.append("very_large_check")
            if declared and len(parts) == 1 and abs(size - declared) > max(0.5 * declared, 0.25):
                sub.issues.append("area_mismatch")
        else:
            geom = canonical(part)
            size, source = declared, "declared" if declared else None
            if declared and declared > POINT_MAX_HA:
                sub.issues.append("polygon_required")
            if not declared:
                sub.issues.append("area_unknown")
        places = sub.decimals if sub.decimals is not None else 6
        # Padding zeros does not add accuracy: 3 decimals is ~110 m, 5 is ~1 m.
        if places <= 3:
            sub.issues.append("low_precision_unusable")
        elif places < 5:
            sub.issues.append("low_precision")
        label = sub.props.get("plot_label")
        if len(parts) > 1:
            label = f"{label or row.ref}-{n + 1}"
        out.append({
            "ref": row.ref, "hash": geometry_hash(geom), "geometry": geom, "kind": geom["type"].lower(),
            "area_ha": round(size, 4) if size else None, "area_source": source,
            "farmer_code": sub.props.get("farmer_code"), "farmer_name": sub.props.get("farmer_name"),
            "phone": sub.props.get("phone"), "consent": sub.props.get("consent"),
            "plot_label": label, "place": sub.props.get("place"),
            "fixes": list(dict.fromkeys(sub.fixes)), "issues": list(dict.fromkeys(sub.issues)),
            "decimals": places,
        })
    return out


def flag_overlaps(plots: list[dict[str, Any]], existing: list[dict[str, Any]]) -> None:
    """Mark polygons that claim the same ground as another plot (over 10% of the smaller one)."""
    everything = [p for p in plots + existing if p["geometry"]["type"] == "Polygon"]
    if len(everything) < 2:
        return
    shapes = [shape(p["geometry"]) for p in everything]
    tree = STRtree(shapes)
    new = {id(p) for p in plots}
    for i, p in enumerate(everything):
        if id(p) not in new:
            continue
        for j in tree.query(shapes[i], predicate="intersects"):
            other = everything[int(j)]
            if int(j) == i or other["hash"] == p["hash"]:
                continue
            shared = shapes[i].intersection(shapes[int(j)]).area / min(shapes[i].area, shapes[int(j)].area)
            if shared > 0.10:
                if "overlaps_other_plot" not in p["issues"]:
                    p["issues"].append("overlaps_other_plot")
                p.setdefault("overlaps", []).append(other.get("plot_label") or other["hash"][:8])


def normalize(data: bytes, filename: str, utm_zone: int | None = None,
              existing: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    rows = read_rows(data, filename)
    if len(rows) > MAX_ROWS:
        raise IntakeError(f"This file has {len(rows)} plots. The limit is {MAX_ROWS} per file.", "too_large")
    plots: list[dict[str, Any]] = []
    rejected = []
    for row in rows:
        if row.geometry is not None:
            _to_wgs84(row, utm_zone)
        made = _finish(row)
        if made:
            plots.extend(made)
        else:
            rejected.append({
                "ref": row.ref, "farmer_code": row.props.get("farmer_code"),
                "plot_label": row.props.get("plot_label"), "issues": row.issues or ["unreadable_geometry"],
            })
    if rejected and not plots and all("utm_zone_required" in r["issues"] for r in rejected):
        raise IntakeError(
            "These coordinates are in UTM metres but the file does not say which zone. Choose zone 36, 37 or 38.",
            "utm_zone_required",
        )
    seen: dict[str, dict] = {}
    unique = []
    for p in plots:
        if p["hash"] in seen:
            first = seen[p["hash"]]
            rejected.append({
                "ref": p["ref"], "farmer_code": p["farmer_code"], "plot_label": p["plot_label"],
                "issues": ["duplicate_of_" + first["ref"].replace(" ", "_")],
            })
            continue
        seen[p["hash"]] = p
        unique.append(p)
    flag_overlaps(unique, existing or [])
    for p in unique:
        p["blocking"] = [i for i in p["issues"] if i in BLOCKING]
    return {"plots": unique, "rejected": rejected, "total_rows": len(rows)}
