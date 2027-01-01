#!/usr/bin/env node
// Batch 9 — Item 1 head-data generator.
// Derives the per-URL head map from the estate's OWN sources of truth:
//   - pageMeta + setPageLD() extracted verbatim from public/index.html
//     (the page JSON-LD is produced by RUNNING the site's own function
//     against a DOM stub, so the served head is byte-identical to what
//     the client router computes today);
//   - data/pages.json (registry) for slug <-> URL;
//   - work/slug-file-map.json for each page's per-page JSON file.
// Output: files/head-data.js (a Pages Functions module) + work/head-report.json
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HOME_DIR = process.env.HOME;
const PUB = path.join(HOME_DIR, 'workspace/the-flat-rate-movers-pages/public');
const ROOT = path.join(HOME_DIR, 'workspace/the-flat-rate-machine/out/batch-dataset-discoverability');
const html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');

function extractLiteral(src, marker) {
  let i = src.indexOf(marker);
  if (i < 0) throw new Error('marker not found: ' + marker);
  let j = src.indexOf('{', i), depth = 0, k = j, inStr = false, esc = false, q = '';
  for (; k < src.length; k++) {
    const c = src[k];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === q) inStr = false; continue; }
    if (c === "'" || c === '"' || c === '`') { inStr = true; q = c; continue; }
    if (c === '{') depth++;
    if (c === '}') { depth--; if (depth === 0) { k++; break; } }
  }
  return src.slice(j, k);
}
function extractFunction(src, marker) {
  let i = src.indexOf(marker);
  if (i < 0) throw new Error('function not found: ' + marker);
  let j = src.indexOf('{', i), depth = 0, k = j, inStr = false, esc = false, q = '';
  for (; k < src.length; k++) {
    const c = src[k];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === q) inStr = false; continue; }
    if (c === "'" || c === '"' || c === '`') { inStr = true; q = c; continue; }
    if (c === '{') depth++;
    if (c === '}') { depth--; if (depth === 0) { k++; break; } }
  }
  return src.slice(i, k);
}

const pageMeta = vm.runInNewContext('(' + extractLiteral(html, 'pageMeta={') + ')');
const setPageLDsrc = extractFunction(html, 'function setPageLD');

// DOM stub: setPageLD touches #canonicalLink (href) and #page-jsonld (textContent).
function runSetPageLD(key) {
  const els = { canonicalLink: { href: '' }, 'page-jsonld': { textContent: '' } };
  const ctx = {
    pageMeta,
    document: { getElementById: (id) => els[id] || null },
  };
  vm.createContext(ctx);
  vm.runInContext(setPageLDsrc + '\nsetPageLD(' + JSON.stringify(key) + ');', ctx);
  return { ld: els['page-jsonld'].textContent, canonical: els.canonicalLink.href };
}

