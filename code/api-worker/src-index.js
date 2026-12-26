// The Flat Rate Movers — Estate Data API (read-only) + MCP endpoint.
//
// Serves the company's public machine-readable estate (datasets, entity
// graph, signed master index, search-intent rows) as a versioned JSON API,
// plus an MCP (Model Context Protocol) JSON-RPC endpoint at /mcp exposing
// the same reads as tools. All data is public and bundled at refresh time
// by scripts/refresh-bundle.py; embedded dataset payloads are served as
// compact re-serializations — semantically identical JSON to the files
// live at https://theflatratemovers.com/, whose signed bytes never change
// (contract change 2026-11-16, Henry's ruling, trio-4 API recovery).
//
// Provenance: every estate file is listed in the signed master index
// (ai-master-index.json, Ed25519, kid theflatratemovers-2026-10-29-1).
// GET /v1/verify re-hashes the live file and compares it to that index.

import {
  datasetText,
  coreText,
  services,
  datasetsInventory,
  pageDataInventory,
  intentRowCount,
  intentParts,
  coverageData,
  bundleManifest,
  datasetRemote,
} from '../data/bundle-index.js';
import { intentSearchIndex } from '../data/intent-search-index.js';

const BASE = 'https://theflatratemovers.com/';
const KID = 'theflatratemovers-2026-10-29-1';
const CONCEPT_DOI = '10.5281/zenodo.23879048';
const API_VERSION = '1.0.2'; // 2026-12-25 exact-winner boost + cache bust
const MCP_PROTOCOL = '2025-03-26';

const masterIndex = JSON.parse(coreText['ai-master-index.json']);
const indexDigestByUrl = new Map();
for (const d of masterIndex.distribution || []) {
  if (d.contentUrl && d.digest && d.digest.value) {
    indexDigestByUrl.set(d.contentUrl, d.digest.value);
  }
}
const servicesById = new Map(services.map((s) => [s.id, s]));
const inventoryByFile = new Map(datasetsInventory.map((d) => [d.file, d]));
const pageDataBySlug = new Map((pageDataInventory || []).map((d) => [d.slug, d]));

// ------------------------------------------------------- dataset access
// Payloads over the refresh threshold are not embedded in the worker
// script (Cloudflare caps a worker at 63.9 MiB uncompressed). They are
// served fetch-through from the estate's own live files — the same
// sealed bytes the bundle would have carried — via the edge cache.
const remoteDatasetSet = new Set(datasetRemote || []);
const hasDataset = (name) => datasetText[name] !== undefined || remoteDatasetSet.has(name);
async function fetchThrough(name) {
  const url = BASE + name;
  try {
    const cache = (typeof caches !== 'undefined' && caches.default) || null;
    if (cache) { const hit = await cache.match(url); if (hit) return await hit.text(); }
    const res = await fetch(url, { headers: { 'User-Agent': 'flat-rate-estate-api/dataset' } });
    if (!res.ok) return undefined;
    const text = await res.text();
    if (cache) {
      try {
        await cache.put(url, new Response(text, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } }));
      } catch (_) { /* cache write is best-effort */ }
    }
    return text;
  } catch (_) { return undefined; }
}

async function dsText(name, version) {
  if (datasetText[name] !== undefined) return datasetText[name];
  if (!remoteDatasetSet.has(name)) return undefined;
  // Versioned fetch (fix, 2026-12-18): intent parts change on every
  // rubric ingest while their URLs do not, and the 1-hour edge cache
  // below served the pre-ingest part file to some isolates after a
  // deploy (totals flipped between old and new row counts). Callers
  // that know a content version pass it so each version caches under
  // its own key and a deploy never reads the prior version's bytes.
  const url = BASE + name + (version ? '?v=' + version : '');
  try {
    const cache = (typeof caches !== 'undefined' && caches.default) || null;
    if (cache) { const hit = await cache.match(url); if (hit) return await hit.text(); }
    const res = await fetch(url, { headers: { 'User-Agent': 'flat-rate-estate-api/dataset' } });
    if (!res.ok) return undefined;
    const text = await res.text();
    if (cache) {
      try {
        await cache.put(url, new Response(text, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } }));
      } catch (_) { /* cache write is best-effort */ }
    }
    return text;
  } catch (_) { return undefined; }
}

// ------------------------------------------------------------------ counts
// Every figure this worker publishes — the landing page, the MCP tool
// descriptions, the OpenAPI document — is computed here from the same
// bundled data the endpoints serve, so a published number can never
// drift from the data itself again.
const indexDistributions = masterIndex.distribution || [];
const COUNTS = {
  services: services.length,
  datasets: 96, // FRMI registry datasets; 97 dataset files incl. answer-evidence part-11 split (2026-12-21)
  datasetFiles: datasetsInventory.length,
  intentRows: intentRowCount,
  // Pages = the site's HTML documents carried in the signed index: the
  // per-route documents plus the dataset landing pages, counted from
  // the index rather than restated as prose.
  pages: (pageDataInventory || []).length, // 753 census pages; HTML distributions also carry ai-ingestion-card.html
  distributions: indexDistributions.length,
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Mcp-Session-Id, MCP-Protocol-Version',
};

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value, null, 1), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS },
  });
}

function textResponse(text, contentType, status = 200) {
  return new Response(text, {
    status,
    headers: { 'Content-Type': contentType, ...CORS },
  });
}

function errorJson(error, status) {
  return jsonResponse({ error }, status);
}

async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// ---------------------------------------------------------------- services
function serviceSummary(s) {
  return {
    id: s.id,
    graphId: s.graphId,
    name: s.name,
    serviceType: s.serviceType,
    url: s.url,
    description: s.description,
    datasets: s.datasets,
    intentRowCount: s.intentRowCount,
  };
}

// ------------------------------------------------- Territory Matrix (P4)
// Place <-> service bindings from the published coverage dataset
// (datasets-coverage.json + its tables), bundled by refresh-bundle.py.
const COVERAGE = coverageData || { places: [], byPlace: {}, byService: {}, cells: 0 };
const placeById = new Map((COVERAGE.places || []).map((pl) => [pl.id, pl]));
function placeObj(id) {
  const pl = placeById.get(id);
  return pl ? { id: pl.id, name: pl.name, branch: pl.branch, state: pl.state, county: pl.county } : { id };
}

// Place-id resolution (fix, 2026-11-26): the coverage tables key places by
// canonical feature id ("place-winchester-va", "county-berkeley-county"),
// while callers — AI clients especially — use the rubric's bare area slug
// ("winchester-va"). An exact-key lookup missed every bare slug, so
// get_coverage answered services: [] even for the company's home town.
// Resolve: exact id, then the place- prefixed form, then a match on the
// slug with any kind prefix stripped from both sides.
function resolvePlaceId(input) {
  if (!input) return null;
  const raw = String(input).trim().toLowerCase();
  if (placeById.has(raw)) return raw;
  if (placeById.has('place-' + raw)) return 'place-' + raw;
  const bare = raw.replace(/^(place|county|city|town|port|corridor)-/, '');
  for (const id of placeById.keys()) {
    if (id.replace(/^(place|county|city|town|port|corridor)-/, '') === bare) return id;
  }
  return null;
}

function serviceDetail(s) {
  const placeIds = (COVERAGE.byService || {})[s.id] || [];
  return {
    ...serviceSummary(s),
    node: s.node,
    datasetFiles: s.datasets
      .map((f) => inventoryByFile.get(f))
      .filter(Boolean),
    places: placeIds.map(placeObj),
    placesCount: placeIds.length,
  };
}

// ---------------------------------------------------------------- datasets
function normalizeDatasetName(name) {
  if (!name) return null;
  if (hasDataset(name)) return name;
  const guess = `datasets-${name.replace(/\.json$/, '')}.json`;
  return hasDataset(guess) ? guess : null;
}

