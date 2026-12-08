#!/usr/bin/env node
// Haalt het actuele true-crime-docu-aanbod in Nederland op via de (onofficiële)
// JustWatch GraphQL API en schrijft data/titles.json + data/titles.js.
//
// Gebruik: node scripts/fetch-data.mjs
// Omgevingsvariabelen (optioneel):
//   TC_COUNTRIES landen, komma-gescheiden (standaard NL,GB,US)
//   TC_MAX       max. aantal documentaires om door te lopen (standaard 3000)
//   TC_NEW_DAYS  aantal dagen terug voor "recent toegevoegd" (standaard 45)

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyTrueCrime } from './truecrime.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = join(ROOT, 'data');
const API = 'https://apis.justwatch.com/graphql';
const IMAGES = 'https://images.justwatch.com';
const SITE = 'https://www.justwatch.com';

// Taal per land voor titels/omschrijvingen.
const LANGUAGES = { NL: 'nl', GB: 'en', US: 'en', BE: 'nl', DE: 'de' };
const COUNTRIES = (process.env.TC_COUNTRIES || 'NL,GB,US').split(',').map((c) => c.trim().toUpperCase()).filter(Boolean);
let COUNTRY = COUNTRIES[0];
let LANGUAGE = LANGUAGES[COUNTRY] || 'en';
const MAX_TITLES = Number(process.env.TC_MAX || 3000);
const NEW_DAYS = Number(process.env.TC_NEW_DAYS || 45);
const PAGE = 100;
// Alleen abonnementen en gratis diensten; huren/kopen laten we weg.
const KEEP_MONETIZATION = new Set(['FLATRATE', 'FREE', 'ADS', 'FLATRATE_AND_BUY']);

let warnings = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function gql(operationName, query, variables, attempt = 1) {
  try {
    const res = await fetch(API, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'user-agent': 'Mozilla/5.0 (true-crime-dashboard)',
      },
      body: JSON.stringify({ operationName, query, variables }),
    });
    if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (json.errors?.length) {
      const msg = json.errors.map((e) => e.message).join(' | ');
      const err = new Error(msg);
      err.graphql = true;
      throw err;
    }
    return json.data;
  } catch (err) {
    if (!err.graphql && attempt < 6) {
      // Bij rate limiting (429) flink wachten: 4, 8, 16, 32, 64 s.
      await sleep(2000 * 2 ** attempt);
      return gql(operationName, query, variables, attempt + 1);
    }
    throw err;
  }
}

// ---------- GraphQL ----------

const TITLE_FRAGMENT = `
fragment TitleDetails on MovieOrShowOrSeasonOrEpisode {
  id
  objectId
  objectType
  content(country: $country, language: $language) {
    title
    originalReleaseYear
    originalReleaseDate
    runtime
    shortDescription
    ... on MovieOrShowOrSeasonContent {
      fullPath
      genres { shortName }
      externalIds { imdbId tmdbId }
      posterUrl(profile: S718, format: JPG)
      backdrops(profile: S1920, format: JPG) { backdropUrl }
      scoring { imdbScore imdbVotes tmdbScore tomatoMeter jwRating }
    }
    ... on MovieOrShowContent { ageCertification }
    ... on SeasonContent { seasonNumber }
  }
  ... on Show { totalSeasonCount }
  ... on Season { totalEpisodeCount }
  ... on MovieOrShowOrSeason {
    streamingCharts(country: $country) {
      edges { streamingChartInfo { rank trend topRank } }
    }
  }
  offers(country: $country, platform: WEB, filter: { bestOnly: true }) {
    monetizationType
    standardWebURL
    elementCount
    availableTo
    package { packageId clearName shortName technicalName icon(profile: S100, format: PNG) }
  }
}`;

const POPULAR_QUERY = `
query GetPopularTitles($country: Country!, $language: Language!, $first: Int!, $offset: Int, $filter: TitleFilter) {
  popularTitles(country: $country, filter: $filter, first: $first, offset: $offset, sortBy: POPULAR, sortRandomSeed: 0) {
    totalCount
    edges { node { ...TitleDetails } }
  }
}
${TITLE_FRAGMENT}`;

