/**
 * LE FIL — veille RSS multi-sources → réécriture Gemini (FR/EN/AR) → data/posts/<slug>.json
 *
 * Variables d'environnement :
 *   GEMINI_API_KEY   (obligatoire) clé API Google Gemini
 *   GEMINI_MODEL     (optionnel)  défaut : gemini-2.5-flash
 *   MAX_PER_RUN      (optionnel)  nb max d'articles publiés par exécution, défaut : 2
 *   MAX_PER_FEED     (optionnel)  nb max d'articles pris dans un même flux par exécution, défaut : 1
 *   MAX_AGE_HOURS    (optionnel)  âge max d'un article source, défaut : 36
 *   DRY_RUN=1        (optionnel)  n'appelle pas Gemini, n'écrit rien : liste juste les candidats
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Parser from 'rss-parser';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const POSTS_DIR = join(ROOT, 'data', 'posts');
const SEEN_FILE = join(ROOT, 'data', 'seen.json');
const FEEDS_FILE = join(ROOT, 'feeds.json');

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
let GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
let geminiModelsCache = null;
const triedModels = new Set();
const GEMINI_API_BASE = process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com/v1beta';
const MAX_PER_RUN = Math.max(1, parseInt(process.env.MAX_PER_RUN || '2', 10) || 2);
const MAX_PER_FEED = Math.max(1, parseInt(process.env.MAX_PER_FEED || '1', 10) || 1);
const MAX_AGE_HOURS = Number(process.env.MAX_AGE_HOURS || 36) || 36;
const DRY_RUN = process.env.DRY_RUN === '1';
const SEEN_MAX = 6000;
const CATEGORIES = ['CULTURE', 'SPORT', 'ÉCONOMIE'];
const LANGS = ['fr', 'en', 'ar'];
const UA = 'Mozilla/5.0 (compatible; LeFilBot/1.0; +https://github.com/aimanelahroussi-wq/lefil-site)';

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

/* ---------- texte ---------- */
function stripAccents(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
function normTitle(s) {
  return stripAccents(s).toLowerCase().replace(/[^a-z0-9\u0600-\u06FF]+/g, ' ').trim();
}
function slugify(s) {
  return stripAccents(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56)
    .replace(/-+$/g, '');
}
function sha1(s) {
  return createHash('sha1').update(String(s)).digest('hex');
}
function decodeEntities(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(parseInt(n, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}
function stripHtml(html) {
  return decodeEntities(String(html || '').replace(/<(script|style|iframe)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}
/* Extrait le texte de l'article source depuis sa page HTML (pour les flux qui ne donnent qu'un court résumé). */
function extractArticleText(html) {
  const clean = String(html || '')
    .replace(/<(script|style|noscript|svg|header|footer|nav|aside|form|figure)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  const seen = new Set();
  const paras = [];
  for (const m of clean.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)) {
    const t = stripHtml(m[1]);
    if (t.length < 60) continue;
    if (/[{}]|font-|function\s*\(|window\.|@media|cookie|newsletter|abonnez-vous|déjà abonné|deja abonne|lisez aussi|sur le même sujet|partager|share on|sign up|sauvegarder un article|consulter sur tous vos appareils|connectez-vous pour/i.test(t)) continue;
    const k = t.slice(0, 80).toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    paras.push(t);
  }
  return paras.join('\n\n').slice(0, 9000);
}

async function enrichBodyText(it) {
  const rssText = String(it.bodyText || '');
  if (/^https?:\/\//i.test(it.link || '') && !it.pageImage) {
    try {
      const res = await fetch(it.link, {
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
          'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8,ar;q=0.7'
        }
      });
      if (res.ok) {
        const pageHtml = (await res.text()).slice(0, 400000);
        const pageImage = extractPageImage(pageHtml);
        if (pageImage && isValidImage(pageImage)) it.pageImage = pageImage;
        const pageText = extractArticleText(pageHtml);
        if (pageText.length > rssText.length) return pageText;
      }
    } catch (e) {}
  }
  return rssText;
}
function cleanTitle(s) {
  return stripHtml(s).replace(/\s+/g, ' ').trim();
}
/* Nettoie le HTML produit par Gemini : seuls des tags simples sont autorisés. */
function sanitizeHtml(html) {
  let out = String(html || '').trim();
  out = out.replace(/```(?:html)?/gi, '').trim();
  out = out.replace(/<(script|style|iframe|object|embed|form|input)[\s\S]*?<\/\1>/gi, '');
  out = out.replace(/<\/?(script|style|iframe|object|embed|form|input)[^>]*>/gi, '');
  out = out.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  out = out.replace(/\sstyle\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  // ne garde que les tags autorisés
  const allowed = /^(p|h2|h3|blockquote|ul|ol|li|strong|em|b|i|a|br)$/i;
  out = out.replace(/<\/?([a-z0-9]+)([^>]*)>/gi, (m, tag, attrs) => {
    if (!allowed.test(tag)) return '';
    if (/^a$/i.test(tag) && !/^<\//.test(m)) {
      const href = /href\s*=\s*["'](https?:\/\/[^"']+)["']/i.exec(attrs);
      return href ? `<a href="${href[1]}" target="_blank" rel="noopener">` : '<a>';
    }
    return /^<\//.test(m) ? `</${tag.toLowerCase()}>` : `<${tag.toLowerCase()}>`;
  });
  return out.trim();
}
function wordCount(html) {
  return stripHtml(html).split(/\s+/).filter(Boolean).length;
}

/* ---------- état des articles déjà vus ---------- */
function loadSeen() {
  if (!existsSync(SEEN_FILE)) return {};
  try {
    const j = JSON.parse(readFileSync(SEEN_FILE, 'utf8').replace(/^\uFEFF/, ''));
    if (j && typeof j.seen === 'object' && j.seen) return j.seen;
    if (j && typeof j === 'object') return j;
  } catch (e) {
    console.warn('seen.json illisible, on repart à zéro : ' + e.message);
  }
  return {};
}
function saveSeen(seen) {
  const entries = Object.entries(seen)
    .sort((a, b) => String(b[1]).localeCompare(String(a[1])))
    .slice(0, SEEN_MAX);
  const obj = Object.fromEntries(entries);
  writeFileSync(SEEN_FILE, JSON.stringify({ updated: new Date().toISOString(), seen: obj }, null, 2) + '\n', 'utf8');
}

/* ---------- RSS ---------- */
const parser = new Parser({
  customFields: {
    item: [
      ['media:content', 'mediaContent', { keepArray: true }],
      ['media:thumbnail', 'mediaThumbnail', { keepArray: true }],
      ['content:encoded', 'contentEncoded'],
      ['dc:creator', 'dcCreator']
    ]
  }
});

async function fetchFeed(feed) {
  const res = await fetch(feed.url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(15000),
    headers: {
      'User-Agent': UA,
      'Accept': 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5'
    }
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const xml = await res.text();
  const parsed = await parser.parseString(xml);
  return parsed.items || [];
}

function dateOf(item) {
  const raw = item.isoDate || item.pubDate || item.date || '';
  const d = new Date(raw);
  return isNaN(d.getTime()) ? null : d;
}

function pickImage(it) {
  const cands = [];
  if (it.enclosure && it.enclosure.url) cands.push(it.enclosure.url);
  const arr = (v) => (Array.isArray(v) ? v : v ? [v] : []);
  for (const m of arr(it.mediaContent)) if (m && m.$ && m.$.url) cands.push(m.$.url);
  for (const m of arr(it.mediaThumbnail)) if (m && m.$ && m.$.url) cands.push(m.$.url);
  const html = it.contentEncoded || it.content || '';
  const im = String(html).match(/<img[^>]+src=["']([^"']+)["']/i);
  if (im) cands.push(decodeEntities(im[1]));
  return cands.find((u) => /^https?:\/\//i.test(u) && !/\.svg(\?|$)/i.test(u) && !/1x1|pixel|tracker|favicon/i.test(u)) || '';
}

/* Extrait une image de l'article source (og:image, twitter:image, première vraie image). */
function extractPageImage(html) {
  const clean = String(html || '');
  const og = clean.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
  if (og) return decodeEntities(og[1]);
  const tw = clean.match(/<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i);
  if (tw) return decodeEntities(tw[1]);
  const im = clean.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (im) return decodeEntities(im[1]);
  return '';
}

function isValidImage(u) {
  return /^https?:\/\//i.test(u) && !/\.svg(\?|$)/i.test(u) && !/1x1|pixel|tracker|favicon|logo\./i.test(u);
}

async function mapLimit(list, limit, fn) {
  const results = new Array(list.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (true) {
      const i = next++;
      if (i >= list.length) return;
      results[i] = await fn(list[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

/* ---------- Gemini ---------- */
const SYSTEM_PROMPT = `Tu es rédacteur pour LE FIL, un média d'actualité brut, direct et sans filtre.
À partir de l'article source fourni (flux RSS), tu rédiges une fiche pour le site dans TROIS langues : français (fr), anglais (en) et arabe (ar).

RÈGLES STRICTES
1. Fidélité absolue à la source : n'invente aucun fait, chiffre, nom, date, lieu ou citation. Développe uniquement ce qui est présent dans le contenu fourni (reformule, structure, explique ce qui y est dit), n'ajoute aucune information extérieure. Si le contenu fourni est vraiment trop court, fais plus court plutôt que d'inventer.
2. Ton neutre, factuel, journalistique, phrases courtes et directes. Pas de sensationnalisme, pas d'éditorial, pas d'opinion.
3. Pour chaque langue :
   - title : 12 mots maximum, sans point final, sans guillemets autour.
   - excerpt : chapeau de 1 à 2 phrases.
   - contentHtml : développe au maximum ce que dit la source, sans rien inventer. Si la source fait au moins 1 500 caractères : rédige 450 à 600 mots, 8 à 12 paragraphes <p>…</p> et 2 sous-titres <h2>…</h2>. Si la source est plus courte : 250 à 350 mots et 1 ou 2 sous-titres. Cite ou reformule chaque information de la source, explique son contexte et ses implications telles qu'elles figurent dans la source ; ne t'arrête pas avant la longueur demandée. Éventuellement une citation <blockquote>…</blockquote>. HTML simple uniquement : <p>, <h2>, <h3>, <blockquote>, <ul>, <li>, <strong>, <a>. Aucun attribut, aucun style, aucun Markdown, aucun lien externe.
   - category : EXACTEMENT une valeur parmi CULTURE, SPORT, ÉCONOMIE. La catégorie indicative du flux est un indice, pas une obligation si le sujet appartient clairement à une autre.
   - readingTime : estimation en minutes, format "3 MIN" (nombre entier de 1 à 9).
4. Les trois versions (fr, en, ar) disent la même chose. L'arabe est en arabe standard moderne. L'anglais et le français sont naturels, pas une traduction mot à mot.
5. Réponds UNIQUEMENT avec ce format texte, sans Markdown, sans balises de code, sans phrase avant ou après, en commençant par ===fr=== et en terminant par le contenu arabe :
===fr===
TITLE: titre en français
EXCERPT: chapeau en français
CATEGORY: CULTURE
READING: 3 MIN
CONTENT:
<p>…</p><h2>…</h2><p>…</p>
===en===
TITLE: titre en anglais
EXCERPT: chapeau en anglais
CATEGORY: CULTURE
READING: 3 MIN
CONTENT:
<p>…</p><h2>…</h2><p>…</p>
===ar===
TITLE: titre en arabe
EXCERPT: chapeau en arabe
CATEGORY: CULTURE
READING: 3 MIN
CONTENT:
<p>…</p><h2>…</h2><p>…</p>`;

function buildUserPrompt(it, extra) {
  const text = String(it.bodyText || '').slice(0, 9000) || '(aucun contenu détaillé fourni — appuie-toi uniquement sur le titre, la description et les catégories du flux)';
  const target = String(it.bodyText || '').length >= 1500 ? '450 à 600 mots par langue (8 à 12 paragraphes, 2 sous-titres)' : '250 à 350 mots par langue';
  return 'Source : ' + it.feed.name + '\n'
    + 'Catégorie indicative du flux : ' + (it.feed.category || 'aucune (déduis-la)') + '\n'
    + 'Langue de la source : ' + (it.feed.lang || 'inconnue') + '\n'
    + 'Date de publication : ' + it.date.toISOString() + '\n'
    + 'Titre source : ' + it.title + '\n'
    + 'Lien source : ' + (it.link || '') + '\n'
    + 'Catégories du flux : ' + (it.categories || []).join(', ') + '\n'
    + 'Longueur cible : ' + target + '\n'
    + (extra ? extra + '\n' : '')
    + '\nContenu source :\n' + text;
}

/* Liste les modèles réellement utilisables avec cette clé (cache en mémoire). */
async function getGeminiModels() {
  if (geminiModelsCache) return geminiModelsCache;
  const base = GEMINI_API_BASE.replace(/\/$/, '');
  const res = await fetch(base + '/models?key=' + encodeURIComponent(GEMINI_API_KEY), { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error('ListModels HTTP ' + res.status + ' : ' + (await res.text()).slice(0, 300));
  const j = await res.json();
  geminiModelsCache = (j.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => String(m.name || '').replace(/^models\//, ''))
    .filter(Boolean);
  return geminiModelsCache;
}

/* Choisit le prochain modèle à essayer, jamais deux fois le même. */
async function nextGeminiModel() {
  const all = await getGeminiModels();
  const prefs = [
    'gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-flash-latest', 'gemini-3-flash',
    'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash', 'gemini-2.0-flash-lite', 'gemini-pro-latest'
  ];
  const ordered = [];
  for (const p of prefs) if (all.includes(p) && !triedModels.has(p)) ordered.push(p);
  for (const m of all) if (!triedModels.has(m) && /flash/i.test(m) && !/thinking|image|tts|audio|embed|live|vision|robotics/i.test(m)) ordered.push(m);
  for (const m of all) if (!triedModels.has(m)) ordered.push(m);
  return ordered[0] || null;
}

async function callGemini(it, extra) {
  const body = {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: buildUserPrompt(it, extra) }] }],
    generationConfig: { temperature: 0.4, maxOutputTokens: 16384 }
  };
  let lastErr = null;
  for (let switchCount = 0; switchCount < 5; switchCount++) {
    triedModels.add(GEMINI_MODEL);
    try {
      return await callGeminiWithModel(body, 4);
    } catch (e) {
      lastErr = e;
      if (!e.modelMissing && !e.modelBusy) throw e;
      let picked = null;
      try {
        picked = await nextGeminiModel();
      } catch (le) {
        throw new Error(e.message + ' | puis échec liste des modèles : ' + le.message);
      }
      if (!picked) break;
      console.warn('  modèle ' + GEMINI_MODEL + ' indisponible → bascule sur ' + picked);
      GEMINI_MODEL = picked;
    }
  }
  throw lastErr;
}

async function callGeminiWithModel(body, maxAttempts) {
  const base = GEMINI_API_BASE.replace(/\/$/, '');
  const url = base + '/models/' + encodeURIComponent(GEMINI_MODEL) + ':generateContent?key=' + encodeURIComponent(GEMINI_API_KEY);
  let lastErr = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (attempt > 0) await sleep(attempt === 1 ? 10000 : attempt === 2 ? 30000 : 60000);
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120000)
      });
    } catch (e) {
      lastErr = e;
      continue;
    }
    if (res.ok) {
      const j = await res.json();
      const cand = j && j.candidates && j.candidates[0];
      const text = cand && cand.content && Array.isArray(cand.content.parts)
        ? cand.content.parts.filter((p) => p && !p.thought).map((p) => p.text || '').join('')
        : '';
      if (!text.trim()) {
        throw new Error('réponse Gemini vide (' + (j && j.promptFeedback ? JSON.stringify(j.promptFeedback).slice(0, 120) : 'finishReason=' + (cand && cand.finishReason)) + ')');
      }
      if (cand && cand.finishReason === 'MAX_TOKENS') {
        throw new Error('réponse Gemini tronquée (MAX_TOKENS) — article réessayé au prochain passage');
      }
      return text;
    }
    const errText = (await res.text()).slice(0, 400);
    lastErr = new Error('Gemini HTTP ' + res.status + ' [' + GEMINI_MODEL + '] : ' + errText);
    // modèle inconnu ou retiré → on passe au modèle suivant
    if (res.status === 404) { lastErr.modelMissing = true; throw lastErr; }
    if (res.status === 503) lastErr.modelBusy = true;
    if (res.status === 429 || res.status >= 500) continue;
    throw lastErr;
  }
  throw lastErr;
}

/* Répare un JSON Gemini légèrement mal formé : guillemets non échappés dans un texte, retours à la ligne littéraux. */
function repairJson(s) {
  let out = '';
  let inStr = false;
  let esc = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (!inStr) {
      if (c === '"') { inStr = true; }
      out += c;
      continue;
    }
    if (esc) { out += c; esc = false; continue; }
    if (c === '\\') { out += c; esc = true; continue; }
    if (c === '\n') { out += '\\n'; continue; }
    if (c === '\r') { continue; }
    if (c === '\t') { out += '\\t'; continue; }
    if (c === '"') {
      let j = i + 1;
      while (j < s.length && /\s/.test(s[j])) j++;
      const nx = s[j];
      if (nx === undefined || nx === ',' || nx === ':' || nx === '}' || nx === ']') { out += '"'; inStr = false; }
      else { out += '\\"'; }
      continue;
    }
    out += c;
  }
  return out;
}

function parseStories(text) {
  const raw = String(text || '').trim();
  // Format texte simple : ===fr=== / TITLE: / ... / CONTENT: puis HTML. Pas de JSON à décoder.
  const blocks = {};
  const matches = [...raw.matchAll(/^===\s*(fr|en|ar)\s*===\s*$/gmi)];
  if (matches.length) {
    for (let i = 0; i < matches.length; i++) {
      const lang = matches[i][1].toLowerCase();
      const start = matches[i].index + matches[i][0].length;
      const end = i + 1 < matches.length ? matches[i + 1].index : raw.length;
      const chunk = raw.slice(start, end).trim();
      const cm = /^CONTENT\s*:\s*/mi.exec(chunk);
      if (!cm) continue;
      const head = chunk.slice(0, cm.index);
      const bodyStart = cm.index + cm[0].length;
      let contentHtml = chunk.slice(bodyStart).trim();
      contentHtml = contentHtml.replace(/^```(?:html)?\s*/i, '').replace(/```\s*$/i, '').trim().replace(/^===\s*(fr|en|ar)\s*===\s*$/gmi, '').trim();
      const get = (k) => {
        const m = new RegExp('^' + k + '\\s*:\\s*(.*)$', 'mi').exec(head);
        return m ? m[1].trim() : '';
      };
      blocks[lang] = { lang, title: get('TITLE'), excerpt: get('EXCERPT'), category: get('CATEGORY'), readingTime: get('READING'), contentHtml };
    }
    const list = LANGS.map((l) => blocks[l]).filter(Boolean);
    if (list.length) return list;
  }
  // Ancien format JSON (au cas où)
  let t = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) t = t.slice(a, b + 1);
  let data;
  try {
    data = JSON.parse(t);
  } catch (e) {
    data = JSON.parse(repairJson(t));
  }
  const stories = Array.isArray(data.stories) ? data.stories : [];
  if (!stories.length) throw new Error('réponse Gemini illisible (format attendu ===fr=== / ===en=== / ===ar===)');
  return stories;
}

function normalizeFeedCategory(raw) {
  const s = stripAccents(String(raw || '')).toUpperCase().trim();
  if (!s) return '';
  if (/\bSPORT\b/.test(s)) return 'SPORT';
  if (/^(ÉCONOMIE|ECONOMIE|ECO)/.test(s)) return 'ÉCONOMIE';
  if (/^CULT/.test(s)) return 'CULTURE';
  return '';
}

function classifyCategory(it, story) {
  // Flux spécialisé (SPORT / CULTURE / ÉCONOMIE dans feeds.json) : fiable, on le garde.
  const feedCat = normalizeFeedCategory(it.feed.category);
  if (feedCat) return feedCat;
  const text = stripAccents([story.title, story.excerpt, stripHtml(story.content), it.feed.name, (it.categories || []).join(' ')].join(' ')).toLowerCase();
  const count = (re) => (text.match(re) || []).length;
  const sport = count(/\b(sport|sports|match|matches|football|rugby|tennis|basket|handball|volley|cyclisme|athletisme|marathon|boxe|ufc|mma|formule 1|f1|grand prix|ligue|championnat|coupe|mercato|transfert|joueur|joueuse|entraineur|club|psg|olympique|equipe de france|premier league|liga|serie a|bundesliga|nba|roland-garros|wimbledon|tour de france|blessure|selectionneur|goal|buts?|finale|demi-finale|quart de finale|medaille|olympique|olympiques|champions league|europa league|boxeur|titre mondial)\b/g);
  const culture = count(/\b(culture|culturel|film|films|cinema|serie|series|musique|album|chanson|concert|festival|livre|livres|roman|ecrivain|auteur|exposition|musee|theatre|art|arts|peintre|acteur|actrice|realisateur|realisatrice|people|celebrite|celebrites|jeu video|jeux video|manga|anime|bande dessinee|bd|netflix|oscar|oscars|cesar|cesars|grammy|mode|defile|photographe|photographie|opera|danse|ballet|prix goncourt|prix litteraire|serie tv|tele|television|emission|podcast|influenceur|youtubeur|tiktok|marvel|disney|hollywood|chanteur|chanteuse|rappeur|rappeuse|dj|festival|biennale|galerie|sculpteur|architecte|architecture|patrimoine|heritage|louvre|orsay|versailles|beaux-arts)\b/g);
  const eco = count(/\b(economie|economique|economiques|marche|marches|bourse|actions?|inflation|banque|banques|taux|pib|croissance|chomage|emploi|budget|dette|impot|impots|taxe|taxes|entreprise|entreprises|industrie|industriel|commerce|exportations?|importations?|investissement|investissements|finance|financier|financiere|credit|salaire|salaires|prix|petrole|gaz|energie|energetique|euro|dollar|yuan|crypto|cryptomonnaie|bitcoin|start-up|startup|business|benefice|benefices|chiffre d'affaires|fusion|acquisition|licenciement|licenciements|greve|syndicat|consommation|consommateur|consommateurs|immobilier|logement|loyer|loyers|retraite|retraites|pouvoir d'achat|tva|fisc|fiscal|fiscalite|douane|douanes|contrat|commande|production|usine|usines|ventes|vente|resultats|bilan|tourisme|transport|transport maritime|aerien|aviation|petrolier|gazier|electricite|nucleaire|eolien|solaire|matieres premieres|or|argent|cours|indice|cac 40|nasdaq|dow jones|wall street|fmi|bce|fed|ocde|omc|opep)\b/g);
  const scores = { SPORT: sport, CULTURE: culture, 'ÉCONOMIE': eco };
  const best = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  if (best[1] > 0) return best[0];
  // Aucun mot-clé clair : on garde la catégorie choisie par Gemini si valide
  const raw = normalizeFeedCategory(story.category);
  if (raw) return raw;
  return 'CULTURE';
}

function normalizeCategory(raw, fallback) {
  const s = stripAccents(String(raw || '')).toUpperCase().trim();
  if (/SPORT/.test(s)) return 'SPORT';
  if (/CULTURE|ART|CINEMA|MUSIQUE|LIVRE|MEDIA|TECH/.test(s)) return 'CULTURE';
  if (/ECO|FINANCE|BUSINESS|ECONOMIE|MARCHE|ENTREPRISE/.test(s)) return 'ÉCONOMIE';
  const fb = stripAccents(String(fallback || '')).toUpperCase();
  if (CATEGORIES.includes(fb)) return fb;
  return 'CULTURE';
}

function cleanStory(s) {
  if (!s || typeof s !== 'object') return null;
  const lang = String(s.lang || '').toLowerCase().slice(0, 2);
  if (!LANGS.includes(lang)) return null;
  const title = stripHtml(s.title).replace(/\s+/g, ' ').trim().slice(0, 160);
  const excerpt = stripHtml(s.excerpt).replace(/\s+/g, ' ').trim().slice(0, 400);
  const content = sanitizeHtml(s.contentHtml);
  if (!title || !excerpt || wordCount(content) < 25) return null;
  let rt = String(s.readingTime || '').trim().toUpperCase();
  if (!/^[1-9]\d? MIN$/.test(rt)) rt = Math.max(1, Math.min(15, Math.ceil(wordCount(content) / 200))) + ' MIN';
  return { lang, title, excerpt, content, category: String(s.category || '').trim(), readingTime: rt };
}

/* ---------- publication ---------- */
function buildPost(it, story, storyBase) {
  const base = slugify(story.title) || storyBase || 'article';
  const suffix = sha1(it.link || it.title).slice(0, 6);
  const slug = base + '-' + suffix + '-' + story.lang;
  const image = it.pageImage || pickImage(it.raw);
  const post = {
    slug,
    title: story.title,
    excerpt: story.excerpt,
    content: story.content,
    category: classifyCategory(it, story),
    lang: story.lang,
    author: 'Rédaction',
    date: it.date.toISOString(),
    readingTime: story.readingTime,
    image,
    imageCaption: '',
    sourceUrl: it.link || '',
    sourceTitle: it.raw.dcCreator || it.raw.creator || it.feed.name || ''
  };
  return post;
}

async function processItem(it) {
  const sourceLen = String(it.bodyText || '').length;
  const cleanAll = (text) => parseStories(text).map(cleanStory).filter(Boolean);
  let stories = cleanAll(await callGemini(it));
  const frSt = stories.find((s) => s.lang === 'fr') || stories[0];
  if (sourceLen >= 1500 && frSt && wordCount(frSt.content) < 320) {
    console.warn('    trop court (' + wordCount(frSt.content) + ' mots) → seconde tentative');
    const retry = await callGemini(it, 'IMPORTANT : ta réponse précédente était trop courte. Développe beaucoup plus à partir du contenu source, sans rien inventer. Respecte la longueur cible (450 à 600 mots par langue).');
    stories = cleanAll(retry);
  }
  if (!stories.length) throw new Error('aucune story valide dans la réponse Gemini');
  // assure les 3 langues quand c'est possible, sans doublon
  const byLang = new Map();
  for (const s of stories) if (!byLang.has(s.lang)) byLang.set(s.lang, s);
  const fr = byLang.get('fr') || [...byLang.values()][0];
  const storyBase = (fr && slugify(fr.title)) || 'article';
  mkdirSync(POSTS_DIR, { recursive: true });
  const written = [];
  let existing = 0;
  for (const lang of LANGS) {
    const st = byLang.get(lang);
    if (!st) continue;
    const post = buildPost(it, st, storyBase);
    const file = join(POSTS_DIR, post.slug + '.json');
    if (existsSync(file)) {
      existing++;
      continue;
    }
    writeFileSync(file, JSON.stringify(post, null, 2) + '\n', 'utf8');
    written.push(post.lang + ':' + post.slug);
  }
  if (!written.length && existing) return ['déjà présents (' + existing + ')'];
  if (!written.length) throw new Error('aucun fichier écrit');
  return written;
}

/* ---------- principal ---------- */
async function main() {
  if (!DRY_RUN && !GEMINI_API_KEY) {
    console.error('ERREUR : GEMINI_API_KEY manquant. Ajoutez-le dans GitHub → Settings → Secrets and variables → Actions → New repository secret.');
    process.exit(1);
  }
  const feeds = JSON.parse(readFileSync(FEEDS_FILE, 'utf8')).feeds || [];
  const seen = loadSeen();
  const now = Date.now();
  console.log('LE FIL — veille sur ' + feeds.length + ' flux (max ' + MAX_PER_RUN + ' articles, âge max ' + MAX_AGE_HOURS + ' h)');

  const feedErrors = [];
  const results = await mapLimit(feeds, 8, async (feed) => {
    try {
      return { feed, items: await fetchFeed(feed) };
    } catch (e) {
      console.warn('  flux KO : ' + feed.name + ' — ' + e.message);
      feedErrors.push(feed.name + ' : ' + e.message);
      return null;
    }
  });

  // tous les items frais, dédupliqués par titre normalisé
  const items = [];
  const batchKeys = new Set();
  for (const r of results) {
    if (!r) continue;
    for (const raw of r.items) {
      const d = dateOf(raw);
      if (!d) continue;
      const title = cleanTitle(raw.title);
      if (!title) continue;
      const nt = normTitle(title);
      const key = 't:' + (nt ? nt.slice(0, 90) : sha1(raw.link || title));
      if (batchKeys.has(key)) continue;
      batchKeys.add(key);
      const ageH = (now - d.getTime()) / 36e5;
      const bodyText = String(raw.contentSnippet || '').trim() || stripHtml(raw.contentEncoded || raw.content || raw.summary || '');
      items.push({
        feed: r.feed, raw, title, link: raw.link || '', key, date: d,
        fresh: ageH <= MAX_AGE_HOURS && ageH >= -6,
        bodyText, categories: raw.categories || []
      });
    }
  }

  items.sort((a, b) => b.date - a.date);
  const perFeed = new Map();
  const selected = [];
  for (const it of items) {
    if (!it.fresh) continue;
    if (seen[it.key]) continue;
    if (selected.length >= MAX_PER_RUN) break;
    const c = perFeed.get(it.feed.url) || 0;
    if (c >= MAX_PER_FEED) continue;
    perFeed.set(it.feed.url, c + 1);
    selected.push(it);
  }

  console.log('  ' + items.length + ' items lus, ' + selected.length + ' candidats retenus');
  if (DRY_RUN) {
    for (const it of selected) console.log('  [DRY] ' + it.feed.name + ' | ' + it.date.toISOString() + ' | ' + it.title);
    return;
  }

  // tous les items lus cette fois sont marqués vus (les non retenus ne seront pas publiés plus tard)
  for (const it of items) if (!seen[it.key]) seen[it.key] = it.date.toISOString();

  let published = 0;
  let failed = 0;
  const failures = [];
  for (const it of selected) {
    try {
      console.log('  → réécriture : ' + it.title);
      it.bodyText = await enrichBodyText(it);
      console.log('    source : ' + it.bodyText.length + ' caractères');
      const written = await processItem(it);
      published += written.length;
      console.log('    OK ' + written.join(' · '));
    } catch (e) {
      failed++;
      delete seen[it.key]; // sera retenté à la prochaine exécution
      failures.push({ feed: it.feed.name, title: it.title.slice(0, 120), error: String(e && e.message ? e.message : e).slice(0, 700) });
      console.warn('    ÉCHEC : ' + e.message);
    }
    saveSeen(seen);
  }
  saveSeen(seen);
  try {
    const report = {
      at: new Date().toISOString(),
      model: GEMINI_MODEL,
      feeds: feeds.length,
      feedsFailed: feedErrors.slice(0, 20),
      itemsRead: items.length,
      candidates: selected.length,
      publishedFiles: published,
      failed,
      failures
    };
    writeFileSync(join(ROOT, 'data', 'last-run.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  } catch (e) { /* ignore */ }
  console.log('Terminé : ' + published + ' fichier(s) article écrit(s), ' + failed + ' échec(s).');
  if (process.env.GITHUB_OUTPUT) {
    try {
      const fs = await import('node:fs');
      fs.appendFileSync(process.env.GITHUB_OUTPUT, 'published=' + published + '\nfailed=' + failed + '\n');
    } catch (e) { /* ignore */ }
  }
}

main().catch((e) => {
  console.error('ERREUR FATALE : ' + (e && e.stack ? e.stack : e));
  process.exit(1);
});
