"""Build spatial camera tiles from the European OSM highway=speed_camera snapshot."""
import json, math, re, sys
from pathlib import Path
from collections import defaultdict

def main(raw, boundaries, dest):
    data=json.loads(Path(raw).read_text(encoding="utf8"))
    assert data["elements"] and not data.get("remark")
    bg=next(f["geometry"] for f in json.loads(Path(boundaries).read_text(encoding="utf8"))["features"] if f["properties"]["ADMIN"]=="Bulgaria")
    def inside(r,x,y):
        return sum((a[1]>y)!=(b[1]>y) and x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0] for a,b in zip(r,r[1:]))%2
    tiles=defaultdict(list)
    for e in data["elements"]:
        t=e["tags"]; y,x=e["lat"],e["lon"]
        if t.get("highway")!="speed_camera" or t.get("disused")=="yes":continue
        if 22<=x<=29 and 41<=y<=45 and any(inside(p[0],x,y) and not any(inside(h,x,y) for h in p[1:]) for p in ([bg["coordinates"]] if bg["type"]=="Polygon" else bg["coordinates"])):continue
        m=re.fullmatch(r"(\d+)\s*(mph|km/h)?",t.get("maxspeed",""))
        v=round(int(m[1])*(1.609344 if m[2]=="mph" else 1),2) if m and not t.get("maxspeed:conditional") else None
        tiles[f"{math.floor(y/4)}_{math.floor(x/4)}"].append([round(y,6),round(x,6),v if v and 0<v<=160 else None,t.get("addr:city",""),t.get("name","OpenStreetMap"),e["id"]])
    directory=Path(dest);directory.mkdir(exist_ok=True)
    for k,rows in tiles.items():
        (directory/(k+".json")).write_text(json.dumps(rows,separators=(",",":"),ensure_ascii=False),encoding="utf8")
    (directory/"index.json").write_text(json.dumps({"date":data["osm3s"]["timestamp_osm_base"],"source":"© OpenStreetMap contributors · ODbL-1.0","tiles":sorted(tiles)}),encoding="utf8")
    print(sum(map(len,tiles.values())),"camera nodes,",len(tiles),"tiles")
if __name__=="__main__":main(*sys.argv[1:])