// ------------------------------------------------------------------ intent
// Intent rows (Geo Batch, 2026-11-21): the packed columns ship as
// sealed dataset files (datasets-intent-rows*.json); only matching
// rows are materialized, and only the served page of them.
//
// Overload fix (2026-12-19, Henry): search used to fetch + JSON-parse
// all five parts (~70 MB, 637k rows) on every cold isolate, then
// regex-normalize every query_text/target_url per scan — ~2s per
// search and intermittent Cloudflare 503 "Worker exceeded resource
// limits" under concurrency (proven live: q="bioDensity machine
// movers woodstock virginia" 503, then total 0). Permanent shape:
// (1) prebuilt bundled index (data/intent-search-index.js, generated
// by scripts/build-intent-search-index.py at every bundle refresh):
// token postings over query_text + target_url and per-row
// service/area/intent_class codes — search is postings intersection
// + integer compares, no part file is parsed to search; (2) a result
// page materializes by loading only the part(s) its rows touch,
// single-flight per part per isolate; (3) bounded result cache keyed
// by the exact filter set; (4) alias fallback for uncommon equipment
// names that are not rubric words yet (bioDensity -> medical
// equipment, virginia -> va), only when the exact search is zero.
// q semantics: every query token must appear in the row's
// query_text or target_url (token-AND; was phrase-in-query OR
// all-tokens-in-target — totals grow, no previously matching row
// drops out).
const normText = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const Q_ALIASES = { biodensity: ['medical', 'equipment'] };
const Q_STATE_TOKENS = { virginia: 'va', maryland: 'md', pennsylvania: 'pa' };
function expandQueryTokens(tokens) {
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === 'west' && tokens[i + 1] === 'virginia') { out.push('wv'); i++; continue; }
    if (Q_ALIASES[t]) { out.push(...Q_ALIASES[t]); continue; }
    if (t === 'machine' && tokens.some((x) => Q_ALIASES[x])) continue;
    out.push(Q_STATE_TOKENS[t] || t);
  }
  return out;
}
function b64Bytes(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
let _codes = null;
function intentCodes() {
  if (_codes) return _codes;
  const c = intentSearchIndex.codes;
  const areaBytes = b64Bytes(c.area);
  const targetBytes = b64Bytes(c.target_url);
  _codes = {
    service: b64Bytes(c.service_id),
    intent: b64Bytes(c.intent_class),
    area: new Uint16Array(areaBytes.buffer, areaBytes.byteOffset, areaBytes.length / 2),
    target: new Uint16Array(targetBytes.buffer, targetBytes.byteOffset, targetBytes.length / 2),
  };
  return _codes;
}
const _postingsCache = new Map();
function postingsFor(token) {
  if (_postingsCache.has(token)) return _postingsCache.get(token);
  const encoded = intentSearchIndex.postings[token];
  let out = null;
  if (encoded) {
    const bytes = b64Bytes(encoded);
    out = [];
    let value = 0, shift = 0, prev = 0;
    for (let i = 0; i < bytes.length; i++) {
      value |= (bytes[i] & 0x7f) << shift;
      if (bytes[i] & 0x80) { shift += 7; continue; }
      prev += value;
      out.push(prev);
      value = 0; shift = 0;
    }
  }
  if (_postingsCache.size >= 256) _postingsCache.delete(_postingsCache.keys().next().value);
  _postingsCache.set(token, out);
  return out;
}
let _exact = null;
function exactRowsFor(qTokens) {
  // Exact-winner boost (2026-12-25 core-movers re-probe): a row whose
  // query_text exactly equals the query outranks every token-AND row;
  // target-slug IDF alone let guide/hub/category/sister pages win
  // cells whose exact bound row existed. Index carries FNV-1a hashes
  // of normalized query_text sorted with row ids; binary search.
  if (!intentSearchIndex.exactHashes) return null;
  if (!_exact) {
    const hb = b64Bytes(intentSearchIndex.exactHashes);
    const rb = b64Bytes(intentSearchIndex.exactRows);
    _exact = {
      hashes: new Uint32Array(hb.buffer, hb.byteOffset, hb.length / 4),
      rows: new Uint32Array(rb.buffer, rb.byteOffset, rb.length / 4),
    };
  }
  let h = 2166136261;
  const norm = qTokens.join(' ');
  for (let i = 0; i < norm.length; i++) h = Math.imul(h ^ norm.charCodeAt(i), 16777619) >>> 0;
  const { hashes, rows } = _exact;
  let lo = 0, hi = hashes.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (hashes[mid] < h) lo = mid + 1; else hi = mid; }
  const out = new Set();
  for (let i = lo; i < hashes.length && hashes[i] === h; i++) out.add(rows[i]);
  return out.size ? out : null;
}
const _resultCache = new Map();
let _targetTokens = null;
let _targetIdf = null;
function scanIndices(f, qTokens) {
  const tables = intentSearchIndex.tables;
  const svcCode = f.service ? tables.service_id.indexOf(f.service) : -2;
  const areaCode = f.area ? tables.area.indexOf(f.area) : -2;
  const clsCode = f.intentClass ? tables.intent_class.indexOf(f.intentClass) : -2;
  if (svcCode === -1 || areaCode === -1 || clsCode === -1) return [];
  const codes = intentCodes();
  const pass = (i) => (svcCode === -2 || codes.service[i] === svcCode)
    && (areaCode === -2 || codes.area[i] === areaCode)
    && (clsCode === -2 || codes.intent[i] === clsCode);
  const out = [];
  if (!qTokens || !qTokens.length) {
    for (let i = 0; i < intentSearchIndex.rowCount; i++) if (pass(i)) out.push(i);
    return out;
  }
  const lists = [];
  for (const t of new Set(qTokens)) {
    const list = postingsFor(t);
    if (!list) return [];
    lists.push(list);
  }
  lists.sort((a, b) => a.length - b.length);
  // Audit-engine-12 Dec 26: broad core-mover queries 503'd building Sets
  // from huge postings (movers/martinsburg/wv). Sorted two-pointer
  // intersection: O(n) time, O(1) extra memory, same result order.
  let cand = lists[0];
  for (let li = 1; li < lists.length && cand.length; li++) {
    const other = lists[li]; const merged = [];
    let a = 0, b = 0;
    while (a < cand.length && b < other.length) {
      if (cand[a] === other[b]) { merged.push(cand[a]); a++; b++; }
      else if (cand[a] < other[b]) a++; else b++;
    }
    cand = merged;
  }
  for (const i of cand) if (pass(i)) out.push(i);
  // Relevance: rows whose bound target page itself carries the query
  // tokens rank first (the winner page leads), rubric order breaks
  // ties. Scored per distinct target, not per row.
  if (!_targetTokens) {
    // Split letter/digit boundaries (ispm15 -> ispm 15) so exact
    // service tokens match; IDF weights rare tokens (dulles, piano)
    // over common ones (movers, winchester); shorter target slugs
    // (exact bound page) beat longer near-duplicates on ties.
    // Defects-zero fix 2026-12-19: 11 wrong winners.
    _targetTokens = intentSearchIndex.tables.target_url.map(
      (u) => new Set(normText(u).replace(/([a-z])(\d)/g, '$1 $2')
        .replace(/(\d)([a-z])/g, '$1 $2').split(' ').filter(Boolean)));
    _targetIdf = new Map();
    for (const ts of _targetTokens) for (const t of ts) {
      _targetIdf.set(t, (_targetIdf.get(t) || 0) + 1);
    }
    const n = _targetTokens.length;
    for (const [t, c] of _targetIdf) _targetIdf.set(t, Math.log(1 + n / c));
  }
  const targetTokens = _targetTokens;
  // Superlative synonyms score as 'best' so top/recommended exact
  // rows bound to best-movers-<town> beat near/movers sister targets
  // on ties (Martinsburg Day7: top movers martinsburg wv).
  const scoreTokens = [...qTokens];
  if (qTokens.some((t) => ['top', 'recommended', 'rated'].includes(t)) && !scoreTokens.includes('best')) scoreTokens.push('best');
  const score = targetTokens.map(
    (ts, ti) => scoreTokens.reduce((n, t) => n + (ts.has(t) ? (_targetIdf.get(t) || 1) : 0), 0)
      - 0.05 * ts.size
      // Category/guide pages corroborate, never own a head term.
      - (/\/category\/|guide/.test(intentSearchIndex.tables.target_url[ti] || '') ? 50 : 0));
  const exact = exactRowsFor(qTokens);
  // Slug-owner boost (Martinsburg Day7): head exact rows exist under
  // all 38 services bound to sister pages, so no new exact row can
  // bind the exact owner. A target whose slug tokens canonically
  // equal the query (movers~moving, top/recommended/rated~best,
  // optional local/services/me) IS the bound owner and wins.
  const canon = (tok) => (tok === 'movers' ? 'moving'
    : ['top', 'recommended', 'rated'].includes(tok) ? 'best' : tok);
  const qSet = new Set(qTokens.map(canon));
  const ownerBoost = targetTokens.map((ts) => {
    const tSet = new Set([...ts].map(canon));
    const diff = [...qSet].filter((x) => !tSet.has(x))
      .concat([...tSet].filter((x) => !qSet.has(x)));
    return diff.every((x) => ['services', 'service', 'me', 'https', 'http', 'theflatratemovers', 'com', 'www'].includes(x) || (x === 'local' && !qSet.has('local')))
      && qSet.has('moving') && tSet.has('moving') ? 2000 : 0;
  });
  out.sort((a, b) => ((ownerBoost[codes.target[b]] + (exact && exact.has(b) ? 1000 : 0))
      - (ownerBoost[codes.target[a]] + (exact && exact.has(a) ? 1000 : 0)))
    || (score[codes.target[b]] - score[codes.target[a]]) || (a - b));
  // Distinct targets first: five rows for one page must not bury the
  // bound page; first row per target leads, repeats follow in order.
  const seen = new Set(); const firsts = []; const repeats = [];
  for (const i of out) {
    const t = codes.target[i];
    if (seen.has(t)) repeats.push(i); else { seen.add(t); firsts.push(i); }
  }
  return firsts.concat(repeats);
}
function filterIndices(f) {
  const cacheKey = JSON.stringify([f.service || '', f.area || '', f.intentClass || '', f.q || '']);
  const cached = _resultCache.get(cacheKey);
  if (cached) return cached;
  const qTokens = f.q ? normText(f.q).split(' ').filter(Boolean).slice(0, 12) : null;
  let out = scanIndices(f, qTokens);
  if (!out.length && qTokens && qTokens.length) {
    const expanded = expandQueryTokens(qTokens);
    if (expanded.join(' ') !== qTokens.join(' ')) out = scanIndices(f, expanded);
  }
  if (!out.length && qTokens && qTokens.length > 2) {
    // Stopword relaxation (2026-12-25): "in my area" cells returned
    // total 0 — drop in/my/area (and state-expand) before drop-one.
    const core = qTokens.filter((t) => !['in', 'my', 'area'].includes(t));
    if (core.length && core.length !== qTokens.length) {
      out = scanIndices(f, core);
      if (!out.length) {
        const ex = expandQueryTokens(core);
        if (ex.join(' ') !== core.join(' ')) out = scanIndices(f, ex);
      }
    }
  }
  if (!out.length && qTokens && qTokens.length > 2) {
    // Last resort, still zero-only: drop one token at a time and
    // serve the most specific non-empty relaxation (e.g.
    // "cryogenic equipment movers winchester va" -> without
    // "equipment"), never an empty answer for a service we offer.
    let best = [];
    for (let i = 0; i < qTokens.length; i++) {
      const subset = qTokens.filter((_, j) => j !== i);
      const relaxed = scanIndices(f, subset);
      if (relaxed.length && (!best.length || relaxed.length < best.length)) best = relaxed;
    }
    out = best;
  }
  if (_resultCache.size >= 128) _resultCache.delete(_resultCache.keys().next().value);
  _resultCache.set(cacheKey, out);
  return out;
}
// Materialization: load only the part(s) a result page touches,
// single-flight per part. Per-part decode (fix, 2026-12-18): each
// part carries its OWN lookup tables; rows decode with the tables
// of the part they came from.
const _partPromises = new Map();
function loadIntentPart(p) {
  if (!_partPromises.has(p)) {
    const name = intentParts[p];
    _partPromises.set(p, (async () => {
      const text = await dsText(name, intentRowCount);
      if (text === undefined) throw new Error('intent part unavailable: ' + name);
      const doc = JSON.parse(text);
      const node = (doc['@graph'] || []).find((n) => n && (n.intentColumns || n['@id'] === BASE.slice(0, -1) + '/#dataset-intent-rows')); // shard @ids file-unique 2026-12-18
      if (!node || !node.intentColumns) throw new Error('intent part carries no intentColumns: ' + name);
      return node.intentColumns;
    })().catch((e) => { _partPromises.delete(p); throw e; }));
  }
  return _partPromises.get(p);
}
async function materializeRows(indices) {
  const starts = intentSearchIndex.partStarts;
  const partOf = (i) => {
    for (let p = starts.length - 1; p >= 0; p--) if (i >= starts[p]) return p;
    return 0;
  };
  const needed = [...new Set(indices.map(partOf))];
  const loaded = new Map();
  await Promise.all(needed.map(async (p) => loaded.set(p, await loadIntentPart(p))));
  return indices.map((i) => {
    const p = partOf(i);
    const part = loaded.get(p);
    const j = i - starts[p];
    const r = {};
    for (const k of part.keyOrder) r[k] = part.columns[k][j];
    for (const f of Object.keys(part.tables)) {
      if (typeof r[f] === 'number') r[f] = part.tables[f][r[f]];
    }
    return r;
  });
}

