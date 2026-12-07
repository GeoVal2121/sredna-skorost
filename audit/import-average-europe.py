"""Build the average-speed map from a Geofabrik Europe Overpass out geom export.
Usage: python import-average-europe.py export.json countries.geojson output.geojson
Query: [out:json];(rel[enforcement=average_speed];node[enforcement=average_speed];);out geom;
Country boundaries are Natural Earth 1:50m (public domain), used for coverage reporting.
"""
import json
import sys
from osm_speed import mapped_limit
from collections import Counter
from pathlib import Path

source, boundaries, output = map(Path, sys.argv[1:])
data = json.loads(source.read_text(encoding="utf8"))
assert data["elements"] and not data.get("remark")
countries = []
for f in json.loads(boundaries.read_text(encoding="utf8"))["features"]:
    g = f["geometry"]
    for poly in ([g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]):
        xs, ys = zip(*poly[0])
        countries.append((min(xs), min(ys), max(xs), max(ys), poly, f["properties"]["ADMIN"]))


def inside(x, y, ring):
    hit = False
    for (ax, ay), (bx, by) in zip(ring, ring[1:]):
        if (ay > y) != (by > y) and x < (bx-ax)*(y-ay)/(by-ay)+ax:
            hit = not hit
    return hit


def country(x, y):
    for west, south, east, north, poly, name in countries:
        if west <= x <= east and south <= y <= north and inside(x, y, poly[0]):
            if not any(inside(x, y, hole) for hole in poly[1:]):
                return name
    return "Unassigned"


def xy(p):
    x, y = p["lon"], p["lat"]
    assert -180 <= x <= 180 and -90 <= y <= 90
    return [round(x, 6), round(y, 6)]


features, points, coverage = [], {}, Counter()
for el in data["elements"]:
    tags = el["tags"]
    if tags.get("enforcement") != "average_speed" or tags.get("disused") == "yes":
        continue
    members = el.get("members", [])
    devices = [m for m in members if m["type"] == "node" and m["role"] == "device"]
    locations = devices or [m for m in members if m["type"] == "node" and m["role"] in ("from", "to")]
    if el["type"] == "node":
        locations = [dict(el, ref=el["id"], role="device")]
    lines = [[xy(p) for p in m["geometry"]] for m in members if m["role"] == "section"
             and m["type"] == "way" and len(m.get("geometry", [])) >= 2 and all(m["geometry"])]
    if not lines and not locations:
        continue
    name = country(*(xy(locations[0]) if locations else lines[0][0]))
    if name == "Bulgaria":
        continue
    coverage[name] += 1
    props = {"country":name,"osm":el["type"]+"/"+str(el["id"])}
    speed = mapped_limit(tags)
    if speed is not None:
        props["limitKmh"] = speed
    if lines:
        features.append({"type":"Feature","properties":props,
                         "geometry":{"type":"MultiLineString","coordinates":lines}})
    for p in locations:
        key = p["ref"]
        if key not in points or (p["role"] == "device" and points[key]["properties"]["role"] != "device"):
            points[key] = {"type":"Feature","properties":dict(props, role=p["role"]),
                           "geometry":{"type":"Point","coordinates":xy(p)}}
features.extend(points.values())
assert points and features
output.write_text(json.dumps({"type":"FeatureCollection","license":"ODbL-1.0",
    "attribution":"© OpenStreetMap contributors, https://www.openstreetmap.org/copyright",
    "sourceDate":data["osm3s"]["timestamp_osm_base"],"features":features},
    ensure_ascii=False,separators=(",",":")),encoding="utf8")
print("Points",len(points),"with mapped road geometry",len(features)-len(points))
print(coverage)
