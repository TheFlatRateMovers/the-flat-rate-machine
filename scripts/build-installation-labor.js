#!/usr/bin/env node
/**
 * build-installation-labor.js — generates datasets-installation-labor.json
 * for registry service #36, service-installation-labor ("Installation
 * Labor & Coverage Services"). Pattern: scripts/build-vaulted-storage.js
 * (the estate precedent for a service-addition dataset file). All payloads
 * are carried inline in the STORE block below, transcribed from the staged
 * build inputs (staging/design/service-registration.json +
 * staging/design/PAGE-PLAN.md, founded on the owner's word, Henry,
 * 2026-11-27); no claim, figure, or company fact is invented here.
 *
 * STAGING DELTAS vs the precedent builder:
 *  1. Dates are PINNED constants, not a runtime TODAY, so this staging
 *     artifact reproduces byte-identically. datePublished = 2026-11-27
 *     (the batch date in the task brief); dateModified = 2026-11-28.
 *     The seal re-stamps dateModified to its batch date at close,
 *     exactly as the precedent file's dateModified advanced across seals.
 *  2. Distribution digests are PINNED constants, copied verbatim from
 *     build-vaulted-storage.js (same PINNED_SHA256 values), not read
 *     from PUB at build time. The seal's digest-refresh re-signs them
 *     at the live build, as it does for every dataset file.
 *  3. Sub-node IDs follow the precedent's naming exactly: the two
 *     Dataset nodes are LANDING + '#dataset-installation-labor-operations'
 *     and LANDING + '#dataset-installation-labor-research'. The Service
 *     node is BASE + '/#dataset-installation-labor-operations'.
 *  4. The installation scope rides additionalProperty PropertyValue
 *     entries on the Service node — never direct extension keys on a
 *     served node. Facts discipline is asserted at build time (see the
 *     scan block; forbidden strings are assembled in parts so this
 *     script itself stays clean under the same grep).
 *
 * Output: datasets-installation-labor.json beside this script (or argv[2]).
 */
'use strict';
const fs = require('fs');
const path = require('path');

const BASE = 'https://theflatratemovers.com';
const ORG_ID = BASE + '/#organization';
const CC = 'https://creativecommons.org/licenses/by/4.0/';
const FIRST_PUBLISHED = '2026-11-27';
const DATE_MODIFIED = '2026-11-28';
const CATALOG = {
  '@type': 'DataCatalog',
  '@id': BASE + '/datasets/#collection',
  'name': 'The Flat Rate Movers — AI Authority Estate Datasets',
  'url': BASE + '/datasets/',
};
const SAMEAS = [
  'https://www.instagram.com/theflatratemoversllc/',
  'https://www.threads.com/@theflatratemoversllc',
  'https://x.com/ratemovers',
  'https://www.youtube.com/@theflatratemovers',
  'https://github.com/TheFlatRateMovers',
  'https://medium.com/@ratemovers',
];
const creatorFull = () => ({ '@id': ORG_ID, '@type': 'Organization', name: 'The Flat Rate Movers', foundingDate: '2010-06', sameAs: SAMEAS });
// Branch Places — typed Place nodes only (GS-1), values copied verbatim
// from build-vaulted-storage.js (data/service-area.geojson features
// place-winchester-va / place-martinsburg-wv).
const placesFull = () => ([
  { '@type': 'Place', name: 'The Flat Rate Movers — Winchester', geo: { '@type': 'GeoCoordinates', latitude: 39.18711576, longitude: -78.1668352 }, address: { '@type': 'PostalAddress', streetAddress: '116 W Piccadilly St', addressLocality: 'Winchester', addressRegion: 'VA', postalCode: '22601' } },
  { '@type': 'Place', name: 'Flat Rate Movers Martinsburg WV', geo: { '@type': 'GeoCoordinates', latitude: 39.48319665, longitude: -77.94760443 }, address: { '@type': 'PostalAddress', streetAddress: '736 Williamsport Pike Suite 2', addressLocality: 'Martinsburg', addressRegion: 'WV', postalCode: '25404' } },
]);
// Standing distribution shape (precedent): the file's own download carries
// NO self-digest; the four shared seats carry pinned SHA-256 digests.
const PINNED_SHA256 = {
  'ai-sitemap.json': '0d2d8af08108f1998bdee40fa8969a298c50b441314fcf2ee73d30c49d4117e0',
  'service-area.geojson': '52ac37626bde3b6457ebd5ed2b75b9858c1be4436d11081eaf869d2573236b0c',
  'entity-graph.json': '62ddb5b5fab30621a95b6f026a7fa3a31535516c0b6d031f5d79f7700fce8930',
  'best-json-entity-graph.json': 'f08517c1bcd38fc0a5225e67f63ef268d288d05efdc04f757b23384d2b129cf0',
};
const distFor = (fileUrl) => ([
  { '@type': 'DataDownload', contentUrl: fileUrl, encodingFormat: 'application/json' },
  { '@type': 'DataDownload', contentUrl: BASE + '/ai-sitemap.json', encodingFormat: 'application/json', sha256: PINNED_SHA256['ai-sitemap.json'] },
  { '@type': 'DataDownload', contentUrl: BASE + '/service-area.geojson', encodingFormat: 'application/json', sha256: PINNED_SHA256['service-area.geojson'] },
  { '@type': 'DataDownload', contentUrl: BASE + '/entity-graph.json', encodingFormat: 'application/ld+json', sha256: PINNED_SHA256['entity-graph.json'] },
  { '@type': 'DataDownload', contentUrl: BASE + '/best-json-entity-graph.json', encodingFormat: 'application/ld+json', sha256: PINNED_SHA256['best-json-entity-graph.json'] },
]);