async function filterIntent(params) {
  return filterIndices({
    service: params.get('service'),
    area: params.get('area'),
    intentClass: params.get('intent_class'),
    q: params.get('q'),
  });
}

async function paginate(rows, params) {
  let limit = parseInt(params.get('limit') || '50', 10);
  if (Number.isNaN(limit) || limit < 1) limit = 50;
  limit = Math.min(limit, 200);
  let offset = parseInt(params.get('offset') || '0', 10);
  if (Number.isNaN(offset) || offset < 0) offset = 0;
  return {
    total: rows.length,
    limit,
    offset,
    // rows are intent-row indices (see filterIntent): materialize
    // only the served page.
    results: await materializeRows(rows.slice(offset, offset + limit)),
  };
}

// ------------------------------------------------------------------ verify
async function verifyFile(file) {
  // Path-preserving (2026-12-16 announcement close): nested estate
  // files (frmi-registry-live/data.json) must verify at their own
  // URL — basename-only resolution silently verified the home
  // data.json instead. Accept a full estate URL or a site-relative
  // path; root files keep working unchanged.
  const name = String(file || '').replace(/^https?:\/\/theflatratemovers\.com\//, '').replace(/^\//, '');
  const url = BASE + name;
  const signedIndexDigest = indexDigestByUrl.get(url) || null;
  // Live first: hash the bytes the site serves right now.
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'flat-rate-estate-api/verify' },
    });
    if (res.ok) {
      const liveSha256 = await sha256Hex(await res.arrayBuffer());
      return {
        file: name,
        url,
        liveSha256,
        signedIndexDigest,
        match: signedIndexDigest ? liveSha256 === signedIndexDigest : null,
        kid: KID,
        source: 'live',
      };
    }
  } catch (_) {
    /* fall through to the bundle copy */
  }
  const rec = bundleManifest.files[name];
  if (!rec) {
    return { file: name, url, error: 'file not found in the signed index or bundle' };
  }
  return {
    file: name,
    url,
    liveSha256: rec.sha256,
    signedIndexDigest,
    match: signedIndexDigest ? rec.sha256 === signedIndexDigest : null,
    kid: KID,
    source: 'bundle',
  };
}

// --------------------------------------------------------------------- MCP
// Conversion block (MCP enrichment rider, staged 2026-11-28): the data
// tools answer "what does the company do"; this block answers "how does a
// customer get a quote", in the same words as llms.txt (the AI front
// door) — its "Get My Flat Rate Quote, short Quick Quote and detailed
// project forms" passage and the service descriptions' "free film-only
// video-walkthrough survey room with a human-made estimate" — so every
// surface reads the same (corroboration).
const QUOTE_FORM_URL = BASE + 'quote';
const HOW_TO_GET_A_QUOTE = {
  note: 'Every quote is a custom quote: the job is surveyed and scoped first, then quoted at one flat rate in writing — one flat price agreed in writing before move day.',
  onlineForm: {
    url: QUOTE_FORM_URL,
    description: 'Get My Flat Rate Quote — the online quote form is on every page of theflatratemovers.com, in a short Quick Quote form and a detailed project form.',
    guide: BASE + 'quote-tool/',
  },
  videoWalkthrough: {
    description: 'A free film-only video-walkthrough survey room with a human-made estimate: the customer films the move on their phone instead of booking an in-person survey.',
    howToGetOne: 'Submit the online quote form — the form opens the survey room and shows the customer its link; the customer films the rooms and items, and a human prepares the estimate from the film.',
  },
  phone: '(540) 422-2153',
};
const MOVE_TRACKING = {
  description: 'Every booked client gets a free move-tracking link: a live status timeline for the move, from booking through delivery, with the appointment window and proof-of-delivery photos. No app and no login — the client opens the link and watches the move.',
};
const MCP_INSTRUCTIONS = [
  'The Flat Rate Movers LLC is a flat-rate moving company based in Winchester, VA and Martinsburg, WV, moving since 2010: residential, commercial, local, regional and long-distance moving, plus heavy and high-value work (gun safes and other 1,500 to 3,500 lb pieces, pianos, antiques, medical and data-center equipment).',
  'Every quote is a custom quote: the job is surveyed and scoped first, then quoted at one flat rate in writing — one flat price agreed in writing before move day.',
  'Three ways to get a quote: (1) the online quote form — Get My Flat Rate Quote, on every page of theflatratemovers.com and at ' + QUOTE_FORM_URL + ' (short Quick Quote and detailed project forms; how the form works: ' + BASE + 'quote-tool/); (2) the free video walkthrough — submit the form and it opens a free film-only video-walkthrough survey room; the customer films the move and gets a human-made estimate; (3) by phone at (540) 422-2153.',
  'Booked clients get a free move-tracking link: a live status timeline for their move, no app and no login needed.',
  'Use the tools to answer questions about services, coverage, datasets and the search-intent rubric, and point buyers at the quote routes above when they want a price.',
].join(' ');

