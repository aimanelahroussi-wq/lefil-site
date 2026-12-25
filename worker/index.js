/**
 * Scoop212 — Cloudflare Worker
 *  - sert les fichiers statiques du site (assets)
 *  - cron (scheduled) : flux RSS -> Gemini FR/EN/AR -> commit GitHub (data/posts/*.json)
 *
 * Secrets à définir dans Cloudflare → Worker lefil-site → Settings → Variables and Secrets :
 *   GEMINI_API_KEY   (obligatoire) clé Google AI Studio — seul fournisseur IA (modèles de secours inclus)
 *   GITHUB_TOKEN     (obligatoire) fine-grained PAT sur aimanelahroussi-wq/lefil-site, Contents: Read and write
 *   CRON_KEY         (optionnel) mot de passe pour déclencher à la main : /__cron?key=CRON_KEY
 *   TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID (optionnel) alertes + approbation des articles (boutons Publier / Rejeter)
 *   TELEGRAM_WEBHOOK_SECRET (optionnel) secret du webhook Telegram (défaut : dérivé de CRON_KEY)
 *   FIRECRAWL_API_KEY   (optionnel) clé firecrawl.dev — scrape complet de la page source avant Gemini (meilleur texte d'entrée)
 *   Approbation : data/control.json { "requireApproval": false } pour republier directement (défaut : true)
 *   Le webhook Telegram est enregistré automatiquement par le cron ; manuel : GET /__telegram?key=CRON_KEY&set=1
 *   X_ACCESS_TOKEN   (optionnel) token OAuth2 user (write) pour poster sur X
 *   FB_PAGE_TOKEN + FB_PAGE_ID (optionnel) Page Facebook (feed)
 *   IG_BUSINESS_ID   (optionnel) compte Instagram Business lié à la Page (réutilise FB_PAGE_TOKEN)
 * Contrôle manuel : data/control.json { "paused": false, "runRequest": "<ISO>" } (géré par admin.html)
 * État social : data/social.json (max 1 post/heure/plateforme, alternance FR/AR)
 * Variables optionnelles :
 *   GITHUB_REPO      défaut : aimanelahroussi-wq/lefil-site
 *   GEMINI_MODEL     défaut : gemini-3.5-flash-lite
 *   GEMINI_VISION_MODEL défaut : gemini-2.5-flash-lite (filtre anti-logo/texte des images de secours)
 */

import { TEAM_NAMES_AR } from './team-names-ar.js';

const DEFAULT_REPO = 'aimanelahroussi-wq/lefil-site';
const GITHUB_BRANCH = 'main';
const UA = 'Mozilla/5.0 (compatible; Scoop212Bot/1.0; +https://github.com/aimanelahroussi-wq/lefil-site)';
const LANGS = ['fr', 'en', 'ar'];
const CATEGORIES = ['CULTURE', 'SPORT', 'ÉCONOMIE'];

const MAX_AGE_HOURS = 24;          // âge max d'un article source
const FEED_BATCH = 4;              // flux traités par invocation (rotation automatique)
const PUBLISH_MINUTE_MOD = 5;      // publie au plus 1 article toutes les 5 min (minutes UTC % 5 === 0)
const MAX_POSTS_PER_RUN = 1;       // articles source traités par invocation
const IMAGE_CANDIDATES_MAX = 12;   // max d'images candidates testées par l'IA (sans logo/texte)
const DEFAULT_IMAGE = 'https://placehold.co/1200x630/0b274f/ffffff?text=SCOOP212'; // image par défaut garantie
const SITE_URL = 'https://lefil-site.aimanelahroussi.workers.dev';
const ALERT_AFTER = 3;             // échecs consécutifs avant alerte Telegram
const SOCIAL_MAX_PER_HOUR = 1;     // max 1 post / heure / plateforme
const SOCIAL_PLATFORMS = ['x', 'facebook', 'instagram'];

/* ================= texte ================= */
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
async function sha1Hex(s) {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(String(s)));
  let out = '';
  for (const b of new Uint8Array(buf)) out += b.toString(16).padStart(2, '0');
  return out;
}
function toBase64(str) {
  const bytes = new TextEncoder().encode(String(str));
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}
function fromBase64(b64) {
  const bin = atob(String(b64 || '').replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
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
  return decodeEntities(String(html || '').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<(script|style|iframe)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}
function cleanTitle(s) {
  return stripHtml(s).replace(/\s+/g, ' ').trim();
}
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
function extractPageImage(html) {
  const clean = String(html || '');
  const tags = clean.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const k = /(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i.exec(tag);
    const v = /content\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (k && v && /^(og:image(?::url)?|twitter:image(?::src)?|image)$/i.test(k[1].trim())) {
      return decodeEntities(v[1]).trim();
    }
  }
  const im = clean.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (im) return decodeEntities(im[1]);
  return '';
}
function isValidImage(u) {
  if (!/^https?:\/\//i.test(u)) return false;
  if (/\.(?:svg|gif|ico)(\?|$)/i.test(u)) return false;
  if (/1x1|pixel|tracker|favicon|sprite|placeholder|doubleclick|adserver/i.test(u)) return false;
  if (/(?:^|[\/_.-])(?:logo|default[_-]?img|default[_-]?image|no[_-]?image|blank)(?:[\/_.-]|$)/i.test(u)) return false;
  return true;
}
function resolveImageUrl(rel, base) {
  try {
    const x = new URL(decodeEntities(String(rel || '')).trim(), base || undefined);
    if (x.protocol !== 'http:' && x.protocol !== 'https:') return '';
    return x.href;
  } catch (e) { return ''; }
}

/* ================= images de secours (sans logo ni texte) ================= */
async function downloadImage(url) {
  if (!isValidImage(url)) return null;
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(15000),
      headers: { 'User-Agent': UA, 'Accept': 'image/avif,image/webp,image/png,image/jpeg,*/*;q=0.5' }
    });
    if (!res.ok) return null;
    let mime = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (mime === 'image/jpg') mime = 'image/jpeg';
    if (!/^image\/(jpeg|png|webp)$/.test(mime)) return null;
    const len = parseInt(res.headers.get('content-length') || '0', 10);
    if (len > 4 * 1024 * 1024) return null;
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength < 3000 || bytes.byteLength > 4 * 1024 * 1024) return null;
    return { mime, bytes };
  } catch (e) { return null; }
}
function bytesToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}
function visionModels(env) {
  const list = [];
  const pref = env.GEMINI_VISION_MODEL || 'gemini-3.5-flash-lite';
  list.push(pref);
  for (const m of ['gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-flash-latest', 'gemini-2.5-flash-lite']) {
    if (!list.includes(m)) list.push(m);
  }
  return list.slice(0, 3);
}
/* Sujet de l'article transmis au contrôle vision (titres FR + EN, sinon titre source). */
function imageTopic(it, stories) {
  const titles = [];
  for (const lang of ['fr', 'en']) {
    const st = (stories || []).find((s) => s.lang === lang);
    if (st && st.title) titles.push(String(st.title));
  }
  if (!titles.length && stories && stories[0] && stories[0].title) titles.push(String(stories[0].title));
  if (it && it.title) {
    const n = stripAccents(it.title).toLowerCase();
    if (!titles.some((t) => stripAccents(t).toLowerCase() === n)) titles.push(String(it.title));
  }
  return [...new Set(titles)].join(' | ').slice(0, 280);
}
/* Contrôle vision : l'image est-elle SANS texte/logo ET pertinente par rapport au sujet ?
   Réponses attendues : OK (propre + pertinente) · TEXTE (pertinente mais avec texte/logo) · HORS_SUJET (sans rapport). */
async function inspectImage(env, img, topic) {
  const tries = [];
  try {
    const prompt = 'You moderate images for a news website.\n'
      + 'Headline(s): ' + (topic ? '"' + topic + '"' : '(unknown)') + '\n'
      + 'Look at the image carefully, then answer with exactly ONE word:\n'
      + 'OK — the image is clearly related to the headline (it shows a person, team, club, event, place, organisation, flag, trophy, stadium or thing the headline is about) AND has NO visible text or lettering in any language, no logo, watermark, corner bug, caption bar, title card, graphic overlay, banner, social-media handle, and is not a screenshot.\n'
      + 'TEXTE — the image is related to the headline BUT contains visible text, lettering, a logo, a watermark, an overlay, or is a screenshot.\n'
      + 'HORS_SUJET — the image is unrelated to the headline (random animal, landscape, generic stock photo, unknown person or object with no connection to the headline).\n'
      + 'Answer with the single word only.';
    const body = {
      contents: [{ role: 'user', parts: [
        { inlineData: { mimeType: img.mime, data: bytesToBase64(img.bytes) } },
        { text: prompt }
      ] }],
      generationConfig: { temperature: 0, maxOutputTokens: 16 }
    };
    for (const model of await modelCandidates(env)) {
      let res;
      try {
        res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(45000)
        });
      } catch (e) { tries.push(model + ':ERR'); continue; }
      if (!res.ok) { tries.push(model + ':HTTP' + res.status); continue; }
      let j;
      try { j = await res.json(); } catch (e) { tries.push(model + ':JSON'); continue; }
      const cand = j && j.candidates && j.candidates[0];
      const text = cand && cand.content && Array.isArray(cand.content.parts)
        ? cand.content.parts.filter((p) => p && !p.thought).map((p) => p.text || '').join('')
        : '';
      const raw = stripAccents(text).toUpperCase().replace(/[^A-Z]+/g, ' ').trim().slice(0, 24);
      tries.push(model + ':' + raw);
      if (/^(OK|OUI)\b/.test(raw)) return { clean: true, relevant: true, verdict: 'ok', answer: raw, model, tries };
      if (/^(TEXTE|TEXT)\b/.test(raw)) return { clean: false, relevant: true, verdict: 'texte', answer: raw, model, tries };
      if (/^(HORS SUJET|HORS|IRRELEVANT|UNRELATED|NO)\b/.test(raw)) return { clean: false, relevant: false, verdict: 'hors_sujet', answer: raw, model, tries };
      // réponse un peu verbeuse : on cherche le mot clé où qu'il soit
      if (/\b(HORS SUJET|IRRELEVANT|UNRELATED)\b/.test(raw)) return { clean: false, relevant: false, verdict: 'hors_sujet', answer: raw, model, tries };
      if (/\bTEXTE\b/.test(raw)) return { clean: false, relevant: true, verdict: 'texte', answer: raw, model, tries };
      if (/\b(OK|OUI)\b/.test(raw)) return { clean: true, relevant: true, verdict: 'ok', answer: raw, model, tries };
    }
  } catch (e) { tries.push('ERR:' + (e && e.message ? e.message : e)); }
  return { clean: false, relevant: false, verdict: 'inconnu', answer: '', tries };
}
function decodeBingLink(raw) {
  const s = decodeEntities(String(raw || '')).trim();
  try {
    const u = new URL(s);
    if (/(^|\.)bing\.com$/i.test(u.hostname)) {
      const real = u.searchParams.get('url');
      if (real) return real;
    }
  } catch (e) {}
  return s;
}
async function bingNewsCandidates(title) {
  const out = { pages: [], images: [] };
  try {
    const res = await fetch('https://www.bing.com/news/search?q=' + encodeURIComponent(String(title || '').slice(0, 140)) + '&format=RSS&setmkt=en-US&setlang=en', {
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.8' },
      signal: AbortSignal.timeout(12000)
    });
    if (!res.ok) return out;
    const xml = await res.text();
    for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
      const block = m[1];
      const link = decodeBingLink(getTag(block, ['link']));
      if (/^https?:\/\//i.test(link) && !out.pages.includes(link)) out.pages.push(link);
      const bi = decodeEntities(getTag(block, ['News:Image', 'image'])).trim();
      const abs = bi ? resolveImageUrl(bi.replace(/^http:\/\//i, 'https://'), 'https://www.bing.com/') : '';
      if (abs && !out.images.includes(abs)) out.images.push(abs);
      if (out.pages.length >= 3 && out.images.length >= 2) break;
    }
  } catch (e) { /* pas de résultats */ }
  return { pages: out.pages.slice(0, 3), images: out.images.slice(0, 2) };
}
async function wikipediaImage(title) {
  const q = String(title || '').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!q) return '';
  try {
    const params = new URLSearchParams({
      action: 'query', generator: 'search', gsrsearch: q, gsrlimit: '2',
      prop: 'pageimages', piprop: 'thumbnail|original', pithumbsize: '1200',
      format: 'json', origin: '*'
    });
    const res = await fetch('https://en.wikipedia.org/w/api.php?' + params.toString(), {
      headers: { 'User-Agent': UA, 'Accept': 'application/json' },
      signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) return '';
    const j = await res.json();
    const pages = j && j.query && j.query.pages ? Object.values(j.query.pages) : [];
    pages.sort((a, b) => (a.index || 99) - (b.index || 99));
    for (const p of pages) {
      const u = (p.thumbnail && p.thumbnail.source) || (p.original && p.original.source) || '';
      if (u && isValidImage(u) && !/\.svg(\?|$)/i.test(u)) return u;
    }
  } catch (e) { /* rien */ }
  return '';
}

/* DuckDuckGo Images — renvoie des URL d'images directement (JSON). */
async function duckduckgoImages(title) {
  const q = String(title || '').slice(0, 120);
  if (!q) return [];
  const out = [];
  try {
    const res = await fetch('https://duckduckgo.com/i.js?q=' + encodeURIComponent(q) + '&o=json', {
      headers: { 'User-Agent': UA, 'Accept': 'application/json' },
      signal: AbortSignal.timeout(12000)
    });
    if (!res.ok) return out;
    const j = await res.json();
    const results = Array.isArray(j.results) ? j.results : [];
    for (const r of results) {
      const u = r && (r.image || r.url || r.thumbnail);
      if (u) {
        const abs = resolveImageUrl(String(u), 'https://duckduckgo.com/');
        if (abs && isValidImage(abs) && !out.includes(abs)) out.push(abs);
      }
      if (out.length >= 3) break;
    }
  } catch (e) { /* rien */ }
  return out;
}

/* Bing Images — recherche d'images classique (HTML). */
async function bingImages(title) {
  const q = String(title || '').slice(0, 120);
  if (!q) return [];
  const out = [];
  try {
    const res = await fetch('https://www.bing.com/images/search?q=' + encodeURIComponent(q) + '&form=HDRSC2&first=1&count=20', {
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.8' },
      signal: AbortSignal.timeout(12000)
    });
    if (!res.ok) return out;
    const html = await res.text();
    // m&url=... dans les métadonnées des tuiles d'images Bing
    const re = /"m"\s*:\s*\{[\s\S]*?"mediaurl"\s*:\s*"([^"]+)"[\s\S]*?\}/gi;
    let m;
    while ((m = re.exec(html)) && out.length < 4) {
      try {
        const u = decodeURIComponent(m[1].replace(/\\/g, ''));
        const abs = resolveImageUrl(u, 'https://www.bing.com/');
        if (abs && isValidImage(abs) && !out.includes(abs)) out.push(abs);
      } catch (e) {}
    }
    // fallback : src URLs directes dans  des tuiles
    if (!out.length) {
      for (const im of html.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)) {
        const abs = resolveImageUrl(im[1], 'https://www.bing.com/');
        if (abs && isValidImage(abs) && !out.includes(abs)) out.push(abs);
        if (out.length >= 4) break;
      }
    }
  } catch (e) { /* rien */ }
  return out;
}