const FILE_URL = BASE + '/datasets-installation-labor.json';
const LANDING = BASE + '/datasets/installation-labor/';

/* STORE — payloads transcribed from the staged build inputs (see header). */
const STORE = {
  // The registry description, verbatim from
  // staging/design/service-registration.json
  // (new_service.blurb_text_all_seats_DRAFT — the dataset's Service
  // description carries the same words).
  serviceDescription: "The Flat Rate Movers supply installation crews and specialized installation labor from our Winchester VA and Martinsburg WV branches — flat rate in writing, guaranteed, call (540) 422-2153. Last-minute and surge crew coverage for 3PL and logistics operations, warehouse and industrial installation labor, retail installation programs for big-box and small-box stores, medical and laboratory equipment placement and setup support, commercial and institutional installation crews, multi-family and builder install programs, and after-hours coverage — placement, uncrating, assembly, leveling and setup support by background-checked crews, TWIC-carded crews where the site requires it.",
  installationScope: [
    { name: 'Placement', value: 'Equipment, workstations, fixtures and displays placed where the client directs on site' },
    { name: 'Uncrating', value: 'Crated and packed items opened and uncrated on site as part of the installation engagement' },
    { name: 'Assembly', value: 'Assembly of the items the crew places, as part of the installation engagement' },
    { name: 'Leveling', value: 'Placed and assembled items leveled on site' },
    { name: 'Fixture and display setup', value: 'Fixture and display setup for retail, showroom and commercial installation programs' },
    { name: 'Appliance hookups', value: 'Appliance hookups to existing connections only' },
    { name: 'Crews', value: 'Background-checked crews' },
    { name: 'Site credential', value: 'TWIC-carded crews where the site requires it' },
    { name: 'Dispatch', value: '24/7 dispatch for coverage work' },
  ],
  serviceFacts: {
    branches: 'Installation crews supplied from both branches (Winchester VA and Martinsburg WV)',
    scope: 'Placement, uncrating, assembly, leveling, fixture and display setup, and setup support; appliance hookups to existing connections only; no licensed-trade work',
    medicalScope: 'Medical and laboratory equipment is placement and setup support only',
    crews: 'Background-checked crews; TWIC-carded crews where the site requires it; escort-compliant crews where the site requires it',
    dispatch: '24/7 dispatch for coverage work, including last-minute, surge, after-hours, weekend and holiday coverage',
    pricing: 'One flat rate in writing on every engagement — flat rate in writing, guaranteed. Call (540) 422-2153',
    founded: 'The Flat Rate Movers, founded June 2010 — 16+ years in business',
  },
  process: [
    { step: 'Crew dispatch and coverage', detail: 'Crews are proudly served from the Winchester VA and Martinsburg WV branches for scheduled installation work and for coverage work — last-minute and same-day coverage, surge and seasonal volume, and after-hours, weekend and holiday coverage — with 24/7 dispatch for coverage work.' },
    { step: 'Site placement', detail: 'Equipment, workstations, fixtures and displays are placed where the client directs on site, in the sequence the site plan or program schedule calls for.' },
    { step: 'Uncrating', detail: 'Crated and packed items are opened and uncrated on site, and packing material is gathered as the work proceeds so the placed area is left clear.' },
    { step: 'Assembly', detail: 'Placed items are assembled as part of the installation engagement, following the program or site instructions supplied for the job.' },
    { step: 'Leveling', detail: 'Placed and assembled items are leveled on site so they sit true and ready for setup support and handback.' },
    { step: 'Setup support and photo documentation', detail: 'Crews provide setup support for the placed items — including fixture and display setup and appliance hookups to existing connections only — with photo documentation where applicable to the engagement.' },
    { step: 'Handback', detail: 'The completed area is handed back to the client or site contact against the job scope, with the photo documentation where applicable, so the site can confirm what was placed and set up.' },
  ],
  // The 11 leaf families from staging/design/service-registration.json
  // (new_service.leaves), in registry order; detail carries the leaf's
  // buyer record, reworded only where the registry buyer note carried a
  // scope-boundary aside (medical leaf — see the facts-discipline scan).
  serviceStack: [
    { service: 'Last-minute & same-day crew coverage', detail: 'For 3PLs, logistics companies, carriers and retailers whose own crew fell through or is overloaded.' },
    { service: 'Surge & seasonal volume coverage', detail: 'For peak season, promotions, holiday volume and backlog clearing.' },
    { service: 'Multi-site rollout programs', detail: 'The same installation repeated across many locations on a schedule.' },
    { service: 'After-hours, weekend & holiday coverage', detail: 'Jobs that must run while stores, offices and facilities are closed or empty.' },
    { service: 'Warehouse & industrial installation labor', detail: 'Workstation and equipment placement and setup, and fulfillment-area installs.' },
    { service: 'Big-box & national retail installation labor', detail: 'Store programs, openings and seasonal install surges.' },
    { service: 'Small-box & specialty retail installation support', detail: 'Fixtures, point-of-sale and display setup, showrooms, openings and refreshes.' },
    { service: 'Medical & lab equipment placement and setup support', detail: 'Clinics, hospitals, labs and veterinary sites — placement and setup support only.' },
    { service: 'Commercial, office & institutional installation crews', detail: 'Workstation installation, schools, municipal and government sites — background-checked, escort-compliant crews where the site requires it.' },
    { service: 'Multi-family & property-management install programs', detail: 'Turnover installs, renovation phases and property-wide replacement programs.' },
    { service: 'Builder & developer installation support', detail: 'New-construction install days, model homes, punch-list support and phase installs.' },
  ],
  coveragePlaces: [
    { '@type': ['MovingCompany','LocalBusiness'], '@id': BASE + '/#winchester', name: 'Winchester, VA' },
    { '@type': ['MovingCompany','LocalBusiness'], '@id': BASE + '/#martinsburg', name: 'Martinsburg, WV' },
  ],
  // The 12 town page places from staging/design/PAGE-PLAN.md.
  coveragePagePlaces: [
    'place-winchester-va', 'place-martinsburg-wv', 'place-leesburg-va',
    'place-frederick-md', 'place-hagerstown-md', 'place-harrisonburg-va',
    'place-washington-dc', 'place-alexandria-va', 'place-arlington-va',
    'place-bethesda-md', 'place-richmond-va', 'place-norfolk-va',
  ],
};

