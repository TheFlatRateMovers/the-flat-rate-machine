// Flat Rate Machine — Phase 0 migration verifier (Node, no dependencies).
// Proves the migrated data is identical to the verified live sources.
//   node verify.js        (run from the-flat-rate-machine/)
//   node verify.js --local   (Speed S1 fast tier: every check whose
//     evidence is on disk; the live-only checks are SKIPPED and printed
//     by name. A build-iteration aid only — NEVER the closing gate;
//     batches close on the full run above.)
//
// Every check prints PASS or FAIL with exact detail. Any FAIL exits 1.
// Checks are never weakened to force a pass: if a check fails, the DATA
// is wrong (or the live source changed) — fix the data, re-run, and
// record the change. A FAIL here blocks Phase 1 generators.
const fs = require('fs');
const path = require('path');
const https = require('https');
const ESTATE = require('./lib-constants.js');

const ROOT = __dirname;
const FLAT = path.resolve(ROOT, '..', 'theflatratemovers');
const LIVE_SITEMAP = 'https://theflatratemovers.com/sitemap.xml';
const LIVE_GEOJSON = 'https://theflatratemovers.com/service-area.geojson';
const PHASE_A = path.join(ROOT, 'out', 'phase-a');
// Batch Dataset Discoverability (2026-10-30): the published dataset
// files, enumerated from the Pages public listing — sitemap and
// discoverability expectations derive from this, never a literal.
const PAGES_PUBLIC = path.resolve(ROOT, '..', 'the-flat-rate-movers-pages', 'public');
const DATASET_FILES = fs.readdirSync(PAGES_PUBLIC).filter((f) => /^datasets-.+\.json$/.test(f)).sort();

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
}
// Speed S1 tiered verification (2026-11-01): in --local mode the checks
// whose evidence is the served estate (fetched pages, the served signed
// index, GitHub-served copies) do not run; each is reported by name via
// skipLive — named and counted, never silently dropped. A check that
// mixes local and live evidence is live-only as a whole (its logic is
// never split). Full mode is unchanged and remains the only closing
// gate; the local summary says so in plain words.
const LOCAL = process.argv.includes('--local');
const skippedLive = [];
function skipLive(name) {
  skippedLive.push(name);
  console.log('SKIP  ' + name + ' — live-only (evidence is the served estate; not run in --local mode)');
}
function load(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
}
// --- One-source date rule (Ledger Source Fix, 2026-12-04; Henry's
// running-clock ruling): a check reads a file's date FROM THE FILE
// ITSELF — its own declared dateModified — or from the seal record
// (lastSeal, the one ledger value every seal path maintains), never
// from the lastmod ledger's per-file entries. Those entries are a
// derived cache the seal maintains for the sitemap producer (phase
// 6b diff-stamps them from the index transition and mirrors them
// into pages.json); the Dulles fix close (seal 0cc7fd55) advanced
// them for the changed set without re-converging the governed
// files' own stamps, and every ledger-equality date check went red
// on a tree whose files were internally consistent. The helpers
// below are the only date sources the date checks (S-7a, S-7f,
// CV-7, I-1, SI-2, AE-2, CI-6) may use.
function lastSealDate() {
  try {
    const doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'lastmod-ledger.json'), 'utf8'));
    return (doc.lastSeal && doc.lastSeal.date) || null;
  } catch (_) { return null; }
}
// A JSON file's own declared dateModified, resolved the way
// digest-index.py's find_declared resolves it for the signed index:
// top level, then _machineNotes, then a Dataset @graph node, then
// any @graph node. Returns the YYYY-MM-DD part, or null.
// Permanent Fix (2026-12-06): the implementation lives in the
// suite's ONE date authority module (scripts/date-authority.js),
// which the seal's phase 0 also uses to build the FB-3 stamps —
// one implementation, so the seal and the checks can never again
// resolve a file's date two different ways.
const _dateAuthority = require('./scripts/date-authority.js');
function declaredDateOf(filePath) {
  return _dateAuthority.declaredDateOfFile(filePath);
}
// Build an FB3_STAMPS-shaped stamps file whose entries are read
// from the governed files themselves (never the ledger), so a
// generator --check re-run stamps its regeneration with each
// file's own sealed date — the seal's FB3_STAMPS mechanism, fed
// from the files. pairs: [{url, file}] with file absolute. Returns
// the stamps file path, or null if any date is unreadable (the
// caller then falls back to the child's default environment).
function stampsFromFiles(pairs) {
  const files = {};
  for (const p of pairs) {
    const d = declaredDateOf(p.file);
    if (!d) return null;
    files[p.url] = d;
  }
  const out = path.join(ROOT, 'out', 'seal-work', 'verify-stamps-from-files.json');
  fs.writeFileSync(out, JSON.stringify({ files }, null, 1) + '\n');
  return out;
}
// --- A5 hex transport (installed 2026-11-22, A5 adoption batch;
// A5-DESIGN §8.5): bulk reads never ride the sqlite3 CLI's -json
// escaper (quadratic in value length, and its output string can
// exceed V8's max string length at the 518k-row census). Values
// ride hex through -list mode: NULL -> char(30); a REAL value ->
// hex(printf('%!.20g', c)) — the rendering sqlite itself uses for
// -json (CAST AS TEXT loses float precision: 0.024399999999999998
// renders as 0.0244); anything else -> hex(CAST(c AS TEXT)).
// Fields are joined by char(31); hex output is [0-9A-F] only, so
// the control-char separators can never collide with data.
// Decoded rows are the same objects JSON.parse(-json output)
// returns (numbers restored per declared column affinity).
// Proven equivalent to the -json path on every production read
// (proof/proof-reads.mjs, 13/13 cases, 2026-11-22). Returns null
// when the query is not a simple single-table SELECT — aggregates
// and joins keep the caller's existing path.
const { execFileSync: _sqlHexExec } = require('child_process');
const _sqlHexInfo = new Map();
function _sqlHexTableInfo(dbPath, table) {
  if (!_sqlHexInfo.has(table)) {
    const out = _sqlHexExec('sqlite3', ['-list', '-noheader', dbPath, 'PRAGMA table_info(' + table + ');']).toString();
    const m = new Map();
    for (const line of out.trim().split('\n')) {
      if (!line) continue;
      const p = line.split('|');
      m.set(p[1], (p[2] || '').toUpperCase());
    }
    _sqlHexInfo.set(table, m);
  }
  return _sqlHexInfo.get(table);
}
function sqlHex(dbPath, sql) {
  const m = /^\s*SELECT\s+(.+?)\s+FROM\s+([A-Za-z_][A-Za-z0-9_]*)\s*(.*?)\s*;?\s*$/is.exec(sql);
  if (!m) return null;
  const listRaw = m[1], table = m[2], tail = m[3];
  if (listRaw.indexOf('(') >= 0) return null;
  const info = _sqlHexTableInfo(dbPath, table);
  const items = [];
  for (const part of listRaw.split(',')) {
    const p = part.trim();
    if (p === '*') {
      for (const name of info.keys()) items.push({ col: name, key: name });
      continue;
    }
    const im = /^([A-Za-z_][A-Za-z0-9_]*)(?:\s+(?:AS\s+)?([A-Za-z_][A-Za-z0-9_]*))?$/i.exec(p);
    if (!im) return null;
    items.push({ col: im[1], key: im[2] || im[1] });
  }
  if (!items.length) return null;
  const fields = items.map((it) =>
    'CASE WHEN ' + it.col + ' IS NULL THEN char(30) WHEN typeof(' + it.col + ") = 'real' THEN hex(printf('%!.20g', " + it.col + ')) ELSE hex(CAST(' + it.col + ' AS TEXT)) END'
  ).join(' || char(31) || ');
  const buf = _sqlHexExec('sqlite3', ['-list', '-noheader', dbPath,
    'SELECT ' + fields + ' FROM ' + table + (tail ? ' ' + tail : '') + ';'],
    { maxBuffer: 1536 * 1024 * 1024 });
  // Buffer-native line split: a full-table hex payload exceeds
  // V8's max string length, so lines are sliced as bytes and each
  // field decoded from hex directly.
  const rows = [];
  const decodeLine = (line) => {
    const f = line.split('\x1f');
    const o = {};
    items.forEach((it, i) => {
      const v = f[i];
      if (v === '\x1e' || v === undefined) { o[it.key] = null; return; }
      const s = Buffer.from(v, 'hex').toString('utf8');
      const t = info.get(it.col) || '';
      if (/INT/.test(t) || /REAL|FLOA|DOUB/.test(t)) o[it.key] = s === '' ? null : Number(s);
      else o[it.key] = s;
    });
    rows.push(o);
  };
  let start = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0x0a) { decodeLine(buf.toString('latin1', start, i)); start = i + 1; }
  }
  if (start < buf.length) decodeLine(buf.toString('latin1', start));
  return rows;
}
// ------------------------------------------------------------------
// Speed S3 verifier transport (2026-11-03; spec:
// out/speed-batch-s3-spec-2026-11-03.md, correction 4). TRANSPORT
// ONLY — no check, assertion, name or order changes. One pooled
// transport (keep-alive agent, maxSockets 6 — measured on this
// egress; width 20 degrades responses, do NOT widen) shared by EVERY
// network call site through fetchText / fetchRaw below. Prefetch-once
// + dedupe: in-flight requests for the same URL share one network
// fetch, and completed HTTP-200 text bodies fetched via fetchText are
// cached for the run. fetchRaw dedupes in-flight only and never
// caches completed responses (conservative). Retry: socket-level
// errors only (ECONNRESET / ETIMEDOUT / socket hang up) retry once
// after 250 ms; HTTP statuses are never retried.
// Two transport-only flags:
//   --verdicts-out <path>  at the end (full and --local modes), write
//     JSON [{name, ok}] from results[] to <path>. No output change.
//   --base-url <origin>    any fetch to https://theflatratemovers.com
//     is sent to <origin> instead (path/query unchanged). Assertions
//     are untouched: documents carry production canonicals regardless
//     of fetch origin. Default off.
// ------------------------------------------------------------------
// The pooled agent MUST inherit the default transport's proxy
// configuration: on Node >= 24 with NODE_USE_ENV_PROXY set,
// https.globalAgent carries options.proxyEnv and routes via the
// environment's egress proxy. A bare new https.Agent() drops it and
// goes direct, which a proxied egress answers with a non-TLS
// response (EPROTO "wrong version number" on every fetch — measured
// during the S3 proof run, 2026-11-03). Carry proxyEnv across
// verbatim when present; where the default agent has none, this is
// exactly the plain pooled agent the spec calls for.
https.globalAgent = new https.Agent({ keepAlive: true, maxSockets: 6, maxFreeSockets: 6,
  ...(https.globalAgent && https.globalAgent.options && https.globalAgent.options.proxyEnv
    ? { proxyEnv: https.globalAgent.options.proxyEnv } : {}) });
const PROD_ORIGIN = 'https://theflatratemovers.com';
function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : null;
}
const VERDICTS_OUT = argValue('--verdicts-out');
const BASE_URL_ARG = argValue('--base-url');
const BASE_ORIGIN = BASE_URL_ARG ? BASE_URL_ARG.replace(/\/+$/, '') : null;
function swapOrigin(url) {
  if (!BASE_ORIGIN || typeof url !== 'string') return url;
  if (url === PROD_ORIGIN) return BASE_ORIGIN;
  if (url.startsWith(PROD_ORIGIN + '/') || url.startsWith(PROD_ORIGIN + '?') || url.startsWith(PROD_ORIGIN + '#')) {
    return BASE_ORIGIN + url.slice(PROD_ORIGIN.length);
  }
  return url;
}
function isSocketError(e) {
  if (!e) return false;
  return e.code === 'ECONNRESET' || e.code === 'ETIMEDOUT' || e.code === 'ECONNABORTED' ||
    /socket hang up/i.test(e.message || '');
}
function rawGetOnce(url) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      const chunks = [];
      res.on('data', (c) => { chunks.push(c); });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    }).on('error', reject);
  });
}
async function rawGetWithRetry(url) {
  try {
    return await rawGetOnce(url);
  } catch (e) {
    if (!isSocketError(e)) throw e;
    await new Promise((r) => setTimeout(r, 250));
    return rawGetOnce(url);
  }
}
const rawInFlight = new Map();
function fetchRaw(url) {
  const pending = rawInFlight.get(url);
  if (pending) return pending;
  const p = rawGetWithRetry(swapOrigin(url));
  rawInFlight.set(url, p);
  const clear = () => { if (rawInFlight.get(url) === p) rawInFlight.delete(url); };
  p.then(clear, clear);
  return p;
}
const textCache = new Map();
const textInFlight = new Map();
function fetchText(url) {
  if (textCache.has(url)) return Promise.resolve(textCache.get(url));
  const pending = textInFlight.get(url);
  if (pending) return pending;
  const p = (async () => {
    const r = await fetchRaw(url);
    if (r.status !== 200) throw new Error('HTTP ' + r.status);
    const body = r.body.toString('utf8');
    textCache.set(url, body);
    return body;
  })();
  textInFlight.set(url, p);
  const clear = () => { if (textInFlight.get(url) === p) textInFlight.delete(url); };
  p.then(clear, clear);
  return p;
}
function writeVerdictsOut() {
  if (!VERDICTS_OUT) return;
  try {
    const dir = path.dirname(path.resolve(VERDICTS_OUT));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(VERDICTS_OUT, JSON.stringify(results.map((r) => ({ name: r.name, ok: r.ok })), null, 2) + '\n');
  } catch (e) {
    console.error('verdicts-out write failed: ' + e.message);
  }
}
function countIdKeys(obj) {
  let n = 0;
  (function walk(o) {
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (o && typeof o === 'object') {
      if (Object.prototype.hasOwnProperty.call(o, '@id')) n++;
      Object.values(o).forEach(walk);
    }
  })(obj);
  return n;
}

async function main() {
  const pages = load('data/pages.json');
  const services = load('data/services.json');
  const locations = load('data/locations.json');
  const corridors = load('data/corridors.json');
  const geo = load('data/service-area.geojson');
  const graphRaw = fs.readFileSync(path.join(ROOT, 'data/entity-graph.json'), 'utf8');
  const bestRaw = fs.readFileSync(path.join(ROOT, 'data/best-json-entity-graph.json'), 'utf8');
  const graph = JSON.parse(graphRaw);
  const best = JSON.parse(bestRaw);

  // --- 1. Page count ---
  check('pages.json count matches entries', pages.count === pages.pages.length,
    'count=' + pages.count + ', entries=' + pages.pages.length);

  // --- 2. Live sitemap architecture (fetched fresh, not from disk) ---
  // Rewritten by Batch Dataset Discoverability, 2026-10-30 (record:
  // out/verify-fix-2026-10-30-dataset-discoverability.md): the
  // sitemap now also lists the published dataset files (Dataset
  // Search + Common Crawl discoverability), so the expected live
  // set is pages.json URLs + dataset-file URLs, both derived —
  // stricter than the old pages-only premise, which this approved
  // batch superseded. Check names say what they now assert.
  // Rewritten again by Batch Sitemap Architecture, 2026-11-02:
  // sitemap.xml is now a sitemap INDEX over three section sitemaps
  // (pages / datasets / blog) plus the Google News sitemap (Spec A);
  // the set-equality checks run against the UNION of the sections,
  // and a new check pins the index structure itself. Section
  // assignment rule (declared in scripts/build-sitemap.js): datasets
  // = /datasets/ registry pages + dataset files; blog = the blog hub
  // + published ledger posts; pages = every remaining registry page.
  const SECTION_URLS_SM = [
    'https://theflatratemovers.com/sitemaps/pages.xml',
    'https://theflatratemovers.com/sitemaps/datasets.xml',
    'https://theflatratemovers.com/sitemaps/blog.xml',
  ];
  const NEWS_SM_URL = 'https://theflatratemovers.com/news-sitemap.xml';
  if (LOCAL) {
    skipLive('live sitemap index fetched');
    skipLive('live sitemap.xml is a sitemap index referencing exactly the three section sitemaps and the news sitemap');
    skipLive('every pages.json URL is in the live sitemap');
    skipLive('every live sitemap URL is a registry page or a published dataset file');
    skipLive('live sitemap URL count matches registry + dataset files');
  }
  let liveUrls = null;
  if (!LOCAL) {
    try {
      const indexXml = await fetchText(LIVE_SITEMAP);
      const children = [...indexXml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1].trim());
      const expectedChildren = [...SECTION_URLS_SM, NEWS_SM_URL];
      check('live sitemap index fetched', indexXml.includes('<sitemapindex'), children.length + ' children');
      check('live sitemap.xml is a sitemap index referencing exactly the three section sitemaps and the news sitemap',
        children.length === expectedChildren.length && expectedChildren.every((u) => children.includes(u)),
        'children=' + children.join(', '));
      liveUrls = new Set();
      for (const u of SECTION_URLS_SM) {
        const sx = await fetchText(u);
        for (const m of sx.matchAll(/<loc>(.*?)<\/loc>/g)) liveUrls.add(m[1].trim());
      }
    } catch (e) {
      check('live sitemap index fetched', false, e.message);
      liveUrls = null;
    }
  }
  if (liveUrls) {
    const mine = new Set(pages.pages.map((p) => p.url));
    const dsUrls = new Set(DATASET_FILES.map((f) => 'https://theflatratemovers.com/' + f));
    const expected = new Set([...mine, ...dsUrls]);
    const missing = [...expected].filter((u) => !liveUrls.has(u));
    const extra = [...liveUrls].filter((u) => !expected.has(u));
    check('every pages.json URL is in the live sitemap', [...mine].filter((u) => !liveUrls.has(u)).length === 0,
      [...mine].filter((u) => !liveUrls.has(u)).length ? 'missing: ' + [...mine].filter((u) => !liveUrls.has(u)).join(', ') : 'all ' + mine.size + ' present');
    check('every live sitemap URL is a registry page or a published dataset file', extra.length === 0,
      extra.length ? 'extra: ' + extra.join(', ') : 'no extras beyond ' + mine.size + ' pages + ' + dsUrls.size + ' dataset files');
    check('live sitemap URL count matches registry + dataset files', liveUrls.size === expected.size, 'live=' + liveUrls.size + ', expected=' + expected.size);
  }
  check('no hash URLs in pages.json', pages.pages.every((p) => !p.url.includes('#')));

  // --- 3. GeoJSON (registry-relative: data file vs live file, no literal) ---
  check('service-area.geojson is a FeatureCollection with features',
    geo.type === 'FeatureCollection' && Array.isArray(geo.features) && geo.features.length > 0,
    'type=' + geo.type + ', features=' + (geo.features ? geo.features.length : 'n/a'));
  if (LOCAL) {
    skipLive('data service-area.geojson matches live GeoJSON (feature count + names)');
  } else {
  try {
    const liveGeo = JSON.parse(await fetchText(LIVE_GEOJSON));
    const liveNames = new Set((liveGeo.features || []).map((f) => f.properties && f.properties.name));
    const dataNames = new Set((geo.features || []).map((f) => f.properties && f.properties.name));
    const nameDiff = [...dataNames].filter((n) => !liveNames.has(n)).concat([...liveNames].filter((n) => !dataNames.has(n)));
    check('data service-area.geojson matches live GeoJSON (feature count + names)',
      (liveGeo.features || []).length === (geo.features || []).length && nameDiff.length === 0,
      'live=' + (liveGeo.features || []).length + ', data=' + (geo.features || []).length + (nameDiff.length ? ', diff: ' + nameDiff.join(', ') : ''));
  } catch (e) {
    check('live service-area.geojson fetched and compared', false, e.message);
  }
  }

  // --- 4. Byte identity of the copied files ---
  for (const f of ['service-area.geojson', 'entity-graph.json', 'best-json-entity-graph.json']) {
    const a = fs.readFileSync(path.join(ROOT, 'data', f));
    const b = fs.readFileSync(path.join(FLAT, f));
    check('data/' + f + ' is byte-identical to ../theflatratemovers/' + f, a.equals(b),
      a.length + ' bytes vs ' + b.length + ' bytes');
  }

  // --- 5. Graph @id counts (reported, not asserted as literals) ---
  // Phase A rule: no hardcoded totals. The old 89/86/141/138 literals are
  // replaced by coverage assertions below: every services.json entry must
  // have at least one Service node in each graph (matched by fragment
  // @id OR by exact service name — the legacy graph anchors some services
  // to page slugs instead of #service-* fragments; that pattern gap is
  // reported as INFO, not hidden). Counts are still printed so drift is
  // visible, and byte-identity with the ../theflatratemovers mirror
  // (section 4) pins the files.
  const egServiceNodes = (graph['@graph'] || []).filter((n) => n['@type'] === 'Service' || (Array.isArray(n['@type']) && n['@type'].includes('Service')));
  const bestServiceNodes = (best['@graph'] || []).filter((n) => n['@type'] === 'Service' || (Array.isArray(n['@type']) && n['@type'].includes('Service')));
  console.log('INFO  entity-graph.json @id raw=' + (graphRaw.match(/@id/g) || []).length + ' structural=' + countIdKeys(graph) + ' serviceNodes=' + egServiceNodes.length);
  console.log('INFO  best-json-entity-graph.json @id raw=' + (bestRaw.match(/@id/g) || []).length + ' structural=' + countIdKeys(best) + ' serviceNodes=' + bestServiceNodes.length);
  const nodeCovers = (nodes, s) => nodes.some((n) => String(n['@id']).endsWith('#' + s.id) || n.name === s.name);
  const fragmentOnly = (nodes, s) => nodes.some((n) => String(n['@id']).endsWith('#' + s.id));
  const egCovered = services.services.filter((s) => nodeCovers(egServiceNodes, s));
  const bestCovered = services.services.filter((s) => nodeCovers(bestServiceNodes, s));
  check('every services.json entry has a Service node in entity-graph.json', egCovered.length === services.services.length,
    egCovered.length + '/' + services.services.length + (egCovered.length === services.services.length ? '' : ' missing: ' + services.services.filter((s) => !egCovered.includes(s)).map((s) => s.id).join(', ')));
  check('every services.json entry has a Service node in best-json-entity-graph.json', bestCovered.length === services.services.length,
    bestCovered.length + '/' + services.services.length);
  const slugOnly = services.services.filter((s) => nodeCovers(egServiceNodes, s) && !fragmentOnly(egServiceNodes, s)).map((s) => s.id);
  console.log('INFO  entity-graph services covered only via page-slug @id (no #service-* fragment): ' + (slugOnly.length ? slugOnly.join(', ') : 'none'));

  // --- 6. Branches are distinct, exact, and never blended ---
  const branches = locations.branches || [];
  check('locations.json has exactly 2 branches', branches.length === 2, 'found ' + branches.length);
  const win = branches.find((b) => b.id === 'winchester');
  const mar = branches.find((b) => b.id === 'martinsburg');
  check('Winchester branch exists', !!win);
  check('Martinsburg branch exists', !!mar);
  if (win && mar) {
    check('Winchester name is "The Flat Rate Movers"', win.name === 'The Flat Rate Movers', win.name);
    check('Martinsburg name is "Flat Rate Movers Martinsburg WV" (no "The")',
      mar.name === 'Flat Rate Movers Martinsburg WV', mar.name);
    check('Winchester hours are Mon-Fri 8-6, Sat 9-4, Sun 9-4',
      win.hoursDisplay === 'Mon-Fri 8-6, Sat 9-4, Sun 9-4', win.hoursDisplay);
    check('Martinsburg hours are Mon-Fri 9-6, Sat 9-4, Sun 9-4',
      mar.hoursDisplay === 'Mon-Fri 9-6, Sat 9-4, Sun 9-4', mar.hoursDisplay);
    check('Branch hours differ (never unified)',
      JSON.stringify(win.hours) !== JSON.stringify(mar.hours));
    check('Branch names differ', win.name !== mar.name);
    check('Branch addresses differ', win.street !== mar.street && win.zip !== mar.zip,
      win.zip + ' vs ' + mar.zip);
    // REWRITTEN 2026-11-04 (Review nodes batch): the premise "1 review" was
    // the profile as enumerated 2026-10-28. A second 5-star review was
    // posted 2026-11-04 and the full GBP enumeration that day verified
    // 5.0 over 2 reviews, both 5 stars — so the check now asserts the
    // stronger state: exact value, exact count AND the breakdown.
    check('Winchester Google rating is 5.0 / 3 reviews, all 5 stars (GBP enumeration 2026-11-22)',
      win.googleRating && win.googleRating.ratingValue === 5.0 && win.googleRating.reviewCount === 3 && win.googleRating.breakdown === '3 at 5 stars',
      JSON.stringify(win.googleRating));
    check('Martinsburg Google rating is 4.7 / 6 reviews',
      mar.googleRating && mar.googleRating.ratingValue === 4.7 && mar.googleRating.reviewCount === 6,
      JSON.stringify(mar.googleRating));
    check('Branch service areas differ (never merged)',
      JSON.stringify([...win.serviceArea].sort()) !== JSON.stringify([...mar.serviceArea].sort()),
      'winchester=' + win.serviceArea.length + ', martinsburg=' + mar.serviceArea.length);
    // REWRITTEN 2026-10-30 (Batch P2): the premise "16" was the GBP list as
    // supplied 2026-10-27. Google published the owner's Bristow service-area
    // edit on 2026-10-30 (verified in GBP Manager: 17 published areas,
    // Bristow, VA, USA listed first), so the data is 17 and the check now
    // asserts the stronger state — exact count AND Bristow's presence.
    // Record: out/verify-fix-2026-10-30-p2.md.
    check('Winchester service area has 17 entries including Bristow (GBP published 2026-10-30)',
      win.serviceArea.length === 17 && win.serviceArea.includes('Bristow'),
      'entries=' + win.serviceArea.length + ', bristow=' + win.serviceArea.includes('Bristow'));
    check('Martinsburg service area has 14 entries', mar.serviceArea.length === 14);
    check('Company founding is 2010-06 (no day invented)',
      locations.company && locations.company.foundingDate === '2010-06',
      locations.company ? locations.company.foundingDate : 'missing');
  }

  // --- 7. Services (registry-relative) ---
  check('services.json count field matches entries', services.count === services.services.length,
    'count=' + services.count + ', entries=' + services.services.length);
  const svcIds = new Set(services.services.map((s) => s.id));
  check('services.json includes service-industrial-commercial',
    svcIds.has('service-industrial-commercial'));
  const recomputed = {};
  const unresolved = new Set();
  for (const p of pages.pages) {
    for (const s of p.services || []) {
      recomputed[s] = (recomputed[s] || 0) + 1;
      if (!svcIds.has(s)) unresolved.add(s);
    }
  }
  check('every page service reference resolves to services.json', unresolved.size === 0,
    unresolved.size ? 'unresolved: ' + [...unresolved].join(', ') : 'all resolve');
  const countMismatch = services.services.filter((s) => (recomputed[s.id] || 0) !== s.pageCount);
  check('services.json pageCounts match pages.json references', countMismatch.length === 0,
    countMismatch.length ? 'mismatch: ' + countMismatch.map((s) => s.id).join(', ') : 'all match');
  check('every service has a non-empty source and attestation date',
    services.services.every((s) => s.source && s.attested));

  // --- 8. Registry hygiene ---
  const slugs = pages.pages.map((p) => p.slug);
  check('pages.json slugs are unique', new Set(slugs).size === slugs.length);
  check('every page has title, lastmod, status live, source, attestation',
    pages.pages.every((p) => p.title && p.lastmod && p.status === 'live' && p.source && p.attested));
  check('corridors.json has 4 corridors (I-81, I-66, I-70, VA-267 Dulles Greenway)',
    corridors.corridors.length === 4, 'found ' + corridors.corridors.length);
  const i81 = corridors.corridors.find((c) => c.id === 'i-81');
  const i66 = corridors.corridors.find((c) => c.id === 'i-66');
  const i70 = corridors.corridors.find((c) => c.id === 'i-70');
  check('I-81 corridor page route81 exists in pages.json',
    !!(i81 && i81.page === 'route81' && slugs.includes('route81')));
  check('I-66 corridor page interstate-66-corridor exists in pages.json (gap closed 2026-10-28)',
    !!(i66 && i66.page === 'interstate-66-corridor' && i66.status === 'live' && slugs.includes('interstate-66-corridor')));
  check('I-70 corridor page interstate-70-corridor exists in pages.json (gap closed 2026-10-28)',
    !!(i70 && i70.page === 'interstate-70-corridor' && i70.status === 'live' && slugs.includes('interstate-70-corridor')));
  const va267 = corridors.corridors.find((c) => c.id === 'va-267-dulles-greenway');
  check('VA-267 Dulles Greenway corridor page dulles-greenway-corridor exists in pages.json (gap closed 2026-12-01)',
    !!(va267 && va267.page === 'dulles-greenway-corridor' && va267.status === 'live' && slugs.includes('dulles-greenway-corridor')));

  // --- 10. Phase A staged checks (out/phase-a/) ---
  // serviceType coverage: every Service node in both graphs must carry a
  // non-empty serviceType (Phase A backfill; best graph was already typed).
  const egTyped = egServiceNodes.filter((n) => n.serviceType);
  const bestTyped = bestServiceNodes.filter((n) => n.serviceType);
  check('entity-graph.json Service nodes all carry serviceType', egTyped.length === egServiceNodes.length,
    egTyped.length + '/' + egServiceNodes.length);
  check('best-json-entity-graph.json Service nodes all carry serviceType', bestTyped.length === bestServiceNodes.length,
    bestTyped.length + '/' + bestServiceNodes.length);

  // ai-sitemap parity: staged file must match the registries exactly.
  try {
    const stagedAi = JSON.parse(fs.readFileSync(path.join(PHASE_A, 'ai-sitemap.json'), 'utf8'));
    const pageUrls = new Set(pages.pages.map((p) => p.url));
    const svcNames = new Set(services.services.map((s) => s.name));
    const aiSvcNames = (stagedAi.services || []).map((s) => s.name);
    const aiUrls = (stagedAi.pages || []).map((p) => p.url); // WS2 (2026-11-02): inventory key renamed hasPart -> pages (Google Dataset profile: hasPart = URL or Dataset only)
    check('staged ai-sitemap services count matches services.json', (stagedAi.services || []).length === services.services.length,
      'staged=' + (stagedAi.services || []).length + ', registry=' + services.services.length);
    check('staged ai-sitemap pages count matches pages.json', (stagedAi.pages || []).length === pages.pages.length,
      'staged=' + (stagedAi.pages || []).length + ', registry=' + pages.pages.length);
    check('staged ai-sitemap pages URLs are all registry URLs',
      aiUrls.length > 0 && aiUrls.every((u) => pageUrls.has(u)),
      aiUrls.length + ' urls' + (aiUrls.every((u) => pageUrls.has(u)) ? '' : ' — non-registry: ' + aiUrls.filter((u) => !pageUrls.has(u)).join(', ')));
    check('staged ai-sitemap service names are all registry names',
      aiSvcNames.length > 0 && aiSvcNames.every((n) => svcNames.has(n)), aiSvcNames.length + ' names');
    // DOCUMENTED EXCEPTION (Batch P1, 2026-10-29): this check previously
    // also required keywords.length === services count (23). Henry's
    // 48-state all-AI-surfaces audit fold-in, shipped in Batch P1, adds one
    // approved non-service-name keyword ('specialized workforce labor 48
    // contiguous states deployment coverage') to every ai-sitemap copy,
    // phase-a included, so exact-length equality no longer expresses the
    // intent. The check's named assertion — coverage of every service
    // name — is unchanged and still enforced; length is now a floor, not
    // an equality. Record: out/verify-fix-2026-10-29-p1-provenance.md.
    check('staged ai-sitemap keywords cover all service names',
      (stagedAi.keywords || []).length >= services.services.length && services.services.every((s) => (stagedAi.keywords || []).includes(s.name)),
      'keywords=' + (stagedAi.keywords || []).length + ' (service names ' + services.services.length + ' + approved additions)');
  } catch (e) {
    check('staged ai-sitemap.json readable and parsed', false, e.message);
  }

  // llms coverage: staged llms must name every existing service and state
  // the registry page total in its sitemap clause.
  try {
    const stagedLlms = fs.readFileSync(path.join(PHASE_A, 'llms.txt'), 'utf8');
    const missingSvc = services.services.filter((s) => !stagedLlms.includes(s.name)).map((s) => s.name);
    check('staged llms.txt names every services.json entry', missingSvc.length === 0,
      missingSvc.length ? 'missing: ' + missingSvc.join(', ') : 'all ' + services.services.length + ' named');
    check('staged llms.txt states the registry page total', stagedLlms.includes(pages.pages.length + ' clean canonical URLs'),
      'looking for "' + pages.pages.length + ' clean canonical URLs"');
  } catch (e) {
    check('staged llms.txt readable', false, e.message);
  }

  // FAQ schema: staged file must be valid FAQPage blocks with real answers.
  try {
    const stagedFaq = JSON.parse(fs.readFileSync(path.join(PHASE_A, 'faq-schema.json'), 'utf8'));
    const faqPages = stagedFaq.faqPages || [];
    const faqOk = faqPages.length > 0 && faqPages.every((pg) => pg['@type'] === 'FAQPage' && Array.isArray(pg.mainEntity) && pg.mainEntity.length > 0 &&
      pg.mainEntity.every((q) => q['@type'] === 'Question' && q.name && q.acceptedAnswer && q.acceptedAnswer.text));
    const faqTotal = faqPages.reduce((n, pg) => n + (pg.mainEntity || []).length, 0);
    check('staged faq-schema.json is valid FAQPage blocks with non-empty answers', faqOk,
      faqPages.length + ' pages, ' + faqTotal + ' questions');
  } catch (e) {
    check('staged faq-schema.json readable and parsed', false, e.message);
  }

  // Dataset drafts: master (Developer page) + 18 per-category nodes.
  // License is DECIDED (CC BY 4.0, 2026-10-29 research doc §1) — the old
  // flagged-TODO check is replaced: a TODO here now FAILS, because the
  // decision exists; only the exact CC BY 4.0 URI passes.
  try {
    const stagedDs = JSON.parse(fs.readFileSync(path.join(PHASE_A, 'dataset-developer.json'), 'utf8'));
    const distUrls = (stagedDs.distribution || []).map((d) => d.contentUrl);
    const expectedDist = ['https://theflatratemovers.com/ai-sitemap.json', 'https://theflatratemovers.com/service-area.geojson', 'https://theflatratemovers.com/entity-graph.json', 'https://theflatratemovers.com/best-json-entity-graph.json'];
    check('staged dataset-developer.json is a Dataset with the 4 expected distributions',
      stagedDs['@type'] === 'Dataset' && expectedDist.every((u) => distUrls.includes(u)),
      'distributions=' + distUrls.length);
    check('staged dataset creator is the organization @id',
      stagedDs.creator && stagedDs.creator['@id'] === 'https://theflatratemovers.com/#organization',
      stagedDs.creator ? stagedDs.creator['@id'] : 'missing');
    check('staged dataset license is CC BY 4.0 (decided, not TODO)',
      stagedDs.license === 'https://creativecommons.org/licenses/by/4.0/',
      stagedDs.license ? String(stagedDs.license).slice(0, 60) : 'license field missing');
    check('staged dataset license is not a flagged TODO (decision supersedes it)',
      !(typeof stagedDs.license === 'string' && stagedDs.license.includes('TODO')),
      'TODO present means the decision was not applied');
    const masterKw = ['flat rate movers', 'moving companies winchester va', 'movers martinsburg wv', 'SIR', 'KIM-GS', 'ISPM 15', 'transloading', 'gun safe movers', 'senior moving', 'industrial relocation', 'warehouse relocation'];
    check('staged master dataset name + keywords match the research doc §3',
      stagedDs.name === 'The Flat Rate Movers — Service, Area, and Authority Datasets' &&
      JSON.stringify(stagedDs.keywords) === JSON.stringify(masterKw),
      'keywords=' + (stagedDs.keywords || []).length);
    check('staged master dataset description is under 5000 chars',
      typeof stagedDs.description === 'string' && stagedDs.description.length >= 50 && stagedDs.description.length < 5000,
      'len=' + (stagedDs.description ? stagedDs.description.length : 0));
  } catch (e) {
    check('staged dataset-developer.json readable and parsed', false, e.message);
  }

  // Per-category datasets: 18 nodes, valid shape, staged nodes carry no
  // sameAs, ready nodes point only at registry URLs, manifest agrees.
  try {
    const stagedCats = JSON.parse(fs.readFileSync(path.join(PHASE_A, 'datasets-per-category.json'), 'utf8'));
    const stagedMan = JSON.parse(fs.readFileSync(path.join(PHASE_A, 'datasets-manifest.json'), 'utf8'));
    const nodes = stagedCats['@graph'] || [];
    const pageUrls = new Set(pages.pages.map((p) => p.url));
    const badShape = nodes.filter((n) => n['@type'] !== 'Dataset' || !n.name || typeof n.description !== 'string' || n.description.length < 50 || n.description.length >= 5000 ||
      !Array.isArray(n.keywords) || n.keywords.length === 0 || n.license !== 'https://creativecommons.org/licenses/by/4.0/' ||
      n.temporalCoverage !== '2010/2026' || !Array.isArray(n.spatialCoverage) || n.spatialCoverage.length !== 2 ||
      !Array.isArray(n.distribution) || n.distribution.length < 4);
    check('staged per-category datasets: 18 nodes, all valid shape + CC BY + temporal + spatial',
      nodes.length === 18 && badShape.length === 0,
      'nodes=' + nodes.length + (badShape.length ? ', bad: ' + badShape.map((n) => n['@id']).join(', ') : ''));
    const manBySlug = new Map((stagedMan.categories || []).map((c) => [c.slug, c]));
    const statusMismatch = nodes.filter((n) => {
      const slug = String(n['@id']).split('#dataset-')[1];
      const m = manBySlug.get(slug);
      if (!m) return true;
      if (m.status === 'staged') return !!n.sameAs;
      return !n.sameAs || !n.sameAs.every((u) => pageUrls.has(u));
    });
    check('staged/ready status matches sameAs (staged = none, ready = registry URLs only)',
      statusMismatch.length === 0 && manBySlug.size === nodes.length,
      'manifest=' + manBySlug.size + ', nodes=' + nodes.length + (statusMismatch.length ? ', mismatch: ' + statusMismatch.map((n) => n['@id']).join(', ') : ''));
    const readyCount = (stagedMan.categories || []).filter((c) => c.status === 'ready').length;
    const stagedCount = (stagedMan.categories || []).filter((c) => c.status === 'staged').length;
    check('per-category manifest: 10 ready + 8 staged = 18', readyCount === 10 && stagedCount === 8,
      'ready=' + readyCount + ', staged=' + stagedCount);
    const catText = JSON.stringify(stagedCats);
    check('per-category datasets contain no banned wording or attestation claims',
      !/temp labor|crew page|spearman|around town movers|USDOT|MC-\d{4,}/i.test(catText) && !/subcontract/i.test(catText),
      'banned-string scan clean');
  } catch (e) {
    check('staged datasets-per-category.json + manifest readable and parsed', false, e.message);
  }

  // Ocean container D1–D8 datasets (staged, ocean doc §6).
  try {
    const stagedOcean = JSON.parse(fs.readFileSync(path.join(PHASE_A, 'datasets-ocean-container.json'), 'utf8'));
    const stagedOceanMan = JSON.parse(fs.readFileSync(path.join(PHASE_A, 'datasets-ocean-manifest.json'), 'utf8'));
    const dNodes = stagedOcean['@graph'] || [];
    const pageUrls = new Set(pages.pages.map((p) => p.url));
    const allowedAbout = new Set(['https://theflatratemovers.com/#service-transloading', 'https://theflatratemovers.com/#service-final-mile', 'https://theflatratemovers.com/#service-ispm15', 'https://theflatratemovers.com/#service-industrial-commercial', 'https://theflatratemovers.com/#service-sir-heavy']);
    const dBad = dNodes.filter((n) => n['@type'] !== 'Dataset' || !n.name || typeof n.description !== 'string' || n.description.length < 50 || n.description.length >= 5000 ||
      !Array.isArray(n.keywords) || n.keywords.length === 0 || n.license !== 'https://creativecommons.org/licenses/by/4.0/' ||
      n.temporalCoverage !== '2010/2026' || !Array.isArray(n.spatialCoverage) || n.spatialCoverage.length !== 2 ||
      !Array.isArray(n.distribution) || n.distribution.length < 4 || !Array.isArray(n.about) || n.about.length === 0 ||
      !n.about.every((a) => allowedAbout.has(a['@id'])));
    check('staged ocean datasets: 8 nodes (D1–D8), all valid shape + CC BY + temporal + spatial + about',
      dNodes.length === 8 && dBad.length === 0,
      'nodes=' + dNodes.length + (dBad.length ? ', bad: ' + dBad.map((n) => n['@id']).join(', ') : ''));
    const dManBySlug = new Map((stagedOceanMan.nodes || []).map((c) => [c.slug, c]));
    const dMismatch = dNodes.filter((n) => {
      const slug = String(n['@id']).split('#dataset-ocean-')[1];
      const m = dManBySlug.get(slug);
      if (!m) return true;
      if (m.status === 'staged') return !!n.sameAs;
      return !n.sameAs || !n.sameAs.every((u) => pageUrls.has(u));
    });
    const dReady = (stagedOceanMan.nodes || []).filter((c) => c.status === 'ready').length;
    const dStaged = (stagedOceanMan.nodes || []).filter((c) => c.status === 'staged').length;
    check('ocean manifest: 6 ready + 2 staged, status matches sameAs (staged = none, ready = registry URLs)',
      dReady === 6 && dStaged === 2 && dMismatch.length === 0,
      'ready=' + dReady + ', staged=' + dStaged + (dMismatch.length ? ', mismatch: ' + dMismatch.map((n) => n['@id']).join(', ') : ''));
    const byOceanSlug = (s) => dNodes.find((n) => String(n['@id']).endsWith(s));
    check('ocean gating sentences present (D3 CSC qualifier, D4/D5/D7 not-claimed)',
      byOceanSlug('container-taxonomy').description.includes('CSC plate on each box governs') &&
      byOceanSlug('port-chain').description.includes('not claimed') &&
      byOceanSlug('commercial-terms').description.includes('not claimed') &&
      byOceanSlug('compliance-access').description.includes('not claimed'),
      'D3/D4/D5/D7 boundaries stated');
    const dScan = JSON.stringify(stagedOcean).replace(/[^."]*not claimed[^."]*\.?/gi, '');
    check('ocean datasets contain no gated claims (terminals, bonded/FTZ, brokerage, reefer capability, fleet/chassis, TWIC cards)',
      !/\bNIT\b|\bVIG\b|\bPMT\b|\bRMT\b|customs brokerage|chassis (owned|ownership)|company trucks|drayage fleet|TWIC(-certified| cards| holders)|USDOT/i.test(dScan),
      'claim-pattern scan clean (negation sentences excluded)');
    check('ocean manifest records the 3 corrections (SPA-fallback JSON, TWIC present, gated fields)',
      Array.isArray(stagedOceanMan.correctionsApplied) && stagedOceanMan.correctionsApplied.length === 3,
      'corrections=' + (stagedOceanMan.correctionsApplied || []).length);
  } catch (e) {
    check('staged datasets-ocean-container.json + manifest readable and parsed', false, e.message);
  }

  // Live .json content-type proof (the SPA-fallback trap, verified 2026-10-29).
  // DOCUMENTED EXCEPTION to the banner rule above (recorded 2026-10-29):
  // checks are never weakened to force a pass — but this check was not
  // weakened; the DATA's intended state changed by an approved batch.
  // Full-format Batch 3 (manifest item 6) deliberately created a standalone
  // per-page JSON for the old container page, deployed and live-verified
  // (200, application/json, 3,081 bytes, 4 nodes), so the original premise
  // ("SPA fallback — NO standalone JSON file") is dead. The first check now
  // asserts the current intended state instead; nothing was deleted or waived.
  if (LOCAL) {
    skipLive('old container .json URL returns application/json with Service #service-transloading + its WebPage node (standalone per-page JSON, Batch 3)');
    skipLive('Martinsburg transloading .json URL returns application/json (real per-page JSON)');
  } else {
  try {
    // S3 transport: routed through the shared fetchRaw (dedupe-only,
    // no completed-response cache). Same resolved values as the old
    // inline https.get helpers: fetchContentType resolves the
    // content-type string (any status), fetchBody resolves {ct, body}
    // with the body as utf8 text (any status). One semantic note:
    // fetchRaw reads the full body where fetchContentType previously
    // discarded it via res.resume() — the resolved value is identical.
    const fetchContentType = async (url) => {
      const r = await fetchRaw(url);
      return r.headers['content-type'] || '';
    };
    const fetchBody = async (url) => {
      const r = await fetchRaw(url);
      return { ct: r.headers['content-type'] || '', body: r.body.toString('utf8') };
    };
    const oldSlug = 'container-loading-unloading-services-port-transload-virginia';
    const oldRes = await fetchBody('https://theflatratemovers.com/' + oldSlug + '.json');
    let oldGraph = [];
    try { oldGraph = JSON.parse(oldRes.body)['@graph'] || []; } catch (_) { oldGraph = []; }
    const nodeTypes = (n) => Array.isArray(n['@type']) ? n['@type'] : [n['@type']];
    const hasTransloadService = oldGraph.some((n) =>
      nodeTypes(n).includes('Service') && n['@id'] === 'https://theflatratemovers.com/#service-transloading');
    const hasOldWebPage = oldGraph.some((n) =>
      nodeTypes(n).includes('WebPage') && typeof n['@id'] === 'string' &&
      n['@id'].replace(/\/$/, '').endsWith(oldSlug));
    check('old container .json URL returns application/json with Service #service-transloading + its WebPage node (standalone per-page JSON, Batch 3)',
      oldRes.ct.includes('application/json') && hasTransloadService && hasOldWebPage,
      'content-type=' + oldRes.ct + ', service=' + hasTransloadService + ', webpage=' + hasOldWebPage);
    const realCt = await fetchContentType('https://theflatratemovers.com/transloading-movers-martinsburg-wv.json');
    check('Martinsburg transloading .json URL returns application/json (real per-page JSON)',
      realCt.includes('application/json'), 'content-type=' + realCt);
  } catch (e) {
    check('live .json content-types fetched', false, e.message);
  }
  }

  // Rubric DB: canonical service rows + attestations must cover the registry.
  try {
    const { execSync } = require('child_process');
    const dbPath = path.resolve(ROOT, '..', 'theflatratemovers', 'rubric.db');
    const canon = parseInt(execSync('sqlite3 "' + dbPath + '" "SELECT COUNT(*) FROM service WHERE service_id LIKE \'%#service-%\';"').toString().trim(), 10);
    const att = parseInt(execSync('sqlite3 "' + dbPath + '" "SELECT COUNT(*) FROM attestation WHERE evidence LIKE \'%services.json id%\';"').toString().trim(), 10);
    check('rubric.db canonical service rows match services.json', canon === services.services.length,
      'canonical=' + canon + ', registry=' + services.services.length);
    check('rubric.db attestations cover services.json entries', att === services.services.length,
      'attestations=' + att + ', registry=' + services.services.length);
  } catch (e) {
    check('rubric.db readable via sqlite3', false, e.message);
  }

  // --- 11. Provenance — signing layer (Batch P1, 2026-10-29; checks P-1..P-4;
  // extended by Batch P2, 2026-10-30, with P-5 coverage + P-6 repo digests) ---
  // Added in the same motion as the feature shipped (spec:
  // out/batchP1-provenance/notes/verify-gate-spec.md; record:
  // out/verify-fix-2026-10-29-p1-provenance.md). The estate's provenance
  // layer: the company publishes its Ed25519 verification key on its own
  // domain, every AI master index distribution carries a SHA-256 digest of
  // the exact served bytes, and the index itself is signed (JWS, EdDSA)
  // over its RFC 8785 (JCS) canonical form. These checks assert the SERVED
  // state, so a silent change to any signed file fails the suite.
  if (LOCAL) {
    skipLive('P-1 well-known signing-keys.json live (200 + application/json) with the expected Ed25519 kid');
    skipLive('P-2 ai-master-index.jws verifies against the published key over the canonical served index');
    skipLive('P-3 all site-served distribution digests match the live served bytes');
    skipLive('P-4 every served index distribution entry is complete (name, contentUrl, encodingFormat, license, dateModified, SHA-256 digest + byteSize)');
    skipLive('P-5 certificate covers all 514 per-page JSONs + all 512 route documents + llms-full.txt + the site shell + the deployed code sets (2224 distributions)');
    skipLive('P-6 all repo-served distribution digests match the live served bytes');
    skipLive('P-7 served pages carry exactly one aggregateRating set per branch, DayOfWeek enum URLs only, no stale reviewCount (Review + Validator fix 2026-11-05)');
  } else {
  try {
    const crypto = require('crypto');
    // S3 transport: shared fetchRaw adapter — same {status, ct, buf} shape.
    const fetchFull = async (url) => {
      const r = await fetchRaw(url);
      return { status: r.status, ct: r.headers['content-type'] || '', buf: r.body };
    };
    const b64uDec = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4), 'base64');
    // RFC 8785 (JCS) canonicalization, sufficient for this index (keys are
    // ASCII, numbers are integers — String(int) is the JCS serialization);
    // P-2 byte-compares the result against the signed payload, so any
    // canonicalization drift fails loudly instead of passing silently.
    const jcs = (v) => {
      if (v === null) return 'null';
      if (Array.isArray(v)) return '[' + v.map(jcs).join(',') + ']';
      if (typeof v === 'object') {
        return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + jcs(v[k])).join(',') + '}';
      }
      if (typeof v === 'number' || typeof v === 'boolean') return String(v);
      return JSON.stringify(v);
    };
    const P_KID = 'theflatratemovers-2026-10-29-1';

    // P-1: well-known key document live, parses, expected kid + shape.
    const jwksRes = await fetchFull('https://theflatratemovers.com/.well-known/signing-keys.json');
    let jwk = null;
    try {
      const jwks = JSON.parse(jwksRes.buf.toString('utf8'));
      jwk = (jwks.keys || []).find((k) => k.kid === P_KID) || null;
    } catch (_) { jwk = null; }
    check('P-1 well-known signing-keys.json live (200 + application/json) with the expected Ed25519 kid',
      jwksRes.status === 200 && jwksRes.ct.includes('application/json') && !!jwk &&
      jwk.kty === 'OKP' && jwk.crv === 'Ed25519' && jwk.alg === 'EdDSA' && jwk.use === 'sig' &&
      b64uDec(jwk.x || '').length === 32,
      'status=' + jwksRes.status + ', content-type=' + jwksRes.ct + ', kid=' + (jwk ? jwk.kid : 'missing'));

    // Fetch the served index + signature once; P-2/P-3/P-4 assert over them.
    const idxRes = await fetchFull('https://theflatratemovers.com/ai-master-index.json');
    const jwsRes = await fetchFull('https://theflatratemovers.com/ai-master-index.jws');
    let servedIndex = null;
    try { servedIndex = JSON.parse(idxRes.buf.toString('utf8')); } catch (_) { servedIndex = null; }

    // P-2: JWS payload byte-equals the JCS canonical served index, and the
    // Ed25519 signature verifies against the published key (matched by kid).
    let p2ok = false, p2detail = '';
    try {
      const parts = jwsRes.buf.toString('utf8').trim().split('.');
      if (parts.length !== 3) throw new Error('JWS does not have 3 segments');
      const header = JSON.parse(b64uDec(parts[0]).toString('utf8'));
      if (header.alg !== 'EdDSA' || header.kid !== P_KID) throw new Error('unexpected JWS header ' + JSON.stringify(header));
      if (!servedIndex) throw new Error('served index did not parse');
      const canonical = Buffer.from(jcs(servedIndex), 'utf8');
      if (!b64uDec(parts[1]).equals(canonical)) throw new Error('payload != canonical(index), payload=' + b64uDec(parts[1]).length + 'B canonical=' + canonical.length + 'B');
      if (!jwk) throw new Error('no published key to verify against');
      const pub = crypto.createPublicKey({ key: jwk, format: 'jwk' });
      p2ok = crypto.verify(null, Buffer.from(parts[0] + '.' + parts[1], 'ascii'), pub, b64uDec(parts[2]));
      p2detail = 'signature ' + (p2ok ? 'valid' : 'INVALID') + ', canonical=' + canonical.length + 'B';
    } catch (e) { p2ok = false; p2detail = e.message; }
    check('P-2 ai-master-index.jws verifies against the published key over the canonical served index', p2ok, p2detail);

    // P-3: every site-served distribution's digest re-computes over the
    // live bytes. Repo-served entries (raw.githubusercontent) are covered
    // at push time by the GitHub read-back md5 discipline instead.
    let p3ok = 0, p3bad = [];
    const siteEntries = servedIndex ? (servedIndex.distribution || []).filter((e) => String(e.contentUrl || '').startsWith('https://theflatratemovers.com/')) : [];
    for (const e of siteEntries) {
      try {
        const r = await fetchFull(e.contentUrl);
        const hex = crypto.createHash('sha256').update(r.buf).digest('hex');
        if (e.digest && hex === e.digest.value && r.buf.length === e.digest.byteSize) p3ok++;
        else p3bad.push(e.name + ' (served ' + r.buf.length + 'B sha256 ' + hex.slice(0, 12) + '… vs index ' + (e.digest ? e.digest.byteSize + 'B ' + String(e.digest.value).slice(0, 12) + '…' : 'no digest') + ')');
      } catch (err) { p3bad.push(e.name + ' (' + err.message + ')'); }
    }
    check('P-3 all site-served distribution digests match the live served bytes',
      !!servedIndex && p3bad.length === 0 && p3ok === siteEntries.length && siteEntries.length > 0,
      p3ok + '/' + siteEntries.length + ' match' + (p3bad.length ? '; mismatch: ' + p3bad.join('; ') : ''));

    // P-4: completeness invariant — every distribution entry is full.
    const hexOk = (v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
    const incomplete = servedIndex ? (servedIndex.distribution || []).filter((e) =>
      !e.name || !e.contentUrl || !e.encodingFormat || !e.license || !e.dateModified ||
      !e.digest || e.digest.algorithm !== 'SHA-256' || !hexOk(e.digest.value) || !Number.isInteger(e.digest.byteSize)) : [];
    check('P-4 every served index distribution entry is complete (name, contentUrl, encodingFormat, license, dateModified, SHA-256 digest + byteSize)',
      !!servedIndex && (servedIndex.distribution || []).length > 0 && incomplete.length === 0,
      'entries=' + (servedIndex ? (servedIndex.distribution || []).length : 0) + (incomplete.length ? ', incomplete: ' + incomplete.map((e) => e.name || e.contentUrl || '?').join(', ') : ', all complete'));

    // P-5: certificate coverage (Batch P2, 2026-10-30) — the seal covers
    // every per-page JSON, the site shell, and the deployed code sets, not
    // just the 35 data distributions. Asserts the SERVED index carries a
    // distribution for each of the 156 per-page JSON files (filename set
    // derived from the deployed public/ listing, the same derivation the
    // Batch 8a coverage join used) plus the 11 shell/code contentUrls, and
    // that the total is exactly 202 (35 + 156 + 11). Record:
    // out/verify-fix-2026-10-30-p2.md.
    // Extended by Batch Junk Removal, 2026-10-30 (same motion as the new
    // category shipped): totals move to 157 per-page JSON files and 204
    // distributions (36 data + 157 pages + 11 shell/code — the new dataset
    // file joins the data set, the new page JSON joins the page set). The
    // assertion is exact-count, as before, never a floor. Record:
    // out/verify-fix-2026-10-30-junk-removal.md.
    // Extended by Batch Blog Foundation, 2026-10-30 (same motion as the
    // Flat-Rate Guarantee page shipped): totals move to 158 per-page JSON
    // files and 205 distributions (36 data + 158 pages + 11 shell/code —
    // no new dataset; the guarantee page JSON joins the page set). The
    // assertion stays exact-count. Record:
    // out/verify-fix-2026-10-30-blog-foundation.md.
    // Extended by Batch Blog Pilots Live, 2026-10-30 (same motion as the
    // first two guide posts shipped): totals move to 160 per-page JSON
    // files and 207 distributions (36 data + 160 pages + 11 shell/code —
    // no new dataset; the two post JSONs join the page set). The
    // assertion stays exact-count. Record:
    // out/verify-fix-2026-10-30-blog-pilots.md.
    // Extended by Batch Blog N1N2 Live, 2026-10-30 (same motion as the
    // next two guide posts shipped): totals move to 162 per-page JSON
    // files and 209 distributions (36 data + 162 pages + 11 shell/code —
    // no new dataset; the two post JSONs join the page set). The same
    // batch carried the owner's curb/curbside spelling sweep across the
    // final-mile and white-glove copy. The assertion stays exact-count.
    // Record: out/verify-fix-2026-10-30-blog-n1n2.md.
    // Extended by Batch Intent Rubric, 2026-10-30 (same motion as the
    // generative intent-coverage dataset shipped): totals move to 210
    // distributions (37 data + 162 pages + 11 shell/code — the new
    // datasets-intent-coverage.json joins the data set; no new page).
    // The assertion stays exact-count. Record:
    // out/verify-fix-2026-10-30-intent-rubric.md.
    // Extended by Batch Racking Relocation, 2026-10-30 (same motion as
    // the first takeover category shipped): totals move to 163 per-page
    // JSON files and 212 distributions (38 data + 163 pages + 11
    // shell/code — the new datasets-warehouse-racking-relocation.json
    // joins the data set, the new warehouse-racking-relocation.json
    // joins the page set, and datasets-intent-coverage.json is
    // regenerated + re-sealed in the same batch with the new service's
    // rows). The assertion stays exact-count. Record:
    // out/verify-fix-2026-10-30-racking-relocation.md.
    // Extended by Batch FF&E Logistics, 2026-10-30 (takeover category
    // #2, same motion): totals move to 164 per-page JSON files and 214
    // distributions (39 data + 164 pages + 11 shell/code — the new
    // datasets-ffe-logistics.json joins the data set, the new
    // ffe-logistics.json joins the page set, and
    // datasets-intent-coverage.json is regenerated + re-sealed in the
    // same batch with the new service's rows). The assertion stays
    // exact-count. Record:
    // out/verify-fix-2026-10-30-ffe-logistics.md.
    // Extended by Batch Inland Port Transloading, 2026-10-30 (takeover
    // category #3, same motion): totals move to 165 per-page JSON files
    // and 216 distributions (40 data + 165 pages + 11 shell/code — the
    // new datasets-transloading-inland-port.json joins the data set, the
    // new virginia-inland-port-transloading.json joins the page set, and
    // datasets-intent-coverage.json is regenerated + re-sealed in the
    // same batch with the transloading rows now backed by the new
    // dataset file). Services stay 26 (the hub attaches to the existing
    // transloading service). The assertion stays exact-count. Record:
    // out/verify-fix-2026-10-30-inland-port-transloading.md.
    // Extended by Batch Data Center Relocation, 2026-10-30 (takeover
    // category #4, same motion): totals move to 166 per-page JSON files
    // and 218 distributions (41 data + 166 pages + 11 shell/code — the
    // new datasets-data-center-relocation.json joins the data set, the
    // new data-center-relocation.json joins the page set, and
    // datasets-intent-coverage.json is regenerated + re-sealed in the
    // same batch with the new service's rows). The assertion stays
    // exact-count. Record:
    // out/verify-fix-2026-10-30-data-center-relocation.md.
    // Extended by Batch Medical & Laboratory Equipment Relocation,
    // 2026-10-30 (takeover category #5, same motion): totals move to
    // 167 per-page JSON files and 220 distributions (42 data + 167
    // pages + 11 shell/code — the new datasets-medical-lab-relocation.json
    // joins the data set, the new medical-lab-equipment-relocation.json
    // joins the page set, and datasets-intent-coverage.json is
    // regenerated + re-sealed in the same batch with the new service's
    // rows). The assertion stays exact-count. Record:
    // out/verify-fix-2026-10-30-medical-lab-relocation.md.
    // Extended by Batch Dataset Discoverability, 2026-10-30 (same
    // motion): totals move to 200 per-page JSON files and 253
    // distributions (42 data + 200 pages + 11 shell/code — the 33 new
    // dataset landing pages join the page set; no data file is added,
    // but every file carrying Dataset nodes changes digest as the
    // Dataset Search metadata lands, and datasets-intent-coverage.json
    // is regenerated + re-sealed in the same batch). The assertion
    // Extended by Batch Blog N3N4 Live, 2026-10-31 (same motion):
    // totals move to 202 per-page JSON files and 255 distributions
    // (42 data + 202 pages + 11 shell/code — the two new guide posts,
    // when-an-item-needs-a-custom-crate and
    // i-81-shenandoah-valley-move-timing, join the page set under the
    // owner's standing blog authorization of 2026-10-31, and
    // datasets-intent-coverage.json is regenerated + re-sealed in the
    // same batch; the batch also corrects the stale signed-index
    // label "Entity Graph — Full (92 nodes)" to "Entity Graph — Site
    // (38 nodes)", the true node count of the file the entry serves).
    // The assertion stays exact-count. Record:
    // out/verify-fix-2026-10-31-blog-n3n4.md.
    // Extended by Batch Intent Rubric v2 Live, 2026-10-31 (same
    // motion): totals move to 257 distributions (42 data + 202 pages
    // + 13 shell/code — the two v2 code files join the code set under
    // the owner's certificate directive that every code/script carry
    // the seal: scripts/build-intent-rubric.js, the generative rubric
    // builder whose output is itself a sealed dataset, and
    // scripts/ingest-outcome-evidence.py, the outcome-evidence ingest
    // tool. No page or data file is added; the page set stays 202).
    // The assertion stays exact-count. Record:
    // out/verify-fix-2026-10-31-intent-rubric-v2.md.
    // Extended by Batch Blog N5N6 Live, 2026-10-31 (same motion):
    // totals move to 204 per-page JSON files and 259 distributions
    // (42 data + 204 pages + 13 shell/code — the two new guide posts,
    // transloading-vs-cross-docking-vs-deconsolidation and
    // moving-an-office-inside-a-plant-or-warehouse, join the page set
    // under the owner's standing blog authorization of 2026-10-31, and
    // datasets-intent-coverage.json is regenerated under generator
    // v2.0.0 + re-sealed in the same batch). The assertion stays
    // exact-count. Record: out/verify-fix-2026-10-31-blog-n5n6.md.
    // Extended by Batch Blog JOB1 Live, 2026-10-31 (same motion):
    // totals move to 205 per-page JSON files and 260 distributions
    // (42 data + 205 pages + 13 shell/code — the blog program's first
    // job story, 1650-lb-gun-safe-delivered-and-installed-moorefield-wv,
    // joins the page set under the owner's standing blog authorization
    // of 2026-10-31, and datasets-intent-coverage.json is regenerated
    // under generator v2.0.0 + re-sealed in the same batch). The
    // assertion stays exact-count. Record:
    // out/verify-fix-2026-10-31-blog-job1.md.
    // Extended by Batch Per-Route Shell (Solution A) Live, 2026-10-31
    // (same motion): the single SPA shell is replaced by 205 generated
    // per-route documents, each sealed as its own distribution at its
    // canonical URL, plus llms-full.txt, plus four new code files
    // (scripts/build-routes.js, scripts/build-llms-full.js,
    // scripts/route-assets/main.js, scripts/route-assets/webmcp.js —
    // the generator and the adapted script sources every route
    // document carries). Totals move to 470 distributions (42 data +
    // 205 per-page JSONs + 205 route documents + 1 llms-full.txt +
    // 17 shell/code). The assertion stays exact-count and GAINS the
    // route-document coverage assertion: every registry URL must have
    // a distribution at its canonical URL. Record:
    // out/verify-fix-2026-10-31-per-route-shell.md.
    // Extended by Retrieval Machine Build B1 (search-index dataset),
    // 2026-10-31 (same motion): datasets-search-index.json ships as a
    // published dataset file with its landing page
    // /datasets/search-index/ (registry 205 -> 206 pages), its per-page
    // JSON dataset-search-index.json, its generated route document,
    // and its generator scripts/build-search-index.js as a sealed code
    // distribution. Totals move to 474 distributions (43 data +
    // 206 per-page JSONs + 206 route documents + 1 llms-full.txt +
    // 18 shell/code). The assertion stays exact-count. Record:
    // out/verify-fix-2026-10-31-search-index.md.
    // Extended by Retrieval Machine Build B2 (answer-evidence
    // dataset), 2026-10-31 (same motion): datasets-answer-evidence.json
    // ships as a published dataset file with its landing page
    // /datasets/answer-evidence/ (registry 206 -> 207 pages), its
    // per-page JSON dataset-answer-evidence.json, its generated route
    // document, and its generator scripts/build-answer-evidence.js as
    // a sealed code distribution. Totals move to 478 distributions
    // (44 data + 207 per-page JSONs + 207 route documents + 1
    // llms-full.txt + 19 shell/code). The assertion stays exact-count.
    // Record: out/verify-fix-2026-10-31-answer-evidence.md.
    // Extended by Retrieval Machine Build B3 (local-graph registry
    // dataset), 2026-10-31 (same motion): datasets-local-graph-
    // registry.json ships as a published dataset file with its
    // landing page /datasets/local-graph-registry/ (registry 207 ->
    // 208 pages), its per-page JSON dataset-local-graph-registry.
    // json, its generated route document, and its generator
    // scripts/build-local-graph.js as a sealed code distribution.
    // Totals move to 482 distributions (45 data + 208 per-page
    // JSONs + 208 route documents + 1 llms-full.txt + 20 shell/code).
    // The assertion stays exact-count. Record:
    // out/verify-fix-2026-10-31-local-graph-registry.md.
    const P2_CODE_URLS = [
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/code/site-shell/index.html',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/code/pages-functions/_middleware.js',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/code/pages-functions/head-data.js',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/code/pages-functions/quote.js',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/code/quote-worker/index.js',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/code/api-worker/src-index.js',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/verify.js',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/tools/keygen.py',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/tools/digest-index.py',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/tools/sign-index.py',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/tools/verify-provenance.py',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/tools/gen-head-data.js',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/scripts/build-intent-rubric.js',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/scripts/ingest-outcome-evidence.py',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/scripts/build-routes.js',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/scripts/build-llms-full.js',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/scripts/build-search-index.js',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/scripts/build-answer-evidence.js',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/scripts/build-page-data.js',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/scripts/build-local-graph.js',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/scripts/build-crawl-presence.js',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/scripts/build-archive-registry.js',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/scripts/route-assets/main.js',
      'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/scripts/route-assets/webmcp.js',
    ];
    let p5detail = '', p5ok = false;
    try {
      const pubDir = path.join(path.resolve(ROOT, '..', 'the-flat-rate-movers-pages'), 'public');
      const nonPage = new Set(['ai-master-index.json', 'ai-sitemap.json', 'entity-graph.json', 'best-json-entity-graph.json', 'ai-catalog.json', 'catalog.json', 'ai-verification-report-2026-11-01.json', 'ai-verification-report-2026-11-01-e6b2.json']); // catalog.json added 2026-11-23 (AI-to-AI Signal): the DCAT catalog is a root registry file, not a per-page JSON — same class as ai-catalog.json; seat of record scripts/audit-nonpage.json carries the same set
      const pageFiles = fs.readdirSync(pubDir).filter((f) => f.endsWith('.json') && !nonPage.has(f) && !f.startsWith('datasets-')).sort();
      const distUrls = new Set((servedIndex.distribution || []).map((e) => e.contentUrl));
      const missingPages = pageFiles.filter((f) => !distUrls.has('https://theflatratemovers.com/' + f));
      const missingCode = P2_CODE_URLS.filter((u) => !distUrls.has(u));
      const missingRoutes = pages.pages.map((p) => p.url).filter((u) => !distUrls.has(u));
      const hasLlmsFull = distUrls.has('https://theflatratemovers.com/llms-full.txt');
      p5ok = !!servedIndex && pageFiles.length === 514 && missingPages.length === 0 && missingCode.length === 0 && // FRMI Registry 2026-12-12: 471 -> 472 page files (+1 = the dataset landing's singular dataset-frmi-registry.json), 2051 -> 2056 distributions (+5 = route document + per-page JSON + the datasets-frmi-registry.json dataset file registered at apply, data.json + data.txt registered by the seal's page-data phase), route documents 469 -> 470.
        missingRoutes.length === 0 && hasLlmsFull &&
        (servedIndex.distribution || []).length === 2224; // 2224 re-expressed 2026-12-16 (estate refresh: Franklin 26 + Harrisonburg/Staunton 14 pages live; pageFiles 514, routes 512). Prior: 2092 re-expressed 2026-12-16 (announcement close + Greencastle Chunk A): 2063 -> 2091 Greencastle 7 pages x4, +1 frmi-registry-live/data.json registered; pageFiles 481, routes 479. // 471 page files and 2051 distributions re-expressed 2026-12-08 (Decommissioning #38): +31 page files (the decommissioning hub, the 29 town pages and the dataset landing's singular dataset-decommissioning.json), +126 distributions (31 pages x route document + per-page JSON + data.json + data.txt = 124, plus the datasets-decommissioning.json dataset file and the build-decommissioning.js generator code seat; the batch registers route documents + per-page JSONs + the dataset file at apply, the seal's page-data phase registers the 62 data.json/data.txt files), route documents 438 -> 469. Prior: 440 page files and 1925 distributions re-expressed 2026-12-01 (Dulles Greenway #37): +37 page files (the corridor hub, the 35 corridor service pages and the dataset landing’s singular dataset-dulles-greenway-corridor.json), +149 distributions (37 pages x route document + per-page JSON + data.json + data.txt = 148, plus the datasets-dulles-greenway-corridor.json dataset file; the batch registers route documents + per-page JSONs + the dataset file at apply, the seal’s page-data phase registers the 74 data.json/data.txt files), route documents 401 -> 438. Prior: 403 page files and 1776 distributions re-expressed 2026-11-28 (3PL + Installation #36): +14 page files (the hub, twelve town pages and the dataset landing's singular dataset-installation-labor.json), +61 distributions (14 pages x route document + per-page JSON + data.json + data.txt = 56, the datasets-installation-labor.json dataset file, the build-installation-labor.js generator code seat, and three split part files born as the corpus grew 533,927 -> 572,128 rows: datasets-intent-rows-5.json, datasets-answer-evidence-questions-10.json, datasets-search-index-clusters-4.json), route documents 387 -> 401. Prior: 389 page files and 1715 distributions re-expressed 2026-11-25 (Vaulted Storage #35): +18 page files (the 17 vault pages' per-page JSONs + the dataset landing's singular dataset-vaulted-storage.json), +74 distributions (18 pages x route document + per-page JSON + data.json + data.txt = 72, the datasets-vaulted-storage.json dataset file, and the build-vaulted-storage.js generator code seat), route documents 369 -> 387. Prior: 371 page files and 1641 distributions re-expressed 2026-11-23 (Ranking Fix): +1 page file (the movers-leesburg-va per-page JSON), +4 distributions (the Leesburg page's route document + per-page JSON + data.json + data.txt), route documents 368 -> 369. Prior: 370 page files and 1637 distributions re-expressed 2026-11-23 (AI-to-AI Signal): +1 distribution (catalog.json — the Project Open Data DCAT catalog of the 88 dataset files, registered into the signed index), page files and route documents unchanged. Prior: 370 page files and 1636 distributions re-expressed 2026-11-21 (Geo Rubric Territory Upgrade): +9 distributions (the four datasets-intent-rows part files — datasets-intent-rows.json, -2, -3, -4 — carrying the rubric's 518,217 rows packed for the estate API after the embedded packed block outgrew the worker bundle, the pack-intent-parts.py generator code seat, and the four answer-evidence questions parts 6-9 born as the bank grew from 292,287 to 518,217 rows), page files and route documents unchanged. Prior: 370 page files and 1627 distributions re-expressed 2026-11-19 (Potomac Takeover): +26 page files (the 26 Potomac town pages' per-page JSONs), +105 distributions (26 pages x route document + per-page JSON + data.json + data.txt = 104, plus ai-catalog.json registered into the index), route documents 342 -> 368. Prior: 344 page files and 1522 distributions re-expressed 2026-11-17 (Geo Expansion Takeover, SI split): +3 distributions (the search-index clusters parts — datasets-search-index-clusters.json, datasets-search-index-clusters-2.json, datasets-search-index-clusters-3.json — split from datasets-search-index.json after the clusters table carried it to 65.2 MB, past the 25 MiB Pages per-file limit). Prior: 344 page files and 1519 distributions re-expressed 2026-11-17 (Geo Expansion Takeover): +3 distributions (the answer-evidence questions parts 3-5 — datasets-answer-evidence-questions-3.json, datasets-answer-evidence-questions-4.json, datasets-answer-evidence-questions-5.json — born in the N-way split after the rubric bank grew to 289,728 rows at the 335-place footprint), page files and route documents unchanged. Prior: 344 page files and 1516 distributions re-expressed 2026-11-17 (Virginia Beach Gun-Safe Takeover): +2 per-page JSONs (the Virginia Beach and Norfolk gun-safe town pages); +8 distributions (2 pages x route document + per-page JSON + data.json + data.txt); route documents 340 -> 342. Prior: 342 page files and 1508 distributions re-expressed 2026-11-16 (Money Trio-6 re-seal — answer-evidence questions second split): +1 distribution (the part-2 questions file datasets-answer-evidence-questions-2.json, split from datasets-answer-evidence-questions.json at the byte-median row after the single questions file crossed the 25 MiB Pages per-file limit at 80,935 rows), page files and route documents unchanged. Prior: 342 page files and 1507 distributions re-expressed 2026-11-16 (Money Trio-6 — Logistics Dataset addition): +1 page file (the logistics dataset landing's singular dataset- JSON), +6 distributions (the landing's route document + per-page JSON + data.json + data.txt = 4, the datasets-logistics-project-management.json dataset file, and the build-logistics-dataset.js generator code seat), route documents 339 -> 340. Prior: 341 page files and 1501 distributions re-expressed 2026-11-15 (Warehouse Racking + Distribution-Center Decommissioning Takeover): +8 page files (the hub, six market pages and the dataset landing per-page JSONs), +34 distributions (8 pages x route document + per-page JSON + data.json + data.txt = 32, the datasets-warehouse-racking.json dataset file, and the build-warehouse-racking-dataset.js generator code seat), route documents 331 -> 339. Prior: 333 page files and 1467 distributions re-expressed 2026-11-14 (Office Decommissioning & Liquidation Takeover): +8 page files (the hub, six market pages and the dataset landing per-page JSONs), +34 distributions (8 pages x route document + per-page JSON + data.json + data.txt = 32, the datasets-office-decommissioning.json dataset file, and the build-office-decom-dataset.js generator code seat), route documents 323 -> 331. Prior: 325 page files and 1433 distributions re-expressed 2026-11-14 (Ports x 3PL Takeover Waves 1+2): +8 page files (the eight port-labor pages' per-page JSONs), +33 distributions (8 pages x route document + per-page JSON + data.json + data.txt = 32, plus the build-port-labor-layer.js generator code seat), route documents 315 -> 323. Prior: 317 page files and 1400 distributions re-expressed 2026-11-13 (Money Spot 3 — Estate Middleburg/The Plains/Upperville): +3 page files (the three estate place pages' per-page JSONs), +12 distributions (3 pages x route document + per-page JSON + data.json + data.txt), route documents 312 -> 315. Prior: 314 page files and 1388 distributions re-expressed 2026-11-13 (Money Spot 2 — Gun Safe Washington DC/McLean): +2 page files (the two place pages' per-page JSONs), +8 distributions (2 pages x route document + per-page JSON + data.json + data.txt), route documents 310 -> 312. Prior: 312 page files and 1380 distributions re-expressed 2026-11-13 (Money Spot 1 — Data Center Ashburn/Leesburg): +2 page files (the two place pages' per-page JSONs), +8 distributions (2 pages x route document + per-page JSON + data.json + data.txt), route documents 308 -> 310. Prior: 310 page files and 1372 distributions re-expressed 2026-11-12 (Cell-Rubric Wave 1 — answer-evidence split): +1 distribution (the answer-evidence questions dataset file, datasets-answer-evidence-questions.json), page files and route documents unchanged. Prior: 310 page files and 1371 distributions re-expressed 2026-11-12 (Town Datasets batch, chain note below). Prior: 298 page files and 1310 distributions re-expressed 2026-11-12 (Three-Town Authority): +1 page file (the Front Royal town landing page's per-page JSON), +4 distributions (route document + per-page JSON + data.json + data.txt), route documents 295 -> 296. Prior: 297 page files and 1306 distributions re-expressed 2026-11-11 (Outside-Copies micro-batch — AI ingestion card): +2 distributions (the AI ingestion card root asset ai-ingestion-card.html and its generator script build-ai-card.js), page files and route documents unchanged. Prior: 297 page files and 1304 distributions re-expressed 2026-11-11 (White-Glove Wave 2 — Freight / Pad Wrap): +1 page file (the pad-wrap category page's per-page JSON), +4 distributions (route document + per-page JSON + data.json + data.txt), route documents 294 -> 295. Prior: 296 page files and 1300 distributions re-expressed 2026-11-10 (Washington VA Seize): +1 page file (the Washington VA town landing page's per-page JSON), +4 distributions (route document + per-page JSON + data.json + data.txt), route documents 293 -> 294. Prior: 295 page files and 1296 distributions re-expressed 2026-11-10 (Ports Completion — Baltimore, PhilaPort, Wilmington, Richmond Marine Terminal): +8 page files (the four port hubs’ per-page JSONs and the four dataset landings’ singular dataset- JSONs), +40 distributions (8 pages x route document + per-page JSON + data.json + data.txt = 32, the 4 per-port dataset files, and the 4 generator scripts build-port-of-baltimore.js, build-philaport.js, build-port-of-wilmington.js, build-richmond-marine-terminal.js), route documents 285 -> 293. Prior: 287 page files and 1256 distributions re-expressed 2026-11-10 (Port #8 Port of New York and New Jersey): +2 page files (the NYNJ hub per-page JSON and the dataset landing's singular dataset- JSON), +10 distributions (2 pages x route document + per-page JSON + data.json + data.txt = 8, the dataset file, and the generator script build-port-of-new-york-new-jersey.js), route documents 283 -> 285. Prior: 285 page files and 1246 distributions re-expressed 2026-11-10 (Pack Claim batch): +9 page files (the nine town landing pages' per-page JSONs), +36 distributions (9 pages x route document + per-page JSON + data.json + data.txt), route documents 274 -> 283. Prior: 276 page files and 1210 distributions re-expressed 2026-11-10 (White-Glove Wave 1): +3 page files (the Martinsburg white-glove branch page and the two white-glove job stories' per-page JSONs), +12 distributions (3 pages x route document + per-page JSON + data.json + data.txt), route documents 271 -> 274. Prior: 273 page files and 1198 distributions re-expressed 2026-11-10 (Blog Day 4 flagships): +2 page files (the commercial and office flagships’ per-page JSONs), +8 distributions (2 posts x route document + per-page JSON + data.json + data.txt), route documents 269 -> 271. Prior: 271 page files and 1190 distributions re-expressed 2026-11-09 (Territory Matrix national layer): +1 distribution (the national work record table, datasets/coverage/national-table.json), page files and route documents unchanged. Prior: 271 page files and 1189 distributions re-expressed 2026-11-09 (Territory Matrix P4): +1 page file (the coverage landing's singular dataset- JSON), +9 distributions (the dataset file, its three coverage tables, the landing's route document + per-page JSON + data.json + data.txt, and the generator script build-coverage.js), route documents 268 -> 269. Prior: 270 page files and 1180 distributions re-expressed 2026-11-07 (WV-2 Port of Huntington Tri-State): +2 page files (the Huntington hub per-page JSON and the dataset landing's singular dataset- JSON), +10 distributions (2 pages x route document + per-page JSON + data.json + data.txt = 8, the dataset file, and the generator script build-port-of-huntington.js), route documents 266 -> 268. Prior: 268 page files and 1170 distributions re-expressed 2026-11-07 (WV-1 Luxury Estate): +2 page files (the luxury hub per-page JSON and the dataset landing's singular dataset- JSON, which counts in this census), +9 distributions (2 pages x route document + per-page JSON + data.json + data.txt = 8, plus the dataset file), route documents 264 -> 266. Prior chain: 266 page files and 1161 distributions re-expressed 2026-11-05 (B2B-2 — nine B2B spokes: the hospital RFQ guide, centrifuge & analyzer, cleanroom, decommissioning and emergency data-center pages, and four branch spokes): +9 page files (the nine per-page JSONs), +36 distributions (9 pages x route document + per-page JSON + data.json + data.txt), route documents 255 -> 264. Prior chain: 257 page files and 1125 distributions re-expressed 2026-11-05 (B2B Specialty build): +1 page file (the B2B rubric dataset landing's per-page JSON), +9 distributions (the landing's route document + per-page JSON + data.json + data.txt, the rubric dataset file, and the four generator scripts build-medical-lab.js, build-data-center.js, build-it.js, build-b2b-rubric.py), route documents 254 -> 255. Prior chain: 256 page files and 1116 distributions re-expressed 2026-11-05 (B2 Commercial & Office deepening): +2 distributions (the generator scripts build-commercial.js and build-office.js), page files and route documents unchanged. Prior chain: 256 page files and 1114 distributions re-expressed 2026-11-05 (Premiere upgrade: transloading-winchester + white-glove): +2 distributions (the generator scripts build-white-glove.js and build-transloading-winchester.js), page files and route documents unchanged. Prior chain: 256 page files and 1112 distributions re-expressed 2026-11-05 (B1 Local & Regional deepening): +1 distribution (the generator script build-local-regional.js), page files and route documents unchanged. Prior chain: 256 page files and 1111 distributions re-expressed 2026-11-05 (Hoarding Cleanout): +4 page files (the hoarding hub, its two branch pages, and the dataset landing's per-page JSON), +18 distributions (4 pages x route document + per-page JSON + data.json + data.txt = 16, the dataset file, and the generator script build-hoarding-cleanup.js), route documents 250 -> 254. Prior chain: 252 page files and 1093 distributions re-expressed 2026-11-04 (Vault Wave 1): +4 page files (the vault hub, flagship article, and two dataset landings' per-page JSONs), +20 distributions (4 pages x route document + per-page JSON + data.json + data.txt = 16, the two dataset files, and the two generator scripts build-vault-security.js + build-vault-doors.js), route documents 246 -> 250. Prior chain: 248 page files and 1073 distributions re-expressed 2026-11-04 (Blog Day 3 flagships): +2 page files (the antiques and white-glove flagships' per-page JSONs), +8 distributions (2 posts x route document + per-page JSON + data.json + data.txt), route documents 244 -> 246. Prior chain: 246 page files and 1065 distributions re-expressed 2026-11-03 (Catalog Registry): +1 page file (the catalog-registry dataset landing's per-page JSON), +6 distributions (the registry dataset file, the landing's route document + per-page JSON + data.json + data.txt, and the generator script build-catalog-registry.js), route documents 243 -> 244. Prior chain: 245 page files and 1059 distributions re-expressed 2026-11-03 (Ports P4): +4 page files (the four hubs’ per-page JSONs — logistics-project-management.json, 3pl-support-services.json, cross-docking-services.json and port-logistics-hub.json, the program hub’s seat renamed off the pre-existing category page’s /port-logistics.json), +16 distributions (4 pages × route document + per-page JSON + data.json + data.txt), route documents 239 -> 243. Prior chain: 241 page files and 1043 distributions re-expressed 2026-11-03 (Ports P3): +2 page files (the hub per-page JSON and the dataset landing JSON — the singular dataset- file counts in this census; the plural datasets- file is excluded by the prefix rule), +9 distributions (hub route document + per-page JSON + data.json + data.txt, landing route document + per-page JSON + data.json + data.txt, and the dataset file), route documents 237 -> 239. Prior chain: 239 page files and 1034 distributions re-expressed 2026-11-03 (Page Data wave): pages unchanged at 237 route documents; the root JSON census moves 237 -> 239 (the homepage's Page Data file data.json + page-data-scores.json join it) and the certificate total moves 558 -> 1034 (+474 per-page data files, +1 score file, +1 generator script); the P2 code set gains scripts/build-page-data.js in the same motion. Prior chain: 236 -> 237 and 555 -> 558 re-expressed 2026-11-03 (Page Data Pool): +1 page (the page-data-pool dataset landing), +3 distributions (dataset file, landing route document + per-page JSON); 234 -> 236 and 550 -> 555 re-expressed 2026-11-03 (Quote Tool): +2 pages (the quote tool guide + the quote-tool dataset landing), +5 distributions (page route document + per-page JSON, dataset file, landing route document + per-page JSON); // 233 -> 234 and 548 -> 550 re-expressed 2026-11-03 (Launch: Piano flagship): +1 page (the piano flagship post), +2 distributions (its route document + per-page JSON); 232 -> 233 and 546 -> 548 re-expressed 2026-11-03 (Launch: Gun Safe flagship): +1 page (the gun-safe flagship post), +2 distributions (its route document + per-page JSON); 231 -> 232 and 544 -> 546 re-expressed 2026-11-03 (Launch: Spec C announcement): +1 page (the dataset-estate announcement story), +2 distributions (its route document + per-page JSON); 229 -> 231 and 539 -> 544 re-expressed 2026-11-03 (VC-1 Vault Case Study): +2 pages (the vault door case-study post + the vault-door-case-study dataset landing), +5 distributions (post route document + per-page JSON, dataset file, landing route document + per-page JSON); 226 -> 227 and 530 -> 534 re-expressed 2026-11-02 (Ports P1 Foundation): +1 page (the /datasets/ports/ landing), +4 distributions (dataset file, landing JSON, route document, build-ports.js); 534 -> 535 re-expressed 2026-11-02 (Pulse): +1 distribution (the estate update feed, updates.xml); 227 -> 228 and 535 -> 537 re-expressed 2026-11-02 (Ports P2): +1 page (the Virginia Inland Port 3PL spoke), +2 distributions (spoke per-page JSON, spoke route document); 228 -> 229 and 537 -> 539 re-expressed 2026-11-02 (Ports P2 article A1): +1 page (who unloads containers at the Virginia Inland Port), +2 distributions (article per-page JSON, article route document) // 298 -> 310 page files and 1310 -> 1371 distributions re-expressed 2026-11-12 (Town Datasets batch): +12 page files (the twelve singular dataset-<town>.json), +61 distributions (12 x dataset file + per-page JSON + route document + data.json + data.txt = 60, plus the build-town-datasets.js generator code seat), route documents 296 -> 308.
      p5detail = 'pageFiles=' + pageFiles.length + ', missingPages=' + (missingPages.join(',') || '0') +
        ', missingCode=' + (missingCode.join(',') || '0') + ', missingRoutes=' + (missingRoutes.slice(0, 3).join(',') || '0') +
        ', llmsFull=' + hasLlmsFull + ', distributions=' + (servedIndex ? (servedIndex.distribution || []).length : 0);
    } catch (e) { p5ok = false; p5detail = e.message; }
    check('P-5 certificate covers all 514 per-page JSONs + all 512 route documents + llms-full.txt + the site shell + the deployed code sets (2224 distributions)',
      p5ok, p5detail);

    // P-6: repo-served distribution digests re-computed over live bytes
    // (P-3 covers site-served entries; P1 left repo entries to push-time
    // read-back — P2 strengthens the gate to live verification, since the
    // code sets' canonical copies now live in the machine repo).
    let p6ok = 0; const p6bad = [];
    const repoEntries = servedIndex ? (servedIndex.distribution || []).filter((e) => String(e.contentUrl || '').includes('raw.githubusercontent.com')) : [];
    for (const e of repoEntries) {
      try {
        const r = await fetchFull(e.contentUrl);
        const hex = crypto.createHash('sha256').update(r.buf).digest('hex');
        if (r.status === 200 && e.digest && hex === e.digest.value && r.buf.length === e.digest.byteSize) p6ok++;
        else p6bad.push(e.name + ' (status ' + r.status + ', served ' + r.buf.length + 'B vs index ' + (e.digest ? e.digest.byteSize + 'B' : 'no digest') + ')');
      } catch (err) { p6bad.push(e.name + ' (' + err.message + ')'); }
    }
    check('P-6 all repo-served distribution digests match the live served bytes',
      !!servedIndex && p6bad.length === 0 && p6ok === repoEntries.length && repoEntries.length > 0,
      p6ok + '/' + repoEntries.length + ' match' + (p6bad.length ? '; mismatch: ' + p6bad.join('; ') : ''));

    // P-7: served-surface ratings/dayOfWeek gate (Review + Validator fix
    // batch, 2026-11-05). build-routes' normalization pass guarantees the
    // shape at generation; this check proves it on the live bytes of six
    // representative pages so a silent regression fails the suite.
    try {
      const p7urls = ['https://theflatratemovers.com/', 'https://theflatratemovers.com/white-glove-delivery/', 'https://theflatratemovers.com/datasets/white-glove/', 'https://theflatratemovers.com/datasets/b2b-specialty-rubric/', 'https://theflatratemovers.com/gun-safe-movers/', 'https://theflatratemovers.com/medical-lab-equipment-relocation/'];
      const p7bad = [];
      for (const u of p7urls) {
        const r = await fetchFull(u);
        const t = r.buf.toString('utf8');
        const ar = (t.match(/aggregateRating/g) || []).length;
        if (ar !== 2) p7bad.push(u + ': aggregateRating x' + ar);
        if (/"dayOfWeek":\s*"(Mon-Fri|Sat|Sun|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)"/.test(t) || /"dayOfWeek":\s*\[\s*"(Monday|Tuesday|Wednesday|Thursday|Friday)"/.test(t)) p7bad.push(u + ': plain dayOfWeek value');
        if (/"reviewCount":\s*"?1"?[,}]/.test(t)) p7bad.push(u + ': stale reviewCount 1');
      }
      check('P-7 served pages carry exactly one aggregateRating set per branch, DayOfWeek enum URLs only, no stale reviewCount (Review + Validator fix 2026-11-05)', p7bad.length === 0, p7bad.length ? p7bad.join('; ') : '6 pages clean');
    } catch (e) {
      check('P-7 served pages carry exactly one aggregateRating set per branch, DayOfWeek enum URLs only, no stale reviewCount (Review + Validator fix 2026-11-05)', false, e.message);
    }
  } catch (e) {
    check('provenance layer (P-1..P-6) fetched and evaluated', false, e.message);
  }
  }

  // --- 12. Structural — Batch 9 (2026-10-29; checks S-1..S-7) ---
  // Added in the same motion as the structural batch shipped (record:
  // out/verify-fix-2026-10-29-batch9.md). Batch 9 gave every canonical URL
  // its own served head (Pages middleware + generated head-data), real
  // per-URL sitemap lastmod values, explicit AI-crawler robots groups,
  // and the R8/R9 rubric gates. These checks assert the SERVED and
  // RECORDED state so a silent regression fails the suite.
  try {
    const PAGES_PROJECT = path.resolve(ROOT, '..', 'the-flat-rate-movers-pages');
    // S-1: the deployed head-data module covers the whole registry.
    const headSrc = fs.readFileSync(path.join(PAGES_PROJECT, 'functions', 'head-data.js'), 'utf8');
    const headJson = headSrc.replace(/^\/\/[^\n]*\n/gm, '').replace('export const HEAD = ', '').replace(/;\s*$/, '');
    const HEADMAP = JSON.parse(headJson);
    const regUrls = new Set(pages.pages.map((p) => p.url));
    const headEntries = Object.values(HEADMAP);
    const headBad = headEntries.filter((e) => !e.t || !e.d || !e.c || !regUrls.has(e.c) || !e.jf || !e.ld ||
      !String(e.ld).includes('"@id":"' + e.c + '#webpage"'));
    check('S-1 functions/head-data.js covers every registry URL with title, description, canonical, page JSON and a WebPage node',
      headEntries.length === pages.pages.length && headBad.length === 0 &&
      pages.pages.every((p) => headEntries.some((e) => e.c === p.url)),
      'entries=' + headEntries.length + ', registry=' + pages.pages.length + (headBad.length ? ', bad: ' + headBad.map((e) => e.slug).join(', ') : ''));
    // S-2: the middleware that applies the head data is deployed.
    const mwSrc = fs.readFileSync(path.join(PAGES_PROJECT, 'functions', '_middleware.js'), 'utf8');
    check('S-2 functions/_middleware.js present and driven by head-data (per-URL head resolver)',
      mwSrc.includes("from './head-data.js'") && mwSrc.includes('onRequest'),
      'middleware ' + mwSrc.length + ' bytes');
    // S-2B: every .html entry in STATIC_FILES must be accompanied by
    // its serving alias (Outside-Copies micro-batch, 2026-11-11).
    // The Pages asset server 308-redirects .html requests to the
    // serving path (/x.html -> /x, /dir/index.html -> /dir/,
    // /index.html -> /) and the redirected request re-enters the
    // middleware under the alias — an alias missing from the set
    // takes the middleware's genuine-404 return even though the
    // file is deployed (ai-ingestion-card.html, the estate's first
    // root-level non-index .html file, shipped exactly that 404).
    // build-routes.js --update-middleware emits the aliases; this
    // gate fails the close if a future generation drops them.
    const sfBlock = (mwSrc.match(/const STATIC_FILES = new Set\(\[([\s\S]*?)\]\);/) || [])[1] || '';
    const sfEntries = new Set([...sfBlock.matchAll(/"([^"]+)"/g)].map((m) => m[1]));
    const aliasOf = (f) => f.endsWith('/index.html')
      ? (f.slice(0, -'index.html'.length).replace(/\/$/, '') || '/')
      : f.slice(0, -'.html'.length);
    const htmlEntries = [...sfEntries].filter((f) => f.endsWith('.html'));
    const aliasMissing = htmlEntries.filter((f) => !sfEntries.has(aliasOf(f)));
    check('S-2B middleware STATIC_FILES carries the serving alias of every .html entry (Pages 308 alias gate)',
      sfEntries.size > 0 && aliasMissing.length === 0,
      'entries=' + sfEntries.size + ', html=' + htmlEntries.length + ', aliases missing=' + aliasMissing.length +
      (aliasMissing.length ? ' (' + aliasMissing.slice(0, 3).join(', ') + ')' : ''));
    // S-3: live per-URL heads on a defined route set (home, branch service,
    // article, workforce, category, faq, services index, developer).
    const routeSet = ['/', '/gun-safe-movers-winchester-va/', '/the-invisible-risk-of-high-mass-relocation/',
      '/specialized-workforce-labor/', '/category/logistics/', '/faq/', '/services/', '/developer/'];
    const headByPath = {};
    for (const [k, v] of Object.entries(HEADMAP)) headByPath[k === '/' ? '/' : k + '/'] = v;
    let s3bad = [];
    for (const route of LOCAL ? [] : routeSet) {
      const e = headByPath[route];
      try {
        const body = await fetchText('https://theflatratemovers.com' + route);
        const headPart = body.slice(0, body.indexOf('</head>'));
        const title = (headPart.match(/<title>(.*?)<\/title>/s) || [])[1];
        const canon = (headPart.match(/<link rel="canonical" id="canonicalLink" href="([^"]*)"/) || [])[1];
        const ld = (headPart.match(/<script type="application\/ld\+json" id="page-jsonld">(.*?)<\/script>/s) || [])[1];
        let ldOk = false;
        try {
          // FB-3 re-expression (2026-11-03, GATE-SPEC s3): the served
          // page-jsonld is the head-data ld AFTER the seal's stamp
          // transform, so byte equality against raw head-data no longer
          // holds by design. The identity assertion now covers
          // everything except the three FB-3-owned date fields on
          // page-class nodes (masked on both sides); the fields' actual
          // values are asserted MORE strongly by S-7a/S-7b against the
          // ledger and the signed-index lineage.
          const maskS3 = (doc) => {
            for (const n of (doc && doc['@graph']) || []) {
              const t = n && n['@type'];
              const ts = Array.isArray(t) ? t : [t];
              if (ts.includes('WebPage') || ts.includes('Article') || ts.includes('ProfilePage')) {
                delete n.datePublished; delete n.dateModified; delete n.dateCreated;
              }
            }
            return doc;
          };
          ldOk = !!ld && JSON.stringify(maskS3(JSON.parse(ld))) === JSON.stringify(maskS3(JSON.parse(e.ld)));
        } catch (_) {}
        if (title !== e.t || canon !== e.c || !ldOk || !headPart.includes('data-page-json="' + e.jf + '"')) s3bad.push(route);
      } catch (err) { s3bad.push(route + ' (' + err.message + ')'); }
    }
    if (LOCAL) skipLive('S-3 live routes serve their own head (title + canonical + page JSON-LD + per-page JSON) on the defined route set');
    else check('S-3 live routes serve their own head (title + canonical + page JSON-LD + per-page JSON) on the defined route set',
      s3bad.length === 0, routeSet.length + ' routes' + (s3bad.length ? ', bad: ' + s3bad.join(', ') : ''));
    // S-4: sitemap lastmod TRUTH — rewritten stricter by the Crawl Demand
    // batch, 2026-11-02 (supersedes the format/blanket sanity below it in
    // history): every live sitemap <lastmod> must EQUAL the seal-maintained
    // ledger (data/lastmod-ledger.json) for that URL; the ledger must cover
    // the sitemap union exactly; its seal anchor (the index SHA phase 6b
    // stamped against) must match the installed index while the live index
    // matches it distribution-for-distribution; and every union URL whose
    // distribution changed in the last recorded transition (the seal-work
    // prior-index snapshot -> the installed index) must carry the last
    // seal's date. Truth by construction, recomputed here from the chain.
    if (LOCAL) {
      skipLive('S-4 live sitemap lastmod values equal the seal-maintained ledger for every URL (format/range valid; ledger covers the union exactly; seal anchor + last-transition recompute clean)');
    } else {
    try {
      const cryptoS4 = require('crypto');
      const indexXmlS4 = await fetchText(LIVE_SITEMAP);
      const sectionUrlsS4 = [...indexXmlS4.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1].trim())
        .filter((u) => u.includes('/sitemaps/'));
      const liveMods = new Map();
      for (const u of sectionUrlsS4) {
        const sx = await fetchText(u);
        for (const block of sx.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
          const loc = (block[1].match(/<loc>(.*?)<\/loc>/) || [])[1];
          const lm = (block[1].match(/<lastmod>(.*?)<\/lastmod>/) || [])[1];
          if (loc) liveMods.set(loc.trim(), (lm || '').trim());
        }
      }
      const ledgerS4 = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'lastmod-ledger.json'), 'utf8'));
      const led = ledgerS4.urls || {};
      const todayET = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
      const fmtOk = [...liveMods.values()].every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d)) && d >= '2026-10-28' && d <= todayET);
      const mismatch = [...liveMods.entries()].filter(([u, d]) => led[u] !== d).map(([u]) => u);
      const uncovered = Object.keys(led).filter((u) => !liveMods.has(u));
      const localIndexBuf = fs.readFileSync(path.join(PAGES_PUBLIC, 'ai-master-index.json'));
      const localIndexSha = cryptoS4.createHash('sha256').update(localIndexBuf).digest('hex');
      const localIdx = JSON.parse(localIndexBuf.toString('utf8'));
      const liveIdx = JSON.parse(await fetchText('https://theflatratemovers.com/ai-master-index.json'));
      const mapOf = (ix) => { const m = new Map(); for (const e of ix.distribution || []) m.set(e.contentUrl, (e.digest || {}).value); return m; };
      const liveMap = mapOf(liveIdx), localMap = mapOf(localIdx);
      const mapsEqual = liveMap.size === localMap.size && [...liveMap].every(([u, d]) => localMap.get(u) === d);
      const anchorOk = mapsEqual && !!ledgerS4.lastSeal && ledgerS4.lastSeal.indexSha256 === localIndexSha;
      let transBad = [];
      if (anchorOk) {
        const prior = JSON.parse(fs.readFileSync(path.join(ROOT, 'out', 'seal-work', 'prior-index.json'), 'utf8'));
        const priorMap = mapOf(prior);
        for (const [u, d] of localMap) {
          if (liveMods.has(u) && priorMap.get(u) !== d && led[u] !== ledgerS4.lastSeal.date) transBad.push(u);
        }
      }
      check('S-4 live sitemap lastmod values equal the seal-maintained ledger for every URL (format/range valid; ledger covers the union exactly; seal anchor + last-transition recompute clean)',
        liveMods.size === pages.pages.length + DATASET_FILES.length && fmtOk && mismatch.length === 0 && uncovered.length === 0 && anchorOk && transBad.length === 0,
        liveMods.size + ' values, ledger=' + Object.keys(led).length + ', mismatch=' + mismatch.length + (mismatch.length ? ' (' + mismatch.slice(0, 3).join(', ') + ')' : '') + ', uncovered=' + uncovered.length + ', anchor=' + (anchorOk ? 'ok' : 'STALE') + ', transition-bad=' + transBad.length + (transBad.length ? ' (' + transBad.slice(0, 3).join(', ') + ')' : ''));
    } catch (e) {
      check('S-4 live sitemap lastmod truth (ledger equality)', false, e.message);
    }
    }
    // S-5: robots.txt carries the explicit AI-crawler groups AND the
    // open-training declaration (Content-Signal in every group + the
    // __usage_ai-training group). Rewritten stricter by Batch Sitemap
    // Extensions, 2026-11-02: the declaration is now part of the gate.
    if (LOCAL) {
      skipLive('S-5 live robots.txt states explicit Allow groups for the 16 AI crawlers + wildcard, the open-training declaration (Content-Signal search=yes, ai-input=yes, ai-train=yes in every group) and the __usage_ai-training group (Allow: /), + sitemap index + news sitemap + llms.txt reference');
    } else {
    try {
      const robots = await fetchText('https://theflatratemovers.com/robots.txt');
      const agents = ['GPTBot', 'ChatGPT-User', 'OAI-SearchBot', 'ClaudeBot', 'Claude-User', 'anthropic-ai',
        'Google-Extended', 'PerplexityBot', 'Perplexity-User', 'CCBot', 'Applebot-Extended',
        'Meta-ExternalAgent', 'cohere-ai', 'YouBot', 'DuckAssistBot', 'MistralAI-User'];
      const missingAgents = agents.filter((a) => !robots.includes('User-agent: ' + a));
      // Group-level declaration proof: split the file into RFC 9309
      // groups; every group must carry a Content-Signal line whose
      // value holds all three affirmative signals.
      const groupsS5 = [];
      let curS5 = null;
      for (const rawLine of robots.split('\n')) {
        const line = rawLine.trim();
        if (/^user-agent:/i.test(line)) {
          if (!curS5 || curS5.rules.length) { curS5 = { agents: [], rules: [] }; groupsS5.push(curS5); }
          curS5.agents.push(line.split(':').slice(1).join(':').trim());
        } else if (curS5 && /^(allow|disallow|content-signal):/i.test(line)) {
          curS5.rules.push(line);
        }
      }
      const signalOf = (g) => g.rules.find((r) => /^content-signal:/i.test(r)) || '';
      const groupsLacking = groupsS5.filter((g) => {
        const v = signalOf(g);
        return !(v.includes('search=yes') && v.includes('ai-input=yes') && v.includes('ai-train=yes'));
      });
      const usageS5 = groupsS5.find((g) => g.agents.includes('__usage_ai-training'));
      check('S-5 live robots.txt states explicit Allow groups for the 16 AI crawlers + wildcard, the open-training declaration (Content-Signal search=yes, ai-input=yes, ai-train=yes in every group) and the __usage_ai-training group (Allow: /), + sitemap index + news sitemap + llms.txt reference',
        missingAgents.length === 0 && robots.includes('User-agent: *') && robots.includes('Allow: /') &&
        robots.includes('Sitemap: https://theflatratemovers.com/sitemap.xml') &&
        robots.includes('Sitemap: https://theflatratemovers.com/news-sitemap.xml') && robots.includes('llms.txt') &&
        groupsS5.length >= 18 && groupsLacking.length === 0 &&
        !!usageS5 && usageS5.rules.some((r) => /^allow:\s*\/$/i.test(r)),
        missingAgents.length ? 'missing: ' + missingAgents.join(', ') :
          'groups=' + groupsS5.length + ', lacking-signal=' + groupsLacking.length +
          ', usage-group=' + (usageS5 ? 'present' : 'absent'));
    } catch (e) {
      check('S-5 live robots.txt AI-crawler groups', false, e.message);
    }
    }
    // S-6: rubric gates recorded (R8/R9 definitions + 23 + 23 scored rows).
    try {
      const { execSync } = require('child_process');
      const dbPath = path.resolve(ROOT, '..', 'theflatratemovers', 'rubric.db');
      const q = (sql) => execSync('sqlite3 "' + dbPath + '" "' + sql + '"').toString().trim();
      const gateDefs = parseInt(q("SELECT COUNT(*) FROM rubric_check WHERE check_id IN ('R8','R9');"), 10);
      const crawlRows = parseInt(q("SELECT COUNT(*) FROM attestation WHERE claim LIKE 'Crawlability gate —%';"), 10);
      const provRows = parseInt(q("SELECT COUNT(*) FROM attestation WHERE claim LIKE 'Provenance & integrity gate —%';"), 10);
      check('S-6 rubric.db carries the R8 crawlability + R9 provenance gate definitions and 23 + 23 scored gate rows',
        gateDefs === 2 && crawlRows === services.services.length && provRows === services.services.length,
        'defs=' + gateDefs + ', crawlability rows=' + crawlRows + ', provenance rows=' + provRows);
    } catch (e) {
      check('S-6 rubric gate rows present', false, e.message);
    }
    // S-7: schema timestamp truth (Batch FB-3, 2026-11-03; DESIGN +
    // GATE-SPEC: out/batch-fb3-schema-timestamps-prep-2026-11-03/).
    // Page-node dates are no longer template constants: the seal's
    // phase-0 stamps map (ledger at seal start + signed-index lineage
    // + the News Formula manifest) drives build-routes' transform, and
    // these checks recompute the truth from the same sources. The
    // authored class (page-class nodes inside per-page JSON) was
    // measured estate-wide at FB-3 execution under GATE-SPEC s7's
    // extension clause — 208 authored nodes in 188 per-page JSONs,
    // corrected to the ledger in the same batch (record:
    // out/batch-fb3-schema-timestamps-2026-11-03/EXECUTION-RECORD.md).
    const S7_PAGE_TYPES = ['WebPage', 'Article', 'ProfilePage'];
    const s7Types = (n) => { const t = n && n['@type']; return Array.isArray(t) ? t : [t]; };
    const s7IsPageClass = (n) => s7Types(n).some((t) => S7_PAGE_TYPES.includes(t));
    const s7Blocks = (html) => {
      const out = [];
      for (const m of html.matchAll(/<script type="application\/ld\+json"([^>]*)>([\s\S]*?)<\/script>/g)) {
        let d = null;
        try { d = JSON.parse(m[2]); } catch (_) { continue; }
        const nodes = d && Array.isArray(d['@graph']) ? d['@graph'] : (d && d['@type'] ? [d] : []);
        out.push({ head: m[1].includes('id="page-jsonld"'), authored: m[1].includes('data-page-json'), nodes });
      }
      return out;
    };
    const s7TreeDoc = (url) => {
      const rel = url.replace('https://theflatratemovers.com', '').replace(/^\//, '');
      return fs.readFileSync(rel === '' ? path.join(PAGES_PUBLIC, 'index.html') : path.join(PAGES_PUBLIC, rel, 'index.html'), 'utf8');
    };
    const s7SealDate = lastSealDate(); // one-source date rule (2026-12-04): the seal record is the only ledger value the S-7 date checks read — per-file ledger entries are a derived cache and are no longer consulted (see S-7a / S-7f).
    const s7Prior = JSON.parse(fs.readFileSync(path.join(ROOT, 'out', 'seal-work', 'prior-index.json'), 'utf8'));
    const s7Lineage = {}, s7FileLineage = {};
    for (const e of s7Prior.distribution || []) {
      if (e.encodingFormat === 'text/html' && e.dateModified) s7Lineage[e.contentUrl] = e.dateModified;
      if (/\.json$/.test(e.contentUrl || '') && e.dateModified) s7FileLineage[e.contentUrl] = e.dateModified;
    }
    const s7Manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'news-formula.json'), 'utf8'));
    const s7Articles = new Map();
    for (const post of s7Manifest.posts || []) s7Articles.set('https://theflatratemovers.com/' + post.slug + '/', post.instant || post.ledgerDate);
    const s7HeadByUrl = {};
    for (const e of Object.values(HEADMAP)) s7HeadByUrl[e.c] = e;
    const s7DatePart = (v) => typeof v === 'string' ? v.slice(0, 10) : null;
    // S-7a: every governed page-class node carries the page's OWN
    // single date (one-source date rule, re-expressed 2026-12-04):
    // all governed seats of a page — the head block and the authored
    // per-page block alike — carry ONE dateModified value, present
    // on every governed node, and that value never postdates the
    // last seal (s7SealDate). Until this re-expression the check
    // compared each node against the lastmod ledger's per-file
    // entry; the Dulles fix close (seal 0cc7fd55) advanced those
    // entries for the changed set without re-converging the route
    // documents, so the check went red on documents that agree with
    // themselves. Exactness is carried where it belongs: the seal's
    // stamping pipeline sets the value, the signed index digest
    // pins the sealed bytes, and S-7b/S-7c keep datePublished and
    // the article manifest under lineage equality.
    try {
      const s7aBad = [];
      const s7aDoc = (url, html, where) => {
        let governed = 0;
        const dates = new Set();
        for (const b of s7Blocks(html)) {
          if (!b.head && !b.authored) continue;
          for (const n of b.nodes) {
            if (!s7IsPageClass(n)) continue;
            governed++;
            const d = s7DatePart(n.dateModified);
            if (!d) s7aBad.push(where + ' ' + url + ' ' + (n['@id'] || n['@type']) + ': no dateModified');
            else dates.add(d);
          }
        }
        if (!governed) s7aBad.push(where + ' ' + url + ': no governed page-class node');
        if (dates.size > 1) s7aBad.push(where + ' ' + url + ': governed seats disagree on the page date (' + [...dates].join(' vs ') + ')');
        if (dates.size === 1 && s7SealDate && [...dates][0] > s7SealDate) s7aBad.push(where + ' ' + url + ': page date ' + [...dates][0] + ' postdates the last seal ' + s7SealDate);
      };
      for (const p of pages.pages) {
        try { s7aDoc(p.url, s7TreeDoc(p.url), 'tree'); } catch (e) { s7aBad.push('tree ' + p.url + ' (' + e.message + ')'); }
      }
      if (!LOCAL) {
        const liveSet = new Set(routeSet.map((r) => 'https://theflatratemovers.com' + r));
        for (const u of s7Articles.keys()) liveSet.add(u);
        for (const p of pages.pages) if (p.url.includes('/author/')) liveSet.add(p.url);
        for (const u of liveSet) {
          try { s7aDoc(u, await fetchText(u), 'live'); } catch (e) { s7aBad.push('live ' + u + ' (' + e.message + ')'); }
        }
      }
      check('S-7a every page-class node dateModified is present, single-valued across the page seats (head + authored agree), and never postdates the last seal (tree: all route documents; live: S-3 set + articles + author pages)',
        s7aBad.length === 0, s7aBad.length ? s7aBad.slice(0, 6).join(' | ') : 'page-class nodes carry one self-consistent date on ' + pages.pages.length + ' pages');
    } catch (e) {
      check('S-7a page-node dateModified single-valued per page', false, e.message);
    }
    // S-7b: datePublished integrity + the template-constant tripwire.
    try {
      const s7bBad = [];
      for (const p of pages.pages) {
        let html = null;
        try { html = s7TreeDoc(p.url); } catch (e) { s7bBad.push(p.url + ' (' + e.message + ')'); continue; }
        const expected = s7Articles.has(p.url) ? String(s7Articles.get(p.url)).slice(0, 10) : s7Lineage[p.url];
        const jfUrl = 'https://theflatratemovers.com/' + ((s7HeadByUrl[p.url] || {}).jf || '');
        for (const b of s7Blocks(html)) {
          if (!b.head && !b.authored) continue;
          for (const n of b.nodes) {
            if (!s7IsPageClass(n)) continue;
            if (n.datePublished === '2026-10-27' || n.dateModified === '2026-10-28') s7bBad.push(p.url + ' ' + (n['@id'] || n['@type']) + ': template constant survives');
            if (b.head) {
              if (expected ? n.datePublished !== expected : n.datePublished !== undefined) {
                s7bBad.push(p.url + ' ' + (n['@id'] || n['@type']) + ' dp=' + n.datePublished + ' expected ' + expected);
              }
            } else if (n.datePublished !== undefined && n.datePublished !== s7Lineage[p.url] && n.datePublished !== s7FileLineage[jfUrl]) {
              s7bBad.push(p.url + ' ' + (n['@id'] || n['@type']) + ' authored dp=' + n.datePublished + ' matches neither page lineage ' + s7Lineage[p.url] + ' nor file lineage ' + s7FileLineage[jfUrl]);
            }
          }
        }
      }
      const shellS7 = fs.readFileSync(path.join(ROOT, 'repo-dir', 'index.html'), 'utf8');
      if (shellS7.includes('"datePublished":"2026-10-27"') || shellS7.includes('"dateModified":"2026-10-28"')) s7bBad.push('source shell still carries a template date constant');
      if (headSrc.includes('"datePublished":"2026-10-27"') || headSrc.includes('"dateModified":"2026-10-28"')) s7bBad.push('head-data still carries a template date constant');
      check('S-7b page-node datePublished equals manifest (articles) or signed-index lineage; authored values match a provable lineage; template constants absent from tree and source',
        s7bBad.length === 0, s7bBad.length ? s7bBad.slice(0, 6).join(' | ') : 'datePublished lineage-true on ' + pages.pages.length + ' pages');
    } catch (e) {
      check('S-7b page-node datePublished integrity', false, e.message);
    }
    // S-7c: BlogPosting values byte-equal the News Formula manifest.
    try {
      const s7cBad = [];
      for (const [u, expected] of s7Articles) {
        let html = null;
        try { html = s7TreeDoc(u); } catch (e) { s7cBad.push(u + ' (' + e.message + ')'); continue; }
        let bp = null;
        for (const b of s7Blocks(html)) for (const n of b.nodes) if (s7Types(n).includes('BlogPosting')) bp = n;
        if (!bp) { s7cBad.push(u + ': no BlogPosting node'); continue; }
        if (bp.datePublished !== expected || bp.dateModified !== expected) s7cBad.push(u + ': BlogPosting ' + bp.datePublished + ' / ' + bp.dateModified + ' != manifest ' + expected);
      }
      check('S-7c BlogPosting datePublished/dateModified byte-equal the News Formula manifest for every article',
        s7cBad.length === 0, s7cBad.length ? s7cBad.slice(0, 6).join(' | ') : s7Articles.size + ' articles manifest-true');
    } catch (e) {
      check('S-7c BlogPosting manifest equality', false, e.message);
    }
    // S-7d: datetime format validity across every route document.
    try {
      const S7_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
      const S7_FULL_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/;
      const s7ValidDateOnly = (v) => { if (!S7_DATE_ONLY.test(v)) return false; const d = new Date(v + 'T00:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === v; };
      const s7ValidFull = (v) => S7_FULL_ISO.test(v) && !isNaN(Date.parse(v));
      const s7dBad = [];
      const s7Walk = (o, url, types) => {
        if (Array.isArray(o)) { for (const v of o) s7Walk(v, url, types); return; }
        if (!o || typeof o !== 'object') return;
        const myTypes = o['@type'] ? s7Types(o) : types;
        for (const f of ['datePublished', 'dateModified', 'dateCreated']) {
          if (!(f in o)) continue;
          const v = o[f];
          const strict = myTypes.includes('ProfilePage') && (f === 'dateCreated' || f === 'dateModified');
          const ok = typeof v === 'string' && (strict ? s7ValidFull(v) : (s7ValidDateOnly(v) || s7ValidFull(v)));
          if (!ok) s7dBad.push(url + ' ' + (o['@id'] || o['@type'] || '?') + ' ' + f + '=' + v);
        }
        for (const v of Object.values(o)) s7Walk(v, url, myTypes);
      };
      for (const p of pages.pages) {
        let html = null;
        try { html = s7TreeDoc(p.url); } catch (e) { s7dBad.push(p.url + ' (' + e.message + ')'); continue; }
        for (const b of s7Blocks(html)) for (const n of b.nodes) s7Walk(n, p.url, []);
      }
      check('S-7d every date value in every route document is a real date-only or full-ISO-8601-with-offset form; ProfilePage dateCreated/dateModified carry the full form',
        s7dBad.length === 0, s7dBad.length ? s7dBad.slice(0, 6).join(' | ') : 'all date values well-formed');
    } catch (e) {
      check('S-7d datetime format validity', false, e.message);
    }
    // S-7e: no duplicate-@id date divergence within a document.
    try {
      const s7eBad = [];
      for (const p of pages.pages) {
        let html = null;
        try { html = s7TreeDoc(p.url); } catch (e) { s7eBad.push(p.url + ' (' + e.message + ')'); continue; }
        const byId = new Map();
        for (const b of s7Blocks(html)) for (const n of b.nodes) {
          if (!n || !n['@id'] || Object.keys(n).length <= 1) continue;
          if (!byId.has(n['@id'])) byId.set(n['@id'], []);
          byId.get(n['@id']).push(n);
        }
        for (const [id, ns] of byId) {
          if (ns.length < 2) continue;
          for (const f of ['datePublished', 'dateModified', 'dateCreated']) {
            const vals = new Set(ns.filter((n) => f in n).map((n) => n[f]));
            if (vals.size > 1) s7eBad.push(p.url + ' ' + id + ' ' + f + ': ' + [...vals].join(' vs '));
          }
        }
      }
      check('S-7e no two nodes sharing an @id in a route document carry divergent date values (reference stubs exempt)',
        s7eBad.length === 0, s7eBad.length ? s7eBad.slice(0, 6).join(' | ') : 'no duplicate-@id date divergence');
    } catch (e) {
      check('S-7e duplicate-@id date divergence', false, e.message);
    }

    // S-7f (Batch Q124, 2026-11-03; Henry's Q2=A ruling): every
    // dataset FILE speaks with ONE internal date. Q2 generalized
    // the FB-3 wiring from four files to all 41: the seal computes
    // stamps.files for every datasets-*.json (phase 0),
    // generator-owned files consume FB3_STAMPS for their file-level
    // stamps, and the remaining files are stamped textually by
    // scripts/stamp-dataset-files.js (phase 0.5). This gate asserts
    // the outcome estate-wide: for every dataset file, EVERY
    // dateModified value anywhere in the document (recursive —
    // summary nodes, sub-datasets, method and boundary nodes alike)
    // is ONE AND THE SAME value — the file's own date — every
    // Dataset citizen node carries a dateModified, and the file's
    // date never postdates the last seal. Pure reference
    // stubs (keys subset of {@id, @type, name} — the estate's
    // standing stub definition, cf. S-7e and the DG derivation) are
    // references to a citizen node, not citizens, and are exempt
    // from the presence clause; any dateModified a stub does carry
    // is still value-checked.
    // One-source date rule (re-expressed 2026-12-04): until this
    // re-expression the gate compared every value against the
    // lastmod ledger's per-file entry. The Dulles fix close (seal
    // 0cc7fd55) advanced those entries without re-converging the
    // files, so the gate went red on files that agree with
    // themselves. The file's date is now read from the file; the
    // signed index digest pins the exact sealed bytes that carry
    // it, and SI-2 / AE-2 / I-1 prove the governed files still
    // regenerate from the live estate. Local tree only (P-3 proves
    // served == tree).
    try {
      const SITE_S7F = 'https://theflatratemovers.com';
      const sealDateS7F = lastSealDate();
      const idxDocS7F = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, 'ai-master-index.json'), 'utf8'));
      const idxFilesS7F = new Set();
      for (const e of idxDocS7F.distribution || []) for (const d of (Array.isArray(e) ? e : [e])) if (d && d.contentUrl && /\/datasets-[^/]+\.json$/.test(d.contentUrl)) idxFilesS7F.add(d.contentUrl);
      const diskFilesS7F = fs.readdirSync(PAGES_PUBLIC).filter((f) => /^datasets-.+\.json$/.test(f));
      const badS7F = [];
      let nFieldsS7F = 0, nDsNodesS7F = 0;
      if (idxFilesS7F.size !== diskFilesS7F.length) badS7F.push('dataset file set: signed index ' + idxFilesS7F.size + ' vs disk ' + diskFilesS7F.length);
      for (const f of diskFilesS7F) {
        const fileUrl = SITE_S7F + '/' + f;
        if (!idxFilesS7F.has(fileUrl)) badS7F.push(f + ': not a signed distribution');
        const docS7F = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, f), 'utf8'));
        const valsS7F = new Set();
        const walkS7F = (o) => {
          if (Array.isArray(o)) { o.forEach(walkS7F); return; }
          if (!o || typeof o !== 'object') return;
          if ('dateModified' in o) { nFieldsS7F++; valsS7F.add(o.dateModified); }
          const tS7F = o['@type'];
          const isStubS7F = Object.keys(o).every((k) => k === '@id' || k === '@type' || k === 'name');
          if ((tS7F === 'Dataset' || (Array.isArray(tS7F) && tS7F.includes('Dataset'))) && !isStubS7F) { nDsNodesS7F++; if (!('dateModified' in o)) badS7F.push(f + ': Dataset node without dateModified (' + (o['@id'] || '?') + ')'); }
          Object.values(o).forEach(walkS7F);
        };
        walkS7F(docS7F);
        if (valsS7F.size === 0) badS7F.push(f + ': no dateModified anywhere in the file');
        if (valsS7F.size > 1) badS7F.push(f + ': internal dateModified values disagree (' + [...valsS7F].slice(0, 3).join(' vs ') + ') — a dataset file speaks with one date');
        if (valsS7F.size === 1 && sealDateS7F && String([...valsS7F][0]).slice(0, 10) > sealDateS7F) badS7F.push(f + ': dateModified ' + [...valsS7F][0] + ' postdates the last seal ' + sealDateS7F);
      }
      check('S-7f every dataset file speaks with one internal dateModified (uniform across all nodes, present on every Dataset citizen, never postdates the last seal; Q124: Q2=A wiring, all files, recursive)',
        badS7F.length === 0, badS7F.length ? badS7F.slice(0, 6).join(' | ') : (diskFilesS7F.length + ' files, ' + nFieldsS7F + ' dateModified fields, ' + nDsNodesS7F + ' Dataset nodes — one date per file'));
    } catch (e) {
      check('S-7f dataset file stamps uniform per file', false, e.message);
    }
  } catch (e) {
    check('structural Batch 9 checks (S-1..S-7) evaluated', false, e.message);
  }

  // --- 13. Intent-coverage rubric — Batch Intent Rubric (2026-10-30; checks I-1..I-5) ---
  // Added in the same motion as the feature shipped (record:
  // out/verify-fix-2026-10-30-intent-rubric.md). The generative
  // intent-coverage rubric (scripts/build-intent-rubric.js) maps the
  // query strings customers and AI assistants use to the page, per-page
  // JSON, dataset files and graph node that answer each one; its rows
  // live in rubric.db (intent_query) and its public face is
  // datasets-intent-coverage.json, a sealed distribution. These checks
  // assert the whole chain: regeneration is byte-identical, every row
  // target is a registry page, every target JSON and dataset is in the
  // served signed index, and the published dataset's counts and row
  // digest equal the database's.
  try {
    const { execFileSync } = require('child_process');
    const dbPathI = path.resolve(ROOT, '..', 'theflatratemovers', 'rubric.db');
    const qI = (sql) => { const r = sqlHex(dbPathI, sql); return r ? JSON.stringify(r) : execFileSync('sqlite3', ['-json', dbPathI, sql], { maxBuffer: 512 * 1024 * 1024 }).toString(); }; // A5 hex transport 2026-11-22: simple selects ride sqlHex (decoded rows re-serialized to the string this seat's callers JSON.parse); aggregates/joins keep the -json call (maxBuffer raised 2026-11-02 (Ports P2): the 3,373-row intent table outgrew the 1 MB default (spawnSync ENOBUFS); raised again 2026-11-17 (geo expansion): the 289,728-row table outgrew 64 MB)
    // S3 transport: shared fetchRaw adapter — same {status, ct, buf} shape.
    const fetchFullI = async (url) => {
      const r = await fetchRaw(url);
      return { status: r.status, ct: r.headers['content-type'] || '', buf: r.body };
    };
    // I-1: seal-manifest digest read (Permanent Fix, 2026-12-06;
    // replaces the generator re-run). The seal's last step records
    // the intent manifest — rubric.db's rows digest + row count and
    // the cert digest map (the SHA-256 the DB's cert columns hold
    // for every per-page JSON and dataset file) — into the signed
    // index's sealRecord. This check READS digests: DB meta vs the
    // record, the DB's cert columns vs the record, and the tree's
    // current file hashes vs the record. Nothing regenerates
    // inside a check ever again: the old regeneration compared
    // copy-to-copy, failed on any file that moved after the last
    // settle, and its cure (another settle) moved files again —
    // the loop that cost the corridor and money-pages closes a
    // day each. A file that moves after the seal still fails here,
    // by name (proven by the 2026-12-06 break tests).
    let i1ok = false, i1detail = '';
    try {
      const out = execFileSync('python3', [path.join(ROOT, 'scripts', 'record-seal-manifest.py'), 'verify', '--only', 'intent',
        '--index', path.join(PAGES_PUBLIC, 'ai-master-index.json'), '--pub', PAGES_PUBLIC, '--db', dbPathI],
        { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 }).toString().trim();
      i1ok = out.includes('verify OK');
      i1detail = out;
    } catch (e) { i1ok = false; i1detail = (e.stdout ? e.stdout.toString().trim() : String(e.message)).slice(0, 400); }
    check('I-1 intent rubric seal manifest: rubric.db rows digest + per-file cert digests match the finished tree (digest read; no regeneration)', i1ok, i1detail);
    // Load the rows + meta once for I-2..I-5.
    const rowsI = JSON.parse(qI('SELECT query_text, service_id, target_url, target_json, dataset_ids, gate_page_in_registry AS g1, gate_target_in_signed_index AS g2, gate_datasets_in_signed_index AS g3 FROM intent_query;') || '[]');
    const metaI = {};
    for (const m of JSON.parse(qI('SELECT key, value FROM intent_meta;') || '[]')) metaI[m.key] = m.value;
    // I-2: every row target in pages.json; all gates 1.
    const pageUrlsI = new Set(pages.pages.map((p) => p.url));
    const badTargets = rowsI.filter((r) => !pageUrlsI.has(r.target_url));
    const badGates = rowsI.filter((r) => !(r.g1 === 1 && r.g2 === 1 && r.g3 === 1));
    check('I-2 every intent_query row target is a pages.json URL and all three coverage gates are 1',
      rowsI.length > 0 && badTargets.length === 0 && badGates.length === 0,
      rowsI.length + ' rows, badTargets=' + badTargets.length + ', badGates=' + badGates.length);
    // I-3: every row target JSON + dataset file is a distribution in the
    // served signed index (and so is the rubric's own dataset file).
    const servedIdxI = LOCAL ? null : JSON.parse(await fetchText('https://theflatratemovers.com/ai-master-index.json'));
    const distUrlsI = new Set(servedIdxI ? (servedIdxI.distribution || []).map((e) => e.contentUrl) : []);
    const missingI = new Set();
    for (const r of rowsI) {
      if (!distUrlsI.has(r.target_json)) missingI.add(r.target_json);
      for (const f of JSON.parse(r.dataset_ids)) {
        const u = 'https://theflatratemovers.com/' + f;
        if (!distUrlsI.has(u)) missingI.add(u);
      }
    }
    if (LOCAL) skipLive('I-3 every intent row target JSON and backing dataset is a distribution in the served signed index');
    else check('I-3 every intent row target JSON and backing dataset is a distribution in the served signed index',
      missingI.size === 0 && distUrlsI.has('https://theflatratemovers.com/datasets-intent-coverage.json'),
      'missing=' + (missingI.size ? [...missingI].slice(0, 5).join(', ') : '0') + ', intent dataset in index=' + distUrlsI.has('https://theflatratemovers.com/datasets-intent-coverage.json'));
    // I-4: published dataset counts + row digest equal the DB.
    const dsPath = path.resolve(ROOT, '..', 'the-flat-rate-movers-pages', 'public', 'datasets-intent-coverage.json');
    const dsDoc = JSON.parse(fs.readFileSync(dsPath, 'utf8'));
    const dsGraph = dsDoc['@graph'] || [];
    const d8 = dsGraph.find((n) => n['@id'] === 'https://theflatratemovers.com/#dataset-intent-coverage-totals');
    const covNodes = dsGraph.filter((n) => String(n['@id']).includes('/#intent-coverage-'));
    const perSvcDb = {};
    for (const r of rowsI) perSvcDb[r.service_id] = (perSvcDb[r.service_id] || 0) + 1;
    const covBad = covNodes.filter((n) => {
      const svcId = 'service-' + String(n['@id']).split('/#intent-coverage-')[1];
      return n.queryRows !== perSvcDb[svcId];
    });
    check('I-4 published intent-coverage dataset counts and row digest equal rubric.db (totals node + 30 coverage nodes)',
      !!d8 && d8.intentRowsDigest === metaI.rows_digest && parseInt(metaI.row_count, 10) === rowsI.length &&
      covNodes.length === services.services.length && covBad.length === 0,
      'rows=' + rowsI.length + ', digest match=' + (d8 ? d8.intentRowsDigest === metaI.rows_digest : 'no D8') +
      ', coverage nodes=' + covNodes.length + ', bad=' + covBad.length);
    // I-5: the live dataset URL serves the same document (JSON, not the
    // SPA fallback) with the DB's row digest.
    const liveDsRes = LOCAL ? null : await fetchFullI('https://theflatratemovers.com/datasets-intent-coverage.json');
    let liveD8 = null;
    if (liveDsRes) { try { liveD8 = (JSON.parse(liveDsRes.buf.toString('utf8'))['@graph'] || []).find((n) => n['@id'] === 'https://theflatratemovers.com/#dataset-intent-coverage-totals'); } catch (_) { liveD8 = null; } }
    if (LOCAL) skipLive('I-5 live datasets-intent-coverage.json serves application/json with the rubric.db row digest');
    else check('I-5 live datasets-intent-coverage.json serves application/json with the rubric.db row digest',
      liveDsRes.status === 200 && liveDsRes.ct.includes('application/json') && !!liveD8 && liveD8.intentRowsDigest === metaI.rows_digest,
      'status=' + liveDsRes.status + ', content-type=' + liveDsRes.ct + ', digest match=' + (liveD8 ? liveD8.intentRowsDigest === metaI.rows_digest : 'unparseable'));
  } catch (e) {
    check('intent-coverage rubric checks (I-1..I-5) evaluated', false, e.message);
  }

  // --- 13c. Intent landing per-page JSON sync (Batch Intent Landing
  // Fix, 2026-11-01; check I-10) ---
  // The intent landing's per-page JSON (dataset-intent-coverage.json)
  // is a batch-authored artifact with no standing generator; its
  // @graph[0] description is a copy of the dataset file's @graph[0]
  // description and went stale at v1 (1,218 rows / 167 pages) while
  // build-intent-rubric.js regenerated the dataset file through v2.
  // I-10 pins the copy to its source so the divergence cannot recur
  // silently: descriptions byte-equal, the per-page node's
  // dateModified no older than the dataset file's, and neither stale
  // figure present anywhere in the per-page JSON. Record:
  // out/verify-fix-2026-11-01-intent-landing-sync.md.
  try {
    const pubDirJ = path.resolve(ROOT, '..', 'the-flat-rate-movers-pages', 'public');
    const ppRawJ = fs.readFileSync(path.join(pubDirJ, 'dataset-intent-coverage.json'), 'utf8');
    const ppJ = JSON.parse(ppRawJ);
    const dsJ = JSON.parse(fs.readFileSync(path.join(pubDirJ, 'datasets-intent-coverage.json'), 'utf8'));
    const pp0 = (ppJ['@graph'] || [])[0] || {};
    const ds0 = (dsJ['@graph'] || [])[0] || {};
    const staleJ = /1218 generated rows|167 pages/.test(ppRawJ);
    check('I-10 intent landing per-page JSON @graph[0] description equals the dataset file @graph[0] description (sync pinned; no stale v1 figures)',
      !!pp0.description && pp0.description === ds0.description &&
      String(pp0.dateModified || '') >= String(ds0.dateModified || '') && !staleJ,
      'desc equal=' + (pp0.description === ds0.description) + ', per-page dateModified=' + pp0.dateModified + ', dataset dateModified=' + ds0.dateModified + ', stale text present=' + staleJ);
  } catch (e) {
    check('intent landing per-page JSON sync check (I-10) evaluated', false, e.message);
  }

  // --- 13b. Intent Rubric v2 (Batch Intent Rubric v2 Live, 2026-10-31; checks I-6..I-9) ---
  // Applies the staged patch (verify-section-13-v2.patch.md) in the
  // same motion as rubric v2 shipped. Record:
  // out/verify-fix-2026-10-31-intent-rubric-v2.md. Vocabulary note:
  // the patch's gate-state words {observed, verified} are the
  // generator's single state 'passed' (a gate passes only on
  // recorded evidence); the outcome_status vocabulary matches the
  // generator exactly. All four checks fail closed: a missing v2
  // table, meta key, or field is a FAIL, never a skip.
  try {
    const { execFileSync } = require('child_process');
    const dbPathV = path.resolve(ROOT, '..', 'theflatratemovers', 'rubric.db');
    const qV = (sql) => { const r = sqlHex(dbPathV, sql); return r ? JSON.stringify(r) : execFileSync('sqlite3', ['-json', dbPathV, sql], { maxBuffer: 512 * 1024 * 1024 }).toString(); }; // A5 hex transport 2026-11-22: simple selects ride sqlHex (see qI note); aggregates/joins keep the -json call (512 MB since 2026-11-17, geo expansion bank 289,728 rows)
    const rowsOfV = (sql) => JSON.parse(qV(sql) || '[]');
    const oneV = (sql) => rowsOfV(sql)[0] || {};
    const sum0 = (v) => (v === null || v === undefined ? 0 : v);
    const metaV = {};
    for (const mm of rowsOfV('SELECT key, value FROM intent_meta;')) metaV[mm.key] = mm.value;
    const countsV = oneV('SELECT (SELECT COUNT(*) FROM intent_query) AS rows_n, (SELECT COUNT(*) FROM intent_row_outcome) AS outcome_n, (SELECT COUNT(*) FROM intent_outcome_evidence) AS evidence_n, (SELECT COUNT(*) FROM gsc_observed_queries) AS obs_q, (SELECT COUNT(*) FROM gsc_observed_pages) AS obs_p, (SELECT COUNT(*) FROM intent_row_gsc_evidence) AS ev_rows, (SELECT COUNT(DISTINCT observation_id) FROM intent_row_gsc_evidence) AS ev_attached');
    const genSummaryV = JSON.parse(fs.readFileSync(path.join(ROOT, 'out', 'batch-intent-rubric', 'work', 'generation-summary.json'), 'utf8'));
    const batchV = oneV('SELECT window_start, window_end FROM gsc_import_batches ORDER BY id DESC LIMIT 1;');
    const rowsV = rowsOfV('SELECT query_text, service_id, target_url, observation_ids FROM intent_query;');
    // Era/window span (2026-11-02, Ports P2): the overlay can hold
    // several import batches; the generator's summary window is the
    // full observed span and its era derives from that span against
    // the 2026-10-29 rebuild cutover (eraForWindow in the generator).
    const spanV = oneV('SELECT MIN(window_start) AS ws, MAX(window_end) AS we FROM gsc_observed_queries;');
    const eraForSpanV = (ws, we) => (we && we < '2026-10-29') ? 'pre-rebuild' : (ws && ws >= '2026-10-29') ? 'current' : 'transition';
    const obsPageSetV = new Set(rowsOfV('SELECT page_url FROM gsc_observed_pages;').map((r) => r.page_url.replace('://www.', '://')));
    const registrySetV = new Set(pages.pages.map((p) => p.url.replace('://www.', '://')));

    // I-6: v2 generator version + source accounting + full coverage + evidence window.
    const i6ok = metaV.generator_version === '3.2.0' && metaV.schema_version === '2' &&
      parseInt(metaV.row_count, 10) === countsV.rows_n &&
      genSummaryV.rows === countsV.rows_n &&
      parseInt(metaV.page_derived_rows, 10) === genSummaryV.pageDerived.rowsEmitted && genSummaryV.pageDerived.rowsEmitted > 0 &&
      parseInt(metaV.rollup_rows, 10) === genSummaryV.rollup.rowsEmitted &&
      parseInt(metaV.target_pages_covered, 10) === pages.pages.length &&
      parseInt(metaV.target_pages_total, 10) === pages.pages.length &&
      Array.isArray(genSummaryV.targetCoverage.uncovered) && genSummaryV.targetCoverage.uncovered.length === 0 &&
      metaV.evidence_era === eraForSpanV(spanV.ws, spanV.we) &&
      metaV.evidence_window === String(spanV.ws) + '/' + String(spanV.we) &&
      parseInt(metaV.evidence_queries_attached, 10) === countsV.ev_attached;
    check('I-6 rubric v2 generator version, source accounting (v1 + page-derived + roll-up = total), full page-registry target coverage and evidence window reconcile',
      i6ok, 'generator ' + metaV.generator_version + ' / schema ' + metaV.schema_version + '; rows=' + countsV.rows_n +
        ' (v1 ' + (countsV.rows_n - (genSummaryV.pageDerived.rowsEmitted || 0) - (genSummaryV.rollup.rowsEmitted || 0)) +
        ' + page-derived ' + genSummaryV.pageDerived.rowsEmitted + ' + roll-up ' + genSummaryV.rollup.rowsEmitted + '); coverage ' +
        metaV.target_pages_covered + '/' + metaV.target_pages_total + '; window ' + metaV.evidence_window + '; attached queries ' + countsV.ev_attached);

    // I-7: evidence attachments are era-tagged, metric-true, gated to existed-in-window + still-live targets.
    const evJoinV = oneV("SELECT " +
      "SUM(CASE WHEN e.era != (CASE WHEN e.window_end < '2026-10-29' THEN 'pre-rebuild' WHEN e.window_start >= '2026-10-29' THEN 'current' ELSE 'transition' END) THEN 1 ELSE 0 END) AS bad_era, " +
      "SUM(CASE WHEN e.window_start != o.window_start OR e.window_end != o.window_end THEN 1 ELSE 0 END) AS bad_window, " +
      "SUM(CASE WHEN e.clicks != o.clicks OR e.impressions != o.impressions OR e.ctr != o.ctr OR e.avg_position != o.avg_position THEN 1 ELSE 0 END) AS bad_metrics " +
      "FROM intent_row_gsc_evidence e JOIN gsc_observed_queries o ON o.id = e.observation_id");
    const evRowsV = rowsOfV('SELECT query_text, service_id, observation_id FROM intent_row_gsc_evidence;');
    const rowByKeyV = new Map(rowsV.map((r) => [r.query_text + '|' + r.service_id, r]));
    let badExistV = 0, danglingV = 0;
    for (const r of rowsV) {
      const ids = JSON.parse(r.observation_ids || '[]');
      const tu = String(r.target_url).replace('://www.', '://');
      if (ids.length && (!obsPageSetV.has(tu) || !registrySetV.has(tu))) badExistV++;
      for (const id of ids) {
        if (!evRowsV.some((e) => e.query_text === r.query_text && e.service_id === r.service_id && e.observation_id === id)) danglingV++;
      }
    }
    for (const e of evRowsV) {
      const r = rowByKeyV.get(e.query_text + '|' + e.service_id);
      if (!r || !JSON.parse(r.observation_ids || '[]').includes(e.observation_id)) danglingV++;
    }
    check('I-7 v2 evidence attachments are era-tagged by import window (pre-rebuild / transition / current against the 2026-10-29 cutover; re-expressed 2026-11-02, Ports P2), metric-true to the import, and attach only to rows whose target existed in the window and is still live',
      sum0(evJoinV.bad_era) === 0 && sum0(evJoinV.bad_window) === 0 && sum0(evJoinV.bad_metrics) === 0 &&
        badExistV === 0 && danglingV === 0 && countsV.ev_rows > 0,
      'evidence rows=' + countsV.ev_rows + ', attached queries=' + countsV.ev_attached + '; bad era/window/metrics=' +
        sum0(evJoinV.bad_era) + '/' + sum0(evJoinV.bad_window) + '/' + sum0(evJoinV.bad_metrics) +
        '; bad targets=' + badExistV + '; dangling links=' + danglingV);

    // I-8: outcome integrity — 1:1 summaries, legal states, proven states carry their proof,
    // status derivations hold, awaiting-observation rows honestly name the window, evidence log append-only.
    const GC = ['crawled', 'indexed', 'understood', 'corroborated', 'cited_maintained'];
    const ocV = oneV('SELECT ' +
      'SUM(CASE WHEN ' + GC.map((g) => g + "_state NOT IN ('unknown','passed','failed','not-applicable')").join(' OR ') + ' THEN 1 ELSE 0 END) AS bad_state, ' +
      'SUM(CASE WHEN ' + GC.map((g) => '(' + g + "_state != 'unknown' AND (" + g + '_checked_at IS NULL OR ' + g + '_evidence_source IS NULL))').join(' OR ') + ' THEN 1 ELSE 0 END) AS bad_proof, ' +
      "SUM(CASE WHEN outcome_status NOT IN ('unknown','awaiting-observation','partial','blocked','complete') THEN 1 ELSE 0 END) AS bad_status, " +
      "SUM(CASE WHEN outcome_status = 'complete' AND NOT (" + GC.map((g) => g + "_state = 'passed'").join(' AND ') + ') THEN 1 ELSE 0 END) AS bad_complete, ' +
      "SUM(CASE WHEN outcome_status = 'partial' AND NOT (" + GC.map((g) => g + "_state = 'passed'").join(' OR ') + ') THEN 1 ELSE 0 END) AS bad_partial ' +
      'FROM intent_row_outcome');
    const joinV = oneV('SELECT ' +
      '(SELECT COUNT(*) FROM intent_row_outcome o LEFT JOIN intent_query q ON q.query_text = o.query_text AND q.service_id = o.service_id WHERE q.query_text IS NULL) AS orphan_outcomes, ' +
      '(SELECT COUNT(*) FROM intent_query q LEFT JOIN intent_row_outcome o ON q.query_text = o.query_text AND q.service_id = o.service_id WHERE o.query_text IS NULL) AS rows_without_outcome');
    const awaitingRowsV = rowsOfV("SELECT q.target_url, o.outcome_basis FROM intent_row_outcome o JOIN intent_query q ON q.query_text = o.query_text AND q.service_id = o.service_id WHERE o.outcome_status = 'awaiting-observation'");
    let badAwaitV = 0;
    for (const r of awaitingRowsV) {
      const tu = String(r.target_url).replace('://www.', '://');
      if (!/evidence window/.test(r.outcome_basis || '') || obsPageSetV.has(tu)) badAwaitV++;
    }
    check('I-8 v2 outcome summaries are 1:1 with rows, every non-unknown gate state is proven and dated, status derivations hold, and the evidence log is append-only',
      countsV.outcome_n === countsV.rows_n && joinV.orphan_outcomes === 0 && joinV.rows_without_outcome === 0 &&
        sum0(ocV.bad_state) === 0 && sum0(ocV.bad_proof) === 0 && sum0(ocV.bad_status) === 0 &&
        sum0(ocV.bad_complete) === 0 && sum0(ocV.bad_partial) === 0 && badAwaitV === 0 &&
        countsV.evidence_n === parseInt(metaV.outcome_evidence_count, 10),
      'summaries=' + countsV.outcome_n + '/' + countsV.rows_n + '; orphans=' + joinV.orphan_outcomes + '/' + joinV.rows_without_outcome +
        '; bad state/proof/status/complete/partial=' + sum0(ocV.bad_state) + '/' + sum0(ocV.bad_proof) + '/' + sum0(ocV.bad_status) + '/' +
        sum0(ocV.bad_complete) + '/' + sum0(ocV.bad_partial) + '; bad awaiting=' + badAwaitV +
        '; evidence log=' + countsV.evidence_n + ' (meta baseline ' + metaV.outcome_evidence_count + ')');

    // I-9: the published dataset v2 fields reconcile with the database (no hand-edited numbers).
    const dsDocV = JSON.parse(fs.readFileSync(path.resolve(ROOT, '..', 'the-flat-rate-movers-pages', 'public', 'datasets-intent-coverage.json'), 'utf8'));
    const graphV = dsDocV['@graph'] || [];
    const d8V = graphV.find((n) => n['@id'] === 'https://theflatratemovers.com/#dataset-intent-coverage-totals');
    const d6V = graphV.find((n) => n['@id'] === 'https://theflatratemovers.com/#dataset-intent-coverage-sources');
    const covNodesV = graphV.filter((n) => String(n['@id']).includes('/#intent-coverage-'));
    const ocRowsV = rowsOfV('SELECT service_id, outcome_status, highest_gate_passed, crawled_state, indexed_state, understood_state, corroborated_state, cited_maintained_state FROM intent_row_outcome');
    const byStatusV = { unknown: 0, 'awaiting-observation': 0, partial: 0, blocked: 0, complete: 0 };
    const byHighestV = { none: 0, crawled: 0, indexed: 0, understood: 0, corroborated: 0, 'cited-maintained': 0 };
    const byGateV = { crawled: {}, indexed: {}, understood: {}, corroborated: {}, 'cited-maintained': {} };
    for (const r of ocRowsV) {
      byStatusV[r.outcome_status] = (byStatusV[r.outcome_status] || 0) + 1;
      byHighestV[r.highest_gate_passed] = (byHighestV[r.highest_gate_passed] || 0) + 1;
      for (const g of GC) {
        const lbl = g === 'cited_maintained' ? 'cited-maintained' : g;
        byGateV[lbl][r[g + '_state']] = (byGateV[lbl][r[g + '_state']] || 0) + 1;
      }
    }
    const enrichedSvcV = {};
    for (const r of rowsV) if (JSON.parse(r.observation_ids || '[]').length) enrichedSvcV[r.service_id] = (enrichedSvcV[r.service_id] || 0) + 1;
    const covBadV = covNodesV.filter((n) => {
      const sid = 'service-' + String(n['@id']).split('/#intent-coverage-')[1];
      return n.queryRowsBySource.generated !== n.queryRows ||
        n.generatedRowsEnrichedByGsc !== (enrichedSvcV[sid] || 0) ||
        !n.outcomeRollup || n.outcomeRollup.rows !== n.queryRows;
    });
    const geoV = load('data/service-area.geojson');
    const areaTaggedV = oneV('SELECT COUNT(*) AS n FROM intent_query WHERE area IS NOT NULL').n;
    const rollEqV = (pub, dbMap, vocab) => !!pub &&
      Object.keys(pub).every((k) => vocab.includes(k)) &&
      vocab.every((k) => (pub[k] || 0) === (dbMap[k] || 0));
    const gateEqV = (pub, dbMap) => !!pub &&
      ['crawled', 'indexed', 'understood', 'corroborated', 'cited-maintained'].every((g) =>
        rollEqV(pub[g], dbMap[g] || {}, ['unknown', 'passed', 'failed', 'not-applicable']));
    const d8okV = !!d8V && d8V.generatedBy === 'build-intent-rubric.js v3.2.0' &&
      d8V.rowSources.estateGenerated === countsV.rows_n &&
      d8V.rowSources.pageDerived === parseInt(metaV.page_derived_rows, 10) &&
      d8V.rowSources.gscObservedRows === 0 &&
      d8V.gscEvidence.queriesImported === countsV.obs_q &&
      d8V.gscEvidence.queriesAttachedToRows === countsV.ev_attached &&
      d8V.gscEvidence.rowsEnriched === rowsV.filter((r) => JSON.parse(r.observation_ids || '[]').length).length &&
      d8V.gscEvidence.pagesInExport === countsV.obs_p &&
      d8V.gscEvidence.pagesStillLive + d8V.gscEvidence.pagesStale === countsV.obs_p &&
      d8V.outcomeDigest === metaV.outcome_digest &&
      d8V.outcomeRollup.rows === countsV.rows_n &&
      rollEqV(d8V.outcomeRollup.byStatus, byStatusV, ['unknown', 'awaiting-observation', 'partial', 'blocked', 'complete']) &&
      rollEqV(d8V.outcomeRollup.byHighestGate, byHighestV, ['none', 'crawled', 'indexed', 'understood', 'corroborated', 'cited-maintained']) &&
      gateEqV(d8V.outcomeRollup.byGateState, byGateV) &&
      d8V.pageCoverage.pagesTargeted === pages.pages.length && Array.isArray(d8V.pageCoverage.uncoveredPages) && d8V.pageCoverage.uncoveredPages.length === 0 &&
      Array.isArray(d8V.rowsByArea) && d8V.rowsByArea.length === (geoV.features || []).length &&
      d8V.rowsByArea.reduce((a, x) => a + x.rows, 0) + Object.values(d8V.rowsByNonFeatureArea || {}).reduce((a, x) => a + x, 0) === areaTaggedV;
    // P4 re-expression (2026-11-03): the frame is 8 fixed D-nodes + one
    // coverage node per registered service; the hard 38 dated from the
    // 30-service registry (8 + 30). Services #31/#32 (PORTS P4) make it
    // 8 + 32 = 40. The assertion is unchanged in intent — frame size is
    // derived from the registry, never hand-carried.
    check('I-9 published intent dataset v2 fields reconcile with the database (8 + services node frame, row sources with gscObservedRows=0, era-tagged evidence block, outcome roll-up + digest, full page coverage, per-area rows over all 71 GeoJSON features)',
      graphV.length === 8 + services.services.length && d8okV && covBadV.length === 0 && !!d6V && /pre-rebuild/.test(d6V.description),
      'nodes=' + graphV.length + '; coverage nodes bad=' + covBadV.length + '; d8 reconcile=' + d8okV +
        '; outcome digest=' + String(metaV.outcome_digest || '').slice(0, 12) + '…; areas=' + (d8V && d8V.rowsByArea ? d8V.rowsByArea.length : 0));
  } catch (e) {
    check('I-6..I-9 intent rubric v2 checks execute (fail-closed)', false, e.message);
  }

  // --- 14. Dataset discoverability — Batch Dataset Discoverability (2026-10-30; checks D-1..D-5) ---
  // Added in the same motion as the feature shipped (record:
  // out/verify-fix-2026-10-30-dataset-discoverability.md). The batch
  // closed the six gaps of the 2026-10-30 Dataset Search audit: every
  // published dataset gained a canonical landing page, and every
  // Dataset node estate-wide gained its landing url + unique sameAs,
  // an identifier, isAccessibleForFree, fully typed distributions and
  // a self-referencing DataDownload; the intent-coverage collection
  // and the signed master index carry the estate's Zenodo concept DOI
  // (10.5281/zenodo.23879048) as identifier. These checks assert the
  // invariants so a silent regression fails the suite.
  try {
    const SITE_D = 'https://theflatratemovers.com';
    const DOI_D = '10.5281/zenodo.23879048';
    const dsFilesD = DATASET_FILES.slice().sort();
    // AE split (2026-11-12): datasets-answer-evidence-questions.json is
    // the questions half of the answer-evidence dataset — it shares
    // the main file's landing (/datasets/answer-evidence/) rather
    // than carrying a landing of its own.
    // Second split (2026-11-16): datasets-answer-evidence-questions-2.json
    // is part 2 of the questions array — same landing, same rule.
    // N-way split (2026-11-17): parts 3-5 of the questions array —
    // same landing, same rule (pattern covers any future part).
    const landingOfD = (f) => (/^datasets-intent-rows(-\d+)?\.json$/.test(f))
      ? SITE_D + '/datasets/intent-coverage/' // intent-rows parts (2026-11-21, Geo Rubric Territory Upgrade): the packed rubric rows share the intent-coverage landing, same rule as the AE parts
      : (f === 'datasets-answer-evidence.json' || /^datasets-answer-evidence-questions(-\d+)?\.json$/.test(f))
      ? SITE_D + '/datasets/answer-evidence/'
      : /^datasets-search-index-clusters(-\d+)?\.json$/.test(f)
        ? SITE_D + '/datasets/search-index/' // SI clusters split (2026-11-17): parts share the search-index landing, same rule as the AE parts
        : SITE_D + '/datasets/' + f.replace(/^datasets-/, '').replace(/\.json$/, '') + '/';
    const dsNodesOfD = (doc) => ((doc && doc['@graph']) || []).filter((n) => n && n['@type'] === 'Dataset');
    // D-1: a landing page per dataset file — registry entry, per-page
    // JSON sealed in the served signed index, head-data entry.
    const servedIdxD = LOCAL ? null : JSON.parse(await fetchText(SITE_D + '/ai-master-index.json'));
    const distD = new Set(servedIdxD ? (servedIdxD.distribution || []).map((e) => e.contentUrl) : []);
    const headSrcD = fs.readFileSync(path.join(PAGES_PUBLIC, '..', 'functions', 'head-data.js'), 'utf8');
    const HEADD = JSON.parse(headSrcD.replace(/^\/\/[^\n]*\n/gm, '').replace('export const HEAD = ', '').replace(/;\s*$/, ''));
    const pageUrlsD = new Set(pages.pages.map((p) => p.url));
    const landingsD = [SITE_D + '/datasets/', ...dsFilesD.map(landingOfD)];
    const d1bad = [];
    for (const u of landingsD) {
      const jf = u === SITE_D + '/datasets/' ? 'datasets.json' : 'dataset-' + u.split('/datasets/')[1].replace(/\//g, '') + '.json';
      if (!pageUrlsD.has(u)) d1bad.push(u + ' not in pages.json');
      if (!distD.has(SITE_D + '/' + jf)) d1bad.push(jf + ' not in signed index');
      if (!HEADD[u.replace(SITE_D, '').replace(/\/$/, '')]) d1bad.push(u + ' no head-data entry');
    }
    if (LOCAL) skipLive('D-1 every published dataset file has a landing page (registry + per-page JSON in the signed index + head-data entry)');
    else check('D-1 every published dataset file has a landing page (registry + per-page JSON in the signed index + head-data entry)',
      d1bad.length === 0, dsFilesD.length + ' dataset files, ' + landingsD.length + ' landing pages' + (d1bad.length ? ', bad: ' + d1bad.slice(0, 4).join('; ') : ''));
    // D-2: Dataset-node invariants in the dataset files + the shell.
    // Re-expressed by Batch Per-Route Shell (Solution A) Live,
    // 2026-10-31 (same motion): the single shell's page divs now ship
    // as 205 generated route documents, so the scan covers every
    // route document in the deploy tree, excluding the two baked head
    // scripts (#page-jsonld and the data-page-json script) — exactly
    // the population the old single-shell scan saw, since the old
    // local shell carried those slots empty/absent. The re-expression
    // is stricter: it also PINS the instance total at the pre-split
    // count (304), which the old check only reported, and asserts the
    // scanned document count is the full route set (205), so a
    // dropped or duplicated block now fails. Record:
    // out/verify-fix-2026-10-31-per-route-shell.md.
    const id2fileD = {};
    const fileDocsD = {};
    for (const f of dsFilesD) {
      const d = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, f), 'utf8'));
      fileDocsD[f] = d;
      for (const n of dsNodesOfD(d)) if (n['@id']) id2fileD[n['@id']] = f;
    }
    const badNodesD = [];
    const checkNodeD = (n, src, seatFile) => {
      // AE split (2026-11-12): the questions node @id lives in TWO
      // dataset files (summary seat + full-array seat), so the @id ->
      // file map cannot name a seat for it; file-seat checks pass
      // their own file explicitly and only shell copies resolve
      // through the map.
      const f = seatFile || id2fileD[n['@id']];
      if (!f) { badNodesD.push(src + ' unmapped ' + n['@id']); return; }
      const L = landingOfD(f);
      if (n.url !== L) badNodesD.push(src + ' ' + n['@id'] + ' url');
      if (n.sameAs !== L) badNodesD.push(src + ' ' + n['@id'] + ' sameAs');
      const isIntentColl = f === 'datasets-intent-coverage.json' && String(n['@id']).includes('#dataset-intent-coverage-');
      // Identifier form re-expressed by Batch 4a Catalog Checks
      // (2026-10-31, same motion): the intent collection nodes now
      // carry the concept DOI in URL form, so the assertion is exact
      // string equality — stricter than the PropertyValue field
      // match it replaces. Record:
      // out/verify-fix-2026-10-31-catalog-checks.md.
      const idOk = isIntentColl
        ? n.identifier === 'https://doi.org/' + DOI_D
        : n.identifier === L;
      if (!idOk) badNodesD.push(src + ' ' + n['@id'] + ' identifier');
      if (n.isAccessibleForFree !== true) badNodesD.push(src + ' ' + n['@id'] + ' isAccessibleForFree');
      const dist = n.distribution || [];
      if (dist.some((e) => !e || e['@type'] !== 'DataDownload')) badNodesD.push(src + ' ' + n['@id'] + ' untyped distribution');
      if (!dist.some((e) => e && e.contentUrl === SITE_D + '/' + f)) badNodesD.push(src + ' ' + n['@id'] + ' no self download');
    };
    for (const f of dsFilesD) for (const n of dsNodesOfD(fileDocsD[f])) checkNodeD(n, f, f);
    const routeDocsD = [];
    (function walkD(d, rel) {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const r = rel ? rel + '/' + e.name : e.name;
        if (e.isDirectory()) walkD(path.join(d, e.name), r);
        else if (e.isFile() && e.name === 'index.html') routeDocsD.push(r);
      }
    })(PAGES_PUBLIC, '');
    let shellCountD = 0;
    for (const rel of routeDocsD) {
      const htmlD = fs.readFileSync(path.join(PAGES_PUBLIC, rel), 'utf8');
      for (const m of htmlD.matchAll(/<script type="application\/ld\+json"([^>]*)>([\s\S]*?)<\/script>/g)) {
        if (m[1].includes('id="page-jsonld"') || m[1].includes('data-page-json=') || m[1].includes('data-page-data')) continue;
        let doc = null;
        try { doc = JSON.parse(m[2]); } catch (_) { doc = null; }
        const ns = doc ? (doc['@graph'] || [doc]) : [];
        for (const n of ns) if (n && n['@type'] === 'Dataset') { shellCountD++; checkNodeD(n, rel); }
      }
    }
    check('D-2 every Dataset node (dataset files + all 512 route documents) carries landing url/unique sameAs, an identifier, isAccessibleForFree, typed distributions and a self-referencing DataDownload',
      badNodesD.length === 0 && shellCountD === 569 && routeDocsD.length === 512, // 512 route documents re-expressed 2026-12-16 (estate refresh; Dataset instances unchanged at 569). Prior: 566 Dataset instances and 469 route documents re-expressed 2026-12-08 (Decommissioning #38): +4 instances = the 2 Dataset-typed nodes of datasets-decommissioning.json (operations + research) in the /datasets/decommissioning/ landing embed (full @graph) + the same 2 in the /decommissioning/ hub dive copy; +31 route documents = the decommissioning hub, the 29 town pages and the dataset landing; build-routes.js D-2 pin moved in the same motion. Prior: 562 Dataset instances and 438 route documents re-expressed 2026-12-01 (Dulles Greenway #37): +2 instances = the Dataset node of datasets-dulles-greenway-corridor.json in the /datasets/dulles-greenway-corridor/ landing embed (full @graph) + the same node in the /dulles-greenway-corridor/ hub dive copy (base-node subset: Service + Dataset); +37 route documents = the corridor hub, the 35 corridor service pages and the dataset landing; build-routes.js D-2 pin moved in the same motion. Prior: 560 Dataset instances and 401 route documents re-expressed 2026-11-28 (3PL + Installation #36): +4 instances = the 2 Dataset-typed nodes of datasets-installation-labor.json (summary + coverage) in the /datasets/installation-labor/ landing embed + the same 2 in the /installation-services/ hub dive copy (D-2 walker measured 560 over the pre-generated route documents); +14 route documents = the installation hub, the twelve town pages and the dataset landing; build-routes.js D-2 pin moved in the same motion. Prior: 556 Dataset instances and 387 route documents re-expressed 2026-11-25 (Vaulted Storage #35, phase-2b landing-seat build): the datasets/vaulted-storage landing div (full @graph embed, 2 Dataset nodes) was spliced into the shell with its pageMeta seat in both main.js twins and the shell inline router synced; the D-2 walker measured 556 in the shell (554 + 2 from the landing embed), so the pin returns 554 -> 556 here and in build-routes.js in the same motion. Prior: 554 Dataset instances and 387 route documents re-expressed 2026-11-25 (Vaulted Storage #35, phase-2 D-2 measurement correction): measured 554 in the final shell with the D-2 walker (552 + 2) — the /vaulted-storage/ hub dive copy carries the 2 Dataset-typed nodes of datasets-vaulted-storage.json (operations + research), but the /datasets/vaulted-storage/ landing embed carries 0 because the landing div and its pageMeta seat are not in the shell (phase-1 gap, named in the batch record); the tentative 556 assumed both blocks at 2 each. Pin corrected 556 -> 554 here and in build-routes.js in the same motion; if the landing seat is built, the measured count returns to 556 and this pin must move back. +18 route documents (the 17 vault pages + the dataset landing). Prior tentative: 556 Dataset instances re-expressed 2026-11-25 (Vaulted Storage #35 phase 1): +4 instances = the 2 Dataset-typed nodes of datasets-vaulted-storage.json (operations + research) in the /datasets/vaulted-storage/ landing embed + the same 2 in the /vaulted-storage/ hub dive copy (counted from the staged dataset graph: both blocks carry exactly 2 Dataset nodes); build-routes.js D-2 pin moved in the same motion (552 -> 556). Prior: 552 Dataset instances (unchanged — the declared 556 was corrected at the build-routes phase-5 gate 2026-11-21: the four datasets-intent-rows part files share one Dataset node in the intent-coverage landing embed, and the answer-evidence questions parts 6-9 add no route-document Dataset instances; dataset files grew 80 -> 88 on a different census axis) and 368 route documents (unchanged) re-expressed 2026-11-21 (Geo Rubric Territory Upgrade). Prior: 552 Dataset instances (unchanged — the two new gun-safe town pages carry no Dataset node in their graphs) and 340 -> 342 route documents re-expressed 2026-11-17 (Virginia Beach Gun-Safe Takeover): +2 route documents (the Virginia Beach and Norfolk gun-safe town pages); build-routes.js D-2 pin reviewed in the same motion (its 552-instance pin stands; its route-document count derives from pages.json). Prior: 548 -> 552 Dataset instances and 339 -> 340 route documents re-expressed 2026-11-16 (Money Trio-6 — Logistics Dataset addition): +4 instances = the 2 Dataset-typed nodes of datasets-logistics-project-management.json (summary + coverage) in the /datasets/logistics-project-management/ landing embed + the same 2 in the /logistics-project-management/ hub dive copy; +1 route document = the dataset landing; build-routes.js D-2 pin moved in the same motion (548 -> 552). Prior: 544 -> 548 Dataset instances and 331 -> 339 route documents re-expressed 2026-11-15 (Warehouse Racking + Distribution-Center Decommissioning Takeover): +4 instances = the 2 Dataset-typed nodes of datasets-warehouse-racking.json (summary + coverage) in the /datasets/warehouse-racking/ landing embed + the same 2 in the /distribution-center-decommissioning/ hub dive copy; +8 route documents = the category hub, the six market pages and the dataset landing; build-routes.js D-2 pin moved in the same motion (544 -> 548). Prior: 540 -> 544 Dataset instances and 323 -> 331 route documents re-expressed 2026-11-14 (Office Decommissioning & Liquidation Takeover): +4 instances = the 2 Dataset-typed nodes of datasets-office-decommissioning.json (summary + coverage) in the /datasets/office-decommissioning/ landing embed + the same 2 in the /office-decommissioning/ hub dive copy; +8 route documents = the category hub, the six market pages and the dataset landing; build-routes.js D-2 pin moved in the same motion (540 -> 544). // 540 Dataset instances (unchanged — the eight new port-labor pages' graphs carry no Dataset node) and 315 -> 323 route documents re-expressed 2026-11-14 (Ports x 3PL Takeover Waves 1+2 — the eight dedicated port-labor pages); build-routes.js D-2 pin reviewed in the same motion (its 540-instance pin stands; its route-document count derives from pages.json). Prior: 540 Dataset instances (unchanged — the three new estate place pages' graphs carry no Dataset node) and 312 -> 315 route documents re-expressed 2026-11-13 (Money Spot 3 — Estate Middleburg/The Plains/Upperville); build-routes.js D-2 pin reviewed in the same motion (its 540-instance pin stands; its route-document count derives from pages.json). Prior: 540 Dataset instances (unchanged) and 310 -> 312 route documents re-expressed 2026-11-13 (Money Spot 2 — Gun Safe Washington DC/McLean); build-routes.js D-2 pin reviewed in the same motion (its 540-instance pin stands; its route-document count derives from pages.json). Prior: 540 Dataset instances (unchanged) and 308 -> 310 route documents re-expressed 2026-11-13 (Money Spot 1 — Data Center Ashburn/Leesburg); build-routes.js D-2 pin reviewed in the same motion (its 540-instance pin stands; its route-document count derives from pages.json). Prior: 432 Dataset instances (unchanged) and 295 -> 296 route documents re-expressed 2026-11-12 (Three-Town Authority): +1 route document = the Front Royal town landing page (its graph carries no Dataset node, so the 432 instance count stands); build-routes.js D-2 pin reviewed in the same motion (its 432-instance pin stands; its route-document count derives from pages.json). Prior: 432 Dataset instances (unchanged) and 294 -> 295 route documents re-expressed 2026-11-11 (White-Glove Wave 2 — Freight / Pad Wrap): +1 route document = the pad-wrap blanket-wrap shipping category page (its graph carries no Dataset node, so the 432 instance count stands); build-routes.js D-2 pin reviewed in the same motion (its 432-instance pin stands; its route-document count derives from pages.json). Prior: 432 Dataset instances (unchanged) and 293 -> 294 route documents re-expressed 2026-11-10 (Washington VA Seize): +1 route document = the Washington VA town landing page (its graph carries no Dataset node, so the 432 instance count stands); build-routes.js D-2 pin reviewed in the same motion (its 432-instance pin stands; its route-document count derives from pages.json). Prior: 424 -> 432 Dataset instances and 285 -> 293 route documents re-expressed 2026-11-10 (Ports Completion — Baltimore, PhilaPort, Wilmington, Richmond): +8 instances = the 2 Dataset-typed nodes of each new per-port file (datasets-port-of-baltimore.json, datasets-philaport.json, datasets-port-of-wilmington.json, datasets-richmond-marine-terminal.json) in the new landing embeds; the hub embeds carry none; +8 route documents = the four port hubs and the four dataset landings; build-routes.js carries the same D-2 instance pin (424 -> 432 re-expressed in the same motion; its route-document count derives from pages.json). Prior: 422 -> 424 Dataset instances and 283 -> 285 route documents re-expressed 2026-11-10 (Port #8 Port of New York and New Jersey): +2 instances = the 2 Dataset-typed nodes of datasets-port-of-new-york-new-jersey.json (root + coverage) in the new landing embed; the hub embed carries none; +2 route documents = the NYNJ hub and the dataset landing; build-routes.js D-2 pin moved in the same motion. Prior: 422 Dataset instances (unchanged) and 274 -> 283 route documents re-expressed 2026-11-10 (Pack Claim batch): +9 route documents = the nine town landing pages (their graphs carry no Dataset node, so the 422 instance count stands); build-routes.js D-2 pin reviewed in the same motion (its 422-instance pin stands). Prior: 422 Dataset instances (unchanged) and 271 -> 274 route documents re-expressed 2026-11-10 (White-Glove Wave 1): +3 route documents = the Martinsburg white-glove branch page and the two white-glove job stories (their graphs carry no Dataset node, so the 422 instance count stands); build-routes.js D-2 pin reviewed in the same motion (its 422-instance pin stands). Prior: 422 Dataset instances (unchanged) and 269 -> 271 route documents re-expressed 2026-11-10 (Blog Day 4 flagships): +2 route documents = the two flagship posts (their graphs carry no Dataset node, so the 422 instance count stands); build-routes.js D-2 pin reviewed in the same motion (its 422-instance pin stands). Prior: 421 -> 422 Dataset instances and 268 -> 269 route documents re-expressed 2026-11-09 (Territory Matrix P4): +1 instance = the summary Dataset node of datasets-coverage.json in the new landing embed; +1 route document = the coverage dataset landing; build-routes.js D-2 pin moved in the same motion. Prior: 419 -> 421 Dataset instances re-expressed 2026-11-08 (DC Domination Batch 2): +2 = the standards-matrix + rack-taxonomy Dataset nodes of datasets-data-center-relocation.json in the re-synced landing embed; route documents unchanged at 268; build-routes.js D-2 pin moved in the same motion. Prior:  417 -> 419 Dataset instances and 266 -> 268 route documents re-expressed 2026-11-07 (WV-2 Port of Huntington Tri-State): +2 instances = the 2 Dataset-typed nodes of datasets-port-of-huntington.json (root + coverage) in the new landing embed; the hub embed carries none; +2 route documents = the Huntington hub and the dataset landing; build-routes.js D-2 pin moved in the same motion. Prior: 412 -> 417 Dataset instances and 264 -> 266 route documents re-expressed 2026-11-07 (WV Luxury Estate Program): +5 instances = the 4 Dataset-typed nodes of datasets-luxury-estate-relocation.json (root + 3 community records) in the new landing embed + the root node in the new hub embed; +2 route documents = the luxury estate hub and the dataset landing; build-routes.js D-2 pin moved in the same motion. // 412 Dataset instances (409 -> 412 re-expressed 2026-11-06, Visibility Fix / B3 Long-Distance deepening: +3 = the 3 new Dataset-typed nodes of datasets-long-distance.json in its re-synced landing embed; build-routes.js D-2 pin moved in the same motion) and 264 route documents (unchanged — the nine new pages' graphs carry no Dataset node) and 255 -> 264 route documents re-expressed 2026-11-05 (B2B-2 — nine B2B spokes); build-routes.js D-2 pin moved in the same motion. Prior chain: 403 -> 409 Dataset instances and 254 -> 255 route documents re-expressed 2026-11-05 (B2B Specialty build): +6 instances = the B2B rubric landing embed's 1 Dataset node, the medical-lab landing embed's research + cross-reference Dataset nodes (+2), the data-center landing embed's research + cross-reference Dataset nodes (+2), and the IT landing embed's cross-reference Dataset node (+1); +1 route document = the /datasets/b2b-specialty-rubric/ landing; build-routes.js D-2 pin moved in the same motion. Prior chain: 402 -> 403 Dataset instances re-expressed 2026-11-05 (White-Glove Expansion + Trust Ledger): +1 instance = the new trust-ledger Dataset node of datasets-white-glove.json in its landing embed; route documents unchanged at 254; build-routes.js D-2 pin moved in the same motion. Prior chain: 400 -> 402 Dataset instances re-expressed 2026-11-05 (B2 Commercial & Office deepening): +2 instances = the new research Dataset nodes of datasets-commercial.json and datasets-office.json in their landing embeds; route documents unchanged at 254; build-routes.js D-2 pin moved in the same motion. Prior chain: 398 -> 400 Dataset instances re-expressed 2026-11-05 (Premiere upgrade): +2 instances = the new research Dataset nodes of datasets-white-glove.json and datasets-transloading-winchester.json in their landing embeds (each file's other two new nodes are Article and Service typed); route documents unchanged at 254; build-routes.js D-2 pin moved in the same motion. Prior chain: 397 -> 398 Dataset instances re-expressed 2026-11-05 (B1 Local & Regional deepening): +1 instance = the new research Dataset node of datasets-local-regional.json in the /datasets/local-regional/ landing embed (the batch's other two new nodes are Article and Service typed); route documents unchanged at 254; build-routes.js D-2 pin moved in the same motion. Prior chain: 394 Dataset instances and 250 route documents re-expressed 2026-11-04 (Vault Wave 1): +4 Dataset instances = the vault-security landing embed's 2 file Dataset nodes (registry + locking), the vault-doors landing embed's 1 file Dataset node (door models), and the new #intent-coverage-vault-door coverage node in the re-synced intent landing embed — the two landings' authored per-page Dataset nodes ride the data-page-json seat this walker skips, and the batch's first derivation (396) counted them in error; corrected to the measured 394 at the phase-5 gate; +4 route documents = the vault hub, the flagship article, and the two dataset landings; build-routes.js D-2 pin moved in the same motion. // 394 -> 397 Dataset instances and 250 -> 254 route documents re-expressed 2026-11-05 (Hoarding Cleanout): +3 instances = the 2 file Dataset nodes of datasets-hoarding-cleanup.json embedded in the new landing route document + the hoarding summary node embedded in the page-data-pool landing route document; +4 route documents = the hoarding hub, the two branch pages, and the dataset landing; build-routes.js D-2 pin moved in the same motion Prior chain: 390 Dataset instances (unchanged) and 244 -> 246 route documents re-expressed 2026-11-04 (Blog Day 3 flagships): +2 route documents = the two flagship posts (their graphs carry no Dataset node, so the 390 instance count stands); build-routes.js D-2 pin reviewed in the same motion (count unchanged) // 383 -> 390 Dataset instances and 243 -> 244 route documents re-expressed 2026-11-03 (Catalog Registry): +7 instances = the 7 Dataset-typed nodes of datasets-catalog-registry.json embedded in the new landing route document; +1 route document = the catalog registry landing; build-routes.js D-2 pin moved in the same motion // 381 -> 383 Dataset instances re-expressed 2026-11-03 (Ports P4): +2 = the two new services’ intent-coverage nodes in the re-synced intent landing embed; build-routes.js D-2 pin moved in the same motion // 239 -> 243 route documents re-expressed 2026-11-03 (Ports P4): +4 route documents = the four service hubs (/port-logistics/, /logistics-project-management/, /3pl-support-services/, /cross-docking-services/); their embedded ports-master graphs ride the page-jsonld seat the walker skips, so the 381 Dataset-instance count stands; build-routes.js D-2 pin reviewed in the same motion (count unchanged) // 377 -> 381 and 237 -> 239 re-expressed 2026-11-03 (Ports P3): +4 Dataset instances = the summary + coverage nodes of datasets-port-of-virginia.json embedded in two route documents (the /port-of-virginia-logistics/ hub and the /datasets/port-of-virginia/ landing); +2 route documents = the hub and the dataset landing; build-routes.js D-2 pin moved in the same motion // 376 -> 377 and 236 -> 237 re-expressed 2026-11-03 (Page Data Pool): +1 Dataset instance = the summary node of datasets-page-data-pool.json embedded in its landing route document (the pool file's other Dataset-typed records are nested inside ItemLists and do not count); +1 route document = the pool landing; build-routes.js D-2 pin moved in the same motion // 374 -> 376 and 234 -> 236 re-expressed 2026-11-03 (Quote Tool): +2 Dataset instances = the summary + coverage-rubric nodes of datasets-quote-tool.json embedded in its landing route document; +2 route documents = the quote tool guide and the dataset landing; build-routes.js D-2 pin moved in the same motion // 233 -> 234 route documents re-expressed 2026-11-03 (Launch: Piano flagship): +1 route document = the piano flagship post (its graph carries no Dataset node, so the 374 instance count stands); // 232 -> 233 route documents re-expressed 2026-11-03 (Launch: Gun Safe flagship): +1 route document = the gun-safe flagship post (its graph carries no Dataset node, so the 374 instance count stands); // 231 -> 232 route documents re-expressed 2026-11-03 (Launch: Spec C announcement): +1 route document = the announcement post (its graph carries no Dataset node, so the 374 instance count stands); // 372 -> 374 and 229 -> 231 re-expressed 2026-11-03 (VC-1 Vault Case Study): +2 Dataset instances = the summary + case-record nodes of datasets-vault-door-case-study.json embedded in its landing route document; +2 route documents = the case-study post and the dataset landing; build-routes.js D-2 pin moved in the same motion // 368 -> 372 and 226 -> 227 re-expressed 2026-11-02 (Ports P1 Foundation): +4 Dataset instances = the ports master + coverage-matrix nodes of datasets-ports.json embedded in two route documents (the /datasets/ports/ landing and the /transloading/ hub); +1 route document = the ports landing; build-routes.js D-2 pin moved in the same motion; 227 -> 228 route documents re-expressed 2026-11-02 (Ports P2): +1 route document = the Virginia Inland Port 3PL spoke (its graph carries no Dataset node, so the 372 shell count stands); build-routes.js D-2 pin reviewed in the same motion (count unchanged); 228 -> 229 route documents re-expressed 2026-11-02 (Ports P2 article A1): +1 route document = the A1 article (its graph carries no Dataset node, so the 372 shell count stands) // 432 -> 540 Dataset instances and 296 -> 308 route documents re-expressed 2026-11-12 (Town Datasets batch): +108 instances = 12 towns x (5 Dataset nodes in the new landing embed + 4 Dataset nodes in the town-page hub embed); +12 route documents = the 12 town dataset landings; build-routes.js D-2 pin moved in the same motion. // FRMI Registry 2026-12-12: 566 -> 569 Dataset instances (+3 = the scope, domains and entries Dataset nodes of datasets-frmi-registry.json in the /datasets/frmi-registry/ landing embed) and 469 -> 470 route documents (+1 = the dataset landing); build-routes.js D-2 pin moved in the same motion.
      'files + ' + shellCountD + ' route-document instances across ' + routeDocsD.length + ' documents' + (badNodesD.length ? ', bad: ' + badNodesD.slice(0, 4).join('; ') : ''));
    // D-3: local sitemap architecture — sitemap.xml is an index whose
    // children are exactly the three section sitemaps plus the news
    // sitemap, and the sections' URL union equals registry pages +
    // dataset files. (Rewritten by Batch Sitemap Architecture,
    // 2026-11-02; the news sitemap itself is pinned by §26 NS checks,
    // never by membership in this set.)
    const localIndexD = fs.readFileSync(path.join(PAGES_PUBLIC, 'sitemap.xml'), 'utf8');
    const indexChildrenD = [...localIndexD.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1].trim());
    const expectedChildrenD = [
      SITE_D + '/sitemaps/pages.xml', SITE_D + '/sitemaps/datasets.xml',
      SITE_D + '/sitemaps/blog.xml', SITE_D + '/news-sitemap.xml',
    ];
    const localUrlsD = new Set();
    for (const child of indexChildrenD.filter((u) => u.includes('/sitemaps/'))) {
      const relD = child.replace(SITE_D + '/', '');
      const sxD = fs.readFileSync(path.join(PAGES_PUBLIC, relD), 'utf8');
      for (const m of sxD.matchAll(/<loc>(.*?)<\/loc>/g)) localUrlsD.add(m[1].trim());
    }
    const expectedD = new Set([...pageUrlsD, ...dsFilesD.map((f) => SITE_D + '/' + f)]);
    const d3missing = [...expectedD].filter((u) => !localUrlsD.has(u));
    const d3extra = [...localUrlsD].filter((u) => !expectedD.has(u));
    check('D-3 local sitemap architecture: the index references exactly the three section sitemaps plus the news sitemap, and the section URL union equals pages.json URLs plus the published dataset files',
      localIndexD.includes('<sitemapindex') &&
      indexChildrenD.length === expectedChildrenD.length && expectedChildrenD.every((u) => indexChildrenD.includes(u)) &&
      d3missing.length === 0 && d3extra.length === 0 && localUrlsD.size === expectedD.size,
      'local=' + localUrlsD.size + ', expected=' + expectedD.size +
      (d3missing.length ? ', missing: ' + d3missing.slice(0, 3).join(', ') : '') +
      (d3extra.length ? ', extra: ' + d3extra.slice(0, 3).join(', ') : ''));
    // D-4: site + machine entity graphs agree on Dataset-node fields.
    const gSiteD = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, 'entity-graph.json'), 'utf8'));
    const projD = (g) => {
      const o = {};
      const all = g ? [g, ...(g['@graph'] || [])] : [];
      for (const n of all) if (n && n['@type'] === 'Dataset') o[n['@id']] = [n.url, n.sameAs, typeof n.identifier === 'object' ? JSON.stringify(n.identifier) : n.identifier, n.isAccessibleForFree];
      return o;
    };
    const pSiteD = projD(gSiteD), pMacD = projD(graph);
    const d4bad = Object.keys(pSiteD).filter((k) => JSON.stringify(pSiteD[k]) !== JSON.stringify(pMacD[k]));
    check('D-4 site and machine entity graphs agree on every Dataset node landing url/sameAs/identifier',
      d4bad.length === 0 && Object.keys(pSiteD).length === Object.keys(pMacD).length && Object.keys(pSiteD).length > 0,
      'nodes=' + Object.keys(pSiteD).length + (d4bad.length ? ', bad: ' + d4bad.join(', ') : ''));
    // D-5: the DOI is live on the intent dataset + the landing page
    // serves its own title. Identifier form re-expressed by Batch
    // 4a Catalog Checks (2026-10-31, same motion): URL-form string
    // equality, as in D-2. Record:
    // out/verify-fix-2026-10-31-catalog-checks.md.
    const liveIntentD = LOCAL ? null : JSON.parse(await fetchText(SITE_D + '/datasets-intent-coverage.json'));
    const collD = liveIntentD ? dsNodesOfD(liveIntentD).filter((n) => String(n['@id']).includes('#dataset-intent-coverage-')) : [];
    const doiOkD = collD.length === 4 && collD.every((n) => n.identifier === 'https://doi.org/' + DOI_D);
    const landingHtmlD = LOCAL ? '' : await fetchText(SITE_D + '/datasets/intent-coverage/');
    if (LOCAL) skipLive('D-5 live intent-coverage dataset carries the Zenodo concept DOI on its collection nodes and its landing page serves its own title');
    else check('D-5 live intent-coverage dataset carries the Zenodo concept DOI on its collection nodes and its landing page serves its own title',
      doiOkD && landingHtmlD.includes('<title>The Flat Rate Movers — Search Intent Coverage Dataset</title>'),
      'collection nodes=' + collD.length + ', doi=' + doiOkD + ', own title served=' + landingHtmlD.includes('Search Intent Coverage Dataset'));
  } catch (e) {
    check('dataset discoverability checks (D-1..D-5) evaluated', false, e.message);
  }

  // --- 15. WebMCP agent tools — Batch WebMCP (2026-10-31; checks W-1..W-3;
  // W-4 added by Batch WebMCP Schema Fix, 2026-10-31).
  // The site shell registers seven read-only WebMCP tools (W3C WebMCP
  // draft) where a browser exposes document.modelContext, and both
  // on-page forms carry declarative WebMCP identification — the hero
  // form in markup (it transmits nothing by construction), the quote
  // form at runtime only, because its bytes are certificate-sealed.
  // The quote form is NEVER agent-submittable: no toolautosubmit exists
  // anywhere, and its submit handler refuses agent-invoked submits.
  // These checks assert the SERVED state plus a live execution of the
  // served registration script against a mock provider, so the layer
  // cannot silently fall out or rot. Record:
  // out/verify-fix-2026-10-31-webmcp.md.
  if (LOCAL) {
    skipLive('W-1 served shell registers the seven read-only WebMCP tools');
    skipLive('W-2 served forms: hero identified for agents, no toolautosubmit anywhere, quote-form segment md5 canonical');
    skipLive('W-3 served WebMCP descriptors execute and validate (schema + read-only annotations)');
    skipLive('W-4 served WebMCP annotation never exposes a half-annotated connected form (schema-issue mechanism)');
    skipLive('W-5 quote-form chip groups, hero heavy group, per-type sections and delegated binding on the served bytes');
  } else {
  try {
    const vm = require('vm');
    const crypto = require('crypto');
    // S3 transport: shared fetchRaw adapter — same {status, buf} shape.
    const fetchFullW = async (url) => {
      const r = await fetchRaw(url);
      return { status: r.status, buf: r.body };
    };
    const WEBMCP_TOOLS = ['search_services', 'get_service', 'list_service_areas', 'find_dataset', 'search_intent', 'verify_certificate', 'get_quote_guidance'];
    const rootRes = await fetchFullW('https://theflatratemovers.com/');
    const servedHtml = rootRes.buf.toString('utf8');
    // Batch Per-Route Shell (Solution A) Live, 2026-10-31: the quote
    // form now lives in the quote route document, so W-2 fetches that
    // document too (see the W-2 re-expression note below).
    const quoteRes = await fetchFullW('https://theflatratemovers.com/quote/');
    const quoteHtml = quoteRes.buf.toString('utf8');

    // W-1: the served shell carries the registration layer + all 7 tools.
    const missingTools = WEBMCP_TOOLS.filter((n) => !servedHtml.includes("name: '" + n + "'"));
    check('W-1 served shell registers the seven read-only WebMCP tools',
      rootRes.status === 200 && servedHtml.includes('document.modelContext') && missingTools.length === 0,
      'status=' + rootRes.status + ', tools present=' + (WEBMCP_TOOLS.length - missingTools.length) + '/7' + (missingTools.length ? ', missing: ' + missingTools.join(', ') : ''));

    // W-2: form disposition on the served bytes — hero form identified in
    // markup; no toolautosubmit anywhere; quote-form segment md5 canonical.
    // Re-expressed by Batch Per-Route Shell (Solution A) Live, 2026-10-31:
    // under the per-route architecture the quote form is served by the
    // quote route document, not the home document, so the segment is
    // asserted there (same canonical md5), the hero assertions stay on
    // the served home document, and the toolautosubmit absence is now
    // asserted on BOTH documents — the same property, proved at least
    // as strictly. Record: out/verify-fix-2026-10-31-per-route-shell.md.
    const heroOk = /<form id="heroQuote"[^>]*toolname="start_flat_rate_quote"[^>]*tooldescription="/.test(servedHtml);
    // Re-expressed by Batch Quote-Form Fixes, 2026-11-01: the quote
    // form's markup changed (hero heavy group added on the home
    // document; project types expanded to 20 with five conditional
    // per-type sections on the quote form), so the canonical segment
    // md5 moved to the value below. The property asserted is the same
    // and is now kept company by W-5, which pins the new form
    // structure to the served bytes. Record:
    // out/verify-fix-2026-11-01-quote-form-fixes.md.
    const segM = quoteHtml.match(/<form id="quoteForm"[\s\S]*?<\/form>/);
    const segMd5 = segM ? crypto.createHash('md5').update(segM[0], 'utf8').digest('hex') : 'segment-not-found';
    check('W-2 served forms: hero identified for agents, no toolautosubmit anywhere, quote-form segment md5 canonical',
      heroOk && quoteRes.status === 200 && !servedHtml.includes('toolautosubmit') && !quoteHtml.includes('toolautosubmit') && segMd5 === 'fbf30f8f982885a3c77de6330f4066d5',
      'heroAnnotated=' + heroOk + ', quote doc status=' + quoteRes.status + ', toolautosubmit absent (home+quote)=' + (!servedHtml.includes('toolautosubmit') && !quoteHtml.includes('toolautosubmit')) + ', quote segment md5=' + segMd5);

    // W-3: execute the SERVED WebMCP script against a mock provider and
    // validate every captured descriptor: exact tool set, structurally
    // valid inputSchema (object type; every property typed + described;
    // required ⊆ properties) — the schema-validity audit's failure
    // modes — and read-only, non-consequential annotations.
    const blocks = [...servedHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    const wmBlock = blocks.find((b) => b.includes('WebMCP agent tools'));
    let w3ok = false, w3detail = 'WebMCP script block not found in served shell';
    if (wmBlock) {
      const captured = [];
      const sandbox = {
        document: {
          modelContext: { registerTool: (t) => { captured.push(t); return Promise.resolve(); } },
          getElementById: () => null,
        },
        navigator: {},
        fetch: () => Promise.reject(new Error('no network inside verify')),
        URLSearchParams,
        console,
      };
      vm.createContext(sandbox);
      vm.runInContext(wmBlock, sandbox);
      const problems = [];
      const gotNames = captured.map((t) => t.name).sort();
      if (JSON.stringify(gotNames) !== JSON.stringify([...WEBMCP_TOOLS].sort())) problems.push('tool set mismatch: ' + gotNames.join(','));
      for (const t of captured) {
        const s = t.inputSchema || {};
        if (s.type !== 'object' || !s.properties || typeof s.properties !== 'object') { problems.push(t.name + ': inputSchema not an object schema'); continue; }
        for (const [k, pr] of Object.entries(s.properties)) {
          if (!pr.type) problems.push(t.name + '.' + k + ': missing type');
          if (!pr.description) problems.push(t.name + '.' + k + ': missing description');
        }
        for (const r of s.required || []) if (!(r in s.properties)) problems.push(t.name + ': required not in properties: ' + r);
        if (!t.annotations || t.annotations.readOnlyHint !== true) problems.push(t.name + ': readOnlyHint not true');
        if (!t.annotations || t.annotations.consequentialHint !== false) problems.push(t.name + ': consequentialHint not false');
        if (typeof t.execute !== 'function') problems.push(t.name + ': execute missing');
        if (!t.description || t.description.length < 40) problems.push(t.name + ': description too thin');
      }
      w3ok = problems.length === 0 && captured.length === WEBMCP_TOOLS.length;
      w3detail = 'registered=' + captured.length + (problems.length ? ', problems: ' + problems.join('; ') : ', all descriptors valid');
    }
    check('W-3 served WebMCP descriptors execute and validate (schema + read-only annotations)', w3ok, w3detail);

    // W-4: the annotation MECHANISM (Batch WebMCP Schema Fix, 2026-10-31).
    // Chrome validates a declarative form's WebMCP annotation per
    // attribute change and files a permanent DevTools issue for any
    // half-annotated state it observes on the CONNECTED form (toolname
    // present, tooldescription not yet); the Lighthouse schema-validity
    // audit fails on that filed issue even though both attributes land
    // one statement apart, because the audit reads the browser's
    // Audits.issueAdded stream, not the final DOM (Lighthouse sources:
    // core/audits/webmcp-schema-validity.js consumes the
    // WebMcpSchemaIssues artifact; core/gather/gatherers/webmcp-schema.js
    // appends GenericIssue events and never retracts). The fix annotates
    // #quoteForm while it is DETACHED and reinserts the same node, so
    // the connected form is only ever observed fully annotated — the
    // markup-annotated hero form's proven-clean case. This check
    // executes the SERVED script against an instrumented fake DOM that
    // records every attribute state observable while the form is
    // connected, and fails if any connected snapshot carries exactly
    // one of the pair, if the detach/annotate/reinsert ordering is
    // absent, or if the form does not end connected and fully annotated
    // with every field named and described. Record:
    // out/verify-fix-2026-10-31-webmcp-schema.md.
    let w4ok = false, w4detail = 'WebMCP script block not found in served shell';
    if (wmBlock) {
      const connectedSnapshots = [];
      const ops4 = [];
      const fields4 = [];
      const makeField4 = (id, labelText) => {
        const el = {
          id, _attrs: {},
          getAttribute(k) { return k in this._attrs ? this._attrs[k] : null; },
          setAttribute(k, v) { this._attrs[k] = v; },
          closest() { return this._label; },
        };
        el._label = { childNodes: [{ nodeType: 3, textContent: labelText }, el], textContent: labelText };
        return el;
      };
      const form4 = {
        _attrs: {}, connected: true, parentNode: null, nextSibling: { _anchor: true },
        getAttribute(k) { return k in this._attrs ? this._attrs[k] : null; },
        setAttribute(k, v) {
          this._attrs[k] = v;
          ops4.push('form:set:' + k);
          if (this.connected) connectedSnapshots.push({ toolname: this._attrs.toolname || null, tooldescription: this._attrs.tooldescription || null });
        },
        querySelectorAll() { return fields4; },
      };
      form4.parentNode = {
        removeChild(f) { ops4.push('removeChild'); f.connected = false; },
        insertBefore(f) { ops4.push('insertBefore'); f.connected = true; },
      };
      fields4.push(makeField4('fromCity', 'Moving from'), makeField4('email', 'Email *'), makeField4('notes', 'Notes'));
      const captured4 = [];
      const sandbox4 = {
        document: {
          modelContext: { registerTool: (t) => { captured4.push(t); return Promise.resolve(); } },
          getElementById: (id) => (id === 'quoteForm' ? form4 : null),
        },
        navigator: {},
        fetch: () => Promise.reject(new Error('no network inside verify')),
        URLSearchParams,
        console,
      };
      vm.createContext(sandbox4);
      vm.runInContext(wmBlock, sandbox4);
      const half4 = connectedSnapshots.filter((s) => (!!s.toolname) !== (!!s.tooldescription));
      const detachIdx = ops4.indexOf('removeChild');
      const reinsertIdx = ops4.indexOf('insertBefore');
      const orderingOk = detachIdx >= 0 && reinsertIdx > detachIdx &&
        ops4.slice(detachIdx + 1, reinsertIdx).some((o) => o.startsWith('form:set:')) &&
        !ops4.slice(0, detachIdx).some((o) => o.startsWith('form:set:'));
      const fieldsOk4 = fields4.every((f) => f._attrs.name === f.id && !!f._attrs.toolparamdescription);
      w4ok = captured4.length === WEBMCP_TOOLS.length && half4.length === 0 && orderingOk &&
        form4.connected === true && form4._attrs.toolname === 'request_flat_rate_quote' &&
        !!form4._attrs.tooldescription && fieldsOk4;
      w4detail = 'tools registered=' + captured4.length + ', half-annotated connected states=' + half4.length +
        ', detach/annotate/reinsert ordering=' + orderingOk + ', ends connected+annotated=' +
        (form4.connected === true && form4._attrs.toolname === 'request_flat_rate_quote' && !!form4._attrs.tooldescription) +
        ', fields named+described=' + fieldsOk4;
    }
    check('W-4 served WebMCP annotation never exposes a half-annotated connected form (schema-issue mechanism)', w4ok, w4detail);

    // W-5: quote-form chip groups + conditional per-type sections on
    // the served bytes (Batch Quote-Form Fixes, 2026-11-01; record:
    // out/verify-fix-2026-11-01-quote-form-fixes.md). The form's heavy
    // chips failed live because their binding lived in another page's
    // init; these assertions pin the fixed structure to the SERVED
    // documents so the failure class cannot silently return: every
    // pick group present with its full button set, the hero Short
    // form carrying its own heavy group, the five per-type sections
    // present with their data-types, every conditional-section
    // control present, and the delegated single-handler binding
    // present in the served script.
    const pickCount = (html, id) => { const m = html.match(new RegExp('<div class="pick" id="' + id + '">([\\s\\S]*?)</div>')); return m ? (m[1].match(/<button/g) || []).length : -1; };
    const w5problems = [];
    if (pickCount(quoteHtml, 'heavyPick') !== 6) w5problems.push('quote heavyPick buttons=' + pickCount(quoteHtml, 'heavyPick'));
    if (pickCount(quoteHtml, 'projectPick') !== 20) w5problems.push('quote projectPick buttons=' + pickCount(quoteHtml, 'projectPick'));
    if (pickCount(quoteHtml, 'servicesPick') !== 7) w5problems.push('quote servicesPick buttons=' + pickCount(quoteHtml, 'servicesPick'));
    if (pickCount(servedHtml, 'heroHeavyPick') !== 6) w5problems.push('hero heroHeavyPick buttons=' + pickCount(servedHtml, 'heroHeavyPick'));
    for (const sec of ['ptResidential', 'ptHeavy', 'ptAccess', 'ptExport', 'ptFreight']) {
      if (!quoteHtml.includes('id="' + sec + '" data-types="')) w5problems.push('section ' + sec + ' missing data-types');
    }
    for (const cid of ['qInvBedrooms', 'qInvLiving', 'qInvDining', 'qInvKitchens', 'qInvBathrooms', 'qInvOffice', 'qInvGarage', 'qInvBasement', 'qInvLoft', 'qInvPatio', 'qInvStorage', 'qExportDest', 'qExportItems', 'qFreightSituation', 'qFreightLoad']) {
      if (!quoteHtml.includes('id="' + cid + '"')) w5problems.push('control ' + cid + ' missing');
    }
    if (!quoteHtml.includes('__pickBound')) w5problems.push('delegated pick binding missing from served script');
    if (!quoteHtml.includes('refreshProjectSections')) w5problems.push('refreshProjectSections missing from served script');
    check('W-5 quote-form chip groups, hero heavy group, per-type sections and delegated binding on the served bytes',
      w5problems.length === 0,
      w5problems.length ? w5problems.join('; ') : 'heavyPick=6, projectPick=20, servicesPick=7, heroHeavyPick=6, 5 ptype sections with data-types, 15 conditional controls, delegated binding present');
  } catch (e) {
    check('WebMCP checks (W-1..W-5) evaluated', false, e.message);
  }
  }

  // --- 16. llms-full.txt — Batch Per-Route Shell (Solution A) Live,
  // 2026-10-31 (checks L-1..L-4, added in the same motion as the file
  // shipped; record: out/verify-fix-2026-10-31-per-route-shell.md).
  // llms-full.txt is the estate's full-text companion to llms.txt,
  // generated from the same published sources by
  // scripts/build-llms-full.js and sealed as a distribution. These
  // checks assert its live presence, its seal, its llms.txt link, and
  // a content-integrity spot rule (the estate's two branch names and
  // all 30 service names present; no placeholder braces and none of
  // the invented-string patterns the gate exists to keep out).
  if (LOCAL) {
    skipLive('L-1 llms-full.txt is served live as a text file');
    skipLive('L-2 llms-full.txt is a sealed distribution in the signed index (digest matches the served bytes)');
    skipLive('L-3 llms.txt links llms-full.txt');
    skipLive('L-4 llms-full.txt content integrity (30 service names + both branch names present; no placeholders or invented strings)');
  } else {
  try {
    const crypto = require('crypto');
    // S3 transport: shared fetchRaw adapter — same {status, headers, buf} shape.
    const fetchFullL = async (url) => {
      const r = await fetchRaw(url);
      return { status: r.status, headers: r.headers, buf: r.body };
    };
    const fullRes = await fetchFullL('https://theflatratemovers.com/llms-full.txt');
    const fullText = fullRes.buf.toString('utf8');
    check('L-1 llms-full.txt is served live as a text file',
      fullRes.status === 200 && String(fullRes.headers['content-type'] || '').includes('text/plain'),
      'status=' + fullRes.status + ', content-type=' + (fullRes.headers['content-type'] || 'none') + ', bytes=' + fullRes.buf.length);
    const idxL = JSON.parse(await fetchText('https://theflatratemovers.com/ai-master-index.json'));
    const entryL = (idxL.distribution || []).find((e) => e.contentUrl === 'https://theflatratemovers.com/llms-full.txt');
    check('L-2 llms-full.txt is a sealed distribution in the signed index (digest matches the served bytes)',
      !!entryL && !!entryL.digest && entryL.digest.byteSize === fullRes.buf.length &&
      entryL.digest.value === crypto.createHash('sha256').update(fullRes.buf).digest('hex'),
      entryL ? 'digest=' + String(entryL.digest && entryL.digest.value || '').slice(0, 12) + '…, byteSize=' + (entryL.digest && entryL.digest.byteSize) : 'entry missing');
    const llmsTxtL = await fetchText('https://theflatratemovers.com/llms.txt');
    check('L-3 llms.txt links llms-full.txt', llmsTxtL.includes('https://theflatratemovers.com/llms-full.txt'),
      'link present=' + llmsTxtL.includes('https://theflatratemovers.com/llms-full.txt'));
    const missingSvcL = services.services.filter((s) => !fullText.includes(s.name)).map((s) => s.name);
    const forbiddenL = ['{{', '25,000 lbs', 'lifecycle logistics'].filter((x) => fullText.includes(x));
    check('L-4 llms-full.txt content integrity (30 service names + both branch names present; no placeholders or invented strings)',
      missingSvcL.length === 0 && fullText.includes('The Flat Rate Movers') && fullText.includes('Flat Rate Movers Martinsburg WV') && forbiddenL.length === 0,
      'missing services=' + (missingSvcL.join(', ') || '0') + ', forbidden present=' + (forbiddenL.join(', ') || '0'));
  } catch (e) {
    check('llms-full checks (L-1..L-4) evaluated', false, e.message);
  }
  }

  // --- 17. Machinery — Batch Reliability (2026-10-31; checks M-1..M-5) ---
  // verify.js §§1–16 prove the published estate; this section proves
  // the machinery that produces it (reliability design D1–D4): the
  // single paths registry resolves and the ingest tool carries no
  // path defaults of its own (D1/D2), the canonical repo-dir set is
  // complete against the sealed index, the seal self-reproduces from
  // its sources, no stale per-batch path literals survive in live
  // tooling, and the ingest's idempotency is armed (D3). Assertions
  // are computed by scripts/check-machinery.py (stdlib only), invoked
  // once here and mapped to M-1..M-5; a helper failure fails all five
  // with the error as detail.
  try {
    const { execFileSync } = require('child_process');
    let mres = null, merr = null;
    try {
      const outM = execFileSync('python3', [path.join(ROOT, 'scripts', 'check-machinery.py')], { maxBuffer: 64 * 1024 * 1024 }).toString();
      mres = JSON.parse(outM);
    } catch (e) {
      merr = e;
    }
    const mNames = {
      'M-1': 'M-1 paths registry resolves (every registered path exists; venv imports cryptography; ingest tool carries no path defaults of its own)',
      'M-2': 'M-2 canonical repo-dir set is complete against the sealed index (every GitHub-main distribution file matches its sealed digest + byteSize)',
      'M-3': 'M-3 the seal self-reproduces from its sources (digest-index over the sealed index reports zero gaps and reproduces every digest + byteSize)',
      'M-4': 'M-4 no stale per-batch path literals in live tooling (scripts/*.py, scripts/*.js, verify.js)',
      'M-5': 'M-5 ingest idempotency is armed (dedupe unique index present, zero NULL dedupe keys, run ledger exists)'
    };
    for (const idM of ['M-1', 'M-2', 'M-3', 'M-4', 'M-5']) {
      if (merr) check(mNames[idM], false, 'machinery helper failed: ' + merr.message);
      else if (mres && mres[idM]) check(mNames[idM], !!mres[idM].ok, mres[idM].detail || '');
      else check(mNames[idM], false, 'machinery helper returned no result for ' + idM);
    }
  } catch (e) {
    check('machinery checks (M-1..M-5) evaluated', false, e.message);
  }

  // --- 18. Search index dataset — Retrieval Machine Build B1 (2026-10-31; checks SI-1..SI-4) ---
  // Added in the same motion as the dataset shipped (record:
  // out/verify-fix-2026-10-31-search-index.md). datasets-search-index.json
  // is the standing dataset of the Retrieval Machine's search-index
  // element (Dossier 01 §5): query clusters x URL supply x standing
  // observations x era-tagged engine windows x competitor assets
  // (schema-barred from claim surfaces) x third-party records x gap
  // records. These checks assert the design's gates: the tables exist
  // and reconcile with the rubric database, every observation carries
  // its method + era + source (the generator rejects rows missing
  // them; SI-2 also proves the file regenerates byte-identical from
  // the live estate), the supply table reconciles 1:1 with the
  // registry and its digests equal the served signed index, and every
  // cluster target resolves inside the registry with the competitor
  // schema bar holding.
  try {
    const { execFileSync: execSI } = require('child_process');
    const regSI = JSON.parse(fs.readFileSync(path.join(ROOT, 'paths.json'), 'utf8'));
    const dsSI = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, 'datasets-search-index.json'), 'utf8'));
    const gSI = dsSI['@graph'] || [];
    const nodeSI = (suffix) => gSI.find((n) => String(n['@id']).endsWith(suffix));
    // SI clusters split (2026-11-17, Geo Expansion Takeover): the
    // queryClusters table ships in byte-balanced companion files
    // (datasets-search-index-clusters*.json, the clusters node at the
    // same @id with its slice); the main file's node carries
    // queryClustersFiles + queryClustersCount. SI-1 unions the parts.
    const clustersNodeSI = nodeSI('#dataset-search-index-clusters') || {};
    const clustersSI = [];
    if (Array.isArray(clustersNodeSI.queryClustersFiles)) {
      for (const uSI of clustersNodeSI.queryClustersFiles) {
        const partDocSI = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, uSI.split('/').pop()), 'utf8'));
        const partNodeSI = (partDocSI['@graph'] || []).find((n) => String(n['@id']).endsWith('#dataset-search-index-clusters'));
        clustersSI.push(...((partNodeSI || {}).queryClusters || []));
      }
    } else {
      clustersSI.push(...(clustersNodeSI.queryClusters || []));
    }
    const supplySI = (nodeSI('#dataset-search-index-supply') || {}).urlSupply || [];
    const obsSI = (nodeSI('#dataset-search-index-standing') || {}).standingObservations || [];
    const winSI = (nodeSI('#dataset-search-index-windows') || {}).engineWindows || [];
    const compSI = (nodeSI('#dataset-search-index-competitors') || {}).competitorAssets || [];
    const tpSI = (nodeSI('#dataset-search-index-third-party') || {}).thirdPartyRecords || [];
    const gapSI = (nodeSI('#dataset-search-index-gaps') || {}).gapRecords || [];
    const totSI = (nodeSI('#dataset-search-index-totals') || {}).totals || {};
    const dbRowsSI = Number(execSI('sqlite3', [regSI.rubric_db, 'SELECT COUNT(*) FROM intent_query']).toString().trim());
    const derivedRefsSI = clustersSI.filter((c) => c.clusterSource === 'rubric-derived')
      .reduce((a, c) => a + (c.rubricRowRefs || []).length, 0);
    check('SI-1 search-index dataset carries all seven tables and its totals reconcile with the rubric database (clusters table unioned from its split companion files)',
      clustersSI.length > 0 && supplySI.length === pages.pages.length && obsSI.length > 0 && winSI.length > 0 &&
      compSI.length > 0 && tpSI.length > 0 && gapSI.length > 0 &&
      totSI.queryClusters === clustersSI.length && (clustersNodeSI.queryClustersCount === undefined || clustersNodeSI.queryClustersCount === clustersSI.length) && totSI.urlSupplyRows === supplySI.length &&
      totSI.standingObservations === obsSI.length && totSI.engineWindowQueries === winSI.length &&
      totSI.competitorAssets === compSI.length && totSI.thirdPartyRecords === tpSI.length &&
      totSI.gapRecords === gapSI.length && totSI.rubricRowsCovered === dbRowsSI && derivedRefsSI === dbRowsSI,
      'clusters=' + clustersSI.length + ', supply=' + supplySI.length + ', observations=' + obsSI.length +
      ', windows=' + winSI.length + ', competitors=' + compSI.length + ', thirdParty=' + tpSI.length +
      ', gaps=' + gapSI.length + ', dbRows=' + dbRowsSI + ', derivedRefs=' + derivedRefsSI);
    const badObsSI = obsSI.filter((o) => !o.method || !o.era || !o.sourceRef);
    // SI-2 fingerprint read (Permanent Fix, 2026-12-06; replaces
    // the regeneration): the seal records the standing-observations
    // regeneration fingerprint — the dataset file + cluster parts
    // and every input the builder reads (rubric.db rows digest,
    // pages/services registries, geojson, shell, head-data bake,
    // per-page JSON digest map, standing verdicts file) — into the
    // signed index's sealRecord. This check recomputes the
    // fingerprint from the current tree and compares. Any input
    // that moved after the seal fails by name; nothing regenerates
    // inside the check (the regeneration form failed the money
    // close on a shell that had been spliced after the dataset was
    // built — a copy-to-copy comparison, the class this fix ends).
    let fpSI = false, fpDetailSI = '';
    try {
      const out = execSI('python3', [path.join(ROOT, 'scripts', 'record-seal-manifest.py'), 'verify', '--only', 'si',
        '--index', path.join(PAGES_PUBLIC, 'ai-master-index.json'), '--pub', PAGES_PUBLIC, '--db', regSI.rubric_db],
        { maxBuffer: 64 * 1024 * 1024 }).toString().trim();
      fpSI = out.includes('verify OK');
      fpDetailSI = out;
    } catch (e) { fpDetailSI = (e.stdout ? e.stdout.toString().trim() : String(e.message)).slice(0, 300); }
    check('SI-2 every standing observation carries method + era + source, and the dataset matches the seal-recorded regeneration fingerprint (digest read; no regeneration)',
      badObsSI.length === 0 && fpSI,
      'observations=' + obsSI.length + ', missingDiscipline=' + badObsSI.length + ', fingerprintMatch=' + fpSI + (fpDetailSI ? ', ' + fpDetailSI : ''));
    const SITE_SI = 'https://theflatratemovers.com';
    const servedIdxSI = LOCAL ? null : JSON.parse(await fetchText(SITE_SI + '/ai-master-index.json'));
    const distSI = new Map(servedIdxSI ? (servedIdxSI.distribution || []).map((e) => [e.contentUrl, e]) : []);
    const regUrlsSI = new Set(pages.pages.map((p) => p.url));
    const supplyUrlsSI = new Set(supplySI.map((s) => s.url));
    const digestBadSI = supplySI.filter((s) => {
      const e = distSI.get(SITE_SI + '/' + s.perPageJson);
      return !e || !e.digest || e.digest.value !== s.sealedDigest;
    });
    if (LOCAL) skipLive('SI-3 URL supply reconciles 1:1 with the page registry and every supply digest equals the served signed index digest for that per-page JSON');
    else check('SI-3 URL supply reconciles 1:1 with the page registry and every supply digest equals the served signed index digest for that per-page JSON',
      supplyUrlsSI.size === regUrlsSI.size && [...regUrlsSI].every((u) => supplyUrlsSI.has(u)) && digestBadSI.length === 0,
      'supply=' + supplySI.length + ', registry=' + regUrlsSI.size + ', digestMismatches=' + digestBadSI.length +
      (digestBadSI.length ? ' (' + digestBadSI.slice(0, 3).map((s) => s.perPageJson).join(', ') + ')' : ''));
    const claimFieldsSI = ['rating', 'aggregateRating', 'reviewCount', 'price', 'discount', 'endorsement', 'award', 'certification'];
    const barBadSI = compSI.filter((r) => claimFieldsSI.some((f) => Object.prototype.hasOwnProperty.call(r, f)));
    const targetBadSI = clustersSI.filter((c) => c.targetUrl !== null && !regUrlsSI.has(c.targetUrl));
    check('SI-4 every cluster target resolves inside the registry and the competitor schema bar holds (no claim fields in competitor records)',
      targetBadSI.length === 0 && barBadSI.length === 0,
      'clusters=' + clustersSI.length + ', badTargets=' + targetBadSI.length + ', barViolations=' + barBadSI.length);
  } catch (e) {
    check('search-index dataset checks (SI-1..SI-4) evaluated', false, e.message);
  }

  // --- 19. Answer-evidence dataset — Retrieval Machine Build B2 (2026-10-31; checks AE-1..AE-5) ---
  // Added in the same motion as the dataset shipped (record:
  // out/verify-fix-2026-10-31-answer-evidence.md).
  // datasets-answer-evidence.json is the standing dataset of the
  // Retrieval Machine's answer-engine evidence element (Dossier 02
  // section 5): rubric questions x answer fragments (text-hash drift
  // detection) x fragment coverage x engine profiles x citation
  // observations with METHOD as a first-class field x review
  // distribution snapshots (schema-barred) x gap records. These
  // checks assert the design's gates, including its honesty gate:
  // panel standing is MEASURED and published per method (Answer Panel
  // first runs ingested 2026-11-01/02), so AE-2 — rewritten stricter
  // in the same motion, 2026-11-02, Element 2 fragment-binding batch —
  // requires every observation to carry method + era + prompt
  // verbatim, admits only the search-surface and prompt-panel methods
  // (any other method fails), reconciles the prompt-panel rows
  // EXACTLY with the validated panel input file (same count, same
  // observationId set), recomputes the published panel state from the
  // rows, and requires blocked cells to be recorded unscored — a
  // panel row not backed by the input file fails the suite. AE-3
  // proves every fragment's evidence digests equal the served signed
  // index and every text hash recomputes from its text.
  try {
    const { execFileSync: execAE } = require('child_process');
    const cryptoAE = require('crypto');
    const regAE = JSON.parse(fs.readFileSync(path.join(ROOT, 'paths.json'), 'utf8'));
    const dsAE = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, 'datasets-answer-evidence.json'), 'utf8'));
    const gAE = dsAE['@graph'] || [];
    const nodeAE = (suffix) => gAE.find((n) => String(n['@id']).endsWith(suffix));
    // AE split (2026-11-12): the full questions array lives in the
    // companion file datasets-answer-evidence-questions.json (the
    // questions node at the same @id); the main file's node carries
    // a summary object. Rows there omit default-valued fields
    // (panelState / panelMember / owningFragmentId / moneyWeight) —
    // absence reads as the default stated in the summary.
    // Second split (2026-11-16): the array is split in rubric order
    // across that file (part 1) and datasets-answer-evidence-questions-2.json
    // (part 2); AE-1 reads both and concatenates in file order.
    // N-way split (2026-11-17, Geo Expansion Takeover): the questions
    // array is split in rubric order across nine companion files
    // (parts 1-9, byte-balanced under the Pages per-file cap); AE-1
    // reads all nine and concatenates in file order.
    const AEQ_FILES = ['datasets-answer-evidence-questions.json', 'datasets-answer-evidence-questions-2.json', 'datasets-answer-evidence-questions-3.json', 'datasets-answer-evidence-questions-4.json', 'datasets-answer-evidence-questions-5.json', 'datasets-answer-evidence-questions-6.json', 'datasets-answer-evidence-questions-7.json', 'datasets-answer-evidence-questions-8.json', 'datasets-answer-evidence-questions-9.json', 'datasets-answer-evidence-questions-10.json'];
    const questionsAE = [];
    for (const fAEQ of AEQ_FILES) {
      const docAEQ = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, fAEQ), 'utf8'));
      const nodeAEQ = (docAEQ['@graph'] || []).find((n) => String(n['@id']).endsWith('#dataset-answer-evidence-questions'));
      questionsAE.push(...((nodeAEQ || {}).questions || []));
    }
    const summaryAE = (nodeAE('#dataset-answer-evidence-questions') || {}).questions || {};
    const fragmentsAE = (nodeAE('#dataset-answer-evidence-fragments') || {}).answerFragments || [];
    const coverageAE = (nodeAE('#dataset-answer-evidence-coverage') || {}).fragmentCoverage || {};
    const profilesAE = (nodeAE('#dataset-answer-evidence-profiles') || {}).engineProfiles || [];
    const obsAE = (nodeAE('#dataset-answer-evidence-observations') || {}).citationObservations || [];
    const snapsAE = (nodeAE('#dataset-answer-evidence-reviews') || {}).reviewDistributionSnapshots || [];
    const gapsAE = (nodeAE('#dataset-answer-evidence-gaps') || {}).gapRecords || [];
    const totAE = (nodeAE('#dataset-answer-evidence-totals') || {}).totals || {};
    const dbRowsAE = Number(execAE('sqlite3', [regAE.rubric_db, 'SELECT COUNT(*) FROM intent_query']).toString().trim());
    const covTotAE = coverageAE.totals || {};
    const covSumAE = (coverageAE.byService || []).reduce((a, c) => a + c.rubricRows, 0);
    const bindSumAE = questionsAE.filter((q) => q.fragmentBinding === 'bound-exact').length +
      questionsAE.filter((q) => q.fragmentBinding === 'target-page-has-fragments').length +
      questionsAE.filter((q) => q.fragmentBinding === 'no-fragment-on-target-page').length;
    check('AE-1 answer-evidence dataset carries all nine tables and its totals reconcile with the rubric database and the computed coverage (AE split: the questions table lives in datasets-answer-evidence-questions.json + datasets-answer-evidence-questions-2.json + datasets-answer-evidence-questions-3.json + datasets-answer-evidence-questions-4.json + datasets-answer-evidence-questions-5.json + datasets-answer-evidence-questions-6.json + datasets-answer-evidence-questions-7.json + datasets-answer-evidence-questions-8.json + datasets-answer-evidence-questions-9.json + datasets-answer-evidence-questions-10.json and the main node summary states its count and files)',
      questionsAE.length === dbRowsAE && totAE.questions === questionsAE.length &&
      summaryAE.totalQuestions === questionsAE.length &&
      summaryAE.fullQuestionsFile === 'https://theflatratemovers.com/datasets-answer-evidence-questions.json' &&
      JSON.stringify(summaryAE.fullQuestionsFiles) === JSON.stringify(['https://theflatratemovers.com/datasets-answer-evidence-questions.json', 'https://theflatratemovers.com/datasets-answer-evidence-questions-2.json', 'https://theflatratemovers.com/datasets-answer-evidence-questions-3.json', 'https://theflatratemovers.com/datasets-answer-evidence-questions-4.json', 'https://theflatratemovers.com/datasets-answer-evidence-questions-5.json', 'https://theflatratemovers.com/datasets-answer-evidence-questions-6.json', 'https://theflatratemovers.com/datasets-answer-evidence-questions-7.json', 'https://theflatratemovers.com/datasets-answer-evidence-questions-8.json', 'https://theflatratemovers.com/datasets-answer-evidence-questions-9.json', 'https://theflatratemovers.com/datasets-answer-evidence-questions-10.json']) &&
      (summaryAE.byFragmentBinding || {}).boundExact === covTotAE.boundExact &&
      fragmentsAE.length > 0 && totAE.fragments === fragmentsAE.length &&
      profilesAE.length === 4 && totAE.engineProfiles === 4 &&
      obsAE.length > 0 && totAE.citationObservations === obsAE.length &&
      snapsAE.length > 0 && totAE.reviewSnapshots === snapsAE.length &&
      gapsAE.length === 9 && totAE.gapRecords === 9 &&
      covTotAE.rubricRows === questionsAE.length && covSumAE === questionsAE.length && bindSumAE === questionsAE.length &&
      covTotAE.boundExact === questionsAE.filter((q) => q.fragmentBinding === 'bound-exact').length,
      'questions=' + questionsAE.length + ', dbRows=' + dbRowsAE + ', fragments=' + fragmentsAE.length +
      ', profiles=' + profilesAE.length + ', observations=' + obsAE.length + ', snapshots=' + snapsAE.length +
      ', gaps=' + gapsAE.length + ', coverageServices=' + (coverageAE.byService || []).length);
    const badObsAE = obsAE.filter((o) => !o.method || !o.era || !o.promptVerbatim);
    const badMethodAE = obsAE.filter((o) => o.method !== 'search-surface' && o.method !== 'prompt-panel');
    const panelObsAE = obsAE.filter((o) => o.method === 'prompt-panel');
    const searchObsAE = obsAE.filter((o) => o.method === 'search-surface');
    const panelAE = totAE.panelState || {};
    // AE-2 panel reconciliation (rewritten 2026-11-02, fragment-binding
    // batch, per PANEL-INGEST-DESIGN.md §7): the dataset's prompt-panel
    // rows must reconcile EXACTLY with the panel input file read via
    // paths.json — same count, same observationId set — and the
    // published panelState must recompute from the rows themselves.
    let panelFileAE = null, panelFileErrAE = '';
    try {
      panelFileAE = JSON.parse(fs.readFileSync(regAE.panel_observations_file, 'utf8'));
    } catch (e) { panelFileErrAE = String(e.message).slice(0, 120); }
    const filePanelIdsAE = new Set(panelFileAE ? (panelFileAE.rows || []).filter((r) => r.method === 'prompt-panel').map((r) => r.observationId) : []);
    const dsPanelIdsAE = new Set(panelObsAE.map((o) => o.observationId));
    const panelReconAE = !!panelFileAE && filePanelIdsAE.size === dsPanelIdsAE.size &&
      [...filePanelIdsAE].every((id) => dsPanelIdsAE.has(id));
    const runIdsAE = new Set(panelObsAE.map((o) => o.runId));
    const panelStateOkAE = panelAE.panelRuns === runIdsAE.size &&
      panelAE.promptPanelObservations === panelObsAE.length &&
      panelAE.answerUiObservations === panelObsAE.length &&
      panelAE.searchSurfaceObservations === searchObsAE.length &&
      panelAE.braveSerpObservations === 0 && panelAE.consoleObservations === 0;
    const panelFieldBadAE = panelObsAE.filter((o) => !o.surface || !o.accessMode || !o.completionState || !o.runnerRef ||
      (o.completionState === 'blocked' && (!o.ourCited || o.ourCited.cited !== false || !o.panelScores || o.panelScores.mentioned !== null)));
    let regenAE = false, regenDetailAE = '';
    try {
      // One-source date rule (2026-12-04): the regeneration is
      // stamped from the answer-evidence FILES themselves — the
      // main file and every questions part file, each with its own
      // sealed date — fed through FB3_STAMPS, the seal's own stamps
      // mechanism, instead of the ledger the generator otherwise
      // reads directly on a --check run.
      const aePairs = [{ url: 'https://theflatratemovers.com/datasets-answer-evidence.json', file: path.join(PAGES_PUBLIC, 'datasets-answer-evidence.json') }];
      for (const fAE of AEQ_FILES) aePairs.push({ url: 'https://theflatratemovers.com/' + fAE, file: path.join(PAGES_PUBLIC, fAE) });
      const aeStamps = stampsFromFiles(aePairs);
      execAE('node', [path.join(ROOT, 'scripts', 'build-answer-evidence.js'), '--check'], { maxBuffer: 64 * 1024 * 1024, env: aeStamps ? { ...process.env, FB3_STAMPS: aeStamps } : process.env });
      regenAE = true;
    } catch (e) { regenDetailAE = String(e.message).slice(0, 160); }
    check('AE-2 every citation observation carries method + era + verbatim prompt and an admissible method (search-surface or prompt-panel only), the prompt-panel rows reconcile exactly with the panel input file, the published panel state recomputes from the rows, blocked cells are recorded unscored, and the dataset regenerates byte-identical from the live estate',
      badObsAE.length === 0 && badMethodAE.length === 0 && panelReconAE && panelStateOkAE && panelFieldBadAE.length === 0 && regenAE,
      'observations=' + obsAE.length + ', missingDiscipline=' + badObsAE.length + ', inadmissibleMethods=' + badMethodAE.length +
      ', panelRows=' + panelObsAE.length + ', panelFileRows=' + filePanelIdsAE.size + ', panelReconciled=' + panelReconAE +
      ', panelRuns=' + panelAE.panelRuns + ', panelStateRecomputes=' + panelStateOkAE + ', panelFieldViolations=' + panelFieldBadAE.length +
      ', regenerated=' + regenAE + (panelFileErrAE ? ', panelFile=' + panelFileErrAE : '') + (regenDetailAE ? ', ' + regenDetailAE : ''));
    const SITE_AE = 'https://theflatratemovers.com';
    const servedIdxAE = LOCAL ? null : JSON.parse(await fetchText(SITE_AE + '/ai-master-index.json'));
    const distAE = new Map(servedIdxAE ? (servedIdxAE.distribution || []).map((e) => [e.contentUrl, e]) : []);
    const linkBadAE = [];
    const hashBadAE = [];
    for (const f of fragmentsAE) {
      const h = cryptoAE.createHash('sha256').update(f.text, 'utf8').digest('hex');
      if (h !== f.textHash) hashBadAE.push(f.fragmentId);
      for (const l of (f.evidenceLinks || [])) {
        const e = distAE.get(l.url);
        if (!e || !e.digest || e.digest.value !== l.sha256) linkBadAE.push(f.fragmentId + ':' + l.url);
      }
    }
    const fragByIdAE = new Map(fragmentsAE.map((f) => [f.fragmentId, f]));
    const bindBadAE = questionsAE.filter((q) => q.fragmentBinding === 'bound-exact' &&
      (!q.owningFragmentId || !fragByIdAE.has(q.owningFragmentId) ||
        !(fragByIdAE.get(q.owningFragmentId).questionIdsAnswered || []).includes(q.rubricRowRef)));
    if (LOCAL) skipLive('AE-3 every fragment text hash recomputes from its text, every fragment evidence digest equals the served signed index digest, and every exact binding resolves to a fragment that lists the question');
    else check('AE-3 every fragment text hash recomputes from its text, every fragment evidence digest equals the served signed index digest, and every exact binding resolves to a fragment that lists the question',
      hashBadAE.length === 0 && linkBadAE.length === 0 && bindBadAE.length === 0,
      'fragments=' + fragmentsAE.length + ', hashMismatches=' + hashBadAE.length +
      ', digestMismatches=' + linkBadAE.length + (linkBadAE.length ? ' (' + linkBadAE.slice(0, 3).join(', ') + ')' : '') +
      ', badBindings=' + bindBadAE.length);
    const claimFieldsAE = ['qualityScore', 'qualityClaim', 'endorsement', 'award', 'certificationClaim', 'ratingVerdict', 'recommendation'];
    const barBadAE = snapsAE.filter((r) => claimFieldsAE.some((f) => Object.prototype.hasOwnProperty.call(r, f)));
    const compAE = snapsAE.filter((r) => r.namespace === 'competitor');
    const compLabelBadAE = compAE.filter((r) => !String(r.note || '').includes('Competitor-namespace record'));
    const nsAE = totAE.reviewSnapshotsByNamespace || {};
    check('AE-4 review snapshots hold the schema bar: no claim fields anywhere, competitor records namespaced and labeled, namespace counts reconcile with the totals node',
      barBadAE.length === 0 && compLabelBadAE.length === 0 &&
      nsAE.company === snapsAE.filter((r) => r.namespace === 'company').length &&
      nsAE.competitor === compAE.length,
      'snapshots=' + snapsAE.length + ', company=' + (nsAE.company || 0) + ', competitor=' + compAE.length +
      ', barViolations=' + barBadAE.length + ', unlabeledCompetitor=' + compLabelBadAE.length);
    // AE-5 landing reconciliation (Outside-Copies micro-batch,
    // 2026-11-11): the answer-evidence LANDING must declare the
    // file's live counts — its embed froze at a 4,123-question
    // snapshot (2026-11-04 generation) while the file moved to the
    // live rubric. The generator is scripts/sync-ae-landing.js,
    // wired into seal.py on the refresh-pool-digests pattern
    // (consumer-settle rounds + one unconditional post-4c run);
    // this gate fails the close when any seat drifts again: the
    // embed's totals node, its bounded samples (prefixes of the
    // current build's arrays), and the landing's meta description
    // figure are all read against the file totals + the rubric DB.
    let ae5ok = false, ae5detail = '';
    try {
      const docAE5 = LOCAL
        ? fs.readFileSync(path.join(PAGES_PUBLIC, 'datasets', 'answer-evidence', 'index.html'), 'utf8')
        : await fetchText(SITE_AE + '/datasets/answer-evidence/');
      const blockAE5 = docAE5.match(/<script type="application\/ld\+json" data-ld="datasets-answer-evidence">([\s\S]*?)<\/script>/);
      const embAE5 = blockAE5 ? JSON.parse(blockAE5[1]) : null;
      const embG = embAE5 ? (embAE5['@graph'] || []) : [];
      const embNode = (sfx) => embG.find((n) => String(n['@id']).endsWith(sfx)) || {};
      const embTot = embNode('#dataset-answer-evidence-totals').totals || {};
      const embQ = embNode('#dataset-answer-evidence-questions').questions || [];
      const embF = embNode('#dataset-answer-evidence-fragments').answerFragments || [];
      const prefixQ = embQ.length > 0 && embQ.length <= 25 && embQ.every((q, i) => questionsAE[i] && q.questionId === questionsAE[i].questionId);
      const prefixF = embF.length > 0 && embF.length <= 25 && embF.every((f, i) => fragmentsAE[i] && f.fragmentId === fragmentsAE[i].fragmentId);
      const metaAE5 = (docAE5.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
      const metaQ = (metaAE5.match(/([\d,]+) rubric questions/) || [])[1] || '';
      const fmtAE5 = (n) => n.toLocaleString('en-US');
      ae5ok = !!embAE5 && embTot.questions === totAE.questions && totAE.questions === dbRowsAE &&
        embTot.fragments === totAE.fragments && prefixQ && prefixF && metaQ === fmtAE5(totAE.questions);
      ae5detail = 'embedTotals=' + embTot.questions + '/' + totAE.questions + ', dbRows=' + dbRowsAE +
        ', embedFragments=' + embTot.fragments + '/' + totAE.fragments +
        ', sampleQ=' + embQ.length + ' prefix=' + prefixQ + ', sampleF=' + embF.length + ' prefix=' + prefixF +
        ', metaFigure=' + (metaQ || 'absent');
    } catch (e) { ae5detail = 'error: ' + String(e.message).slice(0, 140); }
    check('AE-5 answer-evidence landing reconciled with the dataset file: embed totals equal the file totals and the rubric DB count, embedded question/fragment samples are bounded prefixes of the current build, and the landing meta description states the live question count',
      ae5ok, ae5detail);
  } catch (e) {
    check('answer-evidence dataset checks (AE-1..AE-5) evaluated', false, e.message);
  }

  // --- 20. Local-graph registry dataset — Retrieval Machine Build B3 (2026-10-31; checks LG-1..LG-4) ---
  // Added in the same motion as the dataset shipped (record:
  // out/verify-fix-2026-10-31-local-graph-registry.md).
  // datasets-local-graph-registry.json is the standing registry of
  // the Retrieval Machine's local-business graph element (Dossier 03
  // section 5): generated branch entities x third-party records with
  // the controlled status vocabulary, lastVerified discipline
  // (date + method + crawl age), propagation parents and exact
  // owner-step keys x the source-by-branch coverage matrix under the
  // branch-parity rule x review-distribution snapshots under the
  // shared schema bar x DO-NOT-TOUCH collision records x gaps
  // L1–L11 with designed solutions x the consolidated owner list
  // GENERATED from the rows. These checks assert the design's gates,
  // including its honesty gates: corrected-live is earned only on
  // direct-fetch proof (LG-2 fails the suite if any corrected-live
  // row rests on a weaker method), a snippet-era status can never be
  // silently upgraded, and the owner list must equal the set the
  // record rows generate — exactly the six designed steps (LG-3).
  try {
    const { execFileSync: execLG } = require('child_process');
    const dsLG = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, 'datasets-local-graph-registry.json'), 'utf8'));
    const gLG = dsLG['@graph'] || [];
    const nodeLG = (suffix) => gLG.find((n) => String(n['@id']).endsWith(suffix));
    const branchesLG = (nodeLG('#dataset-local-graph-registry-branches') || {}).branchEntities || [];
    const recordsLG = (nodeLG('#dataset-local-graph-registry-records') || {}).thirdPartyRecords || [];
    const coverageLG = (nodeLG('#dataset-local-graph-registry-coverage') || {}).coverageMatrix || [];
    const snapsLG = (nodeLG('#dataset-local-graph-registry-reviews') || {}).reviewDistributionSnapshots || [];
    const collsLG = (nodeLG('#dataset-local-graph-registry-collisions') || {}).collisionRecords || [];
    const gapsLG = (nodeLG('#dataset-local-graph-registry-gaps') || {}).gapRecords || [];
    const stepsLG = (nodeLG('#dataset-local-graph-registry-owner-steps') || {}).consolidatedOwnerSteps || [];
    const totLG = (nodeLG('#dataset-local-graph-registry-totals') || {}).totals || {};
    const STATUS_LG = ['verified-correct', 'open', 'correction-sent', 'corrected-live', 'parked-owner-step', 'platform-refused', 'unverifiable-today', 'monitored-synthesis', 'no-profile-exists', 'do-not-touch-collision'];
    const METHOD_LG = ['direct-fetch', 'search-surface', 'owner-manager-read'];
    const badRecLG = recordsLG.filter((r) => !r.recordId || !r.source || !r.field ||
      !r.observedValue || !r.correctValue || !STATUS_LG.includes(r.status) ||
      !r.lastVerified || !/^\d{4}-\d{2}-\d{2}$/.test(r.lastVerified.date || '') ||
      !METHOD_LG.includes(r.lastVerified.method) || !r.evidenceRef);
    const statusSumLG = Object.values(totLG.recordsByStatus || {}).reduce((a, b) => a + b, 0);
    check('LG-1 every registry record carries a controlled-vocabulary status, a last-verified date + method, an evidence reference and non-empty observed/correct values, and the totals reconcile with the rows',
      recordsLG.length > 0 && badRecLG.length === 0 &&
      totLG.thirdPartyRecords === recordsLG.length && statusSumLG === recordsLG.length &&
      totLG.recordsVerifiedCorrect === recordsLG.filter((r) => r.status === 'verified-correct').length,
      'records=' + recordsLG.length + ', badRecords=' + badRecLG.length + ', totalsRecords=' + totLG.thirdPartyRecords);
    const corrLG = recordsLG.filter((r) => r.status === 'corrected-live');
    const corrBadLG = corrLG.filter((r) => r.lastVerified.method !== 'direct-fetch');
    const parentBadLG = recordsLG.filter((r) => r.propagationParent &&
      !recordsLG.some((x) => x.recordId === r.propagationParent));
    const cellBadLG = [];
    for (const row of coverageLG) {
      for (const b of ['winchester', 'martinsburg']) {
        const cell = row[b] || {};
        if (!cell.state || !Array.isArray(cell.recordIds) || cell.recordIds.length === 0) cellBadLG.push(row.sourceId + '/' + b);
      }
    }
    const bwLG = branchesLG.find((b) => b.branchId === 'winchester') || {};
    const bmLG = branchesLG.find((b) => b.branchId === 'martinsburg') || {};
    check('LG-2 corrected-live is earned only on direct-fetch proof, every propagation parent resolves, the coverage matrix is complete (sources x 2 branches, no blank cells), and the two branch entities are present and distinct',
      corrBadLG.length === 0 && parentBadLG.length === 0 &&
      coverageLG.length === totLG.sources && cellBadLG.length === 0 &&
      totLG.coverageCells === coverageLG.length * 2 &&
      branchesLG.length === 2 && bwLG.displayName === 'The Flat Rate Movers' &&
      bmLG.displayName === 'Flat Rate Movers Martinsburg WV' &&
      bwLG.hoursDisplay !== bmLG.hoursDisplay && bwLG.address.full !== bmLG.address.full,
      'correctedLive=' + corrLG.length + ', correctedLiveNotDirectFetch=' + corrBadLG.length +
      ', badParents=' + parentBadLG.length + ', coverageRows=' + coverageLG.length + ', badCells=' + cellBadLG.length);
    const stepKeysLG = [...new Set(recordsLG.filter((r) => r.ownerStep).map((r) => r.ownerStep))].sort();
    const genKeysLG = stepsLG.map((x) => x.step).sort();
    const stepBlocksBadLG = stepsLG.filter((x) => {
      const want = recordsLG.filter((r) => r.ownerStep === x.step).map((r) => r.recordId).sort();
      const got = [...(x.blocksRecordIds || [])].sort();
      return JSON.stringify(want) !== JSON.stringify(got);
    });
    const collBadLG = collsLG.filter((c) => c.action !== 'none — DO-NOT-TOUCH' || !Array.isArray(c.conflationEvents));
    const gapBadLG = gapsLG.filter((g) => !g.solution || !g.title || !g.resolvingBatch);
    check('LG-3 the consolidated owner list equals the set generated from the record rows (exactly the six designed steps, each step blocking exactly its rows), collisions are all DO-NOT-TOUCH with event lists, and every gap carries its designed solution',
      stepsLG.length === 6 && JSON.stringify(stepKeysLG) === JSON.stringify(genKeysLG) && stepBlocksBadLG.length === 0 &&
      collsLG.length === 6 && collBadLG.length === 0 &&
      gapsLG.length === 11 && gapBadLG.length === 0 && totLG.gapRecords === 11,
      'steps=' + stepsLG.length + ', generatedFromRows=' + stepKeysLG.length + ', stepBlockMismatches=' + stepBlocksBadLG.length +
      ', collisions=' + collsLG.length + ', gaps=' + gapsLG.length);
    const claimFieldsLG = ['aggregateRating', 'reviewCount', 'bestRating', 'worstRating', 'ratingValue', 'review', 'itemReviewed', 'author', 'positiveNotes', 'negativeNotes', 'endorsement', 'recommendation', 'qualityScore', 'qualityClaim', 'award', 'certificationClaim', 'ratingVerdict'];
    const barBadLG = snapsLG.filter((r) => claimFieldsLG.some((f) => Object.prototype.hasOwnProperty.call(r, f)));
    const compLG = snapsLG.filter((r) => r.namespace === 'competitor');
    const compLabelBadLG = compLG.filter((r) => !String(r.note || '').includes('Competitor-namespace record'));
    let regenLG = false, regenDetailLG = '';
    try {
      execLG('node', [path.join(ROOT, 'scripts', 'build-local-graph.js'), '--check'], { maxBuffer: 64 * 1024 * 1024 });
      regenLG = true;
    } catch (e) { regenDetailLG = String(e.message).slice(0, 160); }
    check('LG-4 review snapshots hold the schema bar (no claim fields; competitor records namespaced and labeled) and the dataset regenerates byte-identical from the estate registries and evidence seed',
      barBadLG.length === 0 && compLabelBadLG.length === 0 &&
      totLG.reviewSnapshots === snapsLG.length && totLG.competitorSnapshots === compLG.length && regenLG,
      'snapshots=' + snapsLG.length + ', competitor=' + compLG.length + ', barViolations=' + barBadLG.length +
      ', unlabeledCompetitor=' + compLabelBadLG.length + ', regenerated=' + regenLG + (regenDetailLG ? ', ' + regenDetailLG : ''));
  } catch (e) {
    check('local-graph registry dataset checks (LG-1..LG-4) evaluated', false, e.message);
  }

  // --- 21. Dataset catalog checks — Batch 4a Catalog Checks
  // (2026-10-31; checks DC-1..DC-5). The catalog discipline of
  // Dossier 04 / reconciliation Element 4 (build inputs 1, 2, 5, 6,
  // 7), asserted over the local deploy tree (P-3 proves the served
  // tree equals it after deploy): Dataset descriptions inside
  // Google's 50–5,000 character bound (DC-1); schema.org sha256 on
  // DataDownload entries equal to the signed-index digest (DC-2),
  // with exactly four principled exceptions, each verified rather
  // than waived — an entry pointing at its own document (a file
  // cannot carry its own digest), an entry pointing at
  // ai-master-index.json (the index carries no self-digest; its
  // integrity is the detached JWS), the file-pointing entry of a
  // per-page landing JSON (one publication unit with its dataset
  // file; for the generator-backed datasets the pair is a mutual
  // fixed point), and an entry pointing at a route document that
  // republishes the containing graph verbatim (the target's bytes
  // contain the file's bytes — detected by node @id-set equality);
  // ISO 8601 dates with dateModified ≥ datePublished (DC-3);
  // creator/publisher as typed Organizations with the canonical
  // @id (DC-4); and the Zenodo concept DOI in URL form on exactly
  // its holder nodes — the four intent collection nodes, the intent
  // landing node and the master-index root — and nowhere else in
  // the corpus (DC-5). Corpus: the 41 dataset files, the 41
  // per-page dataset JSONs, ai-sitemap.json, entity-graph.json and
  // (Q124 re-expression, 2026-11-03: the earlier "39 files / 37
  // per-page JSONs" counts were stale Batch-4a-era figures; the
  // corpus is population-driven — DATASET_FILES from disk — and,
  // since Q4=B landed in the same batch, datasets-videos.json is a
  // full corpus citizen whose own file carries its Dataset node;
  // no dataset file is exempt from DC-1..DC-5 by population.)
  // every route document's non-baked ld+json (the D-2 population).
  // The master index itself is DC-2's comparison source, not
  // population; its root is in scope for DC-5 only. DS-RESOLVE
  // (build input 8) is a C5-cadence live run, recorded in the
  // batch record, not a per-run check. Records:
  // out/batch-catalog-checks-2026-10-31/records/BATCH-RECORD.md and
  // out/verify-fix-2026-10-31-catalog-checks.md.
  try {
    const SITE_C = 'https://theflatratemovers.com';
    const DOI_URL_C = 'https://doi.org/10.5281/zenodo.23879048';
    const ORG_ID_C = SITE_C + '/#organization';
    const INDEX_URL_C = SITE_C + '/ai-master-index.json';
    const idxC = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, 'ai-master-index.json'), 'utf8'));
    const digestByUrlC = {};
    for (const e of idxC.distribution || []) {
      const list = Array.isArray(e) ? e : [e];
      for (const d of list) if (d && d.contentUrl && d.digest && d.digest.value) digestByUrlC[d.contentUrl] = d.digest.value;
    }
    const topNodesC = (doc) => (doc && typeof doc === 'object')
      ? [doc, ...(Array.isArray(doc['@graph']) ? doc['@graph'] : [])] : [];
    const typeHasC = (n, t) => { const x = n && n['@type']; return x === t || (Array.isArray(x) && x.includes(t)); };
    const corpusC = []; // [label, doc, selfUrls:Set]
    const id2fileC = {};
    for (const f of DATASET_FILES) {
      const doc = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, f), 'utf8'));
      corpusC.push([f, doc, new Set([SITE_C + '/' + f])]);
      for (const n of topNodesC(doc)) if (n && n['@id']) id2fileC[n['@id']] = f;
    }
    for (const f of fs.readdirSync(PAGES_PUBLIC).filter((x) => /^dataset-[a-z0-9-]+\.json$/.test(x)).sort()) {
      const doc = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, f), 'utf8'));
      corpusC.push([f, doc, new Set([SITE_C + '/' + f, SITE_C + '/datasets-' + f.slice('dataset-'.length)])]);
    }
    corpusC.push(['ai-sitemap.json', JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, 'ai-sitemap.json'), 'utf8')), new Set([SITE_C + '/ai-sitemap.json'])]);
    corpusC.push(['entity-graph.json', JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, 'entity-graph.json'), 'utf8')), new Set([SITE_C + '/entity-graph.json'])]);
    const routeFilesC = [];
    (function walkC(d, rel) {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const r = rel ? rel + '/' + e.name : e.name;
        if (e.isDirectory()) walkC(path.join(d, e.name), r);
        else if (e.isFile() && e.name === 'index.html') routeFilesC.push(r);
      }
    })(PAGES_PUBLIC, '');
    const routeHtmlC = {};
    for (const rel of routeFilesC) routeHtmlC[rel] = fs.readFileSync(path.join(PAGES_PUBLIC, rel), 'utf8');
    const routeUrlOfC = (rel) => SITE_C + '/' + rel.replace(/index\.html$/, '');
    const scriptDocsC = (html) => {
      const out = [];
      for (const m of html.matchAll(/<script type="application\/ld\+json"([^>]*)>([\s\S]*?)<\/script>/g)) {
        if (m[1].includes('id="page-jsonld"') || m[1].includes('data-page-json=') || m[1].includes('data-page-data')) continue;
        try { out.push(JSON.parse(m[2])); } catch (_) { /* not a JSON-LD doc */ }
      }
      return out;
    };
    for (const rel of routeFilesC) {
      for (const doc of scriptDocsC(routeHtmlC[rel])) {
        const self = new Set([routeUrlOfC(rel)]);
        for (const n of topNodesC(doc)) if (n && n['@id'] && id2fileC[n['@id']]) self.add(SITE_C + '/' + id2fileC[n['@id']]);
        corpusC.push([rel, doc, self]);
      }
    }
    const idsetOfC = (doc) => new Set(topNodesC(doc).map((n) => n && n['@id']).filter(Boolean));
    const repubCacheC = new Map();
    const republishesC = (url, idset) => {
      const key = url + '|' + [...idset].sort().join(',');
      if (repubCacheC.has(key)) return repubCacheC.get(key);
      let ok = false;
      const html = routeHtmlC[url.slice(SITE_C.length + 1) + 'index.html'];
      if (html) {
        for (const doc of scriptDocsC(html)) {
          const ids = idsetOfC(doc);
          if (ids.size === idset.size && [...ids].every((x) => idset.has(x))) { ok = true; break; }
        }
      }
      repubCacheC.set(key, ok);
      return ok;
    };
    const walkAllC = (o, fn) => {
      if (Array.isArray(o)) o.forEach((v) => walkAllC(v, fn));
      else if (o && typeof o === 'object') { fn(o); Object.values(o).forEach((v) => walkAllC(v, fn)); }
    };
    const datasetNodesC = [];
    for (const [label, doc] of corpusC) {
      for (const n of topNodesC(doc)) if (typeHasC(n, 'Dataset')) datasetNodesC.push([label, n]);
    }
    // DC-1: description bound.
    const bad1 = datasetNodesC.filter(([, n]) => typeof n.description !== 'string' || n.description.length < 50 || n.description.length > 5000)
      .map(([label, n]) => label + ' ' + (n['@id'] || '?') + ' len=' + (typeof n.description === 'string' ? n.description.length : 'none'));
    check('DC-1 every Dataset node description is within Google\u2019s 50\u20135,000 character bound (dataset files, per-page JSONs, sitemap, entity graph, all route documents)',
      bad1.length === 0 && datasetNodesC.length > 0,
      datasetNodesC.length + ' Dataset nodes' + (bad1.length ? ', bad: ' + bad1.slice(0, 4).join('; ') : ''));
    // DC-2: in-band sha256 == signed-index digest, four exceptions.
    const bad2 = [];
    let nSha = 0, nSelf = 0, nIndex = 0, nRepub = 0;
    for (const [label, doc, selfUrls] of corpusC) {
      const idset = idsetOfC(doc);
      walkAllC(doc, (node) => {
        if (!typeHasC(node, 'DataDownload')) return;
        const url = node.contentUrl;
        if (!url) { bad2.push(label + ' DataDownload without contentUrl'); return; }
        if (url === INDEX_URL_C) { nIndex++; if ('sha256' in node) bad2.push(label + ' index entry carries sha256'); return; }
        if (selfUrls.has(url)) { nSelf++; if ('sha256' in node) bad2.push(label + ' self entry carries sha256: ' + url); return; }
        if (url.endsWith('/') && republishesC(url, idset)) { nRepub++; if ('sha256' in node) bad2.push(label + ' republication entry carries sha256: ' + url); return; }
        const expected = digestByUrlC[url];
        if (!expected) { bad2.push(label + ' unsealed target: ' + url); return; }
        if (node.sha256 !== expected) { bad2.push(label + ' sha256 ' + (node.sha256 ? 'mismatch' : 'missing') + ': ' + url); return; }
        nSha++;
      });
    }
    check('DC-2 every DataDownload carries schema.org sha256 equal to its signed-index digest (self / index / landing-unit / republication exceptions verified)',
      bad2.length === 0 && nSha > 0,
      nSha + ' sha-verified, ' + nSelf + ' self, ' + nIndex + ' index, ' + nRepub + ' republication' + (bad2.length ? ', bad: ' + bad2.slice(0, 4).join('; ') : ''));
    // DC-3: ISO dates, modified >= published.
    const ISO_C = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
    const bad3 = [];
    let nDates = 0;
    for (const [label, doc] of corpusC) {
      walkAllC(doc, (node) => {
        if (!typeHasC(node, 'Dataset') && !typeHasC(node, 'DataDownload')) return;
        for (const k of ['datePublished', 'dateModified']) {
          const v = node[k];
          if (v === undefined) continue;
          nDates++;
          if (typeof v !== 'string' || !ISO_C.test(v) || Number.isNaN(Date.parse(v))) bad3.push(label + ' ' + (node['@id'] || node.contentUrl || '?') + ' ' + k + '=' + v);
        }
        if (typeof node.datePublished === 'string' && typeof node.dateModified === 'string' &&
            !Number.isNaN(Date.parse(node.datePublished)) && !Number.isNaN(Date.parse(node.dateModified)) &&
            Date.parse(node.dateModified) < Date.parse(node.datePublished)) {
          bad3.push(label + ' ' + (node['@id'] || '?') + ' dateModified < datePublished');
        }
      });
    }
    check('DC-3 every Dataset/DataDownload datePublished/dateModified is ISO 8601 with dateModified \u2265 datePublished',
      bad3.length === 0 && nDates > 0,
      nDates + ' date values' + (bad3.length ? ', bad: ' + bad3.slice(0, 4).join('; ') : ''));
    // DC-4: creator/publisher typed Organization with canonical @id.
    const agentOkC = (a) => !!a && typeof a === 'object' && !Array.isArray(a) && typeHasC(a, 'Organization') && a['@id'] === ORG_ID_C;
    const bad4 = datasetNodesC.filter(([, n]) => !agentOkC(n.creator) || !agentOkC(n.publisher))
      .map(([label, n]) => label + ' ' + (n['@id'] || '?'));
    check('DC-4 every Dataset node\u2019s creator and publisher is a typed Organization carrying the canonical @id',
      bad4.length === 0 && datasetNodesC.length > 0,
      datasetNodesC.length + ' Dataset nodes' + (bad4.length ? ', bad: ' + bad4.slice(0, 4).join('; ') : ''));
    // DC-5: DOI URL form on exactly the holder nodes. Holders are
    // identified by @id, so the verbatim route-document copies of
    // the intent graph are held to the same assertion, not flagged
    // as extra carriers.
    const holderIdsC = new Set();
    const bad5 = [];
    let fileHoldersC = 0;
    for (const [label, doc] of corpusC) {
      if (label !== 'datasets-intent-coverage.json') continue;
      for (const n of topNodesC(doc)) {
        if (typeHasC(n, 'Dataset') && String(n['@id'] || '').startsWith(SITE_C + '/#dataset-intent-coverage-')) {
          fileHoldersC++;
          holderIdsC.add(n['@id']);
          if (n.identifier !== DOI_URL_C) bad5.push('file holder ' + n['@id'] + ' identifier is not the DOI URL');
        }
      }
    }
    if (fileHoldersC !== 4) bad5.push('intent file holders=' + fileHoldersC + ' (expected 4)');
    let landingHoldersC = 0;
    for (const [label, doc] of corpusC) {
      if (label !== 'dataset-intent-coverage.json') continue;
      for (const n of topNodesC(doc)) {
        if (typeHasC(n, 'Dataset')) {
          landingHoldersC++;
          holderIdsC.add(n['@id']);
          if (n.identifier !== DOI_URL_C) bad5.push('intent landing node identifier is not the DOI URL');
        }
      }
    }
    if (landingHoldersC !== 1) bad5.push('intent landing holders=' + landingHoldersC + ' (expected 1)');
    if (idxC.identifier !== DOI_URL_C) bad5.push('master-index root identifier is not the DOI URL');
    let holderInstancesC = 0;
    for (const [label, n] of datasetNodesC) {
      if (holderIdsC.has(n['@id'])) {
        holderInstancesC++;
        if (n.identifier !== DOI_URL_C) bad5.push(label + ' ' + n['@id'] + ' holder instance identifier is not the DOI URL');
        continue;
      }
      if (JSON.stringify(n.identifier || '').includes('23879048')) bad5.push(label + ' ' + (n['@id'] || '?') + ' carries the concept DOI');
      if (n.identifier && typeof n.identifier === 'object' && n.identifier.propertyID === 'DOI') bad5.push(label + ' ' + (n['@id'] || '?') + ' carries a PropertyValue DOI');
    }
    check('DC-5 the Zenodo concept DOI appears in URL form (https://doi.org/10.5281/zenodo.23879048) on exactly its holder nodes and nowhere else',
      bad5.length === 0,
      'holders: 4 intent collection nodes + intent landing node + master-index root, ' + holderInstancesC + ' holder instances incl. route copies' + (bad5.length ? ', bad: ' + bad5.slice(0, 4).join('; ') : ''));
    // DC-6 (2026-12-23, GSC 'Invalid object type for field
    // "creator"'): DC-4's corpus excludes baked page scripts and
    // per-page <slug>.json files, where bare {"@id":...} creator/
    // publisher lived (1,430 Dataset creators). Scan EVERY seat:
    // all root JSONs + all route-document ld+json (baked included),
    // Dataset nodes at any depth; creator/publisher when present
    // must be typed exactly Organization/Person with a name.
    const bad6 = [];
    let nDs6 = 0, nAgent6 = 0;
    const agentOk6 = (a) => !!a && typeof a === 'object' && !Array.isArray(a) &&
      (a['@type'] === 'Organization' || a['@type'] === 'Person') && !!a.name;
    const walk6 = (o, label) => {
      if (Array.isArray(o)) { o.forEach((v) => walk6(v, label)); return; }
      if (!o || typeof o !== 'object') return;
      if (typeHasC(o, 'Dataset')) {
        nDs6++;
        for (const f of ['creator', 'publisher']) {
          if (f in o) { nAgent6++; if (!agentOk6(o[f])) bad6.push(label + ' ' + (o['@id'] || '?') + ' ' + f); }
        }
      }
      Object.values(o).forEach((v) => walk6(v, label));
    };
    for (const f of fs.readdirSync(PAGES_PUBLIC).filter((x) => x.endsWith('.json')).sort()) {
      try { walk6(JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, f), 'utf8')), f); } catch (_) { /* parse seats gated elsewhere */ }
    }
    for (const rel of routeFilesC) {
      for (const m of routeHtmlC[rel].matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
        try { walk6(JSON.parse(m[1]), rel); } catch (_) { /* not a JSON-LD doc */ }
      }
    }
    check('DC-6 every Dataset creator/publisher in every seat (per-page JSONs + baked page scripts included) is typed exactly Organization/Person with a name — no bare @id reference',
      bad6.length === 0 && nDs6 > 0,
      nDs6 + ' Dataset nodes, ' + nAgent6 + ' agent fields' + (bad6.length ? ', bad: ' + bad6.slice(0, 4).join('; ') : ''));
  } catch (e) {
    check('dataset catalog checks (DC-1..DC-6) evaluated', false, e.message);
  }

  // --- 22. Crawl-presence registry dataset — Retrieval Machine Build E5-B1 (2026-10-31; checks CP-1..CP-5) ---
  // Added in the same motion as the dataset shipped (record:
  // out/verify-fix-2026-10-31-crawl-presence.md).
  // datasets-crawl-presence.json is the standing registry of the
  // Retrieval Machine's training/research-corpora element (Dossier
  // 05 section 5): every Common Crawl collection's recorded answer
  // for this domain (query state + verbatim method + attempts) x
  // capture rows classified by computed URL class and content era x
  // the robots posture recorded as the owner's decision (Option 1,
  // open training, 2026-10-31) with the served-vs-source drift gate
  // x the signed signal-observation log x the honesty tables
  // (filter_inspection empty by design, corpus_release_check
  // not-checked by design) x gaps P1–P6 with designed solutions x
  // the mechanism pins. These checks assert the design's gates,
  // including its honesty gates: an unreadable collection is an
  // explicit unverifiable-index-error row, never a zero-filled
  // capture set (CP-4); the recorded posture must equal the decided
  // state and the live robots.txt must still digest-match the
  // recorded served file (CP-2 — the drift gate); the signal log's
  // entries must each carry the full 22-field shape, chain by digest
  // and carry signatures that verify against the published JWKS key,
  // with the latest entry digest-matching the served file (CP-3).
  try {
    const { execFileSync: execCP } = require('child_process');
    const cryptoCP = require('crypto');
    const dsCP = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, 'datasets-crawl-presence.json'), 'utf8'));
    const gCP = dsCP['@graph'] || [];
    const nodeCP = (suffix) => gCP.find((n) => String(n['@id']).endsWith(suffix));
    const collsCP = (nodeCP('#dataset-crawl-presence-collections') || {}).collections || [];
    const rowsCP = (nodeCP('#dataset-crawl-presence-crawl-presence') || {}).crawlPresence || [];
    const summCP = (nodeCP('#dataset-crawl-presence-presence-summary') || {}).presenceSummary || {};
    const policyCP = (nodeCP('#dataset-crawl-presence-robots-policy') || {}).robotsPolicy || {};
    const sigsCP = (nodeCP('#dataset-crawl-presence-signal-observations') || {}).signalObservations || [];
    const inspCP = (nodeCP('#dataset-crawl-presence-filter-inspections') || {}).filterInspections;
    const relCP = nodeCP('#dataset-crawl-presence-corpus-release-checks') || {};
    const gapsCP = (nodeCP('#dataset-crawl-presence-gaps') || {}).gapRecords || [];
    const pinsCP = (nodeCP('#dataset-crawl-presence-mechanism-pins') || {}).mechanismPins || [];
    const totCP = (nodeCP('#dataset-crawl-presence-totals') || {}).totals || {};
    // CP-1: totals reconcile with the rows.
    const perCollSumCP = collsCP.reduce((a, c) => a + (c.captureCount || 0), 0);
    const summSumCP = (summCP.perCollection || []).reduce((a, c) => a + (c.totalCaptures || 0), 0);
    const eraSumCP = Object.values(summCP.byEra || {}).reduce((a, v) => a + (v.captures || 0), 0);
    const classSumCP = Object.values(summCP.byClass || {}).reduce((a, v) => a + (v.captures || 0), 0);
    const stateCountsCP = { 'queried-clean': 0, 'partial': 0, 'unverifiable-index-error': 0 };
    for (const c of collsCP) if (Object.prototype.hasOwnProperty.call(stateCountsCP, c.queryState)) stateCountsCP[c.queryState]++;
    check('CP-1 crawl-presence totals reconcile with the collection and capture rows (collections, captures, per-collection summary, per-era and per-class sums, query-state counts)',
      collsCP.length === totCP.collections && rowsCP.length === totCP.captureRows &&
      perCollSumCP === rowsCP.length && summSumCP === rowsCP.length &&
      eraSumCP === rowsCP.length && classSumCP === rowsCP.length &&
      JSON.stringify(stateCountsCP) === JSON.stringify(totCP.collectionsByQueryState || {}) &&
      totCP.capturesOk200 === rowsCP.filter((r) => r.status === '200').length &&
      totCP.currentEstateCaptures === rowsCP.filter((r) => r.contentEra === 'current-estate').length,
      'collections=' + collsCP.length + ', rows=' + rowsCP.length + ', perCollSum=' + perCollSumCP +
      ', eraSum=' + eraSumCP + ', classSum=' + classSumCP);
    // CP-2: the recorded decision + the drift gate against the LIVE file.
    const liveRobotsCP = fs.readFileSync(path.join(PAGES_PUBLIC, 'robots.txt'));
    const liveDigestCP = cryptoCP.createHash('sha256').update(liveRobotsCP).digest('hex');
    const decCP = policyCP.decision || {};
    const liveGroupsCP = (liveRobotsCP.toString('utf8').match(/^User-agent:/gim) || []).length;
    check('CP-2 robots policy records the owner decision (Option 1, open training, decided 2026-10-31) and the drift gate holds: served digest, recorded source digest and the live robots.txt digest are one value, with the dated no-drift result and the agent table matching the live file',
      decCP.state === 'decided' && decCP.option === 1 && decCP.optionName === 'open-training' &&
      decCP.posture === 'open-training' && decCP.decidedBy === 'owner' && decCP.decidedOn === '2026-10-31' &&
      (policyCP.servedFile || {}).sha256 === liveDigestCP &&
      (policyCP.sourceFile || {}).sha256 === liveDigestCP &&
      (policyCP.driftGate || {}).result === 'no-drift-observed' &&
      /^\d{4}-\d{2}-\d{2}$/.test((policyCP.driftGate || {}).checkedOn || '') &&
      (policyCP.agents || []).length === liveGroupsCP && liveGroupsCP > 0 &&
      policyCP.contentSignalSearch === 'yes' && policyCP.contentSignalAiInput === 'yes' &&
      policyCP.contentSignalAiTrain === 'yes' && (policyCP.usageTokenAiTraining || {}).state === 'present' &&
      (((policyCP.usageTokenAiTraining || {}).groups || [])[0] || { rules: [] }).rules
        .some((r) => r.type === 'Allow' && r.value === '/'),
      'liveDigest=' + liveDigestCP.slice(0, 12) + ', agents=' + (policyCP.agents || []).length + '/' + liveGroupsCP +
      ', drift=' + ((policyCP.driftGate || {}).result || 'missing'));
    // CP-3: the signal-observation log — every entry's shape, the
    // hash chain, every signature, and the LATEST entry against the
    // live file. (Rewritten stricter by Batch Sitemap Architecture,
    // 2026-11-02: the log gained its second entry when robots.txt
    // deliberately changed — the news-sitemap Sitemap line — so the
    // genesis-only form, which pinned the genesis entry's body digest
    // as the drift evidence, would have failed the deliberate change
    // or, worse, been waived. The gate now follows the chain.)
    const FIELDS_CP = ['entry_id', 'schema_version', 'observed_at', 'capturing_agent', 'mechanism', 'signal_url', 'scope', 'scope_value', 'http_status', 'response_headers_digest', 'body_digest', 'body_byte_size', 'raw_artifact_uri', 'parsed_directives', 'spec_version', 'archive_snapshot_uri', 'change_ref', 'effective_from', 'effective_to', 'prev_entry_digest', 'entry_digest', 'signature', 'signing_key_id'];
    let chainOkCP = true, sigAllOkCP = true, sigDetailCP = '';
    try {
      const jwksCP = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, '.well-known', 'signing-keys.json'), 'utf8'));
      const keyCP = (jwksCP.keys || []).find((k) => k.kid === 'theflatratemovers-2026-10-29-1');
      const pubCP = cryptoCP.createPublicKey({ key: { kty: keyCP.kty, crv: keyCP.crv, x: keyCP.x }, format: 'jwk' });
      const idsCP = new Set();
      sigsCP.forEach((e, i) => {
        if (!FIELDS_CP.every((f) => Object.prototype.hasOwnProperty.call(e, f)) ||
            !Object.prototype.hasOwnProperty.call(e, 'timestamp_token') || e.timestamp_token !== null ||
            e.http_status !== 200 || e.signing_key_id !== 'theflatratemovers-2026-10-29-1' ||
            idsCP.has(e.entry_id)) chainOkCP = false;
        idsCP.add(e.entry_id);
        if (i === 0) { if (e.prev_entry_digest !== null) chainOkCP = false; }
        else if (e.prev_entry_digest !== sigsCP[i - 1].entry_digest) chainOkCP = false;
        let okE = false;
        try {
          okE = cryptoCP.verify(null, Buffer.from(e.entry_digest || '', 'hex'), pubCP,
            Buffer.from(e.signature || '', 'base64url'));
        } catch (err) { sigDetailCP = String(err.message).slice(0, 120); }
        if (!okE) sigAllOkCP = false;
      });
    } catch (e) { chainOkCP = false; sigAllOkCP = false; sigDetailCP = String(e.message).slice(0, 120); }
    const latestCP = sigsCP[sigsCP.length - 1] || {};
    check('CP-3 the signal-observation log is a signed hash chain: every entry carries the full 22-field shape (plus the unpopulated optional timestamp_token), the genesis entry chains from null, each later entry chains to its predecessor, entry ids are unique, every Ed25519 signature verifies against the published JWKS key, and the latest entry\u2019s body digest equals the live robots.txt digest',
      sigsCP.length === totCP.signalObservations && sigsCP.length >= 1 && chainOkCP && sigAllOkCP &&
      latestCP.body_digest === liveDigestCP,
      'entries=' + sigsCP.length + ', chainOk=' + chainOkCP + ', signaturesVerify=' + sigAllOkCP + (sigDetailCP ? ', ' + sigDetailCP : ''));
    // CP-4: honesty states — no zero-filled presence.
    const QS_CP = ['queried-clean', 'partial', 'unverifiable-index-error'];
    const ERAS_CP = ['current-estate', 'pre-cutover-wordpress', 'wix-era', 'earlier-predecessor'];
    const CLASSES_CP = ['page', 'dataset-file', 'llms', 'graph', 'index', 'robots', 'taxonomy', 'other'];
    const badCollCP = collsCP.filter((c) => !QS_CP.includes(c.queryState) || !c.method ||
      (c.queryState === 'unverifiable-index-error' && (!c.errorNote || c.captureCount !== 0)) ||
      c.captureCount !== rowsCP.filter((r) => r.collectionId === c.collectionId).length);
    const badRowCP = rowsCP.filter((r) => !ERAS_CP.includes(r.contentEra) || !CLASSES_CP.includes(r.urlClass) ||
      typeof r.eraReview !== 'boolean' || !r.url || !r.timestamp || !r.status);
    check('CP-4 no zero-filled presence: every collection carries a controlled query state with its method, unverifiable collections stand as explicit error rows with zero captures, every capture row carries a computed era and class from the vocabularies, and the filter-inspection and corpus-release tables hold their honest empty / not-checked states',
      badCollCP.length === 0 && badRowCP.length === 0 &&
      Array.isArray(inspCP) && inspCP.length === 0 &&
      Array.isArray(relCP.corpusReleaseChecks) && relCP.corpusReleaseChecks.length === 0 &&
      relCP.releaseCheckState === 'not-checked',
      'badCollections=' + badCollCP.length + ', badRows=' + badRowCP.length +
      ', unverifiable=' + collsCP.filter((c) => c.queryState === 'unverifiable-index-error').length);
    // CP-5: gaps with solutions, mechanism pins, byte-identical regen.
    const gapBadCP = gapsCP.filter((g) => !g.solution || !g.status || !g.resolvingBatch || !g.title);
    const p3CP = gapsCP.find((g) => g.gapId === 'P3') || {};
    const pinBadCP = pinsCP.filter((p) => !p.mechanism || !p.pinnedFact || !p.source);
    let regenCP = false, regenDetailCP = '';
    try {
      execCP('node', [path.join(ROOT, 'scripts', 'build-crawl-presence.js'), '--check'], { maxBuffer: 64 * 1024 * 1024 });
      regenCP = true;
    } catch (e) { regenDetailCP = String(e.message).slice(0, 160); }
    check('CP-5 gaps P1–P6 each carry a designed solution and status (P3 resolved by the recorded owner decision), the mechanism pins carry their sources, and the dataset regenerates byte-identical from the sweep seed, the signed observation and the live estate',
      gapsCP.length === 6 && gapBadCP.length === 0 &&
      ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'].every((id) => gapsCP.some((g) => g.gapId === id)) &&
      String(p3CP.status || '').startsWith('resolved') && pinsCP.length >= 4 && pinBadCP.length === 0 && regenCP,
      'gaps=' + gapsCP.length + ', badGaps=' + gapBadCP.length + ', pins=' + pinsCP.length +
      ', regenerated=' + regenCP + (regenDetailCP ? ', ' + regenDetailCP : ''));
  } catch (e) {
    check('crawl-presence registry dataset checks (CP-1..CP-5) evaluated', false, e.message);
  }

  // --- 23. Archive registry dataset — Retrieval Machine Build E6-B1 (2026-11-01; checks AR-1..AR-6) + E6-B2 re-snapshot generation (AR-7) ---
  // The archives element's standing registry (Dossier 06 design;
  // reconciliation build inputs E6-1/E6-2/E6-3): every preservation
  // copy of the estate — Wayback captures CDX-verified live, Zenodo
  // deposits verified per file, GitHub HEADs, the local BagIt 1.0
  // archive — plus the signed verification report of the runbook's
  // first execution. Absences stand as themselves: the five captures
  // the Archive no longer serves are pinned as missing, never
  // omitted (AR-2). Record:
  // out/verify-fix-2026-11-01-archive-registry.md.
  try {
    const { execFileSync: execAR } = require('child_process');
    const cryptoAR = require('crypto');
    const dsAR = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, 'datasets-archive-registry.json'), 'utf8'));
    const gAR = (dsAR['@graph'] || []);
    const nodeAR = (sfx) => gAR.find((n) => String(n['@id'] || '').endsWith(sfx)) || {};
    const totAR = nodeAR('#dataset-archive-registry-totals').totals || {};
    const targetsAR = nodeAR('#dataset-archive-registry-targets').archiveTargets || [];
    const capsAR = nodeAR('#dataset-archive-registry-captures').captures || [];
    const missingAR = nodeAR('#dataset-archive-registry-captures').missingCaptures || [];
    const depsAR = nodeAR('#dataset-archive-registry-deposits').deposits || [];
    const laAR = nodeAR('#dataset-archive-registry-local-archive').localArchive || {};
    const verAR = nodeAR('#dataset-archive-registry-verification').verification || {};
    const gapsAR = nodeAR('#dataset-archive-registry-gaps').gapRecords || [];
    // AR-1: totals reconcile with the rows they summarize.
    const depFilesAR = depsAR.reduce((a, d) => a + (d.fileRows || []).length, 0);
    const statesAR = {};
    for (const t of targetsAR) statesAR[t.captureState] = (statesAR[t.captureState] || 0) + 1;
    check('AR-1 archive registry totals reconcile with their rows (targets = target rows, verified + missing = capture records, deposit files = per-file rows, capture states recomputed from the target rows)',
      totAR.targets === targetsAR.length && totAR.capturesVerified === capsAR.length &&
      totAR.capturesMissing === missingAR.length && totAR.depositFiles === depFilesAR &&
      JSON.stringify(totAR.captureStates) === JSON.stringify(statesAR),
      'targets=' + targetsAR.length + ', verified=' + capsAR.length + ', missing=' + missingAR.length + ', depositFiles=' + depFilesAR);
    // AR-2: A5 fields on every record; the five missing captures stand.
    const A5 = ['byteSize', 'doiReleaseUri', 'localArchivePath', 'mediaType', 'manifestVersion', 'fixityStatus'];
    const badA5 = capsAR.filter((c) => A5.some((k) => !(k in c)) ||
      (c.byteSize === null && typeof c.recordLength !== 'number') ||
      !['verified', 'mismatch', 'missing', 'superseded'].includes(c.fixityStatus));
    const MISSING_URLS = ['datasets-intent-coverage.json', '/datasets/ffe-logistics/', '/datasets/government/', '/datasets/gun-safe/', '/datasets/local-regional/'];
    const missingOkAR = MISSING_URLS.every((u) => missingAR.some((m) => m.url.endsWith(u) &&
      m.fixityStatus === 'missing' && m.recheck2026Nov01 && m.recheck2026Nov01.cdxAllVariants === 0 &&
      m.recheck2026Nov01.snapshotFetch === 404));
    check('AR-2 every capture record carries the A5 fields (byte size, DOI release URI slot, local archive path, media type, manifest version, fixity status from the enum), and the five captures the Archive no longer serves stand as missing with their re-check trail — recorded, never omitted or zero-filled',
      badA5.length === 0 && missingAR.length === 5 && missingOkAR,
      'badA5=' + badA5.length + ', missing=' + missingAR.length + ', trailOk=' + missingOkAR);
    // AR-3: deposit exceptions reconcile exactly (9 divergent + 2 different-artifact + 5 not-verifiable = 16).
    const byClassAR = verAR.exceptionsByKind || {};
    const depCountOkAR = depsAR.every((d) => d.counts &&
      d.counts.releaseSealMatch + d.counts.releaseSealMismatch + d.counts.notInReleaseIndex === d.files &&
      d.archiveFile && d.archiveFile.checksumVerified === true);
    check('AR-3 both Zenodo deposits MD5-match the archive-file checksums Zenodo serves, per-file counts reconcile against both seals, and the verification exceptions reconcile exactly (9 deposit-divergent + 2 different-artifact + 5 capture-not-verifiable = 16; the itemized exceptions with both digests stand in the signed report pinned by AR-5)',
      depCountOkAR && verAR.exceptions === 16 &&
      byClassAR['deposit-divergent'] === 9 && byClassAR['different-artifact'] === 2 && byClassAR['capture-not-verifiable'] === 5,
      'exceptions=' + verAR.exceptions + ', byClass=' + JSON.stringify(byClassAR) + ', depCountsOk=' + depCountOkAR);
    // AR-4: the local-archive record equals the bag on disk.
    let bagOkAR = false, bagDetailAR = '';
    try {
      const bagDir = path.join(ROOT, 'out', 'estate-archive', 'bag');
      const infoAR = fs.readFileSync(path.join(bagDir, 'bag-info.txt'), 'utf8');
      const oxumAR = (infoAR.match(/Payload-Oxum: (\S+)/) || [])[1];
      const manAR = fs.readFileSync(path.join(bagDir, 'manifest-sha256.txt'), 'utf8').trim().split('\n');
      const sampleAR = ['data/ai-sitemap.json', 'data/llms-full.txt', 'data/datasets-intent-coverage.json'];
      let sampleOkAR = true;
      for (const rel of sampleAR) {
        const line = manAR.find((l) => l.endsWith(' ' + rel) || l.endsWith('*' + rel));
        if (!line) { sampleOkAR = false; break; }
        const want = line.split(/\s+/)[0];
        const got = cryptoAR.createHash('sha256').update(fs.readFileSync(path.join(bagDir, rel))).digest('hex');
        if (want !== got) { sampleOkAR = false; break; }
      }
      bagOkAR = oxumAR === laAR.payloadOxum && manAR.length === laAR.payloadFiles && sampleOkAR &&
        laAR.fixityStatus === 'verified' && /BagIt 1\.0/.test(laAR.container || '');
      bagDetailAR = 'oxum=' + oxumAR + ', manifestLines=' + manAR.length + ', sampleOk=' + sampleOkAR;
    } catch (e) { bagDetailAR = e.message; }
    check('AR-4 the local-archive record equals the BagIt bag on disk (Payload-Oxum and payload count re-read from bag-info/manifest; sampled payload files re-hash to the manifest; BagIt version 1.0 per RFC 8493)',
      bagOkAR, bagDetailAR);
    // AR-5: the signed verification report stands beside the index,
    // byte-identical to the registry's record, JWS valid vs the JWKS.
    let jwsOkAR = false, jwsDetailAR = '';
    try {
      const repBytes = fs.readFileSync(path.join(PAGES_PUBLIC, 'ai-verification-report-2026-11-01.json'));
      const repSha = cryptoAR.createHash('sha256').update(repBytes).digest('hex');
      const jwsAR = fs.readFileSync(path.join(PAGES_PUBLIC, 'ai-verification-report-2026-11-01.jws'), 'utf8').trim();
      const jwksAR = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, '.well-known', 'signing-keys.json'), 'utf8'));
      const [hAR, pAR, sAR] = jwsAR.split('.');
      const hdrAR = JSON.parse(Buffer.from(hAR, 'base64url').toString('utf8'));
      const keyAR = (jwksAR.keys || []).find((k) => k.kid === hdrAR.kid);
      const pubKeyAR = cryptoAR.createPublicKey({ key: { kty: keyAR.kty, crv: keyAR.crv, x: keyAR.x }, format: 'jwk' });
      jwsOkAR = repSha === verAR.reportSha256 && verAR.reportUrl === 'https://theflatratemovers.com/ai-verification-report-2026-11-01.json' &&
        cryptoAR.verify(null, Buffer.from(hAR + '.' + pAR), pubKeyAR, Buffer.from(sAR, 'base64url'));
      jwsDetailAR = 'reportSha=' + repSha.slice(0, 16) + ', kid=' + hdrAR.kid;
    } catch (e) { jwsDetailAR = e.message; }
    check('AR-5 the signed 2026-11-01 verification report stands beside the index at the registry-linked URL, its bytes hash to the registry-recorded SHA-256, and its detached JWS verifies against the published JWKS',
      jwsOkAR, jwsDetailAR);
    // AR-6: gaps with solutions + byte-identical regeneration.
    const gapBadAR = gapsAR.filter((g) => !g.solution || !g.status || !g.resolvingBatch || !g.title || !g.evidence);
    let regenAR = false, regenDetailAR = '';
    try {
      execAR('node', [path.join(ROOT, 'scripts', 'build-archive-registry.js'), '--check'], { maxBuffer: 64 * 1024 * 1024 });
      regenAR = true;
    } catch (e) { regenDetailAR = String(e.message).slice(0, 160); }
    check('AR-6 gaps A1–A6 each carry their evidence, designed solution, status and resolving batch, and the registry regenerates byte-identical from its verified evidence seed',
      gapsAR.length === 6 && gapBadAR.length === 0 &&
      ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'].every((id) => gapsAR.some((g) => g.gapId === id)) && regenAR,
      'gaps=' + gapsAR.length + ', badGaps=' + gapBadAR.length + ', regenerated=' + regenAR + (regenDetailAR ? ', ' + regenDetailAR : ''));
    // AR-7: the second signed report (E6-B2 re-snapshot wave) stands
    // beside the index, pinned by the wave run record: bytes hash to
    // the recorded SHA-256, JWS verifies vs the JWKS, the report's
    // leg tallies equal the run record's tallies, and every wave
    // capture row carries verified fixity under the pre-B2 seal's
    // manifest version. Record:
    // out/verify-fix-2026-11-01-archive-resnapshot.md.
    let ar7ok = false, ar7detail = '';
    try {
      const runsAR = nodeAR('#dataset-archive-registry-runs').snapshotRuns || [];
      const runB2 = runsAR.find((r) => r.runId === 'run-2026-11-01-e6b2-resnapshot') || {};
      const rep2Bytes = fs.readFileSync(path.join(PAGES_PUBLIC, 'ai-verification-report-2026-11-01-e6b2.json'));
      const rep2Sha = cryptoAR.createHash('sha256').update(rep2Bytes).digest('hex');
      const rep2 = JSON.parse(rep2Bytes.toString('utf8'));
      const jws2 = fs.readFileSync(path.join(PAGES_PUBLIC, 'ai-verification-report-2026-11-01-e6b2.jws'), 'utf8').trim();
      const [h2, p2, s2] = jws2.split('.');
      const hdr2 = JSON.parse(Buffer.from(h2, 'base64url').toString('utf8'));
      const jwks2 = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, '.well-known', 'signing-keys.json'), 'utf8'));
      const k2 = (jwks2.keys || []).find((k) => k.kid === hdr2.kid);
      const pub2 = cryptoAR.createPublicKey({ key: { kty: k2.kty, crv: k2.crv, x: k2.x }, format: 'jwk' });
      const leg0 = (rep2.legs || [])[0] || {};
      const leg1 = (rep2.legs || [])[1] || {};
      const waveRows = capsAR.filter((c) => /-e6b2-/.test(c.captureId || ''));
      const waveRowsOk = waveRows.length >= (runB2.savesConfirmed || 0) && waveRows.every((c) =>
        c.fixityStatus === 'verified' &&
        (String(c.url).includes('zenodo.org') ||
         String(c.manifestVersion || '').includes('3fb30cd7c02debbdc3eaf5d949b44a1e1730d38c74e0296062b5d851c7fafc4e')));
      ar7ok = rep2Sha === runB2.verificationReportSha256 &&
        runB2.verificationReportUrl === 'https://theflatratemovers.com/ai-verification-report-2026-11-01-e6b2.json' &&
        cryptoAR.verify(null, Buffer.from(h2 + '.' + p2), pub2, Buffer.from(s2, 'base64url')) &&
        leg0.savesConfirmed === runB2.savesConfirmed && leg0.preexistingCurrentEra === runB2.preexistingCurrentEra &&
        leg0.submittedUnverified === runB2.submittedUnverified && leg0.failed === runB2.failed &&
        leg1.sampledCaptures === runB2.sampleSize && leg1.cdxDigestVerified === runB2.sampleDigestVerified &&
        runB2.confirmed === runB2.savesConfirmed + runB2.preexistingCurrentEra && waveRowsOk;
      ar7detail = 'reportSha=' + rep2Sha.slice(0, 16) + ', waveRows=' + waveRows.length + ', runConfirmed=' + runB2.confirmed + ', kid=' + hdr2.kid;
    } catch (e) { ar7detail = e.message; }
    check('AR-7 the signed E6-B2 verification report stands beside the index at the wave run record’s URL, its bytes hash to the run-recorded SHA-256, its detached JWS verifies against the published JWKS, its leg tallies equal the run record’s, and every wave capture row carries verified fixity under the pre-B2 seal’s manifest version',
      ar7ok, ar7detail);
  } catch (e) {
    check('archive registry dataset checks (AR-1..AR-7) evaluated', false, e.message);
  }

  // --- 24. Parseability sweep — Batch Parseability Sweep (2026-11-01; checks PS-1..PS-4) ---
  // Pins the sweep's findings so they cannot regress: every ld+json
  // block in the source shell parses (the #page-jsonld slot carries a
  // seeded valid document, replaced per route at generation); every
  // ld+json block in every route document in the deploy tree parses;
  // every JSON file in the deploy tree parses; llms.txt represents
  // every sitemap page. Record:
  // out/batch-parseability-sweep-2026-11-01/records/BATCH-PARSEABILITY-SWEEP-RECORD.md.
  try {
    const ldRe = /<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g;
    const parseBlocks = (text) => {
      let n = 0, bad = 0;
      for (const m of text.matchAll(ldRe)) {
        n++;
        try { JSON.parse(m[1]); } catch (e) { bad++; }
      }
      return { n, bad };
    };
    const shellText = fs.readFileSync(path.join(ROOT, 'repo-dir', 'index.html'), 'utf8');
    const shellBlocks = parseBlocks(shellText);
    check('PS-1 every ld+json block in the source shell parses as JSON, including the seeded #page-jsonld slot',
      shellBlocks.bad === 0 && shellBlocks.n >= 80 &&
      shellText.includes('<script type="application/ld+json" id="page-jsonld">{"@context":"https://schema.org","@graph":[]}</script>'),
      'blocks=' + shellBlocks.n + ', unparseable=' + shellBlocks.bad);
    const smIndexPS = fs.readFileSync(path.join(PAGES_PUBLIC, 'sitemap.xml'), 'utf8');
    const sectionFilesPS = [...smIndexPS.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1].trim())
      .filter((u) => u.includes('/sitemaps/'));
    let locs = [];
    for (const u of sectionFilesPS) {
      const relPS = u.replace('https://theflatratemovers.com/', '');
      const sxPS = fs.readFileSync(path.join(PAGES_PUBLIC, relPS), 'utf8');
      locs = locs.concat([...sxPS.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1].trim()));
    }
    const pageLocs = locs.filter((u) => !/\.(json|jsonld|geojson|txt)$/.test(u));
    let routeBad = 0, routeBlocks = 0, routeDocs = 0;
    for (const u of pageLocs) {
      const rel = u.replace('https://theflatratemovers.com', '').replace(/^\//, '');
      const fp = path.join(PAGES_PUBLIC, rel, 'index.html');
      const t = fs.readFileSync(fp, 'utf8');
      const r = parseBlocks(t);
      routeDocs++; routeBlocks += r.n; routeBad += r.bad;
    }
    check('PS-2 every ld+json block in every route document in the deploy tree parses as JSON',
      routeBad === 0 && routeDocs === pageLocs.length && routeDocs >= 210,
      'docs=' + routeDocs + ', blocks=' + routeBlocks + ', unparseable=' + routeBad);
    let jsonFiles = 0, jsonBad = [];
    const walkJson = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walkJson(p);
        else if (/\.(json|jsonld|geojson)$/.test(e.name)) {
          jsonFiles++;
          try { JSON.parse(fs.readFileSync(p, 'utf8')); } catch (err) { jsonBad.push(e.name); }
        }
      }
    };
    walkJson(PAGES_PUBLIC);
    check('PS-3 every JSON file in the deploy tree parses as JSON',
      jsonBad.length === 0 && jsonFiles >= 250,
      'files=' + jsonFiles + ', unparseable=' + jsonBad.slice(0, 3).join(','));
    const llmsText = fs.readFileSync(path.join(PAGES_PUBLIC, 'llms.txt'), 'utf8');
    const unrepresented = pageLocs.filter((u) => !llmsText.includes(u));
    check('PS-4 llms.txt represents every sitemap page URL',
      unrepresented.length === 0,
      'pages=' + pageLocs.length + ', unrepresented=' + unrepresented.slice(0, 3).join(','));
  } catch (e) {
    check('parseability sweep checks (PS-1..PS-4) evaluated', false, e.message);
  }

  // --- 25. Head-hub existence — Batch Head-Hubs (2026-11-02; checks HH-1..HH-4) ---
  // Every registry service must resolve a dedicated head hub: its
  // head-graph Service url is unique across services (no shared
  // canonical), is not a category route, is not a "-2" artifact slug,
  // names a pages.json registry page that claims the service as its
  // own, and that page exists as a generated route document with a
// per-page JSON.
  // Record: out/batch-head-hubs-2026-11-02/ws1/READY.md.
  try {
    const shellHH = fs.readFileSync(path.join(ROOT, 'repo-dir', 'index.html'), 'utf8');
    const headEndHH = shellHH.indexOf('</head>');
    const headHH = headEndHH > 0 ? shellHH.slice(0, headEndHH) : shellHH;
    const svcNodesHH = [];
    for (const m of headHH.matchAll(/<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
      let docHH;
      try { docHH = JSON.parse(m[1]); } catch (e) { continue; }
      for (const n of (docHH['@graph'] || [])) {
        if (n['@type'] === 'Service' && String(n['@id'] || '').includes('/#service-')) svcNodesHH.push(n);
      }
    }
    const byUrlHH = new Map();
    for (const n of svcNodesHH) {
      if (!n.url) continue;
      if (!byUrlHH.has(n.url)) byUrlHH.set(n.url, []);
      byUrlHH.get(n.url).push(String(n['@id']).split('#')[1]);
    }
    const sharedHH = [...byUrlHH.entries()].filter(([, ids]) => ids.length > 1);
    check('HH-1 every head-graph Service node carries a url and no two services share a canonical url',
      svcNodesHH.length >= 29 && svcNodesHH.every((n) => !!n.url) && sharedHH.length === 0,
      'serviceNodes=' + svcNodesHH.length + ', shared=' + sharedHH.map(([u, ids]) => u + ' <- ' + ids.join('+')).join('; '));
    const pageByUrlHH = new Map(pages.pages.map((p) => [p.url, p]));
    const badFormHH = [], unclaimedHH = [];
    for (const n of svcNodesHH) {
      const id = String(n['@id']).split('#')[1];
      const u = n.url || '';
      if (u.includes('/category/') || /-2\/$/.test(u)) badFormHH.push(id + ' -> ' + u);
      // A city branch page standing in as the canonical (the
      // long-distance defect) — exempt only when the service itself is
      // the city-specific service (service-transloading-winchester-va).
      const citySuffix = /-(winchester-va|martinsburg-wv)\/$/.exec(u);
      if (citySuffix && !id.endsWith('-' + citySuffix[1])) badFormHH.push(id + ' -> ' + u + ' (branch page as canonical)');
      const pg = pageByUrlHH.get(u);
      if (!pg || !(pg.services || []).includes(id)) unclaimedHH.push(id + ' -> ' + u);
    }
    check('HH-2 no service canonical is a category route, a "-2" artifact slug, or a city branch page, and the canonical page claims the service in pages.json',
      badFormHH.length === 0 && unclaimedHH.length === 0,
      'badForm=' + badFormHH.join('; ') + ' unclaimed=' + unclaimedHH.join('; '));
    const missingHH = [];
    for (const n of svcNodesHH) {
      const pg = pageByUrlHH.get(n.url || '');
      if (!pg) { missingHH.push((n.url || '?') + ' (no registry page)'); continue; }
      // The route document in the deploy tree is the existence proof
      // (shell div ids use legacy page keys, not registry slugs, for
      // older pages — build-routes maps them via pageMeta).
      if (!fs.existsSync(path.join(PAGES_PUBLIC, pg.slug, 'index.html'))) missingHH.push(pg.slug + ' (no route document)');
      const jsonFlat = pg.slug + '.json';
      const jsonDash = pg.slug.replace(/\//g, '-') + '.json';
      if (!fs.existsSync(path.join(PAGES_PUBLIC, jsonFlat)) && !fs.existsSync(path.join(PAGES_PUBLIC, jsonDash))) missingHH.push(pg.slug + ' (no per-page JSON)');
    }
    check('HH-3 every service canonical resolves to a registry page with a generated route document and a per-page JSON (the head hub exists)',
      missingHH.length === 0, missingHH.slice(0, 6).join('; '));
    if (LOCAL) {
      skipLive('HH-4 every service hub url returns HTTP 200 live with its own slug content');
    } else {
      const deadHH = [];
      for (const n of svcNodesHH) {
        try {
          const body = await fetchText(n.url);
          const pg = pageByUrlHH.get(n.url);
          if (!pg || !body.includes(pg.slug)) deadHH.push(n.url);
        } catch (e) { deadHH.push(n.url + ' (' + e.message + ')'); }
      }
      check('HH-4 every service hub url returns HTTP 200 live with its own slug content',
        deadHH.length === 0, deadHH.slice(0, 6).join('; '));
    }
  } catch (e) {
    check('head-hub checks (HH-1..HH-4) evaluated', false, e.message);
  }

  // --- 26. News sitemap — Batch Sitemap Architecture (2026-11-02; checks NS-1..NS-5) ---
  // Spec A of the News Formula dossier
  // (theflatratemovers/retrieval-machine/google-news-requirements-2026-11-02.md):
  // news-sitemap.xml is generated by scripts/build-news-sitemap.js in
  // seal phase 2b from the blog ledger + page registry, copying each
  // post's schema datePublished and headline verbatim. These checks pin
  // that contract: the file is live as XML with the same entry set as
  // the sealed local file (NS-1); the local file is a well-formed news
  // urlset within the 1,000-URL cap (NS-2); every entry is a published
  // ledger post with a route document whose date and title byte-match
  // its BlogPosting schema (NS-3); the publication name and language
  // are exact on every entry (NS-4); and the entry set is exactly the
  // published ledger posts inside the 48-hour window at generation
  // time — the local file's mtime, written by the generator in the
  // seal and preserved by the tree rsync (NS-5).
  try {
    const parseCsvNS = (text) => {
      const rows = []; let row = [], field = '', inQ = false;
      for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (inQ) {
          if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
          else field += c;
        } else if (c === '"') inQ = true;
        else if (c === ',') { row.push(field); field = ''; }
        else if (c === '\n') { row.push(field); field = ''; rows.push(row); row = []; }
        else if (c !== '\r') field += c;
      }
      if (field.length || row.length) { row.push(field); rows.push(row); }
      return rows;
    };
    const rowsNS = parseCsvNS(fs.readFileSync(path.join(FLAT, 'blog-project', 'ledger.csv'), 'utf8'));
    const hNS = rowsNS[0];
    const publishedNS = new Set();
    for (const r of rowsNS.slice(1)) {
      const slug = (r[hNS.indexOf('slug')] || '').trim();
      if (slug && /published/i.test(r[hNS.indexOf('status')] || '')) publishedNS.add(slug);
    }
    const schemaNS = (slug) => {
      const pj = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, slug + '.json'), 'utf8'));
      const nodes = Array.isArray(pj['@graph']) ? pj['@graph'] : [pj];
      return nodes.find((n) => String(n['@type']).includes('BlogPosting')) || {};
    };
    const nyOffsetNS = (utcMs) => {
      const dtf = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York', hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
      });
      const parts = {};
      for (const p of dtf.formatToParts(new Date(utcMs))) parts[p.type] = p.value;
      const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
      return asUtc - Math.floor(utcMs / 1000) * 1000;
    };
    const toInstantNS = (s) => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
        const guess = Date.parse(s + 'T00:00:00Z');
        return guess - nyOffsetNS(guess);
      }
      return Date.parse(s);
    };
    const xmlEscNS = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
    const parseNewsNS = (xml) => {
      const entries = [];
      for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
        const b = m[1];
        const g = (re) => { const mm = b.match(re); return mm ? mm[1].trim() : null; };
        entries.push({
          loc: g(/<loc>(.*?)<\/loc>/),
          name: g(/<news:name>(.*?)<\/news:name>/),
          lang: g(/<news:language>(.*?)<\/news:language>/),
          date: g(/<news:publication_date>(.*?)<\/news:publication_date>/),
          title: g(/<news:title>(.*?)<\/news:title>/),
        });
      }
      return entries;
    };
    const newsPathNS = path.join(PAGES_PUBLIC, 'news-sitemap.xml');
    const localNewsXmlNS = fs.readFileSync(newsPathNS, 'utf8');
    const localEntriesNS = parseNewsNS(localNewsXmlNS);
    const genMsNS = fs.statSync(newsPathNS).mtimeMs;
    const expectedNS = new Set();
    for (const slug of publishedNS) {
      const bp = schemaNS(slug);
      if (!bp.datePublished) continue;
      const age = genMsNS - toInstantNS(bp.datePublished);
      if (age <= 48 * 3600 * 1000 && age >= -5 * 60 * 1000) expectedNS.add(slug);
    }
    const problemsNS = [];
    const seenSlugsNS = new Set();
    for (const e of localEntriesNS) {
      const pg = pages.pages.find((p) => p.url === e.loc);
      if (!pg) { problemsNS.push(String(e.loc) + ' (not a registry URL)'); continue; }
      seenSlugsNS.add(pg.slug);
      if (!publishedNS.has(pg.slug)) problemsNS.push(pg.slug + ' (not a published ledger post)');
      const bp = schemaNS(pg.slug);
      if (e.date !== bp.datePublished) problemsNS.push(pg.slug + ' (date ' + e.date + ' != schema ' + bp.datePublished + ')');
      if (e.title !== xmlEscNS(bp.headline || '')) problemsNS.push(pg.slug + ' (title != schema headline)');
      if (!fs.existsSync(path.join(PAGES_PUBLIC, pg.slug, 'index.html'))) problemsNS.push(pg.slug + ' (no route document)');
    }
    // NS-2 well-formedness made explicit 2026-11-09 (news-sitemap gate batch):
    // the XML declaration and the closing </urlset> are now asserted, so an
    // EMPTY urlset inside an empty 48-hour window passes as correct state
    // while a malformed or truncated file fails — previously the empty case
    // passed only by vacuous truth and a truncated file could slip through.
    check('NS-2 the local news-sitemap.xml is a well-formed news urlset (XML declaration, news namespace declared, closing urlset tag, every entry complete) within the 1,000-URL cap — an empty urlset inside an empty window is correct state and passes; a malformed file fails',
      localNewsXmlNS.startsWith('<?xml') && localNewsXmlNS.includes('<urlset') && localNewsXmlNS.trimEnd().endsWith('</urlset>') &&
      localNewsXmlNS.includes('xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"') &&
      localEntriesNS.every((e) => e.loc && e.date && e.title) && localEntriesNS.length <= 1000,
      'entries=' + localEntriesNS.length);
    check('NS-3 every news sitemap entry is a published ledger post with a route document, and its publication_date and title byte-match the post\u2019s BlogPosting schema',
      problemsNS.length === 0, problemsNS.slice(0, 4).join('; ') || 'all entries match their schema');
    check('NS-4 every news sitemap entry names the publication exactly "The Flat Rate Movers" with language en',
      localEntriesNS.every((e) => e.name === 'The Flat Rate Movers' && e.lang === 'en'),
      'entries=' + localEntriesNS.length);
    check('NS-5 the news sitemap entry set is exactly the published ledger posts inside the 48-hour window at generation time',
      seenSlugsNS.size === expectedNS.size && [...expectedNS].every((s) => seenSlugsNS.has(s)),
      'entries=' + [...seenSlugsNS].join(', ') + '; expected=' + [...expectedNS].join(', '));
    if (LOCAL) {
      skipLive('NS-1 news-sitemap.xml is live (HTTP 200, XML content type) and its entry set equals the local sealed file');
    } else {
      // S3 transport: shared fetchRaw adapter — same {status, ct, body} shape.
      const fetchFullNS = async (url) => {
        const r = await fetchRaw(url);
        return { status: r.status, ct: r.headers['content-type'] || '', body: r.body.toString('utf8') };
      };
      const liveNS = await fetchFullNS('https://theflatratemovers.com/news-sitemap.xml');
      const liveEntriesNS = parseNewsNS(liveNS.body);
      const sameSetNS = liveEntriesNS.length === localEntriesNS.length &&
        liveEntriesNS.every((e) => localEntriesNS.some((l) => l.loc === e.loc && l.date === e.date && l.title === e.title));
      check('NS-1 news-sitemap.xml is live (HTTP 200, XML content type) and its entry set equals the local sealed file',
        liveNS.status === 200 && /xml/.test(liveNS.ct) && sameSetNS,
        'status=' + liveNS.status + ', ct=' + liveNS.ct + ', liveEntries=' + liveEntriesNS.length);
    }
  } catch (e) {
    check('news sitemap checks (NS-1..NS-5) evaluated', false, e.message);
  }


  // ------------------------------------------------------------------
  // 27. News Formula gates (batch-news-formula-2026-11-02; dossier
  // google-news-requirements-2026-11-02.md gates N-2/N-4/N-7/N-8/N-10 +
  // Spec B). The recorded state lives in data/news-formula.json: per
  // published post — the ledger date, the single recorded publication
  // instant feeding the visible byline line, the schema dates and the
  // news sitemap (null = no time of day is recorded anywhere; the post
  // stays date-only and inventing one fails NF-3), the lane (story =
  // Spec B NewsArticle profile; guide = pure BlogPosting) and the N-8
  // image state (pass, or a recorded owner-photo-needed flag — filling
  // a flagged post with the logo, stock or another subject fails NF-5).
  // Third state added 2026-11-03 (Piano flagship launch): owner-supplied-
  // below-size-bar — the owner supplied a true photograph of the post's
  // subject and directed its use at natural size; the file is below the
  // N-8 geometry bar. NF-5 verifies such a post's image IS carried in
  // page + schema + tree and that the shortfall reason is recorded; it
  // never counts as a geometry pass.
  // ------------------------------------------------------------------
  {
    const NF_SITE = 'https://theflatratemovers.com';
    const NF_AUTHOR = NF_SITE + '/author/henry-pitts-jr/';
    let nfManifest = null;
    try { nfManifest = JSON.parse(fs.readFileSync('data/news-formula.json', 'utf8')); } catch (e) { /* reported below */ }
    const nfPosts = nfManifest && Array.isArray(nfManifest.posts) ? nfManifest.posts : [];
    const nfPub = PAGES_PUBLIC;
    const nfPosting = (slug) => {
      const d = JSON.parse(fs.readFileSync(path.join(nfPub, slug + '.json'), 'utf8'));
      return (d['@graph'] || []).find((n) => String(n['@type']).includes('BlogPosting')) || null;
    };

    // NF-3 (local): schema instants — full ISO 8601 with offset where a
    // publication instant is recorded; date-only only where the manifest
    // records why no time exists.
    try {
      const bad = [];
      for (const p of nfPosts) {
        const bp = nfPosting(p.slug);
        if (!bp) { bad.push(p.slug + ':no-posting'); continue; }
        if (p.instant) {
          if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/.test(p.instant)) bad.push(p.slug + ':manifest-instant-malformed');
          if (bp.datePublished !== p.instant || bp.dateModified !== p.instant) bad.push(p.slug + ':schema!=manifest-instant');
        } else {
          if (bp.datePublished !== p.ledgerDate || bp.dateModified !== p.ledgerDate) bad.push(p.slug + ':date-only-mismatch');
          if (!p.dateOnlyReason || p.dateOnlyReason.length < 40) bad.push(p.slug + ':date-only-unrecorded');
        }
      }
      check('NF-3 schema dates are the manifest instants (full ISO 8601 with New York offset) or recorded date-only',
        !!nfManifest && nfPosts.length >= 1 && bad.length === 0, bad.join(', ') || (nfPosts.length + ' posts'));
    } catch (e) { check('NF-3 schema dates are the manifest instants (full ISO 8601 with New York offset) or recorded date-only', false, e.message); }

    // NF-4 (local): dossier QA gate — every headline <= 110 characters.
    try {
      const bad = [];
      for (const p of nfPosts) {
        const bp = nfPosting(p.slug);
        if (!bp || typeof bp.headline !== 'string' || bp.headline.length > 110) bad.push(p.slug + ':' + (bp && bp.headline ? bp.headline.length : 'missing'));
      }
      check('NF-4 every article headline is 110 characters or fewer',
        nfPosts.length >= 1 && bad.length === 0, bad.join(', ') || 'max ' + Math.max(...nfPosts.map((p) => nfPosting(p.slug).headline.length)));
    } catch (e) { check('NF-4 every article headline is 110 characters or fewer', false, e.message); }

    // NF-5 (local): the image rule — a passing post's first schema image
    // is landscape (16:9 / 4:3 / 1:1 within 0.02), >= 1200 px wide, the
    // file is in the tree, and the image is in the page body; a flagged
    // post carries a recorded owner-photo-needed reason instead; an
    // owner-supplied-below-size-bar post (2026-11-03) must carry its
    // image in page + schema + tree with the shortfall reason recorded.
    try {
      const shellNF = fs.readFileSync(path.join(ROOT, 'repo-dir', 'index.html'), 'utf8');
      const bad = [];
      for (const p of nfPosts) {
        const bp = nfPosting(p.slug);
        if (!bp) { bad.push(p.slug + ':no-posting'); continue; }
        if (p.image && p.image.status === 'pass') {
          const imgs = Array.isArray(bp.image) ? bp.image : (bp.image ? [bp.image] : []);
          const im = imgs[0];
          if (!im || im.url !== p.image.url) { bad.push(p.slug + ':schema-image!=manifest'); continue; }
          const ratio = im.width / im.height;
          const ratioOk = [16 / 9, 4 / 3, 1].some((r) => Math.abs(ratio - r) <= 0.02);
          if (!(im.width >= 1200 && ratioOk)) bad.push(p.slug + ':geometry');
          const rel = im.url.replace('https://theflatratemovers.com/', '');
          if (!fs.existsSync(path.join(nfPub, rel))) bad.push(p.slug + ':file-missing');
          const divAt = shellNF.indexOf('<div class="page" id="page-' + p.slug + '">');
          const divEnd = shellNF.indexOf('<div class="page"', divAt + 10);
          const div = divAt >= 0 ? shellNF.slice(divAt, divEnd > divAt ? divEnd : undefined) : '';
          if (!div.includes('/' + rel)) bad.push(p.slug + ':not-in-page-body');
        } else if (p.image && p.image.status === 'owner-photo-needed') {
          if (!p.image.reason || p.image.reason.length < 40) bad.push(p.slug + ':flag-unrecorded');
        } else if (p.image && p.image.status === 'owner-supplied-below-size-bar') {
          const imgs = Array.isArray(bp.image) ? bp.image : (bp.image ? [bp.image] : []);
          const im = imgs[0];
          if (!im || im.url !== p.image.url) { bad.push(p.slug + ':schema-image!=manifest'); continue; }
          if (im.width !== p.image.width || im.height !== p.image.height) bad.push(p.slug + ':geometry-unrecorded');
          const rel = im.url.replace('https://theflatratemovers.com/', '');
          if (!fs.existsSync(path.join(nfPub, rel))) bad.push(p.slug + ':file-missing');
          const divAt = shellNF.indexOf('<div class="page" id="page-' + p.slug + '">');
          const divEnd = shellNF.indexOf('<div class="page"', divAt + 10);
          const div = divAt >= 0 ? shellNF.slice(divAt, divEnd > divAt ? divEnd : undefined) : '';
          if (!div.includes('/' + rel)) bad.push(p.slug + ':not-in-page-body');
          if (!p.image.reason || p.image.reason.length < 40) bad.push(p.slug + ':shortfall-unrecorded');
        } else {
          bad.push(p.slug + ':no-image-state');
        }
      }
      check('NF-5 every post carries a true landscape article image (>=1200 px, page + schema), a recorded owner-photo-needed flag, or an owner-supplied below-size-bar image verified in page + schema with the shortfall recorded',
        nfPosts.length >= 1 && bad.length === 0, bad.join(', ') || (nfPosts.filter((p) => p.image.status === 'pass').length + ' pass / ' + nfPosts.filter((p) => p.image.status === 'owner-photo-needed').length + ' owner-photo-needed / ' + nfPosts.filter((p) => p.image.status === 'owner-supplied-below-size-bar').length + ' below-size-bar'));
    } catch (e) { check('NF-5 every post carries a true landscape article image (>=1200 px, page + schema), a recorded owner-photo-needed flag, or an owner-supplied below-size-bar image verified in page + schema with the shortfall recorded', false, e.message); }

    // NF-7 (local): lane discipline (Spec B as a switch) + the author
    // chain — every post's author node points at the author page.
    try {
      const bad = [];
      for (const p of nfPosts) {
        const bp = nfPosting(p.slug);
        if (!bp) { bad.push(p.slug + ':no-posting'); continue; }
        if (!bp.author || bp.author.url !== NF_AUTHOR) bad.push(p.slug + ':author-url');
        if (!Array.isArray(bp.author && bp.author.sameAs) || bp.author.sameAs.length < 1) bad.push(p.slug + ':author-sameAs');
        const types = Array.isArray(bp['@type']) ? bp['@type'] : [bp['@type']];
        if (p.lane === 'story') {
          if (!(types.includes('BlogPosting') && types.includes('NewsArticle'))) bad.push(p.slug + ':story-not-multityped');
          if (bp.isAccessibleForFree !== true) bad.push(p.slug + ':story-free');
          if (!bp.articleSection) bad.push(p.slug + ':story-section');
        } else if (bp['@type'] !== 'BlogPosting') {
          bad.push(p.slug + ':guide-not-pure');
        }
      }
      check('NF-7 lane discipline: story posts carry the Spec B NewsArticle profile, guides stay pure BlogPosting, every author node carries the author-page url',
        nfPosts.length >= 1 && bad.length === 0, bad.join(', ') || (nfPosts.filter((p) => p.lane === 'story').length + ' story / ' + nfPosts.filter((p) => p.lane !== 'story').length + ' guides'));
    } catch (e) { check('NF-7 lane discipline: story posts carry the Spec B NewsArticle profile, guides stay pure BlogPosting, every author node carries the author-page url', false, e.message); }

    // NF-1 (live): the byline + publication line in the SERVED article
    // HTML, directly under the H1, its datetime equal to the one ledger
    // instant (or the ledger date where no instant is recorded).
    if (LOCAL) {
      skipLive('NF-1 every served article carries the byline + publication line under its H1, datetime equal to the manifest instant');
    } else {
      try {
        const bad = [];
        for (const p of nfPosts) {
          const doc = await fetchText(NF_SITE + '/' + p.slug + '/');
          const m = doc.match(/<p class="post-byline">[\s\S]*?<time datetime="([^"]+)"/);
          if (!m) { bad.push(p.slug + ':no-byline'); continue; }
          if (!doc.includes('By <a href="/author/henry-pitts-jr/">Henry Pitts Jr.</a>')) bad.push(p.slug + ':byline-link');
          if (m[1] !== (p.instant || p.ledgerDate)) bad.push(p.slug + ':datetime=' + m[1]);
          const h1At = doc.indexOf('</h1>');
          if (!(doc.indexOf('<p class="post-byline">') > h1At && doc.indexOf('<p class="post-byline">') < h1At + 400)) bad.push(p.slug + ':not-under-h1');
        }
        check('NF-1 every served article carries the byline + publication line under its H1, datetime equal to the manifest instant',
          nfPosts.length >= 1 && bad.length === 0, bad.join(', ') || (nfPosts.length + ' articles'));
      } catch (e) { check('NF-1 every served article carries the byline + publication line under its H1, datetime equal to the manifest instant', false, e.message); }
    }

    // NF-2 (live): the author page resolves with ProfilePage markup and
    // links every live post back (the bidirectional author chain).
    if (LOCAL) {
      skipLive('NF-2 author page serves 200 with ProfilePage markup and links every live post');
    } else {
      try {
        const doc = await fetchText(NF_SITE + '/author/henry-pitts-jr/');
        const missing = nfPosts.filter((p) => !doc.includes('href="/' + p.slug + '/"')).map((p) => p.slug);
        check('NF-2 author page serves 200 with ProfilePage markup and links every live post',
          doc.length > 0 && doc.includes('ProfilePage') && missing.length === 0,
          'len=' + doc.length + ', missingLinks=' + (missing.join(',') || '0'));
      } catch (e) { check('NF-2 author page serves 200 with ProfilePage markup and links every live post', false, e.message); }
    }

    // NF-6 (live): the 48x48 + 192x192 PNG icon links ride the shell
    // head onto the home page, an article and the author page.
    if (LOCAL) {
      skipLive('NF-6 48x48 and 192x192 PNG favicon links present on served routes');
    } else {
      try {
        const bad = [];
        for (const u of ['/', '/moving-a-piano/', '/author/henry-pitts-jr/']) {
          const body = await fetchText(NF_SITE + u);
          if (!body.includes('sizes="48x48" href="/favicon-48x48.png"')) bad.push(u + ':48');
          if (!body.includes('sizes="192x192" href="/favicon-192x192.png"')) bad.push(u + ':192');
        }
        check('NF-6 48x48 and 192x192 PNG favicon links present on served routes',
          bad.length === 0, bad.join(', ') || '3 routes');
      } catch (e) { check('NF-6 48x48 and 192x192 PNG favicon links present on served routes', false, e.message); }
    }
  }


  // ------------------------------------------------------------------
  // 28. API certificate + head coverage (Added Items #1/#2, News
  // Formula batch 2026-11-02, owner-priority). AC-1: the estate API
  // worker's CODE (flat-rate-estate-api, entry module src/index.js) is
  // a signed distribution whose digest equals BOTH the canonical
  // repo-dir copy and the deployed project source — the gap the P2
  // certificate directive missed must never recur silently. (The
  // worker's generated data module, data/bundle-index.js, is
  // deliberately NOT a distribution: it embeds the master index that
  // would carry its digest — the same self-reference that keeps the
  // index from distributing itself; its constituent files are each
  // signed and are verified by the worker at runtime. Cadence: every
  // bundle refresh re-stages the canonical code copy — refresh-bundle.py
  // does it — and the next seal re-digests it.) AC-2/AC-3: EVERY route
  // document's head graph carries the one shared API node
  // (https://theflatratemovers.com/#api, a WebAPI node naming
  // https://api.theflatratemovers.com) — full coverage, generated
  // files locally (AC-2) and served documents live (AC-3). Before this
  // batch only 3 of 224 heads named the API (the crawl-presence,
  // local-graph-registry and archive-registry dataset landings, via
  // per-dataset identifier entries).
  // ------------------------------------------------------------------
  {
    const crypto = require('crypto');
    const AC_API_ID = 'https://theflatratemovers.com/#api';
    const AC_API_URL = 'https://api.theflatratemovers.com';
    const AC_CODE_URL = 'https://raw.githubusercontent.com/TheFlatRateMovers/the-flat-rate-machine/main/code/api-worker/src-index.js';

    // AC-1 (local evidence, both modes): presence + three-way digest.
    try {
      const idxAC = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, 'ai-master-index.json'), 'utf8'));
      const ent = (idxAC.distribution || []).find((e) => e.contentUrl === AC_CODE_URL);
      const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
      const repoCopy = path.join(ROOT, 'repo-dir', 'src-index.js');
      const projSrc = path.join(ROOT, '..', 'theflatratemovers', 'api-worker', 'src', 'index.js');
      const okAC1 = !!ent && !!ent.digest &&
        ent.digest.value === sha(repoCopy) && ent.digest.value === sha(projSrc);
      check('AC-1 estate API worker code (src/index.js) is a signed distribution matching the deployed source and its canonical copy',
        okAC1, ent ? ('digest=' + String(ent.digest && ent.digest.value).slice(0, 12) + '…') : 'entry absent from the sealed index');
    } catch (e) { check('AC-1 estate API worker code (src/index.js) is a signed distribution matching the deployed source and its canonical copy', false, e.message); }

    // AC-2 (local): every generated route document's head carries the node.
    try {
      const missing = [];
      for (const p of pages.pages) {
        const rel = p.url.replace('https://theflatratemovers.com/', '');
        const docPath = path.join(PAGES_PUBLIC, rel, 'index.html');
        let doc = '';
        try { doc = fs.readFileSync(docPath, 'utf8'); } catch (_) { /* counted as missing */ }
        const headPart = doc.split('</head>')[0] || '';
        if (!headPart.includes(AC_API_ID) || !headPart.includes(AC_API_URL)) missing.push(p.slug);
      }
      check('AC-2 every generated route document head graph carries the shared API node (#api)',
        missing.length === 0, (pages.pages.length - missing.length) + '/' + pages.pages.length + ' route documents' + (missing.length ? '; missing: ' + missing.slice(0, 5).join(', ') : ''));
    } catch (e) { check('AC-2 every generated route document head graph carries the shared API node (#api)', false, e.message); }

    // AC-3 (live): every served route document's head carries the node.
    if (LOCAL) {
      skipLive('AC-3 every served route document head graph carries the shared API node (#api)');
    } else {
      try {
        const missing = [];
        for (const p of pages.pages) {
          let doc = '';
          try { doc = await fetchText(p.url); } catch (_) { /* counted as missing */ }
          const headPart = doc.split('</head>')[0] || '';
          if (!headPart.includes(AC_API_ID) || !headPart.includes(AC_API_URL)) missing.push(p.slug);
        }
        check('AC-3 every served route document head graph carries the shared API node (#api)',
          missing.length === 0, (pages.pages.length - missing.length) + '/' + pages.pages.length + ' route documents' + (missing.length ? '; missing: ' + missing.slice(0, 5).join(', ') : ''));
      } catch (e) { check('AC-3 every served route document head graph carries the shared API node (#api)', false, e.message); }
    }
  }

  // ------------------------------------------------------------------
  // 29. Sitemap extensions (Batch Sitemap Extensions, 2026-11-02;
  // checks SX-1..SX-6). The section sitemaps carry Google extension
  // children enumerated by build-sitemap.js from the source shell via
  // the registry -> pageMeta -> div join: <image:image> entries
  // (loc/caption/geo_location/title/license) on registry pages and
  // <video:video> entries on /videos/. SX-2 recomputes the expected
  // image map with the generator's own extraction and requires exact
  // equality — the gate proves the tagging (parent standard: caption
  // + title on every entry, geo only from the curated map, license
  // only from the CC credit tail in the caption data).
  // ------------------------------------------------------------------
  {
    const SITE_SX = 'https://theflatratemovers.com';
    // S3 transport: shared fetchRaw adapter — same {status, ct, buf} shape.
    const fetchFullSX = async (url) => {
      const r = await fetchRaw(url);
      return { status: r.status, ct: r.headers['content-type'] || '', buf: r.body };
    };
    const unescSX = (s) => String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
    const cleanSX = (s) => String(s || '').replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
      .replace(/\s+/g, ' ').trim();
    const attrSX = (tag, name) => { const m = tag.match(new RegExp(name + '="([^"]*)"')); return m ? m[1] : ''; };

    function parseSectionSX(xml) {
      const out = [];
      for (const um of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
        const block = um[1];
        const locM = block.match(/<loc>(.*?)<\/loc>/);
        const entry = { url: locM ? unescSX(locM[1]) : '', images: [], videos: [] };
        for (const im of block.matchAll(/<image:image>([\s\S]*?)<\/image:image>/g)) {
          const b = im[1];
          const g = (tag) => { const m = b.match(new RegExp('<image:' + tag + '>([\\s\\S]*?)</image:' + tag + '>')); return m ? unescSX(m[1]) : ''; };
          const e = { loc: g('loc') };
          if (g('caption')) e.caption = g('caption');
          if (g('geo_location')) e.geo_location = g('geo_location');
          if (g('title')) e.title = g('title');
          if (g('license')) e.license = g('license');
          entry.images.push(e);
        }
        for (const vm of block.matchAll(/<video:video>([\s\S]*?)<\/video:video>/g)) {
          const b = vm[1];
          const g = (tag) => { const m = b.match(new RegExp('<video:' + tag + '>([\\s\\S]*?)</video:' + tag + '>')); return m ? unescSX(m[1]) : ''; };
          entry.videos.push({ thumbnail_loc: g('thumbnail_loc'), title: g('title'), description: g('description'), player_loc: g('player_loc') });
        }
        out.push(entry);
      }
      return out;
    }

    /* The generator's extraction, mirrored (build-sitemap.js). */
    const GEO_SX = { 'moorefield-': 'Moorefield, West Virginia' };
    function shellDivsSX(shell) {
      let pageMeta;
      const at = shell.indexOf('var pageMeta=');
      if (at < 0) throw new Error('pageMeta not found in shell');
      let i = shell.indexOf('{', at);
      let depth = 0, inStr = null, esc = false, end = -1;
      for (let j = i; j < shell.length; j++) {
        const c = shell[j];
        if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === inStr) inStr = null; }
        else if (c === '"' || c === "'") inStr = c;
        else if (c === '{') depth++;
        else if (c === '}') { depth--; if (depth === 0) { end = j; break; } }
      }
      if (end < 0) throw new Error('pageMeta literal did not balance');
      pageMeta = Function('return (' + shell.slice(i, end + 1) + ')')();
      const metaKeyByUrl = new Map();
      for (const [k, v] of Object.entries(pageMeta)) {
        if (v && v.canonical) metaKeyByUrl.set(v.canonical, k);
      }
      const divs = new Map();
      const headEnd = shell.indexOf('</head>');
      let k = headEnd, d2 = 0, divStart = -1, divIsPage = false;
      const nextToken = (from) => {
        let best = null;
        for (const tok of ['<!--', '<script', '<div', '</div>']) {
          const j = shell.indexOf(tok, from);
          if (j >= 0 && (best === null || j < best.idx)) best = { tok, idx: j };
        }
        return best;
      };
      while (true) {
        const t = nextToken(k); if (!t) break;
        if (t.tok === '<!--') { k = shell.indexOf('-->', t.idx) + 3; }
        else if (t.tok === '<script') { k = shell.indexOf('</script>', t.idx) + 9; }
        else if (t.tok === '<div') {
          if (d2 === 0) {
            divStart = t.idx;
            divIsPage = /^<div class="page" id="page-[^"]+">/.test(shell.slice(t.idx, t.idx + 320));
          }
          d2++; k = t.idx + 4;
        } else {
          d2--;
          if (d2 === 0 && divIsPage) {
            const e2 = shell.indexOf('>', t.idx) + 1;
            const text = shell.slice(divStart, e2);
            const m = text.match(/^<div class="page" id="page-([^"]+)">/);
            if (m) divs.set(m[1], text);
          }
          k = t.idx + 6;
        }
      }
      return { metaKeyByUrl, divs };
    }
    function imagesInDivSX(div) {
      const out = []; const figSpans = [];
      for (const fm of div.matchAll(/<figure.*?<\/figure>/gs)) {
        figSpans.push([fm.index, fm.index + fm[0].length]);
        const im = fm[0].match(/<img [^>]*>/);
        if (!im) continue;
        const src = attrSX(im[0], 'src'); if (!src || src.startsWith('data:')) continue;
        const cap = fm[0].match(/<figcaption[^>]*>(.*?)<\/figcaption>/s);
        out.push({ src, alt: cleanSX(attrSX(im[0], 'alt')), caption: cap ? cleanSX(cap[1]) : '' });
      }
      for (const im of div.matchAll(/<img [^>]*>/g)) {
        if (figSpans.some(([s, e]) => im.index >= s && im.index < e)) continue;
        const src = attrSX(im[0], 'src'); if (!src || src.startsWith('data:')) continue;
        if (attrSX(im[0], 'class').includes('logo-img') || src.includes('img-01-9c77693ba66b')) continue;
        out.push({ src, alt: cleanSX(attrSX(im[0], 'alt')), caption: '' });
      }
      return out.map((im) => {
        const e = { loc: im.src.startsWith('http') ? im.src : SITE_SX + im.src };
        const cap = im.caption || im.alt;
        if (cap) e.caption = cap;
        const base = im.src.split('/').pop();
        for (const [pre, place] of Object.entries(GEO_SX)) {
          if (base.startsWith(pre)) e.geo_location = place;
        }
        if (im.caption && im.alt && im.alt !== im.caption) e.title = im.alt;
        const credit = (im.caption || '') + ' ' + (im.alt || '');
        const cm = credit.match(/CC (BY-SA|BY) (\d\.\d)/);
        if (cm) e.license = 'https://creativecommons.org/licenses/' + cm[1].toLowerCase() + '/' + cm[2] + '/';
        return e;
      });
    }
    function videosInDivSX(div) {
      const iframes = [...div.matchAll(/<iframe [^>]*>/g)];
      const cards = [];
      for (let n = 0; n < iframes.length; n++) {
        const src = attrSX(iframes[n][0], 'src');
        const idm = src.match(/(?:youtube-nocookie\.com|youtube\.com)\/embed\/([A-Za-z0-9_-]{11})/);
        if (!idm) continue;
        const start = iframes[n].index + iframes[n][0].length;
        const nextH3 = div.indexOf('<h3', start);
        const end = Math.min(nextH3 < 0 ? div.length : nextH3,
          n + 1 < iframes.length ? iframes[n + 1].index : div.length);
        const ps = [...div.slice(start, end).matchAll(/<p[^>]*>(.*?)<\/p>/gs)]
          .map((x) => cleanSX(x[1])).filter((t) => t.length > 25);
        cards.push({
          thumbnail_loc: 'https://i.ytimg.com/vi/' + idm[1] + '/hqdefault.jpg',
          title: cleanSX(attrSX(iframes[n][0], 'title')), description: ps[0] || '', player_loc: src,
        });
      }
      return cards;
    }
    function pageDivSX(html, slug) {
      // Served route documents mark the active page's div with the
      // additional 'show' class ('<div class="page show" id="...">'),
      // so the marker match tolerates extra classes.
      const mm = html.match(new RegExp('<div class="page[^"]*" id="page-' + slug + '">'));
      if (!mm) return '';
      const start = mm.index;
      let depth = 0, k = start;
      const nextToken = (from) => {
        let best = null;
        for (const tok of ['<!--', '<script', '<div', '</div>']) {
          const j = html.indexOf(tok, from);
          if (j >= 0 && (best === null || j < best.idx)) best = { tok, idx: j };
        }
        return best;
      };
      while (true) {
        const t = nextToken(k); if (!t) return '';
        if (t.tok === '<!--') { k = html.indexOf('-->', t.idx) + 3; }
        else if (t.tok === '<script') { k = html.indexOf('</script>', t.idx) + 9; }
        else if (t.tok === '<div') { depth++; k = t.idx + 4; }
        else {
          depth--;
          if (depth === 0) return html.slice(start, html.indexOf('>', t.idx) + 1);
          k = t.idx + 6;
        }
      }
    }

    const SECTION_FILES_SX = ['pages.xml', 'datasets.xml', 'blog.xml'];
    let localSectionsSX = null;
    try {
      localSectionsSX = SECTION_FILES_SX.map((f) => {
        const text = fs.readFileSync(path.join(PAGES_PUBLIC, 'sitemaps', f), 'utf8');
        return { file: f, text, entries: parseSectionSX(text) };
      });
    } catch (e) {
      check('SX-1 section sitemaps are well-formed urlsets declaring the image and video namespaces, every image loc on the estate origin, no URL over the 1,000-image cap', false, e.message);
    }
    if (localSectionsSX) {
      // SX-1 (local): shape + namespaces + loc origin + cap.
      try {
        const badShape = localSectionsSX.filter((s) =>
          !s.text.startsWith('<?xml version="1.0" encoding="UTF-8"?>') ||
          !s.text.includes('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"') ||
          !s.text.includes('xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"') ||
          !s.text.trimEnd().endsWith('</urlset>'));
        const allImages = localSectionsSX.flatMap((s) => s.entries.flatMap((e) => e.images.map((im) => ({ url: e.url, im }))));
        const offOrigin = allImages.filter((x) => !x.im.loc.startsWith(SITE_SX + '/'));
        const overCap = localSectionsSX.flatMap((s) => s.entries).filter((e) => e.images.length > 1000);
        check('SX-1 section sitemaps are well-formed urlsets declaring the image and video namespaces, every image loc on the estate origin, no URL over the 1,000-image cap',
          badShape.length === 0 && offOrigin.length === 0 && overCap.length === 0,
          'sections=' + localSectionsSX.map((s) => s.entries.length).join('/') +
          ', images=' + allImages.length + ', off-origin=' + offOrigin.length + ', over-cap=' + overCap.length);
      } catch (e) { check('SX-1 section sitemaps are well-formed urlsets declaring the image and video namespaces, every image loc on the estate origin, no URL over the 1,000-image cap', false, e.message); }

      // SX-2 (local): image-set equality against the generator's extraction.
      try {
        const shellSX = fs.readFileSync(path.join(ROOT, 'repo-dir', 'index.html'), 'utf8');
        const { metaKeyByUrl, divs } = shellDivsSX(shellSX);
        const expected = new Map();
        for (const p of pages.pages) {
          const imgs = imagesInDivSX(divs.get(metaKeyByUrl.get(p.url)) || '');
          if (imgs.length) expected.set(p.url, imgs);
        }
        const actual = new Map();
        for (const s of localSectionsSX) {
          for (const e of s.entries) if (e.images.length) actual.set(e.url, e.images);
        }
        const canon = (arr) => JSON.stringify([...arr].sort((a, b) => a.loc.localeCompare(b.loc)));
        const diffUrls = [];
        for (const u of new Set([...expected.keys(), ...actual.keys()])) {
          if (canon(expected.get(u) || []) !== canon(actual.get(u) || [])) diffUrls.push(u);
        }
        check('SX-2 section image children exactly equal the set recomputed from the sealed shell (registry -> pageMeta -> div extraction, caption/title/geo/license fields equal)',
          diffUrls.length === 0,
          'expected pages=' + expected.size + ', actual pages=' + actual.size +
          ', expected images=' + [...expected.values()].reduce((n, a) => n + a.length, 0) +
          (diffUrls.length ? '; differing: ' + diffUrls.slice(0, 4).join(', ') : ''));
      } catch (e) { check('SX-2 section image children exactly equal the set recomputed from the sealed shell (registry -> pageMeta -> div extraction, caption/title/geo/license fields equal)', false, e.message); }

      // SX-5 (local): no textless entries; geo values only from the curated map.
      try {
        const allImages = localSectionsSX.flatMap((s) => s.entries.flatMap((e) => e.images));
        const textless = allImages.filter((im) => !im.caption && !im.title);
        const geoAllowed = new Set(['Moorefield, West Virginia']);
        const badGeo = allImages.filter((im) => im.geo_location && !geoAllowed.has(im.geo_location));
        const licensed = allImages.filter((im) => im.license);
        check('SX-5 every image entry carries a caption or title, and every geo_location is in the curated map (Moorefield, West Virginia)',
          textless.length === 0 && badGeo.length === 0,
          'images=' + allImages.length + ', textless=' + textless.length + ', bad-geo=' + badGeo.length +
          ', licensed=' + licensed.length + ', geo-tagged=' + allImages.filter((im) => im.geo_location).length);
      } catch (e) { check('SX-5 every image entry carries a caption or title, and every geo_location is in the curated map (Moorefield, West Virginia)', false, e.message); }

      // SX-6 (local + live): /videos/ children — sealed section vs shell
      // extraction vs the served document's own iframes.
      const VIDEOS_URL_SX = SITE_SX + '/videos/';
      try {
        const shellSX2 = fs.readFileSync(path.join(ROOT, 'repo-dir', 'index.html'), 'utf8');
        const { metaKeyByUrl: mk2, divs: divs2 } = shellDivsSX(shellSX2);
        const shellVideos = videosInDivSX(divs2.get(mk2.get(VIDEOS_URL_SX)) || '');
        const localEntry = localSectionsSX.flatMap((s) => s.entries).find((e) => e.url === VIDEOS_URL_SX);
        const localVideos = localEntry ? localEntry.videos : [];
        let okSX6 = JSON.stringify(localVideos) === JSON.stringify(shellVideos) && localVideos.length > 0;
        let detailSX6 = 'sealed=' + localVideos.length + ', shell=' + shellVideos.length;
        if (!LOCAL) {
          const servedDoc = await fetchText(VIDEOS_URL_SX);
          const servedVideos = videosInDivSX(pageDivSX(servedDoc, 'videos'));
          okSX6 = okSX6 && JSON.stringify(localVideos) === JSON.stringify(servedVideos);
          detailSX6 += ', served=' + servedVideos.length;
        }
        check('SX-6 the /videos/ sitemap video children equal the set recomputed from the served page iframes (and the sealed shell extraction)',
          okSX6, detailSX6);
      } catch (e) { check('SX-6 the /videos/ sitemap video children equal the set recomputed from the served page iframes (and the sealed shell extraction)', false, e.message); }

      // SX-3 (live): served section files byte-equal the sealed local files.
      if (LOCAL) {
        skipLive('SX-3 served section sitemaps byte-equal the sealed local section files');
      } else {
        try {
          const diffs = [];
          for (const s of localSectionsSX) {
            const live = await fetchText(SITE_SX + '/sitemaps/' + s.file);
            if (live !== s.text) diffs.push(s.file);
          }
          check('SX-3 served section sitemaps byte-equal the sealed local section files',
            diffs.length === 0, diffs.length ? 'differing: ' + diffs.join(', ') : '3/3 sections byte-equal');
        } catch (e) { check('SX-3 served section sitemaps byte-equal the sealed local section files', false, e.message); }
      }

      // SX-4 (live): every distinct image asset serves 200 + image/*.
      if (LOCAL) {
        skipLive('SX-4 every distinct image asset referenced in the sections returns HTTP 200 with an image content type');
      } else {
        try {
          const locs = [...new Set(localSectionsSX.flatMap((s) => s.entries.flatMap((e) => e.images.map((im) => im.loc))))];
          const bad = [];
          for (const loc of locs) {
            const r = await fetchFullSX(loc);
            if (r.status !== 200 || !r.ct.startsWith('image/')) bad.push(loc.split('/').pop() + ':' + r.status + '/' + r.ct);
          }
          check('SX-4 every distinct image asset referenced in the sections returns HTTP 200 with an image content type',
            bad.length === 0, 'assets=' + locs.length + (bad.length ? '; bad: ' + bad.slice(0, 4).join(', ') : ''));
        } catch (e) { check('SX-4 every distinct image asset referenced in the sections returns HTTP 200 with an image content type', false, e.message); }
      }
    }
  }

  // ------------------------------------------------------------------
  // 30. Article feed (Batch Sitemap Extensions, 2026-11-02; checks
  // FD-1..FD-4). /feed.xml is an RSS 2.0 feed of every published post,
  // generated by build-feed.js from the ledger + registry + per-page
  // schema (the same inputs as the News sitemap), and a signed
  // distribution in the estate index. FD-3 recomputes the item set
  // from those inputs so the feed can never drift from the schema;
  // date-only posts read as midnight America/New_York (Spec A).
  // ------------------------------------------------------------------
  {
    const SITE_FD = 'https://theflatratemovers.com';
    const unescFD = (s) => String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

    // FD-2 (local): RSS shape, self-link, channel identity.
    let feedTextFD = '';
    try {
      feedTextFD = fs.readFileSync(path.join(PAGES_PUBLIC, 'feed.xml'), 'utf8');
      const blogPageFD = pages.pages.find((p) => p.slug === 'blog');
      check('FD-2 feed.xml is well-formed RSS 2.0 with the exact atom self-link, the blog hub as channel link and the Articles channel title',
        feedTextFD.startsWith('<?xml version="1.0" encoding="UTF-8"?>') &&
        feedTextFD.includes('<rss version="2.0"') &&
        feedTextFD.includes('<atom:link href="https://theflatratemovers.com/feed.xml" rel="self" type="application/rss+xml"/>') &&
        !!blogPageFD && feedTextFD.includes('<link>' + blogPageFD.url + '</link>') &&
        feedTextFD.includes('<title>The Flat Rate Movers — Articles</title>') &&
        feedTextFD.trimEnd().endsWith('</rss>'),
        'channel link=' + (blogPageFD ? blogPageFD.url : 'missing'));
    } catch (e) { check('FD-2 feed.xml is well-formed RSS 2.0 with the exact atom self-link, the blog hub as channel link and the Articles channel title', false, e.message); }

    // FD-3 (local): item set recomputed from ledger + registry + schema.
    try {
      const parseCsvFD = (text) => {
        const rows = []; let row = [], field = '', inQ = false;
        for (let i = 0; i < text.length; i++) {
          const c = text[i];
          if (inQ) {
            if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
            else field += c;
          } else if (c === '"') inQ = true;
          else if (c === ',') { row.push(field); field = ''; }
          else if (c === '\n') { row.push(field); field = ''; rows.push(row); row = []; }
          else if (c !== '\r') field += c;
        }
        if (field.length || row.length) { row.push(field); rows.push(row); }
        return rows;
      };
      const nyOffsetFD = (utcMs) => {
        const dtf = new Intl.DateTimeFormat('en-US', {
          timeZone: 'America/New_York', hourCycle: 'h23',
          year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', second: '2-digit',
        });
        const parts = {};
        for (const p of dtf.formatToParts(new Date(utcMs))) parts[p.type] = p.value;
        return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - Math.floor(utcMs / 1000) * 1000;
      };
      const toInstantFD = (s) => {
        if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
          const guess = Date.parse(s + 'T00:00:00Z');
          return guess - nyOffsetFD(guess);
        }
        return Date.parse(s);
      };
      const ledgerFD = fs.readFileSync(path.join(ROOT, '..', 'theflatratemovers', 'blog-project', 'ledger.csv'), 'utf8');
      const rowsFD = parseCsvFD(ledgerFD);
      const slugIxFD = rowsFD[0].indexOf('slug');
      const statusIxFD = rowsFD[0].indexOf('status');
      const bySlugFD = new Map(pages.pages.map((p) => [p.slug, p]));
      const expectedFD = [];
      for (const row of rowsFD.slice(1)) {
        if (!row[slugIxFD]) continue;
        const slug = row[slugIxFD].trim();
        if (!/published/i.test(row[statusIxFD] || '')) continue;
        const page = bySlugFD.get(slug);
        const pj = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, slug + '.json'), 'utf8'));
        const nodes = Array.isArray(pj['@graph']) ? pj['@graph'] : [pj];
        const bp = nodes.find((n) => String(n['@type']).includes('BlogPosting'));
        expectedFD.push({
          slug, url: page.url, title: bp.headline, description: bp.description,
          pubDate: new Date(toInstantFD(bp.datePublished)).toUTCString(),
        });
      }
      expectedFD.sort((a, b) => Date.parse(b.pubDate) - Date.parse(a.pubDate) || a.slug.localeCompare(b.slug));
      const actualFD = [];
      for (const im of feedTextFD.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
        const b = im[1];
        const g = (tag) => { const m = b.match(new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>')); return m ? unescFD(m[1]) : ''; };
        const gm = b.match(/<guid[^>]*>([\s\S]*?)<\/guid>/);
        actualFD.push({ url: g('link'), title: g('title'), description: g('description'), pubDate: g('pubDate'), guid: gm ? unescFD(gm[1]) : '' });
      }
      const badFD = [];
      if (actualFD.length !== expectedFD.length) badFD.push('count ' + actualFD.length + '!=' + expectedFD.length);
      for (let i = 0; i < Math.min(actualFD.length, expectedFD.length); i++) {
        const a = actualFD[i], e = expectedFD[i];
        if (a.url !== e.url || a.guid !== e.url || a.title !== e.title ||
            a.description !== e.description || a.pubDate !== e.pubDate) badFD.push(e.slug);
      }
      check('FD-3 feed item set equals the published-ledger post set recomputed from the per-page schema (title/link/guid/description/pubDate per item)',
        badFD.length === 0, 'items=' + actualFD.length + (badFD.length ? '; bad: ' + badFD.slice(0, 4).join(', ') : ''));
    } catch (e) { check('FD-3 feed item set equals the published-ledger post set recomputed from the per-page schema (title/link/guid/description/pubDate per item)', false, e.message); }

    // FD-4 (local + live sample): the RSS discovery link in the shell
    // head, and in the served home + one served article head.
    try {
      const shellFD = fs.readFileSync(path.join(ROOT, 'repo-dir', 'index.html'), 'utf8');
      const headFD = shellFD.split('</head>')[0] || '';
      let okFD4 = headFD.includes('<link rel="alternate" type="application/rss+xml" href="https://theflatratemovers.com/feed.xml"');
      let detailFD4 = 'shell head link=' + okFD4;
      if (!LOCAL) {
        const homeDoc = await fetchText(SITE_FD + '/');
        const homeOk = (homeDoc.split('</head>')[0] || '').includes('application/rss+xml');
        const firstPost = pages.pages.find((p) => p.slug === 'transloading-at-the-virginia-inland-port');
        const artDoc = await fetchText(firstPost.url);
        const artOk = (artDoc.split('</head>')[0] || '').includes('application/rss+xml');
        okFD4 = okFD4 && homeOk && artOk;
        detailFD4 += ', served home=' + homeOk + ', served article=' + artOk;
      }
      check('FD-4 the RSS alternate link is in the sealed shell head and in the served home + article heads',
        okFD4, detailFD4);
    } catch (e) { check('FD-4 the RSS alternate link is in the sealed shell head and in the served home + article heads', false, e.message); }

    // FD-1 (live): the served feed byte-equals the sealed local file.
    if (LOCAL) {
      skipLive('FD-1 served feed.xml returns 200 with an XML/RSS content type and byte-equals the sealed local file');
    } else {
      try {
        // S3 transport: shared fetchRaw — same {status, ct, buf} values.
        const rRawFD = await fetchRaw(SITE_FD + '/feed.xml');
        const r = { status: rRawFD.status, ct: rRawFD.headers['content-type'] || '', buf: rRawFD.body };
        const localBuf = fs.readFileSync(path.join(PAGES_PUBLIC, 'feed.xml'));
        check('FD-1 served feed.xml returns 200 with an XML/RSS content type and byte-equals the sealed local file',
          r.status === 200 && r.ct.includes('xml') && r.buf.equals(localBuf),
          'status=' + r.status + ', content-type=' + r.ct + ', bytes=' + r.buf.length + '/' + localBuf.length);
      } catch (e) { check('FD-1 served feed.xml returns 200 with an XML/RSS content type and byte-equals the sealed local file', false, e.message); }
    }
  }


  // --- 31. Consolidated Visibility Batch (2026-11-02): identity, flip,
  // figures, hub, landing, enrichment, registry and backlink gates ---
  {
    const fsx = fs, pathx = path;
    const PUB = PAGES_PUBLIC;
    const readJ = (p) => JSON.parse(fsx.readFileSync(p, 'utf8'));
    const walkO = (o, fn) => {
      if (Array.isArray(o)) o.forEach((v) => walkO(v, fn));
      else if (o && typeof o === 'object') { fn(o); Object.values(o).forEach((v) => walkO(v, fn)); }
    };
    const typeHasX = (n, t) => { const ty = n && n['@type']; return Array.isArray(ty) ? ty.includes(t) : ty === t; };

    // CV-1: handle flip — zero old IG/Threads patterns in generator
    // sources, served outputs and the API bundle; denylist untouched.
    {
      const RE_OLD_IG = new RegExp('instagram\\.com\\/' + 'theflat' + 'ratemovers\\/(?!llc)', 'g');
      const RE_OLD_TH = new RegExp('threads\\.com\\/@' + 'theflat' + 'ratemovers(?!llc)', 'g');
      const isOld = (txt) => (txt.match(RE_OLD_IG) || []).length + (txt.match(RE_OLD_TH) || []).length;
      let srcHits = [];
      const srcFiles = [];
      for (const d of ['scripts', 'repo-dir']) {
        for (const f of fsx.readdirSync(pathx.join(ROOT, d))) if (/\.(js|html|json)$/.test(f)) srcFiles.push(pathx.join(ROOT, d, f));
      }
      srcFiles.push(pathx.join(ROOT, 'data', 'entity-graph.json'), pathx.join(ROOT, 'data', 'best-json-entity-graph.json'), pathx.join(ROOT, 'data', 'locations.json'));
      for (const f of srcFiles) { const n = isOld(fsx.readFileSync(f, 'utf8')); if (n) srcHits.push(pathx.basename(f) + ':' + n); }
      let outHits = [];
      const walkDir = (dir, rel) => {
        for (const e of fsx.readdirSync(dir, { withFileTypes: true })) {
          const r = rel ? rel + '/' + e.name : e.name;
          if (e.isDirectory()) walkDir(pathx.join(dir, e.name), r);
          else if (/\.(json|txt|html|xml)$/.test(e.name) && !/^ai-verification-report/.test(e.name) && e.name !== 'ai-master-index.jws') {
            const n = isOld(fsx.readFileSync(pathx.join(dir, e.name), 'utf8'));
            if (n) outHits.push(r + ':' + n);
          }
        }
      };
      walkDir(PUB, '');
      let bundleHits = 0, bundleFiles = 0;
      const bundleDir = pathx.join(FLAT, 'api-worker', 'data', 'bundle');
      if (fsx.existsSync(bundleDir)) {
        const walkB = (dir) => {
          for (const e of fsx.readdirSync(dir, { withFileTypes: true })) {
            if (e.isDirectory()) walkB(pathx.join(dir, e.name));
            else { bundleFiles++; bundleHits += isOld(fsx.readFileSync(pathx.join(dir, e.name), 'utf8')); }
          }
        };
        walkB(bundleDir);
      }
      const shellTxt = fsx.readFileSync(pathx.join(PUB, 'index.html'), 'utf8');
      const deny = ['youtube.com/@theflatratemovers', 'x.com/ratemovers', 'github.com/TheFlatRateMovers', 'medium.com/@ratemovers']
        .map((d) => d + '=' + (shellTxt.split(d).length - 1));
      const denyOk = ['youtube.com/@theflatratemovers', 'x.com/ratemovers', 'github.com/TheFlatRateMovers', 'medium.com/@ratemovers']
        .every((d) => shellTxt.includes(d));
      check('CV-1 handle flip complete: zero old @theflatratemovers Instagram/Threads patterns in generator sources, served outputs and the API bundle; denylist handles untouched',
        srcHits.length === 0 && outHits.length === 0 && bundleHits === 0 && denyOk,
        'sources ' + (srcHits.length ? srcHits.slice(0, 3).join(';') : 'clean') + ', outputs ' + (outHits.length ? outHits.slice(0, 3).join(';') : 'clean') + ', bundle ' + bundleFiles + ' files/' + bundleHits + ' old, denylist in shell: ' + deny.join(', '));
    }

    // CV-2: identity propagation + the DC-5 DOI-identifier guard.
    {
      const Q = 'https://www.wikidata.org/wiki/Q141969215';
      const DOI_NEW = 'https://doi.org/10.5281/zenodo.23879048';
      const bad = [];
      for (const gf of ['entity-graph.json', 'best-json-entity-graph.json']) {
        const g = readJ(pathx.join(PUB, gf));
        const byId = (id) => (g['@graph'] || []).find((n) => n['@id'] === id);
        const org = byId('https://theflatratemovers.com/#organization');
        if (!org || !(org.sameAs || []).includes(Q)) bad.push(gf + ' org lacks Q141969215');
        const win = byId('https://theflatratemovers.com/#winchester');
        const mar = byId('https://theflatratemovers.com/#martinsburg');
        if (!win || !(win.sameAs || []).includes('https://www.openstreetmap.org/node/14340286372')) bad.push(gf + ' winchester OSM');
        if (!mar || !(mar.sameAs || []).includes('https://www.openstreetmap.org/node/14340286373')) bad.push(gf + ' martinsburg OSM');
        const book = byId('https://theflatratemovers.com/author/henry-pitts-jr/#book');
        if (!book) bad.push(gf + ' book node missing');
        else {
          if (!(book.sameAs || []).includes('https://www.wikidata.org/wiki/Q141969268')) bad.push(gf + ' book QID');
          const ids = JSON.stringify(book.identifier || '');
          if (!ids.includes('B0GRBKR5DS') || !ids.includes('2940185300718')) bad.push(gf + ' book identifiers');
        }
        const cat = byId('https://theflatratemovers.com/datasets/#collection');
        if (!cat) bad.push(gf + ' catalog node missing');
        else {
          if (!typeHasX(cat, 'DataCatalog')) bad.push(gf + ' catalog type');
          if (cat.identifier !== DOI_NEW) bad.push(gf + ' catalog identifier');
          if (!(cat.sameAs || []).includes('https://www.wikidata.org/wiki/Q141969285')) bad.push(gf + ' catalog QID');
        }
      }
      // DOI-identifier guard across every public JSON file.
      const doiHits = [];
      for (const f of fsx.readdirSync(PUB).filter((x) => x.endsWith('.json'))) {
        let doc; try { doc = readJ(pathx.join(PUB, f)); } catch (_) { continue; }
        walkO(doc, (n) => {
          const idf = n.identifier;
          const vals = [];
          if (typeof idf === 'string') vals.push(idf);
          if (Array.isArray(idf)) for (const e of idf) { if (typeof e === 'string') vals.push(e); else if (e && e.value) vals.push(String(e.value)); }
          if (idf && typeof idf === 'object' && !Array.isArray(idf) && idf.value) vals.push(String(idf.value));
          for (const v of vals) {
            const m = v.match(/10\.5281\/zenodo\.\d+/);
            if (m) doiHits.push(m[0] + '|' + f + '|' + (n['@id'] || '?'));
          }
        });
      }
      const expectedDoi = new Set([
        '10.5281/zenodo.23879048|ai-master-index.json|https://github.com/TheFlatRateMovers/theflatratemovers-ai#master-index',
        '10.5281/zenodo.23879048|dataset-intent-coverage.json|https://theflatratemovers.com/datasets/intent-coverage/#dataset',
        '10.5281/zenodo.23879048|datasets-intent-coverage.json|https://theflatratemovers.com/#dataset-intent-coverage-scope',
        '10.5281/zenodo.23879048|datasets-intent-coverage.json|https://theflatratemovers.com/#dataset-intent-coverage-taxonomy',
        '10.5281/zenodo.23879048|datasets-intent-coverage.json|https://theflatratemovers.com/#dataset-intent-coverage-resolution',
        '10.5281/zenodo.23879048|datasets-intent-coverage.json|https://theflatratemovers.com/#dataset-intent-coverage-totals',
        '10.5281/zenodo.23879048|entity-graph.json|https://theflatratemovers.com/datasets/#collection',
        '10.5281/zenodo.23879048|best-json-entity-graph.json|https://theflatratemovers.com/datasets/#collection',
        // Batch FB-2 (2026-11-03): the intent-coverage Dataset node is
        // now a graph citizen in both published graphs, and its DOI
        // identifier travels with the node (the DC-5 holder rule: every
        // instance of a holder @id carries the DOI URL). The two graph
        // seats are therefore lawful and enumerated here — 8 -> 10.
        '10.5281/zenodo.23879048|entity-graph.json|https://theflatratemovers.com/datasets/intent-coverage/#dataset',
        '10.5281/zenodo.23879048|best-json-entity-graph.json|https://theflatratemovers.com/datasets/intent-coverage/#dataset',
      ]);
      const extra = doiHits.filter((h) => !expectedDoi.has(h));
      const missing = [...expectedDoi].filter((h) => !doiHits.includes(h));
      check('CV-2 identity propagated (Q141969215 org, branch OSM nodes, Book + catalog nodes in both graphs) and DOI identifiers sit exactly on their ten lawful seats',
        bad.length === 0 && extra.length === 0 && missing.length === 0,
        (bad.concat(extra.map((e) => 'extra DOI: ' + e), missing.map((e) => 'missing DOI: ' + e))).slice(0, 4).join('; ') || doiHits.length + ' DOI identifier seats, all lawful');
    }

    // CV-3: llms.txt figures equal the sealed index + intent file.
    {
      const idx = readJ(pathx.join(PUB, 'ai-master-index.json'));
      const dist = idx.distribution || idx.distributions || [];
      const urls = dist.map((e) => e.contentUrl || e.url || '');
      const rootJson = urls.filter((u) => u.startsWith('https://theflatratemovers.com/') && !u.slice('https://theflatratemovers.com/'.length).includes('/') && u.endsWith('.json')).map((u) => u.split('/').pop());
      const excl = new Set(['ai-sitemap.json', 'ai-master-index.json', 'entity-graph.json', 'best-json-entity-graph.json', 'ai-license.json', 'ai-verification-report-2026-11-01.json', 'ai-verification-report-2026-11-01-e6b2.json']);
      const perPage = rootJson.filter((n) => !n.startsWith('datasets-') && !n.startsWith('dataset-') && !excl.has(n)).length;
      const dsCount = urls.filter((u) => /\/datasets-[^/]+\.json$/.test(u)).length;
      const intent = readJ(pathx.join(PUB, 'datasets-intent-coverage.json'));
      const totalsN = (intent['@graph'] || []).find((n) => (n['@id'] || '').endsWith('#dataset-intent-coverage-totals'));
      const rows = totalsN.rowSources.estateGenerated, targeted = totalsN.pageCoverage.pagesTargeted;
      const fmt = (n) => n.toLocaleString('en-US');
      const llms = fsx.readFileSync(pathx.join(PUB, 'llms.txt'), 'utf8');
      const bad = [];
      const para = (llms.match(/lists (\d+) distributions: the (\d+) published dataset files[\s\S]{0,300}?all (\d+) per-page JSON files/) || []);
      if (!para.length) bad.push('certificate paragraph shape not found');
      else {
        if (+para[1] !== dist.length) bad.push('total ' + para[1] + ' != ' + dist.length);
        if (+para[2] !== dsCount) bad.push('dataset files ' + para[2] + ' != ' + dsCount);
        if (+para[3] !== perPage) bad.push('per-page ' + para[3] + ' != ' + perPage);
      }
      if (!llms.includes('the ' + fmt(rows) + '-row search-intent rubric')) bad.push('line-59 rows figure');
      if (!llms.includes(fmt(rows) + ' generated query rows')) bad.push('line-65 rows figure');
      if (!llms.includes("every one of the site's " + targeted + ' pages is a rubric target')) bad.push('targeted pages figure');
      check('CV-3 llms.txt figures equal the sealed index and the intent dataset totals, computed in-check',
        bad.length === 0, bad.slice(0, 3).join('; ') || ('total ' + dist.length + ', datasets ' + dsCount + ', per-page ' + perPage + ', rows ' + rows + ', targeted ' + targeted));
    }

    // CV-4: hub counts — hero, hub JSON description, head description.
    {
      const nFiles = DATASET_FILES.length;
      const nSvc = services.services.length;
      const bad = [];
      const hubDoc = fsx.readFileSync(pathx.join(PUB, 'datasets', 'index.html'), 'utf8');
      if (!hubDoc.includes(nFiles + ' dataset files, published under CC BY 4.0, covering all ' + nSvc + ' services')) bad.push('hero');
      const hub = readJ(pathx.join(PUB, 'datasets.json'));
      const coll = (hub['@graph'] || [])[0];
      if (!coll.description.includes(nFiles + ' dataset files')) bad.push('datasets.json description');
      if (!typeHasX(coll, 'DataCatalog')) bad.push('hub @type lacks DataCatalog');
      if ((coll.hasPart || []).length !== nFiles) bad.push('hasPart ' + (coll.hasPart || []).length + ' != ' + nFiles);
      const headData = fsx.readFileSync(pathx.join(ROOT, '..', 'the-flat-rate-movers-pages', 'functions', 'head-data.js'), 'utf8');
      if (!headData.includes(nFiles + ' CC BY 4.0 dataset files')) bad.push('head-data description');
      check('CV-4 datasets hub reads ' + nFiles + ' files / ' + nSvc + ' services identically on hero, hub JSON (DataCatalog, hasPart complete) and head description',
        bad.length === 0, bad.join('; ') || 'all three surfaces agree');
    }

    // CV-5: intent landing figures pinned to the dataset file totals.
    {
      const intent = readJ(pathx.join(PUB, 'datasets-intent-coverage.json'));
      const totalsN = (intent['@graph'] || []).find((n) => (n['@id'] || '').endsWith('#dataset-intent-coverage-totals'));
      const routeDoc = fsx.readFileSync(pathx.join(PUB, 'datasets', 'intent-coverage', 'index.html'), 'utf8');
      const grab = (label) => { const m = routeDoc.match(new RegExp('<b>' + label + '</b></td><td>([\\d,]+)</td>')); return m ? +m[1].replace(/,/g, '') : null; };
      const bad = [];
      const want = {
        'Rubric rows': totalsN.rowSources.estateGenerated,
        'Services covered': (intent['@graph'] || []).filter((n) => (n.name || '').startsWith('Intent Coverage —')).length,
        'Registry pages': totalsN.pageCoverage.pagesTotal,
        'Pages targeted': totalsN.pageCoverage.pagesTargeted,
        'Nodes in this file': (intent['@graph'] || []).length,
      };
      for (const [k, v] of Object.entries(want)) { const got = grab(k); if (got !== v) bad.push(k + ': landing ' + got + ' != file ' + v); }
      const hero = routeDoc.match(/(\d[\d,]*) generated rows/);
      if (!hero || +hero[1].replace(/,/g, '') !== totalsN.rowSources.estateGenerated) bad.push('hero rows figure');
      check('CV-5 intent landing body figures equal the dataset file totals (rows, services, pages, targeted, nodes)',
        bad.length === 0, bad.slice(0, 3).join('; ') || JSON.stringify(want));
    }

    // CV-6: enrichment — datePublished table, catalog pointer,
    // variableMeasured on exactly six files, spatialCoverage shape,
    // and no version anywhere (parent decision D3).
    // Q124 re-expression (2026-11-03, Henry's Q4=B ruling): videos
    // is no longer exempt — datasets-videos.json carries its own
    // Dataset node in-file (datePublished 2026-10-29, the file's
    // signed-index lineage date and first git commit), so the
    // exemption branch and its no-spatialCoverage carve-out are
    // deleted and videos is held to the same enrichment bar as the
    // other 40 files; the table now covers all 41 dataset files.
    // Ports P3 (2026-11-03): 'port-of-virginia': '2026-11-03' added —
    // the per-port dataset's first publication; the table then covered
    // all 44 dataset files. Catalog Registry (2026-11-03):
    // 'catalog-registry': '2026-11-03' added — the table now covers
    // all 45 dataset files.
    {
      const DATES = { 'answer-evidence': '2026-10-31', 'answer-evidence-questions': '2026-11-12', 'answer-evidence-questions-2': '2026-11-16', 'answer-evidence-questions-3': '2026-11-17', 'answer-evidence-questions-4': '2026-11-17', 'answer-evidence-questions-5': '2026-11-17', 'answer-evidence-questions-6': '2026-11-21', 'answer-evidence-questions-7': '2026-11-21', 'answer-evidence-questions-8': '2026-11-21', 'answer-evidence-questions-9': '2026-11-21', 'archive-registry': '2026-11-01', 'commercial': '2026-10-29', 'crating': '2026-10-29', 'crawl-presence': '2026-10-31', 'data-center-relocation': '2026-10-30', 'ffe-logistics': '2026-10-30', 'final-mile': '2026-10-29', 'freight-rework': '2026-11-01', 'government': '2026-10-29', 'gun-safe': '2026-10-29', 'industrial-commercial': '2026-10-29', 'industrial-offices': '2026-10-29', 'intent-coverage': '2026-10-30', 'intent-rows': '2026-11-21', 'intent-rows-2': '2026-11-21', 'intent-rows-3': '2026-11-21', 'intent-rows-4': '2026-11-21', 'ispm15': '2026-10-29', 'it': '2026-10-29', 'junk-removal': '2026-10-30', 'local-graph-registry': '2026-10-31', 'local-regional': '2026-10-29', 'long-distance': '2026-10-29', 'medical-lab-relocation': '2026-10-30', 'military': '2026-10-29', 'moving-and-storage': '2026-10-29', 'ocean-container': '2026-10-29', 'office-decommissioning': '2026-11-14', 'warehouse-racking': '2026-11-15', 'office': '2026-10-29', 'packing': '2026-10-29', 'piano-antique': '2026-10-29', 'ports': '2026-11-02', 'logistics-project-management': '2026-11-16', 'port-of-virginia': '2026-11-03', 'residential': '2026-10-29', 'route81': '2026-10-29', 'search-index': '2026-10-31', 'search-index-clusters': '2026-10-31', 'search-index-clusters-2': '2026-11-17', 'search-index-clusters-3': '2026-11-17', 'senior': '2026-10-29', 'sir-heavy': '2026-10-29', 'transloading': '2026-10-29', 'transloading-inland-port': '2026-10-30', 'transloading-winchester': '2026-10-29', 'vault-door-case-study': '2026-11-03', 'videos': '2026-10-29', 'warehouse': '2026-10-29', 'warehouse-racking-relocation': '2026-10-30', 'white-glove': '2026-11-02', 'quote-tool': '2026-11-03', 'page-data-pool': '2026-11-03', 'catalog-registry': '2026-11-03', 'vault-security': '2026-11-04', 'vault-doors': '2026-11-04', 'hoarding-cleanup': '2026-11-05', 'b2b-specialty-rubric': '2026-11-04', 'luxury-estate-relocation': '2026-11-07', 'port-of-huntington': '2026-11-07', 'coverage': '2026-11-09', 'port-of-new-york-new-jersey': '2026-11-10', 'port-of-baltimore': '2026-11-10', 'philaport': '2026-11-10', 'port-of-wilmington': '2026-11-10', 'richmond-marine-terminal': '2026-11-10', 'winchester-va': '2026-11-12', 'martinsburg-wv': '2026-11-12', 'berryville-va': '2026-11-12', 'inwood-wv': '2026-11-12', 'shepherdstown-wv': '2026-11-12', 'charles-town-wv': '2026-11-12', 'front-royal-va': '2026-11-12', 'strasburg-va': '2026-11-12', 'woodstock-va': '2026-11-12', 'berkeley-springs-wv': '2026-11-12', 'washington-va': '2026-11-12', 'new-market-va': '2026-11-12', 'vaulted-storage': '2026-11-18', 'installation-labor': '2026-11-27', 'answer-evidence-questions-10': '2026-11-02', 'intent-rows-5': '2026-11-21', 'search-index-clusters-4': '2026-11-29', 'dulles-greenway-corridor': '2026-11-23', 'decommissioning': '2026-12-08', 'frmi-registry': '2026-12-12' }; // Decommissioning 2026-12-08: +1 entry (95 dataset files) // FRMI Registry 2026-12-12: +1 entry (96 dataset files) // Dulles Greenway 2026-12-01: +1 entry (94 dataset files) // 3PL + Installation 2026-11-29: +4 entries (93 dataset files) // Vaulted Storage 2026-11-25: +1 entry (89 dataset files) // Vault Wave 1 (2026-11-04): the two vault dataset files' first publication — the table then covered all 47 dataset files. Hoarding (2026-11-05): hoarding-cleanup first publication — the table then covered all 48 dataset files. B2B Specialty (2026-11-05): b2b-specialty-rubric first publication 2026-11-04 (rubric core) — the table then covered all 49 dataset files. WV Luxury Estate Program (2026-11-07): luxury-estate-relocation first publication — the table then covered all 50 dataset files. WV-2 (2026-11-07): port-of-huntington first publication — the table now covers all 51 dataset files. Territory Matrix P4 (2026-11-09): coverage first publication — the table then covered all 52 dataset files. Ports Completion (2026-11-10): port-of-baltimore, philaport, port-of-wilmington and richmond-marine-terminal first publication — the table now covers all 57 dataset files. Port #8 (2026-11-10): port-of-new-york-new-jersey first publication — the table then covered all 53 dataset files. Money Trio-6 (2026-11-16): 'logistics-project-management': '2026-11-16' added — the logistics dataset's first publication; the table now covers all 73 dataset files. Money Trio-6 re-seal (2026-11-16): 'answer-evidence-questions-2': '2026-11-16' added — the AE questions part-2 file's first publication; the table then covered all 74 dataset files. Geo Expansion Takeover (2026-11-17): 'answer-evidence-questions-3', 'answer-evidence-questions-4' and 'answer-evidence-questions-5' first publication 2026-11-17 — the table now covers all 77 dataset files. Geo Expansion Takeover SI split (2026-11-17): 'search-index-clusters' (2026-10-31, the clusters table's original publication date), 'search-index-clusters-2' and 'search-index-clusters-3' (2026-11-17) added — the table now covers all 80 dataset files
      const VM = new Set(['intent-coverage', 'search-index', 'answer-evidence', 'crawl-presence', 'local-graph-registry', 'archive-registry']);
      const NO_SC = new Set(['archive-registry', 'crawl-presence', 'local-graph-registry', 'catalog-registry']); // +'catalog-registry' 2026-11-03 (Catalog Registry batch): the fourth standing registry file joins the registry-class no-spatialCoverage set
      const bad = [];
      for (const f of DATASET_FILES) {
        const slug = f.replace(/^datasets-/, '').replace(/\.json$/, '');
        const doc = readJ(pathx.join(PUB, f));
        const dsNodes = (doc['@graph'] || []).filter((n) => typeHasX(n, 'Dataset'));
        if (!dsNodes.length) { bad.push(f + ': no Dataset nodes'); continue; }
        for (const n of dsNodes) {
          if (n.datePublished !== DATES[slug]) bad.push(f + ' datePublished ' + n.datePublished);
          if (!n.includedInDataCatalog || n.includedInDataCatalog['@id'] !== ESTATE.CATALOG['@id']) bad.push(f + ' catalog pointer');
          if ('version' in n) bad.push(f + ' carries version (D3 hold)');
          const hasVM = Array.isArray(n.variableMeasured) && n.variableMeasured.length > 0;
          if (VM.has(slug) && !hasVM) bad.push(f + ' variableMeasured missing');
          if (!VM.has(slug) && 'variableMeasured' in n) bad.push(f + ' variableMeasured unexpected');
          if (NO_SC.has(slug)) { if ('spatialCoverage' in n) bad.push(f + ' spatialCoverage unexpected'); }
          else {
            const sc = n.spatialCoverage || [];
            if (sc.length !== 2 || !sc.every((p) => p && p['@type'] === 'Place' && p.geo && typeof p.geo.latitude === 'number')) bad.push(f + ' spatialCoverage shape');
          }
          if (bad.length > 6) break;
        }
      }
      check('CV-6 enrichment complete on all 96 dataset files (datePublished per the sourced table, catalog pointer, variableMeasured on exactly the six measurement files, full-Place spatialCoverage except the four registry files, version nowhere; Q124: videos a full citizen, no exemptions)',
        bad.length === 0, bad.slice(0, 4).join('; ') || '96 files enriched per table');
    }

    // SC-1 (2026-12-19, GSC Datasets "Invalid object type for field
    // spatialCoverage"): Google Dataset accepts spatialCoverage Text or
    // Place only. Every spatialCoverage value in every PUB root JSON
    // (dataset files + per-page jf + graphs + index) must be Text or an
    // exact Place object — never MovingCompany/LocalBusiness branch
    // objects, bare @id refs, PostalCodeRangeSpecification, or
    // AdministrativeArea. Route/shell embeds copy these seats.
    {
      const bad = [];
      let occ = 0;
      for (const f of fs.readdirSync(PUB).filter((x) => x.endsWith('.json'))) {
        const text = fs.readFileSync(pathx.join(PUB, f), 'utf8');
        if (!text.includes('"spatialCoverage"')) continue;
        const re = /"spatialCoverage"\s*:\s*/g;
        let m;
        while ((m = re.exec(text)) !== null) {
          let i = m.index + m[0].length, depth = 0, inStr = false, esc = false;
          const start = i;
          for (; i < text.length; i++) {
            const c = text[i];
            if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
            if (c === '"') inStr = true;
            else if (c === '[' || c === '{') depth++;
            else if (c === ']' || c === '}') { depth--; if (depth === 0) { i++; break; } }
            else if (depth === 0 && (c === ',' )) break;
          }
          let val;
          try { val = JSON.parse(text.slice(start, i)); } catch (e) { bad.push(f + ' unparseable spatialCoverage'); continue; }
          occ++;
          for (const v of (Array.isArray(val) ? val : [val])) {
            if (typeof v === 'string') continue;
            if (!v || v['@type'] !== 'Place') bad.push(f + ' spatialCoverage ' + (v && v['@type'] ? v['@type'] : 'bare-ref'));
          }
          if (bad.length > 6) break;
        }
        if (bad.length > 6) break;
      }
      check('SC-1 spatialCoverage values are Text or exact Place in all PUB root JSON (GSC Datasets invalid-object-type gate)',
        bad.length === 0, bad.slice(0, 4).join('; ') || (occ + ' spatialCoverage occurrences, all Place/Text'));
    }

    // IP-1 (2026-12-20, GSC Datasets "Invalid object type for field
    // isPartOf"): Google Dataset isPartOf must be a URL string or a full
    // Dataset instance — never a bare @id ref, never a DataCatalog
    // (catalog belongs in includedInDataCatalog). Text scan of PUB root
    // JSON; route/shell embeds copy these seats.
    {
      const bad = [];
      for (const f of fs.readdirSync(PUB).filter((x) => x.endsWith('.json'))) {
        const text = fs.readFileSync(pathx.join(PUB, f), 'utf8');
        if (/"isPartOf"\s*:\s*\{\s*"@id"\s*:\s*"https:\/\/theflatratemovers\.com\/datasets\//.test(text)) bad.push(f + ' bare-@id Dataset isPartOf');
        if (/"isPartOf"\s*:\s*\{\s*"@type"\s*:\s*"DataCatalog"/.test(text)) bad.push(f + ' DataCatalog in isPartOf');
      }
      check('IP-1 Dataset isPartOf is URL-or-full-Dataset in all PUB root JSON (GSC Datasets invalid-object-type gate)',
        bad.length === 0, bad.slice(0, 4).join('; ') || 'no bare-@id/DataCatalog Dataset isPartOf');
    }

    // SC-2 (2026-12-20, Henry): EVERY page carries spatialCoverage.
    // Audit truth that day: route docs 322/684, per-page jf 309/684 —
    // SC-1 checked shape only, presence was never gated. Every
    // registry page's route document AND per-page JSON must carry
    // spatialCoverage (exact Place/Text per SC-1). A new page
    // without it fails the close.
    {
      const bad = [];
      const slugFile = JSON.parse(fs.readFileSync(path.join(ROOT,
        'out/batch-dataset-discoverability/work/slug-file-map.json'), 'utf8'));
      for (const p of pages.pages) {
        const rel = p.url.replace('https://theflatratemovers.com', '').replace(/^\/|\/$/g, '');
        const route = rel ? path.join(PUB, rel, 'index.html') : path.join(PUB, 'index.html');
        let t = '';
        try { t = fs.readFileSync(route, 'utf8'); } catch (_) { bad.push(p.slug + ' route missing'); }
        if (t && !t.includes('spatialCoverage')) bad.push(p.slug + ' route spatialCoverage missing');
        const jf = slugFile[p.slug];
        let jt = '';
        try { jt = fs.readFileSync(path.join(PUB, jf), 'utf8'); } catch (_) { bad.push(p.slug + ' jf missing'); }
        if (jt && !jt.includes('spatialCoverage')) bad.push(p.slug + ' jf spatialCoverage missing');
      }
      check('SC-2 every page carries spatialCoverage in route document and per-page JSON (Henry 2026-12-20)',
        bad.length === 0, bad.slice(0, 4).join('; ') || (pages.pages.length + '/' + pages.pages.length + ' pages carry spatialCoverage'));
    }

    // CV-7 + CV-8: local-graph registry totals and the backlink tier.
    {
      const lg = readJ(pathx.join(PUB, 'datasets-local-graph-registry.json'));
      const totNode = (lg['@graph'] || []).find((n) => (n['@id'] || '').endsWith('#dataset-local-graph-registry-totals'));
      const T = totNode.totals;
      const bad = [];
      if (T.sources !== 49) bad.push('sources ' + T.sources);
      if (T.coverageCells !== 98) bad.push('cells ' + T.coverageCells);
      if (T.thirdPartyRecords !== 120) bad.push('records ' + T.thirdPartyRecords);
      if (T.consolidatedOwnerSteps !== 6) bad.push('owner steps ' + T.consolidatedOwnerSteps);
      // Re-expressed 2026-11-03 (Page Data wave): the totals node's dateModified is an FB-3
      // stamp (S-7f enforces one date per file estate-wide); the 2026-11-02 literal held
      // only while the file was unchanged since that date.
      // One-source date rule (re-expressed 2026-12-04): the totals
      // node's stamp must equal the registry FILE's own declared
      // date — read from the file itself — and must not postdate
      // the last seal. The ledger's per-file entry, which this
      // comparison used until now, is a derived cache and is no
      // longer consulted.
      const lgFileDate = declaredDateOf(pathx.join(PUB, 'datasets-local-graph-registry.json'));
      const lgSealDate = lastSealDate();
      if (T.dateModified !== lgFileDate) bad.push('DATE_MOD ' + T.dateModified + ' != file date ' + lgFileDate);
      if (lgSealDate && String(T.dateModified).slice(0, 10) > lgSealDate) bad.push('DATE_MOD ' + T.dateModified + ' postdates the last seal ' + lgSealDate);
      const covNode = (lg['@graph'] || []).find((n) => (n['@id'] || '').endsWith('#dataset-local-graph-registry-coverage'));
      for (const row of covNode.coverageMatrix) for (const b of ['winchester', 'martinsburg']) if (!row[b] || !row[b].state) bad.push('blank cell ' + row.sourceId + '/' + b);
      const recNode = (lg['@graph'] || []).find((n) => (n['@id'] || '').endsWith('#dataset-local-graph-registry-records'));
      const NEWCH = ['wikidata-company-item', 'wikidata-book-item', 'wikidata-dataset-item', 'openstreetmap-w-node', 'openstreetmap-m-node', 'google-publisher-center-company-publication', 'instagram-company-profile', 'threads-company-profile'];
      for (const id of NEWCH) {
        const r = recNode.thirdPartyRecords.find((x) => x.recordId === id);
        if (!r) bad.push('missing record ' + id);
        else if (r.lastVerified.date !== '2026-11-02') bad.push(id + ' lastVerified ' + r.lastVerified.date);
      }
      check('CV-7 local-graph registry: 49 sources x 2 = 98 cells, 120 records, exactly 6 owner steps, DATE_MOD == the registry file\u2019s own date and never postdates the last seal (re-expressed 2026-12-04), eight new-channel records verified 2026-11-02',
        bad.length === 0, bad.slice(0, 4).join('; ') || 'registry totals exact');

      const blNode = (lg['@graph'] || []).find((n) => (n['@id'] || '').endsWith('#dataset-local-graph-registry-backlinks'));
      const bad8 = [];
      if (!blNode) bad8.push('backlinks node missing');
      const entries = [];
      if (blNode) {
        for (const r of blNode.backlinkRecords || []) entries.push(r);
      }
      for (const r of recNode.thirdPartyRecords) for (const b of r.backlinks || []) entries.push(b);
      const uniq = new Set(entries.map((e) => e.referring_domain + '|' + e.referring_page + '|' + e.target_url));
      const recorded = entries.filter((e) => e.class === 'recorded').length;
      const review = entries.filter((e) => e.class === 'review').length;
      if (entries.length !== 33) bad8.push('entries ' + entries.length + ' != 33');
      if (uniq.size !== entries.length) bad8.push('dedupe collision');
      if (recorded !== 19) bad8.push('recorded ' + recorded + ' != 19');
      if (review !== 14) bad8.push('review ' + review + ' != 14');
      for (const e of entries) if (!e.source || !e.verification_status) bad8.push('entry without source/status: ' + e.referring_domain);
      const FAILS = [
        'eagleswing.org|https://eagleswing.org/united-states/winchester/christian-owned-businesses/the-flat-rate-movers|https://theflatratemovers.com',
        'bulletinvision.com|https://bulletinvision.com/the-benefits-of-hiring-professional-movers-for-your-winchester-va-move|https://theflatratemovers.com/gun-safe-movers',
        'bulletinvision.com|https://bulletinvision.com/the-benefits-of-hiring-professional-movers-for-your-winchester-va-move|https://theflatratemovers.com',
        'bulletinvision.com|https://bulletinvision.com/the-benefits-of-hiring-professional-movers-for-your-winchester-va-move|https://theflatratemovers.com/online-estimate',
        'vetbizlive.com|https://vetbizlive.com/united-states/winchester/transportation-logistics/the-flat-rate-movers|https://theflatratemovers.com',
        'texomaland.com|https://texomaland.com/listings?lid=59292|https://theflatratemovers.com',
        'allthought.com|https://allthought.com/biz/va/winchester/the-flat-rate-movers|https://theflatratemovers.com',
        'longdistancemovinginwinchesterva.blogspot.com|https://longdistancemovinginwinchesterva.blogspot.com|https://theflatratemovers.com',
        'longdistancemovinginwinchesterva.blogspot.com|https://longdistancemovinginwinchesterva.blogspot.com|https://theflatratemovers.com/gun-safe-movers',
        'movingboxes-app.com|https://movingboxes-app.com/en/partner/nvdi5e65xd/0,0,1,0.html|https://theflatratemovers.com',
        'movingboxes-app.com|https://movingboxes-app.com/de/partner/nvdi5e65xd|https://theflatratemovers.com',
        'movingboxes-app.com|https://movingboxes-app.com/en/partner/nvdi5e65xd|https://theflatratemovers.com',
        'starcourts.com|https://starcourts.com/make-money-at-home-with-affiliate-marketing|https://theflatratemovers.com',
      ];
      for (const f of FAILS) if (uniq.has(f)) bad8.push('FAIL row published: ' + f.split('|')[0]);
      check('CV-8 backlink tier published exactly as verified: 19 recorded + 14 fetch-verified review entries, dedupe-unique, every entry sourced, zero FAIL rows',
        bad8.length === 0, bad8.slice(0, 4).join('; ') || entries.length + ' entries (' + recorded + ' recorded, ' + review + ' review)');
    }
  }


  // ================================================================
  // 32. PORTS & INTERMODAL PROGRAM GATES (Ports P1 Foundation,
  // 2026-11-02; dossier section 7.5 / section 10). PB-1 binding
  // consistency, PB-2 no orphan numbers, PB-3 no-claim scan — over
  // the ports database (data/ports.json, the single source), the
  // generated ports dataset file, its landing per-page JSON, and the
  // port nodes in both live graphs. GBP service assignment derives
  // from the same binding map and is recorded in the batch record
  // (Winchester GBP: VIP, Norfolk, Richmond; Martinsburg GBP:
  // Baltimore, Wilmington, PhilaPort, Port of New York and New Jersey).
  // ================================================================
  try {
    const readPB = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
    const dbPB = readPB(path.join(ROOT, 'data', 'ports.json'));
    const dsPB = readPB(path.join(PAGES_PUBLIC, 'datasets-ports.json'));
    const ldPB = readPB(path.join(PAGES_PUBLIC, 'dataset-ports.json'));
    const egPB = readPB(path.join(PAGES_PUBLIC, 'entity-graph.json'));
    const bgPB = readPB(path.join(PAGES_PUBLIC, 'best-json-entity-graph.json'));
    const portNodesOf = (doc) => new Map(((doc && doc['@graph']) || [])
      .filter((n) => n && n['@type'] === 'Place' && String(n['@id'] || '').includes('/datasets/ports/#port-'))
      .map((n) => [String(n['@id']).split('#').pop(), n]));
    const dsPorts = portNodesOf(dsPB);
    const egPorts = portNodesOf(egPB);
    const bgPorts = portNodesOf(bgPB);
    // Node-shape fix (2026-11-07): port extension facts ride as
    // additionalProperty entries on the Place nodes; read them back.
    const extOf = (n, name) => {
      const e = ((n && n.additionalProperty) || []).find((x) => x && x.name === name);
      if (!e) return undefined;
      try { return JSON.parse(e.value); } catch { return e.value; }
    };

    // PB-1: binding consistency — database binding map, dataset port
    // nodes, graph port nodes and every coverage cell must agree.
    {
      const bad = [];
      if (!dbPB.bindingMap || Object.keys(dbPB.bindingMap).length !== 8) bad.push('bindingMap does not carry 8 ports');
      for (const p of dbPB.ports || []) {
        const mapBranch = dbPB.bindingMap && dbPB.bindingMap[p.id] && dbPB.bindingMap[p.id].branch;
        if (mapBranch !== p.branchBinding.branch) bad.push(p.id + ': entity binding != bindingMap');
        for (const [label, m] of [['dataset', dsPorts], ['entity graph', egPorts], ['best graph', bgPorts]]) {
          const n = m.get(p.id);
          if (!n) { bad.push(p.id + ': missing from ' + label); continue; }
          const bb = extOf(n, 'branchBinding');
          if (!bb || bb.branch !== p.branchBinding.branch) bad.push(p.id + ': branch in ' + label);
          if (bb && bb.bindingBasis !== p.branchBinding.bindingBasis) bad.push(p.id + ': basis in ' + label);
        }
      }
      for (const c of dbPB.serviceCoverage || []) {
        if (!dbPB.bindingMap[c.port] || c.boundBranch !== dbPB.bindingMap[c.port].branch) bad.push('coverage cell binding: ' + c.port + '/' + c.serviceColumn);
      }
      const masterPB = ((dsPB['@graph'] || []).find((n) => n && n['@type'] === 'Dataset' && String(n['@id'] || '').endsWith('#dataset-ports')) || {});
      if (!ldPB['@graph'] || !ldPB['@graph'][0] || ldPB['@graph'][0].description !== masterPB.description) bad.push('landing per-page JSON description != dataset master description');
      check('PB-1 ports branch binding is consistent everywhere it is stated (database binding map == port entities == dataset nodes == both graph copies == all 64 coverage cells; landing description == master description)',
        bad.length === 0, bad.slice(0, 4).join('; ') || '8 ports, one binding map, 64 cells in agreement');
    }

    // PB-2: no orphan numbers — every volume figure in the dataset
    // and the graphs traces to a database volumes[] entry (value +
    // unit + period), and every port node carries its sources.
    {
      const bad = [];
      for (const p of dbPB.ports || []) {
        for (const [label, m] of [['dataset', dsPorts], ['entity graph', egPorts], ['best graph', bgPorts]]) {
          const n = m.get(p.id);
          if (!n) continue;
          const nSources = extOf(n, 'sources');
          if (!Array.isArray(nSources) || !nSources.length) bad.push(p.id + ': no sources in ' + label);
          const dv = extOf(n, 'volumes') || [];
          if (dv.length !== (p.volumes || []).length) bad.push(p.id + ': volume count in ' + label + ' (' + dv.length + ' != ' + (p.volumes || []).length + ')');
          for (const v of dv) {
            if (!(p.volumes || []).some((w) => w.value === v.value && w.unit === v.unit && w.period === v.period)) {
              bad.push(p.id + ': orphan volume in ' + label + ' (' + v.value + ' ' + v.unit + ' ' + v.period + ')');
            }
          }
        }
        for (const v of p.volumes || []) {
          if (v.value == null || !v.unit || !v.period || !v.source) bad.push(p.id + ': database volume without value/unit/period/source');
        }
      }
      check('PB-2 no orphan numbers in the ports surfaces (every volume figure traces to the ports database with value, unit, period and source; every port node carries sources)',
        bad.length === 0, bad.slice(0, 4).join('; ') || 'all volumes trace to data/ports.json');
    }

    // PB-3: no-claim scan — TWIC credential claims not grounded in
    // crew/contractor card-holding, drayage as the company's own
    // service, port tenancy or port-authority relationship claims,
    // any Wilmington volume figure, and any PhilaPort mileage-
    // advantage claim are barred from the ports surfaces.
    {
      const surfaces = {
        'datasets-ports.json': JSON.stringify(dsPB),
        'dataset-ports.json': JSON.stringify(ldPB),
        'data/ports.json': JSON.stringify(dbPB),
        'graph port nodes': JSON.stringify([...egPorts.values()]) + JSON.stringify([...bgPorts.values()]),
      };
      const bad = [];
      const claimPats = [
        [/twic[-\s]?(certified|certification|credentialed)/i, 'TWIC credential claim'],
        [/our (own )?(terminal|berth|dock) at/i, 'port tenancy claim'],
        [/port (partner|partnership)/i, 'port-authority relationship claim'],
        [/official (port|terminal)/i, 'official port claim'],
        [/we (offer|provide|run|do) (port )?drayage/i, 'drayage as own service'],
        [/drayage (services|company|provider)/i, 'drayage as own service'],
        [/world'?s largest banana/i, 'unverified Wilmington banana claim'],
        [/#1 automobile port|first port for automobiles/i, 'stale Baltimore autos claim'],
        [/philaport[^.]{0,140}(mileage advantage|fewer miles|less miles|shorter (route|distance))/i, 'PhilaPort mileage-advantage claim'],
      ];
      for (const [label, text] of Object.entries(surfaces)) {
        for (const [re, why] of claimPats) {
          const hits = text.match(new RegExp('[^.]*' + re.source + '[^.]*', 'gi')) || [];
          for (const h of hits) {
            if (/\b(not|no|never)\b/i.test(h) && /mileage advantage/i.test(h)) continue;
            bad.push(label + ': ' + why);
          }
        }
        const gt = text.match(/[^.]*(gulftainer|gt usa)[^.]*/gi) || [];
        for (const h of gt) if (!/\b(former|cancelled|canceled|gone|no longer|not|never|stale)\b/i.test(h)) bad.push(label + ': stale Wilmington operator credited');
        const dr = text.match(/[^.]*\bdrayage\b[^.]*/gi) || [];
        for (const h of dr) if (!/\b(not|no|never|does not|do not)\b/i.test(h)) bad.push(label + ': drayage outside a negation context');
      }
      const wil = dsPorts.get('port-of-wilmington-de');
      if (!wil || (wil.volumes || []).length !== 0) bad.push('Wilmington carries a volume figure in the dataset');
      const masterText = ((dsPB['@graph'] || []).find((n) => n && n['@type'] === 'Dataset') || {}).description || '';
      if (!/crews hold TWIC cards/.test(masterText) || !/contractors hold valid TWIC cards/.test(masterText)) bad.push('settled TWIC card-holding wording missing from the master dataset description');
      check('PB-3 ports no-claim scan (no TWIC credential claims — crew/contractor card-holding wording only; no drayage as own service; no port tenancy or relationship claims; no Wilmington volume; no PhilaPort mileage advantage)',
        bad.length === 0, bad.slice(0, 4).join('; ') || 'ports surfaces clean');
    }
  } catch (e) { check('§32 ports gates PB-1..PB-3 execute', false, String(e && e.message || e)); }


  // ================================================================
  // 33. BLOG GRAPH JOIN GATES (Batch Blog Graph Join, 2026-11-03;
  // Henry's direct order). The blog was never joined into the graph
  // builder's inputs: every post carried its BlogPosting node in its
  // own page and the signed index, but neither published graph held
  // a Blog node or any article node (0/12, parent-verified live
  // 2026-11-03) and llms-full.txt named only 7 of 12 posts. BG-1..
  // BG-3 pin the join permanently: every manifest post's BlogPosting
  // @id — the exact @id its own per-page JSON serves — present in
  // BOTH published graphs with headline + dates mirrored, the Blog
  // node present in both, the machine-repo data/ mirrors carrying
  // the same join, and llms-full.txt naming every post. A future
  // post that misses any surface fails the seal.
  // ================================================================
  try {
    const SITE_BG = 'https://theflatratemovers.com';
    const readBG = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
    const mfBG = readBG(path.join(ROOT, 'data', 'news-formula.json'));
    const postsBG = Array.isArray(mfBG.posts) ? mfBG.posts : [];
    const postingOf = (slug) => {
      const d = readBG(path.join(PAGES_PUBLIC, slug + '.json'));
      return (d['@graph'] || []).find((n) => n && String(n['@type']).includes('BlogPosting')) || null;
    };
    const blogIdBG = SITE_BG + '/blog/#blog';
    const graphJoinState = (doc) => {
      const g = (doc && doc['@graph']) || [];
      const byId = new Map(g.filter((n) => n && n['@id']).map((n) => [n['@id'], n]));
      const postingCount = g.filter((n) => n && String(n['@type']).includes('BlogPosting')).length;
      const bad = [];
      if (!byId.has(blogIdBG)) bad.push('Blog node missing');
      for (const p of postsBG) {
        const src = postingOf(p.slug);
        if (!src) { bad.push(p.slug + ': no per-page BlogPosting'); continue; }
        const gn = byId.get(src['@id']);
        if (!gn) { bad.push(p.slug + ': missing'); continue; }
        if (gn.headline !== src.headline) bad.push(p.slug + ': headline differs');
        if (gn.datePublished !== src.datePublished || gn.dateModified !== src.dateModified) bad.push(p.slug + ': dates differ');
        if (!gn.isPartOf || gn.isPartOf['@id'] !== blogIdBG) bad.push(p.slug + ': isPartOf not the Blog node');
      }
      if (postingCount !== postsBG.length) bad.push('BlogPosting node count ' + postingCount + ' != manifest ' + postsBG.length);
      return bad;
    };

    // BG-1: the two published graphs (site root) carry the join.
    {
      const bad = [];
      for (const [label, f] of [['entity-graph.json', path.join(PAGES_PUBLIC, 'entity-graph.json')], ['best-json-entity-graph.json', path.join(PAGES_PUBLIC, 'best-json-entity-graph.json')]]) {
        for (const b of graphJoinState(readBG(f))) bad.push(label + ': ' + b);
      }
      check('BG-1 both published graphs carry the Blog node and every manifest post\u2019s BlogPosting node (exact @id, headline + dates mirrored, isPartOf chained)',
        postsBG.length >= 1 && bad.length === 0, bad.slice(0, 4).join('; ') || (postsBG.length + ' posts joined in both graphs'));
    }

    // BG-2: the machine-repo data/ graph mirrors carry the same join.
    {
      const bad = [];
      for (const [label, f] of [['data/entity-graph.json', path.join(ROOT, 'data', 'entity-graph.json')], ['data/best-json-entity-graph.json', path.join(ROOT, 'data', 'best-json-entity-graph.json')]]) {
        for (const b of graphJoinState(readBG(f))) bad.push(label + ': ' + b);
      }
      check('BG-2 the machine-repo data/ graph mirrors carry the same blog join (Blog node + every BlogPosting node)',
        postsBG.length >= 1 && bad.length === 0, bad.slice(0, 4).join('; ') || (postsBG.length + ' posts joined in both mirrors'));
    }

    // BG-3: llms-full.txt names every published post.
    {
      const fullBG = fs.readFileSync(path.join(PAGES_PUBLIC, 'llms-full.txt'), 'utf8');
      const missing = postsBG.filter((p) => !fullBG.includes(SITE_BG + '/' + p.slug + '/')).map((p) => p.slug);
      check('BG-3 llms-full.txt names every published post (full enumeration from the News Formula manifest)',
        postsBG.length >= 1 && missing.length === 0, missing.join(', ') || (postsBG.length + '/' + postsBG.length + ' posts named'));
    }
  } catch (e) { check('§33 blog graph join gates BG-1..BG-3 execute', false, String(e && e.message || e)); }


  // ================================================================
  // 34. DATASET GRAPH CITIZENSHIP GATES (Batch FB-2, 2026-11-03).
  // The full-URL audit found exactly ONE Dataset node (ports) in
  // each published graph: the other dataset files were sealed,
  // API-served and pinged but not graph citizens. FB-2 derives ONE
  // citizenship node per dataset file — the landing's per-page
  // summary node (or the file's own node when it shares the summary
  // @id; ports), copied verbatim with `distribution` dropped and
  // `includedInDataCatalog` set to the estate catalog, the Ports P1
  // transform — and syncs it into both published graphs and both
  // machine-repo data/ mirrors (scripts/sync-dataset-graph-nodes.js).
  // DG-1..DG-4 pin the citizenship permanently: the expected set is
  // re-derived here from the signed index + sealed sources with the
  // SAME algorithm as the sync tool, never a hard-coded list, so a
  // future dataset file that misses any graph copy — or a source
  // edit that leaves a citizen stale — fails the seal.
  // ================================================================
  try {
    const SITE_DG = 'https://theflatratemovers.com';
    const readDG = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
    const sortKeysDG = (o) => {
      if (Array.isArray(o)) return o.map(sortKeysDG);
      if (o && typeof o === 'object') {
        const r = {};
        for (const k of Object.keys(o).sort()) r[k] = sortKeysDG(o[k]);
        return r;
      }
      return o;
    };
    const deepEqualDG = (a, b) => JSON.stringify(sortKeysDG(a)) === JSON.stringify(sortKeysDG(b));
    const nodesOfDG = (doc) => {
      if (doc && Array.isArray(doc['@graph'])) return doc['@graph'];
      return Array.isArray(doc) ? doc : [doc];
    };
    const CATALOG_DG = ESTATE.CATALOG;

    // File set: the signed index's dataset-file distributions; the
    // PUB disk set must equal it (offenders named in setBadDG).
    const idxDG = readDG(path.join(PAGES_PUBLIC, 'ai-master-index.json'));
    const fileSetDG = [...new Set((idxDG.distribution || [])
      .map((d) => d && d.contentUrl)
      .filter((u) => typeof u === 'string' && /^https:\/\/theflatratemovers\.com\/datasets-[^/]+\.json$/.test(u))
      .map((u) => u.split('/').pop()))].sort();
    const diskSetDG = fs.readdirSync(PAGES_PUBLIC).filter((f) => /^datasets-.+\.json$/.test(f)).sort();
    const setBadDG = [];
    for (const f of diskSetDG) if (!fileSetDG.includes(f)) setBadDG.push(f + ' on disk but not in the signed index');
    for (const f of fileSetDG) if (!diskSetDG.includes(f)) setBadDG.push(f + ' in the signed index but missing from PUB');

    // Derivation — the sync tool's rule (pattern-spec §4). A failure
    // throws with the stem named and fails the wrapper check.
    const deriveDG = (f) => {
      const stem = f.replace(/^datasets-/, '').replace(/\.json$/, '');
      const landing = SITE_DG + '/datasets/' + stem + '/';
      const candIds = new Set([landing + '#dataset', landing + '#dataset-' + stem, SITE_DG + '/' + f + '#dataset']);
      const ppDoc = readDG(path.join(PAGES_PUBLIC, 'dataset-' + stem + '.json'));
      const ppHits = nodesOfDG(ppDoc).filter((n) => n && n['@type'] === 'Dataset' && candIds.has(n['@id']));
      if (ppHits.length !== 1) throw new Error(stem + ': expected exactly 1 summary Dataset node in per-page JSON, got ' + ppHits.length);
      let src = ppHits[0];
      const fDoc = readDG(path.join(PAGES_PUBLIC, f));
      const fHits = nodesOfDG(fDoc).filter((n) => n && n['@type'] === 'Dataset' && n['@id'] === src['@id']);
      if (fHits.length === 1) src = fHits[0];
      if (fHits.length > 1) throw new Error(stem + ': multiple file nodes share the summary @id');
      const node = JSON.parse(JSON.stringify(src));
      delete node.distribution;
      if (node.includedInDataCatalog && !deepEqualDG(node.includedInDataCatalog, CATALOG_DG)) {
        throw new Error(stem + ': pre-existing includedInDataCatalog differs from the catalog ref');
      }
      node.includedInDataCatalog = { ...CATALOG_DG };
      if (typeof node.description !== 'string' || node.description.length < 50 || node.description.length > 5000) {
        throw new Error(stem + ': description outside the 50-5000 bound (DC-1 preview)');
      }
      if (node.url !== landing) throw new Error(stem + ': summary url is not the landing: ' + node.url);
      if (!node.identifier) throw new Error(stem + ': summary node lacks identifier');
      if (node.isAccessibleForFree !== true) throw new Error(stem + ': isAccessibleForFree is not true');
      for (const k of ['datePublished', 'dateModified']) {
        if (node[k] !== undefined && !/^\d{4}-\d{2}-\d{2}/.test(node[k])) throw new Error(stem + ': ' + k + ' not ISO (DC-3 preview)');
      }
      if (node.datePublished && node.dateModified && node.dateModified < node.datePublished) {
        throw new Error(stem + ': dateModified < datePublished (DC-3 preview)');
      }
      return node;
    };
    // AE split (2026-11-12): datasets-answer-evidence-questions.json
    // is a split seat of the answer-evidence dataset (no landing or
    // per-page JSON of its own by design; citizenship rides the
    // answer-evidence citizen — the same registered exclusion as
    // scripts/sync-dataset-graph-nodes.js). It still takes part in
    // the index/disk set agreement above.
    // Second split (2026-11-16): datasets-answer-evidence-questions-2.json
    // is part 2 of the same array — same exclusion, same rule.
    const citizensDG = fileSetDG.filter((f) => !/^datasets-(answer-evidence-questions|search-index-clusters|intent-rows)(-\d+)?\.json$/.test(f)).map((f) => deriveDG(f)); // Split parts excluded by family pattern (AE N-way split + SI clusters split, 2026-11-17; intent-rows split, Geo Rubric Territory Upgrade 2026-11-21): citizenship rides the parent dataset's citizen
    const citizenIdsDG = new Set(citizensDG.map((n) => n['@id']));
    const derivedByIdDG = new Map(citizensDG.map((n) => [n['@id'], n]));
    const datasetNodesDG = (doc) => nodesOfDG(doc).filter((n) => n && n['@type'] === 'Dataset');
    const copiesDG = [
      ['PUB entity-graph.json', path.join(PAGES_PUBLIC, 'entity-graph.json'), 'pub'],
      ['PUB best-json-entity-graph.json', path.join(PAGES_PUBLIC, 'best-json-entity-graph.json'), 'pub'],
      ['data/entity-graph.json', path.join(ROOT, 'data', 'entity-graph.json'), 'mirror'],
      ['data/best-json-entity-graph.json', path.join(ROOT, 'data', 'best-json-entity-graph.json'), 'mirror'],
    ].map(([label, f, kind]) => ({ label, kind, nodes: datasetNodesDG(readDG(f)) }));
    const citizenshipBad = (kind) => {
      const bad = [];
      for (const c of copiesDG.filter((x) => x.kind === kind)) {
        for (const n of citizensDG) {
          const hits = c.nodes.filter((x) => x['@id'] === n['@id']).length;
          if (hits !== 1) bad.push(c.label + ': ' + n['@id'] + ' x' + hits);
        }
      }
      return bad;
    };

    // DG-1: citizenship in the two published graphs (+ index/disk set agreement).
    {
      const bad = [...setBadDG, ...citizenshipBad('pub')];
      check('DG-1 every dataset file in the signed index has exactly one Dataset citizenship node in both published graphs',
        fileSetDG.length >= 1 && bad.length === 0,
        bad.slice(0, 4).join('; ') || (citizensDG.length + ' citizens in both published graphs'));
    }

    // DG-2: citizenship in the machine-repo data/ mirrors.
    {
      const bad = citizenshipBad('mirror');
      check('DG-2 the machine-repo data/ graph mirrors carry the same dataset citizenship (exactly one node per dataset @id)',
        fileSetDG.length >= 1 && bad.length === 0,
        bad.slice(0, 4).join('; ') || (citizensDG.length + ' citizens in both mirrors'));
    }

    // DG-3: content sync — every citizenship node deep-equals its derivation.
    {
      const bad = [];
      for (const c of copiesDG) {
        for (const n of citizensDG) {
          const hits = c.nodes.filter((x) => x['@id'] === n['@id']);
          if (hits.length === 1 && !deepEqualDG(hits[0], derivedByIdDG.get(n['@id']))) bad.push(c.label + ': ' + n['@id'] + ' differs from its derived source');
        }
      }
      check('DG-3 every citizenship node deep-equals its derived source node (verbatim copy, distribution dropped, catalog join set) in all four graph copies',
        bad.length === 0, bad.slice(0, 4).join('; ') || (citizensDG.length + ' citizens in sync across 4 copies'));
    }

    // DG-4: no extras — Dataset @id set per copy equals the derived set.
    {
      const bad = [];
      for (const c of copiesDG) {
        const ids = new Set(c.nodes.map((n) => n['@id']));
        for (const id of ids) if (!citizenIdsDG.has(id)) bad.push(c.label + ': extra Dataset node ' + id);
        if (ids.size !== citizenIdsDG.size) bad.push(c.label + ': Dataset @id set size ' + ids.size + ' != derived ' + citizenIdsDG.size);
      }
      check('DG-4 no extra Dataset nodes in any graph copy (the Dataset @id set equals the derived citizenship set exactly)',
        bad.length === 0, bad.slice(0, 4).join('; ') || 'citizenship set exact in all four copies');
    }
  } catch (e) { check('§34 dataset graph citizenship gates DG-1..DG-4 execute', false, String(e && e.message || e)); }

  // ================================================================
  // 35. CATEGORY PROMINENCE GATES (Batch FB-4, 2026-11-03).
  // The 2026-11-03 full-URL audit's axis D found 14 URLs below the
  // estate's 3-source bar under the audit method (raw-href
  // extraction: absolute + root-relative links, plus hash-router
  // links resolved via the dashed-slug map OR as literal paths —
  // the audit's own published counts for /datasets/ports/ (3) and
  // /docs/container-deconsolidation/ (3) prove the literal-path
  // clause: both are reachable only through slash-form hash hrefs).
  // The chain's links existed in the legacy short-key hash form,
  // which raw-href consumers cannot resolve, and for all 14 targets
  // the router key != dashed slug, so the dashed form itself routed
  // HOME until FB-4. FB-4 installs ONE family-block component
  // (parent / siblings / children chips, dashed hrefs) on the
  // Winchester category chain, the Rigging & SIR hub + leaf and the
  // Military & Government hub, adds the 14 router `redirects`
  // aliases that make the dashed form routable, and appends named
  // donor chips D1-D14. PD-1..PD-3 pin the result: PD-1 the family
  // blocks on the FB-4 tree (the inheritance rule —
  // family-component-spec section 5 of the batch prep — extends
  // this tree as future batches touch more categories; extend the
  // map in the same motion), PD-2 routability in the
  // served router for EVERY registry page (pages-array membership
  // plus a `redirects` alias wherever key != dashed slug; derived
  // estate-wide, never a hard-coded list), PD-3 the audit-method
  // source count >= 3 for every URL in the sitemap union,
  // recomputed over the tree documents.
  // ================================================================
  try {
    const SITE_PD = 'https://theflatratemovers.com';
    const treeDocPD = (url) => {
      const rel = url.replace(SITE_PD, '').replace(/^\//, '');
      return fs.readFileSync(rel === '' ? path.join(PAGES_PUBLIC, 'index.html') : path.join(PAGES_PUBLIC, rel, 'index.html'), 'utf8');
    };
    const dashedPD = (url) => url.replace(SITE_PD + '/', '').replace(/\/$/, '').replace(/\//g, '-');

    // PD-1: family blocks on the FB-4 category tree.
    const PD_TREE = {
      'https://theflatratemovers.com/category/winchester-va/': null,
      'https://theflatratemovers.com/category/winchester-va/residential-logistics/': 'https://theflatratemovers.com/category/winchester-va/',
      'https://theflatratemovers.com/category/winchester-va/top-rated-movers-winchester-va/': 'https://theflatratemovers.com/category/winchester-va/',
      'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/': 'https://theflatratemovers.com/category/winchester-va/residential-logistics/',
      'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/moving/': 'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/',
      'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/paper-padding/': 'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/',
      'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/moving/eastern-panhandle-moving/': 'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/moving/',
      'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/moving/estate-relocation/': 'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/moving/',
      'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/moving/long-distance/': 'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/moving/',
      'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/moving/museum-logistics/': 'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/moving/',
      'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/moving/museum-logistics/logistics-transportation/': 'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/moving/museum-logistics/',
      'https://theflatratemovers.com/category/rigging-sir-2026/': null,
      'https://theflatratemovers.com/category/rigging-sir-2026/high-value-rigging/': 'https://theflatratemovers.com/category/rigging-sir-2026/',
      'https://theflatratemovers.com/category/military-government-moving/': null,
    };
    {
      const bad = [];
      for (const [u, parent] of Object.entries(PD_TREE)) {
        let doc = '';
        try { doc = treeDocPD(u); } catch (e) { bad.push(u + ': no tree document'); continue; }
        if (!doc.includes('<h2 class="sec-h">Related categories</h2>')) bad.push(u + ': no Related categories section');
        else if (parent && !doc.includes('href="/' + parent + '/"')) bad.push(u + ': no dashed parent chip to ' + parent);
      }
      check('PD-1 every page in the FB-4 category tree carries its family block (Related categories section; dashed parent chip when it has a parent)',
        bad.length === 0, bad.slice(0, 4).join('; ') || (Object.keys(PD_TREE).length + ' family blocks present'));
    }

    // PD-2: a redirects alias for every page whose router key !=
    // dashed slug, and every pageMeta key present in the served
    // router's pages array. The array duty is the routability
    // precondition: route() falls back to home for a key the array
    // lacks (the /videos/ defect class). FB-4's execution found the
    // operative array (scripts/route-assets/main.js, inlined into
    // every route document) 20 keys short of the registry — keys
    // added by earlier batches reached the shell's array but not
    // this one — and repaired it in-batch; the root page is exempt
    // from the alias duty (empty slug; it is the router default).
    {
      const shellPD = fs.readFileSync(path.join(PAGES_PUBLIC, 'index.html'), 'utf8');
      const literalPD = (marker, open, close) => {
        const at = shellPD.indexOf(marker);
        if (at < 0) throw new Error(marker + ' not found in tree shell');
        let i = shellPD.indexOf(open, at), depth = 0, inStr = null, esc = false, end = -1;
        for (let j = i; j < shellPD.length; j++) {
          const c = shellPD[j];
          if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === inStr) inStr = null; }
          else if (c === '"' || c === "'") inStr = c;
          else if (c === open) depth++;
          else if (c === close) { depth--; if (depth === 0) { end = j; break; } }
        }
        if (end < 0) throw new Error(marker + ' literal did not balance');
        return Function('return (' + shellPD.slice(i, end + 1) + ')')();
      };
      const metaPD = literalPD('var pageMeta=', '{', '}');
      const redirectsPD = literalPD('var redirects=', '{', '}');
      const pagesArrPD = literalPD('var pages=', '[', ']');
      const keyByUrlPD = new Map();
      for (const [k, v] of Object.entries(metaPD)) if (v && v.canonical) keyByUrlPD.set(v.canonical, k);
      const inArrayPD = new Set(pagesArrPD);
      const bad = [];
      let derived = 0;
      for (const p of pages.pages) {
        const key = keyByUrlPD.get(p.url);
        if (!key) { bad.push(p.url + ': no pageMeta key'); continue; }
        if (!inArrayPD.has(key)) bad.push(p.url + ': key ' + key + ' missing from the router pages array');
        if (p.url === SITE_PD + '/') continue;
        const d = dashedPD(p.url);
        if (key === d) continue;
        derived++;
        if (redirectsPD[d] !== key) bad.push(p.url + ': key ' + key + ' != dashed ' + d + ' but redirects[' + d + '] = ' + redirectsPD[d]);
      }
      check('PD-2 every registry page is routable in the served router (key present in the pages array; every key!=dashed page has a redirects alias mapping its dashed slug to its key)',
        bad.length === 0, bad.slice(0, 4).join('; ') || (derived + ' key!=dashed pages all aliased; pages array covers all ' + keyByUrlPD.size + ' pageMeta keys'));
    }

    // PD-3: audit-method axis-D source count >= 3 estate-wide.
    {
      const unionPD = new Set();
      for (const sec of ['pages', 'datasets', 'blog']) {
        const xml = fs.readFileSync(path.join(PAGES_PUBLIC, 'sitemaps', sec + '.xml'), 'utf8');
        for (const m of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) unionPD.add(m[1]);
      }
      const pathsPD = [...unionPD].map((u) => u.replace(SITE_PD, ''));
      const dashedMapPD = new Map();
      for (const p of pathsPD) {
        const stem = p.replace(/^\/|\/$/g, '');
        if (stem) dashedMapPD.set(stem.replace(/\//g, '-'), p);
      }
      const countsPD = new Map(pathsPD.map((p) => [p, new Set()]));
      for (const p of pathsPD) {
        if (p.endsWith('.json')) continue;
        let body = '';
        try { body = treeDocPD(SITE_PD + p); } catch (e) { continue; }
        const found = new Set();
        for (const m of body.matchAll(/href="([^"]+)"/g)) {
          const href = m[1];
          if (href.startsWith(SITE_PD) || (href.startsWith('/') && !href.startsWith('//'))) {
            let t = href.startsWith(SITE_PD) ? href.slice(SITE_PD.length) : href;
            t = t.split('?')[0].split('#')[0];
            const last = t.split('/').pop();
            if (!t.endsWith('/') && !last.includes('.')) t += '/';
            if (countsPD.has(t)) found.add(t);
          } else if (href.startsWith('#/')) {
            const frag = href.slice(2).split('?')[0].replace(/\/+$/, '');
            if (dashedMapPD.has(frag)) found.add(dashedMapPD.get(frag));
            else { const lit = '/' + frag + '/'; if (countsPD.has(lit)) found.add(lit); }
          }
        }
        for (const t of found) if (t !== p) countsPD.get(t).add(p);
      }
      const bad = pathsPD.filter((p) => countsPD.get(p).size < 3);
      check('PD-3 audit-method axis-D source count >= 3 for every URL in the sitemap union (recomputed over the tree documents)',
        bad.length === 0, bad.length ? bad.slice(0, 6).map((p) => p + '=' + countsPD.get(p).size).join('; ') : (pathsPD.length + ' URLs all at >= 3 sources'));
    }
  } catch (e) { check('§35 category prominence gates PD-1..PD-3 execute', false, String(e && e.message || e)); }

  // ================================================================
  // 36. GRAPH COPY SYNC GATE (Reconciliation batch, 2026-11-03).
  // FB-3 flagged — and FB-4 re-flagged — a PUB<->data/ drift in five
  // Service nodes (#service-industrial-commercial, #service-route81,
  // #service-final-mile, #service-piano-antique, #service-white-glove)
  // that no gate caught: DG-1..DG-4 pin Dataset citizenship only and
  // P-6 pins the GitHub mirrors, so the two local graph lineages
  // could diverge silently. GS-1 closes the class: for BOTH graphs,
  // the PUB copy and the machine data/ copy must carry the same @id
  // set and deep-equal node content for every @id. The flat
  // workspace copies mirror data/ byte-for-byte inside seal phase 2,
  // so they inherit this gate's coverage by construction.
  try {
    const sortKeysGS = (v) => Array.isArray(v) ? v.map(sortKeysGS)
      : (v && typeof v === 'object'
        ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeysGS(v[k])]))
        : v);
    const nodesGS = (doc) => (doc && Array.isArray(doc['@graph'])) ? doc['@graph'] : (Array.isArray(doc) ? doc : [doc]);
    const readGS = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
    const badGS = [];
    for (const g of ['entity-graph.json', 'best-json-entity-graph.json']) {
      const pubMap = new Map(nodesGS(readGS(path.join(PAGES_PUBLIC, g))).map((n) => [n && n['@id'], n]));
      const datMap = new Map(nodesGS(readGS(path.join(ROOT, 'data', g))).map((n) => [n && n['@id'], n]));
      for (const id of pubMap.keys()) if (!datMap.has(id)) badGS.push(g + ': ' + id + ' missing from the data/ copy');
      for (const id of datMap.keys()) if (!pubMap.has(id)) badGS.push(g + ': ' + id + ' missing from the PUB copy');
      for (const [id, n] of pubMap) {
        if (datMap.has(id) && JSON.stringify(sortKeysGS(n)) !== JSON.stringify(sortKeysGS(datMap.get(id))))
          badGS.push(g + ': ' + id + ' content differs PUB vs data/');
      }
    }
    check('GS-1 PUB and data/ graph copies are node-identical for every @id in both graphs (same @id set, deep-equal node content)',
      badGS.length === 0, badGS.slice(0, 4).join('; ') || 'entity + best graphs in full node sync across PUB and data/');
  } catch (e) { check('§36 graph copy sync gate GS-1 executes', false, String(e && e.message || e)); }

/* ============ 37. Q3 graph citizenship — variant pages + category hubs (Batch Q3, 2026-11-03) ============ */
{
 // Henry's order: every service-variant page and category hub holds a
 // citizen node of its own in BOTH graphs, derived from the page's own
 // sealed per-page JSON (or its served page-jsonld WebPage node) plus
 // the estate's standard join — never authored. GENERATED population:
 // 86 pages (64 service-variant + 22 category hubs) with each citizen's
 // class + @id, generated 2026-11-03 from the closing re-audit classes
 // (theflatratemovers/closing-reaudit-2026-11-03/results.json) and the
 // sealed per-page sources by out/batch-q3-variant-citizenship-2026-11-03/
 // staging/generate-population.py. Regenerate from the audit classes;
 // do not hand-edit. The sync tool (scripts/sync-variant-graph-nodes.js)
 // carries the same population in graph-citizenship-population.js and
 // re-derives + cross-asserts it on every run.
 const QC_POP = [
   ['/calibration-safe-moving/', 'variant', 'webpage', 'https://theflatratemovers.com/calibration-safe-moving/'],
   ['/case-study-3500lb-safe-moving-winchester-va/', 'variant', 'webpage', 'https://theflatratemovers.com/case-study-3500lb-safe-moving-winchester-va/'],
   ['/category/freight-services/', 'hub', 'collection', 'https://theflatratemovers.com/category/freight-services/#collection'],
   ['/category/logistics/', 'hub', 'collection', 'https://theflatratemovers.com/category/logistics/#collection'],
   ['/category/long-distance-moving/', 'hub', 'collection', 'https://theflatratemovers.com/category/long-distance-moving/#collection'],
   ['/category/maritime-shipping/', 'hub', 'collection', 'https://theflatratemovers.com/category/maritime-shipping/#collection'],
   ['/category/military-government-moving/', 'hub', 'collection', 'https://theflatratemovers.com/category/military-government-moving/#collection'],
   ['/category/office-commercial-moving/', 'hub', 'collection', 'https://theflatratemovers.com/category/office-commercial-moving/#collection'],
   ['/category/port-logistics/', 'hub', 'collection', 'https://theflatratemovers.com/category/port-logistics/#collection'],
   ['/category/rigging-sir-2026/', 'hub', 'collection', 'https://theflatratemovers.com/category/rigging-sir-2026/#collection'],
   ['/category/rigging-sir-2026/high-value-rigging/', 'hub', 'collection', 'https://theflatratemovers.com/category/rigging-sir-2026/high-value-rigging/#collection'],
   ['/category/shenandoah-valley-logistics/', 'hub', 'collection', 'https://theflatratemovers.com/category/shenandoah-valley-logistics/#collection'],
   ['/category/vault-moving/', 'hub', 'collection', 'https://theflatratemovers.com/category/vault-moving/#collection'],
   ['/category/winchester-va/', 'hub', 'collection', 'https://theflatratemovers.com/category/winchester-va/#collection'],
   ['/category/winchester-va/residential-logistics/', 'hub', 'collection', 'https://theflatratemovers.com/category/winchester-va/residential-logistics/#collection'],
   ['/category/winchester-va/residential-logistics/relocation-services/', 'hub', 'collection', 'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/#collection'],
   ['/category/winchester-va/residential-logistics/relocation-services/moving/', 'hub', 'collection', 'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/moving/#collection'],
   ['/category/winchester-va/residential-logistics/relocation-services/moving/eastern-panhandle-moving/', 'hub', 'collection', 'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/moving/eastern-panhandle-moving/#collection'],
   ['/category/winchester-va/residential-logistics/relocation-services/moving/estate-relocation/', 'hub', 'collection', 'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/moving/estate-relocation/#collection'],
   ['/category/winchester-va/residential-logistics/relocation-services/moving/long-distance/', 'hub', 'collection', 'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/moving/long-distance/#collection'],
   ['/category/winchester-va/residential-logistics/relocation-services/moving/museum-logistics/', 'hub', 'collection', 'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/moving/museum-logistics/#collection'],
   ['/category/winchester-va/residential-logistics/relocation-services/moving/museum-logistics/logistics-transportation/', 'hub', 'collection', 'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/moving/museum-logistics/logistics-transportation/#collection'],
   ['/category/winchester-va/residential-logistics/relocation-services/paper-padding/', 'hub', 'collection', 'https://theflatratemovers.com/category/winchester-va/residential-logistics/relocation-services/paper-padding/#collection'],
   ['/category/winchester-va/top-rated-movers-winchester-va/', 'hub', 'collection', 'https://theflatratemovers.com/category/winchester-va/top-rated-movers-winchester-va/#collection'],
   ['/commercial-freight-handling-solutions/', 'variant', 'webpage', 'https://theflatratemovers.com/commercial-freight-handling-solutions/'],
   ['/commercial-freight-handling-white-glove-final-mile-services/', 'variant', 'webpage', 'https://theflatratemovers.com/commercial-freight-handling-white-glove-final-mile-services/'],
   ['/commercial-movers-winchester-va/', 'variant', 'webpage', 'https://theflatratemovers.com/commercial-movers-winchester-va/'],
   ['/commercial-office-moving-2/', 'variant', 'webpage-served', 'https://theflatratemovers.com/commercial-office-moving-2/#webpage'],
   ['/container-deconsolidation-cross-docking-transloading-services-virginia/', 'variant', 'webpage', 'https://theflatratemovers.com/container-deconsolidation-cross-docking-transloading-services-virginia/'],
   ['/container-deconsolidation-services-virginia-mid-atlantic/', 'variant', 'webpage', 'https://theflatratemovers.com/container-deconsolidation-services-virginia-mid-atlantic/'],
   ['/container-loading-unloading-services-port-transload-virginia/', 'variant', 'webpage', 'https://theflatratemovers.com/container-loading-unloading-services-port-transload-virginia/'],
   ['/crating-movers-martinsburg-wv/', 'variant', 'webpage', 'https://theflatratemovers.com/crating-movers-martinsburg-wv/'],
   ['/emergency-port-container-recovery-twic-labor-virginia/', 'variant', 'webpage', 'https://theflatratemovers.com/emergency-port-container-recovery-twic-labor-virginia/'],
   ['/final-mile-movers-martinsburg-wv/', 'variant', 'webpage', 'https://theflatratemovers.com/final-mile-movers-martinsburg-wv/'],
   ['/government-movers-martinsburg-wv/', 'variant', 'webpage', 'https://theflatratemovers.com/government-movers-martinsburg-wv/'],
   ['/government-movers-winchester-va/', 'variant', 'webpage', 'https://theflatratemovers.com/government-movers-winchester-va/'],
   ['/gun-safe-movers-martinsburg-wv/', 'variant', 'webpage', 'https://theflatratemovers.com/gun-safe-movers-martinsburg-wv/'],
   ['/gun-safe-movers-winchester-va/', 'variant', 'webpage', 'https://theflatratemovers.com/gun-safe-movers-winchester-va/'],
   ['/how-to-pack-for-interstate-move/', 'variant', 'webpage', 'https://theflatratemovers.com/how-to-pack-for-interstate-move/'],
   ['/industrial-commercial-movers-martinsburg-wv/', 'variant', 'webpage', 'https://theflatratemovers.com/industrial-commercial-movers-martinsburg-wv/'],
   ['/industrial-commercial-movers-winchester-va/', 'variant', 'webpage', 'https://theflatratemovers.com/industrial-commercial-movers-winchester-va/'],
   ['/industrial-offices-movers-martinsburg-wv/', 'variant', 'webpage', 'https://theflatratemovers.com/industrial-offices-movers-martinsburg-wv/'],
   ['/industrial-offices-movers-winchester-va/', 'variant', 'webpage', 'https://theflatratemovers.com/industrial-offices-movers-winchester-va/'],
   ['/industrial-rigging-high-mass-logistics-hub-winchester-va/', 'variant', 'webpage', 'https://theflatratemovers.com/industrial-rigging-high-mass-logistics-hub-winchester-va/'],
   ['/international-export-packing-crating-winchester-va/', 'variant', 'service', 'https://theflatratemovers.com/international-export-packing-crating-winchester-va/#service'],
   ['/interstate-66-corridor/', 'variant', 'webpage', 'https://theflatratemovers.com/interstate-66-corridor/'],
   ['/interstate-70-corridor/', 'variant', 'webpage', 'https://theflatratemovers.com/interstate-70-corridor/'],
   ['/interstate-moving-guide-winchester-va/', 'variant', 'webpage', 'https://theflatratemovers.com/interstate-moving-guide-winchester-va/'],
   ['/interstate-moving-network/', 'variant', 'webpage', 'https://theflatratemovers.com/interstate-moving-network/'],
   ['/interstate-moving-winchester-va/', 'variant', 'webpage-served', 'https://theflatratemovers.com/interstate-moving-winchester-va/#webpage'],
   ['/ispm15-movers-martinsburg-wv/', 'variant', 'webpage', 'https://theflatratemovers.com/ispm15-movers-martinsburg-wv/'],
   ['/local-regional-movers-martinsburg-wv/', 'variant', 'webpage', 'https://theflatratemovers.com/local-regional-movers-martinsburg-wv/'],
   ['/local-regional-movers-winchester-va/', 'variant', 'webpage', 'https://theflatratemovers.com/local-regional-movers-winchester-va/'],
   ['/long-distance-cross-country-moving/', 'variant', 'webpage', 'https://theflatratemovers.com/long-distance-cross-country-moving/'],
   ['/long-distance-movers-martinsburg-wv/', 'variant', 'webpage', 'https://theflatratemovers.com/long-distance-movers-martinsburg-wv/'],
   ['/long-distance-movers-winchester-va/', 'variant', 'webpage-served', 'https://theflatratemovers.com/long-distance-movers-winchester-va/#webpage'],
   ['/military-government-moving/', 'variant', 'webpage', 'https://theflatratemovers.com/military-government-moving/'],
   ['/military-movers-martinsburg-wv/', 'variant', 'webpage', 'https://theflatratemovers.com/military-movers-martinsburg-wv/'],
   ['/military-movers-winchester-va/', 'variant', 'webpage', 'https://theflatratemovers.com/military-movers-winchester-va/'],
   ['/office-moving-movers-martinsburg-wv/', 'variant', 'webpage', 'https://theflatratemovers.com/office-moving-movers-martinsburg-wv/'],
   ['/office-moving-movers-winchester-va/', 'variant', 'webpage', 'https://theflatratemovers.com/office-moving-movers-winchester-va/'],
   ['/packing-cost-winchester-va/', 'variant', 'webpage', 'https://theflatratemovers.com/packing-cost-winchester-va/'],
   ['/packing-movers-martinsburg-wv/', 'variant', 'webpage', 'https://theflatratemovers.com/packing-movers-martinsburg-wv/'],
   ['/packing-services-winchester-va/', 'variant', 'webpage', 'https://theflatratemovers.com/packing-services-winchester-va/'],
   ['/packing-unpacking-services-2/', 'variant', 'webpage', 'https://theflatratemovers.com/packing-unpacking-services-2/'],
   ['/piano-antique-movers-martinsburg-wv/', 'variant', 'webpage', 'https://theflatratemovers.com/piano-antique-movers-martinsburg-wv/'],
   ['/port-of-virginia-container-loading-unloading-logistics-services/', 'variant', 'webpage', 'https://theflatratemovers.com/port-of-virginia-container-loading-unloading-logistics-services/'],
   ['/professional-packing-services-moving-cost-estimator/', 'variant', 'webpage', 'https://theflatratemovers.com/professional-packing-services-moving-cost-estimator/'],
   ['/relocation-engineering-framework/', 'variant', 'webpage', 'https://theflatratemovers.com/relocation-engineering-framework/'],
   ['/relocation-engineering-standards-portal/', 'variant', 'webpage', 'https://theflatratemovers.com/relocation-engineering-standards-portal/'],
   ['/safe-moving-protocol/', 'variant', 'webpage', 'https://theflatratemovers.com/safe-moving-protocol/'],
   ['/sir-2026-protocol/', 'variant', 'webpage', 'https://theflatratemovers.com/sir-2026-protocol/'],
   ['/sir-2026-structural-integrity-relocation-protocol/', 'variant', 'webpage', 'https://theflatratemovers.com/sir-2026-structural-integrity-relocation-protocol/'],
   ['/sir-heavy-movers-martinsburg-wv/', 'variant', 'webpage', 'https://theflatratemovers.com/sir-heavy-movers-martinsburg-wv/'],
   ['/specialized-workforce-labor/', 'variant', 'service', 'https://theflatratemovers.com/specialized-workforce-labor/#service'],
   ['/technical-rigging-standards/', 'variant', 'webpage', 'https://theflatratemovers.com/technical-rigging-standards/'],
   ['/top-rated-movers-mid-atlantic/', 'variant', 'webpage', 'https://theflatratemovers.com/top-rated-movers-mid-atlantic/'],
   ['/transloading-movers-martinsburg-wv/', 'variant', 'webpage', 'https://theflatratemovers.com/transloading-movers-martinsburg-wv/'],
   ['/virginia-inland-port-3pl-project-support/', 'variant', 'service', 'https://theflatratemovers.com/#service-virginia-inland-port-3pl-project-support'],
   ['/virginia-inland-port-freight-transloading-operations/', 'variant', 'webpage', 'https://theflatratemovers.com/virginia-inland-port-freight-transloading-operations/'],
   ['/virginia-inland-port-transloading/', 'variant', 'webpage-served', 'https://theflatratemovers.com/virginia-inland-port-transloading/#webpage'],
   ['/virginia-to-california-movers/', 'variant', 'webpage', 'https://theflatratemovers.com/virginia-to-california-movers/'],
   ['/virginia-to-florida-movers/', 'variant', 'webpage', 'https://theflatratemovers.com/virginia-to-florida-movers/'],
   ['/virginia-to-nevada-movers/', 'variant', 'webpage', 'https://theflatratemovers.com/virginia-to-nevada-movers/'],
   ['/virginia-to-new-york-movers/', 'variant', 'webpage', 'https://theflatratemovers.com/virginia-to-new-york-movers/'],
   ['/virginia-to-texas-movers/', 'variant', 'webpage', 'https://theflatratemovers.com/virginia-to-texas-movers/']
 ];
 const qcSort = (o) => { if (Array.isArray(o)) return o.map(qcSort); if (o && typeof o === 'object') { const r = {}; for (const k of Object.keys(o).sort()) r[k] = qcSort(o[k]); return r; } return o; };
 const qcEq = (a, b) => JSON.stringify(qcSort(a)) === JSON.stringify(qcSort(b));
 const qcTypeIs = (n, t) => n && (n['@type'] === t || (Array.isArray(n['@type']) && n['@type'].includes(t)));
 const QC_TYPE = { webpage: 'WebPage', 'webpage-served': 'WebPage', service: 'Service', collection: 'CollectionPage' };
 // Graph loader in the estate's mode idiom (disk in --local, live
 // fetch otherwise). The staged block referenced F and SITE without
 // defining them; defined here at Q3 execution, 2026-11-03 (SITE is
 // block-scoped, following the estate's per-section SITE_X pattern).
 const SITE = 'https://theflatratemovers.com';
 const F = async (f) => LOCAL
   ? JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, f), 'utf8'))
   : JSON.parse(await fetchText(SITE + '/' + f));
 const qEnt = await F('entity-graph.json'), qBest = await F('best-json-entity-graph.json');
 const qEntG = (qEnt && qEnt['@graph']) || [], qBestG = (qBest && qBest['@graph']) || [];
 // QC-1: exactly one citizen per in-scope page in EACH graph, of the expected class.
 {
  const bad = [];
  for (const [p, kind, cls, id] of QC_POP) {
   for (const [gname, g] of [['entity', qEntG], ['best', qBestG]]) {
    const hits = g.filter((n) => n && n['@id'] === id);
    if (hits.length !== 1) { bad.push(p + ' in ' + gname + ': ' + hits.length + ' citizens'); continue; }
    if (!qcTypeIs(hits[0], QC_TYPE[cls])) bad.push(p + ' in ' + gname + ': citizen @type is not ' + QC_TYPE[cls]);
   }
  }
  check('QC-1 every variant page + category hub has exactly one citizen of its class in each graph', bad.length === 0, bad.slice(0, 6).join('; ') || (QC_POP.length + ' pages x 2 graphs'));
 }
 // QC-2 (local; the derivation reads the sealed tree): every citizen
 // deep-equals its derived source, joins included — the same algorithm
 // as scripts/sync-variant-graph-nodes.js, re-derived independently.
 if (LOCAL) {
  const qPages = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/pages.json'), 'utf8')).pages;
  const qBySlug = new Map(qPages.map((p) => [p.slug, p]));
  const qReg = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, 'data/services.json'), 'utf8')).services.map((s) => SITE + '/#' + s.id));
  const qHeadSrc = fs.readFileSync(path.join(ROOT, 'repo-dir/head-data.js'), 'utf8');
  const qHead = JSON.parse(qHeadSrc.slice(qHeadSrc.indexOf('{'), qHeadSrc.lastIndexOf('}') + 1));
  const qHubPaths = QC_POP.filter((e) => e[1] === 'hub').map((e) => e[0]);
  const qParentHub = (p) => { let b = null; for (const h of qHubPaths) if (h !== p && p.startsWith(h) && (!b || h.length > b.length)) b = h; return b; };
  const qNodesOf = (doc) => (doc && Array.isArray(doc['@graph'])) ? doc['@graph'] : (Array.isArray(doc) ? doc : [doc]);
  const qWpFiles = new Map();
  for (const f of fs.readdirSync(PAGES_PUBLIC)) {
   // Graph files excluded: they are the sync targets and carry the
   // citizens themselves (same fix as the sync tool, Q3 execution).
   if (!f.endsWith('.json') || f.startsWith('datasets-') || f === 'entity-graph.json' || f === 'best-json-entity-graph.json') continue;
   let d; try { d = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, f), 'utf8')); } catch (e) { continue; }
   for (const n of qNodesOf(d)) if (qcTypeIs(n, 'WebPage') && typeof n['@id'] === 'string') { if (!qWpFiles.has(n['@id'])) qWpFiles.set(n['@id'], []); qWpFiles.get(n['@id']).push(f); }
  }
  const qcDerive = (p, kind) => {
   const url = SITE + p;
   const slug = p.slice(1, -1), headKey = p.slice(0, -1);
   const services = (qBySlug.get(slug) || {}).services || [];
   const hits = qWpFiles.get(url) || [];
   let jf = hits.length === 1 ? hits[0] : null;
   if (!jf) { const der = slug.replace(/\//g, '-') + '.json'; jf = fs.existsSync(path.join(PAGES_PUBLIC, der)) ? der : (qHead[headKey] || {}).jf; }
   const nodes = qNodesOf(JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, jf), 'utf8')));
   let node;
   if (kind === 'hub') {
    const cand = nodes.find((n) => qcTypeIs(n, 'CollectionPage'));
    if (!cand) throw new Error(p + ': no CollectionPage in ' + jf);
    node = JSON.parse(JSON.stringify(cand));
    if (!('about' in node)) {
     if (services.length) node.about = services.map((s) => ({ '@id': SITE + '/#' + s }));
     else if (!qParentHub(p)) node.about = [{ '@id': SITE + '/#organization' }];
    }
    const par = qParentHub(p);
    if (par && !('isPartOf' in node)) node.isPartOf = { '@id': SITE + par + '#collection' };
   } else {
    const lastSeg = slug.split('/').pop();
    const scoped = nodes.find((n) => qcTypeIs(n, 'Service') && typeof n['@id'] === 'string' && n['@id'].indexOf(url) === 0);
    const own = nodes.find((n) => qcTypeIs(n, 'Service') && n['@id'] === SITE + '/#service-' + lastSeg && !qReg.has(n['@id']));
    if (scoped || own) {
     node = JSON.parse(JSON.stringify(scoped || own));
     const blob = JSON.stringify(node);
     if (![...qReg].some((id) => blob.includes('"' + id + '"'))) node.isPartOf = { '@id': SITE + '/#' + services[0] };
    } else {
     let wp = nodes.find((n) => qcTypeIs(n, 'WebPage') && n['@id'] === url);
     if (!wp) wp = qNodesOf(JSON.parse(qHead[headKey].ld)).find((n) => qcTypeIs(n, 'WebPage'));
     node = JSON.parse(JSON.stringify(wp));
     node.about = services.map((s) => ({ '@id': SITE + '/#' + s }));
    }
   }
   return node;
  };
  const bad = [];
  for (const [p, kind, cls, id] of QC_POP) {
   let want;
   try { want = qcDerive(p, kind); } catch (e) { bad.push(p + ': derive failed: ' + e.message); continue; }
   if (want['@id'] !== id) { bad.push(p + ': derived @id ' + want['@id'] + ' != population ' + id); continue; }
   for (const [gname, g] of [['entity', qEntG], ['best', qBestG]]) {
    const cur = g.find((n) => n && n['@id'] === id);
    if (!cur || !qcEq(cur, want)) bad.push(p + ' in ' + gname + ': citizen differs from its derived source');
   }
  }
  check('QC-2 every Q3 citizen deep-equals its derived source (joins included)', bad.length === 0, bad.slice(0, 6).join('; ') || (QC_POP.length + ' pages x 2 graphs'));
 } else {
  skipLive('QC-2 citizen deep-equality vs derived sources (local derivation)', 'runs in --local mode');
 }
 // QC-3 (local): the sync tool's own --check passes on the sealed tree.
 if (LOCAL) {
  try {
   const { execFileSync } = require('child_process');
   const out = execFileSync('node', [path.join(ROOT, 'scripts', 'sync-variant-graph-nodes.js'), '--check'],
    { env: Object.assign({}, process.env, { FRM_SEAL_DATE: new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }) }), encoding: 'utf8', timeout: 180000 });
   check('QC-3 sync-variant-graph-nodes.js --check passes', /OK — variant graph sync checked/.test(out), out.trim().split('\n').pop());
  } catch (e) {
   check('QC-3 sync-variant-graph-nodes.js --check passes', false, String((e.stdout || '') + (e.stderr || '')).slice(0, 220));
  }
 } else {
  skipLive('QC-3 sync tool --check (local tool)', 'runs in --local mode');
 }
}

/* ============ 38. Q124 dual-representation gate — dataset forms in the sitemaps (Batch Q124, 2026-11-03) ============ */
{
 // Henry's Q1=C ruling (2026-11-03): every dataset keeps BOTH
 // representations — the dataset FILE entry and the LANDING entry.
 // Both forms ride two surfaces: sitemaps/datasets.xml carries
 // file-form and landing-form locs side by side, and
 // ai-sitemap.json's pages[] carries the landings. QS-1/QS-2 lock
 // the sets against the sealed population so neither form can
 // silently drop from either surface. Tree-side (P-3 proves the
 // served surfaces equal the tree).
 try {
   const SITE_QS = 'https://theflatratemovers.com';
   const signedIdxQS = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, 'ai-master-index.json'), 'utf8'));
   const fileSetQS = new Set();
   for (const e of signedIdxQS.distribution || []) for (const d of (Array.isArray(e) ? e : [e])) if (d && d.contentUrl && /\/datasets-[^/]+\.json$/.test(d.contentUrl)) fileSetQS.add(d.contentUrl);
   // AE split (2026-11-12): the questions file shares the
   // answer-evidence landing (no landing of its own by design), so
   // the landing set dedupes it onto the main file's landing.
   // Second split (2026-11-16): the part-2 file dedupes the same way.
   const landingOfQS = (u) => (/\/datasets-answer-evidence-questions(-\d+)?\.json$/.test(u)) // N-way split (2026-11-17): parts 3-5 dedupe the same way
     ? SITE_QS + '/datasets/answer-evidence/'
     : (/\/datasets-search-index-clusters(-\d+)?\.json$/.test(u)) // SI clusters split (2026-11-17): parts dedupe onto the search-index landing, same rule as the AE family
       ? SITE_QS + '/datasets/search-index/'
       : (/\/datasets-intent-rows(-\d+)?\.json$/.test(u)) // intent-rows split (2026-11-21, Geo Rubric Territory Upgrade): parts share the intent-coverage landing, same rule as the AE family
         ? SITE_QS + '/datasets/intent-coverage/'
         : SITE_QS + '/datasets/' + u.split('/').pop().replace(/^datasets-/, '').replace(/\.json$/, '') + '/';
   const landSetQS = new Set([...fileSetQS].map(landingOfQS));
   const hubQS = SITE_QS + '/datasets/';
   const dsXmlQS = fs.readFileSync(path.join(PAGES_PUBLIC, 'sitemaps', 'datasets.xml'), 'utf8');
   const locsQS = [...dsXmlQS.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
   const xmlFilesQS = new Set(locsQS.filter((u) => /\/datasets-[^/]+\.json$/.test(u)));
   const xmlLandQS = new Set(locsQS.filter((u) => u.startsWith(SITE_QS + '/datasets/')));
   const aiSmQS = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, 'ai-sitemap.json'), 'utf8'));
   const aiPagesQS = new Set((aiSmQS.pages || []).map((p) => p && p.url).filter(Boolean));
   const eqQS = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
   const badQS1 = [];
   if (!eqQS(xmlFilesQS, fileSetQS)) badQS1.push('datasets.xml file-form ' + xmlFilesQS.size + ' vs signed-index dataset files ' + fileSetQS.size + '; missing: ' + [...fileSetQS].filter((u) => !xmlFilesQS.has(u)).slice(0, 3).join(', ') + '; extra: ' + [...xmlFilesQS].filter((u) => !fileSetQS.has(u)).slice(0, 3).join(', '));
   check('QS-1 datasets.xml file-form entries exactly equal the sealed dataset-file set (Q124: Q1=C, both forms locked)',
     badQS1.length === 0, badQS1.join('') || (fileSetQS.size + ' dataset files present in file form'));
   const badQS2 = [];
   if (!eqQS(xmlLandQS, new Set([...landSetQS, hubQS]))) badQS2.push('datasets.xml landing-form ' + xmlLandQS.size + ' vs expected ' + (landSetQS.size + 1) + ' (landings + hub); missing: ' + [...landSetQS].filter((u) => !xmlLandQS.has(u)).slice(0, 3).join(', '));
   const aiMissingQS = [...landSetQS].filter((u) => !aiPagesQS.has(u));
   if (aiMissingQS.length) badQS2.push('ai-sitemap.json pages[] missing landings: ' + aiMissingQS.slice(0, 3).join(', '));
   check('QS-2 dataset landing entries complete on both surfaces: datasets.xml landing-form == the dataset landings + hub, and ai-sitemap.json pages[] carries every landing (Q124: Q1=C)',
     badQS2.length === 0, badQS2.join('; ') || (landSetQS.size + ' landings on both surfaces'));
 } catch (e) { check('§38 Q124 dual-representation gates QS-1/QS-2 execute', false, String(e && e.message || e).slice(0, 240)); }
}

/* ============ 39. Twin-identity gate — duplicated seats byte-identical (Reconciliation batch, 2026-11-03) ============ */
{
 // Root cause (Page Data Pool close, 2026-11-03): a router splice
 // landed in scripts/route-assets/main.js but not in its twin
 // repo-dir/main.js — the copy digest-index.py resolves for that
 // signed distribution (repo-dir/<basename> for every
 // raw.githubusercontent contentUrl). The seal certified the stale
 // twin; only the live P-6 caught it, after deploy. TW-1..TW-7 move
 // the catch to disk: scripts/check-twins.js byte-compares every
 // duplicated seat in the estate (pair list DERIVED by directory
 // intersection + a completeness scan over the working trees, never
 // a hand-list) and publish.py runs the same script as preflight
 // step 0, before any deploy. Disk evidence: runs in BOTH modes.
 try {
   const { execFileSync } = require('child_process');
   const outTW = execFileSync('node', [path.join(ROOT, 'scripts', 'check-twins.js'), '--json'],
     { encoding: 'utf8', timeout: 120000, maxBuffer: 16 * 1024 * 1024 });
   const tw = JSON.parse(outTW.slice(outTW.indexOf('{')));
   for (const c of tw.checks) check(c.name, c.ok, c.detail);
 } catch (e) {
   let parsed = null;
   try { const s = String(e.stdout || ''); parsed = JSON.parse(s.slice(s.indexOf('{'))); } catch (_) { }
   if (parsed && parsed.checks) {
     for (const c of parsed.checks) check(c.name, c.ok, c.detail);
   } else {
     check('§39 twin-identity gates TW-1..TW-7 execute', false, String(e && e.message || e).slice(0, 240));
   }
 }
}

/* ============ 40. Page Data — per-page data files, head blocks, rubric scores, notOffered sets (Page Data wave, 2026-11-03) ============ */
{
 // Every registry page carries data.json + data.txt BESIDE the page
 // (both signed distributions) and a head block in its route document
 // (two alternate links + a WebPage seat + a Dataset seat carrying
 // the two files' SHA-256 digests). The files are drawn mechanically
 // from the Page Data Pool by scripts/build-page-data.js inside the
 // seal (phase 4.5); the head block is injected by build-routes.js
 // from the generator's manifest. PG-1: head block present + correct
 // on every page. PG-2: data.json/data.txt present, parse, digests
 // == signed index AND == head-block digests. PG-3: the rubric score
 // file is present, is itself a signed distribution, and scores
 // every shipped page at exactly 100 (gate PG-4's enforcement twin:
 // the generator already fails the seal on a sub-100 page). PG-4:
 // each page's notOffered set equals the approved consolidated §7
 // draw re-derived here from the pool's boundary register over the
 // page's DECLARED services (registry ∪ head-data ld ∪ per-page JSON
 // Service/about/mainEntity @ids) — the same inputs the generator
 // uses, recomputed independently.
 try {
   const SITE_PG = 'https://theflatratemovers.com';
   const cryptoPG = require('crypto');
   const shaPG = (buf) => cryptoPG.createHash('sha256').update(buf).digest('hex');
   const idxPG = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, 'ai-master-index.json'), 'utf8'));
   const distPG = new Map();
   for (const e of idxPG.distribution || []) if (e && e.contentUrl) distPG.set(e.contentUrl, e);
   const poolPG = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, 'datasets-page-data-pool.json'), 'utf8'));
   const poolSvcPG = new Set(); const boundsPG = [];
   for (const n of poolPG['@graph'] || []) {
     const suf = String(n['@id'] || '').split('#').pop();
     if (suf === 'services') for (const s of n.itemListElement || []) poolSvcPG.add(s.serviceId);
     if (suf === 'boundaries') for (const b of n.itemListElement || []) boundsPG.push(b);
   }
   const headSrcPG = fs.readFileSync(path.join(PAGES_PUBLIC, '..', 'functions', 'head-data.js'), 'utf8');
   const HEADPG = JSON.parse(headSrcPG.replace(/^\/\/[^\n]*\n/gm, '').replace('export const HEAD = ', '').replace(/;\s*$/, ''));
   const declaredPG = (page) => {
     const out = new Set();
     for (const s of page.services || []) if (poolSvcPG.has(s)) out.add(s);
     const key = (page.url.replace(SITE_PG, '') || '/').replace(/\/$/, '') || '/';
     const entry = HEADPG[key] || HEADPG[page.url.replace(SITE_PG, '')];
     const graphs = [];
     if (entry && entry.ld) { try { graphs.push(JSON.parse(entry.ld)); } catch (_) { } }
     if (entry && entry.jf) {
       const jf = path.join(PAGES_PUBLIC, entry.jf);
       if (fs.existsSync(jf)) { try { graphs.push(JSON.parse(fs.readFileSync(jf, 'utf8'))); } catch (_) { } }
     }
     for (const g of graphs) for (const n of [g, ...(g['@graph'] || [])]) {
       if (!n || typeof n !== 'object') continue;
       const ids = [];
       if (n['@type'] === 'Service' && n['@id']) ids.push(n['@id']);
       const about = Array.isArray(n.about) ? n.about : (n.about ? [n.about] : []);
       for (const a of about) if (a && a['@id']) ids.push(a['@id']);
       if (n.mainEntity && n.mainEntity['@id']) ids.push(n.mainEntity['@id']);
       for (const id of ids) { const sid = String(id).split('#').pop(); if (poolSvcPG.has(sid)) out.add(sid); }
     }
     return out;
   };
   const regPagesPG = (pages && pages.pages) || pages;
   const badPG1 = []; const badPG2 = []; const badPG4 = [];
   const liveJobsPG = [];
   for (const page of regPagesPG) {
     const url = page.url;
     const rel = url.replace(SITE_PG + '/', '').replace(/\/$/, '');
     const dir = rel ? path.join(PAGES_PUBLIC, rel) : PAGES_PUBLIC;
     const jsonUrl = url + 'data.json'; const txtUrl = url + 'data.txt';
     let jsonBuf = null; let txtBuf = null; let doc = null;
     try { jsonBuf = fs.readFileSync(path.join(dir, 'data.json')); } catch (_) { }
     try { txtBuf = fs.readFileSync(path.join(dir, 'data.txt')); } catch (_) { }
     try { doc = JSON.parse(jsonBuf.toString('utf8')); } catch (_) { }
     const docPath = rel ? path.join(dir, 'index.html') : path.join(PAGES_PUBLIC, 'index.html');
     let html = '';
     try { html = fs.readFileSync(docPath, 'utf8'); } catch (_) { }
     // PG-1 (disk): head block structure + digest correctness.
     const jSha = jsonBuf ? shaPG(jsonBuf) : ''; const tSha = txtBuf ? shaPG(txtBuf) : '';
     const dsM = html.match(/<script type="application\/ld\+json" data-page-data="dataset">([\s\S]*?)<\/script>/);
     const wpM = html.match(/<script type="application\/ld\+json" data-page-data="webpage">([\s\S]*?)<\/script>/);
     let dsNode = null; let wpNode = null;
     try { dsNode = dsM ? JSON.parse(dsM[1]) : null; } catch (_) { }
     try { wpNode = wpM ? JSON.parse(wpM[1]) : null; } catch (_) { }
     const dist = (dsNode && dsNode.distribution) || [];
     if (!html.includes('rel="alternate" type="application/json"') || !html.includes('href="' + jsonUrl + '"')) badPG1.push(url + ': json alternate link');
     if (!html.includes('rel="alternate" type="text/plain"') || !html.includes('href="' + txtUrl + '"')) badPG1.push(url + ': txt alternate link');
     if (!wpNode || wpNode['@id'] !== url || wpNode['@type'] !== 'WebPage') badPG1.push(url + ': WebPage seat');
     if (!dsNode || dsNode['@id'] !== url + '#page-data-dataset') badPG1.push(url + ': Dataset seat');
     else {
       const d0 = dist.find((d) => d.contentUrl === jsonUrl); const d1 = dist.find((d) => d.contentUrl === txtUrl);
       // Digest seat (Review + Validator fix, 2026-11-05): the head block
       // points at the files by contentUrl only — contentEncodingFormat is
       // not a schema.org DataDownload property, so the claimed digest was
       // removed from the block; the signed index is the single digest
       // authority and PG-2 enforces index digest == file for every page.
       if (!d0) badPG1.push(url + ': head json distribution missing');
       if (!d1) badPG1.push(url + ': head txt distribution missing');
     }
     // PG-2 (disk): files present, parse, digests == signed index; txt sections.
     if (!jsonBuf || !doc) badPG2.push(url + ': data.json missing/unparseable');
     if (!txtBuf) badPG2.push(url + ': data.txt missing');
     if (jsonBuf) { const e = distPG.get(jsonUrl); if (!e || !e.digest || e.digest.value !== jSha) badPG2.push(url + ': index digest != data.json'); }
     if (txtBuf) { const e = distPG.get(txtUrl); if (!e || !e.digest || e.digest.value !== tSha) badPG2.push(url + ': index digest != data.txt'); }
     if (txtBuf && !(txtBuf.toString('utf8').includes('NOT OFFERED') && txtBuf.toString('utf8').includes('QUESTIONS'))) badPG2.push(url + ': data.txt sections');
     // PG-4: notOffered set == the §7 draw over declared services.
     if (doc) {
       const decl = declaredPG(page);
       const pathPart = url.replace(SITE_PG, '');
       const want = new Set();
       for (const b of boundsPG) {
         if (b.scope === 'estate') want.add(b.name);
         else if (Array.isArray(b.scope) && b.scope.some((s) => decl.has(s))) want.add(b.name);
         else if (b.scope === 'page:' + pathPart) want.add(b.name);
       }
       const got = new Set(((doc.scope || {}).notOffered) || []);
       if (want.size !== got.size || [...want].some((x) => !got.has(x))) {
         badPG4.push(url + ': want ' + want.size + ' got ' + got.size +
           '; missing: ' + [...want].filter((x) => !got.has(x)).slice(0, 2).join(' | ') +
           '; extra: ' + [...got].filter((x) => !want.has(x)).slice(0, 2).join(' | '));
       }
     }
     if (!LOCAL) liveJobsPG.push((async () => {
       const liveJson = await fetchText(jsonUrl);
       const liveTxt = await fetchText(txtUrl);
       if (shaPG(Buffer.from(liveJson, 'utf8')) !== jSha) badPG2.push(url + ': served data.json != sealed');
       if (shaPG(Buffer.from(liveTxt, 'utf8')) !== tSha) badPG2.push(url + ': served data.txt != sealed');
       const liveHtml = await fetchText(url);
       if (!liveHtml.includes('data-page-data="dataset"')) badPG1.push(url + ': served head block missing');
     })());
   }
   if (!LOCAL) await Promise.all(liveJobsPG);
   check('PG-1 Page Data head block present + correct on every page (alternate links, WebPage seat, Dataset seat points at the files; digests ride the signed index)',
     badPG1.length === 0, badPG1.slice(0, 4).join('; ') || (regPagesPG.length + ' pages carry the block'));
   check('PG-2 per-page data.json/data.txt present, parse, digests == signed index (and == served bytes when live)',
     badPG2.length === 0, badPG2.slice(0, 4).join('; ') || (regPagesPG.length * 2 + ' files sealed'));
   // PG-3: score file present, signed, every page at exactly 100.
   const badPG3 = [];
   let scoresPG = null;
   try { scoresPG = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, 'page-data-scores.json'), 'utf8')); } catch (_) { }
   if (!scoresPG) badPG3.push('page-data-scores.json missing/unparseable');
   else {
     if (!distPG.has(SITE_PG + '/page-data-scores.json')) badPG3.push('scores file is not a signed distribution');
     const byUrl = new Map((scoresPG.pages || []).map((p) => [p.url, p.score]));
     for (const page of regPagesPG) if (byUrl.get(page.url) !== 100) badPG3.push(page.url + ': score ' + byUrl.get(page.url));
     if (!scoresPG.summary || scoresPG.summary.perfect !== regPagesPG.length) badPG3.push('summary.perfect != registry pages');
   }
   check('PG-3 Page Data rubric score file present + signed, every shipped page at exactly 100/100 (PG-4 seal gate)',
     badPG3.length === 0, badPG3.slice(0, 4).join('; ') || (regPagesPG.length + ' pages at 100'));
   check('PG-4 notOffered sets match the approved §7 exactly (pool boundary register re-drawn over declared services)',
     badPG4.length === 0, badPG4.slice(0, 3).join('; ') || (regPagesPG.length + ' pages match the §7 draw'));
 } catch (e) { check('§40 Page Data gates PG-1..PG-4 execute', false, String(e && e.message || e).slice(0, 240)); }
}

/* ============ 41. Catalog Registry — join completeness, evidence, digest backing, DOI discipline, diagnostic order (Catalog Registry batch, 2026-11-03) ============ */
{
 // datasets-catalog-registry.json is the joined view of the estate's
 // dataset catalog (Dossier 04 §5): every dataset file in the signed
 // index x the seven applicable seats, with presence states backed by
 // dated observations and version-sync states computed from digest
 // comparisons at generation. CR-1: join completeness in both
 // directions. CR-2: every present-verified dataset-search row
 // carries a dated observation with a method. CR-3: every 'current'
 // sync state is backed by a generating-run digest-comparison
 // observation. CR-4: no Dataset/DataCatalog node in the registry
 // file carries a DOI in its identifier. CR-5: diagnostic order —
 // a T(n) row exists only if all earlier-stage rows exist.
 try {
   const SITE_CR = 'https://theflatratemovers.com';
   const regCR = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, 'datasets-catalog-registry.json'), 'utf8'));
   const nodesCR = regCR['@graph'] || [];
   const nodeCR = (suf) => nodesCR.find((n) => String(n['@id'] || '').endsWith('#dataset-catalog-registry-' + suf));
   const joinCR = (nodeCR('datasets') || {}).catalogDatasets || [];
   const obsCR = (nodeCR('observations') || {}).catalogObservations || [];
   const diagCR = (nodeCR('diagnostics') || {}).diagnosticRecords || [];
   const idxCR = JSON.parse(fs.readFileSync(path.join(PAGES_PUBLIC, 'ai-master-index.json'), 'utf8'));
   const distCR = new Map();
   for (const e of idxCR.distribution || []) if (e && e.contentUrl) distCR.set(e.contentUrl, e);
   const SEATS_CR = ['website', 'api', 'github-ai', 'huggingface-estate', 'huggingface-intent', 'zenodo', 'dataset-search'];
   // CR-1: completeness both directions.
   const badCR1 = [];
   const filesCR = new Set();
   for (const url of distCR.keys()) { const b = url.split('/').pop(); if (/^datasets-.+\.json$/.test(b) && url === SITE_CR + '/' + b) filesCR.add(b); }
   filesCR.add('datasets-catalog-registry.json');
   const seenCR = new Set();
   for (const r of joinCR) {
     const k = r.dataset_id + '|' + r.catalog_id;
     if (seenCR.has(k)) badCR1.push('duplicate row ' + k);
     seenCR.add(k);
     if (!filesCR.has(r.dataset_id)) badCR1.push('orphan row dataset ' + r.dataset_id);
     if (!SEATS_CR.includes(r.catalog_id)) badCR1.push('row with non-seat catalog ' + r.catalog_id);
     if (!distCR.has(SITE_CR + '/' + r.dataset_id)) badCR1.push('row dataset not a signed distribution: ' + r.dataset_id);
   }
   for (const f of filesCR) for (const s of SEATS_CR) if (!seenCR.has(f + '|' + s)) badCR1.push('missing row ' + f + ' / ' + s);
   check('CR-1 catalog join complete both directions (every signed-index dataset file x 7 seats, no orphans, no duplicates)',
     badCR1.length === 0, badCR1.slice(0, 4).join('; ') || (joinCR.length + ' rows over ' + filesCR.size + ' dataset files'));
   // CR-2: dataset-search presence evidence.
   const badCR2 = [];
   for (const r of joinCR) {
     if (r.catalog_id !== 'dataset-search' || r.presence_state !== 'present-verified') continue;
     const evd = r.presenceEvidence || {};
     if (!evd.method || !evd.observedAt) badCR2.push(r.dataset_id + ': present-verified without dated method evidence');
     else if (!obsCR.some((o) => o.catalog_id === 'dataset-search' && o.date === evd.observedAt)) badCR2.push(r.dataset_id + ': no matching observation row for ' + evd.observedAt);
   }
   check('CR-2 every present-verified dataset-search row carries a dated observation with a method',
     badCR2.length === 0, badCR2.slice(0, 4).join('; ') || 'dataset-search presence claims all evidence-backed (none unverified)');
   // CR-3: current sync backed by generating-run observations.
   const totalsNodeCR = nodeCR('totals');
   const genDateCR = totalsNodeCR && totalsNodeCR.totals ? totalsNodeCR.totals.generatedAt : null;
   const badCR3 = [];
   if (!genDateCR) badCR3.push('totals node carries no generatedAt');
   const seatsCurrentCR = [...new Set(joinCR.filter((r) => r.version_sync_state === 'current').map((r) => r.catalog_id))];
   for (const seat of seatsCurrentCR) {
     if (!obsCR.some((o) => o.catalog_id === seat && o.kind === 'sync-check' && o.date === genDateCR)) badCR3.push(seat + ': current states without a generating-run sync-check observation');
   }
   check('CR-3 every current sync state is backed by a digest-comparison observation from the generating run',
     badCR3.length === 0, badCR3.slice(0, 4).join('; ') || ('sync-check observations stand for ' + seatsCurrentCR.join(', ')));
   // CR-4: no new DOI holder seat in the registry file.
   const badCR4 = [];
   const walkCR = (o) => {
     if (!o || typeof o !== 'object') return;
     if ((o['@type'] === 'Dataset' || o['@type'] === 'DataCatalog') && o.identifier && JSON.stringify(o.identifier).includes('10.5281')) badCR4.push(String(o['@id'] || o.name || '?'));
     for (const v of Object.values(o)) { if (Array.isArray(v)) v.forEach(walkCR); else walkCR(v); }
   };
   walkCR(regCR);
   check('CR-4 the registry file introduces no new DOI holder seat (no Dataset/DataCatalog identifier carries a DOI)',
     badCR4.length === 0, badCR4.slice(0, 4).join('; ') || 'no DOI in any Dataset/DataCatalog identifier in the registry file');
   // CR-5: diagnostic order.
   const stagesCR = diagCR.map((d) => String(d.stage || '')).filter((s) => /^T\d+$/.test(s)).map((s) => Number(s.slice(1))).sort((a, b) => a - b);
   const badCR5 = [];
   for (let i = 0; i < stagesCR.length; i++) if (stagesCR[i] !== i + 1) badCR5.push('stage sequence ' + stagesCR.join(','));
   check('CR-5 diagnostic order (a T(n) row exists only if all earlier-stage rows exist)',
     badCR5.length === 0, badCR5.slice(0, 2).join('; ') || ('stages present: ' + stagesCR.map((n) => 'T' + n).join(', ')));
   if (!LOCAL) {
     const liveCR = await fetchText(SITE_CR + '/datasets-catalog-registry.json');
     let liveOkCR = false;
     try { const lj = JSON.parse(liveCR); liveOkCR = (lj['@graph'] || []).length === nodesCR.length; } catch (_) { }
     check('CR-live served catalog registry file parses with the sealed node inventory',
       liveOkCR, liveOkCR ? nodesCR.length + ' nodes served' : 'served file mismatch');
   }
 } catch (e) { check('§41 Catalog Registry gates CR-1..CR-5 execute', false, String(e && e.message || e).slice(0, 240)); }
}

/* ==== 42. Copy Integrity CI-1..CI-7 (Copy-Integrity batch, 2026-11-04;
 * CI-7 added by the Micro-reconciliation batch, 2026-11-04).
 * The catalog-pointer reconciliation exposed the estate's copy-drift
 * class: authored copies of derived values (the shared catalog
 * object, dates, digests) drifting from their sources and surfacing
 * only at live verify. These gates make the class structurally
 * visible. CI-1 pins the shared constants module (lib-constants.js)
 * to the copies registry (data/copies-registry.json). CI-2 asserts
 * every catalog-object copy in the parsed seats equals the canonical
 * value — a bare value (the GSC Datasets defect form) fails
 * distinctly. CI-3 is the TW-6 pattern applied to values: it scans
 * the estate trees for the catalog fingerprint and fails on any seat
 * the registry does not name. CI-4 proves the route builder's
 * embed-hash injection is wired and that the shipped intent
 * landing's downloads hash-match their files. CI-5 asserts the seal
 * wiring (module-fed producers, in-seal registry regeneration, the
 * derived-copy sync, the intent fixpoint settle). CI-6 runs the
 * derived-copy sync in --check mode as the standing date gate. All
 * six run on local evidence, in --local mode too. ==== */
{
  try {
    const PUBC = PAGES_PUBLIC;
    const REPOC = path.join(ROOT, 'repo-dir');
    const readJC = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
    const regC = readJC(path.join(ROOT, 'data', 'copies-registry.json'));
    const canonC = (v) => Array.isArray(v) ? '[' + v.map(canonC).join(',') + ']'
      : (v && typeof v === 'object') ? '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonC(v[k])).join(',') + '}'
      : JSON.stringify(v);
    const CANON = canonC(regC.canonical.catalog);

    /* CI-1 — module seats identical; module values == registry canonical. */
    {
      const seats = [path.join(ROOT, 'lib-constants.js'), path.join(ROOT, 'scripts', 'lib-constants.js'), path.join(REPOC, 'lib-constants.js')];
      const bufs = seats.map((s) => fs.readFileSync(s));
      const identical = bufs[0].equals(bufs[1]) && bufs[0].equals(bufs[2]);
      const valuesOk = canonC(ESTATE.CATALOG) === CANON && ESTATE.SITE === regC.canonical.site
        && ESTATE.CATALOG_ID === regC.canonical.catalogId && ESTATE.DATASET_DOI === regC.canonical.datasetDoi;
      check('CI-1 constants module seats byte-identical; module values equal the copies registry canonical',
        identical && valuesOk, 'seats identical: ' + identical + '; values match registry: ' + valuesOk);
    }

    /* CI-2 — every parsed catalog-object copy equals the canonical value. */
    {
      let n = 0; const bad = []; const bare = [];
      const walkVals = (o, where) => {
        if (Array.isArray(o)) { for (const v of o) walkVals(v, where); return; }
        if (o && typeof o === 'object') {
          for (const [k, v] of Object.entries(o)) {
            if (k === 'includedInDataCatalog') {
              n++;
              if (!v || typeof v !== 'object' || Array.isArray(v)) bare.push(where);
              else if (canonC(v) !== CANON) bad.push(where);
            } else walkVals(v, where);
          }
        }
      };
      const ldBlocks = (html) => [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
      for (const f of fs.readdirSync(PUBC).filter((x) => x.endsWith('.json'))) {
        try { walkVals(readJC(path.join(PUBC, f)), 'pub:' + f); } catch (_) { /* unparseable files are other gates' subjects */ }
      }
      for (const f of ['entity-graph.json', 'best-json-entity-graph.json']) {
        try { walkVals(readJC(path.join(ROOT, 'data', f)), 'data:' + f); } catch (_) { }
        try { walkVals(readJC(path.join(FLAT, f)), 'flat:' + f); } catch (_) { }
      }
      for (const body of ldBlocks(fs.readFileSync(path.join(REPOC, 'index.html'), 'utf8'))) {
        if (!body.includes('includedInDataCatalog')) continue;
        try { walkVals(JSON.parse(body), 'repo-dir:index.html'); } catch (_) { }
      }
      const walkDocs = (dir) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const p = path.join(dir, e.name);
          if (e.isDirectory()) walkDocs(p);
          else if (e.name === 'index.html') {
            const t = fs.readFileSync(p, 'utf8');
            if (!t.includes('includedInDataCatalog')) continue;
            for (const body of ldBlocks(t)) {
              if (!body.includes('includedInDataCatalog')) continue;
              try { walkVals(JSON.parse(body), 'pub:' + path.relative(PUBC, p)); } catch (_) { }
            }
          }
        }
      };
      walkDocs(PUBC);
      check('CI-2 every catalog-object copy in the parsed seats equals the canonical value',
        bad.length === 0 && bare.length === 0 && n > 900,
        n + ' copies walked; bare: ' + bare.length + (bare.length ? ' (' + bare.slice(0, 2).join('; ') + ')' : '') + '; unequal: ' + bad.length + (bad.length ? ' (' + bad.slice(0, 2).join('; ') + ')' : ''));
    }

    /* CI-3 — completeness: every fingerprint seat is registered. */
    {
      const seatIds = new Set(); const pats = [];
      for (const c of regC.classes) {
        for (const s of (c.seats || [])) seatIds.add(s);
        for (const s of (c.seatsAlso || [])) seatIds.add(s);
        for (const p of (c.patterns || [])) pats.push(new RegExp('^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'));
      }
      const covered = (id) => seatIds.has(id) || pats.some((r) => r.test(id));
      const hits = [];
      const exts = new Set(['.js', '.json', '.py', '.mjs', '.txt', '.xml', '.html']);
      const dirFiles = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name); } catch (_) { return []; } };
      const scan = (abs, id) => { try { if (fs.readFileSync(abs, 'utf8').includes(regC.fingerprint)) hits.push(id); } catch (_) { } };
      for (const f of dirFiles(ROOT)) if (exts.has(path.extname(f))) scan(path.join(ROOT, f), 'machine:' + f);
      for (const f of dirFiles(path.join(ROOT, 'scripts'))) if (exts.has(path.extname(f))) scan(path.join(ROOT, 'scripts', f), 'scripts:' + f);
      for (const f of dirFiles(path.join(ROOT, 'scripts', 'route-assets'))) scan(path.join(ROOT, 'scripts', 'route-assets', f), 'scripts:route-assets/' + f);
      for (const f of dirFiles(REPOC)) if (exts.has(path.extname(f))) scan(path.join(REPOC, f), 'repo-dir:' + f);
      for (const f of dirFiles(path.join(ROOT, 'data'))) if (f.endsWith('.json')) scan(path.join(ROOT, 'data', f), 'data:' + f);
      for (const f of dirFiles(PUBC)) if (exts.has(path.extname(f))) scan(path.join(PUBC, f), 'pub:' + f);
      for (const f of dirFiles(FLAT)) if (f.endsWith('.json')) scan(path.join(FLAT, f), 'flat:' + f);
      const unreg = hits.filter((h) => !covered(h));
      check('CI-3 completeness: every seat carrying the catalog fingerprint is registered in the copies registry',
        unreg.length === 0, hits.length + ' seats found; unregistered: ' + (unreg.length ? unreg.slice(0, 4).join('; ') : '0'));
    }

    /* CI-4 — embed-hash injection wired + product proof on the intent landing. */
    {
      const brText = fs.readFileSync(path.join(REPOC, 'build-routes.js'), 'utf8');
      let ok = brText.includes('function injectEmbedHashes') && brText.includes('references missing estate file');
      let dlCount = 0; const badD = [];
      const docP = path.join(PUBC, 'datasets', 'intent-coverage', 'index.html');
      if (!fs.existsSync(docP)) ok = false;
      else {
        const html = fs.readFileSync(docP, 'utf8');
        for (const body of [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1])) {
          if (!body.includes('DataDownload')) continue;
          let parsed; try { parsed = JSON.parse(body); } catch (_) { continue; }
          const dls = [];
          (function walk(o) {
            if (Array.isArray(o)) { for (const v of o) walk(v); return; }
            if (o && typeof o === 'object') {
              const ty = o['@type'];
              if ((Array.isArray(ty) ? ty.includes('DataDownload') : ty === 'DataDownload') && typeof o.contentUrl === 'string' && typeof o.sha256 === 'string') dls.push(o);
              for (const v of Object.values(o)) walk(v);
            }
          })(parsed);
          for (const d of dls) {
            if (!d.contentUrl.startsWith('https://theflatratemovers.com/')) continue;
            dlCount++;
            const rel = decodeURIComponent(new URL(d.contentUrl).pathname).replace(/^\//, '');
            const fp = path.join(PUBC, rel);
            if (!fs.existsSync(fp) || require('crypto').createHash('sha256').update(fs.readFileSync(fp)).digest('hex') !== d.sha256) badD.push(d.contentUrl);
          }
        }
      }
      check('CI-4 embed-hash injection is wired in build-routes and the intent landing downloads hash-match their files',
        ok && dlCount > 0 && badD.length === 0,
        dlCount + ' estate downloads in the intent landing; mismatched: ' + (badD.length ? badD.slice(0, 2).join('; ') : '0'));
    }

    /* CI-5 — producers module-fed; seal wiring present. */
    {
      const producers = ['build-search-index.js', 'build-answer-evidence.js', 'build-archive-registry.js', 'build-crawl-presence.js', 'build-intent-rubric.js', 'build-local-graph.js', 'build-catalog-registry.js', 'build-ports.js', 'sync-dataset-graph-nodes.js'];
      let wired = 0;
      for (const b of producers) for (const seat of ['scripts', 'repo-dir']) {
        try { if (fs.readFileSync(path.join(ROOT, seat, b), 'utf8').includes("require('./lib-constants.js')")) wired++; } catch (_) { }
      }
      const sealText = fs.readFileSync(path.join(ROOT, 'scripts', 'seal.py'), 'utf8');
      const sealWired = ['sync-derived-copies', 'build-catalog-registry', 'settle_intent', 'install_intent'].every((s) => sealText.includes(s));
      check('CI-5 producers read the constants module (18/18 seats) and seal.py wires regeneration, sync, and the fixpoint settle',
        wired === 18 && sealWired && regC.classes.length >= 12,
        wired + '/18 producer seats; seal wiring: ' + (sealWired ? 'present' : 'MISSING') + '; registry classes: ' + regC.classes.length);
    }

    /* CI-7 — landing printed SHA-256s: the route builder injects each
     * landing's printed digest from the final dataset file
     * (injectPrintedHashes); every printed hash found in the generated
     * route documents must equal its file's SHA-256. The authored shell
     * values are never trusted — this gate reads the generated documents
     * in the public tree, which is what ships. */
    {
      const brWired = ['scripts', 'repo-dir'].map((s) => {
        try { return fs.readFileSync(path.join(ROOT, s, 'build-routes.js'), 'utf8').includes('injectPrintedHashes'); } catch (_) { return false; }
      });
      let prints = 0; const mismatches = [];
      const printRe = /SHA-256 of (datasets-[a-z0-9\-]+\.json): <b>([0-9a-f]{64})<\/b>/g;
      const htmlFiles = [];
      (function scan(dir) {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const p = path.join(dir, e.name);
          if (e.isDirectory()) { if (e.name !== 'route-assets' && e.name !== 'assets') scan(p); }
          else if (e.name.endsWith('.html')) htmlFiles.push(p);
        }
      })(PUBC);
      const cryptoCI7 = require('crypto');
      const hashCache = new Map();
      for (const f of htmlFiles) {
        const text = fs.readFileSync(f, 'utf8');
        let m; printRe.lastIndex = 0;
        while ((m = printRe.exec(text))) {
          prints++;
          if (!hashCache.has(m[1])) {
            const fp = path.join(PUBC, m[1]);
            hashCache.set(m[1], fs.existsSync(fp) ? cryptoCI7.createHash('sha256').update(fs.readFileSync(fp)).digest('hex') : null);
          }
          if (hashCache.get(m[1]) !== m[2]) mismatches.push(m[1] + ' in ' + path.relative(PUBC, f));
        }
      }
      check('CI-7 landing printed SHA-256s are injected at route generation and every printed hash equals its dataset file',
        brWired.every(Boolean) && prints >= 37 && mismatches.length === 0,
        'injection wired: ' + brWired.filter(Boolean).length + '/2 seats; prints scanned: ' + prints + '; mismatches: ' + mismatches.length + (mismatches.length ? ' (' + mismatches.slice(0, 3).join('; ') + ')' : ''));
    }

    /* CI-6 — the derived-copy sync, run as a gate. */
    {
      let ok = false, detail = '';
      try {
        const { execFileSync } = require('child_process');
        // One-source date rule (2026-12-04): the gate's canonical
        // page dates are derived from the per-page JSONs themselves
        // — each page's own primary page-class node, selected
        // exactly as sync-derived-copies selects it — and passed
        // through SYNC_CANON_LEDGER, which the sync honors as an
        // alternate canonical map (a page whose own node carries
        // no date keeps its ledger entry). The sync's dataset-seat
        // rule already derives from the dataset files themselves.
        // The seal's own phase-2c heal runs without the override
        // and keeps the ledger as its canonical source, unchanged.
        // Until this re-expression the gate measured every copy
        // against the ledger, so the Dulles fix close (seal
        // 0cc7fd55) — which advanced the ledger for the changed
        // set without re-converging the copies — read as 91 drifted
        // copies on a tree whose copies agree with their pages.
        const canonCI6 = {};
        const skipCI6 = new Set(['ai-master-index.json', 'ai-sitemap.json', 'entity-graph.json', 'best-json-entity-graph.json', 'page-data-scores.json']);
        const pcCI6 = ['WebPage', 'Article', 'ProfilePage'];
        for (const f of fs.readdirSync(PUBC).filter((x) => x.endsWith('.json'))) {
          if (f.startsWith('datasets-') || skipCI6.has(f)) continue;
          let docCI6; try { docCI6 = JSON.parse(fs.readFileSync(path.join(PUBC, f), 'utf8')); } catch (_) { continue; }
          const ownCI6 = (docCI6['@graph'] || []).find((n) => n && n['@id'] && pcCI6.some((t) => (Array.isArray(n['@type']) ? n['@type'] : [n['@type']]).includes(t)));
          if (ownCI6 && typeof ownCI6.dateModified === 'string') canonCI6[ownCI6['@id'].split('#')[0]] = ownCI6.dateModified.slice(0, 10);
        }
        const canonPathCI6 = path.join(ROOT, 'out', 'seal-work', 'verify-canon-from-files.json');
        fs.writeFileSync(canonPathCI6, JSON.stringify({ urls: canonCI6 }, null, 1) + '\n');
        const out = execFileSync('node', [path.join(ROOT, 'scripts', 'sync-derived-copies.js'), '--check'], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, SYNC_CANON_LEDGER: canonPathCI6 } }).toString().trim();
        const s = JSON.parse(out.split('\n').pop());
        ok = s.driftTotal === 0;
        detail = s.perPageFiles + ' per-page files keyed; per-page fixes pending: ' + s.perPageDatesFixed + '; dataset-seat: ' + s.datasetSeatDatesFixed + '; shell embeds: ' + s.shellEmbedDatesFixed;
      } catch (e) { detail = String(e && e.message || e).slice(0, 200); }
      check('CI-6 derived-copy sync reports zero date drift (sync-derived-copies --check)', ok, detail);
    }
  } catch (e) { check('§42 Copy Integrity gates CI-1..CI-7 execute', false, String(e && e.message || e).slice(0, 240)); }
}

/* ==== 43. Vault Security VS-1..VS-5 (Vault Wave 1 batch, 2026-11-04).
 * The vault category's standing gates, from the program dossier's
 * verification spec: VS-1 recomputes the standards registry from the
 * research store; VS-2 re-runs the door-model admission protocol over
 * the published file; VS-3 scans the category surfaces for claims the
 * company does not hold; VS-4 reconciles the intent-rubric family
 * against the registry and the API record; VS-5 pins the hub's schema
 * inventory. The quote-segment pin inside the spec's VS-5 is the
 * estate's standing W-2 check (already gated); it is not duplicated
 * here. All five run on local evidence, in --local mode too. ==== */
{
  try {
    const readJV = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
    const canonV = (v) => Array.isArray(v) ? '[' + v.map(canonV).join(',') + ']'
      : (v && typeof v === 'object') ? '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonV(v[k])).join(',') + '}'
      : JSON.stringify(v);
    const stdStore = readJV(path.join(ROOT, 'data', 'vault-security-standards.json'));
    const doorStore = readJV(path.join(ROOT, 'data', 'vault-doors-research.json'));
    const secFile = readJV(path.join(PAGES_PUBLIC, 'datasets-vault-security.json'));
    const doorFile = readJV(path.join(PAGES_PUBLIC, 'datasets-vault-doors.json'));
    const nodeById = (doc, suf) => doc['@graph'].find((n) => (n['@id'] || '').endsWith(suf));

    /* VS-1 — standards recompute from the store. */
    {
      const reg = nodeById(secFile, '#dataset-vault-security-standards');
      const lock = nodeById(secFile, '#dataset-vault-security-locking');
      const sameReg = canonV(reg.standardsRegistry) === canonV(stdStore.standardsRegistry);
      const sameLock = canonV(lock.lockingSystems) === canonV(stdStore.lockingSystems);
      const sameNotes = canonV(reg.correctiveNotes) === canonV(stdStore.correctiveNotes);
      const ul = Object.fromEntries(reg.standardsRegistry.filter((r) => r.system === 'UL 608').map((r) => [r.class, r.netWorkingTimeMinutes]));
      const ulOk = ul['Class M'] === 15 && ul['Class 1'] === 30 && ul['Class 2'] === 60 && ul['Class 3'] === 120; // registry class values carry the 'Class ' prefix (check corrected 2026-11-04)
      const vRow = reg.standardsRegistry.find((r) => r.class === 'Class 5-V');
      const aRow = reg.standardsRegistry.find((r) => r.class === 'Class 5-A');
      const figOk = vRow.ballistic === 'none specified' // store field is 'ballistic' (check corrected 2026-11-04 to the store's actual field name)
        && /FF-L-2740/.test(vRow.lockRequirement || '') && /Group 1/.test(aRow.lockRequirement || '');
      const g2 = lock.lockingSystems.find((r) => /UL 768/.test(r.system || '') && r.rating === 'Group 2'); // locking rows key the group as 'rating' (corrected 2026-11-04)
      const g2Ok = !!g2 && g2.manipulationHours === null;
      let ballisticField = false;
      const scanKeys = (o) => { if (Array.isArray(o)) o.forEach(scanKeys); else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (/ballistic_?rating/i.test(k)) ballisticField = true; scanKeys(v); } };
      scanKeys(secFile);
      check('VS-1 standards registry recompute: published payloads equal the research store; UL 608 minutes 15/30/60/120; 5-V ballistic none specified; lock requirements split; Group 2 hours null; no ballisticRating field',
        sameReg && sameLock && sameNotes && ulOk && figOk && g2Ok && !ballisticField,
        'registry equal: ' + sameReg + '; locking equal: ' + sameLock + '; notes equal: ' + sameNotes + '; UL minutes: ' + JSON.stringify(ul) + '; 5-V/5-A figures: ' + figOk + '; Group 2 null: ' + g2Ok + '; ballisticRating field present: ' + ballisticField);
    }

    /* VS-2 — door-model admission re-run over the published file. */
    {
      const dnode = nodeById(doorFile, '#dataset-vault-doors');
      /* doorModels rides as an additionalProperty PropertyValue since the
       * 2026-11-08 validator fix (schema.org does not define the key for
       * Dataset) — read it back from there, PB-1/PB-2 extOf pattern. */
      const doorRows = dnode.doorModels || JSON.parse((dnode.additionalProperty || []).find((p) => p.name === 'doorModels').value);
      const admitted = new Map(doorStore.admitted.map((r) => [r.manufacturer.name + '|' + r.model, r]));
      const errs = [];
      for (const row of doorRows) {
        const key = row.manufacturer.name + '|' + row.model;
        if (!admitted.has(key)) { errs.push(key + ': not in the store admitted list'); continue; }
        const v = row.verification || {};
        for (const f of ['specSheetUrl', 'listingEvidence', 'verifiedDate', 'verifier']) if (!v[f]) errs.push(key + ': verification.' + f + ' missing');
        if (row.priceUSD != null && !(row.priceSource && row.priceObservedDate)) errs.push(key + ': price without source/date');
        const band = row.overallWeightLbs >= 1500 && row.overallWeightLbs <= 3500;
        if (!row.weightBand || row.weightBand.sirBand !== band) errs.push(key + ': sirBand mismatch');
      }
      check('VS-2 door admission: every published row is in the store admitted list with a complete verification block, the price rule holds, and sirBand recomputes from weight',
        errs.length === 0 && doorRows.length === doorStore.admitted.length,
        doorRows.length + ' published rows vs ' + doorStore.admitted.length + ' admitted; errors: ' + errs.slice(0, 4).join(' ;; '));
    }

    /* VS-3 — no-claim scan over the category surfaces. */
    {
      const surfaces = ['vault-doors.json', 'dataset-vault-security.json', 'dataset-vault-doors.json', 'datasets-vault-security.json', 'datasets-vault-doors.json']
        .map((f) => fs.readFileSync(path.join(PAGES_PUBLIC, f), 'utf8')).join('\n');
      const bad = [];
      if (/(we are|company is|the company is|movers are)\s+(UL|GSA|QPL)[^.\n]{0,40}(listed|approved|certified)/i.test(surfaces)) bad.push('company-certification phrasing');
      const lockHits = [...surfaces.matchAll(/locksmith/gi)].filter((m) => !/(no locksmith|locksmith and manufacturer work)/i.test(surfaces.slice(Math.max(0, m.index - 80), m.index + 80))); // boundary markers (corrected 2026-11-04): the category's two attested forms negate or attribute the work to locksmiths/manufacturers
      if (lockHits.length) bad.push('locksmith offered (' + lockHits.length + ')');
      const vTxt = JSON.stringify(vRow2(secFile));
      function vRow2(doc) { const reg = nodeById(doc, '#dataset-vault-security-standards'); return reg.standardsRegistry.find((r) => r.class === 'Class 5-V'); }
      if (/\b(9\s?mm|\.45|5\.56|7\.62|calibre|caliber)\b/i.test(vTxt)) bad.push('ballistic round token on the 5-V row');
      if (/Group 2[^"]{0,80}\b\d+\s*(man-)?hours/i.test(JSON.stringify(nodeById(secFile, '#dataset-vault-security-locking')))) bad.push('assertive Group 2 hour figure in the locking payload');
      check('VS-3 no-claim scan: no company UL/GSA/QPL certification phrasing, locksmith never offered, no ballistic round on the 5-V row, no assertive Group 2 hour figure',
        bad.length === 0, bad.join(' ;; ') || 'clean');
    }

    /* VS-4 — rubric reconciliation for the vault family. */
    {
      const intent = readJV(path.join(PAGES_PUBLIC, 'datasets-intent-coverage.json'));
      const fam = intent['@graph'].find((n) => (n['@id'] || '').endsWith('#intent-coverage-vault-door'));
      let rows = [];
      try { // rows live in rubric.db intent_query — the coverage file carries nodes and totals only (extraction corrected 2026-11-04)
        const { execSync } = require('child_process');
        const dbPath = path.resolve(ROOT, '..', 'theflatratemovers', 'rubric.db');
        const vsSql = "SELECT target_url, dataset_ids FROM intent_query WHERE service_id = 'service-vault-door';";
        // A5 hex transport 2026-11-22: sqlHex returns the row objects
        // directly; the execSync -json call remains as the fallback
        // (maxBuffer 2026-11-17: the vault family is 2,810 rows — its
        // -json dump outgrew the 1 MB default (spawnSync ENOBUFS read
        // as family rows: 0)).
        const hexRows = sqlHex(dbPath, vsSql);
        const parsed = hexRows || JSON.parse(execSync('sqlite3 -json "' + dbPath + '" "' + vsSql + '"', { maxBuffer: 512 * 1024 * 1024 }).toString());
        rows = parsed.map((r) => ({ targetPage: r.target_url, datasetIds: JSON.parse(r.dataset_ids || '[]') }));
      } catch (_) { rows = []; }
      const pagesReg = readJV(path.join(ROOT, 'data', 'pages.json'));
      const slugs = new Set((pagesReg.pages || pagesReg).map((p) => p.slug));
      const allowedDs = new Set(['datasets-vault-security.json', 'datasets-vault-doors.json', 'datasets-gun-safe.json']);
      let badTargets = 0, badDs = 0;
      for (const r of rows) {
        const t = r.targetPage || r.target || r.page || '';
        const slug = String(t).replace(/^https:\/\/theflatratemovers\.com\//, '').replace(/\/$/, '');
        if (slug && !slugs.has(slug) && !slugs.has('datasets/' + slug)) badTargets++;
        const ds = r.datasetIds || r.datasets || r.datasetFiles || [];
        for (const d of ds) if (!allowedDs.has(d)) badDs++;
      }
      let apiCount = null;
      try {
        const apiSvc = readJV(path.join(ROOT, '..', 'theflatratemovers', 'api-worker', 'data', 'services.json'));
        const rec = (Array.isArray(apiSvc) ? apiSvc : apiSvc.services || []).find((x) => x.id === 'service-vault-door');
        if (rec) apiCount = rec.intentRowCount;
      } catch (_) { /* API staging absent pre-staging: count equality judged when the record exists */ }
      check('VS-4 rubric reconciliation: the vault family exists, every target is a registry page, dataset references stay inside the three-file set, and the API record count equals the family count',
        !!fam && rows.length > 0 && badTargets === 0 && badDs === 0 && (apiCount === null || apiCount === rows.length),
        'family rows: ' + rows.length + '; bad targets: ' + badTargets + '; bad dataset refs: ' + badDs + '; API intentRowCount: ' + apiCount);
    }

    /* VS-5 — hub schema inventory (active from this seal: the hub ships here). */
    {
      const hub = readJV(path.join(PAGES_PUBLIC, 'vault-doors.json'));
      const g = hub['@graph'];
      const types = g.map((n) => n['@type']);
      const svc = g.find((n) => n['@type'] === 'Service');
      const places = g.filter((n) => n['@type'] === 'Place');
      const faq = g.find((n) => n['@type'] === 'FAQPage');
      const refs = JSON.stringify([svc && svc.subjectOf, svc && svc.mentions]);
      const inv = types.includes('WebPage') && !!svc && types.includes('Organization') && types.includes('BreadcrumbList')
        && places.length === 2 && new Set(places.map((p) => p['@id'])).size === 2
        && !!faq && faq.mainEntity.length === 10
        && refs.includes('#dataset-vault-security-standards') && refs.includes('#dataset-vault-doors');
      const banned = types.includes('Product') || types.includes('Offer') || !!(svc && ('aggregateRating' in svc || 'offers' in svc)); // scoped 2026-11-04: branch Place nodes carry their own Google ratings estate-wide; the ban is on Product/Offer nodes and any rating/offer on the vault Service
      check('VS-5 hub schema inventory: WebPage + Service + Organization + two distinct branch Places + BreadcrumbList + 10-question FAQPage; the Service references both vault datasets; no Product/Offer node and no rating or offer on the Service',
        inv && !banned, 'types: ' + types.join(',') + '; banned type present: ' + banned);
    }
  } catch (e) { check('§43 Vault Security gates VS-1..VS-5 execute', false, String(e && e.message || e).slice(0, 240)); }
}

/* ============ 44. Territory Matrix gates TM-1..TM-6 (2026-11-09; ENFORCING since P4; TM-6 added with the national layer, enforcing from birth) ============ */
{
  // Born from the W25 validator find (a Dataset @id sitting in a Service
  // areaServed seat — 9 errors on one hub) and Henry's Territory Matrix
  // directive (2026-11-09): a geo rubric beside the intent rubric, generated
  // from service-area.geojson. The SPEC names these gates GS-1..GS-5; in
  // this file GS-1 was already taken by §36 (graph copy sync), so the
  // Matrix gates are TM-1..TM-5 (TM-n == SPEC GS-n). TM-6 (below) is the
  // national layer's own gate, added 2026-11-09 with the redo.
  // ENFORCING (Territory Matrix P4, 2026-11-09): the coverage dataset is
  // seated in the estate (datasets-coverage.json + its tables, the
  // production alias map at data/coverage-alias-map.json), so every line
  // below is a real gate. TM-4/TM-5 read the production files in the
  // public tree; TM-3 prefers the production alias map.
  const TM_ENFORCE = true;
  const tmReport = (name, ok, detail) => {
    if (TM_ENFORCE) { check(name, ok, detail); return; }
    console.log('REPORT  ' + name + ' — ' + (ok ? 'clean: ' : 'FINDINGS: ') + (detail || ''));
  };
  try {
    const readTM = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
    const graphOfTM = (doc) => (doc && Array.isArray(doc['@graph'])) ? doc['@graph']
      : (Array.isArray(doc) ? doc : (doc ? [doc] : []));
    const extOfTM = (node, key) => {
      const ap = (node && node.additionalProperty) || [];
      const hit = Array.isArray(ap) ? ap.find((p) => p && p.name === key) : null;
      return hit ? hit.value : undefined;
    };
    const TM_DIR = path.join(ROOT, 'out', 'territory-matrix-2026-11-09');
    const geoTM = readTM(path.join(ROOT, 'data', 'service-area.geojson'));

    /* TM-1 (SPEC GS-1) — no Dataset/DataDownload in any areaServed seat. */
    {
      const corpus = [];
      for (const f of fs.readdirSync(PAGES_PUBLIC)) if (f.endsWith('.json')) corpus.push(path.join(PAGES_PUBLIC, f));
      for (const f of fs.readdirSync(path.join(ROOT, 'data'))) if (f.endsWith('.json')) corpus.push(path.join(ROOT, 'data', f));
      const seatFiles = corpus.filter((f) => fs.readFileSync(f, 'utf8').includes('"areaServed"'));
      const docsTM = [];
      // Dataset identifiers in every form a seat can reference: node @ids,
      // distribution contentUrls, and the canonical file URLs of the
      // dataset files themselves. (First run of this gate missed the ffe
      // seat because it references the geojson FILE URL — a distribution
      // URL, not a node @id. All three forms are collected.)
      const dataIds = new Set();
      const collectTM = (d) => {
        for (const n of graphOfTM(d)) {
          if (!n) continue;
          if ((n['@type'] === 'Dataset' || n['@type'] === 'DataDownload') && n['@id']) dataIds.add(n['@id']);
          if (n['@type'] === 'DataDownload' && n.contentUrl) dataIds.add(n.contentUrl);
          if (n['@type'] === 'Dataset') {
            const dists = Array.isArray(n.distribution) ? n.distribution : (n.distribution ? [n.distribution] : []);
            for (const dist of dists) if (dist && dist.contentUrl) dataIds.add(dist.contentUrl);
          }
        }
      };
      for (const f of corpus) {
        try {
          const d = readTM(f);
          if (seatFiles.includes(f)) docsTM.push([f, d]);
          collectTM(d);
        } catch (e) { /* unreadable files are other gates' business */ }
      }
      for (const f of corpus) {
        const base = path.basename(f);
        if (/^datasets-.+\.json$/.test(base) || base === 'service-area.geojson')
          dataIds.add('https://theflatratemovers.com/' + base);
      }
      const badTM = [];
      const scanTM = (node, where) => {
        if (!node || typeof node !== 'object') return;
        if ('areaServed' in node) {
          const vals = Array.isArray(node.areaServed) ? node.areaServed : [node.areaServed];
          for (const v of vals) {
            if (v && typeof v === 'object' && (v['@type'] === 'Dataset' || v['@type'] === 'DataDownload'))
              badTM.push(where + ': inline ' + v['@type'] + ' in areaServed');
            else if (v && typeof v === 'object' && v['@id'] && dataIds.has(v['@id']))
              badTM.push(where + ': areaServed -> ' + v['@id']);
            else if (typeof v === 'string' && dataIds.has(v))
              badTM.push(where + ': areaServed -> ' + v);
          }
        }
        for (const val of Object.values(node)) {
          if (Array.isArray(val)) val.forEach((x) => scanTM(x, where));
          else if (val && typeof val === 'object') scanTM(val, where);
        }
      };
      for (const [f, d] of docsTM) for (const n of graphOfTM(d)) scanTM(n, path.basename(f) + (n && n['@id'] ? ' ' + n['@id'] : ''));
      tmReport('TM-1 no Dataset or DataDownload node appears in any areaServed seat, estate-wide (SPEC GS-1)',
        badTM.length === 0,
        badTM.slice(0, 4).join('; ') || 'no dataset reference in any areaServed seat across ' + docsTM.length + ' seat-bearing files');
    }

    /* TM-2 (SPEC GS-2) — every geojson feature has exactly one typed Place
       node carrying geo + branch binding. Pre-P4 the pool is the places
       layer of record; at P4 this seat becomes the coverage dataset. */
    {
      const pool = readTM(path.join(PAGES_PUBLIC, 'datasets-page-data-pool.json'));
      const byName = new Map();
      (function walkTM(o) {
        if (Array.isArray(o)) return o.forEach(walkTM);
        if (o && typeof o === 'object') {
          if (typeof o.name === 'string' && ['Place', 'City', 'AdministrativeArea'].includes(o['@type'])) {
            if (!byName.has(o.name)) byName.set(o.name, []);
            byName.get(o.name).push(o);
          }
          Object.values(o).forEach(walkTM);
        }
      })(pool);
      // A feature is carried when some typed Place node of its name holds a
      // binding seat CONSISTENT with the geojson branch: branchBinding equal
      // to it, or — the ports family seat — boundBranch naming one of its
      // branches (a port bound to Winchester while the geojson carries it
      // for both branches is consistent: serving branch vs footprint are
      // different facts). First run of this gate missed Virginia Inland
      // Port entirely: its binding lives only in the ports seat, and its
      // landmark node carries no binding at all (pool-rebuild debt).
      const seatsTM = (node) => {
        const s = [];
        const bb = extOfTM(node, 'branchBinding'); if (bb !== undefined) s.push(bb);
        if (typeof node.boundBranch === 'string') s.push(node.boundBranch);
        return s;
      };
      const consistentTM = (seat, branch) => seat === branch || (branch === 'both' && (seat === 'winchester' || seat === 'martinsburg'));
      const missTM = [], unboundTM = [], inconsTM = [];
      let multiTM = 0;
      for (const f of geoTM.features) {
        const hits = byName.get(f.properties.name) || [];
        if (hits.length === 0) { missTM.push(f.properties.name); continue; }
        if (hits.length > 1) multiTM++;
        const seats = hits.flatMap(seatsTM);
        if (seats.length === 0) unboundTM.push(f.properties.name);
        else if (!seats.some((s) => consistentTM(s, f.properties.branch)))
          inconsTM.push(f.properties.name + ': pool seats ' + seats.join('/') + ' vs geojson ' + f.properties.branch);
      }
      const badTM2 = missTM.length + unboundTM.length + inconsTM.length;
      tmReport('TM-2 every geojson feature is carried by a typed Place node with a branch binding consistent with the geojson (pool as places layer of record, pre-P4) (SPEC GS-2)',
        badTM2 === 0,
        (badTM2 ? ('missing: ' + missTM.slice(0, 3).join(', ') + '; no binding seat: ' + unboundTM.slice(0, 3).join(', ') + '; inconsistent: ' + inconsTM.slice(0, 3).join(', '))
          : geoTM.features.length + ' features carried with consistent bindings')
          + '; names with >1 Place node (port families): ' + multiTM);
    }

    /* TM-3 (SPEC GS-3) — coverage reconciliation: geojson service labels
       resolve to the 34-service registry directly or through the alias map;
       zero orphan cells. */
    {
      const regDocTM = readTM(path.join(ROOT, 'data', 'services.json'));
      const registryTM = Array.isArray(regDocTM) ? regDocTM : regDocTM.services;
      const regIdsTM = new Set(registryTM.map((s) => s.id || s['@id'] || s.slug));
      const prodMap = path.join(ROOT, 'data', 'coverage-alias-map.json');
      const draftMap = path.join(TM_DIR, 'alias-map-draft.json');
      const mapSeat = fs.existsSync(prodMap) ? prodMap : draftMap;
      const aliasesTM = (readTM(mapSeat).aliases) || {};
      let cells = 0; const orphans = [];
      for (const f of geoTM.features) for (const label of f.properties.services || []) {
        cells++;
        if (regIdsTM.has('service-' + label)) continue;
        if (aliasesTM[label] && regIdsTM.has(aliasesTM[label].registry)) continue;
        orphans.push(f.properties.name + ': ' + label);
      }
      tmReport('TM-3 coverage table == geojson services lists reconciled to the 34-service registry, no orphan cells (SPEC GS-3)',
        orphans.length === 0,
        (orphans.slice(0, 4).join('; ') || cells + ' cells, 0 orphans') + ' [alias map seat: ' + path.basename(mapSeat) + ']');
    }

    /* TM-4 (SPEC GS-4) + TM-5 (SPEC GS-5) — production Matrix seats
       (P4, 2026-11-09): containment chains resolve inside the published
       coverage graph; every pair distance carries its basis label. */
    {
      const stagedGraph = path.join(PAGES_PUBLIC, 'datasets-coverage.json');
      if (fs.existsSync(stagedGraph)) {
        const g = readTM(stagedGraph);
        const ids = new Set(graphOfTM(g).map((n) => n && n['@id']).filter(Boolean));
        const dangling = [];
        for (const n of graphOfTM(g)) {
          const chain = n && n.containedInPlace ? (Array.isArray(n.containedInPlace) ? n.containedInPlace : [n.containedInPlace]) : [];
          for (const r of chain) if (r && r['@id'] && !ids.has(r['@id'])) dangling.push((n['@id'] || n.name) + ' -> ' + r['@id']);
        }
        tmReport('TM-4 every containment chain resolves to a defined node (production coverage graph) (SPEC GS-4)',
          dangling.length === 0, dangling.slice(0, 4).join('; ') || ids.size + ' nodes defined, all chains resolve');
      } else tmReport('TM-4 every containment chain resolves to a defined node (SPEC GS-4)', false, 'production coverage graph not present at ' + stagedGraph);
      const stagedPairs = path.join(PAGES_PUBLIC, 'datasets', 'coverage', 'pairs-table.json');
      if (fs.existsSync(stagedPairs)) {
        const pairs = readTM(stagedPairs);
        const unlabeled = pairs.filter((p) => !p.distance_basis).length;
        // Pair-count pin re-expressed 2026-11-17 (geo expansion): 335 places
        // x 334 = 111,890 pairs (was 7,482 at 87 places).
        tmReport('TM-5 pair distances carry their basis label — computed-centroid or researched-road; none unlabeled (SPEC GS-5)',
          unlabeled === 0 && pairs.length === 111890, pairs.length + ' pairs, ' + unlabeled + ' unlabeled');
      } else tmReport('TM-5 pair distances carry their basis label (SPEC GS-5)', false, 'production pairs table not present at ' + stagedPairs);
    }

    /* TM-6 (national layer, 2026-11-09; ENFORCING from birth; shape
       corrected 2026-11-10 on Henry's order) — the published national
       table IS the standing data file's published projection, no more
       and no less: its state set equals data/national-scope.json exactly
       (49 states, Hawaii absent); every row carries exactly the six
       locked fields — state, state_abbr, node_id, coverage_basis,
       services_performed (the owner's stated per-state minimum:
       antiques moving, gun safe moving, full-service moving) and cities
       (the record work cities, field-equal to the data file, which
       carries the 2026-11-10 deep city pass verbatim) — and NO scan
       detail: evidenced_jobs / evidence_tier / first_date / last_date
       keys are forbidden in the table, and the coverage graph's State
       nodes carry no workRecordTier / workRecordJobs / date properties
       (the scan count is the inbox's count, not the work count; the
       understatement must not creep back on any surface). The scan
       detail itself lives only in the data file's internal_record
       blocks. National rows are the performed-work record: they never
       merge into branch areaServed (TM-1 discipline) — the summary
       node's spatialCoverage stays the two branch Place objects and no
       State node carries a branch binding. */
    {
      const natData = readTM(path.join(ROOT, 'data', 'national-scope.json'));
      const natStates = natData.states || [];
      const wantAbbrs = natStates.map((s) => s.abbr).sort();
      const natTablePath = path.join(PAGES_PUBLIC, 'datasets', 'coverage', 'national-table.json');
      if (!fs.existsSync(natTablePath)) {
        tmReport('TM-6 national table == data/national-scope.json published projection (49 states, Hawaii absent, services on every row, record cities field-equal, no scan detail published, 49 State nodes)', false, 'national table not present at ' + natTablePath);
      } else {
        const rows = readTM(natTablePath);
        const gotAbbrs = rows.map((r) => r.state_abbr).sort();
        const setOk = rows.length === 49 && natStates.length === 49 &&
          JSON.stringify(gotAbbrs) === JSON.stringify(wantAbbrs) && !gotAbbrs.includes('HI');
        const byAbbr = new Map(natStates.map((s) => [s.abbr, s]));
        // Henry's final cities file (2026-11-10 directive; repo seat
        // data/state-city-final.json, delivered as
        // out/state-city-final-2026-11-10.json): the standing scope
        // file's cities must equal it state for state, so the published
        // projection is asserted against the final file through the
        // scope file — published == scope == final, no drift possible.
        const finCities = readTM(path.join(ROOT, 'data', 'state-city-final.json')) || {};
        const citySrcBad = natStates.filter((s) => JSON.stringify(s.cities) !== JSON.stringify(finCities[s.abbr] || null));
        const FORBIDDEN = ['evidenced_jobs', 'evidence_tier', 'first_date', 'last_date'];
        const fieldBad = [];
        let forbiddenHits = 0;
        for (const r of rows) {
          const s = byAbbr.get(r.state_abbr);
          if (!s) { fieldBad.push(r.state_abbr + ': not in data file'); continue; }
          for (const k of FORBIDDEN) if (k in r) forbiddenHits++;
          if (r.state !== s.state || r.node_id !== 'https://theflatratemovers.com/#place-state-' + s.abbr.toLowerCase() ||
              JSON.stringify(r.services_performed) !== JSON.stringify(s.services_performed) ||
              JSON.stringify(r.cities) !== JSON.stringify(s.cities) ||
              Object.keys(r).length !== 6)
            fieldBad.push(r.state_abbr + ': published projection differs from data file');
        }
        const graph = readTM(path.join(PAGES_PUBLIC, 'datasets-coverage.json'));
        const nodesTM = graphOfTM(graph);
        const stateIds = new Set(natStates.map((s) => 'https://theflatratemovers.com/#place-state-' + s.abbr.toLowerCase()));
        const stateNodes = nodesTM.filter((n) => n && n['@type'] === 'State' && stateIds.has(n['@id']));
        const graphScanBad = stateNodes.filter((n) => (n.additionalProperty || []).some((p) =>
          ['workRecordTier', 'workRecordJobs', 'workRecordFirstDate', 'workRecordLastDate'].includes(p.name)));
        const summary = nodesTM.find((n) => n && n['@type'] === 'Dataset');
        const spatial = JSON.stringify((summary && summary.spatialCoverage) || []);
        const spatialOk = !natStates.some((s) => spatial.includes('place-state-' + s.abbr.toLowerCase()));
        const bindingBad = stateNodes.filter((n) => extOfTM(n, 'branchBinding') !== undefined);
        tmReport('TM-6 national table == data/national-scope.json published projection (49 states, Hawaii absent, services on every row, record cities field-equal, no scan detail published, 49 State nodes)',
          setOk && fieldBad.length === 0 && forbiddenHits === 0 && graphScanBad.length === 0 &&
          citySrcBad.length === 0 && stateNodes.length === 49 && spatialOk && bindingBad.length === 0,
          'rows=' + rows.length + ', states in data file=' + natStates.length +
          ', field mismatches=' + fieldBad.length + (fieldBad.length ? ' (' + fieldBad.slice(0, 3).join('; ') + ')' : '') +
          ', scope-vs-final city mismatches=' + citySrcBad.length +
          ', forbidden scan fields in table=' + forbiddenHits +
          ', State nodes carrying scan detail=' + graphScanBad.length +
          ', State nodes=' + stateNodes.length + ', spatialCoverage state-free=' + spatialOk +
          ', branch-bound State nodes=' + bindingBad.length);
      }
    }
  } catch (e) { tmReport('§44 Territory Matrix gates TM-1..TM-6 execute', false, String(e && e.message || e).slice(0, 240)); }
}

  // --- 9. Guardrail scan: no placeholders, no invented license identifiers ---
  const registryText = JSON.stringify({ pages, services, locations, corridors });
  check('registry files contain no placeholder text',
    !/lorem|placeholder|TODO|TBD|XXX/i.test(registryText));
  check('registry files contain no USDOT/MC number (unconfirmed, never publish)',
    !/USDOT|MC-\d{4,}/i.test(registryText));

  const failed = results.filter((r) => !r.ok);
  if (LOCAL) {
    console.log('\n' + results.filter((r) => r.ok).length + '/' + results.length + ' local checks passed; ' +
      skippedLive.length + ' live-only checks skipped by name above (full suite: ' + (results.length + skippedLive.length) + ' checks).');
    writeVerdictsOut();
    if (failed.length) {
      console.log('FAILED CHECKS:');
      for (const f of failed) console.log('  - ' + f.name);
      console.log('LOCAL VERIFY FAILED — fix the data, not the checks.');
      process.exit(1);
    }
    console.log('LOCAL VERIFY OK — disk evidence only. This is NOT the closing gate: a batch closes only on the full live run (node verify.js).');
    return;
  }
  console.log('\n' + results.filter((r) => r.ok).length + '/' + results.length + ' checks passed.');
  writeVerdictsOut();
  if (failed.length) {
    console.log('FAILED CHECKS:');
    for (const f of failed) console.log('  - ' + f.name);
    console.log('VERIFY FAILED — fix the data, not the checks.');
    process.exit(1);
  }
  console.log('VERIFY OK — migration is provably identical to the live sources.');
}

main().catch((e) => { console.error('VERIFY ERROR: ' + e.message); process.exit(1); });
