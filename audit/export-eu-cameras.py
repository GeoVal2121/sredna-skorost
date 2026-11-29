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
    # One actual camera per quarter-degree cell for the country overview.
    overview={}
    domestic_file=Path(__file__).resolve().parents[1]/"cameras.js"
    domestic=json.loads(domestic_file.read_text(encoding="utf8").split("var SS_CAMS = ",1)[1].split("];",1)[0]+"]")
    for rows in [*tiles.values(), domestic]:
        for lat,lon,*_ in rows:
            overview.setdefault((math.floor(lat*4),math.floor(lon*4)),[lon,lat])
    # Border cells can otherwise represent only the neighbouring country.
    for f in json.loads(Path(boundaries).read_text(encoding="utf8"))["features"]:
        g=f["geometry"]
        polygons=[g["coordinates"]] if g["type"]=="Polygon" else g["coordinates"]
        def camera_in_country(points):
            for rings in polygons:
                xs,ys=zip(*rings[0])
                west,east,south,north=min(xs),max(xs),min(ys),max(ys)
                for lon,lat in points:
                    if west<=lon<=east and south<=lat<=north and inside(rings[0],lon,lat) and not any(inside(h,lon,lat) for h in rings[1:]):
                        return [lon,lat]
        if not camera_in_country(overview.values()):
            point=camera_in_country([(row[1],row[0]) for rows in tiles.values() for row in rows])
            if point:overview[f["properties"]["ADMIN"]]=point
    features=[{"type":"Feature","geometry":{"type":"Point","coordinates":p},"properties":{"border":isinstance(k,str)}} for k,p in overview.items()]
    (directory/"overview.geojson").write_text(json.dumps({"type":"FeatureCollection","features":features},separators=(",",":")),encoding="utf8")
    for k,rows in tiles.items():
        (directory/(k+".json")).write_text(json.dumps(rows,separators=(",",":"),ensure_ascii=False),encoding="utf8")
    (directory/"index.json").write_text(json.dumps({"date":data["osm3s"]["timestamp_osm_base"],"source":"© OpenStreetMap contributors · ODbL-1.0","tiles":sorted(tiles)}),encoding="utf8")
    print(sum(map(len,tiles.values())),"camera nodes,",len(tiles),"tiles")
if __name__=="__main__":main(*sys.argv[1:])
