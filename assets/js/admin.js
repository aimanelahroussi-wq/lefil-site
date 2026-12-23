/* ===== LE FIL — ADMIN PANEL ===== */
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
    const r = await fetch(API + '/' + path, {
      method: 'PUT',
      headers: apiHeaders(),
      body: JSON.stringify({
        message: message,
        content: b64enc(content)
      })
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

  /* ---------- load ---------- */
  async function loadAll() {
    elLogin.hidden = true;
    elApp.hidden = false;
    status('Chargement…', '');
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