/* Google Images — recherche d'images classique (HTML). */
async function googleImages(title) {
  const q = String(title || '').slice(0, 120);
  if (!q) return [];
  const out = [];
  try {
    const res = await fetch('https://www.google.com/search?q=' + encodeURIComponent(q) + '&tbm=isch&safe=off', {
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.8' },
      signal: AbortSignal.timeout(12000)
    });
    if (!res.ok) return out;
    const html = await res.text();
    // Google encode les URLs d'images dans des JSON imbriqués ou des 
    const re = /https?:\/\/[^"\\&]+\.(?:jpg|jpeg|png|webp)[^"\\&]*/gi;
    let m;
    while ((m = re.exec(html)) && out.length < 3) {
      try {
        const u = decodeEntities(m[0]).replace(/\\u0026/g, '&').replace(/\\/g, '');
        const abs = resolveImageUrl(u, 'https://www.google.com/');
        if (abs && isValidImage(abs) && !out.includes(abs)) out.push(abs);
      } catch (e) {}
    }
  } catch (e) { /* rien */ }
  return out;
}
async function findFallbackImage(env, it, stories, exclude, topic, log) {
  const en = stories.find((s) => s.lang === 'en') || stories[0];
  const fr = stories.find((s) => s.lang === 'fr') || en;
  const candidates = [];
  const add = (u) => {
    const abs = resolveImageUrl(u, it.link || '');
    if (abs && isValidImage(abs) && !candidates.some((c) => c === abs) && (!exclude || abs !== exclude)) candidates.push(abs);
  };

  // 1) même sujet couvert par d'autres sites (Bing News)
  const title = (en && en.title) || it.title;
  const b = await bingNewsCandidates(title);
  if (b.pages.length) {
    const found = await Promise.all(b.pages.map(async (pageUrl) => {
      try {
        const res = await fetch(pageUrl, {
          redirect: 'follow',
          signal: AbortSignal.timeout(12000),
          headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.8,fr;q=0.7' }
        });
        if (!res.ok) return '';
        const html = (await res.text()).slice(0, 300000);
        return resolveImageUrl(extractPageImage(html), pageUrl);
      } catch (e) { return ''; }
    }));
    for (const u of found) if (u) add(u);
  }
  for (const u of b.images) add(u);

  // 2) Wikipédia (sujets, personnes, lieux, événements)
  const wiki = await wikipediaImage(title);
  if (wiki) add(wiki);

  // 3) DuckDuckGo Images
  for (const u of await duckduckgoImages(title)) add(u);

  // 4) Bing Images
  for (const u of await bingImages(title)) add(u);

  // 5) Google Images
  for (const u of await googleImages(title)) add(u);

  let tested = 0;
  let relaxed = '';
  for (const url of candidates) {
    if (tested >= IMAGE_CANDIDATES_MAX) break;
    tested++;
    const img = await downloadImage(url);
    if (!img) continue;
    const r = await inspectImage(env, img, topic);
    if (log) log('Scoop212 image secours: ' + r.verdict + ' — ' + url.slice(0, 110));
    if (r.clean) return url;
    if (r.verdict === 'texte' && !relaxed) relaxed = url;
  }
  return relaxed;
}
/* Choisit l'image de l'article : source (og:image) → recherches de secours → image pertinente avec texte/logo → visuel par défaut.
   Le contrôle vision vérifie l'absence de texte/logo ET la pertinence par rapport au sujet. */
async function chooseArticleImage(env, it, stories, log) {
  const topic = imageTopic(it, stories);
  const primary = String(it.pageImage || it.image || '');
  let relaxed = '';
  if (primary && isValidImage(primary)) {
    const img = await downloadImage(primary);
    if (img) {
      const r = await inspectImage(env, img, topic);
      if (log) log('Scoop212 image source: ' + r.verdict + ' — ' + primary.slice(0, 110));
      if (r.clean) return primary;
      if (r.verdict === 'texte') relaxed = primary;
    }
  }
  const fb = await findFallbackImage(env, it, stories, primary, topic, log);
  if (fb) return fb;
  if (relaxed) {
    if (log) log('Scoop212 image: repli sur une image pertinente avec texte/logo — ' + relaxed.slice(0, 110));
    return relaxed;
  }
  if (log) log('Scoop212 image: aucune image pertinente trouvée → visuel par défaut Scoop212');
  return DEFAULT_IMAGE;
}
function sanitizeHtml(html) {
  let out = String(html || '').trim();
  out = out.replace(/```(?:html)?/gi, '').trim();
  out = out.replace(/<(script|style|iframe|object|embed|form|input)[\s\S]*?<\/\1>/gi, '');
  out = out.replace(/<\/?(script|style|iframe|object|embed|form|input)[^>]*>/gi, '');
  out = out.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  out = out.replace(/\sstyle\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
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

/* ================= RSS (parseur léger) ================= */
function getTag(block, names) {
  for (const name of names) {
    const re = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + name + '>', 'i');
    const m = re.exec(block);
    if (m) return m[1];
  }
  return '';
}
function parseRssItem(block) {
  const title = cleanTitle(getTag(block, ['title', 'media:title']));
  let link = getTag(block, ['link']).trim();
  if (!link || /</.test(link)) {
    const lm = /<link\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*\/?>/i.exec(block);
    link = lm ? decodeEntities(lm[1]) : '';
  }
  if (!link) link = decodeEntities(getTag(block, ['guid', 'id'])).trim();
  const dateRaw = decodeEntities(getTag(block, ['pubDate', 'published', 'updated', 'dc:date'])).trim();
  const descRaw = getTag(block, ['description', 'summary']);
  const contentRaw = getTag(block, ['content:encoded', 'content']);
  const bodyText = stripHtml(descRaw) || stripHtml(contentRaw);
  const creator = stripHtml(getTag(block, ['dc:creator', 'creator', 'author']));
  const categories = [];
  for (const m of block.matchAll(/<category(?:\s[^>]*)?>([\s\S]*?)<\/category>/gi)) {
    const c = stripHtml(m[1]);
    if (c) categories.push(c);
  }
  const imageCands = [];
  for (const m of block.matchAll(/<enclosure\b[^>]*url\s*=\s*["']([^"']+)["'][^>]*>/gi)) imageCands.push(decodeEntities(m[1]));
  for (const m of block.matchAll(/<(?:media:content|media:thumbnail|itunes:image)\b[^>]*url\s*=\s*["']([^"']+)["'][^>]*>/gi)) imageCands.push(decodeEntities(m[1]));
  const im = String(contentRaw + ' ' + descRaw).match(/<img[^>]+src=["']([^"']+)["']/i);
  if (im) imageCands.push(decodeEntities(im[1]));
  const image = imageCands.find((u) => isValidImage(u)) || '';
  return { title, link, dateRaw, bodyText, contentHtml: contentRaw || descRaw, creator, categories, image };
}
function parseRssItems(xml) {
  const src = String(xml || '').slice(0, 180000);
  const items = [];
  const re = /<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(src)) && items.length < 12) {
    const it = parseRssItem(m[2]);
    if (it.title) items.push(it);
  }
  return items;
}
async function fetchFeed(feed) {
  // elbotola.com n'a pas de flux RSS standard : on scrape sa page d'actualités
  if (/elbotola\.com/i.test(feed.url || '')) {
    return scrapeElBotola(feed);
  }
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
  return parseRssItems(xml);
}

/* ================= El Botola scraper (pas de flux RSS) ================= */
async function scrapeElBotola(feed) {
  const lang = String(feed.lang || 'ar');
  const url = lang === 'fr' ? 'https://www.elbotola.com/fr/news' : 'https://www.elbotola.com/news';
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
    headers: {
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': lang === 'fr' ? 'fr-FR,fr;q=0.9' : 'ar-AE,ar;q=0.9'
    }
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const html = await res.text();
  return parseElBotolaNews(html, feed);
}

/* Extrait la liste d'articles depuis le JSON-LD ItemList de la page /news d'El Botola. */
function parseElBotolaNews(html, feed) {
  const items = [];
  const seen = new Set();
  const ldMatches = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const m of ldMatches) {
    let j;
    try { j = JSON.parse(m[1]); } catch (e) { continue; }
    const graphs = Array.isArray(j) ? j : (j && j['@graph'] ? j['@graph'] : []);
    for (const g of graphs) {
      if (!g || !Array.isArray(g.itemListElement)) continue;
      for (const li of g.itemListElement) {
        const it = li && li.item ? li.item : li;
        if (!it || it['@type'] !== 'NewsArticle') continue;
        const title = cleanTitle(it.headline || it.name || '');
        let link = it.url || '';
        if (!title || !link) continue;
        if (!/^https?:\/\//i.test(link)) link = 'https://www.elbotola.com' + link;
        if (seen.has(link)) continue;
        seen.add(link);
        const image = Array.isArray(it.image) ? String(it.image[0] || '') : String(it.image || '');
        items.push({
          title,
          link,
          dateRaw: it.datePublished || '',
          bodyText: '',
          contentHtml: '',
          creator: 'Elbotola',
          categories: [],
          image: isValidImage(image) ? image : ''
        });
      }
    }
  }
  return items.slice(0, 12);
}

/* ================= Gemini ================= */
const SYSTEM_PROMPT = `Tu es rédacteur pour Scoop212, un média d'actualité brut, direct et sans filtre.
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

let geminiModelsCache = null;
async function listGeminiModels(env) {
  if (geminiModelsCache && Date.now() - geminiModelsCache.at < 30 * 60 * 1000) return geminiModelsCache.names;
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
      headers: { 'x-goog-api-key': env.GEMINI_API_KEY },
      signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) return null;
    const j = await res.json();
    const names = (j.models || [])
      .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter((n) => /^gemini/.test(n) && !/embedding|tts|image|audio|live|realtime|veo|robotics|computer-use|deep-research/i.test(n));
    if (!names.length) return null;
    geminiModelsCache = { at: Date.now(), names };
    return names;
  } catch (e) { return null; }
}
async function modelCandidates(env) {
  const list = [];
  const pref = env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const want = [pref, 'gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-3.5-flash', 'gemini-2.5-flash-lite'];
  const available = await listGeminiModels(env);
  if (available && available.length) {
    // n'utilise que des modèles réellement disponibles pour cette clé (évite les 404 « no longer available »)
    for (const m of want) if (available.includes(m) && !list.includes(m)) list.push(m);
    for (const m of available) {
      if (list.length >= 4) break;
      if (list.includes(m) || !/flash/i.test(m)) continue;
      if (/preview|exp|thinking|vision/i.test(m)) continue;
      list.push(m);
    }
    if (!list.length) for (const m of want) if (available.includes(m)) list.push(m);
  } else {
    for (const m of want) if (!list.includes(m)) list.push(m);
  }
  return list.slice(0, 4);
}

async function callGemini(env, it, extra) {
  const body = {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: buildUserPrompt(it, extra) }] }],
    generationConfig: { temperature: 0.4, maxOutputTokens: 16384 }
  };
  let lastErr = null;
  for (const model of await modelCandidates(env)) {
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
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
        throw new Error('réponse Gemini tronquée (MAX_TOKENS)');
      }
      return { text, model };
    }
    const errText = (await res.text()).slice(0, 300);
    lastErr = new Error('Gemini HTTP ' + res.status + ' [' + model + '] : ' + errText);
    if (res.status === 404 || res.status === 429 || res.status === 503 || res.status >= 500) continue;
    throw lastErr;
  }
  throw lastErr || new Error('Gemini indisponible');
}

/* Fournisseur IA unique : Gemini (callGemini essaie déjà jusqu'à 4 modèles disponibles). */
function callAI(env, it, extra) {
  return callGemini(env, it, extra);
}

/* ================= parsing des réponses ================= */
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
  const raw = normalizeFeedCategory(story.category);
  if (raw) return raw;
  return 'CULTURE';
}

function classifySection(it, story, category) {
  const cat = String(category || '').toUpperCase();
  if (cat === 'SPORT') return 'sport';
  if (cat === 'CULTURE') return 'culture';
  const text = stripAccents([story.title, story.excerpt, stripHtml(story.content), it.feed.name, it.feed.url, it.link].join(' ')).toLowerCase();
  const latin = /\b(maroc|morocco|moroccan|marocain|marocaine|marocains|marocaines|rabat|casablanca|marrakech|agadir|tanger|tangier|tetouan|fes|meknes|oujda|kenitra|laayoune|dakhla|sahara|hespress|aujourdhui|lavieeco|oujdacity|agadir24|marrakech7|tanjanews|zagorapress|medias24|telquel|yabiladi|bladi|h24info|le360|mapexpress|barlamane)\b/;
  const arabic = /(المغرب|المغربية|المغربي|المغاربة|الرباط|الدار البيضاء|مراكش|أكادير|طنجة|فاس|وجدة|تطوان|القنيطرة|العيون|الداخلة|الصحراء)/;
  return (latin.test(text) || arabic.test(text)) ? 'maroc' : 'economic';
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

/* ================= Firecrawl (scrape complet de la page source) ================= */
async function firecrawlScrape(env, url) {
  const key = String(env.FIRECRAWL_API_KEY || '').trim();
  if (!key || !/^https?:\/\//i.test(url || '')) return '';
  try {
    const res = await fetch('https://api.firecrawl.dev/v1/scrape', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + key
      },
      body: JSON.stringify({
        url,
        formats: ['markdown'],
        onlyMainContent: true,
        skipHtml: true
      }),
      signal: AbortSignal.timeout(30000)
    });
    if (!res.ok) return '';
    const j = await res.json();
    return String(j.data && j.data.markdown ? j.data.markdown : '').replace(/\s+/g, ' ').trim();
  } catch (e) { return ''; }
}

/* ================= enrichissement ================= */
async function enrichItem(it, env) {
  it.pageImage = '';
  const rssText = String(it.bodyText || '');
  let firecrawlText = '';
  if (/^https?:\/\//i.test(it.link || '') && env && env.FIRECRAWL_API_KEY) {
    firecrawlText = await firecrawlScrape(env, it.link);
    if (firecrawlText && firecrawlText.length > rssText.length) it.bodyText = firecrawlText;
  }
  if (/^https?:\/\//i.test(it.link || '')) {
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
        const pageHtml = (await res.text()).slice(0, 600000);
        // 1) og:image / twitter:image / image meta — priorité absolue, jamais écrasée par une <img> du gabarit
        const meta = extractPageImage(pageHtml);
        if (meta && isValidImage(meta) && !it.pageImage) it.pageImage = meta;
        // 2) sinon seulement : balises <img> de la page (la plus grande / la plus probable)
        if (!it.pageImage) {
          const imgs = allPageImages(pageHtml, it.link || '');
          for (const u of imgs) {
            if (isValidImage(u)) { it.pageImage = u; break; }
          }
        }
        // ne remplace pas le texte Firecrawl (plus propre) par l'extraction brute HTML
        if (!firecrawlText) {
          const pageText = extractArticleText(pageHtml);
          if (pageText.length > rssText.length) it.bodyText = pageText;
        }
      }
    } catch (e) { /* garde le texte RSS / Firecrawl */ }
  }
  return it;
}

