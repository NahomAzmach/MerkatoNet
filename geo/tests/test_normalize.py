import io
import json
import zipfile

import pytest
from pyproj import Transformer
from shapely.geometry import shape

from app.normalize import IntakeError, geometry_hash, normalize, parse_number


def run(text, name="plots.csv", **kw):
    return normalize(text.encode() if isinstance(text, str) else text, name, **kw)


def fc(*geoms, **props):
    return json.dumps({"type": "FeatureCollection", "features": [
        {"type": "Feature", "properties": {"plot_id": f"P{i}", **props}, "geometry": g} for i, g in enumerate(geoms)]})


def square(x=38.2, y=6.15, d=0.001):
    return [[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]


def test_points_lon_first_and_swapped_columns_repaired():
    r = run("farmer_id;plot;lat;lon;area\nF1;A;6.155123;38.205123;0.8\nF2;B;38.205999;6.155999;1,2\n")
    a, b = r["plots"]
    assert a["geometry"]["coordinates"] == [38.205123, 6.155123] and a["fixes"] == []
    assert b["geometry"]["coordinates"] == [38.205999, 6.155999] and "swapped_axes" in b["fixes"]
    assert b["area_ha"] == 1.2


def test_point_over_four_hectares_needs_polygon():
    r = run("plot,lat,lon,area_ha\nA,6.155123,38.205123,4.0\nB,6.156123,38.206123,4.5\n")
    assert r["plots"][0]["blocking"] == []
    assert r["plots"][1]["blocking"] == ["polygon_required"]


def test_low_precision_is_flagged_not_padded():
    r = run("plot,lat,lon\nA,6.15,38.20\nB,6.1551,38.2051\nC,6.155123,38.205123\n")
    assert [p["blocking"] for p in r["plots"]] == [["low_precision_unusable"], [], []]
    assert "low_precision" in r["plots"][1]["issues"] and "low_precision" not in r["plots"][2]["issues"]


def test_open_ring_hole_and_elevation():
    ring = [[*c, 1900.0] for c in square()][:-1]
    hole = square(38.2003, 6.1503, 0.0002)
    p = run(fc({"type": "Polygon", "coordinates": [ring, hole]}), "x.geojson")["plots"][0]
    assert {"closed_ring", "filled_holes", "dropped_elevation"} <= set(p["fixes"])
    g = shape(p["geometry"])
    assert g.is_valid and not g.interiors and not g.has_z
    assert p["area_ha"] == pytest.approx(1.22, abs=0.03)


def test_self_crossing_bow_tie_is_repaired_and_flagged():
    bow = [[38.2, 6.15], [38.201, 6.151], [38.201, 6.15], [38.2, 6.151], [38.2, 6.15]]
    p = run(fc({"type": "Polygon", "coordinates": [bow]}), "x.json")["plots"][0]
    assert shape(p["geometry"]).is_valid
    assert "untangled_self_crossing" in p["fixes"] and "shape_changed_check_boundary" in p["issues"]


def test_utm_needs_a_zone_and_then_lands_in_place():
    e, n = Transformer.from_crs(4326, 32637, always_xy=True).transform(38.205, 6.155)
    text = f"plot,easting,northing\nA,{e:.1f},{n:.1f}\n"
    with pytest.raises(IntakeError) as err:
        run(text)
    assert err.value.code == "utm_zone_required"
    x, y = run(text, utm_zone=37)["plots"][0]["geometry"]["coordinates"]
    assert (x, y) == (pytest.approx(38.205, abs=2e-6), pytest.approx(6.155, abs=2e-6))


def test_vertex_rows_become_a_polygon():
    rows = "\n".join(f"F1,A,{i},{y},{x}" for i, (x, y) in enumerate(square(38.2, 6.151234, 0.003)[:-1]))
    p = run("farmer_id,plot_id,vertex,lat,lon\n" + rows)["plots"]
    assert len(p) == 1 and p[0]["kind"] == "polygon" and p[0]["area_ha"] > 4


def test_kml_kmz_and_wkt():
    coords = " ".join(f"{x:.6f},{y:.6f},0" for x, y in square())
    kml = f"""<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>Plot 9</name>
      <ExtendedData><Data name="farmer_id"><value>F9</value></Data></ExtendedData>
      <Polygon><outerBoundaryIs><LinearRing><coordinates>{coords}</coordinates></LinearRing></outerBoundaryIs></Polygon>
      </Placemark></Document></kml>"""
    p = run(kml, "a.kml")["plots"][0]
    assert (p["plot_label"], p["farmer_code"]) == ("Plot 9", "F9")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("doc.kml", kml)
    assert run(buf.getvalue(), "a.kmz")["plots"][0]["hash"] == p["hash"]
    wkt = "POLYGON((" + ",".join(f"{x:.6f} {y:.6f}" for x, y in square()) + "))"
    assert run(f'plot\twkt\nA\t{wkt}\n')["plots"][0]["hash"] == p["hash"]


def test_hash_ignores_start_corner_and_direction():
    s = square()[:-1]
    a = run(fc({"type": "Polygon", "coordinates": [s + s[:1]]}), "a.json")["plots"][0]
    t = list(reversed(s[2:] + s[:2]))
    b = run(fc({"type": "Polygon", "coordinates": [t + t[:1]]}), "b.json")["plots"][0]
    assert a["hash"] == b["hash"] == geometry_hash(a["geometry"])


def test_rejections_duplicates_overlaps():
    r = run("plot,lat,lon\nA,6.155123,38.205123\nB,6.155123,38.205123\nC,51.5,-0.1\nD,,\n")
    assert len(r["plots"]) == 1
    assert [x["issues"][0] for x in r["rejected"]] == ["outside_ethiopia", "missing_coordinates", "duplicate_of_row_2"]
    r = run(fc({"type": "Polygon", "coordinates": [square()]}, {"type": "Polygon", "coordinates": [square(38.2005)]}), "a.json")
    assert all("overlaps_other_plot" in p["issues"] for p in r["plots"])


def test_dms():
    v, places = parse_number("6°09'18.44\"N")
    assert v == pytest.approx(6.155122, abs=1e-6) and places == 6
    assert parse_number("38 12.307 E")[0] == pytest.approx(38.205117, abs=1e-6)
    assert parse_number("abc") is None


def test_xlsx_with_title_rows():
    from openpyxl import Workbook

    wb = Workbook()
    for row in (["ECTMS export"], ["Farmer ID", "Plot ID", "Latitude", "Longitude", "Area (ha)"], [17, "K-1", 6.155123, 38.205123, 0.5]):
        wb.active.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    p = run(buf.getvalue(), "e.xlsx")["plots"][0]
    assert (p["farmer_code"], p["plot_label"], p["area_ha"]) == ("17", "K-1", 0.5)


def test_unusable_files():
    for data, name in ((b"", "a.csv"), (b"a,b\n1,2\n", "a.csv"), (b"{oops", "a.geojson"), (b"%PDF", "a.pdf"), (b"<kml><", "a.kml")):
        with pytest.raises(IntakeError):
            normalize(data, name)
