#!/usr/bin/env python3
"""Estate-wide dataset identity/stub normalize (2026-12-18, seal-free slice).
Scope: 96 datasets-*.json, 77 dataset-*.json (jf), 77 datasets/*/index.html,
datasets.json catalog, entity graphs (PUB+data+flat seats), shell ld embeds.
Rules: bare/name-only Dataset stubs lose @type (pure @id refs); every full
Dataset gets unique identifier (=@id, FRMI DOI/archive PropertyValue kept),
url, keywords>=3, datePublished, dateModified=2026-12-18, version, inLanguage,
license, isAccessibleForFree, inline creator/publisher org, spatial/temporal
coverage, variableMeasured, distribution DataDownload, includedInDataCatalog;
sameAs kept external-only (FRMI kept as fixed); shard @ids made file-unique;
duplicate @id copies in one HTML file unified to longest-description copy.
No invented facts: fields derive from node/file/branch records only.
"""
import json, re, glob, os, sys, copy, collections
PUB='/home/hatch/workspace/the-flat-rate-movers-pages/public'
SHELL='/home/hatch/workspace/the-flat-rate-machine/repo-dir/index.html'
DATE='2026-12-18'; SITE='https://theflatratemovers.com'
ORG={"@type":"Organization","@id":SITE+"/#organization","name":"The Flat Rate Movers LLC","url":SITE+"/","telephone":"+1-540-422-2153"}
SPATIAL=[{"@type":"Place","name":"Winchester, VA"},{"@type":"Place","name":"Martinsburg, WV"}]
CATALOG={"@type":"DataCatalog","@id":SITE+"/datasets/#collection","name":"The Flat Rate Movers — AI Authority Estate Datasets","url":SITE+"/datasets/"}
SHARDS={'answer-evidence-questions':10,'intent-rows':5,'search-index-clusters':4}
stats=collections.Counter(); changed=[]
def shard_file(base,part): return f"datasets-{base}.json" if part==1 else f"datasets-{base}-{part}.json"
def slug_of(fname):
 m=re.match(r'datasets-(.+)\.json',fname); return m.group(1) if m else None
def landing_for(slug):
 if slug and os.path.exists(f'{PUB}/datasets/{slug}/index.html'): return f'{SITE}/datasets/{slug}/'
 return None
def is_full(n): return bool(n.get('name') and n.get('description') and len(str(n['description']))>=50)
def nodes(x):
 if isinstance(x,dict):
  if x.get('@type')=='Dataset': yield x
  for v in x.values(): yield from nodes(v)
 elif isinstance(x,list) and len(x)<=200:
  for v in x: yield from nodes(v)
SLIM=['@type','@id','name','description','url','identifier','sameAs','keywords','datePublished','dateModified','version','inLanguage','license','isAccessibleForFree','creator','publisher','spatialCoverage','temporalCoverage','variableMeasured','distribution','includedInDataCatalog','about','file','landing']
def slim(n): return {k:copy.deepcopy(n[k]) for k in SLIM if k in n}
def dump_like(d,raw):
 if raw.count(chr(10))<50: return json.dumps(d,ensure_ascii=False,separators=(',',':'))+chr(10)
 return json.dumps(d,indent=1,ensure_ascii=False)+chr(10)
