#!/usr/bin/env node
/**
 * build-decommissioning.js — generates datasets-decommissioning.json for
 * registry service #38, service-decommissioning ("Decommissioning
 * Services"). Pattern: scripts/build-installation-labor.js (the estate
 * precedent for a service-addition dataset file). All payloads are
 * carried inline in the STORE block below, transcribed from the staged
 * build inputs (out/decom-build-2026-11-28/service-registration.json +
 * BATCH-RECORD.md settled facts, founded on the owner's word, Henry,
 * 2026-11-28); no claim, figure, or company fact is invented here.
 *
 * Dates are PINNED constants (datePublished = dateModified =
 * 2026-12-08, the batch date); the seal re-stamps dateModified at
 * close. Distribution digests are PINNED constants copied verbatim
 * from build-installation-labor.js; the seal's digest-refresh
 * re-signs them at the live build.
 *
 * Output: datasets-decommissioning.json beside this script (or argv[2]).
 */
'use strict';
const fs = require('fs');
const path = require('path');

const BASE = 'https://theflatratemovers.com';
const ORG_ID = BASE + '/#organization';
const CC = 'https://creativecommons.org/licenses/by/4.0/';
const FIRST_PUBLISHED = '2026-12-08';
const DATE_MODIFIED = '2026-12-08';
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
const placesFull = () => ([
  { '@type': 'Place', name: 'The Flat Rate Movers — Winchester', geo: { '@type': 'GeoCoordinates', latitude: 39.18711576, longitude: -78.1668352 }, address: { '@type': 'PostalAddress', streetAddress: '116 W Piccadilly St', addressLocality: 'Winchester', addressRegion: 'VA', postalCode: '22601' } },
  { '@type': 'Place', name: 'Flat Rate Movers Martinsburg WV', geo: { '@type': 'GeoCoordinates', latitude: 39.48319665, longitude: -77.94760443 }, address: { '@type': 'PostalAddress', streetAddress: '736 Williamsport Pike Suite 2', addressLocality: 'Martinsburg', addressRegion: 'WV', postalCode: '25404' } },
]);
const PINNED_SHA256 = {
  'ai-sitemap.json': '0d2d8af08108f1998bdee40fa8969a298c50b441314fcf2ee73d30c49d4117e0',
  'service-area.geojson': '52ac37626bde3b6457ebd5ed2b75b9858c1be4436d11081eaf869d2573236b0c',
  'entity-graph.json': '62ddb5b5fab30621a95b6f026a7fa3a31535516c0b6f026a7fa3a31535516c0b6d031f5d79f7700fce8930',
  'best-json-entity-graph.json': 'f08517c1bcd38fc0a5225e67f63ef268d288d05efdc04f757b23384d2b129cf0',
};
const distFor = (fileUrl) => ([
  { '@type': 'DataDownload', contentUrl: fileUrl, encodingFormat: 'application/json' },
  { '@type': 'DataDownload', contentUrl: BASE + '/ai-sitemap.json', encodingFormat: 'application/json', sha256: PINNED_SHA256['ai-sitemap.json'] },
  { '@type': 'DataDownload', contentUrl: BASE + '/service-area.geojson', encodingFormat: 'application/json', sha256: PINNED_SHA256['service-area.geojson'] },
  { '@type': 'DataDownload', contentUrl: BASE + '/entity-graph.json', encodingFormat: 'application/ld+json', sha256: PINNED_SHA256['entity-graph.json'] },
  { '@type': 'DataDownload', contentUrl: BASE + '/best-json-entity-graph.json', encodingFormat: 'application/ld+json', sha256: PINNED_SHA256['best-json-entity-graph.json'] },
]);

const FILE_URL = BASE + '/datasets-decommissioning.json';
const LANDING = BASE + '/datasets/decommissioning/';

