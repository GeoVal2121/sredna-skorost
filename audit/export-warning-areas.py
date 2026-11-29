"""Natural Earth 1:50m public-domain outlines for choosing a national MeteoAlarm feed."""
import json, math, sys
from pathlib import Path

def simplify(points, tolerance=.005):
    if len(points)<3: return points
    (x,y),(u,v)=points[0],points[-1]
    dx,dy=u-x,v-y
    length=dx*dx+dy*dy
    def distance(p):
        t=max(0,min(1,((p[0]-x)*dx+(p[1]-y)*dy)/length)) if length else 0
        return math.hypot(p[0]-x-t*dx,p[1]-y-t*dy)
    i=max(range(1,len(points)-1),key=lambda n:distance(points[n]))
    if distance(points[i])<=tolerance: return [points[0],points[-1]]
    return simplify(points[:i+1])[:-1]+simplify(points[i:])

def main(src,dst):
    feeds=set("andorra austria belgium bosnia-herzegovina bulgaria croatia cyprus czechia denmark estonia finland france germany greece hungary iceland ireland italy latvia lithuania luxembourg malta moldova montenegro netherlands republic-of-north-macedonia norway poland portugal romania serbia slovakia slovenia spain sweden switzerland ukraine united-kingdom".split())
    aliases={"Bosnia and Herzegovina":"bosnia-herzegovina","North Macedonia":"republic-of-north-macedonia","Macedonia":"republic-of-north-macedonia","Czech Republic":"czechia"}
    out=[]
    for f in json.loads(Path(src).read_text(encoding="utf8"))["features"]:
        name=f["properties"]["ADMIN"]
        slug=aliases.get(name,name.lower().replace(" ","-"))
        if slug not in feeds: continue
        g=f["geometry"]
        for rings in [g["coordinates"]] if g["type"]=="Polygon" else g["coordinates"]:
            xx,yy=zip(*rings[0])
            if max(xx)<-36 or min(xx)>72 or max(yy)<30: continue
            simple=[]
            for ring in rings:
                r=simplify(ring)
                if len(r)<4:r=ring
                simple.append([[round(x,4),round(y,4)] for x,y in r])
            out.append([slug,[min(xx),min(yy),max(xx),max(yy)],simple])
    Path(dst).write_text("// Natural Earth 1:50m, public domain\nvar SS_FEED_AREAS="+json.dumps(out,separators=(",",":"))+";\n",encoding="utf8")
    print(len(set(r[0] for r in out)),"national feeds")
if __name__=="__main__":main(*sys.argv[1:])
