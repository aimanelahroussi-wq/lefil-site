/* ===== Scoop212 — SITE SCRIPT ===== */
(function () {
  'use strict';

  var DATA_URL = 'data/posts.json';
  var LANG_LABEL = { fr: 'FR', en: 'EN', ar: 'AR' };
  var LANG_KEY = 'lefil-lang';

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

  var DATE_LOCALE = { fr: 'fr-FR', en: 'en-GB', ar: 'ar-MA' };

  function formatDate(iso, lang) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return 'Date inconnue';
    try {
      return new Intl.DateTimeFormat(DATE_LOCALE[lang] || 'fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
    } catch (e) {
      return d.toLocaleString();
    }
  }

  function normLang(v) {
    v = String(v || '').toLowerCase().slice(0, 2);
    return LANG_LABEL[v] ? v : '';
  }

  function storedLang() {
    try { return normLang(localStorage.getItem(LANG_KEY)); } catch (e) { return ''; }
  }

  function siteLang() {
    return normLang(qs('lang')) || storedLang() || 'fr';
  }

  function rememberLang(lang) {
    var l = normLang(lang);
    if (!l) return;
    try { localStorage.setItem(LANG_KEY, l); } catch (e) {}
  }

  function storyKey(p) {
    var m = /-([a-f0-9]{6})-(?:fr|en|ar)$/.exec(p && p.slug || '');
    return m ? m[1] : '';
  }

  function translationOf(posts, post, lang) {
    var key = storyKey(post);
    if (!key) return null;
    return posts.filter(function (p) {
      return (p.lang || 'fr').toLowerCase() === lang && storyKey(p) === key;
    })[0] || null;
  }

  function postUrl(pp) {
    return 'article.html?slug=' + encodeURIComponent(pp.slug) + '&lang=' + encodeURIComponent(siteLang());
  }

  function langSwitchHref(lang, page, extra) {
    return (page || 'index.html') + '?lang=' + encodeURIComponent(lang) + (extra || '');
  }

  /* ---------- SEO (canonical / Open Graph / JSON-LD) ---------- */
  var SITE_ORIGIN = 'https://lefil-site.aimanelahroussi.workers.dev';

  /* AdSense : laisser vide tant que le compte n'est pas approuvé (aucun script chargé).
     Après approbation : renseigner ADSENSE_CLIENT ('ca-pub-…') et ADSENSE_SLOT ('…'). */
  var ADSENSE_CLIENT = '';
  var ADSENSE_SLOT = '';

  function setMeta(attr, key, content) {
    var el = document.head.querySelector('meta[' + attr + '="' + key + '"]');
    if (!el) { el = document.createElement('meta'); el.setAttribute(attr, key); document.head.appendChild(el); }
    el.setAttribute('content', content);
  }
  function setLinkRel(rel, href, hreflang) {
    var sel = 'link[rel="' + rel + '"]' + (hreflang ? '[hreflang="' + hreflang + '"]' : ':not([hreflang])');
    var el = document.head.querySelector(sel);
    if (!el) {
      el = document.createElement('link');
      el.setAttribute('rel', rel);
      if (hreflang) el.setAttribute('hreflang', hreflang);
      document.head.appendChild(el);
    }
    el.setAttribute('href', href);
  }
  function injectArticleSeo(post, lang, posts) {
    var url = SITE_ORIGIN + '/article?slug=' + encodeURIComponent(post.slug) + '&lang=' + encodeURIComponent(lang);
    var img = post.image || (SITE_ORIGIN + '/' + cardFor(post));
    setLinkRel('canonical', url);
    setMeta('name', 'description', post.excerpt || post.title || '');
    setMeta('property', 'og:title', post.title || '');
    setMeta('property', 'og:description', post.excerpt || '');
    setMeta('property', 'og:type', 'article');
    setMeta('property', 'og:url', url);
    setMeta('property', 'og:site_name', 'Scoop212');
    if (img) setMeta('property', 'og:image', img);
    setMeta('name', 'twitter:card', img ? 'summary_large_image' : 'summary');
    setMeta('name', 'twitter:title', post.title || '');
    setMeta('name', 'twitter:description', post.excerpt || '');
    if (img) setMeta('name', 'twitter:image', img);
    var key = storyKey(post);
    var alts = key ? posts.filter(function (p) { return storyKey(p) === key; }) : [];
    if (alts.length) {
      alts.forEach(function (p) {
        var l = (p.lang || 'fr').toLowerCase();
        setLinkRel('alternate', SITE_ORIGIN + '/article?slug=' + encodeURIComponent(p.slug) + '&lang=' + encodeURIComponent(l), l);
      });
      var fr = alts.filter(function (p) { return (p.lang || 'fr').toLowerCase() === 'fr'; })[0];
      if (fr) setLinkRel('alternate', SITE_ORIGIN + '/article?slug=' + encodeURIComponent(fr.slug) + '&lang=fr', 'x-default');
    }
    var ld = document.getElementById('articleJsonLd');
    if (!ld) { ld = document.createElement('script'); ld.type = 'application/ld+json'; ld.id = 'articleJsonLd'; document.head.appendChild(ld); }
    var data = {
      '@context': 'https://schema.org',
      '@type': 'NewsArticle',
      headline: post.title || '',
      description: post.excerpt || '',
      datePublished: post.date || undefined,
      dateModified: post.date || undefined,
      inLanguage: lang,
      articleSection: post.section || post.category || '',
      author: { '@type': 'Organization', name: 'Scoop212' },
      publisher: { '@type': 'Organization', name: 'Scoop212' },
      mainEntityOfPage: { '@type': 'WebPage', '@id': url }
    };
    if (img) data.image = [img];
    ld.textContent = JSON.stringify(data);
  }

  /* ---------- publicité (désactivée tant que ADSENSE_CLIENT est vide) ---------- */
  function renderAds(container) {
    if (!ADSENSE_CLIENT || !ADSENSE_SLOT || !container) return;
    var body = container.querySelector('.article-body');
    if (!body) return;
    if (!document.querySelector('script[data-scoop212-adsense]')) {
      var s = document.createElement('script');
      s.async = true;
      s.setAttribute('data-scoop212-adsense', '1');
      s.crossOrigin = 'anonymous';
      s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + encodeURIComponent(ADSENSE_CLIENT);
      document.head.appendChild(s);
    }
    var ins = document.createElement('ins');
    ins.className = 'adsbygoogle scoop212-ad';
    ins.style.display = 'block';
    ins.setAttribute('data-ad-client', ADSENSE_CLIENT);
    ins.setAttribute('data-ad-slot', ADSENSE_SLOT);
    ins.setAttribute('data-ad-format', 'auto');
    ins.setAttribute('data-full-width-responsive', 'true');
    var ps = body.querySelectorAll('p');
    if (ps.length > 2) body.insertBefore(ins, ps[2]); else body.appendChild(ins);
    try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) {}
  }

  /* ---------- sections ---------- */
  var SECTIONS = ['maroc', 'economic', 'sport', 'culture'];
  var MENU_LABELS = {
    fr: { title: 'RUBRIQUES', latest: 'À LA UNE', maroc: 'MAROC', economic: 'ÉCONOMIE', sport: 'SPORT', sportnews: 'ACTUS SPORT', football: 'FOOTBALL', basketball: 'BASKETBALL', tennis: 'TENNIS', culture: 'CULTURE', menu: 'Ouvrir le menu', close: 'Fermer le menu', empty: 'Aucun article dans cette rubrique pour l’instant.', sectionKicker: 'RUBRIQUE' },
    en: { title: 'SECTIONS', latest: 'LATEST', maroc: 'MOROCCO', economic: 'ECONOMY', sport: 'SPORTS', sportnews: 'SPORTS NEWS', football: 'FOOTBALL', basketball: 'BASKETBALL', tennis: 'TENNIS', culture: 'CULTURE', menu: 'Open menu', close: 'Close menu', empty: 'No articles in this section yet.', sectionKicker: 'SECTION' },
    ar: { title: 'الأقسام', latest: 'آخر الأخبار', maroc: 'المغرب', economic: 'اقتصاد', sport: 'رياضة', sportnews: 'أخبار الرياضة', football: 'كرة القدم', basketball: 'كرة السلة', tennis: 'التنس', culture: 'ثقافة', menu: 'فتح القائمة', close: 'إغلاق القائمة', empty: 'لا توجد مقالات في هذا القسم حالياً.', sectionKicker: 'القسم' }
  };

  var ARTICLE_LABELS = {
    fr: {
      back: '← RETOUR À L’ACCUEIL',
      by: 'PAR',
      authorFallback: 'RÉDACTION',
      source: 'SOURCE',
      sourceOriginal: 'ORIGINALE',
      share: 'PARTAGER',
      copy: 'COPIER LE LIEN',
      copied: 'LIEN COPIÉ',
      related: 'À LIRE AUSSI',
      err404: 'ERREUR 404',
      errTitle: 'Article introuvable',
      errDeck: 'Ce lien ne correspond à aucun article.',
      errLink: 'Retour à l’accueil'
    },
    en: {
      back: '← BACK TO THE FEED',
      by: 'BY',
      authorFallback: 'STAFF',
      source: 'SOURCE',
      sourceOriginal: 'ORIGINAL',
      share: 'SHARE',
      copy: 'COPY LINK',
      copied: 'LINK COPIED',
      related: 'READ NEXT',
      err404: '404 NOT FOUND',
      errTitle: 'Article not found',
      errDeck: 'This link does not match any article.',
      errLink: 'Back to the feed'
    },
    ar: {
      back: '→ العودة إلى آخر الأخبار',
      by: 'بقلم',
      authorFallback: 'التحرير',
      source: 'المصدر',
      sourceOriginal: 'المصدر الأصلي',
      share: 'مشاركة',
      copy: 'نسخ الرابط',
      copied: 'تم نسخ الرابط',
      related: 'اقرأ أيضاً',
      err404: 'الخطأ 404',
      errTitle: 'المقال غير موجود',
      errDeck: 'هذا الرابط لا يقود إلى أي مقال.',
      errLink: 'العودة إلى آخر الأخبار'
    }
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
      : 'Scoop212 — L’INFO BRUTE, SANS FILTRE';
  }

  /* Visuels de marque Scoop212 : image de secours si l'image casse, et visuel par défaut des articles sans image. */
  var CARD_BY_PILLAR = {
    maroc: 'assets/img/cards/card-maroc.jpg',
    football: 'assets/img/cards/card-football.jpg',
    economie: 'assets/img/cards/card-economie.jpg',
    afrique: 'assets/img/cards/card-afrique.jpg',
    intl: 'assets/img/cards/card-intl.jpg'
  };
  function cardFor(p) {
    var pl = String((p && p.pillar) || '').toLowerCase();
    if (CARD_BY_PILLAR[pl]) return CARD_BY_PILLAR[pl];
    var cat = String((p && p.category) || '').toUpperCase();
    if (cat === 'SPORT') return CARD_BY_PILLAR.football;
    if (cat === 'ÉCONOMIE' || cat === 'ECONOMIE') return CARD_BY_PILLAR.economie;
    return CARD_BY_PILLAR.maroc;
  }
  function imgTag(p, attrs) {
    var card = cardFor(p);
    var src = (p && p.image) ? p.image : card;
    return '<img src="' + esc(src) + '"' + (attrs || '') + ' onerror="this.onerror=null;this.src=\'' + card + '\'">';
  }
  function imageHTML(p, cls) {
    return imgTag(p, ' alt="' + esc(p && p.title || '') + '" loading="lazy"');
  }

  function cardHTML(p, lang) {
    lang = lang || 'fr';
    var plang = (p.lang || 'fr').toLowerCase();
    var noImg = '';
    return '' +
      '<article class="card' + noImg + '">' +
        '<div class="card-image">' + imageHTML(p, 'card') + '</div>' +
        '<div class="card-body">' +
          '<div class="card-meta">' +
            '<span class="tag">' + esc(p.category || '') + '</span>' +
            '<span class="tag">' + esc(LANG_LABEL[plang] || plang.toUpperCase()) + '</span>' +
          '</div>' +
          '<h3><a href="' + postUrl(p) + '">' + esc(p.title) + '</a></h3>' +
          '<p>' + esc(p.excerpt || '') + '</p>' +
          '<div class="card-footer" dir="ltr">' + esc(formatDate(p.date, lang)) + ' · ' + esc(p.readingTime || '') + '</div>' +
        '</div>' +
      '</article>';
  }

  /* ---------- featured slider ---------- */
  function sliderHTML(p, idx, total) {
    var lang = (p.lang || 'fr').toLowerCase();
    var active = idx === 0 ? ' slider-slide--active' : '';
    return '' +
      '<article class="slider-slide' + active + '" data-slug="' + esc(p.slug) + '">' +
        '<div class="slider-image">' + imgTag(p, ' alt="' + esc(p.title) + '" loading="lazy"') + '</div>' +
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
        location.href = postUrl({ slug: slug });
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

  /* ---------- home carousel (top stories, scored) ---------- */
  var CAROUSEL_LABELS = {
    fr: { kicker: 'À LA UNE', prev: 'Diapositive précédente', next: 'Diapositive suivante', slide: 'Diapositive' },
    en: { kicker: 'TOP STORIES', prev: 'Previous slide', next: 'Next slide', slide: 'Slide' },
    ar: { kicker: 'أبرز الأخبار', prev: 'الشريحة السابقة', next: 'الشريحة التالية', slide: 'شريحة' }
  };
  var CAROUSEL_MAX = 4;
  var CAROUSEL_WINDOW_MS = 24 * 60 * 60 * 1000;
  var CAROUSEL_WEIGHT = { maroc: 30, economic: 26, sport: 15, culture: 12 };
  var CAROUSEL_NEWS_RE = /(annonce|devoile|dévoile|revele|révèle|signe|bat|battu|remporte|lance|accuse|suspend|nomme|investit|augmente|baisse|chute|record|victoire|defaite|défaite|resultat|résultat|accord|\bloi\b|decision|décision|greve|grève|manifestation|attaque|\bmort\b|blesse|blessé|crise|hausse|budget|\bplan\b|projet|election|élection|vote|\barret|prix|wins|beats|signs|launches|announces|reveals|victory|defeat|\bdeal\b|\blaw\b|crisis|attack|dies|killed|election|strike|arrest|prices|invest|billion|million|unveils|appoints|suspends|cuts|raises|surges|plunges|يعلن|يكشف|يفوز|يهزم|يسجل|يوقع|يطلق|يدين|يعلق|يعين|يستثمر|يرتفع|ينخفض|فوز|خسارة|نتيجة|اتفاق|قانون|قرار|إضراب|احتجاج|هجوم|مقتل|وفاة|أزمة|ارتفاع|انخفاض|ميزانية|خطة|مشروع|انتخابات|تصويت|اعتقال|أسعار)/i;

  function carouselSourceKey(p) {
    var u = String(p.sourceUrl || '');
    if (u) {
      try {
        var host = new URL(u).hostname.replace(/^www\./, '');
        if (host) return host;
      } catch (e) {}
    }
    var title = String(p.sourceTitle || '').toLowerCase().trim();
    return title || ('slug:' + p.slug);
  }

  function carouselScore(p, now) {
    var t = new Date(p.date).getTime();
    var age = isNaN(t) ? CAROUSEL_WINDOW_MS : Math.max(0, now - t);
    var s = 20; // has an image
    s += Math.max(0, 1 - age / CAROUSEL_WINDOW_MS) * 40;
    s += CAROUSEL_WEIGHT[sectionOf(p)] || 10;
    var title = String(p.title || '');
    if (/\d/.test(title)) s += 6;
    if (CAROUSEL_NEWS_RE.test(title)) s += 6;
    if (title.length >= 45 && title.length <= 130) s += 4;
    if (p.excerpt && p.excerpt.length >= 60) s += 4;
    return s;
  }

  function pickCarousel(posts) {
    var newest = 0;
    posts.forEach(function (p) {
      var t = new Date(p.date).getTime();
      if (!isNaN(t) && t > newest) newest = t;
    });
    var now = Math.max(Date.now(), newest);
    var rows = posts.filter(function (p) {
      var t = new Date(p.date).getTime();
      return !isNaN(t) && (now - t) <= CAROUSEL_WINDOW_MS;
    }).map(function (p) {
      return { post: p, score: carouselScore(p, now), sec: sectionOf(p), src: carouselSourceKey(p) };
    });
    rows.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return new Date(b.post.date).getTime() - new Date(a.post.date).getTime();
    });
    var picked = [], usedSec = {}, usedSrc = {};
    for (var i = 0; i < rows.length && picked.length < CAROUSEL_MAX; i++) {
      var r = rows[i];
      if (usedSec[r.sec] || usedSrc[r.src]) continue;
      usedSec[r.sec] = true;
      usedSrc[r.src] = true;
      picked.push(r.post);
    }
    return picked;
  }

  function carouselHTML(p, idx, lang) {
    lang = lang || 'fr';
    var plang = (p.lang || 'fr').toLowerCase();
    var sec = sectionOf(p);
    var tags = MENU_LABELS[plang] || MENU_LABELS.fr;
    return '' +
      '<article class="carousel-slide' + (idx === 0 ? ' active' : '') + '" data-slug="' + esc(p.slug) + '">' +
        '<a class="carousel-media" href="' + postUrl(p) + '" tabindex="-1" aria-hidden="true">' +
          imgTag(p, ' alt="" loading="eager"') +
        '</a>' +
        '<div class="carousel-body">' +
          '<div class="carousel-meta">' +
            '<span class="tag accent">' + esc(tags[sec] || p.category || '') + '</span>' +
            '<span class="tag">' + esc(LANG_LABEL[plang] || plang.toUpperCase()) + '</span>' +
          '</div>' +
          '<h2><a href="' + postUrl(p) + '">' + esc(p.title) + '</a></h2>' +
          (p.excerpt ? '<p class="carousel-excerpt">' + esc(p.excerpt) + '</p>' : '') +
          '<div class="carousel-foot" dir="ltr">' + esc(formatDate(p.date, lang)) + ' · ' + esc(p.readingTime || '') + '</div>' +
        '</div>' +
      '</article>';
  }

  function initCarousel(posts, lang) {
    var root = document.getElementById('homeCarousel');
    if (!root) return;
    var track = document.getElementById('carouselTrack');
    var dotsEl = document.getElementById('carouselDots');
    var countEl = document.getElementById('carouselCount');
    var prevBtn = document.getElementById('carouselPrev');
    var nextBtn = document.getElementById('carouselNext');
    var kicker = document.getElementById('carouselKicker');
    if (!track || !dotsEl || !countEl || !prevBtn || !nextBtn) return;
    var CL = CAROUSEL_LABELS[lang] || CAROUSEL_LABELS.fr;
    var isAr = lang === 'ar';
    var picked = pickCarousel(posts);
    if (picked.length < 2) {
      root.hidden = true;
      return;
    }
    root.hidden = false;
    root.setAttribute('aria-label', CL.kicker);
    if (kicker) kicker.textContent = CL.kicker;
    prevBtn.setAttribute('aria-label', CL.prev);
    nextBtn.setAttribute('aria-label', CL.next);
    prevBtn.textContent = isAr ? '→' : '←';
    nextBtn.textContent = isAr ? '←' : '→';
    track.innerHTML = picked.map(function (p, i) { return carouselHTML(p, i, lang); }).join('');
    dotsEl.innerHTML = picked.map(function (_, i) {
      return '<button class="carousel-dot' + (i === 0 ? ' active' : '') + '" type="button" data-slide="' + i + '" aria-label="' + esc(CL.slide + ' ' + (i + 1)) + '"></button>';
    }).join('');

    var index = 0, timer = null, hovered = false, focused = false, stopped = false;
    var reduce = false;
    try { reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) {}
    var slides = track.querySelectorAll('.carousel-slide');
    var dots = dotsEl.querySelectorAll('.carousel-dot');

    function pad(n) { return n < 10 ? '0' + n : String(n); }
    function show(i) {
      index = (i % picked.length + picked.length) % picked.length;
      for (var k = 0; k < slides.length; k++) slides[k].classList.toggle('active', k === index);
      for (var d = 0; d < dots.length; d++) dots[d].classList.toggle('active', d === index);
      countEl.textContent = pad(index + 1) + ' / ' + pad(picked.length);
    }
    function clearTimer() { if (timer) { clearInterval(timer); timer = null; } }
    function start() {
      clearTimer();
      if (stopped || hovered || focused || reduce || picked.length < 2) return;
      timer = setInterval(function () { show(index + 1); }, 6500);
    }
    function manual(i) {
      stopped = true;
      clearTimer();
      show(i);
    }

    prevBtn.addEventListener('click', function () { manual(index - 1); });
    nextBtn.addEventListener('click', function () { manual(index + 1); });
    dotsEl.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.carousel-dot') : null;
      if (!b) return;
      manual(parseInt(b.getAttribute('data-slide'), 10) || 0);
    });
    root.addEventListener('mouseenter', function () { hovered = true; clearTimer(); });
    root.addEventListener('mouseleave', function () { hovered = false; start(); });
    root.addEventListener('focusin', function () { focused = true; clearTimer(); });
    root.addEventListener('focusout', function (e) {
      if (e.relatedTarget && root.contains(e.relatedTarget)) return;
      focused = false;
      start();
    });
    root.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft') manual(isAr ? index + 1 : index - 1);
      else if (e.key === 'ArrowRight') manual(isAr ? index - 1 : index + 1);
    });

    var startX = 0, currentX = 0, touching = false;
    var viewport = document.getElementById('carouselViewport') || root;
    viewport.addEventListener('touchstart', function (e) {
      touching = true;
      startX = e.touches[0].clientX;
      currentX = startX;
      clearTimer();
    }, { passive: true });
    viewport.addEventListener('touchmove', function (e) {
      if (touching) currentX = e.touches[0].clientX;
    }, { passive: true });
    viewport.addEventListener('touchend', function () {
      if (!touching) return;
      touching = false;
      var diff = startX - currentX;
      if (Math.abs(diff) > 40) manual(diff > 0 ? index + 1 : index - 1);
      else start();
    });

    show(0);
    start();
  }

  function textCardHTML(p, lang) {
    lang = lang || 'fr';
    var plang = (p.lang || 'fr').toLowerCase();
    return '' +
      '<article class="text-item">' +
        '<div class="text-item-meta">' +
          '<span class="tag">' + esc(p.category || '') + '</span>' +
          '<span class="tag">' + esc(LANG_LABEL[plang] || plang.toUpperCase()) + '</span>' +
        '</div>' +
        '<h4><a href="' + postUrl(p) + '">' + esc(p.title) + '</a></h4>' +
        '<div class="text-item-footer" dir="ltr">' + esc(formatDate(p.date, lang)) + ' · ' + esc(p.readingTime || '') + '</div>' +
      '</article>';
  }

  function renderTextSidebar(posts, lang) {
    lang = lang || 'fr';
    var section = document.getElementById('textSidebar');
    var list = document.getElementById('textList');
    if (!section || !list) return;

    var textPosts = posts.filter(function (p) { return !p.image; });
    if (!textPosts.length) {
      section.hidden = true;
      return;
    }
    section.hidden = false;
    list.innerHTML = textPosts.map(function (p) { return textCardHTML(p, lang); }).join('');
  }

  /* ---------- main grid (images only) ---------- */
  function renderCards(el, posts, emptyMsg, lang) {
    if (!el) return;
    lang = lang || 'fr';
    if (!posts.length) {
      el.innerHTML = '<div class="empty">' + (emptyMsg ? esc(emptyMsg) : 'Aucun article pour l’instant. <a href="index.html?lang=' + encodeURIComponent(siteLang()) + '">Revenir à l’accueil</a>') + '</div>';
      return;
    }
    el.innerHTML = posts.map(function (p) { return cardHTML(p, lang); }).join('');
  }

  function applyLangAttrs(lang) {
    document.documentElement.setAttribute('lang', lang);
    document.documentElement.setAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
    document.querySelectorAll('.footer-legal').forEach(function (a) {
      a.textContent = a.getAttribute('data-label-' + lang) || a.getAttribute('data-label-fr') || a.textContent;
      a.setAttribute('href', 'legal.html?lang=' + encodeURIComponent(lang));
    });
  }

  function markActiveLang(lang, linksSelector) {
    document.querySelectorAll((linksSelector || '.lang-switch') + ' a').forEach(function (a) {
      a.classList.toggle('active', (a.getAttribute('data-lang') || '').toLowerCase() === lang);
    });
  }

  /* ---------- page: index ---------- */
  var PAGE_SIZE = 24;
  var PAGINATION_LABELS = {
    fr: { prev: '← Précédent', next: 'Suivant →', page: 'Page', of: 'sur', aria: 'Pagination' },
    en: { prev: '← Previous', next: 'Next →', page: 'Page', of: 'of', aria: 'Pagination' },
    ar: { prev: 'السابق', next: 'التالي', page: 'صفحة', of: 'من', aria: 'ترقيم الصفحات' }
  };

  function initIndex(posts) {
    var lang = siteLang();
    rememberLang(lang);
    applyLangAttrs(lang);
    markActiveLang(lang);
    var section = (qs('section') || '').toLowerCase();
    if (section === 'international') section = 'economic';
    if (SECTIONS.indexOf(section) === -1) section = '';
    initMenu(lang, section);
    document.querySelectorAll('.lang-switch a').forEach(function (a) {
      var l = normLang(a.getAttribute('data-lang')) || 'fr';
      a.setAttribute('href', langSwitchHref(l, 'index.html', section ? '&section=' + encodeURIComponent(section) : ''));
    });
    var labels = MENU_LABELS[lang] || MENU_LABELS.fr;
    var plabels = PAGINATION_LABELS[lang] || PAGINATION_LABELS.fr;

    var langPosts = posts.filter(function (p) { return (p.lang || 'fr').toLowerCase() === lang; });
    var filtered = section ? langPosts.filter(function (p) { return sectionOf(p) === section; }) : langPosts;
    var totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));

    function pageHref(n) {
      var href = 'index.html?lang=' + encodeURIComponent(lang);
      if (section) href += '&section=' + encodeURIComponent(section);
      if (n > 1) href += '&page=' + n;
      return href;
    }

    var pagEl = document.getElementById('pagination');
    function renderPagination(page) {
      if (!pagEl) return;
      if (totalPages <= 1) {
        pagEl.hidden = true;
        pagEl.innerHTML = '';
        return;
      }
      pagEl.hidden = false;
      pagEl.setAttribute('aria-label', plabels.aria);
      var html = '';
      if (page > 1) html += '<a class="page-nav" href="' + pageHref(page - 1) + '" data-page="' + (page - 1) + '" rel="prev">' + plabels.prev + '</a>';
      else html += '<span class="page-nav disabled" aria-disabled="true">' + plabels.prev + '</span>';

      var nums = [];
      for (var i = 1; i <= totalPages; i++) {
        if (i === 1 || i === totalPages || Math.abs(i - page) <= 1) nums.push(i);
        else if (nums[nums.length - 1] !== '…') nums.push('…');
      }
      nums.forEach(function (n) {
        if (n === '…') html += '<span class="page-ellipsis" aria-hidden="true">…</span>';
        else if (n === page) html += '<span class="page active" aria-current="page">' + n + '</span>';
        else html += '<a class="page" href="' + pageHref(n) + '" data-page="' + n + '" aria-label="' + plabels.page + ' ' + n + '">' + n + '</a>';
      });

      if (page < totalPages) html += '<a class="page-nav" href="' + pageHref(page + 1) + '" data-page="' + (page + 1) + '" rel="next">' + plabels.next + '</a>';
      else html += '<span class="page-nav disabled" aria-disabled="true">' + plabels.next + '</span>';
      html += '<span class="page-status" aria-live="polite">' + plabels.page + ' ' + page + ' ' + plabels.of + ' ' + totalPages + '</span>';
      pagEl.innerHTML = html;
    }

    function renderPage(page) {
      page = parseInt(page, 10) || 1;
      if (page < 1) page = 1;
      if (page > totalPages) page = totalPages;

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
        } else {
          head.hidden = true;
        }
      }
      document.title = (section ? labels[section] : (lang === 'ar' ? 'الرئيسية' : lang === 'en' ? 'Latest' : 'À la une')) +
        (page > 1 ? ' — ' + plabels.page + ' ' + page : '') + ' — Scoop212';

      var pagePosts = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
      var grid = document.getElementById('postGrid');
      // Tous les articles ont une image (photo ou visuel de marque Scoop212) : on affiche tout dans la grille.
      if (grid) renderCards(grid, pagePosts, section ? labels.empty : '', lang);
      var sidebar = document.getElementById('textSidebar');
      if (sidebar) sidebar.hidden = true;
      renderPagination(page);
    }

    if (pagEl) {
      pagEl.addEventListener('click', function (e) {
        var a = e.target.closest ? e.target.closest('a[data-page]') : null;
        if (!a) return;
        e.preventDefault();
        var n = parseInt(a.getAttribute('data-page'), 10) || 1;
        renderPage(n);
        history.pushState({ page: n }, '', pageHref(n));
        window.scrollTo(0, 0);
      });
    }
    window.addEventListener('popstate', function () {
      renderPage(qs('page'));
    });
    window.__lefilRenderPage = renderPage;

    renderTicker(filtered.length ? filtered : langPosts);

    // Carousel (home only): scored top stories from the last 24h
    if (!section) {
      initCarousel(langPosts, lang);
    } else {
      var carousel = document.getElementById('homeCarousel');
      if (carousel) carousel.hidden = true;
    }

    renderPage(qs('page'));
  }

  /* ---------- page: article ---------- */
  function initArticle(posts) {
    var slug = qs('slug');
    var post = posts.filter(function (p) { return p.slug === slug; })[0];
    var lang = siteLang();
    rememberLang(lang);
    var root = document.getElementById('articleRoot');
    var relatedSec = document.getElementById('relatedSection');
    var relatedGrid = document.getElementById('relatedGrid');
    var backHref = langSwitchHref(lang, 'index.html', '');
    var labels = ARTICLE_LABELS[lang] || ARTICLE_LABELS.fr;
    var relatedTitle = document.querySelector('.related-title');
    if (relatedTitle) relatedTitle.textContent = labels.related;

    if (!post) {
      applyLangAttrs(lang);
      markActiveLang(lang);
      initMenu(lang, '');
      if (root) {
        root.innerHTML = '' +
          '<a href="' + esc(backHref) + '" class="back">' + esc(labels.back) + '</a>' +
          '<div class="cat-eyebrow">' + esc(labels.err404) + '</div>' +
          '<h1 class="article-title">' + esc(labels.errTitle) + '</h1>' +
          '<p class="article-deck">' + esc(labels.errDeck) + ' <a href="' + esc(backHref) + '">' + esc(labels.errLink) + '</a>.</p>';
      }
      if (relatedSec) relatedSec.hidden = true;
      document.querySelectorAll('.lang-switch a').forEach(function (a) {
        var l = normLang(a.getAttribute('data-lang')) || 'fr';
        a.setAttribute('href', langSwitchHref(l, 'index.html', ''));
      });
      renderTicker(posts.filter(function (p) { return (p.lang || 'fr').toLowerCase() === lang; })[0] ? posts.filter(function (p) { return (p.lang || 'fr').toLowerCase() === lang; }) : posts);
      return;
    }

    /* Follow the site language: open the translation of the same story when available */
    if ((post.lang || 'fr').toLowerCase() !== lang) {
      var translated = translationOf(posts, post, lang);
      if (translated) post = translated;
    }
    var postLang = normLang(post.lang || 'fr') || 'fr';

    document.title = post.title + ' — Scoop212';
    applyLangAttrs(lang);
    markActiveLang(lang);
    initMenu(lang, sectionOf(post));
    injectArticleSeo(post, lang, posts);

    document.querySelectorAll('.lang-switch a').forEach(function (a) {
      var l = normLang(a.getAttribute('data-lang')) || 'fr';
      var target = translationOf(posts, post, l) || (postLang === l ? post : null);
      a.setAttribute('href', target
        ? 'article.html?slug=' + encodeURIComponent(target.slug) + '&lang=' + encodeURIComponent(l)
        : 'article.html?slug=' + encodeURIComponent(post.slug) + '&lang=' + encodeURIComponent(l));
    });

    var langPosts = posts.filter(function (p) { return (p.lang || 'fr').toLowerCase() === lang; });
    var tickerPosts = langPosts.length ? langPosts : posts;
    renderTicker(tickerPosts);

    var shareUrl = location.origin + location.pathname + '?slug=' + encodeURIComponent(post.slug) + '&lang=' + encodeURIComponent(lang);
    var shareTitle = encodeURIComponent(post.title);

    var html = '' +
      '<a href="' + esc(backHref) + '" class="back">' + esc(labels.back) + '</a>' +
      '<div class="article-tags-row">' +
        '<span class="tag">' + esc(LANG_LABEL[postLang] || postLang.toUpperCase()) + '</span>' +
      '</div>' +
      '<h1 class="article-title" dir="auto">' + esc(post.title) + '</h1>' +
      (post.excerpt ? '<p class="article-deck" dir="auto">' + esc(post.excerpt) + '</p>' : '') +
      '<div class="article-meta">' +
        '<span dir="ltr">' + esc(labels.by) + ' <strong>' + esc(post.author || labels.authorFallback) + '</strong></span>' +
        '<span dir="ltr">' + esc(formatDate(post.date, lang)) + '</span>' +
        '<span dir="ltr">' + esc(post.readingTime || '') + '</span>' +
        (post.sourceUrl ? '<span dir="ltr">' + esc(labels.source) + ' <a href="' + esc(post.sourceUrl) + '" target="_blank" rel="noopener nofollow">' + esc(post.sourceTitle || labels.sourceOriginal) + ' ↗</a></span>' : '') +
      '</div>' +
      '<figure class="article-image">' + imgTag(post, ' alt="' + esc(post.title) + '"') + (post.imageCaption ? '<figcaption>' + esc(post.imageCaption) + '</figcaption>' : '') + '</figure>' +
      '<div class="article-body" dir="auto">' + (post.content || '') + '</div>' +
      '<div class="article-footer">' +
        '<div class="share-label">' + esc(labels.share) + '</div>' +
        '<div class="share-buttons">' +
          '<a class="btn" target="_blank" rel="noopener" href="https://twitter.com/intent/tweet?url=' + encodeURIComponent(shareUrl) + '&text=' + shareTitle + '">X</a>' +
          '<a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=' + shareTitle + '%20' + encodeURIComponent(shareUrl) + '">WHATSAPP</a>' +
          '<a class="btn" target="_blank" rel="noopener" href="https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(shareUrl) + '">FACEBOOK</a>' +
          '<button class="btn" type="button" id="copyLink" data-url="' + esc(shareUrl) + '">' + esc(labels.copy) + '</button>' +
        '</div>' +
      '</div>';

    if (root) root.innerHTML = html;
    renderAds(root);

    var copyBtn = document.getElementById('copyLink');
    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        var url = copyBtn.getAttribute('data-url') || location.href;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(function () {
            copyBtn.textContent = labels.copied;
            setTimeout(function () { copyBtn.textContent = labels.copy; }, 2000);
          });
        }
      });
    }

    /* related — same site language only */
    var related = posts.filter(function (p) {
      return p.slug !== post.slug &&
        (p.lang || 'fr').toLowerCase() === lang &&
        (p.category || '').toUpperCase() === (post.category || '').toUpperCase();
    }).slice(0, 3);
    if (related.length < 3) {
      posts.forEach(function (p) {
        if (related.length >= 3) return;
        if (p.slug === post.slug || (p.lang || 'fr').toLowerCase() !== lang) return;
        if (related.some(function (r) { return r.slug === p.slug; })) return;
        related.push(p);
      });
    }

    if (related.length) {
      relatedSec.hidden = false;
      relatedGrid.innerHTML = related.map(function (p) { return cardHTML(p, lang); }).join('');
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
    var lang = siteLang();
    rememberLang(lang);
    applyLangAttrs(lang);
    markActiveLang(lang);
    var page = document.body.getAttribute('data-page');
    var isFootballPage = page === 'football';
    var sport = isFootballPage ? 'football' : ((qs('sport') || 'basketball').toLowerCase());
    if (!SPORT_CONFIG[sport]) sport = 'basketball';
    var cfg = SPORT_CONFIG[sport];
    initMenu(lang, sport);
    var langPosts = posts.filter(function (p) { return (p.lang || 'fr').toLowerCase() === lang; });
    renderTicker(langPosts);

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
    document.title = L.title + ' — Scoop212';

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
          console.error('Scoop212 sport:', err);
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

  /* ---------- page: legal ---------- */
  function initLegal() {
    var lang = siteLang();
    rememberLang(lang);
    applyLangAttrs(lang);
    markActiveLang(lang);
    initMenu(lang, '');
    document.querySelectorAll('.lang-switch a').forEach(function (a) {
      var l = normLang(a.getAttribute('data-lang')) || 'fr';
      a.setAttribute('href', langSwitchHref(l, 'legal.html', ''));
    });
    document.querySelectorAll('.legal-lang').forEach(function (el) {
      el.hidden = (el.getAttribute('data-lang') || 'fr') !== lang;
    });
    var titles = { fr: 'Mentions légales & confidentialité — Scoop212', en: 'Legal & privacy — Scoop212', ar: 'المعلومات القانونية والخصوصية — Scoop212' };
    document.title = titles[lang] || titles.fr;
  }

  /* ---------- boot ---------- */
  function boot() {
    var page = document.body.getAttribute('data-page');
    loadPosts()
      .then(function (posts) {
        if (page === 'index') initIndex(posts);
        else if (page === 'article') initArticle(posts);
        else if (page === 'football' || page === 'sport') initSport(posts);
        else if (page === 'legal') { initLegal(); renderTicker(posts); }
        else renderTicker(posts);
      })
      .catch(function (err) {
        console.error('Scoop212: failed to load posts.json', err);
        var grid = document.getElementById('postGrid');
        if (grid) {
          grid.innerHTML = '<div class="empty">Impossible de charger les articles. Lancez le site via un serveur local ou Cloudflare Pages.</div>';
        }
      });
    initNewsletter();
  }

  /* ---------- newsletter ---------- */
  function initNewsletter() {
    var form = document.getElementById('newsletterForm');
    if (!form) return;
    var btn = document.getElementById('newsletterBtn');
    var msg = document.getElementById('newsletterMsg');
    var emailInput = document.getElementById('newsletterEmail');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!msg) return;
      msg.hidden = true;
      msg.textContent = '';
      msg.style.color = '';
      var email = String(emailInput ? emailInput.value : '').trim();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        msg.hidden = false;
        msg.textContent = 'Email invalide';
        msg.style.color = 'var(--accent)';
        return;
      }
      if (btn) { btn.disabled = true; btn.textContent = 'ENVOI…'; }
      fetch('/api/newsletter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ email: email })
      })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          msg.hidden = false;
          if (j && j.ok) {
            msg.textContent = j.message || 'Inscrit avec succès';
            msg.style.color = 'var(--fg)';
            if (emailInput) emailInput.value = '';
          } else {
            msg.textContent = j && j.error ? j.error : 'Erreur';
            msg.style.color = 'var(--accent)';
          }
        })
        .catch(function () {
          msg.hidden = false;
          msg.textContent = 'Erreur de connexion';
          msg.style.color = 'var(--accent)';
        })
        .finally(function () {
          if (btn) { btn.disabled = false; btn.textContent = 'S’INSCRIRE'; }
        });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
