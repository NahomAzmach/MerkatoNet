import io
import shutil

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.main import app

client = TestClient(app)


def test_photo_reads_gps_and_time_and_strips_them_from_the_copy():
    img = Image.new("RGB", (3000, 2000), (30, 90, 40))
    exif = Image.Exif()
    exif.get_ifd(0x8769)[36867] = "2026:12:20 09:15:00"
    exif.get_ifd(0x8825).update({1: "N", 2: (6.0, 9.0, 18.0), 3: "E", 4: (38.0, 12.0, 18.0)})
    buf = io.BytesIO()
    img.save(buf, "JPEG", exif=exif)
    r = client.post("/photo", files={"file": ("a.jpg", buf.getvalue())}).json()
    assert (r["taken_at"], r["lat"], r["lon"]) == ("2026-12-20T09:15:00", 6.155, 38.205)
    import base64

    light = Image.open(io.BytesIO(base64.b64decode(r["jpeg"])))
    assert max(light.size) == 1600 and not light.getexif()
    assert client.post("/photo", files={"file": ("a.jpg", b"nope")}).status_code == 422


@pytest.mark.skipif(not shutil.which("espeak-ng"), reason="espeak-ng not installed")
@pytest.mark.parametrize("lang,text", [("am", "እባክዎ የቡና ዛፉን ፎቶ ይላኩ"), ("om", "Suuraa buna keessanii ergaa")])
def test_voice_prompts(lang, text):
    import soundfile

    r = client.post("/speak", json={"name": "x", "text": text, "lang": lang})
    assert r.content[:4] == b"OggS"
    audio, rate = soundfile.read(io.BytesIO(r.content))
    assert 0.8 < len(audio) / rate < 8 and abs(audio).max() > 0.05


def test_normalize_endpoint_reports_codes():
    r = client.post("/normalize", files={"file": ("a.csv", b"plot,easting,northing\nA,412000.0,680000.0\n")})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "utm_zone_required"
