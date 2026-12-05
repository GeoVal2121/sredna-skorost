"""Fetch directed OSM road polylines from public portal references.
Usage: python fetch-italy-tutor-roads.py tutor_locations_all.geojson output_directory
One request per second or slower. Cached results correspond to the May 2026 import.
"""
import hashlib,json,sys,pathlib,time,math,requests
source,target=map(pathlib.Path,sys.argv[1:])
assert hashlib.sha256(source.read_bytes()).hexdigest()=='21943d6721ede8cba072e443195e56c90e7494469e6b76e7212280a875322191'
fs=json.loads(source.read_bytes())['features']
target.mkdir(exist_ok=True)
def distance(a,b):
 return math.hypot((a[0]-b[0])*111195*math.cos(math.radians(a[1])),(a[1]-b[1])*111195)
def bearing(a,b):
 return round(math.degrees(math.atan2((b[0]-a[0])*math.cos(math.radians(a[1])),b[1]-a[1])))%360
s=requests.Session();s.headers['User-Agent']='SrednaSkorost/1.0 italian road geometry verification'
for i,f in enumerate(fs):
 path=target/f'{i}.json'
 if path.exists():continue
 geom=f['geometry']['coordinates']; a,b=geom[0],geom[-1]
 if distance(a,b)<40:continue
 mid=len(geom)//2
 coords=[a,geom[mid],b]
 dirs=[bearing(a,next(x for x in geom if distance(a,x)>15)),bearing(geom[mid-1],geom[mid+1]),bearing(next(x for x in reversed(geom) if distance(b,x)>15),b)]
 try:
  r=s.get('https://routing.openstreetmap.de/routed-car/route/v1/driving/'+';'.join(','.join(map(str,x)) for x in coords),params={'bearings':';'.join(str(d)+',40' for d in dirs),'radiuses':'60;60;60','overview':'full','geometries':'geojson'},timeout=14)
  d=r.json()
  if d.get('code')=='Ok':path.write_text(json.dumps(d['routes'][0]['geometry']['coordinates'],separators=(',',':')))
  else:print(i,d.get('code'),flush=True)
 except Exception as e:print(i,str(e)[:90],flush=True)
 time.sleep(1.05)
print('fetched',len(list(target.glob('*.json'))))
