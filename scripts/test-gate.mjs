// Tests du gate éditorial + similarité de titres (node scripts/test-gate.mjs)
import assert from 'node:assert/strict';
import { evaluateItem, normalizeRules, DEFAULT_RULES, titleSimilarity, isSameStory, feedPillar, isIntlAllowed } from '../worker/index.js';

const now = Date.parse('2026-12-26T12:00:00Z');
const rules = normalizeRules({
  version: 1,
  blockKeywords: DEFAULT_RULES.blockKeywords.length ? DEFAULT_RULES.blockKeywords : ['horoscope', 'harry potter', 'code promo'],
  intlAllow: DEFAULT_RULES.intlAllow
});
// fixture simple même si rules.json local est vide
const r2 = normalizeRules({ blockKeywords: ['horoscope', 'harry potter', 'code promo'], intlAllow: DEFAULT_RULES.intlAllow.concat(['الرباط']) });

function item(over) {
  return Object.assign({
    title: 'Titre de test',
    bodyText: '',
    categories: [],
    feed: { name: 'Hespress', url: 'https://hespress.com/rss', lang: 'ar', category: 'SPORT', pillar: 'maroc', priority: 8 },
    date: new Date(now - 2 * 3600 * 1000)
  }, over || {});
}

// 1) pilier maroc accepté, score élevé
{
  const g = evaluateItem(item(), r2, now);
  assert.equal(g.accept, true);
  assert.equal(g.pillar, 'maroc');
  assert.ok(g.score > 60, 'score maroc attendu > 60, reçu ' + g.score);
}

// 2) mot-clé bloqué refusé
{
  const g = evaluateItem(item({ title: 'Horoscope du jour : les signes chanceux' }), r2, now);
  assert.equal(g.accept, false);
  assert.match(g.reason, /blocage/);
}

// 3) flux intl sans lien Maroc/Afrique refusé
{
  const g = evaluateItem(item({ title: 'Tempête hivernale aux États-Unis : records de neige', feed: { name: 'BBC News', lang: 'en', category: 'CULTURE', pillar: 'intl', priority: 5 } }), r2, now);
  assert.equal(g.accept, false);
  assert.match(g.reason, /hors périmètre/);
}

// 4) flux intl avec mention Maroc accepté (périmètre)
{
  const g = evaluateItem(item({ title: 'Morocco hosts international summit on water', feed: { name: 'BBC News', lang: 'en', category: 'CULTURE', pillar: 'intl', priority: 5 } }), r2, now);
  assert.equal(g.accept, true);
  assert.equal(g.pillar, 'intl');
}

// 5) flux intl mention Afrique accepté
{
  const g = evaluateItem(item({ title: 'African economies outlook 2027', feed: { name: 'Guardian World', lang: 'en', category: 'ÉCONOMIE', pillar: 'intl', priority: 5 } }), r2, now);
  assert.equal(g.accept, true);
}

// 6) flux intl mention arabe (الرباط) accepté
{
  const g = evaluateItem(item({ title: 'توقيف متهمين في الرباط', feed: { name: 'Sky News Arabia', lang: 'ar', category: 'CULTURE', pillar: 'intl', priority: 5 } }), r2, now);
  assert.equal(g.accept, true);
}

// 7) flux sans pilier : source marocaine reste maroc, source inconnue passe en intl filtré
{
  assert.equal(feedPillar({ name: 'Hespress Sport', category: 'SPORT' }), 'football');
  assert.equal(feedPillar({ name: 'Le Matin', category: 'ÉCONOMIE' }), 'economie');
  assert.equal(feedPillar({ name: 'Aujourd’hui le Maroc' }), 'maroc');
  assert.equal(feedPillar({ name: 'Random Blog', category: 'CULTURE' }), 'intl');
  const g = evaluateItem(item({ title: 'Recette de cuisine italienne', feed: { name: 'Random Blog', category: 'CULTURE', priority: 5 } }), r2, now);
  assert.equal(g.accept, false);
}

// 8) similarité : même événement reformulé
{
  const a = 'Le Maroc et l’Espagne à l’honneur dans le bilan FIFA 2026';
  const b = 'Bilan FIFA 2026 : le Maroc et l’Espagne à l’honneur';
  const c = 'Le Kawkab Marrakech affronte le FUS Rabat pour la tête du championnat';
  assert.ok(titleSimilarity(a, b) >= 0.55, 'similarité même histoire = ' + titleSimilarity(a, b));
  assert.ok(isSameStory(a, b));
  assert.equal(isSameStory(a, c), false, 'histoires différentes simil=' + titleSimilarity(a, c));
}

// 9) normalisation des règles
{
  const n = normalizeRules({ blockKeywords: ['  Horoscope ', 'HOROSCOPE', ''], intlAllow: ['États-Unis'] });
  assert.deepEqual(n.blockKeywords, ['horoscope']);
  assert.deepEqual(n.intlAllow, ['etats-unis']);
  assert.equal(isIntlAllowed('les etats-unis annoncent', n), 'etats-unis');
}

console.log('test-gate: 9 suites OK');