const NEW_TITLES_QUERY = ({ pageType, show }) => `
query GetNewTitles($country: Country!, $language: Language!, $date: Date!, $first: Int!, $after: String, $filter: TitleFilter${pageType ? ', $pageType: NewPageType!' : ''}) {
  newTitles(country: $country, date: $date, filter: $filter, first: $first, after: $after, priceDrops: false${pageType ? ', pageType: $pageType' : ''}) {
    totalCount
    pageInfo { endCursor hasNextPage }
    edges {
      newOffer(platform: WEB) {
        monetizationType
        standardWebURL
        package { packageId clearName shortName technicalName icon(profile: S100, format: PNG) }
      }
      node {
        ...TitleDetails
        ${show ? '... on Season { show { ...TitleDetails } }' : ''}
      }
    }
  }
}
${TITLE_FRAGMENT}`;

// Het newTitles-schema is niet gedocumenteerd; we proberen een paar varianten.
const NEW_TITLES_VARIANTS = [
  { pageType: true, show: true },
  { pageType: false, show: true },
  { pageType: true, show: false },
  { pageType: false, show: false },
];

const PACKAGES_QUERY = `
query GetProviders($country: Country!) {
  packages(country: $country, platform: WEB, includeAddons: false) {
    packageId clearName shortName technicalName monetizationTypes icon(profile: S100, format: PNG)
  }
}`;

// ---------- Normalisatie ----------

function img(path) {
  if (!path) return null;
  return IMAGES + path.replace('{profile}', 's332').replace('/s718/', '/s332/').replace('{format}', 'jpg');
}

function normaliseNode(node) {
  const c = node.content || {};
  const s = c.scoring || {};
  const chart = node.streamingCharts?.edges?.[0]?.streamingChartInfo;
  return {
    id: node.id,
    type: node.objectType, // MOVIE | SHOW
    title: c.title,
    year: c.originalReleaseYear ?? null,
    releaseDate: c.originalReleaseDate ?? null,
    runtime: c.runtime || null,
    seasons: node.totalSeasonCount ?? null,
    description: c.shortDescription || '',
    genres: (c.genres || []).map((g) => g?.shortName).filter(Boolean),
    ageCertification: c.ageCertification || null,
    imdbId: c.externalIds?.imdbId || null,
    tmdbId: c.externalIds?.tmdbId || null,
    poster: img(c.posterUrl),
    backdrop: c.backdrops?.[0]?.backdropUrl
      ? IMAGES + c.backdrops[0].backdropUrl.replace('{profile}', 's1440').replace('/s1920/', '/s1440/').replace('{format}', 'jpg')
      : null,
    scores: {
      imdb: s.imdbScore ?? null,
      imdbVotes: s.imdbVotes ?? null,
      tmdb: s.tmdbScore ?? null,
      tomatometer: s.tomatoMeter ?? null,
      justwatch: s.jwRating != null ? Math.round(s.jwRating * 100) : null,
    },
    chartRank: chart?.rank ?? null,
    chartTrend: chart?.trend ?? null,
    url: c.fullPath ? SITE + c.fullPath : null,
    providers: normaliseOffers(node.offers || []),
  };
}

function normalisePackage(p) {
  return {
    id: p.packageId,
    name: (p.clearName || '').trim(),
    short: p.shortName,
    slug: p.technicalName,
    icon: p.icon ? IMAGES + p.icon.replace('{profile}', 's100').replace('{format}', 'png') : null,
  };
}

function normaliseOffers(offers) {
  const byPkg = new Map();
  for (const o of offers) {
    if (!o?.package || !KEEP_MONETIZATION.has(o.monetizationType)) continue;
    const key = o.package.packageId;
    if (byPkg.has(key)) continue;
    byPkg.set(key, {
      ...normalisePackage(o.package),
      kind: o.monetizationType === 'FLATRATE' || o.monetizationType === 'FLATRATE_AND_BUY' ? 'abonnement' : 'gratis',
      link: o.standardWebURL || null,
      episodes: o.elementCount || null,
      availableTo: o.availableTo || null,
    });
  }
  return dedupeChannels([...byPkg.values()]);
}