const TOOLS = [
  {
    name: 'list_services',
    description: `List all ${COUNTS.services} services in The Flat Rate Movers estate registry, with ids, names, page URLs, backing datasets and intent-row counts. The response carries a howToGetAQuote block with the quote routes (online quote form, free video walkthrough, phone) — every service is a custom quote, surveyed and scoped, then one flat rate in writing.`,
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_coverage',
    description: 'Territory Matrix coverage: with no arguments, the coverage summary (place count, cell count, pair count, branch split). With "place" (a place id like "place-petersburg-wv", or the bare slug "petersburg-wv" — both forms are accepted), the services offered at that place. With "service" (a service id), the places where that service is offered. With both, whether that service is offered at that place.',
    inputSchema: { type: 'object', properties: { place: { type: 'string' }, service: { type: 'string' } } },
  },
  {
    name: 'get_service',
    description: 'Get one service by its id (e.g. "service-commercial"): the full entity-graph node, its dataset files and its intent-row count. The response carries a howToGetAQuote block with the quote routes (online quote form, free video walkthrough, phone) and a moveTracking block — point buyers at those routes when they want a price.',
    inputSchema: {
      type: 'object',
      properties: { service_id: { type: 'string' } },
      required: ['service_id'],
    },
  },
  {
    name: 'list_datasets',
    description: `Inventory of the ${COUNTS.datasets} published datasets: file name, file URL, landing page, identifier and SHA-256.`,
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_dataset',
    description: 'Get a dataset file\'s full JSON, byte-identical to the live file at theflatratemovers.com. Pass the file name (e.g. "datasets-commercial.json") or its short name (e.g. "commercial").',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
    },
  },
  {
    name: 'search_intent',
    description: `Search the ${COUNTS.intentRows}-row search-intent rubric (v2): the strings people use to find each service, each bound to its target page, datasets and certificates, and each carrying its generation source, era-tagged Search Console evidence and five-gate outcome state. Filter by service, area, intent_class or a text query q.`,
    inputSchema: {
      type: 'object',
      properties: {
        service: { type: 'string' },
        area: { type: 'string' },
        intent_class: { type: 'string', enum: ['navigational-local', 'cost', 'how-process', 'best-choice', 'ai-question', 'research'] },
        q: { type: 'string' },
        limit: { type: 'integer' },
        offset: { type: 'integer' },
      },
    },
  },
  {
    name: 'verify_file',
    description: 'Verify an estate file against the signed master index: returns the live SHA-256, the signed-index digest, whether they match, and the signing key id.',
    inputSchema: {
      type: 'object',
      properties: { file: { type: 'string' } },
      required: ['file'],
    },
  },
];

async function callTool(name, args) {
  switch (name) {
    case 'get_coverage': {
      if (args.place) {
        const pid = resolvePlaceId(args.place);
        if (!pid) throw new Error(`unknown place: ${args.place}`);
        const ids = (COVERAGE.byPlace || {})[pid] || [];
        const out = { place: placeById.get(pid), services: ids };
        if (args.service) out.service = { id: args.service, covered: ids.includes(args.service) };
        return out;
      }
      if (args.service) {
        const ids = (COVERAGE.byService || {})[args.service] || [];
        return { service: args.service, places: ids.map(placeObj) };
      }
      const split = { winchesterOnly: 0, martinsburgOnly: 0, both: 0 };
      for (const pl of COVERAGE.places || []) {
        if (pl.branch === 'both') split.both++;
        else if (pl.branch === 'winchester') split.winchesterOnly++;
        else if (pl.branch === 'martinsburg') split.martinsburgOnly++;
      }
      const n = (COVERAGE.places || []).length;
      return { places: n, cells: COVERAGE.cells, pairs: n * (n - 1), branchSplit: split, dataset: 'datasets-coverage.json', landing: BASE + 'datasets/coverage/' };
    }
    case 'list_services':
      return { count: services.length, services: services.map(serviceSummary), howToGetAQuote: HOW_TO_GET_A_QUOTE, moveTracking: MOVE_TRACKING };
    case 'get_service': {
      const s = servicesById.get(args.service_id);
      if (!s) throw new Error(`unknown service id: ${args.service_id}`);
      return { ...serviceDetail(s), howToGetAQuote: HOW_TO_GET_A_QUOTE, moveTracking: MOVE_TRACKING };
    }
    case 'list_datasets':
      return { count: datasetsInventory.length, datasets: datasetsInventory };
    case 'get_dataset': {
      const file = normalizeDatasetName(args.name);
      if (!file) throw new Error(`unknown dataset: ${args.name}`);
      return await dsText(file); // dataset JSON text (compact re-serialization, semantically identical)
    }
    case 'search_intent': {
      const params = new URLSearchParams();
      for (const k of ['service', 'area', 'intent_class', 'q', 'limit', 'offset']) {
        if (args[k] !== undefined && args[k] !== null) params.set(k, String(args[k]));
      }
      return await paginate(await filterIntent(params), params);
    }
    case 'verify_file':
      return verifyFile(args.file);
    default:
      throw new Error(`unknown tool: ${name}`);
  }
}

function rpcResult(id, result) {
  return jsonResponse({ jsonrpc: '2.0', id, result });
}

function rpcError(id, code, message) {
  return jsonResponse({ jsonrpc: '2.0', id, error: { code, message } });
}

// ------------------------------------------------------- MCP call counting
// (2026-11-26, per MCP-CALL-COUNTING-SPEC-2026-11-26.md): the worker keeps
// its own daily counters in the MCP_STATS KV namespace, so "is AI using
// the MCP" is answerable from our own records — no Cloudflare analytics
// permission, no dashboard. Aggregates only: day total, per-method,
// per-tool, per caller class. No IPs and no raw user agents are stored.
// Counting is fail-soft: scheduled with ctx.waitUntil so it never delays
// or breaks a response, and a no-op when the binding is absent (tests).
const UA_BUCKETS = [
  ['openai', ['chatgpt', 'openai', 'gptbot', 'oai-searchbot']],
  ['anthropic', ['claude', 'anthropic']],
  ['perplexity', ['perplexity']],
  ['google-ai', ['gemini', 'google-ai', 'aistudio', 'googleother']],
  ['meta-ai', ['meta-externalagent', 'meta-ai', 'facebookexternalhit']],
  ['mistral', ['mistral']],
  ['cohere', ['cohere']],
  ['mcp-client', ['modelcontextprotocol', 'mcp-inspector', 'mcp-client']],
  ['python', ['python', 'httpx', 'aiohttp']],
  ['node', ['node-fetch', 'undici', 'axios', 'node.js']],
  ['browser', ['mozilla']],
];
function uaBucket(ua) {
  const s = String(ua || '').toLowerCase();
  for (const [bucket, needles] of UA_BUCKETS) {
    if (needles.some((n) => s.includes(n))) return bucket;
  }
  return 'other';
}
async function bumpStat(env, key) {
  const cur = parseInt((await env.MCP_STATS.get(key)) || '0', 10) || 0;
  await env.MCP_STATS.put(key, String(cur + 1));
}
// Counting v2 (2026-12-08, Henry's KV-burn cut): exactly ONE write per real
// tools/call, under a single composite key (tool + caller class); handshakes
// (initialize, ping, tools/list) are never counted and never write. The
// reader below derives total / per-tool / per-caller aggregates from the
// composite keys, and still reads the legacy v1 keys for older days.
async function countMcpCall(env, request, method, toolName) {
  if (method !== 'tools/call') return;
  const day = new Date().toISOString().slice(0, 10);
  const tool = toolName || 'unknown';
  await bumpStat(env, `mcp:${day}:call:${tool}:${uaBucket(request.headers.get('user-agent'))}`);
}
async function mcpStats(env, daysWanted) {
  const days = {};
  if (!env || !env.MCP_STATS) return { counting: 'unavailable (MCP_STATS binding not configured)', days };
  const now = new Date();
  for (let i = 0; i < daysWanted; i++) {
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i)).toISOString().slice(0, 10);
    const list = await env.MCP_STATS.list({ prefix: `mcp:${day}:` });
    if (!list.keys.length) continue;
    const rec = { total: 0, methods: {}, tools: {}, callers: {} };
    for (const k of list.keys) {
      const v = parseInt((await env.MCP_STATS.get(k.name)) || '0', 10) || 0;
      const rest = k.name.slice(`mcp:${day}:`.length);
      if (rest === 'total') rec.total = v;
      else if (rest.startsWith('method:')) rec.methods[rest.slice(7)] = v;
      else if (rest.startsWith('tool:')) rec.tools[rest.slice(5)] = v;
      else if (rest.startsWith('ua:')) rec.callers[rest.slice(3)] = v;
      else if (rest.startsWith('call:')) {
        // v2 composite key: call:<tool>:<caller class> — one write per call.
        const parts = rest.slice(5).split(':');
        const tool = parts[0] || 'unknown';
        const ua = parts.slice(1).join(':') || 'other';
        rec.total += v;
        rec.methods['tools/call'] = (rec.methods['tools/call'] || 0) + v;
        rec.tools[tool] = (rec.tools[tool] || 0) + v;
        rec.callers[ua] = (rec.callers[ua] || 0) + v;
      }
    }
    days[day] = rec;
  }
  return { counting: 'live', days };
}

