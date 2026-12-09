(function () {
  'use strict';

  // Data per land: window.TC_DATA = { NL: {...}, GB: {...} } (oud formaat: direct één NL-dataset).
  const COUNTRY_NAMES = { NL: 'Nederland', GB: 'Verenigd Koninkrijk', US: 'Verenigde Staten', BE: 'België', DE: 'Duitsland' };
  const COUNTRY_SHORT = { NL: 'NL', GB: 'VK', US: 'VS', BE: 'BE', DE: 'DE' };
  const FLAGS = { NL: '🇳🇱', GB: '🇬🇧', US: '🇺🇸', BE: '🇧🇪', DE: '🇩🇪' };
  let DATA = null;
  function loadCountry(cc) {
    return new Promise((resolve) => {
      const have = () => window.TC_DATA && (window.TC_DATA[cc] || (cc === 'NL' && window.TC_DATA.titles ? window.TC_DATA : null));
      if (have()) return resolve(have());
      const sc = document.createElement('script');
      sc.src = `data/titles-${cc.toLowerCase()}.js`;
      sc.onload = () => resolve(have() || null);
      sc.onerror = () => {
        if (cc !== 'NL') return resolve(null);
        // Terugval op het oude bestand
        const old = document.createElement('script');
        old.src = 'data/titles.js';
        old.onload = () => resolve(have() || null);
        old.onerror = () => resolve(null);
        document.head.appendChild(old);
      };
      document.head.appendChild(sc);
    });
  }
  const STORE_KEY = 'tc-radar-v1';
  const PAGE_SIZE = 60;

  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- Opslag (mijn lijst / gezien / filters) ----------
  const store = loadStore();
  function loadStore() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY)) || {};
      return { saved: s.saved || {}, seen: s.seen || {}, prefs: s.prefs || {} };
    } catch {
      return { saved: {}, seen: {}, prefs: {} };
    }
  }
  function persist() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch { /* privémodus */ }
  }

  // ---------- Helpers ----------
  const today = new Date();
  const todayIso = today.toISOString().slice(0, 10);
  function daysAgo(iso) {
    if (!iso) return Infinity;
    return Math.round((Date.parse(todayIso) - Date.parse(iso)) / 86400000);
  }
  function fmtDate(iso) {
    if (!iso) return '';
    return new Date(iso + 'T12:00:00').toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: daysAgo(iso) > 300 ? 'numeric' : undefined });
  }
  function relDay(iso) {
    const d = daysAgo(iso);
    if (d <= 0) return 'Vandaag';
    if (d === 1) return 'Gisteren';
    if (d < 7) return new Date(iso + 'T12:00:00').toLocaleDateString('nl-NL', { weekday: 'long' }).replace(/^./, (c) => c.toUpperCase());
    return fmtDate(iso);
  }
  function runtimeText(t) {
    if (t.type === 'SHOW') {
      const parts = [];
      if (t.seasons) parts.push(t.seasons === 1 ? '1 seizoen' : `${t.seasons} seizoenen`);
      if (t.runtime) parts.push(`±${t.runtime} min/afl.`);
      return parts.join(' · ') || 'Serie';
    }
    if (!t.runtime) return 'Film';
    const h = Math.floor(t.runtime / 60), m = t.runtime % 60;
    return h ? `${h}u ${m}m` : `${m} min`;
  }
  const typeLabel = (t) => (t.type === 'SHOW' ? 'Docuserie' : 'Docufilm');
  const imdb = (t) => (t.scores && t.scores.imdb ? t.scores.imdb : null);
  const fmtScore = (n) => (n == null ? '–' : n.toLocaleString('nl-NL', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
  const shortVotes = (n) => `${n >= 1000 ? `${Math.round(n / 1000)}k` : n} stemmen`;
  const fmtVotes = (n) => (n == null ? '' : n >= 1000 ? `${Math.round(n / 1000).toLocaleString('nl-NL')}k stemmen` : `${n} stemmen`);

  // ---------- State ----------
  const state = Object.assign({
    view: 'recent',
    country: 'NL',
    q: '',
    type: '',
    minScore: '0',
    minVotes: '0',
    maxSeasons: '3',
    period: '',
    sort: 'added',
    hideSeen: false,
    providers: [],
  }, store.prefs);
  let limit = PAGE_SIZE;
  let showAllProviders = false;

  function savePrefs() {
    const { view, country, type, minScore, minVotes, maxSeasons, period, sort, hideSeen, providers } = state;
    store.prefs = { view, country, type, minScore, minVotes, maxSeasons, period, sort, hideSeen, providers };
    persist();
  }

  // ---------- Zoeken ----------
  // Omschrijvingen zijn meestal Engels, dus Nederlandse zoekwoorden vertalen we naar Engelse varianten.
  // Elk zoekwoord moet ergens voorkomen (titel, omschrijving, dienst of jaar); hoofdletters en accenten tellen niet.
  const SYNONYMS = {
    moord: ['moord', 'murder', 'killed', 'killing', 'killer', 'homicide', 'slain'],
    vermoord: ['vermoord', 'murder', 'killed', 'slain'],
    seriemoord: ['seriemoord', 'serial killer', 'serial murder'],
    moordenaar: ['moordenaar', 'murderer', 'killer'],
    doder: ['killer', 'murderer'],
    sekte: ['sekte', 'cult', 'sect'],
    oplicht: ['oplicht', 'scam', 'con man', 'con artist', 'conman', 'fraud', 'swindl', 'grifter', 'catfish'],
    fraude: ['fraude', 'fraud', 'scam', 'ponzi'],
    bedrieg: ['bedrieg', 'scam', 'fraud', 'deceiv', 'swindl'],
    vermist: ['vermist', 'missing', 'disappear', 'vanish'],
    verdwijn: ['verdwijn', 'disappear', 'missing', 'vanish'],
    verdwen: ['verdwen', 'disappear', 'missing', 'vanish'],
    ontvoer: ['ontvoer', 'kidnap', 'abduct'],
    gevangenis: ['gevangenis', 'prison', 'jail', 'inmate', 'incarcerat'],
    rechtszaak: ['rechtszaak', 'trial', 'court', 'jury'],
    rechtbank: ['rechtbank', 'court', 'trial'],
    proces: ['proces', 'trial', 'court'],
    politie: ['politie', 'police', 'cop', 'detective'],
    rechercheur: ['rechercheur', 'detective', 'investigator'],
    onopgelost: ['onopgelost', 'unsolved', 'cold case'],
    verkracht: ['verkracht', 'rape', 'sexual assault'],
    misbruik: ['misbruik', 'abuse'],
    overval: ['overval', 'heist', 'robbery', 'robber'],
    roof: ['roof', 'heist', 'robbery', 'theft'],
    drugs: ['drugs', 'drug', 'cartel', 'cocaine', 'narco'],
    maffia: ['maffia', 'mafia', 'mobster', 'gangster'],
    bende: ['bende', 'gang', 'cartel'],
    vergiftig: ['vergiftig', 'poison'],
    schietpartij: ['schietpartij', 'shooting', 'gunman', 'shot'],
    doodgeschoten: ['doodgeschoten', 'shot', 'shooting'],
    stalker: ['stalker', 'stalk'],
    spion: ['spion', 'spy', 'espionage'],
    terreur: ['terreur', 'terror', 'bomb'],
    aanslag: ['aanslag', 'attack', 'bomb', 'assassinat'],
    hacker: ['hacker', 'hack', 'cyber'],
    doodstraf: ['doodstraf', 'death row', 'execution', 'death penalty'],
    onschuldig: ['onschuldig', 'wrongful', 'innocent', 'exonerat'],
    huiselijk: ['huiselijk', 'domestic'],
    kind: ['kind', 'child', 'kid'],
    kinderen: ['kinderen', 'children', 'kids'],
    vrouw: ['vrouw', 'woman', 'wife'],
    familie: ['familie', 'family'],
    nederland: ['nederland', 'dutch', 'netherlands', 'amsterdam', 'rotterdam'],
    nederlands: ['nederlands', 'dutch', 'netherlands'],
    amerika: ['amerika', 'america', 'american', 'u.s.'],
    engeland: ['engeland', 'england', 'british', 'london'],
  };
  const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  function parseQuery(q) {
    const words = fold(q).match(/"[^"]+"|[^\s,]+/g) || [];
    return words
      .map((w) => w.replace(/"/g, '').trim())
      .filter((w) => w.length > 1)
      .map((w) => {
        // Zoekwoord + alle vertalingen waarvan de Nederlandse stam in het woord zit (bv. "moorden" -> moord).
        const alts = new Set([w]);
        for (const [stem, list] of Object.entries(SYNONYMS)) {
          if (w.startsWith(stem) || (stem.length > 4 && w.includes(stem))) list.forEach((x) => alts.add(x));
        }
        // Woord moet aan het begin van een woord beginnen ("cult" niet in "difficult").
        return [...alts].map((a) => new RegExp('(?:^|[^a-z0-9])' + a.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      });
  }

  const searchCache = new WeakMap();
  function haystack(t) {
    let h = searchCache.get(t);
    if (!h) {
      h = ` ${fold([t.title, t.description, t.year, typeLabel(t), t.providers.map((p) => p.name).join(' ')].join(' '))} `;
      searchCache.set(t, h);
    }
    return h;
  }
  function matchesQuery(t, terms) {
    const h = haystack(t);
    return terms.every((alts) => alts.some((re) => re.test(h)));
  }

  // ---------- Filteren ----------
  function filtered() {
    if (!DATA) return [];
    const terms = parseQuery(state.q);
    const minScore = Number(state.minScore) || 0;
    const minVotes = Number(state.minVotes) || 0;
    const maxSeasons = Number(state.maxSeasons) || 0;
    const minYear = state.period ? today.getFullYear() - Number(state.period) + 1 : 0;
    const provs = new Set(state.providers);

    let list = DATA.titles.filter((t) => {
      if (state.view === 'list' && !store.saved[t.id]) return false;
      if (state.type && t.type !== state.type) return false;
      if (minScore && (imdb(t) || 0) < minScore) return false;
      if (minVotes && ((t.scores && t.scores.imdbVotes) || 0) < minVotes) return false;
      // Langlopende tv-programma's (bv. 6+ seizoenen) zijn meestal geen docuserie.
      if (maxSeasons && t.type === 'SHOW' && (t.seasons || 1) > maxSeasons) return false;
      if (minYear && (t.year || 0) < minYear) return false;
      if (provs.size && !t.providers.some((p) => provs.has(p.id))) return false;
      if (state.hideSeen && store.seen[t.id]) return false;
      if (terms.length && !matchesQuery(t, terms)) return false;
      return true;
    });

    // In "recent" tellen alleen toevoegingen bij de geselecteerde diensten.
    if (state.view === 'recent') {
      list = list
        .map((t) => ({ t, added: addedFor(t, provs) }))
        .filter((x) => x.added && daysAgo(x.added) <= 60)
        .map((x) => Object.assign({}, x.t, { _added: x.added }));
    }

    const sorters = {
      added: (a, b) => (b._added || b.added || '').localeCompare(a._added || a.added || '') || trend(a, b),
      trending: trend,
      score: (a, b) => (imdb(b) || 0) - (imdb(a) || 0) || (b.scores.imdbVotes || 0) - (a.scores.imdbVotes || 0),
      release: (a, b) => (b.releaseDate || String(b.year || '')).localeCompare(a.releaseDate || String(a.year || '')),
      title: (a, b) => a.title.localeCompare(b.title, 'nl'),
    };
    return list.sort(sorters[state.sort] || sorters.added);
  }
  function trend(a, b) {
    return (a.chartRank ?? 1e9) - (b.chartRank ?? 1e9);
  }
  function addedFor(t, provs) {
    const dates = t.providers.filter((p) => !provs.size || provs.has(p.id)).map((p) => p.added).filter(Boolean).sort();
    return dates[dates.length - 1] || null;
  }

  // ---------- Renderen ----------
  function renderHeader() {
    if (!DATA) return;
    const gen = new Date(DATA.generatedAt);
    $('#updated').textContent = `Bijgewerkt ${gen.toLocaleDateString('nl-NL', { day: 'numeric', month: 'long' })} om ${gen.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' })} · ${DATA.titles.length} true crime docu's in ${COUNTRY_NAMES[DATA.country] || DATA.country}`;

    const titles = DATA.titles;
    const new7 = titles.filter((t) => daysAgo(t.added) <= 7).length;
    const new30 = titles.filter((t) => daysAgo(t.added) <= 30).length;
    const series = titles.filter((t) => t.type === 'SHOW').length;
    const top = titles.filter((t) => (imdb(t) || 0) >= 7.5).length;
    $('#stats').innerHTML = [
      { n: titles.length, l: "true crime docu's" },
      { n: new7, l: 'nieuw deze week', hot: true },
      { n: new30, l: 'nieuw afgelopen 30 dagen' },
      { n: series, l: 'docuseries' },
      { n: top, l: 'met IMDb 7,5 of hoger' },
      { n: DATA.providers.length, l: 'streamingdiensten' },
    ].map((s) => `<div class="stat${s.hot ? ' hot' : ''}"><div class="n">${s.n}</div><div class="l">${s.l}</div></div>`).join('');
  }

  function renderProviders() {
    if (!DATA) return;
    const sel = new Set(state.providers);
    // Grote diensten altijd tonen, kleine niches achter "meer".
    const main = DATA.providers.filter((p, i) => i < 10 || sel.has(p.id));
    const rest = DATA.providers.filter((p) => !main.includes(p));
    const list = showAllProviders ? DATA.providers : main;
    const chips = list.map((p) => `
      <button class="chip" data-prov="${p.id}" aria-pressed="${sel.has(p.id)}" title="${esc(p.name)}">
        ${p.icon ? `<img src="${esc(p.icon)}" alt="" loading="lazy">` : ''}${esc(p.name)} <span class="c">${p.count}</span>
      </button>`).join('');
    const toggle = rest.length
      ? `<button class="chip reset" data-more="1">${showAllProviders ? 'Minder' : `+ ${rest.length} meer`}</button>`
      : '';
    $('#providers').innerHTML = `<button class="chip reset" data-prov="" aria-pressed="${!sel.size}">Alle diensten</button>${chips}${toggle}`;
  }

  function alsoInText(t) {
    const cc = Object.keys(t.alsoIn || {});
    return cc.map((c) => `${FLAGS[c] || ''} ${COUNTRY_SHORT[c] || c}`).join(', ');
  }

  function cardHtml(t) {
    const score = imdb(t);
    const added = t._added || t.added;
    const isNew = added && daysAgo(added) <= 7;
    const provs = t.providers.slice(0, 5).map((p) => p.icon
      ? `<img src="${esc(p.icon)}" alt="${esc(p.name)}" title="${esc(p.name)}${p.added ? ' · toegevoegd ' + fmtDate(p.added) : ''}" loading="lazy">`
      : `<span class="badge">${esc(p.name)}</span>`).join('');
    const more = t.providers.length > 5 ? `<span class="more">+${t.providers.length - 5}</span>` : '';
    const newSeason = t.providers.find((p) => p.newSeason > 1);
    return `
    <article class="card${store.seen[t.id] ? ' seen' : ''}" tabindex="0" data-id="${esc(t.id)}">
      <div class="poster" style="${t.poster ? `background-image:url('${esc(t.poster)}')` : ''}">${t.poster ? '' : `<div class="ph">${esc(t.title)}</div>`}</div>
      <div class="body">
        <div class="title">${esc(t.title)}</div>
        <div class="meta"><span>${typeLabel(t)}</span><span>${t.year || ''}</span><span>${runtimeText(t)}</span></div>
        <div class="badges">
          ${isNew ? `<span class="badge new">${newSeason ? `S${newSeason.newSeason} nieuw` : 'Nieuw'} · ${relDay(added).toLowerCase()}</span>` : ''}
          ${score
            ? `<span class="badge imdb" title="${esc(fmtVotes(t.scores.imdbVotes))}">IMDb ${fmtScore(score)}${t.scores.imdbVotes ? ` <span class="votes">· ${esc(shortVotes(t.scores.imdbVotes))}</span>` : ''}</span>`
            : '<span class="badge" title="Nog geen IMDb-score (vaak omdat de docu net uit is)">IMDb –</span>'}
          ${t.chartRank && t.chartRank <= 100 ? `<span class="badge trend">#${t.chartRank} populair</span>` : ''}
          ${added && !isNew ? `<span class="badge">+ ${fmtDate(added)}</span>` : ''}
        </div>
        <div class="desc">${esc(t.description) || '<em>Geen omschrijving beschikbaar.</em>'}</div>
        ${alsoInText(t) ? `<div class="also">Ook te zien in ${esc(alsoInText(t))}</div>` : ''}
        <div class="svc">${provs}${more}
          <span class="actions">
            <button class="icon-btn" data-act="save" aria-pressed="${!!store.saved[t.id]}" title="Op mijn lijst">${store.saved[t.id] ? '★' : '☆'} Lijst</button>
            <button class="icon-btn" data-act="seen" aria-pressed="${!!store.seen[t.id]}" title="Markeer als gezien">${store.seen[t.id] ? '✓ Gezien' : 'Gezien?'}</button>
          </span>
        </div>
      </div>
    </article>`;
  }

  // Hoeveel er gevonden is en welke filters aan staan, met één knop om alles te wissen.
  function activeFilters() {
    const out = [];
    if (state.q.trim()) out.push(`"${state.q.trim()}"`);
    if (state.type) out.push(state.type === 'MOVIE' ? 'films' : 'series');
    if (Number(state.minScore)) out.push(`IMDb ${String(state.minScore).replace('.', ',')}+`);
    if (Number(state.minVotes)) out.push(`${Number(state.minVotes).toLocaleString('nl-NL')}+ stemmen`);
    if (Number(state.maxSeasons)) out.push(`max. ${state.maxSeasons} seiz.`);
    if (state.period) out.push(state.period === '1' ? 'dit jaar' : `laatste ${state.period} jaar`);
    if (state.providers.length) out.push(state.providers.map((id) => (DATA.providers.find((p) => p.id === id) || {}).name).filter(Boolean).join(', '));
    if (state.hideSeen) out.push('zonder gezien');
    return out;
  }
  function resultBar(n) {
    const f = activeFilters();
    const what = state.view === 'recent' ? 'recent toegevoegd' : state.view === 'list' ? 'op je lijst' : 'gevonden';
    return `<div class="resultbar"><span><strong>${n.toLocaleString('nl-NL')}</strong> ${n === 1 ? 'docu' : "docu's"} ${what}${f.length ? ` · ${esc(f.join(' · '))}` : ''}</span>
      ${f.length ? '<button class="icon-btn" id="reset">Filters wissen</button>' : ''}</div>`;
  }
  function resetFilters() {
    Object.assign(state, { q: '', type: '', minScore: '0', minVotes: '0', maxSeasons: '0', period: '', hideSeen: false, providers: [] });
    for (const id of ['q', 'type', 'minScore', 'minVotes', 'maxSeasons', 'period']) $('#' + id).value = state[id];
    $('#hideSeen').checked = false;
    limit = PAGE_SIZE;
    savePrefs();
    renderProviders();
    render();
  }

  function render() {
    const main = $('#main');
    document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === state.view)));
    $('#listCount').textContent = Object.keys(store.saved).length || '';

    if (!DATA) {
      main.innerHTML = `<div class="empty">
        <h2>Nog geen data</h2>
        <p>Draai <code>node scripts/fetch-data.mjs</code> (Node 18+) om het actuele aanbod op te halen,
        of laat de GitHub Action het dagelijks doen. Zie de README.</p></div>`;
      return;
    }

    const list = filtered();
    const bar = resultBar(list.length);
    if (!list.length) {
      const msg = state.view === 'list' && !Object.keys(store.saved).length
        ? 'Je lijst is nog leeg. Klik op ☆ Lijst bij een docu om hem te bewaren.'
        : state.view === 'recent'
          ? 'Geen nieuwe docu\'s gevonden met deze filters in de afgelopen 60 dagen.'
          : 'Niets gevonden met deze filters.';
      main.innerHTML = `${bar}<div class="empty">${msg}</div>`;
      return;
    }

    const shown = list.slice(0, limit);
    let html = bar;
    if (state.view === 'recent' && state.sort === 'added') {
      const groupOf = (t) => {
        const d = daysAgo(t._added);
        return d <= 1 ? 'Vandaag en gisteren' : d <= 7 ? 'Afgelopen week' : d <= 14 ? 'Vorige week' : d <= 31 ? 'Afgelopen maand' : 'Eerder (tot 60 dagen)';
      };
      const totals = new Map();
      for (const t of list) totals.set(groupOf(t), (totals.get(groupOf(t)) || 0) + 1);
      const groups = new Map();
      for (const t of shown) {
        const key = groupOf(t);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(t);
      }
      for (const [k, items] of groups) {
        html += `<section class="group"><h2>${esc(k)}<span class="cnt">${totals.get(k)}</span></h2><div class="grid">${items.map(cardHtml).join('')}</div></section>`;
      }
    } else {
      const label = state.view === 'list' ? 'Mijn lijst' : state.view === 'recent' ? 'Recent toegevoegd' : "Alle true crime docu's";
      html += `<section class="group"><h2>${label}<span class="cnt">${list.length}</span></h2><div class="grid">${shown.map(cardHtml).join('')}</div></section>`;
    }
    if (list.length > limit) html += `<button class="more-btn" id="more">Toon meer (${list.length - limit} over)</button>`;
    main.innerHTML = html;
  }

  function openDetail(id) {
    const t = DATA.titles.find((x) => x.id === id);
    if (!t) return;
    const s = t.scores || {};
    const scores = [
      s.imdb != null && { v: fmtScore(s.imdb), k: `IMDb${s.imdbVotes ? ' · ' + fmtVotes(s.imdbVotes) : ''}` },
      s.tomatometer != null && { v: `${s.tomatometer}%`, k: 'Rotten Tomatoes' },
      s.tmdb != null && { v: fmtScore(s.tmdb), k: 'TMDB' },
      s.justwatch != null && { v: `${s.justwatch}%`, k: 'JustWatch-fans' },
      t.chartRank && { v: `#${t.chartRank}`, k: `populariteit in ${COUNTRY_SHORT[DATA.country] || DATA.country}` },
    ].filter(Boolean);
    const watch = t.providers.map((p) => {
      const meta = [
        p.kind === 'gratis' ? 'Gratis' : 'Abonnement',
        p.added ? `toegevoegd ${fmtDate(p.added)}` : p.firstSeen ? `gezien sinds ${fmtDate(p.firstSeen)}` : '',
        p.newSeason > 1 ? `seizoen ${p.newSeason} nieuw` : '',
        p.availableTo ? `beschikbaar t/m ${fmtDate(String(p.availableTo).slice(0, 10))}` : '',
      ].filter(Boolean).join(' · ');
      return `<a href="${esc(p.link || t.url || '#')}" target="_blank" rel="noopener">
        ${p.icon ? `<img src="${esc(p.icon)}" alt="">` : ''}
        <div><div class="w-name">${esc(p.name)}</div><div class="w-meta">${esc(meta)}</div></div>
        <span class="go">Kijk ↗</span></a>`;
    }).join('');

    const dlg = $('#detail');
    dlg.innerHTML = `
      <div class="hero" style="${t.backdrop ? `background-image:url('${esc(t.backdrop)}')` : ''}">
        <button class="close" aria-label="Sluiten">✕</button>
      </div>
      <div class="d-wrap">
        <div class="poster" style="${t.poster ? `background-image:url('${esc(t.poster)}')` : ''}"></div>
        <div>
          <h2>${esc(t.title)}</h2>
          <div class="meta">
            <span>${typeLabel(t)}</span><span>${t.year || ''}</span><span>${runtimeText(t)}</span>
            ${t.ageCertification ? `<span>Leeftijd ${esc(t.ageCertification)}</span>` : ''}
          </div>
          ${scores.length ? `<div class="scores">${scores.map((x) => `<div class="score"><div class="v">${x.v}</div><div class="k">${esc(x.k)}</div></div>`).join('')}</div>` : ''}
          <p class="d-desc">${esc(t.description) || '<em>Geen omschrijving beschikbaar.</em>'}</p>
          <h3>Waar te kijken in ${esc(COUNTRY_NAMES[DATA.country] || DATA.country)}</h3>
          <div class="watch">${watch}</div>
          ${Object.keys(t.alsoIn || {}).length ? `<h3>Ook beschikbaar in</h3><ul class="elsewhere">${Object.entries(t.alsoIn).map(([c, names]) => `<li>${FLAGS[c] || ''} <strong>${esc(COUNTRY_NAMES[c] || c)}</strong>: ${esc(names.join(', '))}</li>`).join('')}</ul>` : ''}
          <div class="actions" style="margin-top:14px">
            <button class="icon-btn" data-act="save" data-id="${esc(t.id)}" aria-pressed="${!!store.saved[t.id]}">${store.saved[t.id] ? '★ Op mijn lijst' : '☆ Op mijn lijst zetten'}</button>
            <button class="icon-btn" data-act="seen" data-id="${esc(t.id)}" aria-pressed="${!!store.seen[t.id]}">${store.seen[t.id] ? '✓ Gezien' : 'Markeer als gezien'}</button>
          </div>
          <div class="links">
            ${t.imdbId ? `<a href="https://www.imdb.com/title/${esc(t.imdbId)}/" target="_blank" rel="noopener">IMDb ↗</a>` : ''}
            ${t.url ? `<a href="${esc(t.url)}" target="_blank" rel="noopener">JustWatch ↗</a>` : ''}
            <a href="https://www.youtube.com/results?search_query=${encodeURIComponent(t.title + ' trailer')}" target="_blank" rel="noopener">Trailer zoeken ↗</a>
          </div>
        </div>
      </div>`;
    dlg.dataset.id = t.id;
    if (!dlg.open) dlg.showModal();
  }

  function toggle(kind, id) {
    const bag = kind === 'save' ? store.saved : store.seen;
    if (bag[id]) delete bag[id];
    else bag[id] = todayIso;
    persist();
    render();
    const dlg = $('#detail');
    if (dlg.open && dlg.dataset.id === id) openDetail(id);
  }

  // ---------- Events ----------
  function bind() {
    const ids = ['q', 'type', 'minScore', 'minVotes', 'maxSeasons', 'period', 'sort'];
    for (const id of ids) {
      const el = $('#' + id);
      el.value = state[id];
      el.addEventListener(id === 'q' ? 'input' : 'change', () => {
        state[id] = el.value;
        // Zoeken doorzoekt altijd het hele aanbod, niet alleen de recent toegevoegde titels.
        if (id === 'q' && el.value.trim() && state.view === 'recent') state.view = 'all';
        limit = PAGE_SIZE;
        savePrefs();
        render();
      });
    }
    const hs = $('#hideSeen');
    hs.checked = state.hideSeen;
    hs.addEventListener('change', () => { state.hideSeen = hs.checked; savePrefs(); render(); });

    document.querySelector('.tabs').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-view]');
      if (!b) return;
      state.view = b.dataset.view;
      if (state.view === 'recent' && state.sort !== 'added') { state.sort = 'added'; $('#sort').value = 'added'; }
      limit = PAGE_SIZE;
      savePrefs();
      render();
    });

    $('#providers').addEventListener('click', (e) => {
      if (e.target.closest('[data-more]')) { showAllProviders = !showAllProviders; renderProviders(); return; }
      const b = e.target.closest('[data-prov]');
      if (!b) return;
      const id = b.dataset.prov ? Number(b.dataset.prov) : null;
      if (id == null) state.providers = [];
      else if (state.providers.includes(id)) state.providers = state.providers.filter((x) => x !== id);
      else state.providers = state.providers.concat(id);
      limit = PAGE_SIZE;
      savePrefs();
      renderProviders();
      render();
    });

    $('#main').addEventListener('click', (e) => {
      if (e.target.id === 'more') { limit += PAGE_SIZE; render(); return; }
      if (e.target.id === 'reset') { resetFilters(); return; }
      const card = e.target.closest('.card');
      if (!card) return;
      const act = e.target.closest('[data-act]');
      if (act) { e.stopPropagation(); toggle(act.dataset.act, card.dataset.id); return; }
      openDetail(card.dataset.id);
    });
    $('#main').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.classList.contains('card')) openDetail(e.target.dataset.id);
    });

    const dlg = $('#detail');
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg || e.target.closest('.close')) { dlg.close(); return; }
      const act = e.target.closest('[data-act]');
      if (act) toggle(act.dataset.act, act.dataset.id);
    });
  }

  function renderCountries() {
    const list = Object.keys(window.TC_COUNTRIES || { NL: 1 });
    const el = $('#countries');
    if (list.length < 2) { el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = list.map((c) => `<button data-cc="${c}" aria-pressed="${c === state.country}" title="${esc(COUNTRY_NAMES[c] || c)}">${FLAGS[c] || ''} ${COUNTRY_SHORT[c] || c}</button>`).join('');
  }

  async function switchCountry(cc, keepProviders) {
    state.country = cc;
    $('#main').innerHTML = '<div class="empty">Laden…</div>';
    DATA = await loadCountry(cc);
    if (!DATA && cc !== 'NL') return switchCountry('NL', false);
    if (!keepProviders) state.providers = [];
    // Bewaarde dienst-filters die in dit land niet bestaan opruimen.
    if (DATA) {
      const known = new Set(DATA.providers.map((p) => p.id));
      state.providers = (state.providers || []).filter((id) => known.has(id));
    }
    limit = PAGE_SIZE;
    showAllProviders = false;
    savePrefs();
    renderCountries();
    renderHeader();
    renderProviders();
    render();
  }

  // Logo's die niet laden verbergen in plaats van een kapot plaatje te tonen.
  document.addEventListener('error', (e) => {
    if (e.target.tagName === 'IMG') e.target.style.display = 'none';
  }, true);

  bind();
  $('#countries').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cc]');
    if (b && b.dataset.cc !== state.country) switchCountry(b.dataset.cc, false);
  });
  const available = Object.keys(window.TC_COUNTRIES || { NL: 1 });
  switchCountry(available.includes(state.country) ? state.country : 'NL', true);
})();