// Varianten van dezelfde dienst samenvoegen: "Paramount Plus Premium/Essential",
// "HBO Max Amazon Channel", "Netflix Kids", "... Apple TV channel" enz. Eén regel per dienst,
// bij voorkeur de dienst zelf, anders de eerste variant.
const VARIANT = /\s+(amazon channel|apple tv channel|roku premium channel|kids|basic with ads|standard with ads|with ads|premium plus|premium|essential)$/i;
function baseName(n) {
  let prev;
  let cur = n.trim();
  do { prev = cur; cur = cur.replace(VARIANT, ''); } while (cur !== prev);
  return cur.toLowerCase().replace(/[^a-z0-9]/g, '');
}
function dedupeChannels(list) {
  const groups = new Map();
  for (const p of list) {
    const key = baseName(p.name);
    const cur = groups.get(key);
    const isDirect = p.name.toLowerCase().replace(/[^a-z0-9]/g, '') === key;
    if (!cur || (isDirect && !cur.direct)) groups.set(key, { p, direct: isDirect });
  }
  return [...groups.values()].map((g) => g.p);
}

// ---------- Ophalen ----------

async function fetchPopular(pkgShort = null, label = 'alle diensten') {
  const all = [];
  let total = null;
  let filter = {
    genres: ['doc'],
    objectTypes: ['MOVIE', 'SHOW'],
    monetizationTypes: ['FLATRATE', 'FREE', 'ADS'],
    excludeIrrelevantTitles: false,
    ...(pkgShort ? { packages: [pkgShort] } : {}),
  };
  for (let offset = 0; offset < MAX_TITLES; offset += PAGE) {
    let data;
    try {
      data = await gql('GetPopularTitles', POPULAR_QUERY, {
        country: COUNTRY, language: LANGUAGE, first: PAGE, offset, filter,
      });
    } catch (err) {
      if (err.graphql && filter.monetizationTypes) {
        warnings.push(`popularTitles (${label}) zonder monetizationTypes-filter opnieuw geprobeerd: ${err.message}`);
        delete filter.monetizationTypes;
        delete filter.excludeIrrelevantTitles;
        offset -= PAGE;
        continue;
      }
      if (pkgShort) {
        warnings.push(`popularTitles (${label}) mislukt: ${err.message}`);
        break;
      }
      throw err;
    }
    const edges = data.popularTitles.edges || [];
    total ??= data.popularTitles.totalCount;
    for (const e of edges) all.push(normaliseNode(e.node));
    process.stdout.write(`\rDocumentaires (${label}): ${all.length}/${Math.min(total ?? MAX_TITLES, MAX_TITLES)}`);
    if (edges.length < PAGE) break;
    await sleep(700);
  }
  process.stdout.write('\n');
  return { titles: all, total };
}

function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

async function fetchNewTitles() {
  // Per dag: welke documentaires kwamen er bij welke dienst bij.
  const added = []; // { title, packageId, date }
  let variantIdx = 0;
  const today = new Date();
  for (let i = 0; i < NEW_DAYS; i++) {
    const d = new Date(today);
    d.setUTCDate(d.getUTCDate() - i);
    const date = isoDate(d);
    let after = null;
    for (let page = 0; page < 10; page++) {
      const variables = {
        country: COUNTRY, language: LANGUAGE, date, first: PAGE, after,
        filter: { genres: ['doc'] },
      };
      const variant = NEW_TITLES_VARIANTS[variantIdx];
      if (variant.pageType) variables.pageType = 'NEW';
      let data;
      try {
        data = await gql('GetNewTitles', NEW_TITLES_QUERY(variant), variables);
      } catch (err) {
        if (err.graphql && variantIdx < NEW_TITLES_VARIANTS.length - 1 && added.length === 0 && i === 0) {
          warnings.push(`newTitles-variant ${JSON.stringify(variant)} werkt niet: ${err.message}`);
          variantIdx++;
          page--;
          continue;
        }
        warnings.push(`newTitles ${date} mislukt: ${err.message}`);
        if (err.graphql) return added; // schema klopt niet: stoppen, history-tracking vangt het op
        break;
      }
      const conn = data.newTitles;
      for (const e of conn.edges || []) {
        if (!e?.node || !e.newOffer?.package) continue;
        if (!KEEP_MONETIZATION.has(e.newOffer.monetizationType)) continue;
        const n = e.node.objectType === 'SHOW_SEASON' && e.node.show ? e.node.show : e.node;
        const t = normaliseNode(n);
        added.push({
          title: t,
          packageId: e.newOffer.package.packageId,
          pkg: normalisePackage(e.newOffer.package),
          link: e.newOffer.standardWebURL || null,
          kind: e.newOffer.monetizationType === 'FLATRATE' ? 'abonnement' : 'gratis',
          date,
          season: e.node.objectType === 'SHOW_SEASON' ? e.node.content?.seasonNumber ?? null : null,
        });
      }
      if (!conn.pageInfo?.hasNextPage) break;
      after = conn.pageInfo.endCursor;
      await sleep(600);
    }
    process.stdout.write(`\rNieuw toegevoegd: ${i + 1}/${NEW_DAYS} dagen bekeken`);
    await sleep(600);
  }
  process.stdout.write('\n');
  return added;
}