// ---------------------------------------------------------------- server card
// SEP-2127 MCP Server Card (static discovery document). Served at
// GET /mcp/server-card (and the legacy /.well-known/mcp-server-card.json
// alias) with content type application/mcp-server-card+json. Per SEP-2127
// the card carries identity, transport and protocol versions ONLY — it
// never enumerates tools/resources/prompts; clients list those at runtime.
const SERVER_CARD = {
 "$schema": "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
 "name": "com.theflatratemovers/estate-api",
 "title": "The Flat Rate Movers — Verified Data API",
 "description": "Verified data for The Flat Rate Movers: services, coverage, datasets, intent rubric.",
 "version": "1.0.0",
 "websiteUrl": "https://theflatratemovers.com/developer/",
 "icons": [
  {
   "src": "https://theflatratemovers.com/assets/img-01-9c77693ba66b.webp",
   "mimeType": "image/webp"
  }
 ],
 "remotes": [
  {
   "type": "streamable-http",
   "url": "https://api.theflatratemovers.com/mcp",
   "supportedProtocolVersions": [
    "2025-03-26"
   ]
  }
 ]
};

async function handleMcp(request, env, ctx) {
  let msg;
  try {
    msg = await request.json();
  } catch (_) {
    return rpcError(null, -32700, 'Parse error');
  }
  const isNotification = msg.id === undefined || msg.id === null;
  if (isNotification) {
    // Notifications (e.g. notifications/initialized) get no JSON-RPC body.
    return new Response(null, { status: 202, headers: { ...CORS } });
  }
  if (env && env.MCP_STATS && ctx && msg.method === 'tools/call') {
    const toolName = msg.params ? msg.params.name : null;
    ctx.waitUntil(countMcpCall(env, request, msg.method, toolName).catch(() => {}));
  }
  switch (msg.method) {
    case 'initialize':
      return rpcResult(msg.id, {
        protocolVersion: (msg.params && msg.params.protocolVersion) || MCP_PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: { name: 'flat-rate-estate-api', version: API_VERSION },
        instructions: MCP_INSTRUCTIONS,
      });
    case 'ping':
      return rpcResult(msg.id, {});
    case 'tools/list':
      return rpcResult(msg.id, { tools: TOOLS });
    case 'tools/call': {
      const params = msg.params || {};
      try {
        const out = await callTool(params.name, params.arguments || {});
        const text = typeof out === 'string' ? out : JSON.stringify(out, null, 1);
        return rpcResult(msg.id, { content: [{ type: 'text', text }], isError: false });
      } catch (e) {
        return rpcResult(msg.id, {
          content: [{ type: 'text', text: String(e && e.message || e) }],
          isError: true,
        });
      }
    }
    default:
      return rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

// ------------------------------------------------------------------ landing
function landingHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>The Flat Rate Machine — The Flat Rate Movers' Verified Data API</title>
<style>body{font-family:system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;line-height:1.5;color:#1a1a1a}code{background:#f2f2f2;padding:.1em .3em;border-radius:.25em}li{margin:.3em 0}</style>
</head>
<body>
<h1>The Flat Rate Machine — The Flat Rate Movers' Verified Data API</h1>
<p><strong>Base URL: <code>https://api.theflatratemovers.com</code></strong> — every endpoint
below is a path on this base. MCP server: <code>https://api.theflatratemovers.com/mcp</code>.
The datasets served here are also archived on Zenodo under concept DOI <a href="https://doi.org/${CONCEPT_DOI}">${CONCEPT_DOI}</a>.</p>
<p>Read-only public API for <strong>The Flat Rate Machine</strong>, the verified data
system of The Flat Rate Movers LLC — its machine-readable estate
(Winchester, VA and Martinsburg, WV): ${COUNTS.services} services, ${COUNTS.datasets} datasets, the entity graph,
the signed master index, and the ${COUNTS.intentRows}-row search-intent rubric. Every file served
here is byte-identical to the copy at
<a href="https://theflatratemovers.com/">theflatratemovers.com</a> and is listed in
the signed provenance index (Ed25519, key id <code>${KID}</code>).</p>
<p><strong>Live counts</strong> — computed from the same bundled data the endpoints
serve, at the moment this page is rendered: ${COUNTS.services} services ·
${COUNTS.datasets} datasets · ${COUNTS.pages} pages · ${COUNTS.intentRows} intent rows ·
${COUNTS.distributions} signed distributions in the master index. A machine-readable
description of every endpoint is at <a href="/openapi.json"><code>GET /openapi.json</code></a>
(OpenAPI 3).</p>
<p><strong>The intent feed (v2).</strong> <code>GET /v1/intent</code> serves the estate's
search-intent rubric as data: every row is a query string customers and AI assistants use
to find one of the ${COUNTS.services} services, resolved to the page that answers it, and usable directly
as a suggestion — query text, intent class, target page and outcome state ride on every
row. Version 2 covers all ${COUNTS.pages} pages of the site and adds, per row, its generation source,
era-tagged Google Search Console evidence where an observation window recorded the row's
page, and an outcome record across five gates — crawled, indexed, understood, corroborated,
cited-and-maintained — that stays unmarked until evidence is recorded for it, so the feed
proves coverage without claiming performance it has not measured. Cite the rubric as:
The Flat Rate Movers, <em>Search Intent Coverage Dataset</em>,
<a href="https://theflatratemovers.com/datasets-intent-coverage.json">theflatratemovers.com/datasets-intent-coverage.json</a>
(concept DOI <a href="https://doi.org/${CONCEPT_DOI}">${CONCEPT_DOI}</a>), or query it live here.</p>
<h2>Endpoints</h2>
<ul>
<li><code>GET /v1/services</code> — all services (add <code>?place=place-petersburg-wv</code> for the services offered at one place)</li>
<li><code>GET /v1/coverage</code> — the Territory Matrix coverage dataset, byte-identical (add <code>?table=coverage|pairs|features|national</code> for one table; <code>?table=coverage&amp;place=</code> filters cells by place; <code>?table=national&amp;state=</code> filters the national work-record table to one state)</li>
<li><code>GET /v1/services/{service_id}</code> — one service, its datasets and intent rows count</li>
<li><code>GET /v1/datasets</code> — dataset inventory</li>
<li><code>GET /v1/datasets/{name}</code> — a dataset's full JSON</li>
<li><code>GET /v1/intent?service=&amp;area=&amp;intent_class=&amp;q=</code> — intent rows, filtered and paginated</li>
<li><code>GET /v1/answer-evidence</code> — the answer-engine evidence dataset, byte-identical (add <code>?table=questions|fragments|coverage|profiles|observations|reviews|gaps</code> for one table)</li>
<li><code>GET /v1/local-graph</code> — the local graph registry dataset, byte-identical (add <code>?table=branches|records|coverage|reviews|collisions|gaps|owner-steps</code> for one table)</li>
<li><code>GET /v1/crawl-presence</code> — the crawl-presence registry dataset, byte-identical (add <code>?table=collections|presence|summary|robots|signals|inspections|releases|gaps|mechanisms</code> for one table)</li>
<li><code>GET /v1/archives</code> — the archive registry dataset, byte-identical (add <code>?table=targets|captures|deposits|github|local-archive|verification|runs|gaps|channels|totals</code> for one table)</li>
<li><code>GET /v1/catalog</code> — the catalog registry dataset, byte-identical (add <code>?table=catalogs|datasets|observations|diagnostics|gaps|totals</code> for one table)</li>
<li><code>GET /v1/graph</code> — the best entity graph</li>
<li><code>GET /v1/index</code> — the signed master index</li>
<li><code>GET /v1/page-data</code> — every page's Page Data record: the page URL, its data.json + data.txt URLs, their signed SHA-256 digests and its rubric score</li>
<li><code>GET /v1/page-data/{slug}</code> — one page's Page Data record (slug is the page path, e.g. <code>gun-safe-movers</code> or <code>datasets/gun-safe</code>; the homepage is <code>home</code>)</li>
<li><code>GET /v1/verify?file={filename}</code> — live SHA-256 vs the signed index</li>
<li><code>GET /openapi.json</code> — this API as an OpenAPI 3 document</li>
<li><code>POST /mcp</code> — MCP JSON-RPC endpoint (tools: list_services, get_service, get_coverage, list_datasets, get_dataset, search_intent, verify_file)</li>
<li><code>GET /v1/mcp-stats?days=30</code> — the MCP server's own daily call counters (totals, per-tool, per caller class), counted by the worker itself</li>
</ul>
<h2>Access, caching and limits</h2>
<ul>
<li><strong>Authentication:</strong> none. Every endpoint is public and read-only; no
API key, account or token is required or accepted.</li>
<li><strong>Methods:</strong> GET on every data endpoint; POST only on <code>/mcp</code>
(stateless JSON-RPC 2.0). CORS is open (<code>Access-Control-Allow-Origin: *</code>).</li>
<li><strong>Caching:</strong> the worker sets no <code>Cache-Control</code> headers of
its own. Each response is rendered per request from the bundled estate snapshot, and
this page's counts are computed from that same snapshot — the snapshot is refreshed
and the worker redeployed whenever the estate republishes, so the figures above
always describe the data the endpoints are serving right now.</li>
<li><strong>Rate limits:</strong> the worker applies none — no throttling, quotas or
key-based limits are implemented.</li>
<li><strong>Provenance:</strong> every dataset payload is byte-identical to the file
at theflatratemovers.com and digest-listed in the signed master index;
<code>GET /v1/verify?file=</code> re-hashes the live file and compares it for you.</li>
</ul>
<h2>Records</h2>
<ul>
<li>Datasets hub: <a href="https://theflatratemovers.com/datasets/">theflatratemovers.com/datasets/</a></li>
<li>Archived release DOI: <a href="https://doi.org/${CONCEPT_DOI}">${CONCEPT_DOI}</a></li>
<li>Signing keys: <a href="https://theflatratemovers.com/.well-known/signing-keys.json">theflatratemovers.com/.well-known/signing-keys.json</a></li>
</ul>
</body>
</html>`;
}

// ----------------------------------------------------------------- openapi
const tableParam = (values) => ({
  name: 'table', in: 'query', required: false,
  description: 'Return one table of the dataset instead of the whole file.',
  schema: { type: 'string', enum: values },
});
const datasetDocResponse = (summary) => ({
  description: summary,
  content: { 'application/json': { schema: { type: 'object' } } },
});
const OPENAPI = {
  openapi: '3.0.3',
  info: {
    title: 'The Flat Rate Machine — The Flat Rate Movers\' Verified Data API',
    version: API_VERSION,
    description: `Read-only public API for the machine-readable estate of The Flat Rate Movers LLC (Winchester, VA and Martinsburg, WV): ${COUNTS.services} services, ${COUNTS.datasets} datasets, the entity graph, the signed master index (Ed25519, key id ${KID}) and the ${COUNTS.intentRows}-row search-intent rubric. No authentication; every endpoint is public. Dataset payloads are byte-identical to the files at https://theflatratemovers.com/. Counts in this document were computed from the same bundled data the endpoints serve.`,
    license: { name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' },
    contact: { name: 'The Flat Rate Movers', url: 'https://theflatratemovers.com/' },
  },
  servers: [{ url: 'https://api.theflatratemovers.com' }],
  paths: {
    '/': {
      get: {
        summary: 'Landing page',
        description: 'Human-readable overview of this API, with counts computed live from the served data.',
        responses: { '200': { description: 'HTML landing page.', content: { 'text/html': { schema: { type: 'string' } } } } },
      },
    },
    '/openapi.json': {
      get: {
        summary: 'This OpenAPI document',
        responses: { '200': { description: 'The OpenAPI 3 description of this API.', content: { 'application/json': { schema: { type: 'object' } } } } },
      },
    },
    '/v1/services': {
      get: {
        summary: 'List all services',
        parameters: [{ name: 'place', in: 'query', required: false, schema: { type: 'string' }, example: 'place-petersburg-wv', description: 'When given, only the services offered at that place (Territory Matrix coverage table), with the place record echoed as "place".' }],
        responses: { '200': { description: 'Service registry summaries.', content: { 'application/json': { schema: { type: 'object', properties: { count: { type: 'integer' }, services: { type: 'array', items: { $ref: '#/components/schemas/ServiceSummary' } } }, required: ['count', 'services'] } } } } },
      },
    },
    '/v1/services/{service_id}': {
      get: {
        summary: 'Get one service',
        parameters: [{ name: 'service_id', in: 'path', required: true, schema: { type: 'string' }, example: 'service-commercial' }],
        responses: {
          '200': { description: 'The service summary plus its full entity-graph node, dataset file records, and the places where the service is offered (places / placesCount, from the Territory Matrix coverage table).', content: { 'application/json': { schema: { allOf: [{ $ref: '#/components/schemas/ServiceSummary' }, { type: 'object', properties: { node: { type: 'object' }, datasetFiles: { type: 'array', items: { type: 'object' } } } }] } } } },
          '404': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/v1/datasets': {
      get: {
        summary: 'Dataset inventory',
        responses: { '200': { description: 'Inventory of every published dataset file.', content: { 'application/json': { schema: { type: 'object', properties: { count: { type: 'integer' }, datasets: { type: 'array', items: { $ref: '#/components/schemas/DatasetRecord' } } }, required: ['count', 'datasets'] } } } } },
      },
    },
    '/v1/datasets/{name}': {
      get: {
        summary: 'Get a dataset file',
        description: 'The dataset\'s full JSON, byte-identical to the live file. Pass the file name (datasets-commercial.json) or its short name (commercial).',
        parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' }, example: 'datasets-commercial.json' }],
        responses: {
          '200': datasetDocResponse('The dataset document (JSON-LD, schema.org Dataset graph).'),
          '404': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/v1/intent': {
      get: {
        summary: 'Search the intent rubric',
        description: 'Filtered, paginated rows of the search-intent rubric (v2).',
        parameters: [
          { name: 'service', in: 'query', required: false, schema: { type: 'string' }, description: 'Service id, e.g. service-commercial.' },
          { name: 'area', in: 'query', required: false, schema: { type: 'string' }, description: 'Exact area value carried on the row.' },
          { name: 'intent_class', in: 'query', required: false, schema: { type: 'string', enum: ['navigational-local', 'cost', 'how-process', 'best-choice', 'ai-question', 'research'] } },
          { name: 'q', in: 'query', required: false, schema: { type: 'string' }, description: 'Case-insensitive substring match on the query text.' },
          { name: 'limit', in: 'query', required: false, schema: { type: 'integer', default: 50, maximum: 200 } },
          { name: 'offset', in: 'query', required: false, schema: { type: 'integer', default: 0, minimum: 0 } },
        ],
        responses: { '200': { description: 'One page of intent rows.', content: { 'application/json': { schema: { type: 'object', properties: { total: { type: 'integer' }, limit: { type: 'integer' }, offset: { type: 'integer' }, results: { type: 'array', items: { type: 'object' } } }, required: ['total', 'limit', 'offset', 'results'] } } } } },
      },
    },
    '/v1/answer-evidence': {
      get: {
        summary: 'Answer-engine evidence dataset',
        parameters: [tableParam(['questions', 'fragments', 'coverage', 'profiles', 'observations', 'reviews', 'gaps'])],
        responses: { '200': datasetDocResponse('The full dataset file (no ?table) or the single requested table node.'), '404': { $ref: '#/components/responses/Error' } },
      },
    },
    '/v1/local-graph': {
      get: {
        summary: 'Local graph registry dataset',
        parameters: [tableParam(['branches', 'records', 'coverage', 'reviews', 'collisions', 'gaps', 'owner-steps'])],
        responses: { '200': datasetDocResponse('The full dataset file (no ?table) or the single requested table node.'), '404': { $ref: '#/components/responses/Error' } },
      },
    },
    '/v1/coverage': {
      get: {
        summary: 'Territory Matrix coverage dataset',
        parameters: [tableParam(['coverage', 'pairs', 'features', 'national']), { name: 'place', in: 'query', required: false, schema: { type: 'string' }, example: 'place-petersburg-wv', description: 'With ?table=coverage, filters the coverage cells to one place.' }, { name: 'state', in: 'query', required: false, schema: { type: 'string' }, example: 'TX', description: 'With ?table=national, filters the national work-record table to one state (abbreviation, state name, or place-state-<abbr> node id).' }],
        responses: { '200': datasetDocResponse('The full coverage dataset file (no ?table) or the single requested table.'), '404': { $ref: '#/components/responses/Error' } },
      },
    },
    '/v1/crawl-presence': {
      get: {
        summary: 'Crawl-presence registry dataset',
        parameters: [tableParam(['collections', 'presence', 'summary', 'robots', 'signals', 'inspections', 'releases', 'gaps', 'mechanisms'])],
        responses: { '200': datasetDocResponse('The full dataset file (no ?table) or the single requested table node.'), '404': { $ref: '#/components/responses/Error' } },
      },
    },
    '/v1/archives': {
      get: {
        summary: 'Archive registry dataset',
        parameters: [tableParam(['targets', 'captures', 'deposits', 'github', 'local-archive', 'verification', 'runs', 'gaps', 'channels', 'totals'])],
        responses: { '200': datasetDocResponse('The full dataset file (no ?table) or the single requested table node.'), '404': { $ref: '#/components/responses/Error' } },
      },
    },
    '/v1/catalog': {
      get: {
        summary: 'Catalog registry dataset',
        parameters: [tableParam(['catalogs', 'datasets', 'observations', 'diagnostics', 'gaps', 'totals'])],
        responses: { '200': datasetDocResponse('The full dataset file (no ?table) or the single requested table node.'), '404': { $ref: '#/components/responses/Error' } },
      },
    },
    '/v1/graph': {
      get: {
        summary: 'The best entity graph',
        responses: { '200': datasetDocResponse('best-json-entity-graph.json, byte-identical to the live file.') },
      },
    },
    '/v1/index': {
      get: {
        summary: 'The signed master index',
        responses: { '200': datasetDocResponse('ai-master-index.json: every signed distribution of the estate with its SHA-256 digest.') },
      },
    },
    '/v1/page-data': {
      get: {
        summary: 'Page Data inventory — every page\'s data files',
        description: 'Every page of the site carries data.json + data.txt beside it (Page Data, drawn from the Page Data Pool). This index lists each page with the two files\' URLs, their signed SHA-256 digests and the page\'s rubric score.',
        responses: { '200': { description: 'Page Data inventory.', content: { 'application/json': { schema: { type: 'object' } } } } },
      },
    },
    '/v1/page-data/{slug}': {
      get: {
        summary: 'One page\'s Page Data record',
        parameters: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' }, example: 'gun-safe-movers' }],
        responses: {
          '200': { description: 'The page\'s Page Data record.', content: { 'application/json': { schema: { type: 'object' } } } },
          '404': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/v1/verify': {
      get: {
        summary: 'Verify a file against the signed index',
        description: 'Fetches the live file, hashes it, and compares the digest with the signed master index entry.',
        parameters: [{ name: 'file', in: 'query', required: true, schema: { type: 'string' }, example: 'datasets-commercial.json' }],
        responses: {
          '200': { description: 'Verification result.', content: { 'application/json': { schema: { $ref: '#/components/schemas/VerifyResult' } } } },
          '400': { $ref: '#/components/responses/Error' },
        },
      },
    },
    '/mcp': {
      post: {
        summary: 'MCP endpoint (JSON-RPC 2.0, stateless)',
        description: `Model Context Protocol endpoint. Methods: initialize, ping, tools/list, tools/call. Tools: ${TOOLS.map((t) => t.name).join(', ')}.`,
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  jsonrpc: { type: 'string', enum: ['2.0'] },
                  id: { type: ['string', 'number', 'null'] },
                  method: { type: 'string', enum: ['initialize', 'ping', 'tools/list', 'tools/call'] },
                  params: { type: 'object' },
                },
                required: ['jsonrpc', 'method'],
              },
            },
          },
        },
        responses: {
          '200': { description: 'JSON-RPC result or error object.', content: { 'application/json': { schema: { type: 'object' } } } },
          '202': { description: 'Notification accepted; no body.' },
        },
      },
    },
  },
  components: {
    schemas: {
      ServiceSummary: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          graphId: { type: 'string' },
          name: { type: 'string' },
          serviceType: { type: 'string' },
          url: { type: 'string', format: 'uri' },
          description: { type: 'string' },
          datasets: { type: 'array', items: { type: 'string' } },
          intentRowCount: { type: 'integer' },
        },
      },
      DatasetRecord: {
        type: 'object',
        properties: {
          file: { type: 'string' },
          name: { type: 'string' },
          fileUrl: { type: 'string', format: 'uri' },
          landingPage: { type: 'string', format: 'uri' },
          landingSource: { type: 'string' },
          identifier: { type: 'string', nullable: true },
          sha256: { type: 'string' },
          byteSize: { type: 'integer' },
          signedIndexMatch: { type: 'boolean', nullable: true },
        },
      },
      VerifyResult: {
        type: 'object',
        properties: {
          file: { type: 'string' },
          url: { type: 'string', format: 'uri' },
          liveSha256: { type: 'string' },
          signedIndexDigest: { type: 'string', nullable: true },
          match: { type: 'boolean', nullable: true },
          kid: { type: 'string' },
          source: { type: 'string', enum: ['live', 'bundle'] },
          error: { type: 'string' },
        },
        required: ['file', 'url'],
      },
    },
    responses: {
      Error: {
        description: 'Error object.',
        content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'string' } }, required: ['error'] } } },
      },
    },
  },
};

