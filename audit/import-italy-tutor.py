"""Build the May 2026 Polstrada snapshot. Arguments: police PDF, ASPI HTML,
portal reference GeoJSON, directory of numbered OSRM route responses (coordinate arrays),
Overpass export, output GeoJSON. Geometry is map guidance, not a certified survey.
"""
import csv
import hashlib
import json
import math
import re
import sys
import unicodedata
from difflib import SequenceMatcher
from pathlib import Path
from bs4 import BeautifulSoup
from pypdf import PdfReader

pdf, html, portals, routes, overpass, dest = map(Path, sys.argv[1:])
# Route filenames and the reviewed grouped relations below refer to this reference edition.
assert hashlib.sha256(portals.read_bytes()).hexdigest() == "21943d6721ede8cba072e443195e56c90e7494469e6b76e7212280a875322191"
sources = {
    "list": "https://poliziadistato.it/statics/19/elenco-tratti-controllati-con-il-tutor-maggio-2026.pdf",
    "kilometres": "https://www.autostrade.it/it/tecnologia-sicurezza/sicurezza/il-tutor",
    "portalReference": "https://tutor.dynv6.net/it/index.html",
    "roads": "https://routing.openstreetmap.de/",
    "naples": "https://www.tangenzialedinapoli.it/documents/d/guest/carta-dei-servizi-2025?download=true#page=26",
    "montBlanc": "https://www.tunnelmb.net/public/files/301/01-carta-dei-servizi-ita-2026.pdf#page=6",
}
ref = json.loads(portals.read_bytes())["features"]
pairs = []
for page in PdfReader(pdf).pages:
    for line in page.extract_text(extraction_mode="layout").splitlines():
        columns = re.split(r"\s{4,}", line.strip())
        if len(columns) >= 2:
            pairs.append(tuple(" ".join(c.split()) for c in columns[:2]))
assert len(set(pairs)) == len(pairs) == len(ref) == 204

def norm(s):
    s = unicodedata.normalize("NFKD", s.upper()).encode("ascii","ignore").decode()
    for a,b in [("SANTA MARIA","SM"),("SAN ","S "),("ALLACCIAMENTO","ALL"),("RACCORDO","RAC")]:
        s = s.replace(a,b)
    return re.sub("[^A-Z0-9]","",s).removesuffix("M")

def names(p):
    return norm(p["start"]), norm(p["end"])

def score(pair, candidate):
    return sum(SequenceMatcher(None,a,b).ratio() for a,b in zip(pair,candidate))

def meters(a,b):
    return math.hypot((a[0]-b[0])*111195*math.cos(math.radians((a[1]+b[1])/2)),(a[1]-b[1])*111195)

def length(line):
    return sum(meters(a,b) for a,b in zip(line,line[1:]))

def split_at(line, distance):
    for i,(a,b) in enumerate(zip(line,line[1:])):
        step = meters(a,b)
        if 0 < distance <= step:
            xy = [round(v+(w-v)*distance/step,6) for v,w in zip(a,b)]
            return line[:i+1]+[xy], [xy]+line[i+1:]
        distance -= step
    raise ValueError("Chainage outside road")

labels = [names(f["properties"]) for f in ref]
km = {}
for row in BeautifulSoup(html.read_bytes(),"html.parser").select(".row.intwr")[1:]:
    a,x,b,y = [col.get_text(" ",strip=True) for col in row.find_all("div",recursive=False)]
    key = norm(a),norm(b)
    if key in labels:
        j = labels.index(key)
    else:
        # Operator and police use different N/S junction suffixes in these two southbound names.
        j = {("ALLA15A1SDIRSUD","PARMADIRSUD"):7,("ALLA16A14SDIRSUD","CANOSADIRSUD"):154}[key]
    assert j not in km
    km[j] = [float(v.replace(",",".")) for v in (x,y)]
assert len(km)==178
# Chainages published by Tangenziale di Napoli, in the order of the eight named pairs in its table.
naples = [(1.6,4.32),(4.51,6.65),(6.65,9.68),(15.35,17.35),(17.75,16.35),(13.21,11.42),(9.88,8.14),(4.52,1.6)]
naples_names = ["ARCO FELICE","SOLFATARE","AGNANO","ARENELLA","VIADOTTO CORSO MALTA","CAMALDOLI","FUORIGROTTA","SOLFATARE"]
naples_rows = [i for i,f in enumerate(ref) if f["properties"]["highway"]=="A56"]
for i,n,chain in zip(naples_rows,naples_names,naples,strict=True):
    assert ref[i]["properties"]["start"].startswith(n)
    km[i]=chain

