/* ===== Scoop212 — ADMIN PANEL ===== */
(function () {
  'use strict';

  const REPO = 'aimanelahroussi-wq/lefil-site';
  const API = 'https://api.github.com/repos/' + REPO + '/contents';
  const INDEX_PATH = 'data/posts.json';
  const POSTS_DIR = 'data/posts';

  /* ---------- state ---------- */
  let token = sessionStorage.getItem('lefil-admin-token') || '';
  let posts = []; // array of { path, sha, ...parsed }

  /* ---------- DOM ---------- */
  const elLogin = document.getElementById('adminLogin');
  const elApp = document.getElementById('adminApp');
  const elToken = document.getElementById('adminToken');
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

  function apiHeaders() {
    return {
      'Authorization': 'token ' + token,
      'Accept': 'application/vnd.github+json',
      'User-Agent': 'lefil-admin'
    };
  }

  async function ghGet(path) {
    const r = await fetch(API + '/' + path, { headers: apiHeaders() });
    if (r.status === 401) throw new Error('Token invalide ou expiré');
    if (!r.ok) throw new Error('GitHub ' + r.status + ' : ' + (await r.text()).slice(0, 200));
    return r.json();
  }

  async function ghPut(path, content, message) {
    let sha = null;
    const head = await fetch(API + '/' + path, { headers: apiHeaders() });
    if (head.ok) {
      const j = await head.json();
      sha = j.sha || null;
    } else if (head.status === 401) {
      throw new Error('Token invalide ou expiré');
    }
    const body = {
      message: message,
      content: b64enc(content)
    };
    if (sha) body.sha = sha;
    const r = await fetch(API + '/' + path, {
      method: 'PUT',
      headers: apiHeaders(),
      body: JSON.stringify(body)
    });
    if (r.status === 401) throw new Error('Token invalide ou expiré');
    if (!r.ok) throw new Error('GitHub ' + r.status + ' : ' + (await r.text()).slice(0, 200));
    return r.json();
  }

  async function ghDel(path, sha, message) {
    const r = await fetch(API + '/' + path, {
      method: 'DELETE',
      headers: apiHeaders(),
      body: JSON.stringify({ message: message, sha: sha })
    });
    if (r.status === 401) throw new Error('Token invalide ou expiré');
    if (!r.ok) throw new Error('GitHub ' + r.status + ' : ' + (await r.text()).slice(0, 200));
    return r.json();
  }

  /* ---------- auth ---------- */
  elLoginBtn.addEventListener('click', function () {
    const t = elToken.value.trim();
    if (!t) return;
    token = t;
    sessionStorage.setItem('lefil-admin-token', token);
    loadAll();
  });

  elLogout.addEventListener('click', function (e) {
    e.preventDefault();
    token = '';
    sessionStorage.removeItem('lefil-admin-token');
    elApp.hidden = true;
    elLogin.hidden = false;
    posts = [];
    elBody.innerHTML = '';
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
      const on = control.requireApproval !== false;
      elCtrlApproval.textContent = on ? 'Approbation Telegram : activée' : 'Approbation Telegram : désactivée';
      elCtrlApproval.className = on ? 'btn btn-primary' : 'btn btn-secondary';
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
        const r = await fetch('api/telegram/chats', { headers: { 'Authorization': 'Bearer ' + token } });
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
    elCtrlApproval.addEventListener('click', async function () {
      try {
        const next = control.requireApproval === false; // était désactivée -> activer
        await writeControl({ requireApproval: next }, next ? 'admin: approbation activée' : 'admin: approbation désactivée (publication directe)');
        status(next ? 'Approbation activée — les nouveaux articles passeront par Telegram' : 'Approbation désactivée — publication directe', 'ok');
        loadPanel();
      } catch (e) {
        status(e.message, 'err');
      }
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
      const index = await ghGet(INDEX_PATH);
      const raw = b64dec(index.content);
      const data = JSON.parse(raw);
      const list = Array.isArray(data) ? data : (data.posts || []);
      posts = list.map(function (p) {
        return { path: POSTS_DIR + '/' + p.slug + '.json', sha: null, data: p };
      });
      renderList();
      status((posts.length) + ' article(s) chargé(s)', 'ok');
    } catch (e) {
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

  /* ---------- boot ---------- */
  if (token) {
    loadAll();
  } else {
    elLogin.hidden = false;
    elApp.hidden = true;
  }
})();