/* STORE — payloads transcribed from the staged build inputs (see header). */
const STORE = {
  // The registry description, verbatim from
  // out/decom-build-2026-11-28/service-registration.json
  // (new_service.blurb_text_all_seats_DRAFT).
  serviceDescription: "The Flat Rate Movers provides decommissioning services from our Winchester VA and Martinsburg WV branches — call (540) 422-2153. We decommission offices, warehouses, distribution centers and data centers as one engagement: removal, teardown, transport and landlord handback under one flat rate in writing, guaranteed. Our crews remove furniture, workstations, racking, servers and cabling. We patch anchor holes in the slab. We leave the space broom-clean and ready for the landlord. Every quote is one flat rate in writing before work starts.",
  decomScope: [
    { name: 'Office decommissioning', value: 'The full engagement: furniture and workstation removal, coordination, transport and broom-clean landlord handback for offices ending a lease, closing or refreshing' },
    { name: 'Furniture and workstation removal', value: 'Workstations, furniture, files and equipment removed ahead of a move, closure or refresh' },
    { name: 'IT and equipment removal coordination', value: 'IT and equipment removal coordinated as part of the engagement; disposition runs through the engaged certified ITAD partner' },
    { name: 'Liquidation and value-recovery coordination', value: 'Liquidation and value recovery coordinated for assets with resale value; the company never buys the client\u2019s assets' },
    { name: 'Landlord handback', value: 'Broom-clean, landlord-ready handback — make-good, white-box surrender condition, ready for the landlord\u2019s dilapidations inspection' },
    { name: 'Anchor removal and slab patch', value: 'Anchor holes and slab damage from racking or fixtures removed and patched by our own crews — no separate masonry trade' },
    { name: 'Distribution center and warehouse decommissioning', value: 'Racking teardown and removal, transport and handback for warehouses and distribution centers closing, consolidating or handing back' },
    { name: 'Racking teardown and removal', value: 'Pallet racking and shelving torn down, removed and transported' },
    { name: 'Used-rack buyback credit', value: 'Sound used racking earns a buyback credit as a line item on the engagement — a credit on the quote, never a cash-purchase promise' },
    { name: 'Data center decommissioning', value: 'The physical layer: de-racking, server and cabinet removal, cable and tray removal, and white-space handback' },
    { name: 'De-racking and server removal', value: 'Servers and cabinets de-racked and removed by background-checked, escort-compliant crews' },
    { name: 'Cable and tray removal', value: 'Cable and tray pulled and removed after de-racking' },
    { name: 'Decommissioning labor and crews', value: 'Decommissioning workforce for hire — labor, crews, staffing and manpower for facilities teams, landlords and property managers' },
    { name: 'After-hours and weekend coverage', value: 'Decommissioning worked nights, weekends and in phased shutdown windows where the site can only be worked then' },
    { name: 'Removed-asset hauling and disposal routing', value: 'Transport of removed assets plus recycling and disposal routing as part of the engagement' },
    { name: 'Crews', value: 'Background-checked, escort-compliant crews' },
    { name: 'Site credential', value: 'TWIC-carded crews where the site requires it' },
  ],
  serviceFacts: {
    branches: 'Decommissioning crews provided from both branches (Winchester VA and Martinsburg WV)',
    engagement: 'One engagement per site: removal, teardown, transport and landlord handback under one flat rate in writing',
    office: 'Office decommissioning includes liquidation and value-recovery coordination; the company never buys the client\u2019s furniture or assets',
    warehouse: 'Used-rack buyback is a credit as a line item on the engagement, never a cash-purchase promise; anchor removal and slab patch are performed by our own crews',
    dataCenter: 'Data center work is the physical layer — de-racking, server and cabinet removal, cable and tray removal, handback; asset disposition runs through the engaged certified ITAD partner, whose certificates they are',
    scopeBoundary: 'No licensed-trade work is performed as the company\u2019s own work',
    crews: 'Background-checked, escort-compliant crews; TWIC-carded crews where the site requires it',
    pricing: 'One flat rate in writing on every engagement, guaranteed. Call (540) 422-2153',
    founded: 'The Flat Rate Movers, founded June 2010 — 16+ years in business',
  },
  process: [
    { step: 'Survey and flat-rate quote', detail: 'The site is walked and scoped — contents, racking, equipment, access windows and the handback condition the lease requires — and quoted at one flat rate in writing, guaranteed, before work starts.' },
    { step: 'Phased plan', detail: 'The work is sequenced around the site: phased shutdowns, occupied-building constraints, and night or weekend windows where the site can only be worked then.' },
    { step: 'Removal', detail: 'Furniture, workstations, files, racking, servers, cabinets and cabling are removed by our background-checked crews in the planned sequence.' },
    { step: 'Teardown', detail: 'Pallet racking and shelving are torn down; floor anchors are pulled as the teardown proceeds.' },
    { step: 'Coordination', detail: 'Assets with resale value are routed through liquidation and value-recovery coordination — the company coordinates and never buys them; IT disposition is coordinated through the engaged certified ITAD partner.' },
    { step: 'Transport and routing', detail: 'Removed assets are hauled out in the same engagement, with recycling and disposal routing for what has no further use.' },
    { step: 'Handback', detail: 'Anchor holes are patched in the slab, the space is left broom-clean, and the site is handed back in surrender condition, ready for the landlord\u2019s inspection.' },
  ],
  // The 16 leaf families from service-registration.json
  // (new_service.leaves), in registry order; detail carries the
  // leaf's buyer record.
  serviceStack: [
    { service: 'Office decommissioning (full engagement)', detail: 'For facilities managers, office managers and lease administrators ending a lease with contents still in the suite.' },
    { service: 'Office furniture and workstation removal', detail: 'For offices removing workstations and furniture ahead of a move, closure or refresh.' },
    { service: 'IT and equipment removal coordination', detail: 'For IT managers and facilities teams removing equipment; disposition through the engaged certified ITAD partner.' },
    { service: 'Liquidation and value-recovery coordination', detail: 'For clients with resale-value furniture and equipment — coordination of liquidation and value recovery; the company never buys the assets.' },
    { service: 'Broom-clean landlord-ready handback', detail: 'For tenants facing make-good, surrender-condition and dilapidations obligations at lease end.' },
    { service: 'Anchor removal and slab patch', detail: 'For tenants and landlords with anchor holes and slab damage from racking or fixtures.' },
    { service: 'Decommissioning labor and crews for hire', detail: 'For facilities teams, landlords and property managers who need a decommissioning workforce — labor, crews, staffing, manpower.' },
    { service: 'After-hours and weekend decommissioning coverage', detail: 'For sites that can only be worked nights, weekends or in phased shutdown windows.' },
    { service: 'Distribution center and warehouse decommissioning', detail: 'For warehouse and distribution center operators closing, consolidating or handing back a facility.' },
    { service: 'Racking teardown and removal', detail: 'For operators removing pallet racking — teardown, removal and transport.' },
    { service: 'Used-rack buyback credit', detail: 'For operators whose sound used racking earns a buyback credit as a line item on the engagement.' },
    { service: 'Warehouse handback', detail: 'For warehouse tenants at lease end — broom-clean, anchors pulled, slab patched.' },
    { service: 'Data center decommissioning', detail: 'For data center operators decommissioning a facility or white space.' },
    { service: 'De-racking and server removal', detail: 'For operators needing de-racking and server and cabinet removal by background-checked, escort-compliant crews.' },
    { service: 'Cable and tray removal', detail: 'For operators removing cable and tray after de-racking.' },
    { service: 'Removed-asset hauling and disposal routing', detail: 'For any decommissioning client — transport of removed assets plus recycling and disposal routing.' },
  ],
  coveragePlaces: [
    { '@type': ['MovingCompany','LocalBusiness'], '@id': BASE + '/#winchester', name: 'Winchester, VA' },
    { '@type': ['MovingCompany','LocalBusiness'], '@id': BASE + '/#martinsburg', name: 'Martinsburg, WV' },
  ],
  // The 19 unique places carrying a decommissioning town page
  // (PAGE-PLAN.md: 14 office + 6 warehouse + 7 data-center towns).
  coveragePagePlaces: [
    'place-winchester-va', 'place-martinsburg-wv', 'place-leesburg-va',
    'place-harrisonburg-va', 'place-front-royal-va', 'place-frederick-md',
    'place-hagerstown-md', 'place-staunton-va', 'place-charlottesville-va',
    'place-fredericksburg-va', 'place-manassas-va', 'place-chantilly-va',
    'place-charles-town-wv', 'place-warrenton-va', 'place-ashburn-va',
    'place-sterling-va', 'place-richmond-va', 'place-norfolk-va',
    'place-washington-dc',
  ],
};