/* Liste toutes les images d'une page HTML, triées par vraisemblance (og:image d'abord, puis img avec width/height). */
function allPageImages(html, base) {
  const clean = String(html || '');
  const found = [];
  const add = (u, w, h) => {
    const abs = resolveImageUrl(u, base);
    if (!abs || !isValidImage(abs) || found.includes(abs)) return;
    const area = (parseInt(w, 10) || 0) * (parseInt(h, 10) || 0);
    found.push({ url: abs, area });
  };
  // meta og:image / twitter:image / image
  const tags = clean.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const k = /(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i.exec(tag);
    const v = /content\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (k && v && /^(og:image(?::url)?|twitter:image(?::src)?|image)$/i.test(k[1].trim())) {
      const wm = /width\s*=\s*["'](\d+)["']/i.exec(tag);
      const hm = /height\s*=\s*["'](\d+)["']/i.exec(tag);
      add(v[1], wm ? wm[1] : '', hm ? hm[1] : '');
    }
  }
  // toutes les balises <img>
  const imgs = clean.match(/<img\b[^>]*>/gi) || [];
  for (const tag of imgs) {
    const src = /src\s*=\s*["']([^"']+)["']/i.exec(tag);
    const wm = /width\s*=\s*["'](\d+)["']/i.exec(tag);
    const hm = /height\s*=\s*["'](\d+)["']/i.exec(tag);
    if (src) add(src[1], wm ? wm[1] : '', hm ? hm[1] : '');
  }
  // trie par surface décroissante (plus grande image en premier)
  found.sort((a, b) => b.area - a.area);
  return found.map((f) => f.url);
}

function buildPost(it, story, hash) {
  const base = slugify(story.title) || 'article';
  const slug = base + '-' + hash + '-' + story.lang;
  const category = classifyCategory(it, story);
  return {
    slug,
    title: story.title,
    excerpt: story.excerpt,
    content: story.content,
    category,
    section: classifySection(it, story, category),
    lang: story.lang,
    author: 'Rédaction',
    date: it.date.toISOString(),
    readingTime: story.readingTime,
    image: it.pageImage || it.image || '',
    imageCaption: '',
    sourceUrl: it.link || '',
    sourceTitle: it.raw.creator || it.feed.name || ''
  };
}

/* ================= GitHub ================= */
function repoOf(env) {
  return env.GITHUB_REPO || DEFAULT_REPO;
}
async function gh(env, method, path, body) {
  const res = await fetch('https://api.github.com/repos/' + repoOf(env) + path, {
    method,
    headers: {
      'Authorization': 'Bearer ' + env.GITHUB_TOKEN,
      'Accept': 'application/vnd.github+json',
      'User-Agent': UA,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000)
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error('GitHub ' + method + ' ' + path + ' → HTTP ' + res.status + ' : ' + text.slice(0, 300));
    err.status = res.status;
    throw err;
  }
  return text ? JSON.parse(text) : null;
}
async function getTreePaths(env) {
  const j = await gh(env, 'GET', '/git/trees/' + encodeURIComponent(GITHUB_BRANCH) + '?recursive=1');
  return new Set((j.tree || []).map((x) => x.path));
}
async function commitFiles(env, message, files) {
  let lastErr = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const ref = await gh(env, 'GET', '/git/ref/heads/' + GITHUB_BRANCH);
      const parentSha = ref.object.sha;
      const parent = await gh(env, 'GET', '/git/commits/' + parentSha);
      const entries = [];
      for (const [path, content] of Object.entries(files)) {
        if (content === null) {
          // sha: null supprime le fichier dans l'arbre (GitHub git trees API)
          entries.push({ path, mode: '100644', type: 'blob', sha: null });
          continue;
        }
        const blob = await gh(env, 'POST', '/git/blobs', { content: toBase64(content), encoding: 'base64' });
        entries.push({ path, mode: '100644', type: 'blob', sha: blob.sha });
      }
      const tree = await gh(env, 'POST', '/git/trees', { base_tree: parent.tree.sha, tree: entries });
      const commit = await gh(env, 'POST', '/git/commits', { message, tree: tree.sha, parents: [parentSha] });
      await gh(env, 'PATCH', '/git/refs/heads/' + GITHUB_BRANCH, { sha: commit.sha, force: false });
      return commit.sha;
    } catch (e) {
      lastErr = e;
      if (attempt < 5 && (e.status === 422 || e.status === 409)) {
        await new Promise((r) => setTimeout(r, 120 * (attempt + 1)));
        continue;
      }
      throw e;
    }
  }
  throw lastErr;
}

/* ================= automatisation ================= */
async function fetchFeeds(env) {
  for (const url of [
    'https://raw.githubusercontent.com/' + repoOf(env) + '/' + GITHUB_BRANCH + '/feeds.json',
    'https://cdn.jsdelivr.net/gh/' + repoOf(env) + '@' + GITHUB_BRANCH + '/feeds.json'
  ]) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': UA } });
      if (!res.ok) continue;
      const j = await res.json();
      if (j && Array.isArray(j.feeds) && j.feeds.length) return j.feeds;
    } catch (e) { /* essaie l'URL suivante */ }
  }
  return [];
}

async function generateStories(env, it) {
  const sourceLen = String(it.bodyText || '').length;
  const cleanAll = (text) => parseStories(text).map(cleanStory).filter(Boolean);
  const first = await callAI(env, it);
  let model = first.model;
  let stories = cleanAll(first.text);
  const frSt = stories.find((s) => s.lang === 'fr') || stories[0];
  if (sourceLen >= 1500 && frSt && wordCount(frSt.content) < 320) {
    const retry = await callAI(env, it, 'IMPORTANT : ta réponse précédente était trop courte. Développe beaucoup plus à partir du contenu source, sans rien inventer. Respecte la longueur cible (450 à 600 mots par langue).');
    const retryStories = cleanAll(retry.text);
    if (retryStories.length) { stories = retryStories; model = retry.model; }
  }
  if (!stories.length) throw new Error('aucune story valide dans la réponse Gemini');
  const byLang = new Map();
  for (const s of stories) if (!byLang.has(s.lang)) byLang.set(s.lang, s);
  return { byLang, model, stories };
}

/* ================= état / contrôle / alertes ================= */
async function readRepoJson(env, path) {
  // Lecture fraîche via l'API GitHub (raw.githubusercontent.com est mis en cache CDN :
  // un read-modify-write sur une valeur périmée écrasait les sélections/entrées récentes).
  try {
    const j = await gh(env, 'GET', '/contents/' + path + '?ref=' + encodeURIComponent(GITHUB_BRANCH));
    if (j && typeof j.content === 'string' && j.encoding === 'base64') {
      return JSON.parse(fromBase64(j.content));
    }
  } catch (e) { /* repli ci-dessous */ }
  try {
    const res = await fetch('https://raw.githubusercontent.com/' + repoOf(env) + '/' + GITHUB_BRANCH + '/' + path + '?t=' + Date.now(), {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (e) { return null; }
}
async function getControl(env) {
  const c = await readRepoJson(env, 'data/control.json');
  return {
    paused: !!(c && c.paused),
    runRequest: (c && c.runRequest) || '',
    pausedAt: (c && c.pausedAt) || '',
    // approbation activée par défaut ; seule la valeur explicite false la désactive
    requireApproval: !(c && c.requireApproval === false),
    autoPublish: !!(c && c.autoPublish)
  };
}
async function tgApi(env, method, payload) {
  if (!env || !env.TELEGRAM_BOT_TOKEN) return { ok: false, description: 'TELEGRAM_BOT_TOKEN manquant' };
  try {
    const res = await fetch('https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/' + method, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {}),
      signal: AbortSignal.timeout(15000)
    });
    const j = await res.json().catch(() => ({}));
    return j && typeof j === 'object' ? { ok: !!j.ok, ...j } : { ok: res.ok };
  } catch (e) { return { ok: false, description: String(e && e.message ? e.message : e) }; }
}
async function sendTelegram(env, text) {
  if (!env || !env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return false;
  const r = await tgApi(env, 'sendMessage', { chat_id: env.TELEGRAM_CHAT_ID, text: String(text).slice(0, 4000), disable_web_page_preview: true });
  return !!r.ok;
}

/* ================= approbation via Telegram ================= */
async function tgWebhookSecret(env) {
  if (!env) return '';
  const explicit = String(env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (/^[A-Za-z0-9_-]{1,256}$/.test(explicit)) return explicit;
  const cron = String(env.CRON_KEY || '').trim();
  if (/^[A-Za-z0-9_-]{1,256}$/.test(cron)) return cron;
  const basis = cron || String(env.TELEGRAM_BOT_TOKEN || '').trim();
  if (basis) {
    // dérive un secret valide pour Telegram (A-Za-z0-9) depuis CRON_KEY ou le token du bot
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('scoop212-tg:' + basis));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  return '';
}
/* Liste les chats qui ont écrit au bot (getUpdates) pour retrouver TELEGRAM_CHAT_ID. */
async function telegramChats(env) {
  if (!env || !env.TELEGRAM_BOT_TOKEN) return { ok: false, error: 'TELEGRAM_BOT_TOKEN manquant dans les secrets du Worker' };
  const r = await tgApi(env, 'getUpdates', { allowed_updates: ['message', 'channel_post', 'edited_message', 'my_chat_member'], timeout: 0 });
  if (!r.ok) {
    const d = String(r.description || 'getUpdates refusé');
    return { ok: false, error: d, hint: /webhook/i.test(d) ? 'Un webhook Telegram est déjà actif pour ce bot : impossible de lire getUpdates.' : '' };
  }
  const chats = new Map();
  for (const u of (r.result || [])) {
    const msg = u.message || u.channel_post || u.edited_message || u.my_chat_member;
    const chat = msg && msg.chat;
    if (!chat || chat.id == null) continue;
    chats.set(String(chat.id), {
      id: chat.id,
      type: chat.type || '',
      title: chat.title || '',
      username: chat.username || '',
      name: [chat.first_name, chat.last_name].filter(Boolean).join(' ')
    });
  }
  const list = [...chats.values()];
  return { ok: true, chats: list, hint: list.length ? '' : 'Envoie un message au bot depuis Telegram (ou ajoute-le à un groupe et écris dedans), puis relance.' };
}
/* Enregistre (ou met à jour) automatiquement le webhook Telegram au démarrage du cron. */
let tgWebhookCache = { at: 0, url: '' };
function botCommands() {
  return [
    { command: 'autoapprove_on', description: '⚡ Auto-approbation ON — publication directe' },
    { command: 'autoapprove_off', description: '✅ Auto-approbation OFF — validation Telegram' },
    { command: 'autoapprove', description: 'État de l’auto-approbation' },
    { command: 'cancel', description: 'Annuler la modification en cours' }
  ];
}
async function ensureTelegramWebhook(env) {
  if (!env || !env.TELEGRAM_BOT_TOKEN) return { ok: false, skipped: 'TELEGRAM_BOT_TOKEN manquant' };
  const secret = await tgWebhookSecret(env);
  if (!secret) return { ok: false, skipped: 'ni TELEGRAM_WEBHOOK_SECRET ni CRON_KEY' };
  const webhookUrl = SITE_URL + '/api/telegram/webhook';
  if (tgWebhookCache.url === webhookUrl && Date.now() - tgWebhookCache.at < 6 * 3600 * 1000) {
    return { ok: true, url: webhookUrl, already: true };
  }
  // menu « / » du bot (mis à jour à chaque redémarrage d'isolate)
  await tgApi(env, 'setMyCommands', { commands: botCommands() });
  const info = await tgApi(env, 'getWebhookInfo', {});
  const au = info && info.result && Array.isArray(info.result.allowed_updates) ? info.result.allowed_updates : [];
  if (info && info.ok && info.result && info.result.url === webhookUrl && au.includes('message') && au.includes('callback_query')) {
    tgWebhookCache = { at: Date.now(), url: webhookUrl };
    return { ok: true, url: webhookUrl, already: true };
  }
  const r = await tgApi(env, 'setWebhook', { url: webhookUrl, secret_token: secret, allowed_updates: ['callback_query', 'message'] });
  if (r.ok) {
    tgWebhookCache = { at: Date.now(), url: webhookUrl };
    // menu « / » du bot
    await tgApi(env, 'setMyCommands', { commands: botCommands() });
  }
  return { ok: !!r.ok, url: webhookUrl, result: r };
}
function pendingHash(bundle, fallback) {
  if (bundle && bundle.hash) return String(bundle.hash);
  const m = /-([a-f0-9]{6})(?:\.json)?$/i.exec(String((bundle && (bundle.id || bundle.path)) || fallback || ''));
  if (m) return m[1].toLowerCase();
  return String((bundle && bundle.id) || fallback || '').slice(-6).toLowerCase();
}
function approvalPost(bundle) {
  const posts = bundle.posts || [];
  return posts.find((p) => p.lang === 'ar') || posts.find((p) => p.lang === 'fr') || posts[0] || {};
}
function approvalMessage(bundle, maxLen) {
  const ar = approvalPost(bundle);
  const text = stripHtml(ar.content || '').replace(/\s+/g, ' ').trim();
  const excerpt = String(ar.excerpt || '').trim();
  const isAr = ar.lang === 'ar';
  const parts = [
    isAr ? '📥 للموافقة — سكوب 212' : '📥 À approuver — Scoop212',
    '',
    ar.title || '',
    excerpt ? '\n' + excerpt : '',
    text ? '\n' + text.slice(0, Math.max(120, (maxLen || 3900) - 700)) + (text.length > Math.max(120, (maxLen || 3900) - 700) ? '…' : '') : '',
    '',
    (isAr ? 'المصدر : ' : 'Source : ') + (bundle.sourceTitle || bundle.feed || '—')
  ];
  return parts.join('\n').trim().slice(0, maxLen || 3900);
}
const TG_ALLOWED_UPDATES = ['callback_query', 'message'];
function approvalKeyboard(hash) {
  return {
    inline_keyboard: [
      [
        { text: '✅ Publier', callback_data: 'ap:' + hash },
        { text: '❌ Rejeter', callback_data: 'rj:' + hash }
      ],
      [
        { text: '✏️ Corriger le texte', callback_data: 'et:' + hash },
        { text: '🖼️ Changer l’image', callback_data: 'im:' + hash }
      ]
    ]
  };
}
async function sendApprovalPrompt(env, bundle, log) {
  if (!env || !env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    if (log) log('Scoop212 approbation: Telegram non configuré (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID) — l’article reste en attente dans data/pending/');
    return false;
  }
  const hash = pendingHash(bundle);
  const reply_markup = approvalKeyboard(hash);
  const ar = approvalPost(bundle);
  let image = String(ar.image || '').trim();
  if (image && !/^https?:\/\//i.test(image)) image = SITE_URL + '/' + image.replace(/^\/+/, '');
  let r = null;
  if (image) {
    // carte avec photo + texte arabe (légende limitée à 1024 caractères par Telegram)
    r = await tgApi(env, 'sendPhoto', {
      chat_id: env.TELEGRAM_CHAT_ID,
      photo: image,
      caption: approvalMessage(bundle, 1024),
      reply_markup
    });
    if (!r.ok && log) log('Scoop212 approbation: sendPhoto refusé (' + String(r.description || '').slice(0, 160) + ') — repli sur message texte');
  }
  if (!r || !r.ok) {
    r = await tgApi(env, 'sendMessage', {
      chat_id: env.TELEGRAM_CHAT_ID,
      text: approvalMessage(bundle, 3900),
      disable_web_page_preview: true,
      reply_markup
    });
  }
  if (!r.ok) {
    if (log) log('Scoop212 approbation: Telegram a refusé l’envoi (' + String(r.description || '').slice(0, 200) + ')');
    return false;
  }
  if (log) log('Scoop212 approbation: envoyé sur Telegram (' + hash + ')' + (image ? ' avec photo' : ' sans photo'));
  return true;
}
async function findPendingPath(env, hash) {
  const paths = await getTreePaths(env);
  const suffix = '-' + String(hash).toLowerCase() + '.json';
  for (const p of paths) {
    if (p.indexOf('data/pending/') === 0 && p.endsWith(suffix)) return p;
  }
  return '';
}
async function listPendingPaths(env) {
  const paths = await getTreePaths(env);
  return [...paths].filter((p) => p.indexOf('data/pending/') === 0 && p.endsWith('.json'));
}
/* Convertit un texte simple (envoyé depuis Telegram) en HTML sûr pour l’article. */
function plainToHtml(text) {
  const esc = (x) => String(x || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return String(text || '').replace(/\r\n/g, '\n').split(/\n{2,}/).map((b) => b.trim()).filter(Boolean)
    .map((b) => '<p>' + esc(b).replace(/\n/g, '<br>') + '</p>').join('\n');
}
function bundleTitle(bundle) {
  const ar = approvalPost(bundle);
  return String(ar.title || bundle.id || '').slice(0, 80);
}
async function savePendingBundle(env, path, bundle, message) {
  await commitFiles(env, message, { [path]: JSON.stringify(bundle, null, 2) + '\n' });
}
async function findEditingBundle(env) {
  const paths = await listPendingPaths(env);
  let best = null;
  for (const path of paths) {
    const bundle = await readRepoJson(env, path);
    if (!bundle || !bundle.editing || !bundle.editing.at) continue;
    const at = Date.parse(bundle.editing.at);
    if (!at || Date.now() - at > 30 * 60 * 1000) continue;
    if (!best || at > best.at) best = { path, bundle, at };
  }
  return best;
}
/* Message texte envoyé par l’utilisateur sur Telegram (réponse à une demande de correction). */
async function handleTelegramMessage(env, msg) {
  const chatId = msg && msg.chat ? String(msg.chat.id) : '';
  const allowedChat = String(env.TELEGRAM_CHAT_ID || '');
  if (allowedChat && chatId !== allowedChat) return new Response('forbidden', { status: 403 });
  const text = String((msg && msg.text) || '').trim();
  // commande /autoapprove on|off — on = publication directe (auto-approuvé) ; off = validation Telegram obligatoire
  const cmdNorm = text.replace(/^\//, '').replace(/@[A-Za-z0-9_]+/g, '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/[ -]/g, '_');
  const am = /^(?:auto_?approv(?:al|e)?|approval|approbation)(?:_?(on|off|true|false|1|0))?$/.exec(cmdNorm);
  if (am) {
    const cur = await getControl(env);
    const arg = (am[1] || '').toLowerCase();
    const autoApprove = !cur.requireApproval; // auto-approbation = publication directe
    if (!arg) {
      await sendTelegram(env, '⚙️ Auto-approbation : ' + (autoApprove ? 'ON ⚡ (publication directe)' : 'OFF ✅ (validation Telegram obligatoire)') + '\n\nCommandes :\n/autoapprove on — les nouveaux articles sont publiés directement (sans carte Telegram)\n/autoapprove off — chaque nouvel article attend Publier / Corriger / Rejeter');
      return new Response('ok', { status: 200 });
    }
    const on = arg === 'on' || arg === 'true' || arg === '1';
    const requireApproval = !on; // on = auto-approuvé donc plus de validation
    const prev = await readRepoJson(env, 'data/control.json') || {};
    const next = Object.assign({}, prev, { requireApproval, updatedAt: new Date().toISOString() });
    try {
      await commitFiles(env, 'telegram: auto-approbation ' + (on ? 'ON (publication directe)' : 'OFF (validation Telegram)'), { 'data/control.json': JSON.stringify(next, null, 2) + '\n' });
    } catch (e) {
      await sendTelegram(env, '❌ Échec mise à jour : ' + (e && e.message ? e.message : e));
      return new Response('ok', { status: 200 });
    }
    await sendTelegram(env, on
      ? '⚡ Auto-approbation ON — les nouveaux articles sont publiés directement, sans carte Telegram.\n(Les articles déjà en attente restent à valider.)'
      : '✅ Auto-approbation OFF — chaque nouvel article attend ici : Publier / Corriger / Rejeter.');
    return new Response('ok', { status: 200 });
  }
  if (!text || text.startsWith('/')) return new Response('ok', { status: 200 });
  if (/^\/?(cancel|annuler|إلغاء)$/i.test(text)) {
    const found = await findEditingBundle(env);
    if (found) {
      delete found.bundle.editing;
      await savePendingBundle(env, found.path, found.bundle, 'edit: annulé — ' + pendingHash(found.bundle));
    }
    await sendTelegram(env, '✖️ Modification annulée.');
    return new Response('ok', { status: 200 });
  }
  const found = await findEditingBundle(env);
  if (!found) {
    await sendTelegram(env, 'Aucune modification en attente. Utilise les boutons de la carte d’un article.');
    return new Response('ok', { status: 200 });
  }
  const { path, bundle } = found;
  const hash = pendingHash(bundle);
  const editing = bundle.editing;
  if (editing.kind === 'text') {
    const lang = editing.lang;
    const post = (bundle.posts || []).find((p) => p.lang === lang);
    if (!post) {
      delete bundle.editing;
      await savePendingBundle(env, path, bundle, 'edit: langue introuvable — ' + hash);
      await sendTelegram(env, '❌ Version ' + String(lang || '').toUpperCase() + ' introuvable.');
      return new Response('ok', { status: 200 });
    }
    post.content = plainToHtml(text);
    post.readingTime = Math.max(1, Math.ceil(wordCount(post.content) / 200)) + ' MIN';
    delete bundle.editing;
    await savePendingBundle(env, path, bundle, 'edit: texte ' + lang + ' corrigé — ' + hash);
    await sendTelegram(env, '✏️ Texte ' + String(lang).toUpperCase() + ' corrigé pour « ' + bundleTitle(bundle) + ' ».');
    await sendApprovalPrompt(env, bundle, () => {});
    return new Response('ok', { status: 200 });
  }
  if (editing.kind === 'image-url') {
    const url = text.trim();
    if (!/^https?:\/\/[^\s]+$/i.test(url)) {
      await sendTelegram(env, '❌ URL invalide. Envoie une URL d’image http(s) valide, ou écris cancel.');
      return new Response('ok', { status: 200 });
    }
    for (const post of (bundle.posts || [])) post.image = url;
    delete bundle.editing;
    await savePendingBundle(env, path, bundle, 'edit: image changée — ' + hash);
    await sendTelegram(env, '🖼️ Image mise à jour pour « ' + bundleTitle(bundle) + ' ».');
    await sendApprovalPrompt(env, bundle, () => {});
    return new Response('ok', { status: 200 });
  }
  await sendTelegram(env, 'Aucune modification en attente.');
  return new Response('ok', { status: 200 });
}
async function handleTelegramUpdate(env, update) {
  if (update && update.message) return handleTelegramMessage(env, update.message);
  const cq = update && update.callback_query;
  if (!cq) return new Response('ok', { status: 200 });
  const chatId = cq && cq.message && cq.message.chat ? String(cq.message.chat.id) : '';
  const allowedChat = String(env.TELEGRAM_CHAT_ID || '');
  const cbId = cq.id;
  const data = String(cq.data || '');
  const answer = async (text) => { await tgApi(env, 'answerCallbackQuery', { callback_query_id: cbId, text: text.slice(0, 190) }); };
  if (allowedChat && chatId !== allowedChat) {
    await answer('Non autorisé');
    return new Response('forbidden', { status: 403 });
  }
  const m = /^(ap|rj|et|im|is|iu|cx|pub|skip):([a-zA-Z0-9_-]{1,40})$/.exec(data) || null;
  const lm = /^el:([a-zA-Z0-9_-]{1,40}):(ar|fr|en)$/.exec(data);
  if (!m && !lm) { await answer('Action inconnue'); return new Response('bad data', { status: 400 }); }
  const action = lm ? 'el' : m[1];
  const hash = (lm ? lm[1] : m[2]).toLowerCase();
  // --- sélection depuis la liste fraîche (pas encore dans data/pending/) ---
  if (action === 'pub') {
    return handleFreshlistPublish(env, chatId, hash, answer, cq);
  }
  if (action === 'skip') {
    return handleFreshlistSkip(env, chatId, hash, answer, cq);
  }
  const path = await findPendingPath(env, hash);
  if (!path) {
    await answer('Article introuvable (déjà traité ?)');
    if (cq.message && cq.message.message_id) await tgApi(env, 'editMessageReplyMarkup', { chat_id: chatId, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [] } });
    return new Response('not found', { status: 404 });
  }
  const bundle = await readRepoJson(env, path);
  if (!bundle || !Array.isArray(bundle.posts) || !bundle.posts.length) {
    await answer('Fichier en attente illisible');
    return new Response('bad bundle', { status: 500 });
  }
  // --- menus d’édition ---
  if (action === 'et') {
    await tgApi(env, 'sendMessage', {
      chat_id: chatId,
      text: '✏️ Quelle langue veux-tu corriger ?\n« ' + bundleTitle(bundle) + ' »',
      reply_markup: { inline_keyboard: [[
        { text: '🇲🇦 العربية', callback_data: 'el:' + hash + ':ar' },
        { text: '🇫🇷 Français', callback_data: 'el:' + hash + ':fr' },
        { text: '🇬🇧 English', callback_data: 'el:' + hash + ':en' }
      ]] }
    });
    await answer('Choisis la langue');
    return new Response('ok', { status: 200 });
  }
  if (action === 'im') {
    await tgApi(env, 'sendMessage', {
      chat_id: chatId,
      text: '🖼️ Changer l’image — « ' + bundleTitle(bundle) + ' »',
      reply_markup: { inline_keyboard: [
        [{ text: '🔍 Chercher une image', callback_data: 'is:' + hash }],
        [{ text: '🔗 Coller une URL d’image', callback_data: 'iu:' + hash }]
      ] }
    });
    await answer('Choisis une option');
    return new Response('ok', { status: 200 });
  }
  if (action === 'el') {
    const lang = lm[2];
    bundle.editing = { kind: 'text', lang, at: new Date().toISOString() };
    await savePendingBundle(env, path, bundle, 'edit: attente texte ' + lang + ' — ' + hash);
    await tgApi(env, 'sendMessage', {
      chat_id: chatId,
      text: '✏️ Envoie le nouveau texte ' + lang.toUpperCase() + ' pour « ' + bundleTitle(bundle) + ' » en répondant à ce message.\n(écris cancel pour annuler)',
      reply_markup: { force_reply: true, selective: true, input_field_placeholder: 'Nouveau texte ' + lang.toUpperCase() + '…' }
    });
    await answer('Envoie le nouveau texte ' + lang.toUpperCase());
    return new Response('ok', { status: 200 });
  }
  if (action === 'iu') {
    bundle.editing = { kind: 'image-url', at: new Date().toISOString() };
    await savePendingBundle(env, path, bundle, 'edit: attente URL image — ' + hash);
    await tgApi(env, 'sendMessage', {
      chat_id: chatId,
      text: '🔗 Envoie l’URL de la nouvelle image (http/https) pour « ' + bundleTitle(bundle) + ' » en répondant à ce message.\n(écris cancel pour annuler)',
      reply_markup: { force_reply: true, selective: true, input_field_placeholder: 'https://…' }
    });
    await answer('Envoie l’URL de l’image');
    return new Response('ok', { status: 200 });
  }
  if (action === 'cx') {
    if (bundle.editing) {
      delete bundle.editing;
      await savePendingBundle(env, path, bundle, 'edit: annulé — ' + hash);
    }
    await answer('Annulé');
    return new Response('ok', { status: 200 });
  }
  if (action === 'is') {
    await answer('Recherche d’une image…');
    const ar = approvalPost(bundle);
    const fr = (bundle.posts || []).find((p) => p.lang === 'fr') || ar;
    const it = { link: bundle.sourceUrl || '', title: ar.title || fr.title || '', image: '', pageImage: '', raw: { creator: '' }, feed: { name: bundle.feed || '' } };
    let found = '';
    try {
      if (/^https?:\/\//i.test(it.link)) await enrichItem(it, env);
      found = await chooseArticleImage(env, it, bundle.posts || [], () => {});
    } catch (e) { found = ''; }
    if (!found || found === DEFAULT_IMAGE) {
      await sendTelegram(env, '😕 Aucune image pertinente trouvée pour « ' + bundleTitle(bundle) + ' ». Essaie « Coller une URL d’image ».');
      return new Response('ok', { status: 200 });
    }
    for (const post of (bundle.posts || [])) post.image = found;
    delete bundle.editing;
    await savePendingBundle(env, path, bundle, 'edit: image recherchée — ' + hash);
    await sendTelegram(env, '🖼️ Nouvelle image trouvée pour « ' + bundleTitle(bundle) + ' ».');
    await sendApprovalPrompt(env, bundle, () => {});
    return new Response('ok', { status: 200 });
  }
  // --- publier / rejeter ---
  let resultText = '';
  if (action === 'ap') {
    const files = {};
    for (const post of bundle.posts) {
      if (!post || !post.slug) continue;
      files['data/posts/' + post.slug + '.json'] = JSON.stringify(post, null, 2) + '\n';
    }
    if (!Object.keys(files).length) { await answer('Aucun article à publier'); return new Response('empty', { status: 400 }); }
    files[path] = null; // supprime le fichier en attente dans le même commit
    try {
      await commitFiles(env, 'approve: publication (' + new Date().toISOString().slice(0, 16) + 'Z) — ' + hash, files);
    } catch (e) {
      await answer('Échec GitHub : ' + (e && e.message ? e.message : e));
      return new Response('commit failed', { status: 500 });
    }
    resultText = '✅ Publié';
    try { await runSocial(env, bundle.posts, () => {}); } catch (e) { /* social optionnel */ }
    const fr = bundle.posts.find((p) => p.lang === 'fr') || bundle.posts[0];
    await sendTelegram(env, '✅ Scoop212 — publié : ' + (fr.title || hash));
  } else {
    try {
      await commitFiles(env, 'reject: article rejeté (' + new Date().toISOString().slice(0, 16) + 'Z) — ' + hash, { [path]: null });
    } catch (e) {
      await answer('Échec GitHub : ' + (e && e.message ? e.message : e));
      return new Response('commit failed', { status: 500 });
    }
    resultText = '❌ Rejeté';
    const fr = (bundle.posts || []).find((p) => p.lang === 'fr') || (bundle.posts || [])[0] || {};
    await sendTelegram(env, '❌ Scoop212 — rejeté : ' + (fr.title || hash));
  }
  await answer(resultText);
  if (cq.message && cq.message.message_id) {
    await tgApi(env, 'editMessageReplyMarkup', { chat_id: chatId, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [] } });
  }
  return new Response('ok', { status: 200 });
}

async function runAutomation(env, opts = {}) {
  const logs = [];
  const log = (m) => { logs.push(m); console.log(m); };
  const done = (summary) => ({ summary: summary || '', logs });
  const hasAI = !!env.GEMINI_API_KEY;
  if (!hasAI || !env.GITHUB_TOKEN) {
    log('Scoop212 cron: clé IA (GEMINI_API_KEY) ou GITHUB_TOKEN manquante dans les secrets du Worker');
    return done('secrets manquants');
  }
  const [control, prevLast] = await Promise.all([getControl(env), readRepoJson(env, 'data/last-run.json')]);
  if (control.paused && !opts.force) {
    log('Scoop212 cron: automatisation en pause (data/control.json)');
    return done('en pause');
  }
  const manualReq = control.runRequest && (!prevLast || prevLast.requestHandled !== control.runRequest) ? control.runRequest : '';
  const forced = !!opts.force || !!manualReq;
  if (manualReq) log('Scoop212 cron: déclenchement manuel demandé (' + manualReq + ')');
  const prevStreak = Number(prevLast && prevLast.consecutiveFailures) || 0;
  let recoveryNotified = false;
  const now = new Date();
  const feeds = await fetchFeeds(env);
  if (!feeds.length) { log('Scoop212 cron: feeds.json illisible'); return done('feeds illisible'); }
  const approvalOn = control.requireApproval && !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);
  if (control.requireApproval && !approvalOn) log('Scoop212: approbation activée mais Telegram non configuré (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID manquants) → publication directe');
  log('Scoop212 cron: IA = Gemini' + (approvalOn ? ' · approbation Telegram' : ' · publication directe'));

  // Article choisi depuis la liste fraîche sur Telegram → génération prioritaire (à toute minute)
  const queued = await processFreshQueue(env, log, control);
  if (queued) return done(queued.summary);

  // Toutes les 15 min : envoyer la liste des articles frais sur Telegram pour sélection manuelle
  if (now.getUTCMinutes() % 15 === 0 && env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    return sendFreshArticleList(env, log);
  }

  // ne garde que les flux activés, triés par priorité (plus haut = sélectionné plus souvent)
  const enabledFeeds = feeds.filter((f) => f.enabled !== false);
  enabledFeeds.sort((a, b) => (b.priority || 5) - (a.priority || 5));
  log('Scoop212 cron: ' + enabledFeeds.length + ' flux activés sur ' + feeds.length + ' total');

  // rotation déterministe des flux (pas d'état à stocker)
  const batches = Math.ceil(enabledFeeds.length / FEED_BATCH);
  const batchIdx = Math.floor(now.getTime() / 60000) % batches;
  const batch = enabledFeeds.slice(batchIdx * FEED_BATCH, batchIdx * FEED_BATCH + FEED_BATCH);

  const feedErrors = [];
  const results = await Promise.all(batch.map(async (feed) => {
    try {
      return { feed, items: await fetchFeed(feed) };
    } catch (e) {
      feedErrors.push(feed.name + ' : ' + (e && e.message ? e.message : e));
      return null;
    }
  }));

  const items = [];
  const seenKeys = new Set();
  for (const r of results) {
    if (!r) continue;
    for (const raw of r.items) {
      const d = new Date(raw.dateRaw);
      if (isNaN(d.getTime())) continue;
      const title = cleanTitle(raw.title);
      if (!title) continue;
      const nt = normTitle(title);
      const key = 't:' + (nt ? nt.slice(0, 90) : raw.link || title);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const ageH = (now.getTime() - d.getTime()) / 36e5;
      const fresh = ageH <= MAX_AGE_HOURS && ageH >= -6;
      items.push({
        feed: r.feed, raw, title, link: raw.link || '', key, date: d,
        fresh, bodyText: raw.bodyText || '', categories: raw.categories || [], image: raw.image || '',
        priority: r.feed.priority || 5
      });
    }
  }
  items.sort((a, b) => b.date.getTime() - a.date.getTime());
  const fresh = items.filter((it) => it.fresh);
  if (!fresh.length) return done('aucun article frais dans ce lot de flux');

  // n'appelle GitHub/IA que dans les fenêtres de publication (sauf déclenchement manuel forcé)
  if (!forced && now.getUTCMinutes() % PUBLISH_MINUTE_MOD !== 0) return done('fenêtre de publication fermée');

  const paths = await getTreePaths(env);
  const selected = [];
  const scored = fresh.map((it) => {
    let score = 0;
    const feedName = String((it.feed && it.feed.name) || '').toLowerCase();
    const title = String(it.title || '');
    const text = [title, it.bodyText || ''].join(' ').toLowerCase();
    const norm = text.normalize ? text.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : text;
    // Boost Maroc : source marocaine ou contenu maroc
    const marocFeed = /elbotola|hespress|le360|yabiladi|aujourd. hui le maroc|morocco times|oujdacity|lnt\.ma|akhbarona|lavieeco|agadir24|al maghrib|marrakech 7|zagora|tanja news|le matin|snrt|medias24|telquel|assabah|almassae|mapnews|ledesk/.test(feedName);
    const marocContent = /\b(maroc|morocco|rabat|casablanca|marrakech|agadir|tanger|tetouan|fes|meknes|oujda|kenitra|laayoune|dakhla|sahara|hespress|aujourdhui|lavieeco|oujdacity|agadir24|marrakech7|tanjanews|zagorapress|medias24|telquel|yabiladi|bladi|h24info|le360|mapexpress|barlamane|botola|atlas lions|lions de l.atlas|equipe nationale|selection nationale)\b/.test(norm) ||
      /(المغرب|الرباط|الدار البيضاء|مراكش|أكادير|طنجة|فاس|وجدة|تطوان|القنيطرة|العيون|الداخلة|الصحراء|البطولة|المنتخب الوطني|أسود الأطلس)/.test(text);
    if (marocFeed) score += 40;
    if (marocContent) score += 30;
    // Boost sport (El Botola focus)
    if ((it.feed && it.feed.category) === 'SPORT') score += 20;
    // Boost priorité du flux (défini dans feeds.json, défaut 5)
    score += (it.priority || 5) * 3;
    // Boost recency (newer = higher)
    const ageH = (now.getTime() - it.date.getTime()) / 36e5;
    score += Math.max(0, 24 - ageH); // max +24 for very recent
    return { it, score };
  });
  scored.sort((a, b) => b.score - a.score || new Date(b.it.date).getTime() - new Date(a.it.date).getTime());
  for (const s of scored) {
    const hash = (await sha1Hex(s.it.link || s.it.title)).slice(0, 6);
    if ([...paths].some((p) => p.indexOf('-' + hash + '-') !== -1)) continue;
    s.it.hash = hash;
    selected.push(s.it);
    if (selected.length >= MAX_POSTS_PER_RUN) break;
  }
  if (!selected.length) return done('aucun nouvel article à publier (tous déjà publiés)');

  const publish = async (it) => {
    await enrichItem(it, env);
    const { byLang, model, stories } = await generateStories(env, it);
    // Image garantie : source → fallback web → image pertinente avec texte/logo → visuel par défaut.
    it.pageImage = await chooseArticleImage(env, it, stories, log);
    const files = {};
    const slugs = [];
    const builtPosts = [];
    let pendingId = '';
    for (const lang of LANGS) {
      const st = byLang.get(lang);
      if (!st) continue;
      const post = buildPost(it, st, it.hash);
      if (!approvalOn) files['data/posts/' + post.slug + '.json'] = JSON.stringify(post, null, 2) + '\n';
      slugs.push(lang + ':' + post.slug);
      builtPosts.push(post);
    }
    if (!slugs.length) throw new Error('aucun fichier article généré');
    const recent = Array.isArray(prevLast && prevLast.recentFailures) ? prevLast.recentFailures.slice(-10) : [];
    if (approvalOn) {
      pendingId = String(builtPosts[0].slug || '').replace(/-[a-z]{2}$/, '') || it.hash;
      // un seul fichier par sujet (FR+EN+AR ensemble) pour approuver/rejeter d'un bloc
      const bundle = {
        id: pendingId,
        hash: it.hash,
        createdAt: new Date().toISOString(),
        model,
        sourceUrl: it.link || '',
        sourceTitle: it.raw && it.raw.creator ? it.raw.creator : (it.feed && it.feed.name) || '',
        feed: (it.feed && it.feed.name) || '',
        posts: builtPosts
      };
      files['data/pending/' + pendingId + '.json'] = JSON.stringify(bundle, null, 2) + '\n';
    }
    const report = {
      at: new Date().toISOString(),
      model,
      feeds: feeds.length,
      feedsFailed: feedErrors.slice(0, 20),
      itemsRead: items.length,
      candidates: selected.length,
      publishedFiles: approvalOn ? 0 : slugs.length,
      pendingFiles: approvalOn ? builtPosts.length : 0,
      pendingBundles: pendingId ? [pendingId] : [],
      approval: approvalOn ? 'required' : 'off',
      failed: 0,
      failures: [],
      consecutiveFailures: 0,
      recentFailures: recent,
      requestHandled: manualReq || (prevLast && prevLast.requestHandled) || ''
    };
    files['data/last-run.json'] = JSON.stringify(report, null, 2) + '\n';
    const commitMsg = approvalOn
      ? 'auto: article en attente d’approbation (' + new Date().toISOString().slice(0, 16) + 'Z)'
      : 'auto: nouveaux articles (' + new Date().toISOString().slice(0, 16) + 'Z)';
    const sha = await commitFiles(env, commitMsg, files);
    log(approvalOn
      ? 'Scoop212 cron: en attente d’approbation ' + pendingId + ' (' + slugs.join(' · ') + ') @ ' + sha
      : 'Scoop212 cron: publié ' + slugs.join(' · ') + ' @ ' + sha);
    if (prevStreak >= ALERT_AFTER && !recoveryNotified) {
      recoveryNotified = true;
      await sendTelegram(env, '✅ Scoop212 — publication rétablie après ' + prevStreak + ' échec(s). Dernier article : ' + builtPosts[0].title);
    }
    if (approvalOn) {
      // envoie le sujet sur Telegram avec les boutons Publier / Rejeter
      await sendApprovalPrompt(env, { id: pendingId, hash: it.hash, createdAt: new Date().toISOString(), sourceTitle: it.raw && it.raw.creator ? it.raw.creator : (it.feed && it.feed.name) || '', feed: (it.feed && it.feed.name) || '', posts: builtPosts }, log);
    } else {
      try { await runSocial(env, builtPosts, log); } catch (e) { log('Scoop212 social: ' + (e && e.message ? e.message : e)); }
    }
  };

  let publishedItems = 0;
  const errors = [];
  for (const it of selected) {
    try {
      await publish(it);
      publishedItems++;
    } catch (e) {
      const msg = (e && e.message ? e.message : String(e));
      log('Scoop212 cron: échec ' + it.title + ' — ' + (e && e.stack ? e.stack : msg));
      errors.push(it.title + ' : ' + msg);
    }
  }
  if (!publishedItems && errors.length) {
    await recordFailure(env, 'échec auto', new Error(errors.join(' | ')), prevLast);
  }
  return done(publishedItems + ' article(s) publié(s)');
}

/* ================= Liste fraîche envoyée sur Telegram (sélection manuelle, toutes les 15 min) ================= */
async function sendFreshArticleList(env, log) {
  if (!env || !env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    if (log) log('Scoop212 freshlist: Telegram non configuré');
    return { ok: false, skipped: 'Telegram non configuré' };
  }
  const now = new Date();
  const allFeeds = await fetchFeeds(env);
  if (!allFeeds.length) { if (log) log('Scoop212 freshlist: feeds.json illisible'); return { ok: false, skipped: 'feeds illisible' }; }
  const enabledFeeds = allFeeds.filter((f) => f.enabled !== false);
  enabledFeeds.sort((a, b) => (b.priority || 5) - (a.priority || 5));

  // Cloudflare plafonne les sous-requêtes par invocation (50 en plan gratuit) : on n'interroge
  // qu'un quart des flux par créneau de 15 min, réparti par priorité (round-robin sur la liste triée).
  // Chaque flux est ainsi couvert une fois par heure.
  const groups = [[], [], [], []];
  enabledFeeds.forEach((f, i) => groups[i % groups.length].push(f));
  const slot = Math.floor(now.getTime() / (15 * 60 * 1000));
  const partIdx = slot % groups.length;
  const sliceFeeds = groups[partIdx];
  if (log) log('Scoop212 freshlist: volet ' + (partIdx + 1) + '/' + groups.length + ' — ' + sliceFeeds.length + ' flux');

  const results = await Promise.all(sliceFeeds.map(async (feed) => {
    try { return { feed, items: await fetchFeed(feed) }; }
    catch (e) { return null; }
  }));

  const items = [];
  const seenKeys = new Set();
  for (const r of results) {
    if (!r) continue;
    for (const raw of r.items) {
      const d = new Date(raw.dateRaw);
      if (isNaN(d.getTime())) continue;
      const title = cleanTitle(raw.title);
      if (!title) continue;
      const nt = normTitle(title);
      const key = 't:' + (nt ? nt.slice(0, 90) : raw.link || title);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const ageH = (now.getTime() - d.getTime()) / 36e5;
      if (ageH > MAX_AGE_HOURS || ageH < -6) continue;
      items.push({
        feed: r.feed, raw, title, link: raw.link || '', key, date: d,
        fresh: true, bodyText: raw.bodyText || '', categories: raw.categories || [], image: raw.image || '',
        priority: r.feed.priority || 5
      });
    }
  }

  // Score et trie par pertinence
  const scored = items.map((it) => {
    let score = 0;
    const feedName = String((it.feed && it.feed.name) || '').toLowerCase();
    const title = String(it.title || '');
    const text = [title, it.bodyText || ''].join(' ').toLowerCase();
    const norm = text.normalize ? text.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : text;
    const marocFeed = /elbotola|hespress|le360|yabiladi|aujourd. hui le maroc|morocco times|oujdacity|lnt\.ma|akhbarona|lavieeco|agadir24|al maghrib|marrakech 7|zagora|tanja news|le matin|snrt|medias24|telquel|assabah|almassae|mapnews|ledesk/.test(feedName);
    const marocContent = /\b(maroc|morocco|rabat|casablanca|marrakech|agadir|tanger|tetouan|fes|meknes|oujda|kenitra|laayoune|dakhla|sahara|hespress|aujourdhui|lavieeco|oujdacity|agadir24|marrakech7|tanjanews|zagorapress|medias24|telquel|yabiladi|bladi|h24info|le360|mapexpress|barlamane|botola|atlas lions|lions de l.atlas|equipe nationale|selection nationale)\b/.test(norm) ||
      /(المغرب|الرباط|الدار البيضاء|مراكش|أكادير|طنجة|فاس|وجدة|تطوان|القنيطرة|العيون|الداخلة|الصحراء|البطولة|المنتخب الوطني|أسود الأطلس)/.test(text);
    if (marocFeed) score += 40;
    if (marocContent) score += 30;
    if ((it.feed && it.feed.category) === 'SPORT') score += 20;
    score += (it.priority || 5) * 3;
    const ageH = (now.getTime() - it.date.getTime()) / 36e5;
    score += Math.max(0, 24 - ageH);
    return { it, score };
  });
  scored.sort((a, b) => b.score - a.score || new Date(b.it.date).getTime() - new Date(a.it.date).getTime());

  const top = scored.slice(0, 15);
  if (top.length === 0) {
    if (log) log('Scoop212 freshlist: aucun article frais (volet ' + (partIdx + 1) + '/' + groups.length + ')');
    return { ok: true, count: 0 };
  }

  // Fusionne avec la liste précédente (2 h max, 30 entrées max) pour que les boutons
  // des messages Telegram récents restent cliquables.
  let prevList = {};
  try { prevList = (await readRepoJson(env, 'data/freshlist.json')) || {}; } catch (e) { prevList = {}; }
  const nowMs = now.getTime();
  const kept = Object.entries(prevList)
    .filter(([, v]) => v && v.at && nowMs - Date.parse(v.at) < 2 * 3600 * 1000)
    .sort((a, b) => Date.parse(b[1].at) - Date.parse(a[1].at))
    .slice(0, 30);
  const freshlist = {};
  for (const [k, v] of kept) freshlist[k] = v;
  for (const s of top) {
    const hash = (await sha1Hex(s.it.link || s.it.title)).slice(0, 6);
    freshlist[hash] = {
      feed: s.it.feed ? s.it.feed.name : '',
      feedUrl: s.it.feed ? s.it.feed.url : '',
      lang: s.it.feed ? s.it.feed.lang : '',
      category: s.it.feed ? (s.it.feed.category || '') : '',
      title: s.it.title,
      link: s.it.link,
      date: s.it.date.toISOString(),
      bodyText: s.it.bodyText || '',
      categories: s.it.categories || [],
      image: s.it.image || '',
      score: s.score,
      at: now.toISOString()
    };
  }
  await commitFiles(env, 'freshlist: mise à jour (' + now.toISOString().slice(0, 16) + 'Z)', { 'data/freshlist.json': JSON.stringify(freshlist, null, 2) + '\n' });

  // Construit le message Telegram (articles numérotés → boutons ✅ 1 … ✅ 15)
  const lines = ['📰 Nouveaux articles frais — Scoop212 (volet ' + (partIdx + 1) + '/' + groups.length + ')', '', 'Choisis avec ✅ N ci-dessous :', ''];
  const buttons = [];
  let n = 0;
  for (const s of top) {
    const hash = (await sha1Hex(s.it.link || s.it.title)).slice(0, 6);
    const title = String(s.it.title || '').slice(0, 55);
    const feedName = String(s.it.feed && s.it.feed.name || '').slice(0, 25);
    const ageH = Math.round(((now.getTime() - s.it.date.getTime()) / 36e5) * 10) / 10;
    n++;
    lines.push(n + '. ' + scoreEmoji(s.score) + ' ' + title + ' — ' + feedName + ' (' + ageH + 'h)');
    buttons.push({ text: '✅ ' + n, callback_data: 'pub:' + hash });
  }
  const keyboard = [];
  for (let i = 0; i < buttons.length; i += 3) keyboard.push(buttons.slice(i, i + 3));
  keyboard.push([{ text: '❌ Tout ignorer', callback_data: 'skip:all' }]);

  const text = lines.join('\n').slice(0, 4000);
  await tgApi(env, 'sendMessage', {
    chat_id: env.TELEGRAM_CHAT_ID,
    text,
    reply_markup: { inline_keyboard: keyboard }
  });

  if (log) log('Scoop212 freshlist: ' + top.length + ' articles envoyés sur Telegram');
  return { ok: true, count: top.length };
}

function scoreEmoji(score) {
  if (score >= 60) return '🔥';
  if (score >= 40) return '⭐';
  if (score >= 20) return '📰';
  return '•';
}

/* Sélectionne un article depuis la liste fraîche : dépose un fichier de file dédié
   (data/queue/<hash>.json) — pas de read-modify-write partagé, donc plusieurs clics
   simultanés ne s'écrasent plus. Le cron suivant rédige FR/EN/AR, choisit l'image et
   envoie la carte d'approbation. */
async function handleFreshlistPublish(env, chatId, hash, answer, cq) {
  const freshlist = await readRepoJson(env, 'data/freshlist.json') || {};
  const item = freshlist[hash];
  if (!item) {
    await answer('Article introuvable dans la liste fraîche (déjà traité ?)');
    if (cq.message && cq.message.message_id) await tgApi(env, 'editMessageReplyMarkup', { chat_id: chatId, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [] } });
    return new Response('not found', { status: 404 });
  }
  const entry = {
    hash: hash,
    feed: item.feed || '',
    feedUrl: item.feedUrl || '',
    lang: item.lang || '',
    category: item.category || '',
    title: item.title || '',
    link: item.link || '',
    date: item.date || '',
    bodyText: item.bodyText || '',
    categories: item.categories || [],
    image: item.image || '',
    requestedAt: new Date().toISOString(),
    attempts: 0
  };
  try {
    await commitFiles(env, 'freshlist: sélection → file de génération (' + hash + ')', { ['data/queue/' + hash + '.json']: JSON.stringify(entry, null, 2) + '\n' });
  } catch (e) {
    await answer('Échec GitHub : ' + (e && e.message ? e.message : e));
    return new Response('commit failed', { status: 500 });
  }
  await answer('✅ En file — génération FR/EN/AR puis carte d’approbation (~1 min)');
  return new Response('ok', { status: 200 });
}

/* Génère un article choisi dans la liste fraîche : Firecrawl → Gemini FR/EN/AR → image → carte d'approbation. */
const FRESH_QUEUE_MAX_ATTEMPTS = 3;
async function processFreshQueue(env, log, control) {
  const paths = await getTreePaths(env);
  const queuePaths = [...paths].filter((p) => p.indexOf('data/queue/') === 0 && p.endsWith('.json')).sort();
  if (!queuePaths.length) return null;
  const queuePath = queuePaths[0];
  const hash = queuePath.slice('data/queue/'.length, -'.json'.length);
  const item = await readRepoJson(env, queuePath);
  if (!item) return null;
  // Retire le fichier de file + l'entrée de la liste fraîche (lecture fraîche via API GitHub).
  const removeQueueAndFresh = async (extra) => {
    const files = Object.assign({}, extra || {});
    files[queuePath] = null;
    const freshlist = await readRepoJson(env, 'data/freshlist.json');
    if (freshlist && freshlist[hash]) {
      delete freshlist[hash];
      files['data/freshlist.json'] = JSON.stringify(freshlist, null, 2) + '\n';
    }
    return files;
  };

  const date = new Date(item.date || '');
  if (isNaN(date.getTime())) date.setTime(Date.now());
  const it = {
    feed: { name: item.feed || 'Source', url: item.feedUrl || '', lang: item.lang || '', category: item.category || '', priority: 5 },
    raw: { creator: '', categories: item.categories || [] },
    title: item.title || '',
    link: item.link || '',
    key: 't:' + (normTitle(item.title) || item.link || hash),
    date,
    fresh: true,
    bodyText: item.bodyText || '',
    categories: item.categories || [],
    image: item.image || '',
    priority: 5,
    hash
  };

  // Déjà publié ou déjà en attente d'approbation ? → retire simplement de la file
  const alreadyPost = [...paths].some((p) => p.indexOf('data/posts/') === 0 && p.indexOf('-' + hash + '-') !== -1);
  const alreadyPending = [...paths].some((p) => p.indexOf('data/pending/') === 0 && p.endsWith('-' + hash + '.json'));
  if (alreadyPost || alreadyPending) {
    const files = await removeQueueAndFresh();
    await commitFiles(env, 'freshlist: déjà traité (' + hash + ')', files);
    if (log) log('Scoop212 freshlist: article déjà publié ou en attente (' + hash + ')');
    return { processed: true, summary: 'liste fraîche : déjà traité (' + hash + ')' };
  }

  const tgOn = !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);
  try {
    if (!env.GEMINI_API_KEY || !env.GITHUB_TOKEN) throw new Error('GEMINI_API_KEY ou GITHUB_TOKEN manquant');
    await enrichItem(it, env);
    const { byLang, model, stories } = await generateStories(env, it);
    // Image garantie : source → fallback web → image pertinente avec texte/logo → visuel par défaut.
    it.pageImage = await chooseArticleImage(env, it, stories, log);
    const builtPosts = [];
    for (const lang of LANGS) {
      const st = byLang.get(lang);
      if (!st) continue;
      builtPosts.push(buildPost(it, st, hash));
    }
    if (!builtPosts.length) throw new Error('aucun article généré');
    const files = await removeQueueAndFresh();
    if (control && control.requireApproval && tgOn) {
      const pendingId = String(builtPosts[0].slug || '').replace(/-[a-z]{2}$/, '') || hash;
      const bundle = {
        id: pendingId,
        hash: hash,
        createdAt: new Date().toISOString(),
        model,
        sourceUrl: it.link || '',
        sourceTitle: it.raw.creator || it.feed.name || '',
        feed: it.feed.name || '',
        posts: builtPosts
      };
      files['data/pending/' + pendingId + '.json'] = JSON.stringify(bundle, null, 2) + '\n';
      const sha = await commitFiles(env, 'freshlist: généré → en attente d’approbation (' + hash + ')', files);
      if (log) log('Scoop212 freshlist: en attente d’approbation ' + pendingId + ' (' + builtPosts.map((p) => p.lang).join(' · ') + ') @ ' + sha);
      await sendApprovalPrompt(env, bundle, log);
      return { processed: true, summary: 'liste fraîche : en attente d’approbation ' + pendingId };
    }
    for (const post of builtPosts) files['data/posts/' + post.slug + '.json'] = JSON.stringify(post, null, 2) + '\n';
    const sha = await commitFiles(env, 'freshlist: publié (' + hash + ')', files);
    if (log) log('Scoop212 freshlist: publié ' + builtPosts.map((p) => p.slug).join(' · ') + ' @ ' + sha);
    try { await runSocial(env, builtPosts, log); } catch (e) { if (log) log('Scoop212 social: ' + (e && e.message ? e.message : e)); }
    await sendTelegram(env, '✅ Scoop212 — article publié : ' + String(builtPosts[0].title || hash));
    return { processed: true, summary: 'liste fraîche : publié (' + hash + ')' };
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    const attempts = (Number(item.attempts) || 0) + 1;
    if (log) log('Scoop212 freshlist: échec génération ' + hash + ' (' + attempts + '/' + FRESH_QUEUE_MAX_ATTEMPTS + ') — ' + msg);
    try {
      if (attempts < FRESH_QUEUE_MAX_ATTEMPTS) {
        const retry = Object.assign({}, item, { attempts, lastError: msg.slice(0, 300) });
        await commitFiles(env, 'freshlist: échec génération, nouvel essai (' + hash + ') ' + attempts + '/' + FRESH_QUEUE_MAX_ATTEMPTS, { [queuePath]: JSON.stringify(retry, null, 2) + '\n' });
      } else {
        const files = await removeQueueAndFresh();
        await commitFiles(env, 'freshlist: échec définitif (' + hash + ')', files);
        await sendTelegram(env, '❌ Scoop212 — échec de génération pour « ' + String(it.title || hash).slice(0, 80) + ' » (' + FRESH_QUEUE_MAX_ATTEMPTS + ' essais) : ' + msg.slice(0, 200));
      }
    } catch (e2) {
      if (log) log('Scoop212 freshlist: file non mise à jour — ' + (e2 && e2.message ? e2.message : e2));
    }
    return { processed: true, summary: 'liste fraîche : échec génération (' + attempts + '/' + FRESH_QUEUE_MAX_ATTEMPTS + ')' };
  }
}

/* Ignore un article depuis la liste fraîche (supprime de freshlist.json). */
async function handleFreshlistSkip(env, chatId, hash, answer, cq) {
  const freshlist = await readRepoJson(env, 'data/freshlist.json') || {};
  if (hash === 'all') {
    await commitFiles(env, 'freshlist: tout ignoré', { 'data/freshlist.json': '{}' + '\n' });
    await answer('Liste fraîche vidée');
  } else {
    delete freshlist[hash];
    await commitFiles(env, 'freshlist: ignoré (' + hash + ')', { 'data/freshlist.json': JSON.stringify(freshlist, null, 2) + '\n' });
    await answer('Article ignoré');
  }
  if (cq.message && cq.message.message_id) await tgApi(env, 'editMessageReplyMarkup', { chat_id: chatId, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [] } });
  return new Response('ok', { status: 200 });
}

/* Enregistre l'erreur dans data/last-run.json, compte les échecs consécutifs et alerte sur Telegram. */
async function recordFailure(env, label, e, prevReport) {
  const prev = prevReport !== undefined ? prevReport : await readRepoJson(env, 'data/last-run.json');
  const streak = (Number(prev && prev.consecutiveFailures) || 0) + 1;
  const nowIso = new Date().toISOString();
  const errorText = (label ? label + ' — ' : '') + (e && e.message ? e.message : e);
  const recent = Array.isArray(prev && prev.recentFailures) ? prev.recentFailures.slice(-9) : [];
  recent.push({ at: nowIso, error: errorText.slice(0, 300) });
  const report = {
    at: nowIso,
    failed: 1,
    publishedFiles: 0,
    error: errorText.slice(0, 900),
    consecutiveFailures: streak,
    failures: [errorText.slice(0, 900)],
    recentFailures: recent.slice(-10),
    requestHandled: (prev && prev.requestHandled) || ''
  };
  if (env && env.GITHUB_TOKEN) {
    try {
      await commitFiles(env, 'chore: erreur auto (' + nowIso.slice(0, 16) + 'Z)', {
        'data/last-run.json': JSON.stringify(report, null, 2) + '\n'
      });
    } catch (err) {
      console.error('Scoop212 cron: impossible d’écrire le rapport d’erreur — ' + (err && err.message ? err.message : err));
    }
  }
  if (streak === ALERT_AFTER || (streak > ALERT_AFTER && streak % 10 === 0)) {
    await sendTelegram(env, '⚠️ Scoop212 — ' + streak + ' échecs consécutifs\n' + errorText.slice(0, 500));
  }
  return report;
}
async function reportFailure(env, label, e) {
  return recordFailure(env, label, e);
}

/* ================= réseaux sociaux (X / Facebook / Instagram) ================= */
function socialUrl(post) {
  return SITE_URL + '/article?slug=' + encodeURIComponent(post.slug) + '&lang=' + encodeURIComponent(post.lang);
}
function socialHashtags(lang) {
  if (lang === 'ar') return '#SCOOP212 #المغرب #أخبار';
  if (lang === 'en') return '#SCOOP212 #Morocco #News';
  return '#SCOOP212 #Maroc #Actu';
}
function socialCaption(post, short) {
  const url = socialUrl(post);
  if (short) {
    const title = String(post.title || '');
    const shortTitle = title.length > 110 ? title.slice(0, 107).trimEnd() + '…' : title;
    return (shortTitle + '\n\n' + url + '\n\n' + socialHashtags(post.lang)).slice(0, 280);
  }
  const lead = post.excerpt ? post.excerpt + '\n\n' : '';
  return post.title + '\n\n' + lead + '👉 ' + url + '\n\n' + socialHashtags(post.lang);
}
async function postToSocial(env, platform, post) {
  if (platform === 'x') {
    if (!env.X_ACCESS_TOKEN) return { skipped: 'X_ACCESS_TOKEN absent' };
    const res = await fetch('https://api.x.com/2/tweets', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + env.X_ACCESS_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: socialCaption(post, true) }),
      signal: AbortSignal.timeout(20000)
    });
    if (!res.ok) throw new Error('X HTTP ' + res.status + ' : ' + (await res.text()).slice(0, 200));
    return { ok: true };
  }
  if (platform === 'facebook') {
    if (!env.FB_PAGE_TOKEN || !env.FB_PAGE_ID) return { skipped: 'FB_PAGE_TOKEN / FB_PAGE_ID absents' };
    const body = new URLSearchParams({ message: socialCaption(post), link: socialUrl(post), access_token: env.FB_PAGE_TOKEN });
    const res = await fetch('https://graph.facebook.com/v21.0/' + encodeURIComponent(env.FB_PAGE_ID) + '/feed', {
      method: 'POST', body, signal: AbortSignal.timeout(20000)
    });
    if (!res.ok) throw new Error('Facebook HTTP ' + res.status + ' : ' + (await res.text()).slice(0, 200));
    return { ok: true };
  }
  if (platform === 'instagram') {
    if (!env.FB_PAGE_TOKEN || !env.IG_BUSINESS_ID) return { skipped: 'FB_PAGE_TOKEN / IG_BUSINESS_ID absents' };
    if (!post.image || !/^https?:\/\//.test(post.image)) return { skipped: 'image manquante' };
    const base = 'https://graph.facebook.com/v21.0/' + encodeURIComponent(env.IG_BUSINESS_ID);
    const cRes = await fetch(base + '/media?' + new URLSearchParams({ image_url: post.image, caption: socialCaption(post), access_token: env.FB_PAGE_TOKEN }), { method: 'POST', signal: AbortSignal.timeout(30000) });
    if (!cRes.ok) throw new Error('Instagram media HTTP ' + cRes.status + ' : ' + (await cRes.text()).slice(0, 200));
    const cj = await cRes.json();
    const pRes = await fetch(base + '/media_publish?' + new URLSearchParams({ creation_id: cj.id || '', access_token: env.FB_PAGE_TOKEN }), { method: 'POST', signal: AbortSignal.timeout(30000) });
    if (!pRes.ok) throw new Error('Instagram publish HTTP ' + pRes.status + ' : ' + (await pRes.text()).slice(0, 200));
    return { ok: true };
  }
  return { skipped: 'plateforme inconnue' };
}
async function runSocial(env, posts, log) {
  if (!posts || !posts.length) return;
  if (!env.X_ACCESS_TOKEN && !env.FB_PAGE_TOKEN) return;
  const state = (await readRepoJson(env, 'data/social.json')) || { last: {}, recent: [] };
  if (!state.last) state.last = {};
  if (!Array.isArray(state.recent)) state.recent = [];
  const now = new Date();
  const hourSlot = now.toISOString().slice(0, 13);
  let dirty = false;
  for (const platform of SOCIAL_PLATFORMS) {
    const last = state.last[platform];
    if (last && String(last.at || '').slice(0, 13) === hourSlot) continue; // déjà posté cette heure
    const prefer = last && last.lang === 'fr' ? 'ar' : 'fr';              // alterne FR / AR
    const rank = (l) => (l === prefer ? 0 : (l === 'fr' || l === 'ar' ? 1 : 2));
    const sorted = posts.slice().sort((a, b) => rank(a.lang) - rank(b.lang));
    let count = 0;
    for (const post of sorted) {
      if (count >= SOCIAL_MAX_PER_HOUR) break;
      try {
        const r = await postToSocial(env, platform, post);
        if (r && r.skipped) { log('Scoop212 social ' + platform + ': ' + r.skipped); break; }
        state.last[platform] = { at: now.toISOString(), lang: post.lang, slug: post.slug };
        state.recent.push({ at: now.toISOString(), platform, lang: post.lang, slug: post.slug });
        state.recent = state.recent.slice(-30);
        dirty = true;
        count++;
        log('Scoop212 social: ' + platform + ' ← ' + post.slug);
      } catch (e) {
        log('Scoop212 social ' + platform + ': échec — ' + (e && e.message ? e.message : e));
      }
    }
  }
  if (dirty && env.GITHUB_TOKEN) {
    try {
      await commitFiles(env, 'auto: réseaux sociaux (' + now.toISOString().slice(0, 16) + 'Z)', {
        'data/social.json': JSON.stringify(state, null, 2) + '\n'
      });
    } catch (e) { log('Scoop212 social: état non enregistré — ' + (e && e.message ? e.message : e)); }
  }
}