async function fetchPackages() {
  try {
    const data = await gql('GetProviders', PACKAGES_QUERY, { country: COUNTRY });
    return data.packages
      .filter((p) => p.monetizationTypes?.some((m) => KEEP_MONETIZATION.has(m)))
      .map(normalisePackage);
  } catch (err) {
    warnings.push(`packages mislukt: ${err.message}`);
    return [];
  }
}

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return fallback;
  }
}

// ---------- Main ----------

// Bestandsnamen per land. NL houdt de oude namen, zodat bestaande history bewaard blijft.
const suffix = (cc) => (cc === 'NL' ? '' : `-${cc.toLowerCase()}`);

async function runCountry(cc) {
  COUNTRY = cc;
  LANGUAGE = LANGUAGES[cc] || 'en';
  warnings = [];
  console.log(`\n=== ${cc} ===`);
  const now = new Date();
  const today = isoDate(now);
  const historyPath = join(DATA_DIR, `history${suffix(cc)}.json`);
  const history = await readJson(historyPath, { firstRun: today, seen: {}, added: {} });
  history.added ||= {};

  // Eerst de nieuwe titels (belangrijkst), dan het totale aanbod.
  const newEntries = await fetchNewTitles();
  const packages = await fetchPackages();
  const { titles: docs, total } = await fetchPopular();

  // Titels samenvoegen op id. De algemene lijst houdt na ~2000 titels op, dus daarna
  // lopen we nog door de documentaires van de diensten die in die lijst voorkomen.
  const byId = new Map();
  for (const t of docs) byId.set(t.id, t);
  const counts = new Map();
  for (const t of docs) for (const p of t.providers) counts.set(p.id, (counts.get(p.id) || 0) + 1);
  const extraPackages = packages
    .filter((p) => p.short && (counts.get(p.id) || 0) >= 3)
    .sort((a, b) => counts.get(b.id) - counts.get(a.id));
  for (const p of extraPackages) {
    const { titles } = await fetchPopular(p.short, p.name);
    for (const t of titles) if (!byId.has(t.id)) byId.set(t.id, t);
  }
  for (const e of newEntries) if (!byId.has(e.title.id)) byId.set(e.title.id, e.title);

  // Toevoegdatum per titel+dienst uit newTitles.
  const addedMap = new Map(); // `${id}|${pkg}` -> {date, season}
  for (const e of newEntries) {
    const key = `${e.title.id}|${e.packageId}`;
    const prev = addedMap.get(key);
    if (!prev || prev.date < e.date) addedMap.set(key, { date: e.date, season: e.season });
    const t = byId.get(e.title.id);
    if (t && !t.providers.some((p) => p.id === e.packageId)) {
      t.providers.push({ ...e.pkg, kind: e.kind, link: e.link, episodes: null, availableTo: null });
    }
  }

  const result = [];
  let skipped = 0;
  for (const t of byId.values()) {
    t.providers = dedupeChannels(t.providers);
    if (!t.providers.length) continue;
    const tc = classifyTrueCrime(t);
    if (!tc.match) {
      skipped++;
      continue;
    }
    for (const p of t.providers) {
      const key = `${t.id}|${p.id}`;
      if (!history.seen[key]) history.seen[key] = today;
      const fromApi = addedMap.get(key);
      // Toevoegdatums bewaren, zodat een mislukte of afgeremde run ze niet kwijtraakt.
      if (fromApi && (!history.added[key] || history.added[key].date < fromApi.date)) history.added[key] = fromApi;
      const known = history.added[key];
      p.firstSeen = history.seen[key];
      p.added = known?.date || (history.firstRun < p.firstSeen ? p.firstSeen : null);
      p.newSeason = known?.season ?? null;
    }
    const addedDates = t.providers.map((p) => p.added).filter(Boolean).sort();
    result.push({
      ...t,
      trueCrime: tc.reason,
      added: addedDates.at(-1) || null,
    });
  }

  // Sorteer: recent toegevoegd eerst, dan populariteit.
  result.sort((a, b) => (b.added || '').localeCompare(a.added || '') || (a.chartRank ?? 1e9) - (b.chartRank ?? 1e9));

  const usedProviderIds = new Set(result.flatMap((t) => t.providers.map((p) => p.id)));
  const providerList = (packages.length ? packages : result.flatMap((t) => t.providers))
    .filter((p, i, arr) => usedProviderIds.has(p.id) && arr.findIndex((q) => q.id === p.id) === i)
    .map(({ id, name, short, slug, icon }) => ({
      id, name, short, slug, icon,
      count: result.filter((t) => t.providers.some((p) => p.id === id)).length,
    }))
    .sort((a, b) => b.count - a.count);

  const out = {
    generatedAt: now.toISOString(),
    country: COUNTRY,
    source: 'JustWatch',
    stats: {
      documentariesScanned: byId.size,
      documentariesTotalInCountry: total,
      trueCrime: result.length,
      skippedNonTrueCrime: skipped,
      newTitlesFromApi: newEntries.length,
    },
    warnings,
    providers: providerList,
    titles: result,
  };

  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(historyPath, JSON.stringify(history, null, 0));

  console.log(`Klaar ${cc}: ${result.length} true-crime-titels (${skipped} andere docu's overgeslagen).`);
  if (warnings.length) console.log('Waarschuwingen:\n- ' + warnings.join('\n- '));
  return out;
}