function assert(c, m) { if (!c) { console.error('BUILD-DECOMMISSIONING ASSERT FAILED: ' + m); process.exit(1); } }
assert(Array.isArray(STORE.process) && STORE.process.length === 7, 'process steps == 7');
assert(Array.isArray(STORE.serviceStack) && STORE.serviceStack.length === 16, 'service stack == 16 leaf families');
assert(Array.isArray(STORE.coveragePagePlaces) && STORE.coveragePagePlaces.length === 19, 'coverage page places == 19');
// Facts discipline. Forbidden strings are assembled in parts so this
// script stays clean under the same grep.
//  - "certified" may appear ONLY inside the settled partner phrase
//    "certified ITAD partner" (the partner's certificates, never the
//    company's) — strip that phrase, then the word is banned.
//  - No licensed-trade work claims as the company's own work.
//  - No prices or dollar figures; no purchase promise for client
//    assets (buyback is a CREDIT line item only); no returns program.
const blob = JSON.stringify(STORE);
const stripped = blob.split('certified ITAD partner').join('PARTNER');
const banned = [
  new RegExp(['cert', 'ified'].join(''), 'i'),
  new RegExp(['cert', 'ification'].join(''), 'i'),
  new RegExp(['electrical', ' work'].join(''), 'i'),
  new RegExp(['plumb', 'ing work'].join(''), 'i'),
  new RegExp(['gas', ' fitting'].join(''), 'i'),
  new RegExp(['HV', 'AC install'].join(''), 'i'),
  new RegExp(['HV', 'AC work'].join(''), 'i'),
  new RegExp(['licensed', ' electrician'].join(''), 'i'),
  new RegExp(['licensed', ' plumber'].join(''), 'i'),
  new RegExp(['returns', ' program'].join(''), 'i'),
  new RegExp(['we buy', ' your'].join(''), 'i'),
  new RegExp(['cash', ' purchase'].join(''), 'i'),
];
for (const re of banned) assert(!re.test(stripped), 'facts-discipline scan: ' + re.source);
assert(blob.indexOf(String.fromCharCode(36)) === -1, 'no dollar figure anywhere in staged copy');
assert(/never buys the client/.test(STORE.serviceFacts.office), 'liquidation stays coordination — company never buys');
assert(/credit as a line item/.test(STORE.serviceFacts.warehouse), 'buyback stays a credit line item');

