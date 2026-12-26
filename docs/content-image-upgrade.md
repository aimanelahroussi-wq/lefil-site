# Scoop212 — Content & Image Upgrade (design)

_Validated 2026-12-26. Approach A — Gate + Audit._

## Understanding summary
- One upgrade covering: clean the existing site, reset the source policy, change the automation gate, rebuild the image search.
- Why: off-topic/foreign articles and bad pictures on the site; auto-publish runs on its own (`requireApproval:false`) and bypasses editor control.
- For: Aimane, sole editor — admin Review screen + Telegram, ~30 min/day.
- Constraints: Cloudflare Worker free tier (subrequest limits, no DB), GitHub as only storage, $0/month, existing uncommitted admin-login changes stay intact.
- Non-goals: paid APIs/storage, rebrand/redesign, football/sport pages, any auto-publish.

## Assumptions
- Missing / placeholder / broken images are repaired automatically (new picture approved by editor in Review; branded card if nothing acceptable).
- Stale `data/pending/*`, `data/queue/*`, `data/freshlist.json` are wiped at switchover.
- `feeds.json` (46 feeds) is the starting point for the trimmed pillar list.
- Decisions taken in chat; the 3-language bundles are one story in the admin.

## Decision log
| # | Decision | Alternatives | Why |
|---|---|---|---|
| 1 | Scope: all three as one redesign | phased | Single coherent pipeline |
| 2 | Delete unwanted articles via admin Review screen | chat list / Telegram | User choice — batch review with thumbnails |
| 3 | Keep search engines for images, tighter filtering | stock-only / AI / source-only | User choice |
| 4 | Source policy: Morocco-first 4 pillars + Morocco/Africa keyword gate for intl | keep world news | User choice |
| 5 | Manual-only pipeline — nothing published without editor OK | hybrid / auto-pick+approval / keep auto | User choice; AdSense safety |
| 6 | Bad image = off-topic, text/watermark/screenshot, low-res/wrong size, duplicate/broken/AI filler | — | All four selected |
| 7 | Approach A — Gate + Audit inside the existing Worker/admin | offline script / full queue rebuild | One pipeline, no rewrite risk |

