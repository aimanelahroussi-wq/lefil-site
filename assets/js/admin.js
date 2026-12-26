/* ===== Scoop212 — ADMIN PANEL ===== */
(function () {
  'use strict';

  const REPO = 'aimanelahroussi-wq/lefil-site';
  const API = '/api/admin/contents/';
  const INDEX_PATH = 'data/posts.json';
  const POSTS_DIR = 'data/posts';

  /* ---------- state ---------- */
  let authed = false;
  let posts = []; // array of { path, sha, ...parsed }

  /* ---------- DOM ---------- */
  const elLogin = document.getElementById('adminLogin');
  const elApp = document.getElementById('adminApp');
  const elPassword = document.getElementById('adminPassword');
  const elLoginError = document.getElementById('adminLoginError');
  const elLoginBtn = document.getElementById('adminLoginBtn');
  const elLogout = document.getElementById('adminLogout');
  const elStatus = document.getElementById('adminStatus');
  const elBody = document.getElementById('adminPostsBody');
  const elEditor = document.getElementById('adminEditor');
  const elEditorForm = document.getElementById('editorForm');
  const elEditorTitle = document.getElementById('editorTitle');
  const elBack = document.getElementById('adminBack');
  const elNew = document.getElementById('adminNew');
  const elRefresh = document.getElementById('adminRefresh');

  const f = {
    slug: document.getElementById('editorSlug'),
    title: document.getElementById('editorTitle'),
    excerpt: document.getElementById('editorExcerpt'),
    content: document.getElementById('editorContent'),
    category: document.getElementById('editorCategory'),
    lang: document.getElementById('editorLang'),
    image: document.getElementById('editorImage'),
    sourceUrl: document.getElementById('editorSourceUrl'),
    date: document.getElementById('editorDate'),
    readingTime: document.getElementById('editorReadingTime'),
    originalSlug: document.getElementById('editorOriginalSlug'),
    deleteBtn: document.getElementById('editorDelete')
  };

  /* ---------- helpers ---------- */
  function status(msg, type) {
    elStatus.textContent = msg;
    elStatus.className = type === 'ok' ? 'admin-ok' : 'admin-err';
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function b64enc(s) { return btoa(unescape(encodeURIComponent(s))); }
  function b64dec(s) { return decodeURIComponent(escape(atob(s))); }

  function apiHeaders(extra) {
    return Object.assign({ 'Accept': 'application/json' }, extra || {});
  }

  function showLogin(message) {
    authed = false;
    elApp.hidden = true;
    elLogin.hidden = false;
    if (elLoginError) {
      elLoginError.textContent = message || '';
      elLoginError.hidden = !message;
    }
    posts = [];
    elBody.innerHTML = '';
  }

  async function apiFetch(url, opts) {
    const r = await fetch(url, Object.assign({ credentials: 'same-origin', cache: 'no-store' }, opts || {}));
    if (r.status === 401) {
      const err = new Error('Session expirée — entre le mot de passe admin');
      err.auth = true;
      showLogin(err.message);
      throw err;
    }
    return r;
  }

  async function apiError(r) {
    const text = await r.text();
    try {
      const j = JSON.parse(text);
      return j.error || j.message || text;
    } catch (e) {
      return text || ('HTTP ' + r.status);
    }
  }

  async function ghGet(path) {
    const r = await apiFetch(API + path, { headers: apiHeaders() });
    if (!r.ok) throw new Error(await apiError(r));
    return r.json();
  }

  async function ghPut(path, content, message) {
    let sha = null;
    const head = await apiFetch(API + path, { headers: apiHeaders() });
    if (head.ok) {
      const j = await head.json();
      sha = j.sha || null;
    } else if (head.status !== 404) {
      throw new Error(await apiError(head));
    }
    const body = {
      message: message,
      content: b64enc(content)
    };
    if (sha) body.sha = sha;
    const r = await apiFetch(API + path, {
      method: 'PUT',
      headers: apiHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(body)
    });
    if (!r.ok) throw new Error(await apiError(r));
    return r.json();
  }

  async function ghDel(path, sha, message) {
    const r = await apiFetch(API + path, {
      method: 'DELETE',
      headers: apiHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ message: message, sha: sha })
    });
    if (!r.ok) throw new Error(await apiError(r));
    return r.json();
  }

  /* ---------- auth ---------- */
  async function login() {
    const pwd = elPassword.value;
    if (!pwd) {
      if (elLoginError) {
        elLoginError.textContent = 'Entre ton mot de passe admin.';
        elLoginError.hidden = false;
      }
      if (elPassword) elPassword.focus();
      return;
    }
    if (elLoginBtn) elLoginBtn.disabled = true;
    if (elLoginError) elLoginError.hidden = true;
    try {
      const r = await fetch('/api/admin/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: pwd })
      });
      const j = await r.json().catch(function () { return {}; });
      if (!r.ok || !j.ok) {
        if (elLoginError) {
          elLoginError.textContent = j.error || ('Connexion refusée (HTTP ' + r.status + ')');
          elLoginError.hidden = false;
        }
        return;
      }
      authed = true;
      elPassword.value = '';
      if (elLoginError) elLoginError.hidden = true;
      loadAll();
    } catch (e) {
      if (elLoginError) {
        elLoginError.textContent = 'Connexion impossible : ' + e.message;
        elLoginError.hidden = false;
      }
    } finally {
      if (elLoginBtn) elLoginBtn.disabled = false;
    }
  }

  elLoginBtn.addEventListener('click', login);
  if (elPassword) {
    elPassword.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); login(); }
    });
  }

  elLogout.addEventListener('click', async function (e) {
    e.preventDefault();
    try { await fetch('/api/admin/logout', { method: 'POST', credentials: 'same-origin' }); } catch (e2) {}
    showLogin('');
  });

  /* ---------- panneau automatisation ---------- */
  const elCtrlStatus = document.getElementById('ctrlStatus');
  const elCtrlFailures = document.getElementById('ctrlFailures');
  const elCtrlPause = document.getElementById('ctrlPause');
  const elCtrlRun = document.getElementById('ctrlRun');
  const elCtrlApproval = document.getElementById('ctrlApproval');
  const elCtrlChatId = document.getElementById('ctrlChatId');
  const elCtrlChats = document.getElementById('ctrlChats');
  const CONTROL_PATH = 'data/control.json';
  let control = { paused: false, pausedAt: '', runRequest: '', requireApproval: true, updatedAt: '' };

  async function readControl() {
    try {
      const f = await ghGet(CONTROL_PATH);
      const j = JSON.parse(b64dec(f.content));
      return { paused: !!j.paused, pausedAt: j.pausedAt || '', runRequest: j.runRequest || '', requireApproval: j.requireApproval !== false, updatedAt: j.updatedAt || '' };
    } catch (e) {
      return { paused: false, pausedAt: '', runRequest: '', requireApproval: true, updatedAt: '' };
    }
  }

  async function writeControl(next, msg) {
    const fresh = await readControl();
    control = Object.assign({}, fresh, next, { updatedAt: new Date().toISOString() });
    await ghPut(CONTROL_PATH, JSON.stringify(control, null, 2) + '\n', msg);
  }

  function renderPanel(last) {
    if (elCtrlPause) {
      elCtrlPause.textContent = control.paused ? 'Reprendre le cron' : 'Mettre en pause';
      elCtrlPause.className = control.paused ? 'btn btn-primary' : 'btn btn-secondary';
    }
    if (elCtrlApproval) {
      elCtrlApproval.textContent = 'Publication manuelle uniquement';
      elCtrlApproval.className = 'btn btn-primary';
    }
    if (elCtrlStatus) {
      let html = '';
      if (control.paused) html += '<div class="panel-line panel-warn">⏸ Cron EN PAUSE' + (control.pausedAt ? ' depuis ' + esc(control.pausedAt.slice(0, 16).replace('T', ' ')) : '') + '</div>';
      if (last) {
        const at = last.at ? String(last.at).slice(0, 16).replace('T', ' ') + ' UTC' : '';
        if (last.failed) {
          html += '<div class="panel-line panel-err">✗ Dernier run en échec — ' + esc(at) + ' · ' + (Number(last.consecutiveFailures) || 1) + ' échec(s) consécutif(s)</div>';
          if (last.error) html += '<div class="panel-line panel-err-detail">' + esc(last.error) + '</div>';
        } else {
          html += '<div class="panel-line panel-ok">✓ Dernier run OK — ' + esc(at) + ' · ' + esc(last.publishedFiles || 0) + ' fichier(s) publié(s)' + (last.model ? ' · modèle ' + esc(last.model) : '') + '</div>';
        }
        if (last.requestHandled) html += '<div class="panel-line panel-muted">Dernière demande manuelle traitée : ' + esc(String(last.requestHandled).slice(0, 16).replace('T', ' ')) + ' UTC</div>';
      } else {
        html += '<div class="panel-line panel-muted">Aucun run enregistré.</div>';
      }
      elCtrlStatus.innerHTML = html;
    }
    if (elCtrlFailures) {
      const list = (last && Array.isArray(last.recentFailures)) ? last.recentFailures : [];
      if (!list.length) {
        elCtrlFailures.innerHTML = '<div class="panel-line panel-muted">Aucun échec récent.</div>';
      } else {
        elCtrlFailures.innerHTML = '<div class="panel-sub">10 derniers échecs</div>' + list.slice().reverse().map(function (f) {
          return '<div class="panel-fail"><span>' + esc(String(f.at || '').slice(0, 16).replace('T', ' ')) + '</span> ' + esc(f.error || '') + '</div>';
        }).join('');
      }
    }
  }

  async function loadPanel() {
    if (!elCtrlStatus) return;
    elCtrlStatus.textContent = 'Chargement…';
    try {
      control = await readControl();
      const r = await fetch('data/last-run.json?t=' + Date.now(), { cache: 'no-store' });
      const last = r.ok ? await r.json() : null;
      renderPanel(last);
    } catch (e) {
      elCtrlStatus.textContent = 'État indisponible : ' + e.message;
    }
  }

  if (elCtrlPause) {
    elCtrlPause.addEventListener('click', async function () {
      try {
        const next = !control.paused;
        await writeControl({ paused: next, pausedAt: next ? new Date().toISOString() : '' }, next ? 'admin: cron en pause' : 'admin: cron repris');
        status(next ? 'Cron mis en pause' : 'Cron repris', 'ok');
        loadPanel();
      } catch (e) {
        status(e.message, 'err');
      }
    });
  }

  if (elCtrlChatId) {
    elCtrlChatId.addEventListener('click', async function () {
      if (!elCtrlChats) return;
      elCtrlChats.innerHTML = '<div class="panel-line panel-muted">Recherche des chats Telegram…</div>';
      try {
        const r = await apiFetch('/api/telegram/chats', { headers: apiHeaders() });
        const j = await r.json().catch(function () { return {}; });
        if (!j.ok) {
          elCtrlChats.innerHTML = '<div class="panel-line panel-err">' + esc(j.error || ('Erreur HTTP ' + r.status)) + (j.hint ? ' — ' + esc(j.hint) : '') + '</div>';
          return;
        }
        if (!j.chats || !j.chats.length) {
          elCtrlChats.innerHTML = '<div class="panel-line panel-muted">' + esc(j.hint || 'Aucun chat trouvé : écris au bot depuis Telegram puis relance.') + '</div>';
          return;
        }
        elCtrlChats.innerHTML = '<div class="panel-sub">Chat IDs trouvés — à coller dans le secret Cloudflare TELEGRAM_CHAT_ID</div>' + j.chats.map(function (c) {
          const label = c.title || c.name || (c.username ? '@' + c.username : '') || '';
          return '<div class="panel-fail"><code style="user-select:all">' + esc(c.id) + '</code> — ' + esc(c.type || '') + (label ? ' · ' + esc(label) : '') + '</div>';
        }).join('');
      } catch (e) {
        elCtrlChats.innerHTML = '<div class="panel-line panel-err">' + esc(e.message) + '</div>';
      }
    });
  }

  if (elCtrlApproval) {
    elCtrlApproval.addEventListener('click', function () {
      status('Publication manuelle uniquement — l’auto-publication a été retirée. Chaque article attend Publier / Rejeter.', 'ok');
    });
  }

  if (elCtrlRun) {
    elCtrlRun.addEventListener('click', async function () {
      try {
        await writeControl({ runRequest: new Date().toISOString() }, 'admin: exécution immédiate demandée');
        status('Exécution demandée — le cron passe dans la minute (résultat dans le panneau)', 'ok');
        loadPanel();
      } catch (e) {
        status(e.message, 'err');
      }
    });
  }

  /* ---------- load ---------- */
  async function loadAll() {
    elLogin.hidden = true;
    elApp.hidden = false;
    status('Chargement…', '');
    loadPanel();
    try {
      // data/posts.json dépasse 1 Mo : lecture directe du fichier servi par le site (l'API GitHub Contents l'omettrait).
      let data = null;
      try {
        const ir = await fetch('data/posts.json?t=' + Date.now(), { cache: 'no-store', credentials: 'same-origin' });
        if (ir.ok) data = await ir.json();
      } catch (e) { data = null; }
      if (!data) {
        const index = await ghGet(INDEX_PATH);
        if (!index.content) throw new Error('Index illisible (' + (Number(index.size) || 0) + ' octets)');
        data = JSON.parse(b64dec(index.content));
      }
      const list = Array.isArray(data) ? data : (data.posts || []);
      posts = list.map(function (p) {
        return { path: POSTS_DIR + '/' + p.slug + '.json', sha: null, data: p };
      });
      renderList();
      status((posts.length) + ' article(s) chargé(s)', 'ok');
    } catch (e) {
      if (e && e.auth) return;
      status(e.message, 'err');
      elApp.hidden = true;
      elLogin.hidden = false;
    }
  }

  async function loadPostSha(slug) {
    try {
      const f = await ghGet(POSTS_DIR + '/' + slug + '.json');
      return { sha: f.sha, data: JSON.parse(b64dec(f.content)) };
    } catch (e) {
      return null;
    }
  }

  /* ---------- render ---------- */
  function renderList() {
    elBody.innerHTML = '';
    const sorted = posts.slice().sort(function (a, b) {
      return new Date(b.data.date || 0) - new Date(a.data.date || 0);
    });
    for (const p of sorted) {
      const d = p.data;
      const tr = document.createElement('tr');
      tr.innerHTML =
        '<td class="title-cell"><a href="article.html?slug=' + esc(d.slug) + '" target="_blank">' + esc(d.title || '') + '</a></td>' +
        '<td><span class="tag-cell">' + esc(d.category || '') + '</span></td>' +
        '<td>' + esc(d.lang || '') + '</td>' +
        '<td>' + esc((d.date || '').slice(0, 10)) + '</td>' +
        '<td>' + (d.image ? '<span class="tag-cell" style="font-size:9px">oui</span>' : '<span style="color:#8A8A8A">—</span>') + '</td>' +
        '<td><code style="font-size:10px;color:#8A8A8A">' + esc(d.slug || '') + '</code></td>' +
        '<td class="actions-cell">' +
          '<a href="#" data-action="edit" data-slug="' + esc(d.slug) + '">Modifier</a>' +
          '<a href="#" data-action="delete" data-slug="' + esc(d.slug) + '">Supprimer</a>' +
        '</td>';
      elBody.appendChild(tr);
    }

    elBody.addEventListener('click', function (e) {
      const a = e.target.closest('a[data-action]');
      if (!a) return;
      e.preventDefault();
      const action = a.getAttribute('data-action');
      const slug = a.getAttribute('data-slug');
      if (action === 'edit') openEditor(slug);
      if (action === 'delete') deletePostBySlug(slug);
    });
  }

  /* ---------- editor ---------- */
  function openEditor(slug) {
    const p = posts.find(function (x) { return x.data.slug === slug; }) || { data: {}, path: POSTS_DIR + '/' + slug + '.json' };
    loadPostSha(slug).then(function (info) {
      if (info) p.sha = info.sha;
      f.originalSlug.value = p.data.slug || slug;
      f.slug.value = p.data.slug || '';
      f.title.value = p.data.title || '';
      f.excerpt.value = p.data.excerpt || '';
      f.content.value = p.data.content || '';
      f.category.value = p.data.category || 'CULTURE';
      f.lang.value = p.data.lang || 'fr';
      f.image.value = p.data.image || '';
      f.sourceUrl.value = p.data.sourceUrl || '';
      f.date.value = p.data.date || new Date().toISOString();
      f.readingTime.value = p.data.readingTime || '';
      f.deleteBtn.style.display = p.data.slug ? 'inline-block' : 'none';
      elEditorTitle.textContent = p.data.slug ? 'Modifier l’article' : 'Nouvel article';
      elEditor.hidden = false;
      elEditor.scrollIntoView({ behavior: 'smooth' });
    });
  }

  elBack.addEventListener('click', function (e) {
    e.preventDefault();
    elEditor.hidden = true;
  });

  elNew.addEventListener('click', function () {
    openEditor('new');
  });

  elRefresh.addEventListener('click', function () {
    loadAll();
  });

  elEditorForm.addEventListener('submit', function (e) {
    e.preventDefault();
    savePostFromForm();
  });

  f.deleteBtn.addEventListener('click', function () {
    const slug = f.originalSlug.value;
    if (!confirm('Supprimer cet article ?')) return;
    deletePostBySlug(slug);
    elEditor.hidden = true;
  });

  async function savePostFromForm() {
    const slug = f.slug.value.trim();
    if (!slug) { status('Slug requis', 'err'); return; }

    const post = {
      slug: slug,
      title: f.title.value.trim(),
      excerpt: f.excerpt.value.trim(),
      content: f.content.value.trim(),
      category: f.category.value,
      lang: f.lang.value,
      author: 'Rédaction',
      date: f.date.value.trim() || new Date().toISOString(),
      readingTime: f.readingTime.value.trim() || '3 MIN',
      image: f.image.value.trim(),
      imageCaption: '',
      sourceUrl: f.sourceUrl.value.trim(),
      sourceTitle: ''
    };

    status('Enregistrement…', '');
    try {
      const message = 'admin: article ' + (pExists(slug) ? 'modifié' : 'créé') + ' : ' + slug;
      await ghPut(POSTS_DIR + '/' + slug + '.json', JSON.stringify(post, null, 2) + '\n', message);
      await updateIndex(post);
      status('Enregistré : ' + slug, 'ok');
      elEditor.hidden = true;
      loadAll();
    } catch (e) {
      status(e.message, 'err');
    }
  }

  function pExists(slug) {
    return posts.some(function (p) { return p.data.slug === slug; });
  }

  async function updateIndex(changedPost) {
    const index = await ghGet(INDEX_PATH);
    const data = JSON.parse(b64dec(index.content));
    const list = Array.isArray(data) ? data : (data.posts || []);
    const existing = list.findIndex(function (p) { return p.slug === changedPost.slug; });
    if (existing >= 0) list[existing] = changedPost;
    else list.push(changedPost);
    list.sort(function (a, b) { return new Date(b.date || 0) - new Date(a.date || 0); });
    const out = { posts: list };
    await ghPut(INDEX_PATH, JSON.stringify(out, null, 2) + '\n', 'admin: index mis à jour');
  }

  async function deletePostBySlug(slug) {
    const p = posts.find(function (x) { return x.data.slug === slug; });
    if (!p) return;
    status('Suppression…', '');
    try {
      await ghDel(p.path, p.sha, 'admin: article supprimé : ' + slug);
      await removeFromIndex(slug);
      status('Supprimé : ' + slug, 'ok');
      loadAll();
    } catch (e) {
      status(e.message, 'err');
    }
  }

  async function removeFromIndex(slug) {
    const index = await ghGet(INDEX_PATH);
    const data = JSON.parse(b64dec(index.content));
    const list = Array.isArray(data) ? data : (data.posts || []);
    const filtered = list.filter(function (p) { return p.slug !== slug; });
    await ghPut(INDEX_PATH, JSON.stringify({ posts: filtered }, null, 2) + '\n', 'admin: index mis à jour (suppression)');
  }

  /* ---------- onglets ---------- */
  const elTabs = document.getElementById('adminTabs');
  const tabPanes = { articles: document.getElementById('tabArticles'), review: document.getElementById('tabReview'), sources: document.getElementById('tabSources') };
  function switchTab(name) {
    if (!tabPanes[name]) return;
    Object.keys(tabPanes).forEach(function (k) { tabPanes[k].hidden = k !== name; });
    if (elTabs) elTabs.querySelectorAll('.admin-tab').forEach(function (b) { b.classList.toggle('is-active', b.getAttribute('data-tab') === name); });
    if (name === 'review') loadReview();
    if (name === 'sources') loadSources();
  }
  if (elTabs) {
    elTabs.addEventListener('click', function (e) {
      const b = e.target.closest('.admin-tab');
      if (b) switchTab(b.getAttribute('data-tab'));
    });
  }

  async function apiPost(url, body) {
    const r = await apiFetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(body || {})
    });
    const j = await r.json().catch(function () { return {}; });
    if (!r.ok || !j.ok) throw new Error(j.error || ('HTTP ' + r.status));
    return j;
  }

  /* ---------- Review ---------- */
  const CARD_BY_PILLAR = {
    maroc: 'assets/img/cards/card-maroc.jpg',
    football: 'assets/img/cards/card-football.jpg',
    economie: 'assets/img/cards/card-economie.jpg',
    afrique: 'assets/img/cards/card-afrique.jpg',
    intl: 'assets/img/cards/card-intl.jpg'
  };
  const BADGE_LABEL = {
    manquante: 'image manquante',
    placeholder: 'placeholder',
    'miniature-recherche': 'miniature recherche',
    doublon: 'doublon',
    'non-verifiee': 'non vérifiée',
    'peu-probable': 'peu probable'
  };
  const reviewData = { stories: [], summary: null };
  let reviewCandKey = '';
  const elReviewList = document.getElementById('reviewList');
  const elReviewSummary = document.getElementById('reviewSummary');
  const elReviewStatus = document.getElementById('reviewStatus');
  const elReviewCandidates = document.getElementById('reviewCandidates');
  const elReviewSearch = document.getElementById('reviewSearch');
  const elReviewSource = document.getElementById('reviewSource');
  const elReviewCategory = document.getElementById('reviewCategory');
  const elReviewBadge = document.getElementById('reviewBadge');
  const elReviewLang = document.getElementById('reviewLang');
  const elReviewDate = document.getElementById('reviewDate');

  function reviewStatus(msg, ok) {
    if (!elReviewStatus) return;
    elReviewStatus.textContent = msg || '';
    elReviewStatus.className = msg ? (ok ? 'admin-ok' : 'admin-err') : '';
  }

  async function loadReview() {
    if (!elReviewList) return;
    reviewStatus('Chargement des histoires…', true);
    try {
      const r = await apiFetch('/api/admin/review', { headers: apiHeaders() });
      const j = await r.json().catch(function () { return {}; });
      if (!r.ok || !j.ok) throw new Error(j.error || ('HTTP ' + r.status));
      reviewData.stories = j.stories || [];
      reviewData.summary = j.summary || null;
      fillReviewFilters();
      renderReview();
      reviewStatus('', true);
    } catch (e) {
      if (e && e.auth) return;
      reviewStatus('Review indisponible : ' + e.message, false);
    }
  }

  function fillReviewFilters() {
    const sources = {};
    const cats = {};
    reviewData.stories.forEach(function (s) {
      if (s.source) sources[s.source] = (sources[s.source] || 0) + 1;
      if (s.category) cats[s.category] = (cats[s.category] || 0) + 1;
    });
    const fill = function (sel, map, allLabel) {
      if (!sel) return;
      const cur = sel.value;
      sel.innerHTML = '<option value="">' + allLabel + '</option>' + Object.keys(map).sort().map(function (k) {
        return '<option value="' + esc(k) + '">' + esc(k) + ' (' + map[k] + ')</option>';
      }).join('');
      sel.value = map[cur] ? cur : '';
    };
    fill(elReviewSource, sources, 'Toutes les sources');
    fill(elReviewCategory, cats, 'Toutes catégories');
  }

  function reviewFiltered() {
    const q = (elReviewSearch && elReviewSearch.value || '').toLowerCase().trim();
    const src = elReviewSource ? elReviewSource.value : '';
    const cat = elReviewCategory ? elReviewCategory.value : '';
    const badge = elReviewBadge ? elReviewBadge.value : '';
    const lang = elReviewLang ? elReviewLang.value : '';
    const days = elReviewDate ? (parseInt(elReviewDate.value, 10) || 0) : 0;
    const now = Date.now();
    return reviewData.stories.filter(function (s) {
      if (q) {
        const hay = [s.title || ''].concat(Object.keys(s.titles || {}).map(function (l) { return s.titles[l] || ''; })).join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      if (src && s.source !== src) return false;
      if (cat && s.category !== cat) return false;
      if (badge === 'ok') { if (s.badges && s.badges.length) return false; }
      else if (badge === 'bad') { if (!s.badges || !s.badges.length) return false; }
      else if (badge && (!s.badges || s.badges.indexOf(badge) === -1)) return false;
      if (lang && (s.langs || []).indexOf(lang) === -1) return false;
      if (days) {
        const t = Date.parse(s.date);
        if (!isFinite(t) || now - t > days * 86400000) return false;
      }
      return true;
    });
  }

  function cardForStory(s) {
    return CARD_BY_PILLAR[(s && s.pillar) || 'maroc'] || CARD_BY_PILLAR.maroc;
  }

  function renderReview() {
    if (!elReviewList) return;
    const list = reviewFiltered();
    const all = reviewData.stories;
    const sm = reviewData.summary || {};
    if (elReviewSummary) {
      elReviewSummary.innerHTML =
        '<span class="review-chip">' + all.length + ' histoires</span>' +
        '<span class="review-chip review-chip--warn">' + (sm.flagged || 0) + ' avec problème</span>' +
        '<span class="review-chip">manquante ' + (sm.manquante || 0) + '</span>' +
        '<span class="review-chip">placeholder ' + (sm.placeholder || 0) + '</span>' +
        '<span class="review-chip">miniature ' + (sm['miniature-recherche'] || 0) + '</span>' +
        '<span class="review-chip">doublon ' + (sm.doublon || 0) + '</span>' +
        '<span class="review-chip">non vérifiée ' + (sm['non-verifiee'] || 0) + '</span>' +
        '<span class="review-chip">peu probable ' + (sm['peu-probable'] || 0) + '</span>';
    }
    if (!list.length) {
      elReviewList.innerHTML = '<div class="review-empty">Aucune histoire ne correspond aux filtres.</div>';
      return;
    }
    elReviewList.innerHTML = list.map(function (s) {
      const card = cardForStory(s);
      const img = s.image || card;
      const badges = (s.badges || []).map(function (b) {
        return '<span class="review-badge review-badge--' + esc(b) + '">' + esc(BADGE_LABEL[b] || b) + '</span>';
      }).join('');
      const links = ['fr', 'en', 'ar'].filter(function (l) { return s.slugs && s.slugs[l]; }).map(function (l) {
        return '<a class="review-lang" href="article.html?slug=' + esc(s.slugs[l]) + '&lang=' + l + '" target="_blank" rel="noopener">' + l.toUpperCase() + '</a>';
      }).join(' ');
      const date = String(s.date || '').slice(0, 10);
      return '<div class="review-row' + ((s.badges && s.badges.length) ? ' has-issue' : '') + '" data-key="' + esc(s.key) + '">' +
        '<div class="review-thumb"><img src="' + esc(img) + '" alt="" loading="lazy" onerror="this.onerror=null;this.src=\'' + card + '\'"></div>' +
        '<div class="review-main">' +
          '<div class="review-title"><a href="' + esc(s.sourceUrl || '#') + '" target="_blank" rel="noopener nofollow">' + esc(s.title || '(sans titre)') + '</a></div>' +
          '<div class="review-meta">' + esc(s.source || 'source ?') + ' · ' + esc(date) + ' · ' + esc(s.category || '—') + ' · ' + (s.langs || []).join('/').toUpperCase() + ' ' + links + '</div>' +
          '<div class="review-badges">' + (badges || '<span class="review-badge review-badge--ok">image OK</span>') + '</div>' +
        '</div>' +
        '<div class="review-actions">' +
          '<button class="btn btn-secondary btn-sm" data-act="candidates" type="button">Réparer l’image</button>' +
          '<button class="btn btn-danger btn-sm" data-act="delete" type="button">Supprimer</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  if (elReviewSearch) elReviewSearch.addEventListener('input', renderReview);
  [elReviewSource, elReviewCategory, elReviewBadge, elReviewLang, elReviewDate].forEach(function (el) {
    if (el) el.addEventListener('change', renderReview);
  });
  const elReviewRefresh = document.getElementById('reviewRefresh');
  if (elReviewRefresh) elReviewRefresh.addEventListener('click', loadReview);

  const elReviewRepairAll = document.getElementById('reviewRepairAll');
  if (elReviewRepairAll) {
    elReviewRepairAll.addEventListener('click', async function () {
      const keys = reviewFiltered().filter(function (s) { return s.badges && s.badges.length; }).map(function (s) { return s.key; });
      if (!keys.length) { reviewStatus('Aucune histoire avec problème dans le filtre courant.', false); return; }
      if (!confirm('Mettre en file la réparation d’image pour ' + keys.length + ' histoire(s) ?\nTraitement : 1 histoire par minute (cron).')) return;
      elReviewRepairAll.disabled = true;
      reviewStatus('Mise en file…', true);
      try {
        const j = await apiPost('/api/admin/review/repair-all', { keys: keys });
        reviewStatus(j.queued + ' histoire(s) en file de réparation — 1 par minute.', true);
        loadReview();
      } catch (e) {
        if (!e.auth) reviewStatus('Échec : ' + e.message, false);
      } finally {
        elReviewRepairAll.disabled = false;
      }
    });
  }

  if (elReviewList) {
    elReviewList.addEventListener('click', async function (e) {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const row = btn.closest('.review-row');
      const key = row && row.getAttribute('data-key');
      if (!key) return;
      const story = reviewData.stories.find(function (s) { return s.key === key; });
      const act = btn.getAttribute('data-act');
      if (act === 'delete') {
        const langs = (story && story.langs && story.langs.length) || 1;
        if (!confirm('Supprimer cette histoire et ses ' + langs + ' langue(s) ?\nAction irréversible (toutes les langues, un seul commit).')) return;
        btn.disabled = true;
        reviewStatus('Suppression…', true);
        try {
          const j = await apiPost('/api/admin/review/delete', { key: key });
          reviewStatus('Supprimé : ' + j.deleted + ' fichier(s).', true);
          if (elReviewCandidates) elReviewCandidates.hidden = true;
          loadReview();
        } catch (err) {
          if (!err.auth) reviewStatus('Échec suppression : ' + err.message, false);
          btn.disabled = false;
        }
      }
      if (act === 'candidates') openCandidates(key);
    });
  }

  async function openCandidates(key) {
    if (!elReviewCandidates) return;
    reviewCandKey = key;
    const story = reviewData.stories.find(function (s) { return s.key === key; });
    elReviewCandidates.hidden = false;
    elReviewCandidates.innerHTML = '<div class="review-cand-head"><strong>Recherche d’images pour : ' + esc((story && story.title) || key) + '</strong><button class="btn btn-secondary btn-sm" id="reviewCandClose" type="button">Fermer</button></div><div class="panel-line panel-muted">Recherche en cours (page source, même sujet, Wikipédia, moteurs + vision)…</div>';
    const closeBtn = document.getElementById('reviewCandClose');
    if (closeBtn) closeBtn.addEventListener('click', function () { elReviewCandidates.hidden = true; });
    try {
      const j = await apiPost('/api/admin/review/candidates', { key: key });
      if (reviewCandKey !== key) return;
      const card = j.card || cardForStory(story);
      const cands = j.candidates || [];
      let html = '<div class="review-cand-head"><strong>Images candidates — ' + esc((story && story.title) || key) + '</strong><button class="btn btn-secondary btn-sm" id="reviewCandClose" type="button">Fermer</button></div>';
      if (!cands.length) {
        html += '<div class="panel-line panel-muted">Aucune photo pertinente et propre trouvée. Tu peux appliquer le visuel de marque Scoop212.</div>';
      } else {
        html += '<div class="review-cand-grid">' + cands.map(function (c, i) {
          return '<div class="review-cand">' +
            '<img src="' + esc(c.url) + '" alt="" loading="lazy" onerror="this.onerror=null;this.src=\'' + card + '\'">' +
            '<div class="review-cand-meta">' + esc(c.width + '×' + c.height) + ' · pertinence <strong>' + esc(c.subject) + '/100</strong></div>' +
            '<button class="btn btn-primary btn-sm" data-cand="' + i + '" type="button">Appliquer</button>' +
          '</div>';
        }).join('') + '</div>';
      }
      html += '<div class="review-cand-foot"><button class="btn btn-secondary btn-sm" id="reviewCandCard" type="button">Appliquer le visuel Scoop212</button></div>';
      elReviewCandidates.innerHTML = html;
      const closeBtn2 = document.getElementById('reviewCandClose');
      if (closeBtn2) closeBtn2.addEventListener('click', function () { elReviewCandidates.hidden = true; });
      elReviewCandidates.querySelectorAll('button[data-cand]').forEach(function (b) {
        b.addEventListener('click', async function () {
          const c = cands[parseInt(b.getAttribute('data-cand'), 10)];
          if (!c) return;
          await applyCandidate(key, c.url, story && (story.sourceTitle || story.source) || '');
        });
      });
      const cardBtn = document.getElementById('reviewCandCard');
      if (cardBtn) cardBtn.addEventListener('click', function () { applyCandidate(key, card, ''); });
    } catch (err) {
      if (err && err.auth) return;
      if (reviewCandKey !== key) return;
      elReviewCandidates.innerHTML = '<div class="review-cand-head"><strong>Erreur</strong><button class="btn btn-secondary btn-sm" id="reviewCandClose" type="button">Fermer</button></div><div class="panel-line panel-err">' + esc(err.message) + '</div>';
      const cb = document.getElementById('reviewCandClose');
      if (cb) cb.addEventListener('click', function () { elReviewCandidates.hidden = true; });
    }
  }

  async function applyCandidate(key, url, credit) {
    reviewStatus('Application de l’image (copie dans le repo)…', true);
    try {
      const j = await apiPost('/api/admin/review/apply', { key: key, url: url, credit: credit });
      reviewStatus('Image appliquée aux ' + j.posts + ' langue(s).', true);
      if (elReviewCandidates) elReviewCandidates.hidden = true;
      loadReview();
    } catch (e) {
      if (!e.auth) reviewStatus('Échec : ' + e.message, false);
    }
  }

  /* ---------- Sources ---------- */
  const sourceState = { feeds: [], rules: { blockKeywords: [], intlAllow: [] } };
  const elSourcesFeeds = document.getElementById('sourcesFeedsBody');
  const elSourcesBlock = document.getElementById('sourcesBlock');
  const elSourcesIntl = document.getElementById('sourcesIntl');
  const elSourcesStatus = document.getElementById('sourcesStatus');
  const elSrcAdd = document.getElementById('srcAdd');

  function sourcesStatus(msg, ok) {
    if (!elSourcesStatus) return;
    elSourcesStatus.textContent = msg || '';
    elSourcesStatus.className = msg ? (ok ? 'admin-ok' : 'admin-err') : '';
  }

  async function loadSources() {
    if (!elSourcesFeeds) return;
    sourcesStatus('Chargement des flux…', true);
    try {
      const r = await apiFetch('/api/admin/sources', { headers: apiHeaders() });
      const j = await r.json().catch(function () { return {}; });
      if (!r.ok || !j.ok) throw new Error(j.error || ('HTTP ' + r.status));
      sourceState.feeds = j.feeds || [];
      sourceState.rules = j.rules || { blockKeywords: [], intlAllow: [] };
      renderSources();
      sourcesStatus('', true);
    } catch (e) {
      if (e && e.auth) return;
      sourcesStatus('Sources indisponibles : ' + e.message, false);
    }
  }

  function renderSources() {
    if (elSourcesFeeds) {
      elSourcesFeeds.innerHTML = sourceState.feeds.map(function (f, i) {
        const lang = f.lang || 'fr';
        const pillar = f.pillar || 'intl';
        const opts = ['fr', 'en', 'ar'].map(function (l) { return '<option value="' + l + '"' + (l === lang ? ' selected' : '') + '>' + l.toUpperCase() + '</option>'; }).join('');
        const pOpts = ['maroc', 'football', 'economie', 'afrique', 'intl'].map(function (p) { return '<option value="' + p + '"' + (p === pillar ? ' selected' : '') + '>' + p + '</option>'; }).join('');
        return '<tr data-idx="' + i + '">' +
          '<td><input type="checkbox" class="src-enabled"' + (f.enabled !== false ? ' checked' : '') + '></td>' +
          '<td><input type="text" class="src-name" value="' + esc(f.name || '') + '"></td>' +
          '<td><input type="text" class="src-url" value="' + esc(f.url || '') + '"></td>' +
          '<td><select class="src-lang">' + opts + '</select></td>' +
          '<td><select class="src-pillar">' + pOpts + '</select></td>' +
          '<td><input type="number" class="src-prio" min="1" max="10" value="' + esc(f.priority || 5) + '"></td>' +
          '<td><button class="btn btn-danger btn-sm src-del" type="button">Retirer</button></td>' +
        '</tr>';
      }).join('');
    }
    if (elSourcesBlock) elSourcesBlock.value = (sourceState.rules.blockKeywords || []).join('\n');
    if (elSourcesIntl) elSourcesIntl.value = (sourceState.rules.intlAllow || []).join('\n');
  }

  function collectSourcesFromDom() {
    const rows = elSourcesFeeds ? elSourcesFeeds.querySelectorAll('tr[data-idx]') : [];
    const feeds = [];
    rows.forEach(function (tr) {
      const idx = parseInt(tr.getAttribute('data-idx'), 10);
      const orig = sourceState.feeds[idx] || {};
      const feed = Object.assign({}, orig, {
        name: (tr.querySelector('.src-name').value || '').trim(),
        url: (tr.querySelector('.src-url').value || '').trim(),
        lang: tr.querySelector('.src-lang').value,
        pillar: tr.querySelector('.src-pillar').value,
        priority: parseInt(tr.querySelector('.src-prio').value, 10) || 5,
        enabled: tr.querySelector('.src-enabled').checked
      });
      if (feed.name && /^https?:\/\//i.test(feed.url)) feeds.push(feed);
    });
    const lines = function (ta) {
      return (ta && ta.value || '').split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean);
    };
    return {
      feeds: feeds,
      rules: { version: 1, blockKeywords: lines(elSourcesBlock), intlAllow: lines(elSourcesIntl) }
    };
  }

  if (elSourcesFeeds) {
    elSourcesFeeds.addEventListener('click', function (e) {
      const btn = e.target.closest('.src-del');
      if (!btn) return;
      const tr = btn.closest('tr[data-idx]');
      const idx = parseInt(tr.getAttribute('data-idx'), 10);
      const name = (tr.querySelector('.src-name').value || '').trim();
      if (!confirm('Retirer le flux « ' + (name || 'sans nom') + ' » ?\nIl sera supprimé à l’enregistrement.')) return;
      const data = collectSourcesFromDom();
      data.feeds = data.feeds.filter(function (f, i) { return i !== idx; });
      sourceState.feeds = data.feeds;
      sourceState.rules = data.rules;
      renderSources();
    });
  }

  if (elSrcAdd) {
    elSrcAdd.addEventListener('click', function () {
      const name = (document.getElementById('srcNewName').value || '').trim();
      const url = (document.getElementById('srcNewUrl').value || '').trim();
      if (!name || !/^https?:\/\//i.test(url)) { sourcesStatus('Nom + URL http(s) requis.', false); return; }
      const data = collectSourcesFromDom();
      data.feeds.push({
        name: name,
        url: url,
        lang: document.getElementById('srcNewLang').value,
        pillar: document.getElementById('srcNewPillar').value,
        priority: 5,
        enabled: true
      });
      sourceState.feeds = data.feeds;
      sourceState.rules = data.rules;
      document.getElementById('srcNewName').value = '';
      document.getElementById('srcNewUrl').value = '';
      renderSources();
      sourcesStatus('Flux ajouté — clique Enregistrer.', true);
    });
  }

  const elSourcesRefresh = document.getElementById('sourcesRefresh');
  if (elSourcesRefresh) elSourcesRefresh.addEventListener('click', loadSources);
  const elSourcesSave = document.getElementById('sourcesSave');
  if (elSourcesSave) {
    elSourcesSave.addEventListener('click', async function () {
      const payload = collectSourcesFromDom();
      if (!payload.feeds.length) { sourcesStatus('Aucun flux valide.', false); return; }
      elSourcesSave.disabled = true;
      sourcesStatus('Enregistrement…', true);
      try {
        const j = await apiPost('/api/admin/sources', payload);
        sourcesStatus('Sources & règles enregistrées (' + payload.feeds.length + ' flux).', true);
        loadSources();
      } catch (e) {
        if (!e.auth) sourcesStatus('Échec : ' + e.message, false);
      } finally {
        elSourcesSave.disabled = false;
      }
    });
  }

  /* ---------- boot ---------- */
  (async function checkSession() {
    try {
      const r = await fetch('/api/admin/session', { credentials: 'same-origin', cache: 'no-store' });
      const j = await r.json().catch(function () { return {}; });
      if (j.authenticated) {
        authed = true;
        loadAll();
        return;
      }
      showLogin(j.configured === false ? 'ADMIN_PASSWORD manquant dans les secrets Cloudflare du Worker.' : '');
    } catch (e) {
      showLogin('Serveur indisponible : ' + e.message);
    }
  })();
})();