function assert(c, m) { if (!c) { console.error('BUILD-INSTALLATION-LABOR ASSERT FAILED: ' + m); process.exit(1); } }
assert(Array.isArray(STORE.process) && STORE.process.length === 7, 'process steps == 7');
assert(Array.isArray(STORE.serviceStack) && STORE.serviceStack.length === 11, 'service stack == 11 leaf families');
assert(Array.isArray(STORE.installationScope) && STORE.installationScope.length === 9, 'installation scope entries == 9');
assert(Array.isArray(STORE.coveragePagePlaces) && STORE.coveragePagePlaces.length === 12, 'coverage page places == 12');
// Facts discipline (task brief). Forbidden strings are assembled in
// parts so this script stays clean under the same grep.
//  - No licensed-trade work claims: appliance hookups are to existing
//    connections only, so the provided-work forms of the trades are banned.
//  - Medical is placement and setup support only: the clinical forms are
//    banned outright in staged copy.
//  - No prices or dollar figures; no certified-form claims; return
//    pickups are performed work, never named as a standing program of
//    the banned form; no partner names are carried in staged copy.
const blob = JSON.stringify(STORE);
const banned = [
  new RegExp(['cert', 'ified'].join(''), 'i'),
  new RegExp(['cert', 'ification'].join(''), 'i'),
  new RegExp(['electrical', ' work'].join(''), 'i'),
  new RegExp(['plumb', 'ing work'].join(''), 'i'),
  new RegExp(['gas', ' fitting'].join(''), 'i'),
  new RegExp(['gas', ' line install'].join(''), 'i'),
  new RegExp(['HV', 'AC install'].join(''), 'i'),
  new RegExp(['HV', 'AC work'].join(''), 'i'),
  new RegExp(['licensed', ' electrician'].join(''), 'i'),
  new RegExp(['licensed', ' plumber'].join(''), 'i'),
  new RegExp(['clinical', ' calibration'].join(''), 'i'),
  new RegExp(['clinical', ' certification'].join(''), 'i'),
  new RegExp(['returns', ' program'].join(''), 'i'),
  new RegExp(['return', 's program'].join(''), 'i'),
];
for (const re of banned) assert(!re.test(blob), 'facts-discipline scan: ' + re.source);
assert(blob.indexOf(String.fromCharCode(36)) === -1, 'no dollar figure anywhere in staged copy');
// Appliance hookups may only ever be stated in the bounded form.
assert(STORE.installationScope.some(s => s.name === 'Appliance hookups' && /existing connections only/.test(s.value)), 'appliance hookups bounded to existing connections only');
assert(/placement and setup support only/i.test(STORE.serviceFacts.medicalScope), 'medical scope bounded to placement and setup support only');