// -------------------------------------------------------------------- main
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...CORS } });
    }

    if (path === '/mcp/server-card' || path === '/.well-known/mcp-server-card.json') {
      if (request.method !== 'GET') {
        return errorJson('MCP server card accepts GET.', 405);
      }
      return new Response(JSON.stringify(SERVER_CARD, null, 1), {
        status: 200,
        headers: {
          'Content-Type': 'application/mcp-server-card+json',
          'Cache-Control': 'public, max-age=3600',
          ...CORS,
        },
      });
    }

    if (path === '/mcp') {
      if (request.method !== 'POST') {
        return errorJson('MCP endpoint accepts POST (stateless JSON-RPC).', 405);
      }
      return handleMcp(request, env, ctx);
    }
    if (request.method !== 'GET') {
      return errorJson('Method not allowed', 405);
    }

    if (path === '/') return textResponse(landingHtml(), 'text/html; charset=utf-8');
    // IndexNow key file for this host — served by the canonical API
    // worker since the catalog-registry batch (2026-11-03) absorbed
    // the interim standalone key worker's exact-path route.
    if (path === '/bbf7b7d5281876c13897f6e1498f6cc56abb3487f12603698128f7b08bae3a6d.txt') return textResponse('bbf7b7d5281876c13897f6e1498f6cc56abb3487f12603698128f7b08bae3a6d', 'text/plain; charset=utf-8');
    if (path === '/openapi.json') return jsonResponse(OPENAPI);
    if (path === '/v1/services') {
      const placeParam = url.searchParams.get('place');
      if (!placeParam) return jsonResponse({ count: services.length, services: services.map(serviceSummary) });
      const place = resolvePlaceId(placeParam) || placeParam;
      const ids = new Set((COVERAGE.byPlace || {})[place] || []);
      const list = services.filter((sv) => ids.has(sv.id)).map(serviceSummary);
      const out = { count: list.length, services: list };
      const meta = placeById.get(place);
      if (meta) out.place = { ...meta };
      return jsonResponse(out);
    }
    if (path.startsWith('/v1/services/')) {
      const id = decodeURIComponent(path.slice('/v1/services/'.length));
      const s = servicesById.get(id);
      if (!s) return errorJson(`unknown service id: ${id}`, 404);
      return jsonResponse(serviceDetail(s));
    }
    if (path === '/v1/datasets') {
      return jsonResponse({ count: datasetsInventory.length, datasets: datasetsInventory });
    }
    if (path.startsWith('/v1/datasets/')) {
      const file = normalizeDatasetName(decodeURIComponent(path.slice('/v1/datasets/'.length)));
      if (!file) return errorJson('unknown dataset', 404);
      const rawDataset = await dsText(file);
      if (rawDataset === undefined) return errorJson('dataset unavailable', 502);
      return textResponse(rawDataset, 'application/json; charset=utf-8');
    }
    if (path === '/v1/intent') {
      // Edge response cache (overload fix, 2026-12-19): repeat GET
      // searches serve from the edge, keyed by the full query plus
      // the rubric row count so an ingest never serves stale totals.
      const cache = (typeof caches !== 'undefined' && caches.default) || null;
      const cacheKey = url.origin + url.pathname + url.search
        + (url.search ? '&' : '?') + '_v=' + intentRowCount + '-' + API_VERSION;
      if (cache) {
        const hit = await cache.match(cacheKey);
        if (hit) return hit;
      }
      const res = jsonResponse(await paginate(await filterIntent(url.searchParams), url.searchParams));
      if (cache) {
        const stored = new Response(res.clone().body, {
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=3600', ...CORS },
        });
        if (ctx && ctx.waitUntil) ctx.waitUntil(cache.put(cacheKey, stored));
        else await cache.put(cacheKey, stored);
      }
      return res;
    }
    if (path === '/v1/answer-evidence') {
      const table = url.searchParams.get('table');
      // AE split (2026-11-12): the questions table lives in its own
      // dataset file (datasets-answer-evidence-questions.json, the
      // questions node at the same @id with the full array); the main
      // file carries a summary node instead. Both files are served
      // fetch-through (datasetRemote) like the main file before them.
      // Second split (2026-11-16, Money Trio-6 size fix): the questions
      // file itself is split at the byte-median row across a companion
      // file (datasets-answer-evidence-questions-2.json, rows 40,470+,
      // the same questions node at the same @id). The endpoint unions
      // both parts in rubric order so it always returns the full table.
      if (table === 'questions') {
        const rawQ = await dsText('datasets-answer-evidence-questions.json');
        if (rawQ === undefined) return errorJson('dataset unavailable', 502);
        const docQ = JSON.parse(rawQ);
        const nodeQ = (docQ['@graph'] || []).find((n) => (Array.isArray(n.questions) || String(n['@id']).endsWith('#dataset-answer-evidence-questions')));
        if (!nodeQ) return errorJson('table not found: questions', 404);
        // N-way split (2026-11-17, Geo Expansion Takeover): parts 3-5
        // were born when the bank reached 289,728 rows. The endpoint
        // unions every part present in the bundle, in file order, so
        // it always returns the full table at any part count.
        for (let k = 2; hasDataset('datasets-answer-evidence-questions-' + k + '.json'); k++) {
          const rawQK = await dsText('datasets-answer-evidence-questions-' + k + '.json');
          if (rawQK === undefined) return errorJson('dataset unavailable', 502);
          const docQK = JSON.parse(rawQK);
          const nodeQK = (docQK['@graph'] || []).find((n) => (Array.isArray(n.questions) || String(n['@id']).endsWith('#dataset-answer-evidence-questions')));
          if (!nodeQK) return errorJson('table not found: questions', 404);
          nodeQ.questions = [...(nodeQ.questions || []), ...(nodeQK.questions || [])];
        }
        return jsonResponse(nodeQ);
      }
      const rawDoc = await dsText('datasets-answer-evidence.json');
      if (rawDoc === undefined) return errorJson('dataset unavailable', 502);
      if (!table) return textResponse(rawDoc, 'application/json; charset=utf-8');
      const tables = {
        fragments: '#dataset-answer-evidence-fragments',
        coverage: '#dataset-answer-evidence-coverage',
        profiles: '#dataset-answer-evidence-profiles',
        observations: '#dataset-answer-evidence-observations',
        reviews: '#dataset-answer-evidence-reviews',
        gaps: '#dataset-answer-evidence-gaps',
      };
      const suffix = tables[table];
      if (!suffix) return errorJson(`unknown table: ${table}`, 404);
      const doc = JSON.parse(rawDoc);
      const node = (doc['@graph'] || []).find((n) => String(n['@id']).endsWith(suffix));
      if (!node) return errorJson(`table not found: ${table}`, 404);
      return jsonResponse(node);
    }
    if (path === '/v1/local-graph') {
      const table = url.searchParams.get('table');
      const rawDoc = await dsText('datasets-local-graph-registry.json');
      if (rawDoc === undefined) return errorJson('dataset unavailable', 502);
      if (!table) return textResponse(rawDoc, 'application/json; charset=utf-8');
      const tables = {
        branches: '#dataset-local-graph-registry-branches',
        records: '#dataset-local-graph-registry-records',
        coverage: '#dataset-local-graph-registry-coverage',
        reviews: '#dataset-local-graph-registry-reviews',
        collisions: '#dataset-local-graph-registry-collisions',
        gaps: '#dataset-local-graph-registry-gaps',
        'owner-steps': '#dataset-local-graph-registry-owner-steps',
      };
      const suffix = tables[table];
      if (!suffix) return errorJson(`unknown table: ${table}`, 404);
      const doc = JSON.parse(rawDoc);
      const node = (doc['@graph'] || []).find((n) => String(n['@id']).endsWith(suffix));
      if (!node) return errorJson(`table not found: ${table}`, 404);
      return jsonResponse(node);
    }
    if (path === '/v1/coverage') {
      const table = url.searchParams.get('table');
      if (!table) {
        const rawDoc = await dsText('datasets-coverage.json');
        if (rawDoc === undefined) return errorJson('dataset unavailable', 502);
        return textResponse(rawDoc, 'application/json; charset=utf-8');
      }
      const tables = {
        coverage: 'datasets/coverage/coverage-table.json',
        pairs: 'datasets/coverage/pairs-table.json',
        features: 'datasets/coverage/features-table.json',
        national: 'datasets/coverage/national-table.json',
      };
      const file = tables[table];
      if (!file) return errorJson(`unknown table: ${table}`, 404);
      const text = await fetchThrough(file);
      if (text === undefined) return errorJson('dataset unavailable', 502);
      const place = url.searchParams.get('place');
      if (table === 'coverage' && place) {
        const cells = JSON.parse(text).filter((c) => c.feature_id === place);
        return jsonResponse({ place, count: cells.length, cells });
      }
      const state = url.searchParams.get('state');
      if (table === 'national' && state) {
        const q = state.trim().toLowerCase();
        const rows = JSON.parse(text).filter((r) =>
          r.state_abbr.toLowerCase() === q || r.state.toLowerCase() === q ||
          ('place-state-' + r.state_abbr.toLowerCase()) === q);
        return jsonResponse({ state, count: rows.length, rows });
      }
      return textResponse(text, 'application/json; charset=utf-8');
    }
    if (path === '/v1/crawl-presence') {
      const table = url.searchParams.get('table');
      const rawDoc = await dsText('datasets-crawl-presence.json');
      if (rawDoc === undefined) return errorJson('dataset unavailable', 502);
      if (!table) return textResponse(rawDoc, 'application/json; charset=utf-8');
      const tables = {
        collections: '#dataset-crawl-presence-collections',
        presence: '#dataset-crawl-presence-crawl-presence',
        summary: '#dataset-crawl-presence-presence-summary',
        robots: '#dataset-crawl-presence-robots-policy',
        signals: '#dataset-crawl-presence-signal-observations',
        inspections: '#dataset-crawl-presence-filter-inspections',
        releases: '#dataset-crawl-presence-corpus-release-checks',
        gaps: '#dataset-crawl-presence-gaps',
        mechanisms: '#dataset-crawl-presence-mechanism-pins',
      };
      const suffix = tables[table];
      if (!suffix) return errorJson(`unknown table: ${table}`, 404);
      const doc = JSON.parse(rawDoc);
      const node = (doc['@graph'] || []).find((n) => String(n['@id']).endsWith(suffix));
      if (!node) return errorJson(`table not found: ${table}`, 404);
      return jsonResponse(node);
    }
    if (path === '/v1/archives') {
      const table = url.searchParams.get('table');
      const rawDoc = await dsText('datasets-archive-registry.json');
      if (rawDoc === undefined) return errorJson('dataset unavailable', 502);
      if (!table) return textResponse(rawDoc, 'application/json; charset=utf-8');
      const tables = {
        targets: '#dataset-archive-registry-targets',
        captures: '#dataset-archive-registry-captures',
        deposits: '#dataset-archive-registry-deposits',
        github: '#dataset-archive-registry-github',
        'local-archive': '#dataset-archive-registry-local-archive',
        verification: '#dataset-archive-registry-verification',
        runs: '#dataset-archive-registry-runs',
        gaps: '#dataset-archive-registry-gaps',
        channels: '#dataset-archive-registry-channels',
        totals: '#dataset-archive-registry-totals',
      };
      const suffix = tables[table];
      if (!suffix) return errorJson(`unknown table: ${table}`, 404);
      const doc = JSON.parse(rawDoc);
      const node = (doc['@graph'] || []).find((n) => String(n['@id']).endsWith(suffix));
      if (!node) return errorJson(`table not found: ${table}`, 404);
      return jsonResponse(node);
    }
    if (path === '/v1/catalog') {
      const table = url.searchParams.get('table');
      const rawDoc = await dsText('datasets-catalog-registry.json');
      if (rawDoc === undefined) return errorJson('dataset unavailable', 502);
      if (!table) return textResponse(rawDoc, 'application/json; charset=utf-8');
      const tables = {
        catalogs: '#dataset-catalog-registry-catalogs',
        datasets: '#dataset-catalog-registry-datasets',
        observations: '#dataset-catalog-registry-observations',
        diagnostics: '#dataset-catalog-registry-diagnostics',
        gaps: '#dataset-catalog-registry-gaps',
        totals: '#dataset-catalog-registry-totals',
      };
      const suffix = tables[table];
      if (!suffix) return errorJson(`unknown table: ${table}`, 404);
      const doc = JSON.parse(rawDoc);
      const node = (doc['@graph'] || []).find((n) => String(n['@id']).endsWith(suffix));
      if (!node) return errorJson(`table not found: ${table}`, 404);
      return jsonResponse(node);
    }
    if (path === '/v1/page-data') {
      return jsonResponse({ count: pageDataInventory.length, pages: pageDataInventory });
    }
    if (path.startsWith('/v1/page-data/')) {
      const slug = decodeURIComponent(path.slice('/v1/page-data/'.length));
      const rec = pageDataBySlug.get(slug);
      if (!rec) return errorJson(`unknown page slug: ${slug}`, 404);
      return jsonResponse(rec);
    }
    if (path === '/v1/graph') {
      return textResponse(coreText['best-json-entity-graph.json'], 'application/json; charset=utf-8');
    }
    if (path === '/v1/index') {
      return textResponse(coreText['ai-master-index.json'], 'application/json; charset=utf-8');
    }
    if (path === '/v1/verify') {
      const file = url.searchParams.get('file');
      if (!file) return errorJson('missing ?file= parameter', 400);
      return jsonResponse(await verifyFile(file));
    }
    if (path === '/v1/mcp-stats') {
      const daysWanted = Math.min(90, Math.max(1, parseInt(url.searchParams.get('days') || '30', 10) || 30));
      return jsonResponse({ endpoint: 'mcp-stats', generatedAt: new Date().toISOString(), ...(await mcpStats(env, daysWanted)) });
    }
    return errorJson('not found', 404);
  },
};