// Exact-query title/meta derivation (2026-12-19, Henry: all pages, not 17).
// Title: buyer query first (service in place), flat-rate suffix, <=65 chars, unique.
// Meta: 120-160 chars, phone + flat rate + free estimate + guaranteed, unique.
const TITLE_OVERRIDES = {
  home: 'Movers in Winchester VA & Martinsburg WV',
  services: 'Moving & Logistics Services — Flat Rate',
  'all-pages': 'All Moving Services & Pages — Flat Rate Movers',
  route81: 'Route 81 Moving & Logistics — Flat Rate',
  office: 'Commercial Office Moving — Flat Rate',
  'office-moving': 'Office Moving Services — Flat Rate',
  'how-container-deconsolidation-cross-docking-transloading-supports-virginia-freight-networks':
    'Container Deconsolidation & Transloading in Virginia',
  'container-deconsolidation-cross-docking-transloading-services-virginia':
    'Container Deconsolidation Services in Virginia — Flat Rate',
  datasets: 'Published Moving Datasets — Flat Rate Movers',
  quote: 'Get a Flat Rate Moving Quote — Free Estimate',
  faq: 'Moving Questions Answered — Flat Rate Movers',
  blog: 'Moving Guides & Articles — Flat Rate Movers',
  'areas-served': 'Moving Service Areas — Winchester VA & Martinsburg WV',
  developer: 'Developer Resources — Flat Rate Movers API & MCP',
  'author-ratemoversgmail-com': 'The Flat Rate Movers — Author Profile',
};
function deriveTitle(key, name) {
  if (TITLE_OVERRIDES[key]) return TITLE_OVERRIDES[key];
  let n = String(name || '').trim().replace(/\s+/g, ' ');
  n = n.replace(/^The Flat Rate Movers — /, '');
  let m = n.match(/^(.+?) — ([A-Z][A-Za-z .'-]+?),? (VA|WV|MD|PA|DC|NC|DE|NJ|NY|FL|TX|CA|NV)$/);
  if (m) n = m[1] + ' in ' + m[2] + ' ' + m[3];
  else if (n.startsWith('Category — ')) n = n.slice(11) + ' — Flat Rate Movers';
  else if (n.startsWith('Author — ')) n = n.slice(9) + ' — Author, Flat Rate Movers';
  else if (n.startsWith('Docs — ')) n = n.slice(7) + ' — Flat Rate Movers Docs';
  // Long service+place: drop secondary "& ..." clause, keep place.
  if (n.length > 60 && / in [A-Z]/.test(n)) {
    const short = n.replace(/ & [^—]+?(?= in )/, '');
    if (short.length >= 25) n = short;
  }
  if (!/flat rate/i.test(n) && n.length + 13 <= 60) n += ' — Flat Rate';
  if (n.length > 65) n = n.slice(0, 65).replace(/\s+\S*$/, '').replace(/[ —,]+$/, '');
  return n;
}
const META_CTA = ' Flat rate quote in writing, guaranteed. Free estimate: (540) 422-2153.';
function deriveMeta(key, name, desc, title, forcePrefix) {
  let d = String(desc || '').replace(/\s+/g, ' ').trim();
  // first sentence (avoid Jr./St. splits)
  let parts = d.split(/(?<=[.!])\s+(?=[A-Z0-9])/);
  let base = parts[0] || d;
  if (base.length < 55 && parts[1]) base += ' ' + parts[1];
  base = base.replace(/\s*—?\s*flat rate in writing, guaranteed,? call \(540\) 422-2153\.?$/i, '')
             .replace(/\s*call \(540\) 422-2153\.?$/i, '')
             .replace(/\(540\) 422-2153/g, '').replace(/\s+/g, ' ').trim();
  if (!/[.!]$/.test(base)) base += '.';
  const core = title.replace(/ — Flat Rate$/, '');
  const place = core.match(/ in ([A-Z][A-Za-z .'-]+ (?:VA|WV|MD|PA|DC|NC|DE|NJ|NY|FL|TX|CA|NV))$/);
  const needPrefix = forcePrefix || (place && !base.toLowerCase().includes(place[1].toLowerCase().replace(/,/, '')))
    || base.length < 45;
  if (needPrefix) base = core + ': ' + base.charAt(0).toLowerCase() + base.slice(1);
  let out = base + META_CTA;
  if (out.length > 160) {
    const budget = 160 - META_CTA.length;
    let b = base.slice(0, budget);
    // prefer clause boundary in last 40 chars
    const cut = Math.max(b.lastIndexOf(' — '), b.lastIndexOf(', '), b.lastIndexOf('; '));
    if (cut > budget - 45) b = b.slice(0, cut);
    else b = b.replace(/\s+\S*$/, '');
    for (let i = 0; i < 4; i++) b = b.replace(/\s+(in|on|at|from|to|for|with|and|or|the|a|an|of|by|our|your|into|over|per)$/i, '');
    b = b.replace(/[ ,;:—-]+$/, '') + '.';
    out = b + META_CTA;
  }
  if (out.length < 120) {
    const extra = ' Own crews since 2010, any size project or volume.';
    if (out.length + extra.length <= 160) out += extra;
    else if (out.length + 23 <= 160) out += ' Own crews since 2010.';
  }
  return out;
}



// Head-data contamination guard (2026-12-31, Henry Jacksonville lock):
// a pageMeta desc carrying another page's base-template name or the
// wrong-branch rating template must never bake into head-data again.
// Proven class: "Pallet Restacking Kansas City MO" + 4.7/5 stamped on
// 699 other entries. Fail the bake loudly instead.
function assertNoContamination(slug, name, desc) {
  const d = String(desc || '');
  if (slug !== 'pallet-restacking-kansas-city-mo' &&
      d.includes('Pallet Restacking Kansas City MO'))
    throw new Error('head-data contamination: ' + slug +
      ' desc carries base-template name Pallet Restacking Kansas City MO');
  if (!slug.includes('martinsburg') &&
      /^Dedicated .+ — proudly serving since 2010, 4\.7\/5/.test(d))
    throw new Error('head-data contamination: ' + slug +
      ' desc carries wrong-branch rating template 4.7/5');
  if (/performs on site/i.test(d))
    throw new Error('head-data contamination: ' + slug +
      ' desc carries weak feeder wording performs on site');
}

const registry = JSON.parse(fs.readFileSync(path.join(HOME_DIR, 'workspace/the-flat-rate-machine/data/pages.json'), 'utf8')).pages;
const slugFile = JSON.parse(fs.readFileSync(path.join(ROOT, 'work/slug-file-map.json'), 'utf8'));
const metaByUrl = {};
for (const [k, m] of Object.entries(pageMeta)) metaByUrl[m.canonical] = { key: k, meta: m };

const DEFAULT_IMG = 'https://theflatratemovers.com/assets/img-02-0b80bbb82653.jpg';
const assets = new Set(fs.readdirSync(path.join(PUB, 'assets')));

const head = {};
const seenMeta = new Set();
const seenTitle = new Set();
const report = { pages: [], imgFallbacks: [], problems: [] };
for (const p of registry) {
  const rec = metaByUrl[p.url];
  if (!rec) { report.problems.push(p.slug + ': no pageMeta for ' + p.url); continue; }
  const { key, meta } = rec;
  const { ld, canonical } = runSetPageLD(key);
  let ldObj = null;
  try { ldObj = JSON.parse(ld); } catch (e) { report.problems.push(p.slug + ': pageLd does not parse: ' + e.message); }
  if (canonical !== p.url) report.problems.push(p.slug + ': setPageLD canonical ' + canonical + ' != registry ' + p.url);
  assertNoContamination(p.slug, meta.name, meta.desc);
  const title = deriveTitle(key, meta.name);
  let metaDesc = deriveMeta(key, meta.name, meta.desc, title);
  if (seenMeta.has(metaDesc.toLowerCase())) metaDesc = deriveMeta(key, meta.name, meta.desc, title, true);
  seenMeta.add(metaDesc.toLowerCase());
  let img = DEFAULT_IMG, imgSwapped = false;
  if (meta.img) {
    const fname = meta.img.split('/').pop();
    if (assets.has(fname)) { img = 'https://theflatratemovers.com/' + meta.img; imgSwapped = img !== DEFAULT_IMG; }
    else report.imgFallbacks.push(p.slug + ': meta.img ' + meta.img + ' not in assets/ — default kept');
  }
  const jf = slugFile[p.slug];
  if (!jf) { report.problems.push(p.slug + ': no per-page JSON file in map'); continue; }
  const jfPath = path.join(PUB, jf);
  const jfText = fs.readFileSync(jfPath, 'utf8');
  try { JSON.parse(jfText); } catch (e) { report.problems.push(p.slug + ': per-page JSON does not parse: ' + e.message); }
  if (/<\/script/i.test(jfText)) report.problems.push(p.slug + ': per-page JSON contains </script — cannot embed');
  const urlPath = new URL(p.url).pathname; // '/x/' or '/'
  const mapKey = urlPath === '/' ? '/' : urlPath.replace(/\/$/, '');
  head[mapKey] = {
    slug: p.slug, key, t: title, d: metaDesc, s: meta.desc, c: p.url,
    og: meta.article ? 'article' : 'website',
    img, imgSwapped, ld, jf,
  };
  report.pages.push({ slug: p.slug, key, path: mapKey, jf, ldBytes: ld.length, jfBytes: jfText.length, imgSwapped });
}
report.count = Object.keys(head).length;
{ const ts = Object.values(head).map(e => e.t), ds = Object.values(head).map(e => e.d);
  const bad = [];
  if (new Set(ts.map(x => x.toLowerCase())).size !== ts.length) bad.push('duplicate titles');
  if (new Set(ds.map(x => x.toLowerCase())).size !== ds.length) bad.push('duplicate metas');
  for (const e of Object.values(head)) {
    if (e.t.length > 65) bad.push(e.slug + ' title ' + e.t.length);
    if (e.d.length < 120 || e.d.length > 160) bad.push(e.slug + ' meta ' + e.d.length);
    for (const term of ['(540) 422-2153', 'flat rate', 'free estimate', 'guaranteed'])
      if (!e.d.toLowerCase().includes(term)) bad.push(e.slug + ' meta missing ' + term);
  }
  if (bad.length) { console.log('TITLE/META GATE FAIL', bad.slice(0, 20)); process.exit(1); }
  console.log('title/meta gate PASS', ts.length, 'titles unique, metas 120-160 phone/flat-rate/free-estimate/guaranteed'); }
fs.writeFileSync(path.join(ROOT, 'work/head-report.json'), JSON.stringify(report, null, 1));
const out = '// GENERATED by out/batch-dataset-discoverability/tools/gen-head-data.js — do not hand-edit.\n' +
  '// Source of truth: pageMeta + setPageLD() in public/index.html, data/pages.json,\n' +
  '// and each page\'s published per-page JSON. Regenerate after any of those change.\n' +
  'export const HEAD = ' + JSON.stringify(head, null, 1) + ';\n';
fs.writeFileSync(path.join(ROOT, 'files/head-data.js'), out);
console.log('head entries:', report.count, '| problems:', report.problems.length, '| img fallbacks:', report.imgFallbacks.length);
for (const x of report.problems) console.log('  PROBLEM:', x);
for (const x of report.imgFallbacks) console.log('  IMG:', x);