lines = {int(f.stem):json.loads(f.read_bytes()) for f in routes.glob("*.json")}
assert len(lines)==203 and 166 not in lines
# Molfetta -> Bari Nord was mapped as one line. Split at the official Bitonto
# chainage on the southbound road, checking the opposite 663.970 km position.
whole=lines[165]
expected=(km[166][1]-km[165][0])*1000
assert abs(length(whole)-expected)<350
lines[165],lines[166]=split_at(whole,length(whole)*(km[165][1]-km[165][0])*1000/expected)
assert meters(lines[166][0],lines[168][-1])<180

relations = []
for el in json.loads(overpass.read_bytes())["elements"]:
    if el["type"]!="relation" or el.get("tags",{}).get("enforcement")!="average_speed":continue
    ends=[[ [m["lon"],m["lat"]] for m in el["members"] if m["role"]==role and m["type"]=="node"] for role in ("from","to")]
    if all(len(g)==1 for g in ends) and 5<ends[0][0][0]<19 and 35<ends[0][0][1]<49:
        relations.append((el["id"], ends[0][0], ends[1][0]))
combined={44:21894274,45:21894274,46:21894313,47:21894313,48:21894313,49:21894313}
for ids in ([44,45],[46,47,48,49]):
    _,a,b=next(r for r in relations if r[0]==combined[ids[0]])
    assert meters(a,lines[ids[0]][0])<25 and meters(b,lines[ids[-1]][-1])<25
    assert all(meters(lines[i][-1],lines[j][0])<25 for i,j in zip(ids,ids[1:]))

features=[]
used=set()
for a,b in pairs:
    ranked=sorted(((score((norm(a),norm(b)),v),i) for i,v in enumerate(labels)),reverse=True)
    (best,i),(second,_)=ranked[:2]
    assert best>=1.6 and best-second>.07 and i not in used,(a,b,ranked[:2])
    used.add(i)
    line=lines[i]
    p=ref[i]["properties"]
    assert length(line)>500 and all(5<x<19 and 36<y<49 for x,y in line)
    direct=[rid for rid,x,y in relations if max(meters(line[0],x),meters(line[-1],y))<25]
    assert len(direct)<=1
    props={"road":p["highway"],"entry":a,"exit":b,"direction":p["direction"],"approx":p["verified"]!="yes"}
    if i in km:
        props["kmFrom"],props["kmTo"]=km[i]
        official=abs(km[i][1]-km[i][0])*1000
        if abs(length(line)-official)>max(500,.1*official):props["approx"]=True
    if i in [165,166]:props["approx"]=True
    if direct:
        props["osm"]=direct[0]
        if i in km and not props["approx"] and abs(length(line)-official)<.01*official:
            props["tracking"]=True
    elif i in combined:
        props.update(groupOsm=combined[i])
    if i in naples_rows:props.update(lightLimit=80,limitSource="naples")
    if p["highway"]=="A5":
        props.update(limitSource="montBlanc",tunnelLimit=70,exitLimit=50 if p["direction"]=="nord" else 40)
    features.append({"type":"Feature","properties":props,"geometry":{"type":"LineString","coordinates":line}})
assert len(used)==204 and sum("osm" in f["properties"] for f in features)==3
dest.write_text(json.dumps({"type":"FeatureCollection","listDate":"2026-05-27","sources":sources,"attribution":"Polizia di Stato; portal reference: nesgo.sn; road geometry: OpenStreetMap contributors (ODbL), OSRM","features":features},ensure_ascii=False,separators=(",",":")),encoding="utf8")
with dest.with_suffix(".csv").open("w",encoding="utf-8-sig",newline="") as out:
    w=csv.writer(out);w.writerow(["Магистрала","Вход","Изход","Посока","Начален км","Краен км","Съществуваща OSM отсечка","Част от OSM отсечка","Лимит до 3,5 т (км/ч)","Лимит в тунела","Лимит при изхода","Източник за ограничението","Приблизителни граници"])
    for f in features:
        p=f["properties"]
        w.writerow([p.get(k) for k in ("road","entry","exit","direction","kmFrom","kmTo","osm","groupOsm","lightLimit","tunnelLimit","exitLimit")]+[sources.get(p.get("limitSource")),p["approx"]])
