#!/usr/bin/env python3
"""Build data/geo.js: simplified boundaries for the maps.

Only needs re-running if boundaries change. Requires Node (uses mapshaper
through npx so that neighbouring areas keep sharing the same simplified edge).

    python3 scripts/build_geo.py
"""
import json
import math
import subprocess
import tempfile
import urllib.request
from pathlib import Path

BASE = "https://cityobservatory.birmingham.gov.uk/api/explore/v2.1/catalog/datasets"
OUT = Path(__file__).resolve().parent.parent / "data" / "geo.js"
LAYERS = {
    # level: (dataset, code field, simplification interval in metres)
    "la": ("boundaries-la-districts-2024-wmca", "lad24cd", 90),
    "ward": ("boundaries-wards-2022-birmingham", "wd21cd", 35),
    "msoa": ("boundaries-msoa-2021-birmingham", "msoa21cd", 30),
    "lsoa": ("boundaries-lsoa-2021-birmingham", "lsoa21cd", 22),
}
LON0, LAT0 = -1.88, 52.48  # local origin, so coordinates are metres from central Birmingham
KX = 111320 * math.cos(math.radians(LAT0))
KY = 111250


def ring(points):
    flat, last = [], None
    for lon, lat in points[:-1]:  # drop the repeated closing point
        p = (round((lon - LON0) * KX), round((lat - LAT0) * KY))
        if p != last:
            flat += p
            last = p
    return flat


def signed_area(r):
    n = len(r) // 2
    return sum(r[2 * i] * r[2 * ((i + 1) % n) + 1] - r[2 * ((i + 1) % n)] * r[2 * i + 1] for i in range(n)) / 2


def centroid(r):
    n, a, cx, cy = len(r) // 2, signed_area(r), 0, 0
    for i in range(n):
        x0, y0, x1, y1 = r[2 * i], r[2 * i + 1], r[2 * ((i + 1) % n)], r[2 * ((i + 1) % n) + 1]
        k = x0 * y1 - x1 * y0
        cx += (x0 + x1) * k
        cy += (y0 + y1) * k
    return [round(cx / (6 * a)), round(cy / (6 * a))]


def main():
    out = {}
    with tempfile.TemporaryDirectory() as tmp:
        for level, (dataset, code, interval) in LAYERS.items():
            src, dst = Path(tmp) / f"{level}.geojson", Path(tmp) / f"{level}-s.geojson"
            urllib.request.urlretrieve(f"{BASE}/{dataset}/exports/geojson", src)
            subprocess.run(["npx", "-y", "mapshaper", str(src), "-clean", "-simplify", f"interval={interval}",
                            "keep-shapes", "-o", str(dst), "format=geojson"], check=True, capture_output=True)
            areas = {}
            for f in json.loads(dst.read_text())["features"]:
                g = f["geometry"]
                polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
                polys = [[ring(r) for r in p] for p in polys]
                polys = [[r for r in p if len(r) >= 6] for p in polys]
                polys = sorted((p for p in polys if p), key=lambda p: -abs(signed_area(p[0])))
                areas[f["properties"][code]] = {"p": polys, "c": centroid(polys[0][0])}
            out[level] = dict(sorted(areas.items()))
            print(level, len(areas), "areas,", sum(len(r) // 2 for a in areas.values() for p in a["p"] for r in p), "points")
    OUT.write_text("window.BRUM_GEO=" + json.dumps(out, separators=(",", ":")) + ";\n")
    print(OUT, OUT.stat().st_size // 1024, "KB")


if __name__ == "__main__":
    main()