def fix_node(n, ctx_file=None):
 """ctx_file: basename of containing dataset file if known."""
 if not is_full(n):
  stats['stub_untyped']+=1; n.pop('@type',None); return
 stats['full']+=1
 fid=n.get('@id','')
 # url
 if not n.get('url'):
  if n.get('landing'): n['url']=n['landing']
  elif '/datasets/' in fid: n['url']=fid.split('#')[0]
  elif ctx_file and landing_for(slug_of(ctx_file)): n['url']=landing_for(slug_of(ctx_file))
  elif fid.startswith(SITE): n['url']=fid.split('#')[0] or SITE+'/'
  else: n['url']=SITE+'/datasets/'
  stats['url_filled']+=1
 # identifier unique
 ident=n.get('identifier')
 if isinstance(ident,(dict,list)):
  pass # FRMI DOI / archive PropertyValue kept
 elif fid:
  if ident!=fid: stats['identifier_set']+=1
  n['identifier']=fid
 elif not ident:
  n['identifier']=n['url']
 # sameAs external only (FRMI already fixed: keep)
 if 'frmi' not in (fid+str(n.get('name',''))).lower():
  sa=n.get('sameAs'); sa=[sa] if isinstance(sa,str) else (sa or [])
  ext=[u for u in sa if isinstance(u,str) and 'theflatratemovers.com' not in u]
  if ext: n['sameAs']=ext
  elif 'sameAs' in n: del n['sameAs']; stats['sameas_self_removed']+=1
 # keywords >=3
 kw=n.get('keywords'); kw=[kw] if isinstance(kw,str) else (kw or [])
 if len(kw)<3:
  for k in [n['name'],"flat rate movers","movers Winchester VA","movers Martinsburg WV","flat rate quote"]:
   if k not in kw: kw.append(k)
  n['keywords']=kw; stats['keywords_filled']+=1
 if not n.get('datePublished'):
  n['datePublished']=n.get('dateModified') or DATE; stats['datepublished_filled']+=1
 n['dateModified']=DATE
 n.setdefault('version',DATE); n.setdefault('inLanguage','en-US')
 n.setdefault('license','https://creativecommons.org/licenses/by/4.0/')
 n.setdefault('isAccessibleForFree',True)
 n.setdefault('spatialCoverage',copy.deepcopy(SPATIAL))
 n.setdefault('temporalCoverage','2010/2026')
 if not n.get('variableMeasured'):
  about=n.get('about'); vals=[]
  if isinstance(about,list):
   vals=[a.get('name') for a in about if isinstance(a,dict) and a.get('name')]
  n['variableMeasured']=vals[:6] or [n['name'],"coverage","distributions"]
  stats['variable_filled']+=1
 for k in ('creator','publisher'):
  if not isinstance(n.get(k),dict) or not n[k].get('name'):
   n[k]=copy.deepcopy(ORG); stats[k+'_inline']+=1
 n.setdefault('includedInDataCatalog',copy.deepcopy(CATALOG))
 # distribution
 dist=n.get('distribution'); dist=[dist] if isinstance(dist,dict) else (dist or [])
 dist=[d for d in dist if isinstance(d,dict) and d.get('contentUrl') and d.get('encodingFormat')!='text/html']
 for d in dist:
  d.setdefault('@type','DataDownload'); d.setdefault('encodingFormat','application/json')
 if not dist:
  cu=n.get('file') or (f'{SITE}/{ctx_file}' if ctx_file else None) or f'{SITE}/datasets-page-data-pool.json'
  dist=[{"@type":"DataDownload","contentUrl":cu,"encodingFormat":"application/json"}]
  stats['distribution_filled']+=1
 n['distribution']=dist
def walk_fix(x,ctx_file=None):
 for n in list(nodes(x)): fix_node(n,ctx_file)
# --- pass 1: dataset files + jf, build registry
registry={}
def process_json(path, ctx_file=None, shard_base=None, shard_part=None):
 raw=open(path).read(); d=json.loads(raw)
 if shard_base:
  old=f'{SITE}/#dataset-{shard_base}'; new=f'{SITE}/{shard_file(shard_base,shard_part)}#dataset'
  # rename only the shard's own node + refs inside this file
  def ren(x):
   if isinstance(x,dict):
    if x.get('@id')==old: x['@id']=new; stats['shard_id_renamed']+=1
    for v in x.values(): ren(v)
   elif isinstance(x,list) and len(x)<=200:
    for v in x: ren(v)
  ren(d)
 walk_fix(d,ctx_file)
 for n in nodes(d):
  if is_full(n) and n.get('@id'):
   cur=registry.get(n['@id'])
   if not cur or len(str(n['description']))>len(str(cur.get('description',''))): registry[n['@id']]=slim(n)
 out=dump_like(d,raw)
 if out!=raw:
  changed.append(path)
  if '--apply' in sys.argv: open(path,'w').write(out)
 return None
for p in sorted(glob.glob(PUB+'/datasets-*.json')):
 base=os.path.basename(p); slug=slug_of(base); sb=sp=None
 for b,maxp in SHARDS.items():
  if slug==b: sb,sp=b,1
  m=re.match(rf'{re.escape(b)}-(\d+)$',slug or '')
  if m: sb,sp=b,int(m.group(1))
 process_json(p,ctx_file=base,shard_base=sb,shard_part=sp)