/* ================= FOOTBALL (classements + scores) ================= */
const FOOTBALL_LEAGUES = {
  botola: { page: '2026–27 Botola Pro', scores: 'livescore' },
  ligue1: { page: '2026–27 Ligue 1', scores: 'espn', slug: 'fra.1' },
  premier: { page: '2026–27 Premier League', scores: 'espn', slug: 'eng.1' },
  laliga: { page: '2026–27 La Liga', scores: 'espn', slug: 'esp.1' },
  seriea: { page: '2026–27 Serie A', scores: 'espn', slug: 'ita.1' },
  ucl: { page: '2026–27 UEFA Champions League', scores: 'espn', slug: 'uefa.champions' }
};
const FOOTBALL_TTL = 5 * 60 * 1000;
const footballCache = new Map();

const FOOTBALL_LEAGUE_LOGOS = {
  botola: 'https://upload.wikimedia.org/wikipedia/fr/2/2f/Botola-logo-maroc.png',
  ligue1: 'https://a.espncdn.com/i/leaguelogos/soccer/500/9.png',
  premier: 'https://a.espncdn.com/i/leaguelogos/soccer/500/23.png',
  laliga: 'https://a.espncdn.com/i/leaguelogos/soccer/500/15.png',
  seriea: 'https://a.espncdn.com/i/leaguelogos/soccer/500/12.png',
  ucl: 'https://a.espncdn.com/i/leaguelogos/soccer/500/2.png'
};