const serviceNode = {
  '@id': BASE + '/#dataset-decommissioning-operations',
  '@type': 'Service',
  name: 'Decommissioning Services',
  description: STORE.serviceDescription,
  provider: { '@id': ORG_ID },
  serviceType: 'Decommissioning Services',
  areaServed: placesFull(),
  url: BASE + '/decommissioning/',
  creator: creatorFull(),
  publisher: creatorFull(),
  datePublished: FIRST_PUBLISHED,
  dateModified: DATE_MODIFIED,
  isAccessibleForFree: true,
  license: CC,
  includedInDataCatalog: CATALOG,
  distribution: distFor(FILE_URL),
  additionalProperty: STORE.decomScope.map(s => ({ '@type': 'PropertyValue', name: s.name, value: s.value })),
  serviceFacts: STORE.serviceFacts,
  process: STORE.process,
};

const opsDataset = {
  '@id': LANDING + '#dataset-decommissioning-operations',
  '@type': 'Dataset',
  name: 'Decommissioning Process & Operating Record — The Flat Rate Movers',
  description: 'The operating record for decommissioning services: the seven-step process for a decommissioning engagement (survey and flat-rate quote; phased plan; removal; teardown; coordination; transport and routing; handback), the scope — offices, warehouses, distribution centers and data centers decommissioned as one engagement with removal, teardown, transport and landlord handback — and the service facts the owner settled on 2026-11-28, including liquidation as coordination only, the used-rack buyback credit as a line item, anchor removal and slab patch by our own crews, background-checked escort-compliant crews, and IT disposition through the engaged certified ITAD partner. Call (540) 422-2153.',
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
  keywords: ['decommissioning services', 'office decommissioning', 'warehouse decommissioning', 'distribution center decommissioning', 'data center decommissioning', 'racking teardown', 'lease handback'],
  distribution: distFor(FILE_URL),
  process: STORE.process,
};