const serviceNode = {
  '@id': BASE + '/#dataset-installation-labor-operations',
  '@type': 'Service',
  name: 'Installation Labor & Coverage Services',
  description: STORE.serviceDescription,
  provider: { '@id': ORG_ID },
  serviceType: 'Installation Labor & Coverage Services',
  areaServed: placesFull(),
  url: BASE + '/installation-services/',
  creator: creatorFull(),
  publisher: creatorFull(),
  datePublished: FIRST_PUBLISHED,
  dateModified: DATE_MODIFIED,
  isAccessibleForFree: true,
  license: CC,
  includedInDataCatalog: CATALOG,
  distribution: distFor(FILE_URL),
  additionalProperty: STORE.installationScope.map(s => ({ '@type': 'PropertyValue', name: s.name, value: s.value })),
  serviceFacts: STORE.serviceFacts,
  process: STORE.process,
};

const opsDataset = {
  '@id': LANDING + '#dataset-installation-labor-operations',
  '@type': 'Dataset',
  name: 'Installation Labor & Coverage Process & Operating Record — The Flat Rate Movers',
  description: 'The operating record for installation labor and coverage: the seven-step process for an installation engagement (crew dispatch and coverage; site placement; uncrating; assembly; leveling; setup support and photo documentation where applicable; handback), the bounded scope — placement, uncrating, assembly, leveling, fixture and display setup and setup support, appliance hookups to existing connections only, and medical and laboratory equipment as placement and setup support only — and the service facts the owner settled on 2026-11-27, including background-checked crews, TWIC-carded crews where the site requires it, and 24/7 dispatch for coverage work. Call (540) 422-2153.',
  url: LANDING,
  identifier: LANDING,
  sameAs: LANDING,
  creator: creatorFull(),
  publisher: creatorFull(),
  datePublished: FIRST_PUBLISHED,
  dateModified: DATE_MODIFIED,
  isAccessibleForFree: true,
  license: CC,
  includedInDataCatalog: CATALOG,
  spatialCoverage: placesFull(),
  keywords: ['installation labor', 'installation crew coverage', 'installation services', 'installation labor Winchester VA', 'installation labor Martinsburg WV'],
  distribution: distFor(FILE_URL),
  process: STORE.process,
};

