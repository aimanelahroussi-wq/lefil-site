/* ===== LE FIL — SITE SCRIPT ===== */
(function () {
  'use strict';

  var DATA_URL = 'data/posts.json';
  var CATEGORY_META = {
    'TOUT': { desc: 'Toute l’actualité, sans filtre.' },
    'CULTURE': { desc: 'Ce qui bouge, ce qui reste.' },
    'SPORT': { desc: 'Résultats, sélections, terrain.' },
    'ÉCONOMIE': { desc: 'Ce qui change pour votre portefeuille.' }
  };
  var LANG_LABEL = { fr: 'FR', en: 'EN', ar: 'AR' };

  /* ---------- helpers ---------- */
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function qs(name) {
    return new URLSearchParams(location.search).get(name);
  }

  function formatDate(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    try {
      return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
    } catch (e) {
      return d.toLocaleDateString();
    }
  }

  function postUrl(p) {
    return 'article.html?slug=' + encodeURIComponent(p.slug);
  }

  /* ---------- theme toggle ---------- */
  (function theme() {
    var root = document.documentElement;
    var btn = document.getElementById('themeToggle');
    if (!btn) return;
    function sync() {
      var light = root.getAttribute('data-theme') === 'light';
      btn.textContent = light ? 'DARK' : 'LIGHT';
      btn.setAttribute('aria-pressed', light ? 'true' : 'false');
    }
    sync();
    btn.addEventListener('click', function () {
      var next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      root.setAttribute('data-theme', next);
      try { localStorage.setItem('lefil-theme', next); } catch (e) {}
      sync();
    });
  })();

  /* ---------- data ---------- */
  function loadPosts() {
    return fetch(DATA_URL, { cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (data) {
        var posts = Array.isArray(data) ? data : (data.posts || []);
        return posts.slice().sort(function (a, b) {
          return new Date(b.date).getTime() - new Date(a.date).getTime();
        });
      });
  }

  /* ---------- render pieces ---------- */
  function renderTicker(posts) {
    var track = document.getElementById('tickerTrack');
    if (!track) return;
    var items = posts.slice(0, 5).map(function (p) { return esc(p.title); });
    track.innerHTML = items.length
      ? items.join(' &nbsp;·&nbsp; ') + ' &nbsp;·&nbsp; '
      : 'LE FIL — L’INFO BRUTE, SANS FILTRE';
  }

  function imageHTML(p, cls) {
    if (p.image) {
      return '<img src="' + esc(p.image) + '" alt="' + esc(p.title) + '" loading="lazy">';
    }
    return '';
  }

  function cardHTML(p) {
    var lang = (p.lang || 'fr').toLowerCase();
    var noImg = !p.image ? ' card--noimage' : '';
    return '' +
      '<article class="card' + noImg + '">' +
        '<div class="card-image">' + imageHTML(p, 'card') + '</div>' +
        '<div class="card-body">' +
          '<div class="card-meta">' +
            '<span class="tag">' + esc(p.category || '') + '</span>' +
            '<span class="tag">' + esc(LANG_LABEL[lang] || lang.toUpperCase()) + '</span>' +
          '</div>' +
          '<h3><a href="' + postUrl(p) + '">' + esc(p.title) + '</a></h3>' +
          '<p>' + esc(p.excerpt || '') + '</p>' +
          '<div class="card-footer">' + esc(formatDate(p.date)) + ' · ' + esc(p.readingTime || '') + '</div>' +
        '</div>' +
      '</article>';
  }

  function featuredHTML(p) {
    var lang = (p.lang || 'fr').toLowerCase();
    var noImg = !p.image ? ' featured--noimage' : '';
    return '' +
      '<article class="featured' + noImg + '">' +
        '<div class="featured-image">' + imageHTML(p, 'card') + '</div>' +
        '<div class="featured-body">' +
          '<div class="card-meta">' +
            '<span class="tag accent">' + esc(p.category || '') + '</span>' +
            '<span class="tag">' + esc(LANG_LABEL[lang] || lang.toUpperCase()) + '</span>' +
          '</div>' +
          '<h2><a href="' + postUrl(p) + '">' + esc(p.title) + '</a></h2>' +
          '<p>' + esc(p.excerpt || '') + '</p>' +
          '<div class="card-footer">' + esc(formatDate(p.date)) + ' · ' + esc(p.readingTime || '') + '</div>' +
        '</div>' +
      '</article>';
  }

  function renderCards(el, posts) {
    if (!el) return;
    if (!posts.length) {
      el.innerHTML = '<div class="empty">Aucun article pour l’instant. <a href="index.html">Revenir au fil</a></div>';
      return;
    }
    el.innerHTML = posts.map(cardHTML).join('');
  }

  function markActiveLang(lang, linksSelector) {
    document.querySelectorAll((linksSelector || '.lang-switch') + ' a').forEach(function (a) {
      a.classList.toggle('active', (a.getAttribute('data-lang') || '').toLowerCase() === lang);
    });
  }

  /* ---------- page: index ---------- */
  function initIndex(posts) {
    renderTicker(posts);
    var lang = (qs('lang') || 'fr').toLowerCase();
    markActiveLang(lang);
    var filtered = posts.filter(function (p) { return (p.lang || 'fr').toLowerCase() === lang; });
    var grid = document.getElementById('postGrid');
    if (grid) renderCards(grid, filtered);
  }

  /* ---------- page: category ---------- */
  function initCategory(posts) {
    renderTicker(posts);
    var lang = (qs('lang') || 'fr').toLowerCase();
    markActiveLang(lang);
    var catParam = (qs('cat') || 'TOUT').toUpperCase();
    var meta = CATEGORY_META[catParam];
    if (!meta) { catParam = 'TOUT'; meta = CATEGORY_META['TOUT']; }

    var titleEl = document.getElementById('catTitle');
    var descEl = document.getElementById('catDesc');
    var countEl = document.getElementById('catCount');
    var featuredEl = document.getElementById('featuredSlot');
    var grid = document.getElementById('postGrid');

    if (titleEl) titleEl.textContent = catParam;
    if (descEl) descEl.textContent = meta.desc;
    document.title = catParam + ' — LE FIL';

    document.querySelectorAll('.lang-switch a').forEach(function (a) {
      var l = a.getAttribute('data-lang');
      if (l) a.setAttribute('href', 'category.html?cat=' + encodeURIComponent(catParam) + '&lang=' + encodeURIComponent(l));
    });

    var filtered = posts.filter(function (p) {
      var matchCat = catParam === 'TOUT' || (p.category || '').toUpperCase() === catParam;
      var matchLang = (p.lang || 'fr').toLowerCase() === lang;
      return matchCat && matchLang;
    });

    if (countEl) countEl.textContent = filtered.length + ' ARTICLE' + (filtered.length > 1 ? 'S' : '');

    if (featuredEl && filtered.length) {
      featuredEl.innerHTML = featuredHTML(filtered[0]);
      featuredEl.hidden = false;
      renderCards(grid, filtered.slice(1));
    } else {
      renderCards(grid, filtered);
    }
  }

  /* ---------- page: article ---------- */
  function initArticle(posts) {
    renderTicker(posts);
    var slug = qs('slug');
    var post = posts.filter(function (p) { return p.slug === slug; })[0];
    var root = document.getElementById('articleRoot');
    var relatedSec = document.getElementById('relatedSection');
    var relatedGrid = document.getElementById('relatedGrid');

    if (!post) {
      if (root) {
        root.innerHTML = '' +
          '<a href="index.html" class="back">← RETOUR AU FIL</a>' +
          '<div class="cat-eyebrow">ERREUR 404</div>' +
          '<h1 class="article-title">Article introuvable</h1>' +
          '<p class="article-deck">Ce lien ne correspond à aucun article. <a href="index.html">Retour au fil</a>.</p>';
      }
      if (relatedSec) relatedSec.hidden = true;
      return;
    }

    var lang = (post.lang || 'fr').toLowerCase();
    document.title = post.title + ' — LE FIL';
    document.documentElement.setAttribute('lang', lang);

    var shareUrl = location.origin + location.pathname + '?slug=' + encodeURIComponent(post.slug);
    var shareTitle = encodeURIComponent(post.title);

    var html = '' +
      '<a href="index.html" class="back">← RETOUR AU FIL</a>' +
      '<div class="article-tags-row">' +
        '<a href="category.html?cat=' + encodeURIComponent(post.category || '') + '" class="tag accent">' + esc(post.category || '') + '</a>' +
        '<span class="tag">' + esc(LANG_LABEL[lang] || lang.toUpperCase()) + '</span>' +
      '</div>' +
      '<h1 class="article-title" dir="auto">' + esc(post.title) + '</h1>' +
      (post.excerpt ? '<p class="article-deck" dir="auto">' + esc(post.excerpt) + '</p>' : '') +
      '<div class="article-meta">' +
        '<span>PAR <strong>' + esc(post.author || 'RÉDACTION') + '</strong></span>' +
        '<span>' + esc(formatDate(post.date)) + '</span>' +
        '<span>' + esc(post.readingTime || '') + '</span>' +
        (post.sourceUrl ? '<span>SOURCE <a href="' + esc(post.sourceUrl) + '" target="_blank" rel="noopener nofollow">' + esc(post.sourceTitle || 'ORIGINALE') + ' ↗</a></span>' : '') +
      '</div>' +
      (post.image
        ? '<figure class="article-image"><img src="' + esc(post.image) + '" alt="' + esc(post.title) + '">' + (post.imageCaption ? '<figcaption>' + esc(post.imageCaption) + '</figcaption>' : '') + '</figure>'
        : '') +
      '<div class="article-body" dir="auto">' + (post.content || '') + '</div>' +
      '<div class="article-footer">' +
        '<div class="share-label">PARTAGER</div>' +
        '<div class="share-buttons">' +
          '<a class="btn" target="_blank" rel="noopener" href="https://twitter.com/intent/tweet?url=' + encodeURIComponent(shareUrl) + '&text=' + shareTitle + '">X</a>' +
          '<a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=' + shareTitle + '%20' + encodeURIComponent(shareUrl) + '">WHATSAPP</a>' +
          '<a class="btn" target="_blank" rel="noopener" href="https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(shareUrl) + '">FACEBOOK</a>' +
          '<button class="btn" type="button" id="copyLink" data-url="' + esc(shareUrl) + '">COPIER LE LIEN</button>' +
        '</div>' +
      '</div>';

    if (root) root.innerHTML = html;

    var copyBtn = document.getElementById('copyLink');
    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        var url = copyBtn.getAttribute('data-url') || location.href;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(function () {
            copyBtn.textContent = 'LIEN COPIÉ';
            setTimeout(function () { copyBtn.textContent = 'COPIER LE LIEN'; }, 2000);
          });
        }
      });
    }

    /* related */
    var related = posts.filter(function (p) {
      return p.slug !== post.slug && (p.category || '').toUpperCase() === (post.category || '').toUpperCase();
    }).slice(0, 3);

    if (related.length) {
      relatedSec.hidden = false;
      relatedGrid.innerHTML = related.map(cardHTML).join('');
    }
  }

  /* ---------- boot ---------- */
  function boot() {
    var page = document.body.getAttribute('data-page');
    loadPosts()
      .then(function (posts) {
        if (page === 'index') initIndex(posts);
        else if (page === 'category') initCategory(posts);
        else if (page === 'article') initArticle(posts);
        else renderTicker(posts);
      })
      .catch(function (err) {
        console.error('LE FIL: failed to load posts.json', err);
        var grid = document.getElementById('postGrid');
        if (grid) {
          grid.innerHTML = '<div class="empty">Impossible de charger les articles. Lancez le site via un serveur local ou Cloudflare Pages.</div>';
        }
      });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
