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
  var SECTIONS = ['maroc', 'economic', 'sport', 'culture'];
  var MENU_LABELS = {
    fr: { title: 'RUBRIQUES', latest: 'À LA UNE', maroc: 'MAROC', economic: 'ÉCONOMIE', sport: 'SPORT', sportnews: 'ACTUS SPORT', football: 'FOOTBALL', basketball: 'BASKETBALL', tennis: 'TENNIS', culture: 'CULTURE', menu: 'Ouvrir le menu', close: 'Fermer le menu', empty: 'Aucun article dans cette rubrique pour l’instant.', sectionKicker: 'RUBRIQUE' },
    en: { title: 'SECTIONS', latest: 'LATEST', maroc: 'MOROCCO', economic: 'ECONOMY', sport: 'SPORTS', sportnews: 'SPORTS NEWS', football: 'FOOTBALL', basketball: 'BASKETBALL', tennis: 'TENNIS', culture: 'CULTURE', menu: 'Open menu', close: 'Close menu', empty: 'No articles in this section yet.', sectionKicker: 'SECTION' },
    ar: { title: 'الأقسام', latest: 'آخر الأخبار', maroc: 'المغرب', economic: 'اقتصاد', sport: 'رياضة', sportnews: 'أخبار الرياضة', football: 'كرة القدم', basketball: 'كرة السلة', tennis: 'التنس', culture: 'ثقافة', menu: 'فتح القائمة', close: 'إغلاق القائمة', empty: 'لا توجد مقالات في هذا القسم حالياً.', sectionKicker: 'القسم' }
  };

  function isMoroccoPost(p) {
    var text = [p.title, p.excerpt, String(p.content || '').replace(/<[^>]+>/g, ' '), p.sourceUrl, p.sourceTitle].join(' ').toLowerCase();
    var norm = text.normalize ? text.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : text;
    if (/\b(maroc|morocco|moroccan|marocain|marocaine|marocains|marocaines|rabat|casablanca|marrakech|agadir|tanger|tangier|tetouan|fes|meknes|oujda|kenitra|laayoune|dakhla|sahara|hespress|aujourdhui|lavieeco|oujdacity|agadir24|marrakech7|tanjanews|zagorapress|medias24|telquel|yabiladi|bladi|h24info|le360|mapexpress|barlamane)\b/.test(norm)) return true;
    return /(المغرب|المغربية|المغربي|المغاربة|الرباط|الدار البيضاء|مراكش|أكادير|طنجة|فاس|وجدة|تطوان|القنيطرة|العيون|الداخلة|الصحراء)/.test(text);
  }

  function sectionOf(p) {
    var sec = String(p.section || '').toLowerCase();
    if (sec === 'international') sec = 'economic';
    if (sec === 'maroc' || sec === 'economic' || sec === 'sport' || sec === 'culture') return sec;
    var cat = String(p.category || '').toUpperCase();
    if (cat === 'SPORT') return 'sport';
    if (cat === 'CULTURE') return 'culture';
    return isMoroccoPost(p) ? 'maroc' : 'economic';
  }

  /* ---------- header category nav + sport dropdown ---------- */
  function initMenu(lang, activeSection) {
    var labels = MENU_LABELS[lang] || MENU_LABELS.fr;
    document.querySelectorAll('[data-menu-label]').forEach(function (el) {
      var key = el.getAttribute('data-menu-label');
      if (labels[key]) el.textContent = labels[key];
    });
    document.querySelectorAll('.cat-link[data-section]').forEach(function (a) {
      var sec = a.getAttribute('data-section') || '';
      var href = 'index.html?lang=' + encodeURIComponent(lang);
      if (sec === 'football') href = 'football.html?lang=' + encodeURIComponent(lang);
      else if (sec) href += '&section=' + encodeURIComponent(sec);
      a.setAttribute('href', href);
      var active = sec === (activeSection || '');
      a.classList.toggle('active', active);
      if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    var drop = document.querySelector('.cat-drop');
    if (drop) {
      var subHrefs = {
        sport: 'index.html?lang=' + encodeURIComponent(lang) + '&section=sport',
        football: 'football.html?lang=' + encodeURIComponent(lang),
        basketball: 'sport.html?lang=' + encodeURIComponent(lang) + '&sport=basketball&league=nba',
        tennis: 'sport.html?lang=' + encodeURIComponent(lang) + '&sport=tennis&league=atp'
      };
      drop.querySelectorAll('.cat-sub').forEach(function (a) {
        var sp = a.getAttribute('data-sport') || '';
        if (subHrefs[sp]) a.setAttribute('href', subHrefs[sp]);
        var on = sp === activeSection;
        a.classList.toggle('active', on);
        if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      });
      var toggle = drop.querySelector('.cat-drop-toggle');
      var sportActive = ['sport', 'football', 'basketball', 'tennis'].indexOf(activeSection || '') !== -1;
      drop.classList.toggle('current', sportActive);
      if (toggle) {
        toggle.classList.toggle('active', sportActive);
        if (sportActive) toggle.setAttribute('aria-current', 'page'); else toggle.removeAttribute('aria-current');
      }
    }
    if (!document.documentElement.dataset.dropBound) {
      document.documentElement.dataset.dropBound = '1';
      document.addEventListener('click', function (e) {
        var d = document.querySelector('.cat-drop');
        if (!d) return;
        var t = e.target.closest ? e.target.closest('.cat-drop-toggle') : null;
        if (t) {
          var open = !d.classList.contains('open');
          d.classList.toggle('open', open);
          t.setAttribute('aria-expanded', open ? 'true' : 'false');
          return;
        }
        if (!e.target.closest || !e.target.closest('.cat-drop')) {
          d.classList.remove('open');
          var tb = d.querySelector('.cat-drop-toggle');
          if (tb) tb.setAttribute('aria-expanded', 'false');
        }
      });
      document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape' && e.key !== 'Esc') return;
        var d = document.querySelector('.cat-drop');
        if (!d) return;
        d.classList.remove('open');
        var tb = d.querySelector('.cat-drop-toggle');
        if (tb) { tb.setAttribute('aria-expanded', 'false'); tb.focus(); }
      });
    }
  }

  /* ---------- theme toggle ---------- */
  (function theme() {
    var root = document.documentElement;
    var btn = document.getElementById('themeToggle');
    if (!btn) return;
    var ICON_SUN = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>';
    var ICON_MOON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
    var LABELS = {
      fr: { light: 'Thème clair', dark: 'Thème sombre' },
      en: { light: 'Light mode', dark: 'Dark mode' },
      ar: { light: 'الوضع النهاري', dark: 'الوضع الليلي' }
    };
    function sync() {
      var light = root.getAttribute('data-theme') === 'light';
      var lang = (root.getAttribute('lang') || 'fr').toLowerCase();
      var L = LABELS[lang] || LABELS.fr;
      // Shows the mode you will switch to: sun in dark mode, moon in light mode.
      btn.innerHTML = light ? ICON_MOON : ICON_SUN;
      var label = light ? L.dark : L.light;
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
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
    if (section === 'international') section = 'economic';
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
        var cta = document.getElementById('sectionCta');
        if (heading) heading.textContent = labels[section];
        if (kicker) kicker.textContent = labels.sectionKicker;
        if (count) count.textContent = filtered.length + (lang === 'ar' ? ' مقال' : lang === 'en' ? ' ARTICLES' : ' ARTICLES');
        if (cta) {
          if (section === 'sport') {
            cta.hidden = false;
            cta.setAttribute('href', 'football.html?lang=' + encodeURIComponent(lang));
            cta.textContent = lang === 'ar' ? 'الترتيب والنتائج' : lang === 'en' ? 'STANDINGS & SCORES →' : 'CLASSEMENTS & SCORES →';
          } else {
            cta.hidden = true;
          }
        }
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

  /* ---------- page: football (classements + scores) ---------- */
  var FOOTBALL_LEAGUES = ['botola', 'ligue1', 'premier', 'laliga', 'seriea', 'ucl'];
  var LEAGUE_LOGOS = {
    botola: 'https://upload.wikimedia.org/wikipedia/fr/2/2f/Botola-logo-maroc.png',
    ligue1: 'https://a.espncdn.com/i/leaguelogos/soccer/500/9.png',
    premier: 'https://a.espncdn.com/i/leaguelogos/soccer/500/23.png',
    laliga: 'https://a.espncdn.com/i/leaguelogos/soccer/500/15.png',
    seriea: 'https://a.espncdn.com/i/leaguelogos/soccer/500/12.png',
    ucl: 'https://a.espncdn.com/i/leaguelogos/soccer/500/2.png'
  };
  var LEAGUE_LABELS = {
    fr: { botola: 'Botola Pro', ligue1: 'Ligue 1', premier: 'Premier League', laliga: 'Liga', seriea: 'Serie A', ucl: 'Ligue des champions', nba: 'NBA', atp: 'ATP', wta: 'WTA' },
    en: { botola: 'Botola Pro', ligue1: 'Ligue 1', premier: 'Premier League', laliga: 'La Liga', seriea: 'Serie A', ucl: 'Champions League', nba: 'NBA', atp: 'ATP', wta: 'WTA' },
    ar: { botola: 'البطولة الاحترافية', ligue1: 'الدوري الفرنسي', premier: 'الدوري الإنجليزي', laliga: 'الدوري الإسباني', seriea: 'الدوري الإيطالي', ucl: 'دوري أبطال أوروبا', nba: 'NBA', atp: 'ATP', wta: 'WTA' }
  };
  var SPORT_CONFIG = {
    football: {
      api: 'football', page: 'football.html', leagues: FOOTBALL_LEAGUES, logos: LEAGUE_LOGOS, defaultLeague: 'botola',
      title: { fr: 'FOOTBALL', en: 'FOOTBALL', ar: 'كرة القدم' },
      units: { fr: 'équipes', en: 'teams', ar: 'فريق' }
    },
    basketball: {
      api: 'sport', page: 'sport.html', leagues: ['nba'], logos: { nba: 'https://a.espncdn.com/i/teamlogos/leagues/500/nba.png' }, defaultLeague: 'nba',
      title: { fr: 'BASKETBALL', en: 'BASKETBALL', ar: 'كرة السلة' },
      units: { fr: 'équipes', en: 'teams', ar: 'فريق' }
    },
    tennis: {
      api: 'sport', page: 'sport.html', leagues: ['atp', 'wta'], logos: {}, defaultLeague: 'atp',
      title: { fr: 'TENNIS', en: 'TENNIS', ar: 'التنس' },
      units: { fr: 'joueurs', en: 'players', ar: 'لاعب' }
    }
  };
  var SPORT_TEXT = {
    fr: { player: 'JOUEUR', pct: '%', groupEast: 'CONFÉRENCE EST', groupWest: 'CONFÉRENCE OUEST', rankings: 'CLASSEMENT' },
    en: { player: 'PLAYER', pct: '%', groupEast: 'EASTERN CONFERENCE', groupWest: 'WESTERN CONFERENCE', rankings: 'RANKINGS' },
    ar: { player: 'اللاعب', pct: '%', groupEast: 'المؤتمر الشرقي', groupWest: 'المؤتمر الغربي', rankings: 'التصنيف' }
  };
  var FOOTBALL_LABELS = {
    fr: {
      kicker: 'SPORT', title: 'FOOTBALL', subtitle: 'Classements et scores de football — mis à jour automatiquement.',
      standings: 'CLASSEMENT', scores: 'SCORES', results: 'RÉSULTATS', upcoming: 'PROCHAINS MATCHS',
      live: 'EN DIRECT', ft: 'TERMINÉ', upcomingBadge: 'À VENIR', teams: 'équipes',
      team: 'ÉQUIPE', played: 'MJ', win: 'V', draw: 'N', loss: 'D', gf: 'BP', ga: 'BC', gd: 'DIFF', pts: 'PTS',
      loading: 'Chargement des classements…', error: 'Classements indisponibles pour le moment. Réessayez dans quelques minutes.',
      empty: 'Aucun match à afficher.', updated: 'Mis à jour à', locale: 'fr-FR',
      botolaNote: 'Résultats Botola : scores de la saison en cours via Wikipédia (sans horaires).'
    },
    en: {
      kicker: 'SPORTS', title: 'FOOTBALL', subtitle: 'Football standings and scores — updated automatically.',
      standings: 'STANDINGS', scores: 'SCORES', results: 'RESULTS', upcoming: 'UPCOMING MATCHES',
      live: 'LIVE', ft: 'FT', upcomingBadge: 'UPCOMING', teams: 'teams',
      team: 'TEAM', played: 'P', win: 'W', draw: 'D', loss: 'L', gf: 'GF', ga: 'GA', gd: 'GD', pts: 'PTS',
      loading: 'Loading standings…', error: 'Standings unavailable right now. Try again in a few minutes.',
      empty: 'No matches to show.', updated: 'Updated at', locale: 'en-GB',
      botolaNote: 'Botola results: current-season scores via Wikipedia (no kick-off times).'
    },
    ar: {
      kicker: 'رياضة', title: 'كرة القدم', subtitle: 'ترتيب ونتائج كرة القدم — يتم التحديث تلقائياً.',
      standings: 'الترتيب', scores: 'النتائج', results: 'النتائج', upcoming: 'المباريات القادمة',
      live: 'مباشر', ft: 'انتهت', upcomingBadge: 'قادمة', teams: 'فريق',
      team: 'الفريق', played: 'لعب', win: 'ف', draw: 'ت', loss: 'خ', gf: 'له', ga: 'عليه', gd: 'الفارق', pts: 'نقاط',
      loading: 'جارٍ تحميل الترتيب…', error: 'الترتيب غير متاح حالياً. أعد المحاولة بعد بضع دقائق.',
      empty: 'لا توجد مباريات لعرضها.', updated: 'آخر تحديث', locale: 'ar-MA',
      botolaNote: 'نتائج البطولة: نتائج الموسم الحالي عبر ويكيبيديا (بدون توقيت).'
    }
  };

  function monogram(name) {
    var words = String(name || '').replace(/[^A-Za-zÀ-ÿ0-9\s]/g, ' ').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '?';
    if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
    return (words[0].charAt(0) + words[1].charAt(0)).toUpperCase();
  }

  function formatMatchDate(iso, locale) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    try {
      return new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
    } catch (e) {
      return d.toLocaleString();
    }
  }

  function formatDateRange(a, b, locale) {
    function short(d) {
      var x = new Date(d);
      if (isNaN(x.getTime())) return '';
      try { return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(x); }
      catch (e) { return ''; }
    }
    var s = short(a);
    var e = short(b);
    if (s && e && s !== e) return s + ' – ' + e;
    return s || e;
  }

  function formatClock(iso, locale) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    try {
      return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
    } catch (e) { return ''; }
  }

  function standingsHTML(data, L) {
    var rows = data.standings || [];
    if (!rows.length) return '<div class="fb-loading">' + esc(L.empty) + '</div>';
    var sport = data.sport || 'football';
    var isAr = String(L.locale || '').indexOf('ar') === 0;
    var langKey = L.locale === 'ar-MA' ? 'ar' : (L.locale === 'en-GB' ? 'en' : 'fr');
    var T = SPORT_TEXT[langKey] || SPORT_TEXT.fr;
    function badgeHTML(r) {
      var mono = '<span class="team-badge" aria-hidden="true">' + esc(monogram(r.team)) + '</span>';
      return r.logo
        ? '<span class="team-badge-wrap">' + mono + '<img class="team-logo" src="' + esc(r.logo) + '" alt="" loading="lazy" onerror="this.parentNode.classList.add(\'is-failed\');this.remove()"></span>'
        : mono;
    }
    function nameOf(r) {
      return (isAr && r.nameAr) ? r.nameAr : r.team;
    }
    function gdOf(r) {
      return r.gd > 0 ? '+' + r.gd : String(r.gd == null ? '' : r.gd);
    }
    var html = '';
    if (sport === 'tennis') {
      html = '<div class="table-scroll"><table class="standings-table"><thead><tr>' +
        '<th class="col-pos">#</th><th class="col-team">' + esc(T.player) + '</th>' +
        '<th class="col-center col-pts">' + esc(L.pts) + '</th></tr></thead><tbody>';
      rows.forEach(function (r, i) {
        html += '<tr' + (i < 4 ? ' class="qual"' : '') + '>' +
          '<td class="col-pos">' + esc(r.rank) + '</td>' +
          '<td class="col-team"><div class="team-cell">' + badgeHTML(r) + '<span class="team-name" dir="auto">' + esc(nameOf(r)) + '</span></div></td>' +
          '<td class="col-center col-pts">' + esc(r.points) + '</td></tr>';
      });
      html += '</tbody></table></div>';
      return html;
    }
    if (sport === 'basketball') {
      html = '<div class="table-scroll"><table class="standings-table"><thead><tr>' +
        '<th class="col-pos">#</th><th class="col-team">' + esc(L.team) + '</th>' +
        '<th class="col-center">' + esc(L.played) + '</th>' +
        '<th class="col-center">' + esc(L.win) + '</th>' +
        '<th class="col-center">' + esc(L.loss) + '</th>' +
        '<th class="col-center">' + esc(L.gd) + '</th>' +
        '<th class="col-center col-pts">' + esc(T.pct) + '</th></tr></thead><tbody>';
      var lastGroup = '';
      rows.forEach(function (r, i) {
        var g = r.group || '';
        if (g && g !== lastGroup) {
          lastGroup = g;
          var gLabel = g === 'east' ? T.groupEast : g === 'west' ? T.groupWest : g;
          html += '<tr class="stand-group"><td colspan="7">' + esc(gLabel) + '</td></tr>';
        }
        html += '<tr' + (i < 4 ? ' class="qual"' : '') + '>' +
          '<td class="col-pos">' + esc(r.rank) + '</td>' +
          '<td class="col-team"><div class="team-cell">' + badgeHTML(r) + '<span class="team-name" dir="auto">' + esc(nameOf(r)) + '</span></div></td>' +
          '<td class="col-center">' + esc(r.played) + '</td>' +
          '<td class="col-center">' + esc(r.win) + '</td>' +
          '<td class="col-center">' + esc(r.loss) + '</td>' +
          '<td class="col-center" dir="ltr">' + esc(gdOf(r)) + '</td>' +
          '<td class="col-center col-pts">' + esc(r.points) + '</td></tr>';
      });
      html += '</tbody></table></div>';
      return html;
    }
    html = '<div class="table-scroll"><table class="standings-table"><thead><tr>' +
      '<th class="col-pos">#</th><th class="col-team">' + esc(L.team) + '</th>' +
      '<th class="col-center">' + esc(L.played) + '</th>' +
      '<th class="col-center col-opt col-w">' + esc(L.win) + '</th>' +
      '<th class="col-center col-opt col-d">' + esc(L.draw) + '</th>' +
      '<th class="col-center col-opt col-l">' + esc(L.loss) + '</th>' +
      '<th class="col-center col-opt col-gf">' + esc(L.gf) + '</th>' +
      '<th class="col-center col-opt col-ga">' + esc(L.ga) + '</th>' +
      '<th class="col-center">' + esc(L.gd) + '</th>' +
      '<th class="col-center col-pts">' + esc(L.pts) + '</th></tr></thead><tbody>';
    rows.forEach(function (r, i) {
      html += '<tr' + (i < 4 ? ' class="qual"' : '') + '>' +
        '<td class="col-pos">' + esc(r.rank) + '</td>' +
        '<td class="col-team"><div class="team-cell">' + badgeHTML(r) + '<span class="team-name" dir="auto">' + esc(nameOf(r)) + '</span></div></td>' +
        '<td class="col-center">' + esc(r.played) + '</td>' +
        '<td class="col-center col-opt col-w">' + esc(r.win) + '</td>' +
        '<td class="col-center col-opt col-d">' + esc(r.draw) + '</td>' +
        '<td class="col-center col-opt col-l">' + esc(r.loss) + '</td>' +
        '<td class="col-center col-opt col-gf">' + esc(r.gf) + '</td>' +
        '<td class="col-center col-opt col-ga">' + esc(r.ga) + '</td>' +
        '<td class="col-center" dir="ltr">' + esc(gdOf(r)) + '</td>' +
        '<td class="col-center col-pts">' + esc(r.points) + '</td></tr>';
    });
    html += '</tbody></table></div>';
    return html;
  }

  function matchCardHTML(m, L) {
    if (m.event) {
      var rangeTxt = formatDateRange(m.date, m.endDate, L.locale);
      return '<article class="match-card match-card--event">' +
        '<div class="match-meta"><span class="match-badge state-pre">' + esc(L.upcomingBadge) + '</span>' +
        (rangeTxt ? '<span class="match-date">' + esc(rangeTxt) + '</span>' : '') + '</div>' +
        '<div class="match-event-name">' + esc(m.title || '') + '</div>' +
        (m.subtitle ? '<div class="match-event-sub">' + esc(m.subtitle) + '</div>' : '') +
        '</article>';
    }
    var state = m.state || 'pre';
    var showScore = state === 'post' || state === 'in';
    var h = m.home || {};
    var a = m.away || {};
    var hs = Number(h.score);
    var as = Number(a.score);
    var isAr = String(L.locale || '').indexOf('ar') === 0;
    function row(t, win) {
      var ph = '<span class="match-logo placeholder" aria-hidden="true">' + esc(monogram(t.name)) + '</span>';
      var logo = t.logo
        ? '<span class="match-logo-wrap">' + ph + '<img class="match-logo" src="' + esc(t.logo) + '" alt="" loading="lazy" onerror="this.parentNode.classList.add(\'is-failed\');this.remove()"></span>'
        : ph;
      var dispName = (isAr && t.nameAr) ? t.nameAr : (t.name || '');
      return '<div class="match-row' + (win ? ' win' : '') + '">' + logo +
        '<span class="match-team" dir="auto">' + esc(dispName) + '</span>' +
        (showScore ? '<span class="match-score">' + esc(t.score == null || t.score === '' ? '0' : t.score) + '</span>' : '') + '</div>';
    }
    var dateTxt = m.date ? formatMatchDate(m.date, L.locale) : '';
    var badge = state === 'in' ? L.live : state === 'post' ? L.ft : L.upcomingBadge;
    return '<article class="match-card' + (state === 'in' ? ' live' : '') + '">' +
      '<div class="match-meta"><span class="match-badge state-' + esc(state) + '">' + esc(badge) + '</span>' +
      (dateTxt ? '<span class="match-date">' + esc(dateTxt) + '</span>' : '') + '</div>' +
      (m.eventName ? '<div class="match-tour">' + esc(m.eventName) + (m.round ? ' · ' + esc(m.round) : '') + '</div>' : '') +
      row(h, showScore && hs > as) + row(a, showScore && as > hs) +
      '</article>';
  }

  function scoresHTML(matches, L, mode) {
    var list0 = matches || [];
    var groups = mode === 'upcoming'
      ? [{ state: 'pre', title: '', hideTitle: true }]
      : mode === 'scores'
        ? [{ state: 'in', title: L.live }, { state: 'post', title: L.results }]
        : [{ state: 'in', title: L.live }, { state: 'post', title: L.results }, { state: 'pre', title: L.upcoming }];
    var hasAny = groups.some(function (g) {
      return list0.some(function (m) { return (m.state || 'pre') === g.state; });
    });
    if (!hasAny) return '<div class="fb-loading">' + esc(L.empty) + '</div>';
    var html = '<div class="match-grid">';
    groups.forEach(function (g) {
      var list = list0.filter(function (m) { return (m.state || 'pre') === g.state; });
      if (!list.length) return;
      if (!g.hideTitle) html += '<h3 class="scores-group-title">' + esc(g.title) + ' <span>' + list.length + '</span></h3>';
      html += list.map(function (m) { return matchCardHTML(m, L); }).join('');
    });
    html += '</div>';
    return html;
  }

  function initSport(posts) {
    var lang = (qs('lang') || 'fr').toLowerCase();
    if (!LANG_LABEL[lang]) lang = 'fr';
    applyLangAttrs(lang);
    markActiveLang(lang);
    var page = document.body.getAttribute('data-page');
    var isFootballPage = page === 'football';
    var sport = isFootballPage ? 'football' : ((qs('sport') || 'basketball').toLowerCase());
    if (!SPORT_CONFIG[sport]) sport = 'basketball';
    var cfg = SPORT_CONFIG[sport];
    initMenu(lang, sport);
    var langPosts = posts.filter(function (p) { return (p.lang || 'fr').toLowerCase() === lang; });
    renderTicker(langPosts.length ? langPosts : posts);

    var baseL = FOOTBALL_LABELS[lang] || FOOTBALL_LABELS.fr;
    var L = Object.assign({}, baseL, {
      title: cfg.title[lang] || cfg.title.en,
      teams: cfg.units[lang] || cfg.units.en
    });
    var T = SPORT_TEXT[lang] || SPORT_TEXT.fr;
    if (sport === 'tennis') {
      L.standings = T.rankings;
      L.player = T.player;
    }
    var leagueNames = LEAGUE_LABELS[lang] || LEAGUE_LABELS.fr;
    var league = (qs('league') || cfg.defaultLeague).toLowerCase();
    if (cfg.leagues.indexOf(league) === -1) league = cfg.defaultLeague;
    var VIEWS = ['standings', 'scores', 'upcoming'];
    var view = (qs('view') || 'standings').toLowerCase();
    if (VIEWS.indexOf(view) === -1) view = 'standings';

    function setText(id, txt) { var el = document.getElementById(id); if (el) el.textContent = txt; }
    setText('fbKicker', L.kicker);
    setText('fbTitle', L.title);
    setText('fbStandingsTitle', L.standings);
    setText('fbScoresTitle', L.scores);
    setText('fbUpcomingTitle', L.upcoming);
    document.title = L.title + ' — LE FIL';

    var viewsEl = document.getElementById('fbViews');
    var viewLabels = { standings: L.standings, scores: L.scores, upcoming: L.upcoming };
    if (viewsEl) {
      viewsEl.querySelectorAll('.fb-view').forEach(function (b) {
        var k = b.getAttribute('data-view');
        b.textContent = viewLabels[k] || k;
      });
    }

    function applyView() {
      VIEWS.forEach(function (v) {
        var panel = document.getElementById('panel' + v.charAt(0).toUpperCase() + v.slice(1));
        if (panel) panel.hidden = v !== view;
      });
      if (viewsEl) {
        viewsEl.querySelectorAll('.fb-view').forEach(function (b) {
          var on = b.getAttribute('data-view') === view;
          b.classList.toggle('active', on);
          b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
      }
    }
    applyView();

    if (viewsEl) {
      viewsEl.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('.fb-view') : null;
        if (!btn) return;
        var next = btn.getAttribute('data-view');
        if (!next || next === view || VIEWS.indexOf(next) === -1) return;
        view = next;
        applyView();
        syncUrl();
      });
    }

    var tabs = document.getElementById('leagueTabs');
    if (tabs) {
      tabs.innerHTML = cfg.leagues.map(function (k) {
        var logo = cfg.logos[k]
          ? '<img class="league-tab-logo" src="' + esc(cfg.logos[k]) + '" alt="" loading="lazy" onerror="this.remove()">'
          : '';
        return '<button class="league-tab' + (k === league ? ' active' : '') + '" type="button" role="tab" aria-selected="' + (k === league ? 'true' : 'false') + '" data-league="' + esc(k) + '">' + logo + '<span>' + esc(leagueNames[k] || k) + '</span></button>';
      }).join('');
    }

    function syncUrl() {
      var erg = sport === 'football' ? '' : '&sport=' + encodeURIComponent(sport);
      try {
        var u = cfg.page + '?lang=' + encodeURIComponent(lang) + erg + '&league=' + encodeURIComponent(league) + '&view=' + encodeURIComponent(view);
        history.replaceState(null, '', u);
      } catch (e) {}
      document.querySelectorAll('.lang-switch a').forEach(function (a) {
        var l = a.getAttribute('data-lang') || 'fr';
        a.setAttribute('href', cfg.page + '?lang=' + encodeURIComponent(l) + erg + '&league=' + encodeURIComponent(league) + '&view=' + encodeURIComponent(view));
      });
    }

    var reqSeq = 0;
    function load() {
      var seq = ++reqSeq;
      syncUrl();
      if (tabs) {
        tabs.querySelectorAll('.league-tab').forEach(function (b) {
          var on = b.getAttribute('data-league') === league;
          b.classList.toggle('active', on);
          b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
      }
      var wrapS = document.getElementById('standingsWrap');
      var wrapM = document.getElementById('scoresWrap');
      var wrapU = document.getElementById('upcomingWrap');
      var metaS = document.getElementById('fbStandingsMeta');
      var upd = document.getElementById('fbUpdated');
      if (metaS) metaS.textContent = '';
      if (upd) upd.textContent = '';
      if (wrapS) wrapS.innerHTML = '<div class="fb-loading">' + esc(L.loading) + '</div>';
      if (wrapM) wrapM.innerHTML = '<div class="fb-loading">' + esc(L.loading) + '</div>';
      if (wrapU) wrapU.innerHTML = '<div class="fb-loading">' + esc(L.loading) + '</div>';

      fetch('/api/' + (cfg.api === 'football' ? 'football' : 'sport') + '?league=' + encodeURIComponent(league))
        .then(function (r) {
          return r.json().then(function (j) { return { ok: r.ok, j: j }; });
        })
        .then(function (res) {
          if (seq !== reqSeq) return;
          if (!res.ok || !res.j || res.j.error) throw new Error(res.j && res.j.error ? res.j.error : 'HTTP');
          var data = res.j;
          if (wrapS) wrapS.innerHTML = standingsHTML(data, L);
          if (wrapM) wrapM.innerHTML = scoresHTML(data.matches, L, 'scores');
          if (wrapU) wrapU.innerHTML = scoresHTML(data.matches, L, 'upcoming');
          if (metaS) metaS.textContent = (data.standings || []).length + ' ' + L.teams;
          if (upd && data.updatedAt) upd.textContent = L.updated + ' ' + formatClock(data.updatedAt, L.locale);
        })
        .catch(function (err) {
          if (seq !== reqSeq) return;
          console.error('LE FIL sport:', err);
          if (wrapS) wrapS.innerHTML = '<div class="fb-loading">' + esc(L.error) + '</div>';
          if (wrapM) wrapM.innerHTML = '<div class="fb-loading">' + esc(L.error) + '</div>';
          if (wrapU) wrapU.innerHTML = '<div class="fb-loading">' + esc(L.error) + '</div>';
        });
    }

    if (tabs) {
      tabs.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('.league-tab') : null;
        if (!btn) return;
        var next = btn.getAttribute('data-league');
        if (!next || next === league) return;
        league = next;
        load();
      });
    }
    load();
  }

  /* ---------- boot ---------- */
  function boot() {
    var page = document.body.getAttribute('data-page');
    loadPosts()
      .then(function (posts) {
        if (page === 'index') initIndex(posts);
        else if (page === 'article') initArticle(posts);
        else if (page === 'football' || page === 'sport') initSport(posts);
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
