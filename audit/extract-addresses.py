"""Run from publish with osmium, shapely. Input is a Bulgaria OSM extract."""
import osmium as osm
import shapely as geo
import sys, json, collections, math, re
from pathlib import Path

source = Path(sys.argv[1])
factory = osm.geom.WKBFactory()
areas, records = [], []
stream = osm.FileProcessor(str(source)).with_locations('sparse_mem_array').with_areas(
    osm.filter.TagFilter(('boundary','administrative'), ('place','square'), ('type','multipolygon')))
for item in stream.with_filter(osm.filter.KeyFilter('addr:housenumber','highway','place','boundary')):
    tags = item.tags
    if item.is_relation(): continue
    name = tags.get('name:bg') or tags.get('name')
    if item.is_area() and tags.get('boundary')=='administrative' and tags.get('admin_level') in ('5','8'):
        areas.append((tags['admin_level'],name,geo.from_wkb(factory.create_multipolygon(item))))
        continue
    if item.is_area() and item.from_way(): continue
    num = tags.get('addr:housenumber')
    road = tags.get('addr:street') or tags.get('addr:place')
    square = tags.get('place')=='square'
    street = name and (square or tags.get('highway') in ('primary','secondary','tertiary','residential','service','unclassified','living_street','pedestrian','road','trunk','footway','steps','path'))
    if not (num or street): continue
    if item.is_node():
        lat,lon = item.location.lat,item.location.lon
    elif item.is_area():
        point = geo.from_wkb(factory.create_multipolygon(item)).representative_point()
        lat,lon = point.y,point.x
    else:
        pts = [(n.lon,n.lat) for n in item.nodes if n.location.valid()]
        if len(pts)<2: continue
        shape = geo.Polygon(pts) if len(pts)>3 and pts[0]==pts[-1] else geo.LineString(pts)
        point = shape.representative_point() if shape.geom_type=='Polygon' else shape.interpolate(.5, normalized=True)
        lat,lon = point.y,point.x
    city = tags.get('addr:city')
    if num: records.append((lat,lon,city,road or '',num,''))
    if street: records.append((lat,lon,city,name,'','пл.' if square else 'ул.'))
print(len(areas), len(records))

cities=json.loads(Path('bg-settlements.json').read_text(encoding='utf8'))
def clean(s):
    return re.sub(r'\s+',' ',re.sub('[„“”"]','',s or '')).strip()
def norm(s):
    return re.sub(r'^(?:гр\.|с\.|община |град |село )\s*','',clean(s).lower())
byname=collections.defaultdict(list)
for i,r in enumerate(cities):
    for name in r[:2]: byname[norm(name)].append(i)
points=geo.points([(x,y) for y,x,*_ in records])
centers=geo.points([(r[6],r[5]) for r in cities])
inside={}
for level in ['5','8']:
    polygons=[(name,g) for l,name,g in areas if l==level]
    tree=geo.STRtree([g for name,g in polygons])
    places=collections.defaultdict(list)
    for i,j in zip(*tree.query(centers,predicate='within')):
        if level=='5' or norm(polygons[j][0]) in [norm(cities[i][0]),norm(cities[i][1])]: places[j].append(int(i))
    inside[level]={int(i):places[j] for i,j in zip(*tree.query(points,predicate='within')) if places[j]}
nearest=geo.STRtree(geo.points([(r[6]*.74,r[5]) for r in cities])).nearest(geo.points([(x*.74,y) for y,x,*_ in records]))
groups=collections.defaultdict(dict)
skipped=estimated=0
for i,(y,x,city,st,num,kind) in enumerate(records):
    def distance(k): return 111*math.hypot((cities[k][6]-x)*.74,cities[k][5]-y)
    named=byname.get(norm(city),[])
    municipal=inside['5'].get(i,[])
    area=inside['8'].get(i,[])
    candidates=[k for k in named if not municipal or k in municipal] or area or municipal or [int(nearest[i])]
    k=min(candidates,key=distance)
    inferred=k not in named and k not in area
    if distance(k)>(15 if cities[k][2]=='гр.' else 6) and k not in area:
        skipped+=1
        continue
    estimated+=inferred
    st=clean(st)
    m=re.match(r'^(улица |ул\.|булевард |бул\.|площад |пл\.)\s*',st,re.I)
    if m:
        kind={'ул':'ул.','бу':'бул.','пл':'пл.'}[m[1][:2].lower()]
        st=st[m.end():].strip()
    if not st and not num: continue
    group=groups[k].setdefault(st.lower(),[st, set(), [], {}])
    if kind: group[1].add(kind)
    p=[round(y,6),round(x,6),int(inferred)]
    if not num: group[2].append((p,kind))
    else:
        for value in num.split(';'):
            value=clean(value).lstrip('№').strip()
            if value: group[3].setdefault(value,[]).append(p)
shards=collections.defaultdict(dict)
counts=collections.Counter()
for k,streets in groups.items():
    out=[]
    pending=list(streets.values())
    for st,kinds,segments,numbers in pending:
        if len(kinds)>1 and segments:
            split={kind:[st,{kind},[],{}] for kind in sorted(kinds)}
            for p,kind in segments: split[kind][2].append((p,kind))
            for value,pts in numbers.items():
                for p in pts:
                    road,kind=min(segments,key=lambda item:math.hypot(p[0]-item[0][0],.74*(p[1]-item[0][1])))
                    split[kind][3].setdefault(value,[]).append(p)
            pending.extend(split.values())
            continue
        parts=[p for p,kind in segments]
        prefix=next((v for v in ['бул.','пл.','ул.'] if v in kinds),'')
        label=(prefix+' '+st).strip() if st else 'Без име на улица'
        houses=[]
        for value,pts in numbers.items():
            kept=[]
            for p in sorted(pts,key=lambda p:p[2]):
                if not any(math.hypot(p[0]-q[0],.74*(p[1]-q[1]))<.00015 for q in kept): kept.append(p)
            houses.extend([[value,*p] for p in kept])
        coords=parts or [h[1:] for h in houses]
        if not coords: continue
        mid=[sum(c)/len(coords) for c in zip(*coords)]
        center=min(coords,key=lambda p:(p[2],math.hypot(p[0]-mid[0],p[1]-mid[1])))
        out.append([label,*center,houses])
        counts[prefix if st else 'unnamed']+=1
        counts['numbers']+=len(houses)
    shards[k%256][str(k)]=out
folder=Path('bg-addresses')
folder.mkdir(exist_ok=True)
for bucket,rows in shards.items():
    (folder/f'{bucket}.json').write_text(json.dumps(rows,ensure_ascii=False,separators=(',',':')),encoding='utf8')
print(len(groups),len(shards),counts,'estimated records',estimated,'skipped',skipped)
