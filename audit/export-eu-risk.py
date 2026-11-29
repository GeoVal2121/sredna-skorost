"""Prepare geoBoundaries municipality outlines and three interior forecast samples.

Inputs: directory of ISO3.json gbOpen simplified collections, release metadata,
output website root. One spatial file per degree; load near the viewed location.
"""
import json,math,sys
from collections import defaultdict
from pathlib import Path


def interior_samples(rings):
    outer=rings[0]
    ys=[p[1] for p in outer]
    points=[]
    for f in (.5,.25,.75,.375,.625,.125,.875):
        y=round(min(ys)+(max(ys)-min(ys))*f,5)
        # Intersections of all rings naturally exclude any holes.
        xs=sorted(a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1]) for ring in rings for a,b in zip(ring,ring[1:]) if (a[1]>y)!=(b[1]>y))
        spans=list(zip(xs[::2],xs[1::2]))
        if not spans:continue
        a,b=max(spans,key=lambda pair:pair[1]-pair[0]);x=round((a+b)/2,5)
        if a<x<b and [x,y] not in points:points.append([x,y])
        if len(points)==3:return points


def export(src,meta,root):
    tiles=defaultdict(list);samples={};credits={}
    metadata=json.loads(Path(meta).read_text(encoding="utf8"))
    for p in sorted(Path(src).glob("*.json")):
        features=json.loads(p.read_text(encoding="utf8"))["features"]
        record=next(r for r in metadata if r["boundaryISO"]==p.stem and r["boundaryType"]==features[0]["properties"]["shapeType"])
        credits[p.stem]={k:record[k] for k in ("boundarySource","boundaryLicense","licenseSource","boundaryYearRepresented","gjDownloadURL")}
        for f in features:
            props=f["properties"];g=f["geometry"]
            polygons=[g["coordinates"]] if g["type"]=="Polygon" else g["coordinates"]
            polygons=[[[[round(x,5),round(y,5)] for x,y,*_ in ring] for ring in poly] for poly in polygons]
            # Use the largest component for three samples, including in coastal municipalities.
            def area(poly):
                r=poly[0];return abs(sum(a[0]*b[1]-b[0]*a[1] for a,b in zip(r,r[1:])))
            polys=sorted(polygons,key=area,reverse=True)
            points=interior_samples(polys[0])
            if not points:continue
            xs,ys=zip(*(v for poly in polys for v in poly[0]));w,s,e,n=min(xs),min(ys),max(xs),max(ys)
            if s<30 or n>87 or w< -36 or e>78:continue
            key=props["shapeID"];samples[key]=points
            obj={"type":"Feature","properties":{"name":props["shapeName"],"id":key,"bbox":[w,s,e,n],"samples":points},"geometry":{"type":"MultiPolygon","coordinates":polys}}
            for y in range(math.floor(s),math.floor(n)+1):
                for x in range(math.floor(w),math.floor(e)+1):
                    tiles[f"{y}_{x}"].append(obj)
    root=Path(root);target=root/"risk-areas";target.mkdir(exist_ok=True)
    def save(p,d):p.write_text(json.dumps(d,ensure_ascii=False,separators=(",",":")),encoding="utf8")
    save(target/"index.json",sorted(tiles));save(target/"sources.json",credits)
    for tile,items in tiles.items():save(target/(tile+".json"),items)
    save(root/"netlify/functions/europe-risk-points.json",samples)
    print(len(samples),"municipal areas",len(credits),"countries",len(tiles),"tiles")
if __name__=="__main__":export(*sys.argv[1:])
