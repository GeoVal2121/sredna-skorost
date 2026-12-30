"""Merge new and withdrawn average-speed relations (OpenStreetMap) into average-europe.geojson and eu-tracks.js.
Usage: python merge-eu-sections.py <all-ids folder: rel_*.json> <new.json ...> [radars-fixes-en-france.csv]
(new.json: relation(id:..);out geom;) The French list has one point per section, so it adds a camera without a length.
The rel_*.json exports must cover all of Europe: a relation missing from them is removed. Existing ones are not rewritten.
"""
import importlib.util
import json
import sys
from collections import Counter
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "audit"))
from osm_speed import mapped_limit
spec = importlib.util.spec_from_file_location("tracking", root / "audit/export-eu-tracking.py")
tracking = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tracking)

NAMES = {"GB": "United Kingdom", "AT": "Austria", "ES": "Spain", "NL": "Netherlands", "CZ": "Czechia", "FR": "France",
         "BE": "Belgium", "PL": "Poland", "IT": "Italy", "LU": "Luxembourg", "DE": "Germany", "LV": "Latvia", "LT": "Lithuania",
         "BY": "Belarus", "TR": "Turkey", "CH": "Switzerland", "IS": "Iceland", "IE": "Ireland", "PT": "Portugal", "SI": "Slovenia",
         "RO": "Romania", "GE": "Georgia", "RS": "Republic of Serbia", "NO": "Norway", "RU": "Russia", "HR": "Croatia",
         "UA": "Ukraine", "SK": "Slovakia", "HU": "Hungary", "GR": "Greece", "SE": "Sweden", "DK": "Denmark", "FI": "Finland",
         "EE": "Estonia", "BA": "Bosnia and Herzegovina", "MK": "North Macedonia", "MD": "Moldova", "AZ": "Azerbaijan",
         "AM": "Armenia", "KZ": "Kazakhstan", "ME": "Montenegro", "AL": "Albania", "XK": "Kosovo", "CY": "Cyprus", "BG": "Bulgaria"}


def decode(s):
    out, last, i = [], [0, 0], 0
    while i < len(s):
        for axis in (0, 1):
            r = shift = 0
            while True:
                b = ord(s[i]) - 63
                i += 1
                r |= (b & 31) << shift
                shift += 5
                if b < 32:
                    break
            last[axis] += ~(r >> 1) if r & 1 else r >> 1
        out.append((last[0] / 1e5, last[1] / 1e5))
    return out


text = (root / "road-countries.js").read_text(encoding="utf8")
areas = [(a[0], a[1:5], [decode(r) for r in a[5]]) for a in json.JSONDecoder().raw_decode(text[text.index("[["):])[0]]


def country(x, y):
    for code, (west, south, east, north), rings in areas:
        if west <= x <= east and south <= y <= north:
            hit = False
            for ring in rings:
                for (ax, ay), (bx, by) in zip(ring, ring[1:] + ring[:1]):
                    if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
                        hit = not hit
            if hit:
                return NAMES.get(code[:2])


def xy(p):
    return [round(p["lon"], 6), round(p["lat"], 6)]


folder, *extra = map(Path, sys.argv[1:])
french = [f for f in extra if f.suffix == ".csv"]
extra = [f for f in extra if f.suffix != ".csv"]
live, date = set(), "9"
for f in folder.glob("rel_*.json"):
    d = json.loads(f.read_text(encoding="utf8"))
    assert not d.get("remark")
    live |= {e["id"] for e in d["elements"]}
    date = min(date, d["osm3s"]["timestamp_osm_base"])
target = root / "average-europe.geojson"
data = json.loads(target.read_text(encoding="utf8"))
have = {f["properties"]["osm"] for f in data["features"]}
gone = {o for o in have if o.startswith("relation/") and int(o[9:]) not in live}
lost = Counter({f["properties"]["osm"]: f["properties"]["country"] for f in data["features"] if f["properties"]["osm"] in gone}.values())
features = [f for f in data["features"] if f["properties"]["osm"] not in gone]
js = (root / "eu-tracks.js").read_text(encoding="utf8")
rows = json.loads(js[js.index("[["):js.rindex(";")])
rows = [r for r in rows if "relation/" + str(r[0]) not in gone]
devices = {tuple(f["geometry"]["coordinates"]) for f in features if f["geometry"]["type"] == "Point"}
added, tracked = Counter(), Counter()
for f in extra:
    for el in json.loads(f.read_text(encoding="utf8"))["elements"]:
        tags, members = el["tags"], el.get("members", [])
        osm = "relation/" + str(el["id"])
        if osm in have or tags.get("disused") == "yes":
            continue
        have.add(osm)
        nodes = [m for m in members if m["type"] == "node" and "lat" in m]
        places = [m for m in nodes if m["role"] == "device"] or [m for m in nodes if m["role"] in ("from", "to")]
        lines = [[xy(p) for p in m["geometry"]] for m in members if m["role"] == "section" and m["type"] == "way"
                 and len(m.get("geometry") or []) >= 2 and all(m["geometry"])]
        if not lines and not places:
            continue
        name = country(*(xy(places[0]) if places else lines[0][0]))
        if name in (None, "Bulgaria"):
            continue
        added[name] += 1
        props = {"country": name, "osm": osm}
        speed = mapped_limit(tags)
        if speed is not None:
            props["limitKmh"] = speed
        if lines:
            features.append({"type": "Feature", "properties": props, "geometry": {"type": "MultiLineString", "coordinates": lines}})
            row = tracking.section(el)
            if row:
                rows.append(row + [name])
                tracked[name] += 1
        for p in places:
            if tuple(xy(p)) not in devices:
                devices.add(tuple(xy(p)))
                features.append({"type": "Feature", "properties": dict(props, role=p["role"]), "geometry": {"type": "Point", "coordinates": xy(p)}})
official = 0
for f in french:
    mapped = [q for x in features for q in ([x["geometry"]["coordinates"]] if x["geometry"]["type"] == "Point" else
              [c for line in x["geometry"]["coordinates"] for c in line])]
    for line in f.read_text(encoding="latin1").splitlines()[1:]:
        number, kind, _, limit, lat, lon = line.split(";")
        x, y = float(lon), float(lat)
        osm = "FR/" + number
        if kind != "ETVM" or osm in have or country(x, y) != "France":
            continue
        if any(abs(q[1] - y) < .0045 and abs(q[0] - x) < .0065 for q in mapped):
            continue
        features.append({"type": "Feature", "properties": {"country": "France", "osm": osm, "limitKmh": int(limit), "role": "device"},
                         "geometry": {"type": "Point", "coordinates": [round(x, 6), round(y, 6)]}})
        official += 1
if french:
    data["attribution"] = data["attribution"].split(";")[0] + "; Ministère de l’Intérieur (FR), Licence Ouverte 2.0"
data["features"], data["sourceDate"] = features, date
target.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf8")
(root / "eu-tracks.js").write_text(js[:js.index("[[")] + json.dumps(rows, separators=(",", ":")) + ";\n", encoding="utf8")
print("added", sum(added.values()), dict(added), "\ntracked", dict(tracked), "\ngone", sum(lost.values()), dict(lost), "\nrows", len(rows), "date", date, "official French points", official)