async function main() {
  const results = {};
  for (const cc of COUNTRIES) {
    try {
      results[cc] = await runCountry(cc);
    } catch (err) {
      // Eén land dat faalt mag de rest niet tegenhouden; de vorige data van dat land blijft staan.
      console.error(`Ophalen ${cc} mislukt:`, err.message);
    }
    await sleep(15000); // even op adem komen tussen landen (rate limit)
  }
  if (!Object.keys(results).length) throw new Error('Geen enkel land opgehaald');

  // Per titel bijhouden in welke andere landen (en bij welke diensten) hij te zien is.
  const where = new Map(); // id -> { CC: [dienstnamen] }
  for (const [cc, out] of Object.entries(results)) {
    for (const t of out.titles) {
      if (!where.has(t.id)) where.set(t.id, {});
      where.get(t.id)[cc] = t.providers.map((p) => p.name);
    }
  }
  for (const [cc, out] of Object.entries(results)) {
    for (const t of out.titles) {
      const other = { ...where.get(t.id) };
      delete other[cc];
      t.alsoIn = other;
    }
    const file = (ext) => join(DATA_DIR, `titles-${cc.toLowerCase()}.${ext}`);
    await writeFile(file('js'), `window.TC_DATA = window.TC_DATA || {};\nwindow.TC_DATA[${JSON.stringify(cc)}] = ${JSON.stringify(out)};\n`);
  }

  // Overzicht van beschikbare landen voor het dashboard.
  const index = await readJson(join(DATA_DIR, 'countries.json'), {});
  for (const [cc, out] of Object.entries(results)) {
    index[cc] = { generatedAt: out.generatedAt, titles: out.titles.length };
  }
  await writeFile(join(DATA_DIR, 'countries.json'), JSON.stringify(index, null, 1));
  await writeFile(join(DATA_DIR, 'countries.js'), `window.TC_COUNTRIES = ${JSON.stringify(index)};\n`);
}

main().catch((err) => {
  console.error('Ophalen mislukt:', err);
  process.exit(1);
});
