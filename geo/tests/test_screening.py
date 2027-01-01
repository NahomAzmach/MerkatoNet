import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from app import screening
from app.satellite import canopy_signal


@pytest.mark.parametrize("ind,risk", [
    ((0, 0, 0, 1), "low"), ((1, 1, 0, 1), "low"), ((1, 0, 1, 0), "low"), ((1, 0, 1, 1), "more_info_needed"),
    ((1, 0, 0, 1), "high"), ((1, 0, 0, 0), "more_info_needed"),
])
def test_tree_matches_whisp(ind, risk):
    assert screening.perennial_risk(*map(bool, ind)) == risk


def stats(tree=0, crop=0, before=0, after=0):
    return {"ESA_WorldCover_2020_tree_pct": tree, "Hansen_tree_2020_pct": tree, "ESA_WorldCover_2020_cropland_pct": crop,
            "Hansen_loss_2001_2020_pct": before, "Hansen_loss_after_2020_pct": after}


def test_local_never_clears_recent_loss():
    assert screening.local_risk(stats(crop=100))["risk"] == "low"
    assert screening.local_risk(stats(crop=100, after=40))["risk"] == "more_info_needed"
    assert screening.local_risk(stats(tree=90, after=40))["risk"] == "high"
    assert screening.local_risk(stats(tree=90))["risk"] == "more_info_needed"


def test_canopy_signal_needs_more_than_a_dry_year():
    assert canopy_signal(-0.12, -0.01) == "stable"
    assert canopy_signal(-0.12, -0.09) == "possible_thinning"
    assert canopy_signal(-0.30, 0.0) == "possible_thinning"


@pytest.fixture
def whisp(monkeypatch):
    seen = {"polls": 0, "submitted": []}

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a): pass

        def send(self, code, body):
            raw = json.dumps(body).encode()
            self.send_response(code)
            self.send_header("content-length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["content-length"])))
            if self.headers["X-API-KEY"] != "good":
                return self.send(401, {"code": "auth_invalid_api_key", "message": "Invalid or expired API key."})
            seen["submitted"].append(body)
            self.send(202, {"code": "analysis_queued", "data": {"token": "t1"}})

        def do_GET(self):
            seen["polls"] += 1
            if seen["polls"] < 2:
                return self.send(202, {"code": "analysis_processing", "data": {"percent": 50}})
            feats = seen["submitted"][-1]["features"][:-1]  # the last plot is lost on purpose
            self.send(200, {"code": "analysis_completed", "data": {"type": "FeatureCollection", "features": [
                {"type": "Feature", "geometry": f["geometry"], "properties": {
                    "plotId": str(i + 1), "external_id": f["properties"]["plot_ref"], "risk_pcrop": "more_info_needed",
                    "Ind_01_treecover": "yes", "whisp_processing_metadata": {"whisp_version": "3.0.0"}}}
                for i, f in enumerate(feats)][::-1]}})

    server = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setattr(screening, "WHISP_URL", f"http://127.0.0.1:{server.server_port}")
    monkeypatch.setenv("NO_PROXY", "127.0.0.1")
    yield seen
    server.shutdown()


PLOTS = [{"hash": h, "geometry": {"type": "Point", "coordinates": [38.2, 6.1]}, "label": "Abebe's farm"} for h in "abc"]


def test_whisp_contract(whisp):
    out = screening.screen_whisp(PLOTS, "good", poll=0.01)
    assert [o.get("risk") for o in out] == ["more_info_needed", "more_info_needed", None] and "error" in out[2]
    assert out[0]["engine"] == "whisp" and out[0]["indicators"]["Ind_01_treecover"] == "yes"
    sent = whisp["submitted"][0]
    assert sent["analysisOptions"]["externalIdColumn"] == "plot_ref"
    assert "Abebe" not in json.dumps(sent)  # personal data never leaves


def test_whisp_bad_key(whisp):
    with pytest.raises(screening.ScreeningError, match="Invalid or expired"):
        screening.screen_whisp(PLOTS, "bad")


def test_pin_in_a_town_is_not_cleared(monkeypatch):
    plot = {"hash": "x", "geometry": {"type": "Point", "coordinates": [38.2, 6.1]}, "area_ha": 1}
    town = {"hash": "x", "risk": "low", "indicators": {}, "stats": {"ESA_WorldCover_2020_built_or_water_pct": 90}}
    assert screening.check_location(plot, town)["risk"] == "more_info_needed"
    farm = {**town, "stats": {"ESA_WorldCover_2020_built_or_water_pct": 5}}
    assert screening.check_location(plot, farm) == farm
    # Whisp results carry no such figure, so the map is read for them too.
    monkeypatch.setattr(screening.satellite, "land_cover_stats", lambda g, a: {"ESA_WorldCover_2020_built_or_water_pct": 80})
    assert screening.check_location(plot, {**town, "stats": {}})["indicators"]["Location_check"] == "buildings or water"
    assert screening.check_location(plot, {**town, "risk": "high"})["risk"] == "high"
