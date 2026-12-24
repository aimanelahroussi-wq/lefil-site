import fs from 'node:fs';

/* ================= CONFIG ================= */
const FIRECRAWL_KEY = 'YOUR_FIRECRAWL_API_KEY'; // <-- replace with your key, never commit this

const FEEDS_FILE = 'feeds.json';
const OUT_FILE = 'morocco-scrape-results.json';

/* ================= HELPERS ================= */
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function cleanTitle(t) {
  return String(t || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 200);
}

function extractDate(str) {
  if (!str) return '';
  const m = str.match(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/);
  return m ? m[0] : '';
}

function parseRssFromMarkdown(md, feedName, feedUrl) {
  const articles = [];
  // Split on common RSS item boundaries
  const blocks = md.split(/(?=\n\s*[-*•]?\s*(?:title|article|item|\*\*|##|###|\[))/gi);

  for (const block of blocks) {
    const t = block.trim();
    if (!t || t.length < 20) continue;

    // Look for a title-like line
    const titleMatch = t.match(/^(?:#{1,6}\s*)?(.{10,200})/m);
    const title = titleMatch ? cleanTitle(titleMatch[1]) : '';

    // Look for a URL
    const urlMatch = t.match(/https?:\/\/[^\s<>"')]+/);
    const link = urlMatch ? urlMatch[0].replace(/[.,;)$]+$/, '') : '';

    // Look for a date
    const date = extractDate(t);

    if (title && (!link || link.includes(feedUrl.replace('https://', '').replace('http://', '').split('/')[0]))) {
      articles.push({
        feed: feedName,
        feedUrl,
        title,
        link: link || '',
        date,
        snippet: t.slice(0, 500)
      });
    }
  }

  // Deduplicate by link
  const seen = new Set();
  return articles.filter(a => {
    if (!a.link || seen.has(a.link)) return false;
    seen.add(a.link);
    return true;
  });
}

async function scrapeWithFirecrawl(url) {
  const res = await fetch('https://api.firecrawl.dev/v1/scrape', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + FIRECRAWL_KEY
    },
    body: JSON.stringify({
      url,
      formats: ['markdown'],
      onlyMainContent: true,
      skipHtml: true
    }),
    signal: AbortSignal.timeout(30000)
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error('HTTP ' + res.status + ' ' + txt.slice(0, 200));
  }
  return await res.json();
}

/* ================= MAIN ================= */
async function main() {
  const allFeeds = JSON.parse(fs.readFileSync(FEEDS_FILE, 'utf8')).feeds;

  // Filter Moroccan sources
  const marocFeeds = allFeeds.filter((f) => {
    const n = String(f.name || '').toLowerCase();
    const u = String(f.url || '').toLowerCase();
    const isMaroc = n.match(/maroc|morocco|oujda|agadir|marrakech|zagora|tanja|hespress|lematin|snrt|medias24|telquel|assabah|almassae|mapnews|ledesk|elbotola|le360|yabiladi|akhbarona|lavieeco|almaghrib/) ||
      u.match(/\.ma\/|elbotola\.com|hespress\.com|le360\.ma|yabiladi\.com|akhbarona\.com|lavieeco\.com|agadir24\.info|almaghribtoday\.net|marrakech7\.com|zagorapress\.com|tanjanews\.com|oujdacity\.net|lematin\.ma|snrtnews\.com|medias24\.com|telquel\.ma|ledesk\.ma|mapnews\.ma/);
    return isMaroc;
  });

  console.log('Found ' + marocFeeds.length + ' Moroccan feeds to scrape\n');

  const results = [];

  for (const feed of marocFeeds) {
    console.log('Scraping: ' + feed.name + ' (' + feed.url + ')');
    try {
      const j = await scrapeWithFirecrawl(feed.url);
      const md = j.data?.markdown || '';
      const articles = parseRssFromMarkdown(md, feed.name, feed.url);

      results.push({
        feed: feed.name,
        url: feed.url,
        lang: feed.lang,
        category: feed.category || '',
        type: feed.type || 'rss',
        status: 'ok',
        markdownLength: md.length,
        articleCount: articles.length,
        articles: articles.slice(0, 20) // keep first 20 per feed
      });

      console.log('  OK - ' + articles.length + ' articles extracted (' + md.length + ' chars markdown)');
    } catch (e) {
      console.log('  ERROR - ' + e.message);
      results.push({
        feed: feed.name,
        url: feed.url,
        lang: feed.lang,
        category: feed.category || '',
        type: feed.type || 'rss',
        status: 'error',
        error: e.message,
        articleCount: 0,
        articles: []
      });
    }

    // Polite delay between feeds (Firecrawl rate limits)
    await sleep(2000);
  }

  // Summary
  const ok = results.filter((r) => r.status === 'ok').length;
  const err = results.filter((r) => r.status === 'error').length;
  const totalArticles = results.reduce((s, r) => s + r.articleCount, 0);

  console.log('\n=== SUMMARY ===');
  console.log('Feeds OK: ' + ok);
  console.log('Feeds ERROR: ' + err);
  console.log('Total articles extracted: ' + totalArticles);

  fs.writeFileSync(OUT_FILE, JSON.stringify(results, null, 2) + '\n', 'utf8');
  console.log('\nResults saved to: ' + OUT_FILE);
}

main().catch((e) => {
  console.error('Fatal error:', e);
  process.exit(1);
});