const researchDataset = {
  '@id': LANDING + '#dataset-decommissioning-research',
  '@type': 'Dataset',
  name: 'Decommissioning Research Layer — Service Stack & Coverage — The Flat Rate Movers',
  description: 'The service stack and coverage record for decommissioning services: sixteen leaf families (office decommissioning; office furniture and workstation removal; IT and equipment removal coordination; liquidation and value-recovery coordination; broom-clean landlord-ready handback; anchor removal and slab patch; decommissioning labor and crews for hire; after-hours and weekend coverage; distribution center and warehouse decommissioning; racking teardown and removal; used-rack buyback credit; warehouse handback; data center decommissioning; de-racking and server removal; cable and tray removal; removed-asset hauling and disposal routing) provided from the Winchester, VA and Martinsburg, WV branches, with paged coverage across nineteen places — Winchester, Martinsburg, Leesburg, Harrisonburg, Front Royal, Frederick, Hagerstown, Staunton, Charlottesville, Fredericksburg, Manassas, Chantilly, Charles Town, Warrenton, Ashburn, Sterling, Richmond, Norfolk, and Washington DC.',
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
  keywords: ['decommissioning services', 'office closeout', 'warehouse teardown', 'racking teardown', 'data center decommissioning', 'lease handback restoration'],
  distribution: distFor(FILE_URL),
  serviceStack: STORE.serviceStack,
  coveragePagePlaces: STORE.coveragePagePlaces,
};

const sourcesArticle = {
  '@id': BASE + '/#dataset-decommissioning-sources',
  '@type': 'Article',
  headline: 'Sources and method — decommissioning services dataset',
  description: "Company facts are the owner's (Henry, 2026-11-28): the company provides decommissioning services from its Winchester VA and Martinsburg WV branches — offices, warehouses, distribution centers and data centers decommissioned as one engagement (removal, teardown, transport and landlord handback), liquidation and value recovery as coordination only (the company never buys client assets), used-rack buyback as a credit line item, anchor removal and slab patch by its own crews, and data center disposition through the engaged certified ITAD partner. Method note: the sixteen leaf families and the nineteen paged coverage places are taken from the staged service registration and page plan for this service; coverage places are read from the company's service-area record. No price or dollar figure is published — decommissioning work is quoted per job at one flat rate in writing.",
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
for (const n of doc['@graph']) {
  assert(typeof n.description === 'string' && n.description.length >= 50 && n.description.length <= 5000, 'description 50-5000 chars: ' + n['@id']);
  if (n.areaServed) for (const p of n.areaServed) assert(p['@type'] === 'Place', 'GS-1: areaServed carries Place nodes only');
}
assert(!('sha256' in serviceNode.distribution[0]), 'no self-download digest on the file itself');
const out = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, 'datasets-decommissioning.json');
fs.writeFileSync(out, JSON.stringify(doc, null, 1) + '\n');
console.log('WROTE', out, fs.statSync(out).size, 'bytes;', doc['@graph'].length, 'nodes');