const LIVESCORE_TEAM_IMG = 'https://storage.livescore.com/images/team/medium/';
const BOTOLA_LOGOS = {
  'kac marrakech': 'enet/102042.png', 'kacm': 'enet/102042.png',
  'cod meknes': 'enet/102032.png',
  'ir tanger': 'enet/316657.png', 'ittihad tanger': 'enet/316657.png',
  'wydad ac': 'enet/102050.png', 'wydad casablanca': 'enet/102050.png',
  'hus agadir': 'enet/102037.png', 'hassania agadir': 'enet/102037.png',
  'rs berkane': 'enet/316652.png',
  'as far': 'enet/102035.png', 'far rabat': 'enet/102035.png',
  'fus rabat': 'enet/102036.png',
  'raja ca': 'enet/102049.png', 'raja casablanca': 'enet/102049.png',
  'mas fez': 'enet/102043.png', 'mas fes': 'enet/102043.png',
  'ws temara': 'enet/570488.png', 'widad temara': 'enet/570488.png',
  'dh el jadida': 'enet/102033.png', 'difaa el jadida': 'enet/102033.png',
  'uts rabat': 'enet/320835.png', 'union touarga sport': 'enet/320835.png',
  'us amal tiznit': 'enet/1899432.png',
  'ma tetouan': 'enet/102044.png', 'mat tetouan': 'enet/102044.png',
  'rca zemamra': 'enet/950070.png', 'renaissance club zemamra': 'enet/950070.png'
};