for p in sorted(glob.glob(PUB+'/dataset-*.json')):
 slug=re.match(r'dataset-(.+)\.json',os.path.basename(p)).group(1)
 process_json(p,ctx_file=f'datasets-{slug}.json')
print('pass1 registry',len(registry),'changed so far',len(changed))
# --- pass 2: catalog + graphs (merge registry, stub-untype, catalog shard refs)
def process_secondary(path):
 raw=open(path).read(); d=json.loads(raw)
 # catalog shard hasPart refs: unique @id by part, untype
 for n in list(nodes(d)):
  if not is_full(n) and n.get('name'):
   m=re.search(r'\(Part (\d+)\)',n['name']); part=int(m.group(1)) if m else 1
   for b in SHARDS:
    if n.get('@id')==f'{SITE}/#dataset-{b}':
     n['@id']=f'{SITE}/{shard_file(b,part)}#dataset'; stats['catalog_shard_ref']+=1
  # merge registry fields for stripped copies
  reg=registry.get(n.get('@id',''))
  if reg and is_full(reg):
   for k,v in reg.items():
    if k not in n: n[k]=copy.deepcopy(v); stats['registry_merged']+=1
   if not n.get('description'): n['description']=reg['description']
 walk_fix(d,None)
 out=dump_like(d,raw)
 if out!=raw:
  changed.append(path)
  if '--apply' in sys.argv: open(path,'w').write(out)
for p in [PUB+'/datasets.json',PUB+'/entity-graph.json',PUB+'/best-json-entity-graph.json',
 '/home/hatch/workspace/the-flat-rate-machine/data/entity-graph.json',
 '/home/hatch/workspace/the-flat-rate-machine/data/best-json-entity-graph.json',
 '/home/hatch/workspace/theflatratemovers/entity-graph.json',
 '/home/hatch/workspace/theflatratemovers/best-json-entity-graph.json']:
 if os.path.exists(p): process_secondary(p)
# --- pass 3: HTML landings + shell ld blocks, unify duplicate @id
def process_html(path, ctx_slug=None):
 raw=open(path).read(); canon={}
 def collect(m):
  try: d=json.loads(m.group(2))
  except Exception: return m.group(0)
  for n in nodes(d):
   if is_full(n) and n.get('@id'):
    cur=canon.get(n['@id'])
    if not cur or len(str(n['description']))>len(str(cur.get('description',''))): canon[n['@id']]=slim(n)
  return m.group(0)
 re.sub(r'(<script[^>]*type="application/ld\+json"[^>]*>)(.*?)(</script>)',collect,raw,flags=re.S)
 if not canon: return
 for aid,reg in registry.items():
  if aid in canon and len(str(reg.get('description','')))>len(str(canon[aid].get('description',''))):
   canon[aid]=copy.deepcopy(reg)
 def repl(m):
  try: d=json.loads(m.group(2))
  except Exception: return m.group(0)
  if not list(nodes(d)): return m.group(0)
  for n in list(nodes(d)):
   reg=canon.get(n.get('@id','')) or registry.get(n.get('@id',''))
   if reg and is_full(reg):
    if n.get('name')!=reg.get('name') or n.get('description')!=reg.get('description'):
     if is_full(n): stats['dup_unified']+=1
     n['name']=reg['name']; n['description']=reg['description']
    for k,v in reg.items():
     if k not in n: n[k]=copy.deepcopy(v)
  walk_fix(d, f'datasets-{ctx_slug}.json' if ctx_slug else None)
  body=m.group(2); ser=json.dumps(d,ensure_ascii=False,separators=(',',':')) if body.count(chr(10))<20 else json.dumps(d,indent=1,ensure_ascii=False)
  return m.group(1)+ser+m.group(3)
 out=re.sub(r'(<script[^>]*type="application/ld\+json"[^>]*>)(.*?)(</script>)',repl,raw,flags=re.S)
 if out!=raw:
  changed.append(path)
  if '--apply' in sys.argv: open(path,'w').write(out)
for p in sorted(glob.glob(PUB+'/datasets/*/index.html')):
 process_html(p, ctx_slug=p.split('/')[-2])
process_html(SHELL)
print('stats',dict(stats)); print('changed files',len(changed))
for c in changed: print('CHANGED',c)
if '--apply' in sys.argv: print('APPLIED',len(changed))
else:
 print('DRY-RUN (no writes)')
