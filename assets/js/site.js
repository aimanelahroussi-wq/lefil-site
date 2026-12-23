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

  /* ---------- featured slider ---------- */
  function sliderHTML(p, idx, total) {
    var lang = (p.lang || 'fr').toLowerCase();
    var active = idx === 0 ? ' slider-slide--active' : '';
    var hasImg = !!p.image;
    return '' +
      '<article class="slider-slide' + active + '" data-slug="' + esc(p.slug) + '">' +
        (hasImg
          ? '<div class="slider-image"><img src="' + esc(p.image) + '" alt="' + esc(p.title) + '" loading="lazy"></div>'
          : '<div class="slider-image slider-image--noimage"><div class="ph">[IMAGE]</div></div>') +
        '<div class="slider-body">' +
          '<div class="slider-meta">' +
            '<span class="tag accent">' + esc(p.category || '') + '</span>' +
            '<span class="tag">' + esc(LANG_LABEL[lang] || lang.toUpperCase()) + '</span>' +
          '</div>' +
          '<h2><a href="' + postUrl(p) + '">' + esc(p.title) + '</a></h2>' +
          '<p class="slider-excerpt">' + esc(p.excerpt || '') + '</p>' +
          '<div class="slider-footer">' + esc(formatDate(p.date)) + ' · ' + esc(p.readingTime || '') + '</div>' +
        '</div>' +
      '</article>';
  }

  function renderSlider(posts) {
    var track = document.getElementById('sliderTrack');
    var pagination = document.getElementById('sliderPagination');
    var section = document.querySelector('.slider');
    if (!track || !section) return;

    // Prefer stories with images for the slider, fallback to any
    var withImg = posts.filter(function (p) { return !!p.image; });
    var withoutImg = posts.filter(function (p) { return !p.image; });
    var featured = withImg.slice(0, 3);
    if (featured.length < 3) {
      featured = featured.concat(withoutImg.slice(0, 3 - featured.length));
    }
    if (!featured.length) {
      section.hidden = true;
      return;
    }

    track.innerHTML = featured.map(sliderHTML).join('');
    pagination.innerHTML = featured.map(function (_, i) {
      return '<button class="slider-dot' + (i === 0 ? ' active' : '') + '" aria-label="Diapositive ' + (i + 1) + '" data-slide="' + i + '"></button>';
    }).join('');

    initSlider(featured.length);
  }

  var sliderState = {
    index: 0,
    total: 0,
    timer: null,
    interval: 5000,
    paused: false,
    isTouch: false,
    startX: 0,
    currentX: 0
  };

  function initSlider(total) {
    sliderState.total = total;
    sliderState.index = 0;
    clearInterval(sliderState.timer);

    var track = document.getElementById('sliderTrack');
    var prev = document.getElementById('sliderPrev');
    var next = document.getElementById('sliderNext');
    var section = document.querySelector('.slider');

    if (!track || !prev || !next) return;

    function goTo(index) {
      if (index < 0) index = sliderState.total - 1;
      if (index >= sliderState.total) index = 0;
      sliderState.index = index;
      updateSlider();
    }

    function nextSlide() { goTo(sliderState.index + 1); }
    function prevSlide() { goTo(sliderState.index - 1); }

    function updateSlider() {
      if (!track) return;
      track.style.transform = 'translateX(-' + (sliderState.index * 100) + '%)';
      var slides = track.querySelectorAll('.slider-slide');
      slides.forEach(function (s, i) {
        s.classList.toggle('slider-slide--active', i === sliderState.index);
      });
      var dots = document.querySelectorAll('.slider-dot');
      dots.forEach(function (d, i) {
        d.classList.toggle('active', i === sliderState.index);
      });
    }

    prev.addEventListener('click', function () { prevSlide(); resetTimer(); });
    next.addEventListener('click', function () { nextSlide(); resetTimer(); });

    document.querySelectorAll('.slider-dot').forEach(function (d) {
      d.addEventListener('click', function () {
        goTo(parseInt(d.getAttribute('data-slide'), 10));
        resetTimer();
      });
    });

    // Click anywhere on a slide opens its article (fixes wrong article opening)
    track.addEventListener('click', function (e) {
      var slide = e.target.closest('.slider-slide');
      if (!slide) return;
      e.preventDefault();
      var slug = slide.getAttribute('data-slug');
      if (slug) {
        location.href = 'article.html?slug=' + encodeURIComponent(slug);
      }
    });

    // Pause on hover
    section.addEventListener('mouseenter', function () { sliderState.paused = true; clearInterval(sliderState.timer); });
    section.addEventListener('mouseleave', function () { sliderState.paused = false; startTimer(); });

    // Touch swipe
    track.addEventListener('touchstart', function (e) {
      sliderState.isTouch = true;
      sliderState.startX = e.touches[0].clientX;
      sliderState.currentX = sliderState.startX;
      clearInterval(sliderState.timer);
    }, { passive: true });
    track.addEventListener('touchmove', function (e) {
      if (!sliderState.isTouch) return;
      sliderState.currentX = e.touches[0].clientX;
    }, { passive: true });
    track.addEventListener('touchend', function () {
      if (!sliderState.isTouch) return;
      var diff = sliderState.startX - sliderState.currentX;
      if (Math.abs(diff) > 40) {
        diff > 0 ? nextSlide() : prevSlide();
      }
      sliderState.isTouch = false;
      startTimer();
    });

    startTimer();
  }

  function startTimer() {
    if (sliderState.paused || sliderState.total <= 1) return;
    clearInterval(sliderState.timer);
    sliderState.timer = setInterval(function () { nextSlide(); }, sliderState.interval);
  }
  function resetTimer() { clearInterval(sliderState.timer); startTimer(); }

  function textCardHTML(p) {
    var lang = (p.lang || 'fr').toLowerCase();
    return '' +
      '<article class="text-item">' +
        '<div class="text-item-meta">' +
          '<span class="tag">' + esc(p.category || '') + '</span>' +
          '<span class="tag">' + esc(LANG_LABEL[lang] || lang.toUpperCase()) + '</span>' +
        '</div>' +
        '<h4><a href="' + postUrl(p) + '">' + esc(p.title) + '</a></h4>' +
        '<div class="text-item-footer">' + esc(formatDate(p.date)) + ' · ' + esc(p.readingTime || '') + '</div>' +
      '</article>';
  }

  function renderTextSidebar(posts) {
    var section = document.getElementById('textSidebar');
    var list = document.getElementById('textList');
    if (!section || !list) return;

    var textPosts = posts.filter(function (p) { return !p.image; });
    if (!textPosts.length) {
      section.hidden = true;
      return;
    }
    section.hidden = false;
    list.innerHTML = textPosts.map(textCardHTML).join('');
  }

  /* ---------- main grid (images only) ---------- */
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

    // Slider: top stories (with images preferred)
    renderSlider(filtered);

    // Main grid: only articles WITH images, equal heights
    var imagePosts = filtered.filter(function (p) { return !!p.image; });
    var grid = document.getElementById('postGrid');
    if (grid) renderCards(grid, imagePosts);

    // Text-only sidebar: articles without images
    renderTextSidebar(filtered);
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

    // Separate image vs text-only articles
    const imagePosts = filtered.filter(function (p) { return !!p.image; });
    const textPosts = filtered.filter(function (p) { return !p.image; });

    if (featuredEl && imagePosts.length) {
      featuredEl.innerHTML = featuredHTML(imagePosts[0]);
      featuredEl.hidden = false;
      renderCards(grid, imagePosts.slice(1));
    } else {
      featuredEl.hidden = true;
      renderCards(grid, imagePosts);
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