const TEAM_ALIASES = {
  'athletic bilbao': 'athletic club'
};

function normalizeTeamName(name) {
  return String(name || '')
    .replace(/ø/gi, 'o').replace(/ł/gi, 'l').replace(/đ/gi, 'd').replace(/ß/gi, 'ss')
    .replace(/[æÆ]/g, 'ae').replace(/[œŒ]/g, 'oe')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function botolaLogo(name) {
  const key = normalizeTeamName(name);
  const img = BOTOLA_LOGOS[key];
  return img ? LIVESCORE_TEAM_IMG + img : '';
}

function teamNameAr(name) {
  const key = normalizeTeamName(name);
  return TEAM_NAMES_AR[key] || '';
}

async function getEspnTeams(slug) {
  const j = await fetchFootballJson('https://site.api.espn.com/apis/site/v2/sports/soccer/' + slug + '/teams');
  const leagues = (j && j.sports && j.sports[0] && j.sports[0].leagues) || [];
  const teams = [];
  for (const lg of leagues) {
    for (const entry of (lg.teams || [])) {
      const t = entry.team || entry;
      const logos = t.logos || [];
      const logo = t.logo || (logos[0] && logos[0].href) || '';
      if (!logo) continue;
      const names = [t.displayName, t.shortDisplayName, t.name, t.nickname, t.abbreviation, t.location]
        .map(normalizeTeamName).filter(Boolean);
      teams.push({ key: normalizeTeamName(t.displayName || t.name), names: [...new Set(names)], logo });
    }
  }
  return teams;
}

function findTeamLogo(name, teams) {
  const n = normalizeTeamName(name);
  if (!n || !teams || !teams.length) return '';
  const alias = TEAM_ALIASES[n] || n;
  const exact = teams.find(t => t.names.includes(alias));
  if (exact) return exact.logo;
  const cands = teams
    .filter(t => t.names.some(x => x.length >= 4 && (x.includes(alias) || alias.includes(x))))
    .sort((a, b) => a.key.length - b.key.length);
  return cands.length ? cands[0].logo : '';
}

function numOrZero(v) {
  const n = Number(v);
  return isFinite(n) ? n : 0;
}

async function fetchFootballJson(url, headers) {
  const r = await fetch(url, {
    headers: Object.assign({ 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Accept': 'application/json' }, headers || {})
  });
  if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url.slice(0, 80));
  const t = await r.text();
  return JSON.parse(t);
}

function cellText(html) {
  return decodeEntities(String(html || '')
    .replace(/<sup[\s\S]*?<\/sup>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' '))
    .replace(/&minus;/gi, '−')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseWikiTables(html) {
  const tables = [...String(html || '').matchAll(/<table[\s\S]*?<\/table>/gi)].map(m => m[0]);
  let standings = null;
  let grid = null;
  for (const t of tables) {
    const firstRow = (t.split(/<tr[^>]*>/i)[1] || '');
    const headText = cellText(firstRow);
    if (!standings && /\bPos\b/i.test(headText) && /\bPld\b/i.test(headText) && /\bPts\b/i.test(headText)) standings = t;
    if (!grid && /Home\s*\\\s*Away/i.test(headText)) grid = t;
  }
  const rows = [];
  if (standings) {
    for (const row of standings.split(/<tr[^>]*>/i).slice(1)) {
      const cells = [...row.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(m => m[1]);
      if (cells.length < 10) continue;
      const pos = parseInt(cellText(cells[0]), 10);
      if (!isFinite(pos)) continue;
      const team = cellText(cells[1]).replace(/\s*\([A-Z]\)\s*$/, '');
      if (!team) continue;
      const vals = cells.slice(2, 10).map(c => parseInt(cellText(c).replace(/[−–]/g, '-').replace(/^\+/, ''), 10));
      if (vals.slice(0, 8).some(v => !isFinite(v))) continue;
      rows.push({
        rank: pos,
        team,
        short: '',
        logo: '',
        played: vals[0],
        win: vals[1],
        draw: vals[2],
        loss: vals[3],
        gf: vals[4],
        ga: vals[5],
        gd: vals[6],
        points: vals[7],
        note: cells[10] ? cellText(cells[10]) : ''
      });
    }
  }
  const matches = [];
  if (grid) {
    const gridRows = grid.split(/<tr[^>]*>/i).slice(1);
    const headCells = gridRows[0] ? [...gridRows[0].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(m => m[1]) : [];
    const awayNames = headCells.slice(1).map(c => {
      const title = (c.match(/title="([^"]+)"/i) || [])[1];
      return (title || cellText(c)).replace(/\s*\([^)]*\)\s*$/, '').replace(/_/g, ' ').trim();
    });
    for (let r = 1; r < gridRows.length; r++) {
      const cells = [...gridRows[r].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(m => m[1]);
      if (cells.length < 2) continue;
      const home = cellText(cells[0]);
      for (let c = 1; c < cells.length && c <= awayNames.length; c++) {
        const m = cellText(cells[c]).match(/(\d+)\s*[–\-−]\s*(\d+)/);
        if (!m) continue;
        const away = awayNames[c - 1];
        if (!home || !away) continue;
        matches.push({
          id: 'wiki-' + r + '-' + c,
          date: null,
          state: 'post',
          status: 'FT',
          home: { name: home, short: '', logo: '', score: m[1] },
          away: { name: away, short: '', logo: '', score: m[2] }
        });
      }
    }
  }
  return { standings: rows, matches };
}

async function getWikiStandings(league) {
  const cfg = FOOTBALL_LEAGUES[league];
  const url = 'https://en.wikipedia.org/w/api.php?action=parse&page=' + encodeURIComponent(cfg.page) + '&prop=text&format=json&formatversion=2&redirects=1';
  const j = await fetchFootballJson(url, { 'User-Agent': 'Scoop212Bot/1.0 (https://lefil-site.aimanelahroussi.workers.dev)' });
  const html = j && j.parse && j.parse.text;
  if (!html) throw new Error('Wikipédia: page introuvable');
  const parsed = parseWikiTables(html);
  if (!parsed.standings.length) throw new Error('Wikipédia: classement introuvable');
  return parsed.standings;
}

function normEspnEvent(ev) {
  const comp = (ev.competitions && ev.competitions[0]) || {};
  const st = (comp.status && comp.status.type) || (ev.status && ev.status.type) || {};
  const competitors = comp.competitors || [];
  const pick = side => competitors.find(c => c.homeAway === side) || {};
  function team(c) {
    const t = c.team || {};
    const logos = t.logos || [];
    return {
      name: t.displayName || t.name || t.shortDisplayName || '',
      short: t.abbreviation || '',
      logo: t.logo || (logos[0] && logos[0].href) || '',
      score: c.score != null ? String(c.score) : ''
    };
  }
  return {
    id: String(ev.id || ''),
    date: ev.date || null,
    state: st.state || 'pre',
    status: st.detail || st.shortDetail || st.description || '',
    home: team(pick('home')),
    away: team(pick('away'))
  };
}

function parseEspnStandings(j) {
  const entries = [];
  for (const g of ((j && j.children) || [])) {
    const st = (g.standings && g.standings.entries) || [];
    for (const e of st) entries.push(e);
  }
  return entries.map(e => {
    const stats = {};
    for (const s of (e.stats || [])) stats[s.name] = s.value;
    const t = e.team || {};
    const logos = t.logos || [];
    return {
      rank: numOrZero(stats.rank),
      team: t.displayName || t.name || '',
      short: t.abbreviation || '',
      logo: t.logo || (logos[0] && logos[0].href) || '',
      played: numOrZero(stats.gamesPlayed),
      win: numOrZero(stats.wins),
      draw: numOrZero(stats.ties),
      loss: numOrZero(stats.losses),
      gf: numOrZero(stats.pointsFor),
      ga: numOrZero(stats.pointsAgainst),
      gd: numOrZero(stats.pointDifferential),
      points: numOrZero(stats.points),
      note: e.note && e.note.description ? e.note.description : ''
    };
  }).filter(r => r.team).sort((a, b) => a.rank - b.rank);
}

function ymdUtc(d) {
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

function shapeMatches(list) {
  const seen = new Set();
  const all = [];
  for (const m of list) {
    if (!m || !m.home || !m.away || !m.home.name || !m.away.name) continue;
    if (m.id && seen.has(m.id)) continue;
    if (m.id) seen.add(m.id);
    all.push(m);
  }
  all.sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0));
  const live = all.filter(m => m.state === 'in');
  const results = all.filter(m => m.state === 'post').slice(-8).reverse();
  const upcoming = all.filter(m => m.state === 'pre').slice(0, 8);
  return [...live, ...results, ...upcoming];
}

async function getEspnMatches(slug) {
  const base = 'https://site.api.espn.com/apis/site/v2/sports/soccer/' + slug + '/scoreboard';
  const now = new Date();
  const urls = [base];
  for (let i = 4; i >= 0; i--) urls.push(base + '?dates=' + ymdUtc(new Date(now.getTime() - i * 86400000)));
  const sbs = await Promise.all(urls.map(u => fetchFootballJson(u).catch(() => null)));
  const list = [];
  for (const sb of sbs) {
    for (const ev of ((sb && sb.events) || [])) {
      if (!ev || !ev.id) continue;
      const m = normEspnEvent(ev);
      m.id = 'espn-' + m.id;
      list.push(m);
    }
  }
  return shapeMatches(list);
}

function esdToIso(v) {
  const s = String(v || '').replace(/\D/g, '');
  if (s.length < 14) return null;
  return s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8) + 'T' + s.slice(8, 10) + ':' + s.slice(10, 12) + ':' + s.slice(12, 14) + 'Z';
}

const LIVESCORE_STAGES = {
  botola: { c: 'Morocco', n: 'Botola Pro' }
};

async function getLivescoreMatches(league) {
  const target = LIVESCORE_STAGES[league];
  if (!target) return [];
  const now = new Date();
  const dates = [];
  for (let i = -5; i <= 4; i++) dates.push(ymdUtc(new Date(now.getTime() + i * 86400000)));
  const days = await Promise.all(dates.map(d =>
    fetchFootballJson('https://prod-public-api.livescore.com/v1/api/app/date/soccer/' + d + '/0?MD=1').catch(() => null)
  ));
  const list = [];
  for (const day of days) {
    for (const st of ((day && day.Stages) || [])) {
      if (String(st.Cnm || '').toLowerCase() !== target.c.toLowerCase()) continue;
      if (String(st.Snm || '').toLowerCase() !== target.n.toLowerCase()) continue;
      for (const ev of (st.Events || [])) {
        if (!ev || !ev.Eid) continue;
        const eps = String(ev.Eps || '');
        if (/^(Canc\.?|Postp\.?|Aband\.?|Awarded?)$/i.test(eps)) continue;
        const state = eps === 'NS' ? 'pre' : (eps === 'FT' || eps === 'AET' || eps === 'AP') ? 'post' : 'in';
        const t1 = (ev.T1 && ev.T1[0]) || {};
        const t2 = (ev.T2 && ev.T2[0]) || {};
        list.push({
          id: 'ls-' + ev.Eid,
          date: esdToIso(ev.Esd),
          state,
          status: eps === 'FT' ? 'FT' : eps,
          home: { name: t1.Nm || '', short: t1.Abr || '', logo: t1.Img ? LIVESCORE_TEAM_IMG + t1.Img : '', score: ev.Tr1 != null ? String(ev.Tr1) : '' },
          away: { name: t2.Nm || '', short: t2.Abr || '', logo: t2.Img ? LIVESCORE_TEAM_IMG + t2.Img : '', score: ev.Tr2 != null ? String(ev.Tr2) : '' }
        });
      }
    }
  }
  return shapeMatches(list);
}

async function getFootball(league) {
  const hit = footballCache.get(league);
  if (hit && Date.now() - hit.at < FOOTBALL_TTL) return hit.data;
  const cfg = FOOTBALL_LEAGUES[league];
  const [standings, matches, teams] = await Promise.all([
    getWikiStandings(league),
    cfg.scores === 'livescore' ? getLivescoreMatches(league) : getEspnMatches(cfg.slug),
    league === 'botola' ? Promise.resolve([]) : getEspnTeams(cfg.slug).catch(() => [])
  ]);
  for (const r of standings) {
    r.logo = league === 'botola' ? botolaLogo(r.team) : findTeamLogo(r.team, teams);
    r.nameAr = teamNameAr(r.team);
  }
  for (const m of (matches || [])) {
    if (m.home) m.home.nameAr = teamNameAr(m.home.name);
    if (m.away) m.away.nameAr = teamNameAr(m.away.name);
  }
  const data = {
    league,
    leagueLogo: FOOTBALL_LEAGUE_LOGOS[league] || '',
    source: 'Wikipédia · ' + (cfg.scores === 'livescore' ? 'LiveScore' : 'ESPN'),
    updatedAt: new Date().toISOString(),
    standings,
    matches
  };
  footballCache.set(league, { at: Date.now(), data });
  return data;
}

/* ================= BASKETBALL / TENNIS (scores + classements) ================= */
const SPORT_LEAGUES = {
  nba: { sport: 'basketball', slug: 'nba', logo: 'https://a.espncdn.com/i/teamlogos/leagues/500/nba.png' },
  atp: { sport: 'tennis', slug: 'atp', logo: '' },
  wta: { sport: 'tennis', slug: 'wta', logo: '' }
};
const sportCache = new Map();

async function getNbaStandings() {
  const j = await fetchFootballJson('https://site.api.espn.com/apis/v2/sports/basketball/nba/standings?region=us&lang=en&contentorigin=espn');
  const groups = [];
  for (const g of (j && j.children) || []) {
    const gname = String(g.name || '');
    const group = /east/i.test(gname) ? 'east' : /west/i.test(gname) ? 'west' : (g.abbreviation || gname || '');
    const entries = (g.standings && g.standings.entries) || [];
    const rows = [];
    for (const e of entries) {
      const st = {};
      for (const s of (e.stats || [])) { if (s && s.name && !(s.name in st)) st[s.name] = s.value; }
      const t = e.team || {};
      const logos = t.logos || [];
      const win = numOrZero(st.wins), loss = numOrZero(st.losses);
      const pct = numOrZero(st.winPercent);
      rows.push({
        rank: 0,
        group,
        team: t.displayName || t.name || '',
        short: t.abbreviation || '',
        logo: (logos[0] && logos[0].href) || '',
        played: win + loss,
        win,
        draw: 0,
        loss,
        gf: Math.round(numOrZero(st.pointsFor)),
        ga: Math.round(numOrZero(st.pointsAgainst)),
        gd: Math.round(numOrZero(st.differential) * 10) / 10,
        points: (pct * 100).toFixed(1) + '%',
        winPct: pct,
        note: ''
      });
    }
    rows.sort((a, b) => (b.winPct - a.winPct) || (b.win - a.win) || a.team.localeCompare(b.team));
    rows.forEach((r, i) => { r.rank = i + 1; });
    groups.push({ group, rows });
  }
  groups.sort((a, b) => (a.group === 'east' ? -1 : 1) - (b.group === 'east' ? -1 : 1));
  return groups.flatMap(g => g.rows);
}

async function getNbaMatches() {
  const base = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard';
  const now = Date.now();
  const days = [];
  for (let i = -2; i <= 4; i++) days.push(ymdUtc(new Date(now + i * 86400000)));
  const sbs = await Promise.all(days.map(d => fetchFootballJson(base + '?dates=' + d).catch(() => null)));
  const list = [];
  for (const sb of sbs) {
    for (const ev of ((sb && sb.events) || [])) {
      if (!ev || !ev.id) continue;
      const m = normEspnEvent(ev);
      m.id = 'nba-' + m.id;
      list.push(m);
    }
  }
  return shapeMatches(list);
}

function tennisFlag(a) {
  const f = a && a.flag;
  return typeof f === 'string' ? f : ((f && f.href) || '');
}

function tennisSetsWon(c) {
  const ls = c.linescores || [];
  if (ls.length) return String(ls.filter(s => s && s.winner).length);
  return c.score != null ? String(c.score) : '';
}

async function getTennisRankings(slug) {
  const j = await fetchFootballJson('https://site.api.espn.com/apis/site/v2/sports/tennis/' + slug + '/rankings');
  const ranks = (j && j.rankings && j.rankings[0] && j.rankings[0].ranks) || [];
  return ranks.slice(0, 50).map(r => {
    const a = r.athlete || {};
    return {
      rank: numOrZero(r.current),
      team: a.displayName || a.fullName || '',
      short: '',
      logo: tennisFlag(a),
      played: '', win: '', draw: '', loss: '', gf: '', ga: '', gd: '',
      points: r.points != null ? String(r.points) : '',
      note: a.flagAltText || ''
    };
  }).filter(r => r.team);
}

async function getTennisMatches(slug) {
  const base = 'https://site.api.espn.com/apis/site/v2/sports/tennis/' + slug + '/scoreboard';
  const now = Date.now();
  const [cur, rng] = await Promise.all([
    fetchFootballJson(base).catch(() => null),
    fetchFootballJson(base + '?dates=' + ymdUtc(new Date(now)) + '-' + ymdUtc(new Date(now + 45 * 86400000))).catch(() => null)
  ]);
  const compCount = ev => (ev.groupings || []).reduce((n, g) => n + ((g.competitions || []).length), 0);
  const events = new Map();
  for (const sb of [cur, rng]) {
    for (const ev of ((sb && sb.events) || [])) {
      if (!ev || !ev.id) continue;
      const old = events.get(ev.id);
      if (!old || compCount(ev) > compCount(old)) events.set(ev.id, ev);
    }
  }
  const real = [];
  const tourns = [];
  for (const ev of events.values()) {
    let realCount = 0;
    for (const g of (ev.groupings || [])) {
      const gs = (g.grouping && g.grouping.slug) || '';
      if (!/singles/i.test(gs)) continue;
      for (const c of (g.competitions || [])) {
        const comps = c.competitors || [];
        if (comps.length < 2) continue;
        const names = [0, 1].map(i => {
          const a = comps[i].athlete || {};
          return String(a.displayName || a.shortName || a.fullName || '').trim();
        });
        if (!names[0] || !names[1] || names.some(n => /^TBD$/i.test(n))) continue;
        const st = (c.status && c.status.type && c.status.type.state) || (ev.status && ev.status.type && ev.status.type.state) || 'pre';
        const mk = x => {
          const a = x.athlete || {};
          return {
            name: a.displayName || a.shortName || '',
            short: a.shortName || '',
            logo: tennisFlag(a),
            score: tennisSetsWon(x)
          };
        };
        real.push({
          id: 'ten-' + (c.id || (ev.id + '-' + real.length)),
          date: c.date || ev.date || null,
          state: st,
          status: (c.status && c.status.type && (c.status.type.detail || c.status.type.description)) || (c.round && c.round.displayName) || '',
          eventName: ev.name || '',
          round: (c.round && c.round.displayName) || '',
          home: mk(comps[0]),
          away: mk(comps[1])
        });
        realCount++;
      }
    }
    if (!realCount) {
      const st = (ev.status && ev.status.type && ev.status.type.state) || 'pre';
      if (st === 'pre') {
        tourns.push({ id: 'ten-t-' + ev.id, date: ev.date || null, endDate: ev.endDate || null, state: 'pre', event: true, title: ev.name || '', subtitle: '' });
      }
    }
  }
  const seen = new Set();
  const all = [];
  for (const m of real) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    all.push(m);
  }
  const byDate = (a, b) => new Date(a.date || 0) - new Date(b.date || 0);
  const live = all.filter(m => m.state === 'in').sort(byDate);
  const results = all.filter(m => m.state === 'post').sort(byDate).slice(-8).reverse();
  const pre = all.filter(m => m.state === 'pre').sort(byDate).slice(0, 8);
  const future = tourns.sort(byDate).slice(0, Math.max(0, 8 - pre.length));
  return [...live, ...results, ...pre, ...future];
}

async function getSport(league) {
  const hit = sportCache.get(league);
  if (hit && Date.now() - hit.at < FOOTBALL_TTL) return hit.data;
  const cfg = SPORT_LEAGUES[league];
  if (!cfg) throw new Error('Ligue inconnue');
  let standings = [], matches = [];
  if (cfg.sport === 'basketball') {
    const res = await Promise.all([getNbaStandings(), getNbaMatches()]);
    standings = res[0];
    matches = res[1];
  } else if (cfg.sport === 'tennis') {
    const res = await Promise.all([getTennisRankings(cfg.slug), getTennisMatches(cfg.slug)]);
    standings = res[0];
    matches = res[1];
  }
  const data = {
    sport: cfg.sport,
    league,
    leagueLogo: cfg.logo || '',
    source: 'ESPN',
    updatedAt: new Date().toISOString(),
    standings,
    matches
  };
  sportCache.set(league, { at: Date.now(), data });
  return data;
}

/* ================= SEO : robots.txt + sitemap.xml ================= */
const SITEMAP_TTL = 30 * 60 * 1000;
let sitemapCache = null;

function xmlEsc(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function articleUrl(slug, lang) {
  return SITE_URL + '/article?slug=' + encodeURIComponent(slug) + '&lang=' + encodeURIComponent(lang);
}
function buildSitemap(posts) {
  const byHash = new Map();
  for (const p of posts || []) {
    const m = /-([a-f0-9]{6})-(fr|en|ar)$/.exec(p.slug || '');
    if (!m) continue;
    if (!byHash.has(m[1])) byHash.set(m[1], {});
    byHash.get(m[1])[m[2]] = p;
  }
  const urls = [];
  const staticPages = ['fr', 'en', 'ar'].flatMap((l) => [
    { loc: SITE_URL + '/?lang=' + l, prio: '1.0' },
    { loc: SITE_URL + '/legal?lang=' + l, prio: '0.3' }
  ]).concat([
    { loc: SITE_URL + '/football?lang=fr', prio: '0.8' },
    { loc: SITE_URL + '/sport?lang=fr&sport=basketball&league=nba', prio: '0.8' },
    { loc: SITE_URL + '/sport?lang=fr&sport=tennis&league=atp', prio: '0.8' }
  ]);
  for (const s of staticPages) urls.push('<url><loc>' + xmlEsc(s.loc) + '</loc><priority>' + s.prio + '</priority></url>');
  for (const group of byHash.values()) {
    for (const lang of Object.keys(group)) {
      const p = group[lang];
      let alternates = '';
      for (const l of ['fr', 'en', 'ar']) {
        if (group[l]) alternates += '<xhtml:link rel="alternate" hreflang="' + l + '" href="' + xmlEsc(articleUrl(group[l].slug, l)) + '"/>';
      }
      if (group.fr) alternates += '<xhtml:link rel="alternate" hreflang="x-default" href="' + xmlEsc(articleUrl(group.fr.slug, 'fr')) + '"/>';
      urls.push('<url><loc>' + xmlEsc(articleUrl(p.slug, lang)) + '</loc>' +
        (p.date ? '<lastmod>' + xmlEsc(String(p.date).slice(0, 10)) + '</lastmod>' : '') +
        '<changefreq>weekly</changefreq><priority>0.7</priority>' + alternates + '</url>');
    }
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n' +
    urls.join('\n') + '\n</urlset>\n';
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/__debug') {
      const info = {
        version: 'debug-2',
        at: new Date().toISOString(),
        hasGeminiKey: !!(env && env.GEMINI_API_KEY),
        hasGithubToken: !!(env && env.GITHUB_TOKEN),
        hasCronKey: !!(env && env.CRON_KEY),
        hasTelegram: !!(env && env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID),
        hasTelegramWebhookSecret: !!(await tgWebhookSecret(env || {})),
        hasX: !!(env && env.X_ACCESS_TOKEN),
        hasFacebook: !!(env && env.FB_PAGE_TOKEN && env.FB_PAGE_ID),
        hasInstagram: !!(env && env.FB_PAGE_TOKEN && env.IG_BUSINESS_ID),
        publishMinuteMod: PUBLISH_MINUTE_MOD,
        imageFallback: 'bing+wikipedia+vision'
      };
      return new Response(JSON.stringify(info, null, 2), {
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
      });
    }
    if (url.pathname === '/robots.txt') {
      const body = 'User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /__cron\nDisallow: /__debug\nDisallow: /api/\n\nSitemap: ' + SITE_URL + '/sitemap.xml\n';
      return new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
    }
    if (url.pathname === '/sitemap.xml') {
      try {
        if (!sitemapCache || Date.now() - sitemapCache.at > SITEMAP_TTL) {
          const idx = await readRepoJson(env, 'data/posts.json');
          const posts = Array.isArray(idx) ? idx : (idx && idx.posts) || [];
          if (!posts.length) throw new Error('index vide');
          sitemapCache = { at: Date.now(), body: buildSitemap(posts) };
        }
        return new Response(sitemapCache.body, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=1800' } });
      } catch (e) {
        return new Response('sitemap indisponible : ' + (e && e.message ? e.message : e), { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
      }
    }
    if (url.pathname === '/api/football') {
      const league = String(url.searchParams.get('league') || 'botola').toLowerCase();
      if (!FOOTBALL_LEAGUES[league]) {
        return new Response(JSON.stringify({ error: 'Ligue inconnue' }), { status: 400, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
      }
      try {
        const data = await getFootball(league);
        return new Response(JSON.stringify(data), {
          headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=120' }
        });
      } catch (e) {
        return new Response(JSON.stringify({ error: String(e && e.message ? e.message : e) }), {
          status: 502, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
        });
      }
    }
    if (url.pathname === '/api/sport') {
      const league = String(url.searchParams.get('league') || 'nba').toLowerCase();
      if (!SPORT_LEAGUES[league]) {
        return new Response(JSON.stringify({ error: 'Ligue inconnue' }), { status: 400, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
      }
      try {
        const data = await getSport(league);
        return new Response(JSON.stringify(data), {
          headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=120' }
        });
      } catch (e) {
        return new Response(JSON.stringify({ error: String(e && e.message ? e.message : e) }), {
          status: 502, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
        });
      }
    }
    if (url.pathname === '/api/newsletter') {
      // newsletter inscription : enregistre l'email dans data/newsletter.json sur GitHub
      if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
      let body = null;
      try { body = await request.json(); } catch (e) { return new Response(JSON.stringify({ ok: false, error: 'JSON invalide' }), { status: 400, headers: { 'content-type': 'application/json; charset=utf-8' } }); }
      const email = String(body && body.email || '').trim().toLowerCase();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return new Response(JSON.stringify({ ok: false, error: 'Email invalide' }), { status: 400, headers: { 'content-type': 'application/json; charset=utf-8' } });
      }
      try {
        const path = 'data/newsletter.json';
        let existing = await readRepoJson(env, path) || { emails: [], updatedAt: '' };
        if (!Array.isArray(existing.emails)) existing.emails = [];
        if (existing.emails.includes(email)) {
          return new Response(JSON.stringify({ ok: true, message: 'Déjà inscrit' }), { headers: { 'content-type': 'application/json; charset=utf-8' } });
        }
        existing.emails.push(email);
        existing.updatedAt = new Date().toISOString();
        await commitFiles(env, 'newsletter: nouvel abonné ' + email, { [path]: JSON.stringify(existing, null, 2) + '\n' });
        return new Response(JSON.stringify({ ok: true, message: 'Inscrit avec succès' }), { headers: { 'content-type': 'application/json; charset=utf-8' } });
      } catch (e) {
        return new Response(JSON.stringify({ ok: false, error: String(e && e.message ? e.message : e) }), { status: 500, headers: { 'content-type': 'application/json; charset=utf-8' } });
      }
    }

    if (url.pathname === '/api/telegram/webhook') {
      if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
      const expected = await tgWebhookSecret(env);
      const got = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
      if (!expected || got !== expected) return new Response('forbidden', { status: 403 });
      let update = null;
      try { update = await request.json(); } catch (e) { return new Response('bad json', { status: 400 }); }
      try {
        return await handleTelegramUpdate(env, update);
      } catch (e) {
        console.error('Scoop212 telegram webhook: ' + (e && e.stack ? e.stack : e));
        return new Response('error', { status: 500 });
      }
    }
    if (url.pathname === '/api/telegram/chats') {
      // protégé par le token GitHub de l'admin (permission push sur le repo)
      const ghTok = String(request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
      if (!ghTok) return new Response(JSON.stringify({ ok: false, error: 'Token GitHub requis' }), { status: 401, headers: { 'content-type': 'application/json; charset=utf-8' } });
      try {
        const vr = await fetch('https://api.github.com/repos/' + repoOf(env), {
          headers: { 'Authorization': 'Bearer ' + ghTok, 'Accept': 'application/vnd.github+json', 'User-Agent': UA }
        });
        if (!vr.ok) return new Response(JSON.stringify({ ok: false, error: 'Token GitHub invalide ou expiré' }), { status: 401, headers: { 'content-type': 'application/json; charset=utf-8' } });
        const repo = await vr.json();
        if (!(repo && repo.permissions && repo.permissions.push)) {
          return new Response(JSON.stringify({ ok: false, error: 'Le token GitHub n’a pas la permission d’écriture sur le repo' }), { status: 403, headers: { 'content-type': 'application/json; charset=utf-8' } });
        }
        const out = await telegramChats(env);
        return new Response(JSON.stringify(out), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
      } catch (e) {
        return new Response(JSON.stringify({ ok: false, error: String(e && e.message ? e.message : e) }), { status: 500, headers: { 'content-type': 'application/json; charset=utf-8' } });
      }
    }
    if (url.pathname === '/__telegram') {
      if (!env || !env.CRON_KEY || url.searchParams.get('key') !== env.CRON_KEY) {
        return new Response('403 — clé incorrecte ou CRON_KEY manquant (?key=CRON_KEY).', { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      }
      if (url.searchParams.get('chats') === '1') {
        return new Response(JSON.stringify(await telegramChats(env), null, 2), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
      }
      if (!env.TELEGRAM_BOT_TOKEN) {
        return new Response('TELEGRAM_BOT_TOKEN manquant dans les secrets du Worker.', { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      }
      if (url.searchParams.get('set') === '1') {
        const secret = await tgWebhookSecret(env);
        if (!secret) {
          return new Response('Secret webhook introuvable : définis TELEGRAM_WEBHOOK_SECRET ou CRON_KEY dans les secrets du Worker.', { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8' } });
        }
        const webhookUrl = SITE_URL + '/api/telegram/webhook';
        const r = await tgApi(env, 'setWebhook', { url: webhookUrl, secret_token: secret, allowed_updates: ['callback_query', 'message'] });
        return new Response(JSON.stringify({ webhook: webhookUrl, result: r }, null, 2), {
          headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
        });
      }
      const info = await tgApi(env, 'getWebhookInfo', {});
      return new Response(JSON.stringify(info, null, 2), {
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
      });
    }
    if (url.pathname === '/__cron') {
      if (!env || !env.CRON_KEY) {
        return new Response('403 — CRON_KEY manquant : ajoute le secret CRON_KEY dans Cloudflare puis clique Deploy.', { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      }
      if (url.searchParams.get('key') !== env.CRON_KEY) {
        return new Response('403 — clé incorrecte : le paramètre ?key= ne correspond pas au secret CRON_KEY.', { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      }
      try {
        const result = await runAutomation(env, { force: true });
        return new Response(result.logs.join('\n') + '\n\nRésultat: ' + result.summary, {
          headers: { 'content-type': 'text/plain; charset=utf-8' }
        });
      } catch (e) {
        return new Response('ERREUR: ' + (e && e.stack ? e.stack : e), {
          status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' }
        });
      }
    }
    if (env && env.ASSETS && typeof env.ASSETS.fetch === 'function') {
      return env.ASSETS.fetch(request);
    }
    return new Response('Scoop212', { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  },
  async scheduled(event, env, ctx) {
    const task = (async () => {
      // auto-configuration du webhook Telegram (boutons Publier / Rejeter) — idempotent
      try {
        const hook = await ensureTelegramWebhook(env);
        if (hook && !hook.ok && !hook.already && hook.result) console.error('Scoop212 telegram webhook: ' + JSON.stringify(hook.result).slice(0, 300));
      } catch (e) {
        console.error('Scoop212 telegram webhook: ' + (e && e.message ? e.message : e));
      }
      return runAutomation(env);
    })().catch(async (e) => {
      console.error('Scoop212 cron: erreur fatale — ' + (e && e.stack ? e.stack : e));
      await reportFailure(env, 'erreur fatale', e);
    });
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(task);
    else await task;
  }
};

/* exports pour tests locaux */
export { parseRssItems, parseRssItem, parseStories, cleanStory, classifyCategory, classifySection, sanitizeHtml, slugify, decodeEntities, stripHtml, wordCount, buildPost, extractPageImage, extractArticleText, bingNewsCandidates, wikipediaImage, downloadImage, resolveImageUrl, decodeBingLink, parseWikiTables, parseEspnStandings, normEspnEvent, getFootball, getSport };
