"""Compare the NTU section limits with the reviewed entries. Optional argument: local KML."""
import html
import json
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

catalogue = json.loads((Path(__file__).resolve().parents[1] / "docs/bg-section-limits.json").read_bytes())
if len(sys.argv) > 1:
    source = Path(sys.argv[1]).read_bytes()
else:
    with urllib.request.urlopen(catalogue["source"], timeout=30) as response:
        source = response.read()

expected = {}
for row in catalogue["sections"]:
    for name in set(row["sourceNames"]) - {None}:
        forward, reverse = row["sourceNames"]
        # The I-8 value is recorded for detecting corrections; the app withholds it.
        offsets = [i for i, n in enumerate((forward, reverse)) if n == name]
        speeds = {row["limits"][i] for i in offsets}
        speed = catalogue["withheldSourceValues"].get(name) if speeds == {None} else speeds.pop()
        expected[name] = (row["road"], speed, forward == reverse)

found = {}
for place in ET.fromstring(source).findall(".//{*}Placemark"):
    name = place.findtext("{*}name", "").strip()
    description = html.unescape(place.findtext("{*}description", ""))
    text = " ".join(re.sub("<[^>]+>", " ", description).split())
    if name not in expected and "Ограничение на скоростта по категории" not in text:
        continue
    road = re.search(r"Път\s+(\S+)", text)
    limit = re.search(r"Категория\s+[АA],\s*[АA]2,\s*[ВB]\s*[-–]\s*(\d+)\s*km/h", text)
    value = (road[1].replace("А", "A") if road else None, int(limit[1]) if limit else None, "двете посоки" in text)
    if name in found and found[name] != value:
        raise SystemExit(f"Conflicting source records: {name}")
    found[name] = value

differences = [f"{name}: {expected.get(name)} -> {found.get(name)}"
               for name in sorted(expected.keys() | found.keys()) if expected.get(name) != found.get(name)]
if differences:
    raise SystemExit("NTU limits require review:\n" + "\n".join(differences))
print(f"OK: {len(expected)} NTU entries, category B, roads and directions")
