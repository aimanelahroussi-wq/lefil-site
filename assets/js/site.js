/* ===== LE FIL — SITE SCRIPT ===== */
(function () {
  'use strict';

  var DATA_URL = 'data/posts.json';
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
    if (isNaN(d.getTime())) return 'Date inconnue';
    try {
      return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
    } catch (e) {
      return d.toLocaleString();
    }
  }

  function postUrl(p) {
    return 'article.html?slug=' + encodeURIComponent(p.slug);
  }

  /* ---------- sections ---------- */
  var SECTIONS = ['maroc', 'international', 'sport', 'culture'];
  var MENU_LABELS = {
    fr: { title: 'RUBRIQUES', latest: 'À LA UNE', maroc: 'MAROC', international: 'INTERNATIONAL', sport: 'SPORT', culture: 'CULTURE', menu: 'Ouvrir le menu', close: 'Fermer le menu', empty: 'Aucun article dans cette rubrique pour l’instant.', sectionKicker: 'RUBRIQUE' },
    en: { title: 'SECTIONS', latest: 'LATEST', maroc: 'MOROCCO', international: 'INTERNATIONAL', sport: 'SPORTS', culture: 'CULTURE', menu: 'Open menu', close: 'Close menu', empty: 'No articles in this section yet.', sectionKicker: 'SECTION' },
    ar: { title: 'الأقسام', latest: 'آخر الأخبار', maroc: 'المغرب', international: 'دولي', sport: 'رياضة', culture: 'ثقافة', menu: 'فتح القائمة', close: 'إغلاق القائمة', empty: 'لا توجد مقالات في هذا القسم حالياً.', sectionKicker: 'القسم' }
  };

  function isMoroccoPost(p) {
    var text = [p.title, p.excerpt, String(p.content || '').replace(/<[^>]+>/g, ' '), p.sourceUrl, p.sourceTitle].join(' ').toLowerCase();
    var norm = text.normalize ? text.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : text;
    if (/\b(maroc|morocco|moroccan|marocain|marocaine|marocains|marocaines|rabat|casablanca|marrakech|agadir|tanger|tangier|tetouan|fes|meknes|oujda|kenitra|laayoune|dakhla|sahara|hespress|aujourdhui|lavieeco|oujdacity|agadir24|marrakech7|tanjanews|zagorapress|medias24|telquel|yabiladi|bladi|h24info|le360|mapexpress|barlamane)\b/.test(norm)) return true;
    return /(المغرب|المغربية|المغربي|المغاربة|الرباط|الدار البيضاء|مراكش|أكادير|طنجة|فاس|وجدة|تطوان|القنيطرة|العيون|الداخلة|الصحراء)/.test(text);
  }

  function sectionOf(p) {
    var sec = String(p.section || '').toLowerCase();
    if (sec === 'maroc' || sec === 'international' || sec === 'sport' || sec === 'culture') return sec;
    var cat = String(p.category || '').toUpperCase();
    if (cat === 'SPORT') return 'sport';
    if (cat === 'CULTURE') return 'culture';
    return isMoroccoPost(p) ? 'maroc' : 'international';
  }

  /* ---------- side menu ---------- */
  function initMenu(lang, activeSection) {
    var panel = document.getElementById('sidePanel');
    var overlay = document.getElementById('panelOverlay');
    var btn = document.getElementById('menuBtn');
    var closeBtn = document.getElementById('panelClose');
    if (!panel || !btn) return;
    var labels = MENU_LABELS[lang] || MENU_LABELS.fr;
    document.querySelectorAll('[data-menu-label]').forEach(function (el) {
      var key = el.getAttribute('data-menu-label');
      if (labels[key]) el.textContent = labels[key];
    });
    btn.setAttribute('aria-label', labels.menu);
    if (closeBtn) closeBtn.setAttribute('aria-label', labels.close);
    document.querySelectorAll('.side-link').forEach(function (a) {
      var sec = a.getAttribute('data-section') || '';
      var href = 'index.html?lang=' + encodeURIComponent(lang);
      if (sec) href += '&section=' + encodeURIComponent(sec);
      a.setAttribute('href', href);
      var active = sec === (activeSection || '');
      a.classList.toggle('active', active);
      if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    function setOpen(on) {
      panel.classList.toggle('open', on);
      if (overlay) overlay.classList.toggle('open', on);
      btn.setAttribute('aria-expanded', on ? 'true' : 'false');
      panel.setAttribute('aria-hidden', on ? 'false' : 'true');
      document.documentElement.classList.toggle('menu-open', on);
      if (on) { if (closeBtn) closeBtn.focus(); }
      else { btn.focus(); }
    }
    btn.addEventListener('click', function () { setOpen(true); });
    if (closeBtn) closeBtn.addEventListener('click', function () { setOpen(false); });
    if (overlay) overlay.addEventListener('click', function () { setOpen(false); });
    document.addEventListener('keydown', function (e) {
      if ((e.key === 'Escape' || e.key === 'Esc') && panel.classList.contains('open')) setOpen(false);
    });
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
          '<div class="card-footer" dir="ltr">' + esc(formatDate(p.date)) + ' · ' + esc(p.readingTime || '') + '</div>' +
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
          '<div class="slider-meta" dir="ltr">' +
            '<span class="tag accent">' + esc(p.category || '') + '</span>' +
            '<span class="tag">' + esc(LANG_LABEL[lang] || lang.toUpperCase()) + '</span>' +
          '</div>' +
          '<h2><a href="' + postUrl(p) + '">' + esc(p.title) + '</a></h2>' +
          '<p class="slider-excerpt">' + esc(p.excerpt || '') + '</p>' +
          '<div class="slider-footer" dir="ltr">' + esc(formatDate(p.date)) + ' · ' + esc(p.readingTime || '') + '</div>' +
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
        '<div class="text-item-footer" dir="ltr">' + esc(formatDate(p.date)) + ' · ' + esc(p.readingTime || '') + '</div>' +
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
  function renderCards(el, posts, emptyMsg) {
    if (!el) return;
    if (!posts.length) {
      el.innerHTML = '<div class="empty">' + (emptyMsg ? esc(emptyMsg) : 'Aucun article pour l’instant. <a href="index.html">Revenir au fil</a>') + '</div>';
      return;
    }
    el.innerHTML = posts.map(cardHTML).join('');
  }

  function applyLangAttrs(lang) {
    document.documentElement.setAttribute('lang', lang);
    document.documentElement.setAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
  }

  function markActiveLang(lang, linksSelector) {
    document.querySelectorAll((linksSelector || '.lang-switch') + ' a').forEach(function (a) {
      a.classList.toggle('active', (a.getAttribute('data-lang') || '').toLowerCase() === lang);
    });
  }

  /* ---------- page: index ---------- */
  function initIndex(posts) {
    var lang = (qs('lang') || 'fr').toLowerCase();
    if (!LANG_LABEL[lang]) lang = 'fr';
    applyLangAttrs(lang);
    markActiveLang(lang);
    var section = (qs('section') || '').toLowerCase();
    if (SECTIONS.indexOf(section) === -1) section = '';
    initMenu(lang, section);
    var labels = MENU_LABELS[lang] || MENU_LABELS.fr;

    var langPosts = posts.filter(function (p) { return (p.lang || 'fr').toLowerCase() === lang; });
    var filtered = section ? langPosts.filter(function (p) { return sectionOf(p) === section; }) : langPosts;

    var head = document.getElementById('sectionHead');
    if (head) {
      if (section) {
        head.hidden = false;
        var heading = document.getElementById('sectionHeading');
        var kicker = document.getElementById('sectionKicker');
        var count = document.getElementById('sectionCount');
        if (heading) heading.textContent = labels[section];
        if (kicker) kicker.textContent = labels.sectionKicker;
        if (count) count.textContent = filtered.length + (lang === 'ar' ? ' مقال' : lang === 'en' ? ' ARTICLES' : ' ARTICLES');
        document.title = labels[section] + ' — LE FIL';
      } else {
        head.hidden = true;
      }
    }

    renderTicker(filtered.length ? filtered : (langPosts.length ? langPosts : posts));

    // Slider: top stories (with images preferred)
    renderSlider(filtered);

    // Main grid: only articles WITH images, equal heights
    var imagePosts = filtered.filter(function (p) { return !!p.image; });
    var grid = document.getElementById('postGrid');
    if (grid) renderCards(grid, imagePosts, section ? labels.empty : '');

    // Text-only sidebar: articles without images
    renderTextSidebar(filtered);
  }

  /* ---------- page: article ---------- */
  function initArticle(posts) {
    var slug = qs('slug');
    var post = posts.filter(function (p) { return p.slug === slug; })[0];
    var postLang = post ? (post.lang || 'fr').toLowerCase() : '';
    var tickerPosts = postLang ? posts.filter(function (p) { return (p.lang || 'fr').toLowerCase() === postLang; }) : posts;
    renderTicker(tickerPosts.length ? tickerPosts : posts);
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
      initMenu('fr', '');
      return;
    }

    var lang = (post.lang || 'fr').toLowerCase();
    if (!LANG_LABEL[lang]) lang = 'fr';
    document.title = post.title + ' — LE FIL';
    applyLangAttrs(lang);
    initMenu(lang, sectionOf(post));

    var shareUrl = location.origin + location.pathname + '?slug=' + encodeURIComponent(post.slug);
    var shareTitle = encodeURIComponent(post.title);

    var html = '' +
      '<a href="index.html" class="back">← RETOUR AU FIL</a>' +
      '<div class="article-tags-row">' +
        '<span class="tag">' + esc(LANG_LABEL[lang] || lang.toUpperCase()) + '</span>' +
      '</div>' +
      '<h1 class="article-title" dir="auto">' + esc(post.title) + '</h1>' +
      (post.excerpt ? '<p class="article-deck" dir="auto">' + esc(post.excerpt) + '</p>' : '') +
      '<div class="article-meta">' +
        '<span dir="ltr">PAR <strong>' + esc(post.author || 'RÉDACTION') + '</strong></span>' +
        '<span dir="ltr">' + esc(formatDate(post.date)) + '</span>' +
        '<span dir="ltr">' + esc(post.readingTime || '') + '</span>' +
        (post.sourceUrl ? '<span dir="ltr">SOURCE <a href="' + esc(post.sourceUrl) + '" target="_blank" rel="noopener nofollow">' + esc(post.sourceTitle || 'ORIGINALE') + ' ↗</a></span>' : '') +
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