## 1. Sources & content gate
- `feeds.json` per feed adds `pillar`: `maroc | football | economie | afrique | intl`.
- Kept pillars: Moroccan outlets (Hespress, Le Matin, Le360, Medias24, SNRT, Telquel, Mapnews, Le Desk, LNT, La Vie Eco, Aujourd'hui le Maroc, Yabiladi, Akhbarona, Agadir24, Marrakech7, Tanja News, Zagora Press, Al Maghrib Today, Oujda City, Assabah, Al Massae, Morocco Times, Le360 Sport, Hespress Sport), Morocco economy (Medias24, La Vie Eco), football (Elbotola ×3).
- Kept `intl` (conditional): BBC News, Guardian World, Al Jazeera, Euronews, France 24 AR, BBC Arabic, Sky News Arabia, Al Arabiya, France 24/RFI/Le Figaro Économie, France 24 Afrique, RFI Afrique, BBC Afrique, Jeune Afrique, Le Monde Afrique.
- Cut: Konbini, The Conversation FR, France 24 Sport, France 24 Économie (dup), any culture/tech.
- Gate `evaluateItem(it)` → `{ accept, pillar, score, reason }`, used by fresh list, ✅ click, generation.
  - Pillar feeds: accepted unless blocked.
  - `intl` feeds: only if title or first ~600 chars mention Morocco / Moroccan city or institution / Atlas Lions / Africa.
  - Blocklist in `data/rules.json`, editable in admin (starts small: horoscope, promo/bons plans, bonne année, webinaire, loto, plus noise topics: entertainment/Marvel/Harry Potter, French domestic politics, US weather, celebrity buzz).
  - Duplicate event collapse: title token similarity + URL hash.
- Admin **Sources** tab: toggle feed, priority, add/remove feed, edit blocklist words (writes feeds.json / data/rules.json).

## 2. Manual-only workflow
- Clock auto-picker removed. `requireApproval` forced `true`. Direct-publish branches removed from `processFreshQueue` and `/autoapprove`. Nothing writes `data/posts/` without explicit Publier.
- Cron (every minute):
  1. `data/queue/<hash>.json` processed first, one per minute (draft → image → pending bundle → Telegram card with image preview, Publier / Rejeter / Corriger / Changer l'image).
  2. Every 15 min: fresh list from one quarter of feeds (same rotation), gate-filtered, top 15, pillar emoji (🇲🇦 ⚽ 💰 🌍), buttons ✅ N / ❌ Tout ignorer.
  3. Dismissed hashes stored in `data/dismissed.json`.
- Switchover cleanup: wipe stale `data/pending/*`, `data/queue/*`, reset `data/freshlist.json`, `requireApproval:true`, keep `paused:false`.
- Admin panel: last fresh list, pending drafts, queue length; approval badge read-only; "Exécuter maintenant" sends fresh list immediately.

## 3. Image engine v2
Candidate order:
1. Source page `og:image` / `twitter:image` / JSON-LD image.
2. Same-story coverage: Bing News RSS → top 3 outlets → their `og:image`.
3. Wikipedia/Commons for named entities only.
4. Search engines (DDG, Bing Images, Google Images) as candidate pool only.

Hard pre-filters: stock/watermark hosts (Getty, Shutterstock, Alamy, Dreamstime, 123RF, iStock), social CDNs (Pinterest, Facebook, Instagram, Twitter), AI-generated paths, logos/icons/sprites, SVG/GIF/ICO, placeholders; size hints in URL (< ~600px wide rejected); URL hash already in `data/image-log.json`; duplicate results removed.

Post-download technical check (pure JS header read): width ≥ 800, height ≥ 400, ratio 1.25–2.1, bytes 15KB–1.2MB, real MIME; SHA-256 of bytes checked against `data/image-log.json`.

Vision grading (Gemini, strict JSON `{ subject: 0-100, text, screenshot, collage }`): accept if `subject ≥ 75`, no text/logo, no screenshot, no collage; grade up to 6 candidates, keep highest score, early stop at ≥ 90. "Relevant but has text" fallback removed. Fallback = branded 1200×630 Scoop212 card per pillar (Maroc / Football / Économie / Afrique / International), never placehold.co.

Storage: at publish the chosen image bytes are committed to `assets/img/articles/<hash>.<ext>`; post gets absolute URL + `imageCredit` / `imageSourceUrl`. Fetch fail at publish → branded card.

Site safety net: `onerror` → branded card on cards/article; posts without image show the branded card instead of being dropped from the grid.

## 4. Cleanup, Review screen & rollout
- Admin **Review** tab, grouped by story (3 languages = one row): thumbnail, FR title, source domain, category, date, pillar, image badges.
- Badges: `manquante`, `placeholder`, `miniature-recherche`, `doublon`, `non-vérifiée`, `peu probable`.
- Filters: source, catégorie, badge, langue, date; flagged first; "groupes similaires" highlights duplicate stories.
- Actions: Supprimer (3 languages, one commit), Réparer l'image (engine v2 → up to 4 scored candidate thumbnails → click to apply), "Réparer tout" queues `data/jobs/` processed one per cron minute.
- Rollout: keep WIP admin-login work → feeds/rules + manual-only + wipe stale → image engine v2 + cards + image-log → Review tab + repair jobs → user reviews → tests (gate, dimension parser, duplicate score as node scripts; `node --check`; dry-run gate on current freshlist.json) → deploy via GitHub push/wrangler → `/__debug`.

## Open items
- Final feed list confirmed in section 1 (approved).
- Restoring/pushing the earlier local commits (`5e0c866`) once GitHub network allows.
