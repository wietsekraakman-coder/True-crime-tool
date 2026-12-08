// Bepaalt of een documentaire "true crime" is.
// JustWatch kent geen aparte true-crime-categorie, dus we combineren:
//  1. documentaires die ook het genre "Misdaad" (crm) hebben, en
//  2. documentaires waarvan titel of omschrijving duidelijke true-crime-woorden bevat.

const KEYWORDS = [
  // Engels
  'true crime', 'murder', 'murdered', 'murderer', 'killer', 'killing', 'serial killer',
  'homicide', 'manslaughter', 'crime', 'criminal', 'detective', 'investigation',
  'investigators', 'cold case', 'unsolved', 'disappearance', 'disappeared', 'missing person',
  'kidnap', 'abduct', 'abduction', 'trial', 'convicted', 'conviction', 'wrongful',
  'exonerat', 'death row', 'prison', 'inmate', 'fbi', 'police', 'cops', 'cult', 'con man',
  'conman', 'con artist', 'scam', 'scammer', 'fraud', 'swindler', 'heist', 'robbery',
  'mafia', 'mob ', 'cartel', 'gang', 'assassin', 'stalker', 'stalking', 'predator',
  'abuse', 'forensic', 'confession', 'manhunt', 'fugitive', 'shooting', 'massacre',
  'crime scene', 'interrogat', 'smuggl', 'trafficking', 'drug lord', 'poison',
  // Nederlands
  'moord', 'moorden', 'moordenaar', 'seriemoordenaar', 'misdaad', 'misdrijf', 'crimineel',
  'criminelen', 'rechercheur', 'recherche', 'onderzoek naar', 'vermissing', 'vermist',
  'verdwijning', 'verdwenen', 'ontvoering', 'ontvoerd', 'rechtszaak', 'veroordeeld',
  'gevangenis', 'politie', 'oplichter', 'oplichting', 'fraude', 'overval', 'liquidatie',
  'onderwereld', 'drugsbaron', 'sekte', 'doodgeschoten', 'gedood', 'dader', 'slachtoffer',
  'cold case', 'onopgelost', 'justitie', 'misbruik', 'stalker', 'getuige', 'ontvoerder',
];

// Woorden die bij documentaires vaak vals alarm geven (natuur, sport, muziek).
const NEGATIVE = [
  'wildlife', 'nature documentary', 'natuur', 'dieren', 'animal kingdom', 'planet earth',
  'cooking', 'koken', ' lion', 'hyena', 'predators of', 'alien', 'ufo', 'formula 1', 'football club', 'concert film', 'world tour',
];

function normalise(s) {
  return ` ${(s || '').toLowerCase().replace(/\s+/g, ' ')} `;
}

/**
 * @param {{title?: string, description?: string, genres?: string[]}} t
 * @returns {{match: boolean, reason: string|null, score: number}}
 */
export function classifyTrueCrime(t) {
  const genres = t.genres || [];
  if (!genres.includes('doc')) return { match: false, reason: null, score: 0 };

  // JustWatch plakt het docu-label soms op speelfilms. Typische fictiegenres sluiten we uit,
  // tenzij de titel zelf overduidelijk true crime is (bv. "Heaven's Gate: The Cult of Cults").
  const titleText = normalise(t.title);
  const titleIsTrueCrime = TITLE_STRONG.some((k) => wordHit(titleText, k));
  if (genres.some((g) => FICTION_GENRES.has(g)) && !titleIsTrueCrime) {
    return { match: false, reason: null, score: 0 };
  }
  if (EXCLUDE_TITLES.has(normalise(t.title).trim())) return { match: false, reason: null, score: 0 };

  const text = normalise(`${t.title} ${t.description}`);
  const hits = [...new Set(KEYWORDS)].filter((k) => wordHit(text, k));
  const negatives = NEGATIVE.filter((k) => text.includes(k));
  const isCrimeGenre = genres.includes('crm');

  let score = hits.length + (isCrimeGenre ? 3 : 0) - negatives.length * 2;
  if (isCrimeGenre && score > 0) return { match: true, reason: 'genre', score };
  // Zonder misdaadgenre: minstens één sterk true-crime-woord en nog een tweede aanwijzing.
  if (hits.some((h) => STRONG.has(h)) && score >= 2) return { match: true, reason: 'keywords', score };
  if (hits.length >= 3 && score >= 3) return { match: true, reason: 'keywords', score };
  return { match: false, reason: null, score };
}

const FICTION_GENRES = new Set(['act', 'fnt', 'rma', 'fml', 'wsn', 'scf']);

const TITLE_STRONG = [
  'murder', 'killer', 'killing', 'cult', 'crime', 'missing', 'disappearance', 'serial',
  'moord', 'misdaad', 'vermist', 'scam', 'swindler', 'heist', 'trial', 'case',
];

// Speelfilms/-series die JustWatch toch als documentaire labelt (handmatig bijgehouden).
const EXCLUDE_TITLES = new Set([
  'high crimes', 'numb3rs', 'the cabinet of dr. caligari', 'in between', 'domino',
  'american animals', 'the enemy within', 'palliative', 'bullet in the head', 'the barn',
  'scenes', 'g.b.h.', 'the border', 'first act', 'spy high',
]);

const STRONG = new Set([
  'true crime', 'murder', 'murdered', 'murderer', 'serial killer', 'homicide', 'cold case',
  'death row', 'wrongful', 'exonerat', 'moord', 'moorden', 'moordenaar', 'seriemoordenaar',
  'misdaad', 'liquidatie', 'onderwereld', 'manhunt', 'killer',
]);

// Woordgrens aan het begin, zodat "crime" niet matcht in bv. "acrimeous" en "cult" niet in "culture".
function wordHit(text, k) {
  const idx = text.indexOf(k);
  if (idx < 0) return false;
  let i = idx;
  while (i >= 0) {
    const before = text[i - 1];
    if (!before || !/[a-z0-9à-ÿ]/.test(before)) {
      if (k === 'cult' && /^cult(ure|ural|ivat)/.test(text.slice(i))) {
        // "culture" is geen sekte
      } else {
        return true;
      }
    }
    i = text.indexOf(k, i + 1);
  }
  return false;
}