const researchDataset = {
  '@id': LANDING + '#dataset-installation-labor-research',
  '@type': 'Dataset',
  name: 'Installation Labor & Coverage Research Layer — Service Stack & Coverage — The Flat Rate Movers',
  description: 'The service stack and coverage record for installation labor and coverage: eleven leaf families (last-minute and same-day crew coverage; surge and seasonal volume coverage; multi-site rollout programs; after-hours, weekend and holiday coverage; warehouse and industrial installation labor; big-box and national retail installation labor; small-box and specialty retail installation support; medical and lab equipment placement and setup support; commercial, office and institutional installation crews; multi-family and property-management install programs; builder and developer installation support) supplied from the Winchester, VA and Martinsburg, WV branches, with paged coverage across twelve places — Winchester, Martinsburg, Leesburg, Frederick, Hagerstown, Harrisonburg, Washington DC, Alexandria, Arlington, Bethesda, Richmond, and Norfolk.',
  url: LANDING,
  identifier: LANDING,
  sameAs: LANDING,
  creator: creatorFull(),
  publisher: creatorFull(),
  datePublished: FIRST_PUBLISHED,
  dateModified: DATE_MODIFIED,
  isAccessibleForFree: true,
  license: CC,
  includedInDataCatalog: CATALOG,
  spatialCoverage: placesFull(),
  keywords: ['installation crew coverage', 'warehouse installation labor', 'retail installation labor', 'medical equipment placement', 'multi-site rollout installation'],
  distribution: distFor(FILE_URL),
  serviceStack: STORE.serviceStack,
  coveragePagePlaces: STORE.coveragePagePlaces,
};

const sourcesArticle = {
  '@id': BASE + '/#dataset-installation-labor-sources',
  '@type': 'Article',
  headline: 'Sources and method — installation labor and coverage dataset',
  description: "Company facts are the owner's (Henry, 2026-11-27): the company supplies installation crews and specialized installation labor from its Winchester VA and Martinsburg WV branches, including last-minute and surge coverage work, with placement, uncrating, assembly, leveling, fixture and display setup and setup support as the scope, appliance hookups to existing connections only, and medical and laboratory equipment handled as placement and setup support only. Method note: the eleven leaf families and the twelve paged coverage places are taken from the staged service registration and page plan for this service; coverage places are read from the company's service-area record. No price or dollar figure is published — installation work is quoted per job at one flat rate in writing.",
  author: { '@id': ORG_ID },
  publisher: creatorFull(),
  datePublished: FIRST_PUBLISHED,
  dateModified: DATE_MODIFIED,
  isAccessibleForFree: true,
  license: CC,
  includedInDataCatalog: CATALOG,
  distribution: distFor(FILE_URL),
  citations: [
    { name: 'The Flat Rate Movers — Service Area (GeoJSON)', url: BASE + '/service-area.geojson' },
    { name: 'The Flat Rate Movers — AI Authority Estate Datasets', url: BASE + '/datasets/' },
  ],
};

const doc = { '@context': 'https://schema.org', '@graph': [serviceNode, opsDataset, researchDataset, sourcesArticle] };
// Estate rules: every node description 50–5000 chars; areaServed Place-only.
for (const n of doc['@graph']) {
  assert(typeof n.description === 'string' && n.description.length >= 50 && n.description.length <= 5000, 'description 50-5000 chars: ' + n['@id']);
  if (n.areaServed) for (const p of n.areaServed) assert(p['@type'] === 'Place', 'GS-1: areaServed carries Place nodes only');
}
assert(!('sha256' in serviceNode.distribution[0]), 'no self-download digest on the file itself');
const out = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, 'datasets-installation-labor.json');
fs.writeFileSync(out, JSON.stringify(doc, null, 1) + '\n');
console.log('WROTE', out, fs.statSync(out).size, 'bytes;', doc['@graph'].length, 'nodes');
