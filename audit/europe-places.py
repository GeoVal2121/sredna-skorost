"""python audit/europe-places.py cities500.zip (GeoNames CC BY 4.0)"""
import collections,json,sys,unicodedata,zipfile
from pathlib import Path

countries=set('AL AD AM AT AZ BY BE BA HR CY CZ DK EE FI FR GE DE GR HU IS IE IT KZ XK LV LI LT LU MT MD MC ME NL MK NO PL PT RO RU SM RS SK SI ES SE CH TR UA GB VA'.split())
def key(s):
    return ''.join(c for c in unicodedata.normalize('NFD',s.lower()) if unicodedata.category(c)!='Mn').replace('ß','ss').replace('ł','l').replace('ø','o').replace('ı','i').replace('đ','d').replace('ς','σ')

buckets=collections.defaultdict(list)
counts=collections.Counter()
with zipfile.ZipFile(sys.argv[1]) as archive:
    for line in archive.open('cities500.txt'):
        row=line.decode('utf8').split('\t')
        code,name,lat,lon,pop=row[8],row[1],float(row[4]),float(row[5]),int(row[14])
        if code not in countries or not -36<=lon<78 or not 30<=lat<87 or row[7] in ('PPLX','PPLH','PPLQ'):continue
        names={key(name),key(row[2])}
        for alias in row[3].split(','):
            if len(alias)<2 or len(alias)>60:continue
            if (pop>=10000 and not alias.isupper()) or '\u0370'<=alias[0]<='\u052f':
                if alias[0].isascii() or '\u00c0'<=alias[0]<='\u052f':names.add(key(alias))
        counts[code]+=1
        for first in sorted({s[0] for s in names if s and s[0].isalpha()}):
            aliases=sorted(s for s in names if s.startswith(first))
            buckets[ord(first)].append([name,code,lat,lon,pop,aliases])
folder=Path('eu-places')
folder.mkdir(exist_ok=True)
for k,rows in buckets.items():
    rows.sort(key=lambda r:-r[4])
    (folder/f'{k}.json').write_text(json.dumps(rows,ensure_ascii=False,separators=(',',':')),encoding='utf8')
print(sum(counts.values()),len(counts),countries-counts.keys(),len(buckets))
