/* Giao diện Bento (máy tính) + bản điện thoại. Logic dữ liệu ở schema/model/query/store/ai.
 * Điều hướng bằng #hash: #home, #<loại>, #kham-pha, #xep-hang, #yeu-cau, #toi, #<id review>. */
{
  const A = window.ReviewApp, S = A.schema, Q = A.query, M = A.model;
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => /^https:\/\//i.test(u || '') ? u : '';
  const imgSrc = (u) => /^(https?:\/\/|data:image\/|\/_blob\/|blob:)/i.test(u || '') ? u : '';
  const TYPES = S.typeKeys();
  const tLabel = (k) => (S.getType(k) || {}).label || '';
  const tShort = (k) => { const t = S.getType(k); return t ? (t.short || t.label) : ''; };
  const PAGE = 24;
  const navHash = (k) => k === 'quan-an' ? 'mon-an' : k;
  const PLATFORMS = ['PC', 'PlayStation', 'Xbox', 'Switch', 'Mobile'];

  const state = { view: 'home', type: null, q: '', min: '', sort: '', facets: {}, tags: [], page: 1, homeSort: 'newest', dailyType: '', rankType: '', homeRankType: '', detailId: null, editing: null, daily: null, settings: { area: 'Hà Nội', platforms: [] }, geo: null, reqType: 'quan-an' };
  let reqs = [];
  const caps = { db: null, assets: null, sample: null, user: null, canEdit: true };

  // ---------- lưu trữ ----------
  let repo = A.store.createRepo(A.store.localAdapter());
  let unsub = repo.onChange(render);
  try { state.settings = Object.assign(state.settings, JSON.parse(localStorage.getItem('reviewapp.settings') || '{}')); } catch (e) {}
  let storeNote = 'Dữ liệu đang lưu trên máy này.';

  // ---------- bản GitHub Pages: đọc file JSON trong repo, yêu cầu gửi qua GitHub Issues ----------
  const CFG = window.REVIEW_CFG || {};
  const STATIC = !window.claude && /^https?:$/.test(location.protocol) && !!CFG.repo;
  const ghIssue = (title, body, label) => 'https://github.com/' + CFG.repo + '/issues/new?' + new URLSearchParams({ title, body, labels: label }).toString();
  // Khoá GitHub (fine-grained, chỉ quyền Issues của repo này) lưu trong trình duyệt máy này, để gửi yêu cầu ngay trên web.
  const ghToken = () => { try { return localStorage.getItem('reviewapp.ghToken') || ''; } catch (e) { return ''; } };
  const ghHeaders = () => Object.assign({ Accept: 'application/vnd.github+json' }, ghToken() ? { Authorization: 'Bearer ' + ghToken() } : {});
  async function ghCreateIssue(title, body, label) {
    const r = await fetch('https://api.github.com/repos/' + CFG.repo + '/issues', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, ghHeaders()), body: JSON.stringify({ title, body, labels: [label] }) });
    if (r.status === 401) { try { localStorage.removeItem('reviewapp.ghToken'); } catch (e) {} throw new Error('Khoá GitHub hết hạn hoặc sai, vào trang Tôi để nhập lại.'); }
    if (r.status === 403 || r.status === 404) throw new Error('Khoá GitHub chưa có quyền Issues cho repo này.');
    if (!r.ok) throw new Error('GitHub báo lỗi ' + r.status + '.');
    return r.json();
  }
  const getJSON = (u) => fetch(u + (u.includes('?') ? '&' : '?') + 't=' + Date.now(), { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  if (STATIC) {
    caps.canEdit = false; caps.static = true;
    repo.stop(); unsub();
    repo = A.store.createRepo(A.store.staticAdapter('data/reviews.json'));
    unsub = repo.onChange((items, meta) => { storeNote = meta.error ? 'Không tải được dữ liệu, thử tải lại trang.' : 'Review do Claude tổng hợp, lưu trong repo GitHub ' + CFG.repo + '.'; render(); });
    getJSON('data/daily.json').then((d) => { state.daily = d; render(); }).catch(() => {});
    getJSON('data/menus.json').then((m) => { state.menus = m; render(); }).catch(() => {});
    getJSON('data/settings.json').then((s) => { state.serverSettings = s; if (!localStorage.getItem('reviewapp.settings')) state.settings = Object.assign(state.settings, s); render(); }).catch(() => {});
    loadIssues();
  }
  function loadIssues() {
    if (!STATIC) return;
    fetch('https://api.github.com/repos/' + CFG.repo + '/issues?labels=yeu-cau&state=all&per_page=30&t=' + Date.now(), { headers: ghHeaders(), cache: 'no-store' })
      .then((r) => r.ok ? r.json() : []).then((list) => {
        reqs = (list || []).filter((i) => !i.pull_request).map((i) => {
          const b = i.body || '', f = (k) => (b.match(new RegExp('^' + k + ':\\s*(.+)$', 'mi')) || [])[1];
          const labels = (i.labels || []).map((l) => l.name);
          const status = i.state === 'open' ? 'pending' : labels.includes('khong-tim-duoc') ? 'failed' : 'done';
          return { id: String(i.number), url: i.html_url, type: f('type') || 'quan-an', name: f('name') || i.title, status, reviewId: (f('reviewId') || '').trim(), message: f('message') };
        });
        render();
      }).catch(() => {});
  }

  // ---------- "Đã thử": ẩn gợi ý 7 ngày; lưu trên máy + GitHub Issue nhãn da-thu để lịch tự động bỏ qua ----------
  const WEEK = 7 * 864e5;
  let tried = {};
  try { tried = JSON.parse(localStorage.getItem('reviewapp.tried') || '{}'); } catch (e) {}
  const saveTried = () => { try { localStorage.setItem('reviewapp.tried', JSON.stringify(tried)); } catch (e) {} };
  const tkey = (type, title, id) => id ? id : S.canonType(type) + ':' + Q.slug(title || '');
  const isTried = (type, title, id) => [tkey(type, title, id), tkey(type, title)].some((k) => tried[k] && Date.now() - tried[k].at < WEEK);
  function loadTried() {
    if (!STATIC) return;
    fetch('https://api.github.com/repos/' + CFG.repo + '/issues?labels=da-thu&state=all&per_page=100&since=' + new Date(Date.now() - WEEK).toISOString() + '&t=' + Date.now(), { headers: ghHeaders(), cache: 'no-store' })
      .then((r) => r.ok ? r.json() : null).then((list) => {
        if (!Array.isArray(list)) return;
        list.forEach((i) => {
          const b = i.body || '', f = (k) => ((b.match(new RegExp('^' + k + ':\\s*(.+)$', 'mi')) || [])[1] || '').trim();
          const at = Date.parse(i.created_at); if (Date.now() - at >= WEEK) return;
          const k = tkey(f('type'), f('name'), f('reviewId'));
          if (!tried[k] || tried[k].at <= at) tried[k] = { at, issue: i.number, title: f('name'), type: f('type') };
        });
        saveTried(); render();
      }).catch(() => {});
  }
  async function toggleTried(type, title, id) {
    const k = tkey(type, title, id), on = !isTried(type, title, id);
    if (on) {
      tried[k] = { at: Date.now(), title, type }; saveTried(); render();
      if (STATIC && ghToken()) {
        try {
          const iss = await ghCreateIssue('Đã thử: ' + title, ['type: ' + S.canonType(type), 'name: ' + title, id ? 'reviewId: ' + id : ''].filter(Boolean).join('\n') + '\n\nKhông gợi ý / tổng hợp lại mục này trong 7 ngày.\n_Gửi từ web Review lang thang._', 'da-thu');
          tried[k].issue = iss.number; saveTried();
          fetch('https://api.github.com/repos/' + CFG.repo + '/issues/' + iss.number, { method: 'PATCH', headers: Object.assign({ 'Content-Type': 'application/json' }, ghHeaders()), body: JSON.stringify({ state: 'closed', state_reason: 'completed' }) }).catch(() => {});
          toast('Đã đánh dấu đã thử. Claude sẽ không gợi ý lại trong 7 ngày.');
        } catch (err) { toast(err.message); }
      } else if (STATIC) { delete tried[k]; saveTried(); render(); askToken(() => toggleTried(type, title, id)); }
      else toast('Đã đánh dấu đã thử.');
    } else {
      const iss = tried[k] && tried[k].issue; delete tried[k]; delete tried[tkey(type, title)]; saveTried(); render();
      if (STATIC && ghToken() && iss) fetch('https://api.github.com/repos/' + CFG.repo + '/issues/' + iss + '/labels/da-thu', { method: 'DELETE', headers: ghHeaders() }).catch(() => {});
      toast('Đã bỏ đánh dấu.');
    }
  }
  const triedBtn = (type, title, id, cls) => { const on = isTried(type, title, id); return `<button type="button" class="btn tried-btn${on ? ' on' : ''}${cls ? ' ' + cls : ''}" aria-pressed="${on}" data-tried="${esc(S.canonType(type))}" data-tname="${esc(title)}" data-tid="${esc(id || '')}">${on ? '✓ Đã thử' : 'Đánh dấu đã thử'}</button>`; };
  if (STATIC) loadTried();

  (async () => {
    if (STATIC || !window.claude || !claude.use) return;
    const [db, assets, sample, user] = await Promise.all(['db', 'assets', 'sample', 'user'].map((n) => claude.use(n).catch(() => null)));
    Object.assign(caps, { db, assets, sample, user });
    if (user) { try { if (await user.can('data.write') === false) caps.canEdit = false; } catch (e) {} }
    $('#aiBox').hidden = !sample;
    if (db) {
      const local = repo.all();
      repo.stop(); unsub();
      repo = A.store.createRepo(A.store.dbAdapter(db, 'reviews'));
      const timer = setTimeout(() => { storeNote = 'Kho cloud chưa phản hồi, dữ liệu có thể chưa mới.'; render(); }, 10000);
      unsub = repo.onChange((items, meta) => {
        if (!meta.fromCache || meta.error) clearTimeout(timer);
        storeNote = meta.error ? 'Không kết nối được kho cloud.' : 'Dữ liệu lưu trên cloud, máy nào mở cũng thấy.';
        render();
      });
      repo.start();
      if (local.length) setTimeout(() => local.forEach((r) => { if (!repo.get(r.id)) repo.save(r).catch(() => {}); }), 4000);
      db.collection('daily').orderBy('date', 'desc').limit(1).onSnapshot((snap) => { state.daily = snap.docs[0] ? snap.docs[0].data() : null; render(); }, () => {});
      db.collection('requests').orderBy('createdAt', 'desc').limit(30).onSnapshot((snap) => { reqs = snap.docs.map((d) => Object.assign({ id: d.id }, d.data())); render(); }, () => {});
      db.doc('settings/main').get().then((s) => { if (s.exists) { state.settings = Object.assign(state.settings, s.data()); render(); } }).catch(() => {});
    }
    render();
  })();
  if (!window.claude) $('#aiBox').hidden = true;

  function saveSettings(msg) {
    try { localStorage.setItem('reviewapp.settings', JSON.stringify(state.settings)); } catch (e) {}
    if (STATIC) { $('#syncWrap') && ($('#syncWrap').hidden = !settingsDiffer()); if (msg) toast(msg); return; }
    if (caps.db) caps.db.doc('settings/main').set(Object.assign({}, state.settings)).catch(() => {});
    if (msg) toast(msg);
  }

  // ---------- vị trí: GPS nếu được (hosting riêng), không thì khu vực đã chọn, mặc định Hà Nội ----------
  try {
    navigator.geolocation && navigator.geolocation.getCurrentPosition((p) => {
      state.geo = { lat: +p.coords.latitude.toFixed(4), lng: +p.coords.longitude.toFixed(4) }; render();
      reverseGeo(state.geo);
    }, () => {}, { timeout: 8000, maximumAge: 600000 });
  } catch (e) {}
  // Đổi toạ độ ra tên tỉnh/thành (OpenStreetMap), nhớ 1 ngày để không gọi nhiều.
  function reverseGeo(g) {
    try {
      const c = JSON.parse(localStorage.getItem('reviewapp.geoname') || 'null');
      if (c && Math.abs(c.lat - g.lat) < 0.05 && Math.abs(c.lng - g.lng) < 0.05 && Date.now() - c.t < 864e5) return applyGeoName(c.name);
    } catch (e) {}
    fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&accept-language=vi&lat=' + g.lat + '&lon=' + g.lng)
      .then((r) => r.ok ? r.json() : null).then((j) => {
        const a = j && j.address; if (!a) return;
        const name = (a.city || a.state || a.province || a.town || '').replace(/^(Thành phố|Tỉnh)\s+/i, '').trim(); if (!name) return;
        try { localStorage.setItem('reviewapp.geoname', JSON.stringify({ lat: g.lat, lng: g.lng, name, t: Date.now() })); } catch (e) {}
        applyGeoName(name);
      }).catch(() => {});
  }
  function applyGeoName(name) {
    state.geoName = name;
    const cur = state.settings.area || 'Hà Nội';
    if (!state.settings.areaManual && Q.fold(cur) !== Q.fold(name)) { state.settings.area = name; saveSettings(); }
    render();
  }
  function settingsDiffer() {
    const s = state.serverSettings; if (!s) return false;
    return Q.fold(s.area || 'Hà Nội') !== Q.fold(area()) || JSON.stringify((s.platforms || []).slice().sort()) !== JSON.stringify((state.settings.platforms || []).slice().sort());
  }
  const area = () => state.settings.area || 'Hà Nội';
  const mapsLink = (q) => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
  const nearLink = (dish) => state.geo ? 'https://www.google.com/maps/search/' + encodeURIComponent(dish) + '/@' + state.geo.lat + ',' + state.geo.lng + ',15z' : mapsLink(dish + ' ' + area());
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

  // ---------- điều hướng ----------
  $('#tabs').innerHTML = TYPES.map((k) => `<a href="#${navHash(k)}" data-tab="${k}">${esc(tShort(k))}</a>`).join('') + '<a href="#xep-hang" data-tab="rank">Xếp hạng</a>';
  $('#footCats').textContent = TYPES.map(tShort).join(' · ');
  $('#fSort').innerHTML = '<option value="">Mặc định</option>' + Object.entries(Q.SORTS).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('');
  const VIEWS = { home: 'vHome', cat: 'vCat', dish: 'vDish', rank: 'vRank', detail: 'vDetail', req: 'vReq', me: 'vMe' };
  function route() {
    const h = location.hash.slice(1);
    let v = 'home';
    if (S.getType(h) || h === 'kham-pha') {
      const type = h === 'kham-pha' ? null : S.canonType(h);
      if (type !== state.type || state.view !== 'cat') Object.assign(state, { type, min: '', sort: '', facets: {}, tags: [], page: 1 });
      v = 'cat';
    } else if (/^mon-[a-z0-9-]+$/.test(h)) { v = 'dish'; state.dish = h.slice(4); }
    else if (h === 'xep-hang') v = 'rank';
    else if (h === 'yeu-cau') v = 'req';
    else if (h === 'toi') v = 'me';
    else if (/^r[a-z0-9]+$/i.test(h)) { v = 'detail'; state.detailId = h; }
    if (v !== state.view) scrollTo(0, 0);
    state.view = v;
    render();
  }
  window.addEventListener('hashchange', route);

  // ---------- mảnh giao diện dùng chung ----------
  const initials = (t) => esc(String(t || '?').trim().charAt(0).toUpperCase());
  function thumb(r) {
    const img = r.images && r.images[0] && imgSrc(r.images[0].src);
    return `<div class="th bg-${esc(r.type)}">${initials(r.title)}${img ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</div>`;
  }
  function subLine(r) {
    const f = r.fields || {};
    const parts = {
      'quan-an': [f.dish, f.area || f.address, f.price ? Number(f.price).toLocaleString('vi-VN') + 'đ' : f.priceRange],
      'tu-nau': [f.course, f.time ? f.time + ' phút' : '', f.difficulty, f.cost ? '~' + Number(f.cost).toLocaleString('vi-VN') + 'đ' : ''],
      game: [f.genre, f.platform], 'phim-rap': [f.format, f.genre, f.status], 'phim-online': [f.format, f.platform, f.year]
    }[r.type] || [];
    return parts.filter(Boolean).join(' · ');
  }
  const scoreTxt = (v) => v == null ? '–' : (Math.round(v * 10) / 10).toFixed(1);
  function card(r, i, opts) {
    opts = opts || {};
    const rank = i + 1;
    const pct = r.overall == null ? 0 : Math.min(100, r.overall / 5 * 100);
    const n = r.ai && r.ai.sources.length;
    return `<a class="card${opts.wide ? ' wide' : ''}${opts.first ? ' first' : ''}" href="#${esc(r.id)}">
      <span class="rk${rank > 3 ? ' lo' : ''}">#${rank}</span>${thumb(r)}
      <div class="cb"><div class="mt">${esc(tShort(r.type).toUpperCase())} · ★ ${scoreTxt(r.overall)}</div>
      <div class="tt">${esc(r.title)}${isTried(r.type, r.title, r.id) ? ' <span class="tried-chip">✓ Đã thử</span>' : ''}</div><div class="bar"><i style="width:${pct}%"></i></div>
      ${opts.addr && r.fields.address ? `<div class="sb addr">📍 ${esc(r.fields.address)}</div>` : ''}<div class="sb">${opts.showType ? esc(tShort(r.type)) + (subLine(r) ? ' · ' : '') : ''}${esc(subLine(r))}${n ? ` <span class="badge">· ${n} nguồn</span>` : ''}</div></div>
      <b class="sc">${scoreTxt(r.overall)}</b></a>`;
  }
  const empty = (msg) => `<div class="empty"><p>${esc(msg)}</p><a class="btn dark" href="#yeu-cau">Yêu cầu một review</a></div>`;
  // Khu vực đã chọn chưa có quán Món ăn nào: báo rõ thay vì im lặng.
  function areaNoteHtml(all, loaded) {
    if (!loaded) return '';
    const a = Q.fold(area());
    const hit = all.some((r) => r.type === 'quan-an' && (Q.fold((r.fields && r.fields.area) || '') === a || Q.fold((r.fields && r.fields.address) || '').indexOf(a) >= 0));
    return hit ? '' : `<p class="muted" style="padding:8px 0">Chưa có quán nào ở ${esc(area())}. Quán ở khu này sẽ được thêm trong lượt quét 5:17 sáng; các quán đang hiện là gợi ý chung của Hà Nội.</p>`;
  }
  const byHot = (list) => Q.search(list, { sort: 'hotDesc' }).items;
  const byRating = (list) => list.filter((r) => r.overall != null).sort((a, b) => b.overall - a.overall || (b.ai ? b.ai.sources.length : 0) - (a.ai ? a.ai.sources.length : 0));
  const typePills = (cur, attr) => `<button type="button" class="pill${!cur ? ' on' : ''}" ${attr}="">Tất cả</button>` + TYPES.map((k) => `<button type="button" class="pill${cur === k ? ' on' : ''}" ${attr}="${k}">${esc(tShort(k))}</button>`).join('');

  // ---------- vẽ ----------
  function render() {
    Object.entries(VIEWS).forEach(([k, id]) => { $('#' + id).hidden = state.view !== k; });
    document.querySelectorAll('[data-tab]').forEach((a) => a.classList.toggle('on', (state.view === 'cat' && a.dataset.tab === state.type) || (state.view === 'dish' && a.dataset.tab === 'quan-an') || (state.view === 'rank' && a.dataset.tab === 'rank')));
    document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === state.view));
    const all = repo.all(), meta = repo.meta();
    if (state.view === 'home') renderHome(all, meta);
    else if (state.view === 'cat') renderCat(all, meta);
    else if (state.view === 'dish') renderDish(all, meta);
    else if (state.view === 'rank') renderRank(all);
    else if (state.view === 'detail') renderDetail(all, meta);
    else if (state.view === 'req') renderReq();
    else if (state.view === 'me') renderMe();
  }

  // Biểu tượng nét cho các ô mục (SVG tự vẽ, không tải ngoài).
  const ICONS = {
    'quan-an': '<path d="M8 30h48a24 24 0 0 1-48 0z"/><path d="M14 54h36"/><path d="M40 4l-8 22M50 8l-12 18"/><path d="M22 22c0-4 4-4 4-8M30 22c0-4 4-4 4-8"/>',
    'tu-nau': '<path d="M10 30h44v12a12 12 0 0 1-12 12H22a12 12 0 0 1-12-12z"/><path d="M6 30h52"/><path d="M24 24h16"/><path d="M28 24v-3h8v3"/><path d="M54 36h6M4 36h6"/><path d="M24 14c0-3 3-3 3-6M34 14c0-3 3-3 3-6"/>',
    game: '<path d="M18 20h28a12 12 0 0 1 12 12v6a10 10 0 0 1-18 6l-2-3H26l-2 3a10 10 0 0 1-18-6v-6a12 12 0 0 1 12-12z"/><path d="M20 28v10M15 33h10"/><circle cx="42" cy="30" r="2.5"/><circle cx="48" cy="36" r="2.5"/>',
    'phim-rap': '<rect x="8" y="24" width="48" height="32" rx="4"/><path d="M8 24l46-12 2 8"/><path d="M20 21l6 -8M34 17l6-8"/><path d="M28 34l12 6-12 6z"/>',
    'phim-online': '<rect x="6" y="12" width="52" height="34" rx="5"/><path d="M22 56h20M32 46v10"/><path d="M27 22l14 7-14 7z"/>',
    req: '<path d="M10 14h44v30H30l-12 10V44h-8z"/><path d="M32 22v14M25 29h14"/>',
    total: '<path d="M10 54h44"/><rect x="14" y="30" width="8" height="20" rx="2"/><rect x="28" y="18" width="8" height="32" rx="2"/><rect x="42" y="38" width="8" height="12" rx="2"/><path d="M14 16l8 4 10-10 8 6 10-6"/>'
  };
  const icon = (k) => `<svg class="cat-ico" viewBox="0 0 64 64" aria-hidden="true">${ICONS[k] || ''}</svg>`;
  // Thực đơn bữa cơm gia đình 3 món (data/menus.json)
  function menuHtml(m) {
    const recipes = repo.all().filter((r) => r.type === 'tu-nau');
    const link = (name) => {
      const r = recipes.find((x) => Q.fold(x.title) === Q.fold(name)) || recipes.find((x) => Q.fold(x.title).includes(Q.fold(name)) || Q.fold(name).includes(Q.fold(x.title)));
      return r ? `<a class="link-g" href="#${esc(r.id)}">${esc(name)}</a>` : `<span>${esc(name)}</span>`;
    };
    const recipe = (d) => {
      const u = safeUrl(d.url) ? d.url : 'https://www.google.com/search?q=' + encodeURIComponent('cách làm ' + d.name);
      return `<a class="rcp" href="${esc(u)}" target="_blank" rel="noopener">${safeUrl(d.url) ? 'Công thức' + (d.source ? ' · ' + esc(d.source) : '') : 'Tìm công thức'} ↗</a>`;
    };
    const meta = [m.time ? '~' + m.time + ' phút' : '', m.cost ? '~' + Number(m.cost).toLocaleString('vi-VN') + 'đ' : '', m.servings ? m.servings + ' người' : ''].filter(Boolean).join(' · ');
    return `<article class="pick menu bg-tu-nau"><h3>${esc(m.title)}</h3>${meta ? `<span class="menu-meta">${esc(meta)}</span>` : ''}
      <ul class="menu-list">${(m.dishes || []).map((d) => `<li><span class="muted">${esc(d.role || '')}</span>${link(d.name)}${recipe(d)}</li>`).join('')}</ul>
      ${m.why ? `<p>${esc(m.why)}</p>` : ''}</article>`;
  }
  const menuItems = () => (state.menus && Array.isArray(state.menus.items) ? state.menus.items : []).slice(0, 20);

  function renderHome(all, meta) {
    const ranked = byRating(all);
    const feat = ranked.find((r) => r.ai && r.ai.sources.length >= 3) || ranked[0] || all[0];
    const featHtml = feat ? `<a class="tile feat span2 row2 bg-${esc(feat.type)}" href="#${esc(feat.id)}">
        ${feat.images[0] && imgSrc(feat.images[0].src) ? `<img src="${esc(imgSrc(feat.images[0].src))}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : `<div class="art" aria-hidden="true">${initials(feat.title)}</div>`}
        <div class="over"><span class="cap" style="color:#8A6A3F">NỔI BẬT · ${esc(tShort(feat.type).toUpperCase())} · ★ ${scoreTxt(feat.overall)}</span><h1>${esc(feat.title)}</h1>
        <span class="muted" style="font-size:13px">${feat.ai ? `Tổng hợp từ ${feat.ai.sources.length} nguồn` : 'Tự viết'}</span></div></a>`
      : `<div class="tile feat span2 row2 bg-quan-an"><div class="over"><h1>Chưa có review nào</h1><a class="btn dark" href="#yeu-cau">Yêu cầu review đầu tiên</a></div></div>`;
    const cats = TYPES.map((k) => {
      const n = k === 'quan-an' ? `${Q.dishes(all).length} món · ${all.filter((r) => r.type === k).length} quán` : `${all.filter((r) => r.type === k).length} bài review`;
      return `<a class="tile catt bg-${k}${TYPES.length % 2 && k === TYPES[TYPES.length - 1] ? ' odd-last' : ''}" href="#${navHash(k)}">${icon(k)}<span class="cap">${n}</span><b>${esc(tShort(k))} →</b></a>`;
    }).join('');
    const top = byHot(all).slice(0, 4).map((r, i) => `<a href="#${esc(r.id)}"><span>${i + 1}. ${esc(r.title)}</span><b>${scoreTxt(r.overall)}</b></a>`).join('') || '<span class="muted">Chưa có điểm.</span>';
    // 5 loại: ô thứ 5 nằm dưới, cùng hàng với Top + tổng số
    $('#homeBento').innerHTML = featHtml + cats +
      `<div class="tile dark span2 top5 hide-m"><span class="cap muted">ĐANG HOT</span>${top}</div>` +
      `<a class="tile pink catt hide-m" href="#yeu-cau">${icon('req')}<span class="cap">Muốn biết về món, quán, game, phim nào?</span><b style="font-size:22px">Yêu cầu review +</b></a>` +
      (TYPES.length >= 5 ? '' : `<div class="tile white catt hide-m">${icon('total')}<span class="cap muted">Tổng số review</span><span class="big-num">${all.length}</span></div>`);

    renderDaily();

    $('#homeRankPills').innerHTML = typePills(state.homeRankType, 'data-hrank');
    const hr = byHot(state.homeRankType ? all.filter((r) => r.type === state.homeRankType) : all).slice(0, 5);
    $('#homeRank').innerHTML = hr.length ? hr.map((r, i) => card(r, i, { showType: true })).join('') : '<p class="muted">Chưa có review có điểm.</p>';

    $('#homeSort').innerHTML = [['newest', 'Mới nhất'], ['hotDesc', 'Đang hot']].map(([k, l]) => `<button type="button" class="pill${state.homeSort === k ? ' on' : ''}" data-hsort="${k}">${l}</button>`).join('');
    const res = Q.search(all, { sort: state.homeSort, pageSize: 8 });
    $('#homeList').innerHTML = !meta.loaded ? '<p class="muted">Đang tải…</p>'
      : res.items.length ? res.items.map((r, i) => card(r, i, { wide: i === 0 || i === 7 })).join('') + (all.length > 8 ? `<a class="tile dark catt wide hide-m" href="#kham-pha" style="grid-column:span 2"><span class="cap muted">CÒN NHIỀU NỮA</span><b style="font-size:30px">Xem tất cả review →</b></a>` : '')
      : empty('Chưa có review nào.');
  }

  // daily/<ngày>: mới = groups.<loại>.items (mỗi nhóm 10 gợi ý); cũ = items[] lẫn loại.
  function dailyGroups(d) {
    const g = {};
    if (d && d.groups && typeof d.groups === 'object') Object.keys(d.groups).forEach((k) => { const v = d.groups[k]; const items = Array.isArray(v) ? v : (v && v.items) || []; if (items.length) { const c = S.canonType(k); g[c] = (g[c] || []).concat(items); } });
    else if (d && Array.isArray(d.items)) d.items.forEach((it) => { const k = S.canonType(it.kind); (g[k] = g[k] || []).push(it); });
    return g;
  }
  // Gợi ý món: mỗi món kèm vài quán (places[]); kiểu cũ có place/address/reviewId đơn lẻ.
  function placesHtml(it) {
    const list = Array.isArray(it.places) && it.places.length ? it.places : (it.place ? [{ name: it.place, address: it.address, reviewId: it.reviewId }] : []);
    if (!list.length) return '';
    return `<ul class="places">${list.slice(0, 4).map((p) => {
      const rv = p.reviewId && repo.get(p.reviewId);
      return `<li><div><b>${esc(p.name)}</b>${rv && rv.overall != null ? ` <span class="badge">★ ${scoreTxt(rv.overall)}</span>` : ''}<div class="muted">${esc(p.address || '')}</div></div>
        <span class="pl-acts">${rv ? `<a class="link" href="#${esc(rv.id)}">Review</a>` : ''}${p.address ? `<a class="link" target="_blank" rel="noopener" href="${esc(mapsLink(p.name + ' ' + p.address))}">Bản đồ</a>` : ''}</span></li>`;
    }).join('')}</ul>`;
  }
  function renderDaily() {
    const d = state.daily, groups = dailyGroups(d);
    const keys = TYPES.filter((k) => groups[k]);
    const geo = state.geo ? ' · đang dùng vị trí hiện tại' : '';
    const areaCtl = `<span class="area-ctl area-wrap"><label for="areaQuick" class="sr">Khu vực</label><input id="areaQuick" autocomplete="off" value="${esc(area())}" placeholder="Khu vực"><ul class="area-sug" id="areaSugQuick" data-for="areaQuick" hidden></ul></span>`;
    if (!keys.length) {
      $('#dailyMeta').innerHTML = `Gợi ý cập nhật mỗi sáng${geo}. ${areaCtl}`; $('#dailyPills').innerHTML = ''; $('#daily').innerHTML = '<p class="muted">Chưa có gợi ý cho hôm nay.</p>'; return;
    }
    if (!keys.includes(state.dailyType) && !(state.dailyType === 'thuc-don' && menuItems().length)) state.dailyType = keys[0];
    $('#dailyMeta').innerHTML = `Ngày ${esc(d.date)}${d.date !== today() ? ' (chưa có bản hôm nay)' : ''} · ${esc(d.area || area())}${geo} ${areaCtl}`;
    $('#dailyPills').innerHTML = keys.map((k) => `<button type="button" class="pill${k === state.dailyType ? ' on' : ''}" data-dtype="${k}">${esc(tShort(k))} <span class="muted">${groups[k].length}</span></button>`).join('')
      + (menuItems().length ? `<button type="button" class="pill${state.dailyType === 'thuc-don' ? ' on' : ''}" data-dtype="thuc-don">Thực đơn 3 món <span class="muted">${menuItems().length}</span></button>` : '');
    if (state.dailyType === 'thuc-don') { $('#daily').innerHTML = menuItems().map(menuHtml).join(''); return; }
    const all10 = groups[state.dailyType].slice(0, 10).map((it, i) => ({ it, i }));
    const shown = all10.filter(({ it }) => !isTried(state.dailyType, it.dish || it.title, it.reviewId));
    const hiddenN = all10.length - shown.length;
    $('#daily').innerHTML = shown.map(({ it, i }) => {
      const k = state.dailyType;
      const food = k === 'quan-an';
      const src = (it.sources || []).filter((s) => safeUrl(s.url)).slice(0, 3).map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name || 'Nguồn')}</a>`).join(' · ');
      const rv = !food && it.reviewId && repo.get(it.reviewId);
      const pim = (() => {
        const a = it.image && (typeof it.image === 'string' ? { src: it.image } : it.image);
        if (a && imgSrc(a.src)) return a;
        const revs = food ? (it.places || []).map((p) => p.reviewId && repo.get(p.reviewId)) : [rv];
        const r = revs.find((x) => x && x.images && x.images[0] && imgSrc(x.images[0].src));
        return r ? r.images[0] : null;
      })();
      return `<article class="pick bg-${esc(k)}">
        ${pim ? `<figure class="pick-img"><img src="${esc(imgSrc(pim.src))}" alt="${esc(it.title)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.remove()">${credit(pim)}</figure>` : ''}
        <span class="chip">#${i + 1}${food && it.course ? ' · ' + esc(it.course) : ''}${rv && rv.overall != null ? ' · ★ ' + scoreTxt(rv.overall) : ''}</span>
        <h3>${esc(it.title)}</h3>
        <p>${esc(it.why)}</p>
        ${food ? placesHtml(it) : ''}${src ? `<p class="src">Nguồn: ${src}</p>` : ''}
        <div class="acts">${rv ? `<a class="btn dark" href="#${esc(rv.id)}">Xem review</a>` : ''}
          ${food && Q.slug(it.dish || it.title) && Q.dishes(repo.all()).some((g) => g.slug === Q.slug(it.dish || it.title)) ? `<a class="btn dark" href="#mon-${Q.slug(it.dish || it.title)}">Các quán bán món này</a>` : ''}
          ${food ? `<a class="btn" target="_blank" rel="noopener" href="${esc(nearLink(it.dish || it.title))}">${state.geo ? 'Quán gần tôi' : 'Tìm ở ' + esc(area())}</a>` : ''}
          ${!rv && !STATIC ? `<button class="btn" type="button" data-pick="${i}">Tự viết</button>` : ''}${triedBtn(k, it.dish || it.title, food ? '' : it.reviewId)}</div></article>`;
    }).join('');
    if (hiddenN) $('#daily').insertAdjacentHTML('beforeend', `<p class="muted tried-note">Đã ẩn ${hiddenN} mục bạn đã thử trong 7 ngày qua.</p>`);
    if (!shown.length && !hiddenN) $('#daily').innerHTML = '<p class="muted">Chưa có gợi ý.</p>';
  }

  function renderCat(all, meta) {
    const t = state.type ? S.getType(state.type) : null;
    const label = t ? t.label : 'Khám phá tất cả';
    $('#catCrumb').textContent = label;
    $('#catHero').className = 'cat-hero tile ' + (t ? 'bg-' + state.type : 'white');
    $('#catTitle').textContent = t ? 'Xếp hạng ' + t.label.toLowerCase() : label;
    const st = Q.stats(all, state.type);
    $('#catStats').textContent = st.count ? `${st.count} bài review · điểm TB ${st.avg == null ? '–' : st.avg}★` : 'Chưa có review';
    if (document.activeElement !== $('#qCat')) $('#qCat').value = state.q;
    $('#fMin').value = state.min; $('#fSort').value = state.sort;
    const selects = t && state.type !== 'quan-an' ? t.fields.filter((f) => f.type === 'select' || f.key === 'genre') : [];
    const host = $('#fFacets');
    if (host.dataset.type !== String(state.type)) {
      host.dataset.type = String(state.type);
      host.innerHTML = selects.map((f) => `<label class="tile white"><span>${esc(f.label)}</span><select data-facet="${f.key}"></select></label>`).join('');
    }
    selects.forEach((f) => {
      const sel = host.querySelector(`[data-facet="${f.key}"]`); if (!sel) return;
      const vals = f.options ? f.options.map((v) => ({ value: v })) : Q.facet(all, state.type, f.key);
      const cur = state.facets[f.key] || '';
      sel.innerHTML = '<option value="">Tất cả</option>' + vals.map((v) => `<option${v.value === cur ? ' selected' : ''}>${esc(v.value)}</option>`).join('');
    });
    const tags = Q.allTags(all, state.type).slice(0, 16);
    $('#fTags').innerHTML = tags.map((g) => `<button type="button" class="pill${state.tags.includes(g) ? ' on' : ''}" data-tag="${esc(g)}">#${esc(g)}</button>`).join('');
    $('#catExtra').innerHTML = state.type === 'tu-nau' && menuItems().length
      ? `<div class="menu-h"><h2>Thực đơn bữa cơm gia đình 3 món</h2><p class="muted">${esc((state.menus && state.menus.note) || '')}</p></div><div class="picks">${menuItems().map(menuHtml).join('')}</div><div class="menu-h"><h2>Công thức</h2></div>` : '';
    if (state.type === 'quan-an') {
      $('#catTitle').textContent = 'Chọn món ăn';
      $('#catStats').textContent = `${Q.dishes(all).length} món · ${st.count} quán · chọn món để xem quán ngon`;
      const C = S.COURSES, all2 = Q.dishes(all.filter((r) => (!state.min || (r.overall || 0) >= +state.min)), state.q);
      const cnt = (c) => all2.filter((g) => g.course === c).length;
      const ds = (state.course ? all2.filter((g) => g.course === state.course) : all2.slice().sort((a, b) => (C.indexOf(a.course) + 1 || 9) - (C.indexOf(b.course) + 1 || 9)));
      $('#catList').innerHTML = areaNoteHtml(all, meta.loaded) + (!meta.loaded ? '<p class="muted">Đang tải…</p>' : ds.length ? ds.map((g, i) => dishCard(g, i)).join('') : empty('Chưa có món nào khớp.'));
      $('#pager').innerHTML = '';
      $('#fTags').innerHTML = `<button type="button" class="pill${!state.course ? ' on' : ''}" data-course="">Tất cả <span class="muted">${all2.length}</span></button>` + C.map((c) => `<button type="button" class="pill${state.course === c ? ' on' : ''}" data-course="${esc(c)}">${esc(c)} <span class="muted">${cnt(c)}</span></button>`).join('');
      return;
    }
    const res = Q.search(all, { type: state.type, q: state.q, minRating: +state.min || 0, sort: state.sort || (state.q ? undefined : 'hotDesc'), area: state.type === 'quan-an' ? area() : undefined, fields: state.facets, tags: state.tags, page: state.page, pageSize: PAGE });
    const off = (res.page - 1) * PAGE;
    $('#catList').innerHTML = areaNoteHtml(all, meta.loaded) + (!meta.loaded ? '<p class="muted">Đang tải…</p>'
      : res.items.length ? res.items.map((r, i) => card(r, off + i, { showType: !state.type })).join('') : empty(st.count ? 'Không có review khớp bộ lọc.' : 'Chưa có review ' + label.toLowerCase() + '.'));
    $('#pager').innerHTML = res.pages > 1 ? Array.from({ length: res.pages }, (_, i) => `<button type="button" class="pill${i + 1 === res.page ? ' on' : ''}" data-page="${i + 1}">${i + 1}</button>`).join('') : '';
  }

  function dishCard(g, i) {
    const pct = g.avg == null ? 0 : g.avg / 5 * 100;
    return `<a class="card" href="#mon-${esc(g.slug)}"><span class="rk${i > 2 ? ' lo' : ''}">#${i + 1}</span>${(() => { const im = g.reviews.map((r) => r.images[0] && imgSrc(r.images[0].src)).find(Boolean); return `<div class="th bg-quan-an">${initials(g.name)}${im ? `<img src="${esc(im)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</div>`; })()}
      <div class="cb"><div class="mt">${g.course ? esc(g.course.toUpperCase()) + ' · ' : ''}${g.count} QUÁN · TB ★ ${scoreTxt(g.avg)}</div><div class="tt">${esc(g.name)}</div><div class="bar"><i style="width:${pct}%"></i></div>
      <div class="sb">Ngon nhất: ${esc(g.best.title)}${g.best.overall != null ? ' (' + scoreTxt(g.best.overall) + ')' : ''}</div></div><b class="sc">${scoreTxt(g.avg)}</b></a>`;
  }

  function renderDish(all, meta) {
    const g = Q.dishes(all).find((x) => x.slug === state.dish);
    $('#dishTitle').textContent = g ? g.name : 'Món ăn';
    $('#dishCrumb').textContent = g ? g.name : '';
    $('#dishStats').textContent = g ? `${g.count} quán · điểm TB ${g.avg == null ? '–' : g.avg}★ · ${area()}` : (meta.loaded ? 'Chưa có quán nào cho món này.' : 'Đang tải…');
    $('#dishList').innerHTML = g ? g.reviews.map((r, i) => card(r, i, { first: i === 0, addr: true })).join('') : '';
    $('#dishMore').dataset.dish = g ? g.name : '';
    $('#dishNear').href = nearLink(g ? g.name : '');
  }

  function renderRank(all) {
    $('#rankPills').innerHTML = typePills(state.rankType, 'data-rank');
    const list = byHot(state.rankType ? all.filter((r) => r.type === state.rankType) : all);
    $('#rankStats').textContent = `${list.length} review · xếp theo độ hot, rồi đến điểm`;
    $('#rankList').innerHTML = list.length ? list.slice(0, 50).map((r, i) => card(r, i, { showType: !state.rankType, first: i === 0 })).join('') : '<p class="muted" style="padding:16px 0">Chưa có review có điểm.</p>';
  }

  // Chia nội dung thành đoạn; "Điểm cộng/Điểm trừ" tách ra ô riêng như thiết kế.
  function splitContent(text) {
    const out = { body: [], plus: [], minus: [] };
    String(text || '').split(/\n+/).map((p) => p.trim()).filter(Boolean).forEach((p) => {
      const m = p.match(/^(Điểm cộng|Điểm trừ)\s*:?\s*(.*)$/i);
      if (!m) return out.body.push(p);
      const items = m[2].split(/(?<=[.;])\s+(?=[A-ZÀ-Ỹ])/u).map((x) => x.replace(/[.;]$/, '').trim()).filter(Boolean).map((x) => x.charAt(0).toUpperCase() + x.slice(1));
      (/cộng/i.test(m[1]) ? out.plus : out.minus).push(...items);
    });
    return out;
  }

  const credit = (im) => im && im.credit ? `<figcaption>Ảnh: ${im.link ? `<a href="${esc(im.link)}" target="_blank" rel="noopener">${esc(im.credit)}</a>` : esc(im.credit)}</figcaption>` : '';
  function renderDetail(all, meta) {
    const host = $('#vDetail');
    const r = repo.get(state.detailId);
    if (!r) { host.innerHTML = meta.loaded ? empty('Không tìm thấy review này.') : '<p class="muted">Đang tải…</p>'; return; }
    const t = S.getType(r.type);
    const img = r.images[0] && imgSrc(r.images[0].src);
    const c = splitContent(r.content);
    const full = Math.floor(r.overall || 0), half = (r.overall || 0) - full >= 0.5;
    const stars = r.overall == null ? '<span class="muted">Chưa đủ nguồn có điểm</span>' : '★'.repeat(full) + (half ? '½' : '') + `<span class="off">${'★'.repeat(5 - full - (half ? 1 : 0))}</span>`;
    const crit = t.criteria.filter((x) => r.scores[x.key] != null).map((x) => `<div class="cbar"><div><span>${esc(x.label)}</span><span>${scoreTxt(r.scores[x.key])}</span></div><div class="track"><i style="width:${r.scores[x.key] / 5 * 100}%"></i></div></div>`).join('');
    const kv = t.fields.filter((f) => r.fields[f.key] != null && f.type !== 'list' && !(r.type === 'tu-nau' && f.type === 'url') && !(f.key === 'mapUrl' && r.type === 'quan-an')).map((f) => {
      const v = r.fields[f.key];
      const val = f.type === 'url' && safeUrl(v) ? `<a class="link-g" href="${esc(v)}" target="_blank" rel="noopener">Mở link</a>` : esc(f.key === 'price' || f.key === 'cost' ? Number(v).toLocaleString('vi-VN') + 'đ' : v);
      return `<div><b>${esc(f.label)}</b>${val}</div>`;
    }).join('');
    const mapQ = r.type === 'quan-an' && r.fields.address ? r.title + ' ' + r.fields.address : '';
    const dn = Q.dishNames(r)[0];
    const rel = all.filter((x) => x.type === r.type && x.id !== r.id && (r.type !== 'quan-an' || Q.dishNames(x).some((d) => Q.dishNames(r).map(Q.slug).includes(Q.slug(d))))).sort((a, b) => (b.overall || 0) - (a.overall || 0)).slice(0, 3)
      .map((x) => `<a href="#${esc(x.id)}">${thumb(x)}<div style="font-size:14px;font-weight:700;line-height:1.3">${esc(x.title)}<div class="muted" style="font-size:12px;font-weight:500">★ ${scoreTxt(x.overall)}</div></div></a>`).join('');
    const src = r.ai && r.ai.sources.length ? r.ai.sources.map((x) => {
      const name = x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}</a>` : esc(x.name);
      return `<tr><td>${name}${x.tier ? `<span class="tier tier-${esc(x.tier)}" title="Hạng nguồn">${esc(x.tier)}</span>` : ''}</td><td class="num">${x.rating != null ? esc(x.rating) + '/' + esc(x.scale || 5) : ''}</td><td class="num">${x.count != null ? Number(x.count).toLocaleString('vi-VN') + ' lượt' : ''}</td></tr>${x.quote ? `<tr class="q"><td colspan="3">“${esc(x.quote)}”</td></tr>` : ''}`;
    }).join('') : '';
    const date = new Date(r.updatedAt || r.createdAt).toLocaleDateString('vi-VN');
    host.innerHTML = `<div class="crumb"><a href="#home">Trang chủ</a> / <a href="#${esc(navHash(r.type))}">${esc(t.label)}</a> / ${r.type === 'quan-an' && dn ? `<a href="#mon-${esc(Q.slug(dn))}">${esc(dn)}</a> / ` : ''}${esc(r.title)}</div>
      <div class="bento det">
        <figure class="tile hero-img span2 row2 bg-${esc(r.type)}">${initials(r.title)}${img ? `<img src="${esc(img)}" alt="${esc(r.images[0].caption || r.title)}" referrerpolicy="no-referrer" onerror="this.nextElementSibling && this.nextElementSibling.remove(); this.remove()">${credit(r.images[0])}` : ''}</figure>
        <div class="tile span2 bg-${esc(r.type)}" style="justify-content:space-between"><div class="tags"><span class="chip">${esc(t.label.toUpperCase())}</span>${r.tags.slice(0, 4).map((g) => `<span class="chip">${esc(g.toUpperCase())}</span>`).join('')}</div>
          <h1>${esc(r.title)}</h1>${triedBtn(r.type, r.type === 'quan-an' ? r.title : r.title, r.id, 'sm')}<span style="font-size:14px">${r.ai ? 'Claude tổng hợp' : 'Tự viết'} · cập nhật ${esc(date)}${r.ai && r.ai.confidence ? ' · độ tin cậy ' + esc(r.ai.confidence) : ''}</span></div>
        <div class="tile dark score"><span class="cap muted">ĐIỂM TỔNG</span><div><div class="n">${scoreTxt(r.overall)}</div><div class="stars">${stars}</div></div></div>
        <div class="tile white crit-bars">${crit || '<span class="muted">Chưa có điểm từng tiêu chí.</span>'}</div>
        <article class="tile white span3">${c.body.map((p) => `<p>${esc(p)}</p>`).join('') || '<p class="muted">Chưa có nội dung.</p>'}</article>
        <div class="tile white kv"><span class="cap muted">THÔNG TIN</span>${kv || '<span class="muted">Chưa có.</span>'}${mapQ ? `<a class="btn dark" target="_blank" rel="noopener" href="${esc(mapsLink(mapQ))}">Chỉ đường</a>` : ''}</div>
        ${r.images.length > 1 ? `<div class="tile white span4 gallery"><span class="cap muted">ẢNH MÓN</span><div class="gal">${r.images.slice(1, 7).map((im) => imgSrc(im.src) ? `<figure><img src="${esc(imgSrc(im.src))}" alt="${esc(im.caption || r.title)}" loading="lazy" referrerpolicy="no-referrer" onerror="const g=this.closest('.gallery');this.parentNode.remove();if(g&&!g.querySelector('figure'))g.remove()">${credit(im)}</figure>` : '').join('')}</div></div>` : ''}
        ${mapQ ? `<div class="tile white span4 mapt"><div class="map-h"><div><span class="cap muted">GOOGLE MAPS</span><p><b>${esc(r.title)}</b><br>${esc(r.fields.address)}</p></div><a class="btn dark" target="_blank" rel="noopener" href="${esc(safeUrl(r.fields.mapUrl) ? r.fields.mapUrl : mapsLink(mapQ))}">Mở Google Maps</a></div><iframe title="Bản đồ ${esc(r.title)}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="https://maps.google.com/maps?q=${encodeURIComponent(mapQ)}&z=16&hl=vi&output=embed"></iframe></div>` : ''}
        ${r.type === 'tu-nau' && r.fields.ingredients ? `<div class="tile white span2 recipe"><span class="cap muted">NGUYÊN LIỆU${r.fields.servings ? ' · ' + esc(r.fields.servings) + ' NGƯỜI' : ''}</span><ul>${r.fields.ingredients.split('\n').map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        ${r.type === 'tu-nau' && r.fields.steps ? `<div class="tile white span2 recipe"><span class="cap muted">CÁCH LÀM${r.fields.time ? ' · ' + esc(r.fields.time) + ' PHÚT' : ''}</span><ol>${r.fields.steps.split('\n').map((x) => `<li>${esc(x.replace(/^\s*(Bước\s*)?\d+[.):]\s*/i, ''))}</li>`).join('')}</ol><div class="row">${safeUrl(r.fields.recipeUrl) ? `<a class="btn dark" href="${esc(r.fields.recipeUrl)}" target="_blank" rel="noopener">Xem công thức gốc ↗</a>` : ''}${safeUrl(r.fields.videoUrl) ? `<a class="btn" href="${esc(r.fields.videoUrl)}" target="_blank" rel="noopener">Xem video hướng dẫn ↗</a>` : ''}</div></div>` : ''}
        ${c.plus.length ? `<div class="tile plus-t span2"><h2>Điểm cộng</h2><ul>${c.plus.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        ${c.minus.length ? `<div class="tile minus-t span2"><h2>Điểm trừ</h2><ul>${c.minus.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        ${src ? `<section class="tile white span3 srcs"><h2>Tổng hợp từ ${r.ai.sources.length} nguồn</h2><p class="hint">Hạng: A uy tín cao (báo lớn, Michelin, Metacritic…), B đánh giá số đông, C tham khảo, D trang tổng hợp/quảng bá.</p><table><thead><tr><th>Nguồn</th><th class="num">Điểm</th><th class="num">Lượt</th></tr></thead><tbody>${src}</tbody></table></section>` : ''}
        <div class="tile bg-game rel"><span class="cap">${r.type === 'quan-an' ? 'QUÁN KHÁC CÙNG MÓN' : 'CÙNG LOẠI'}</span>${rel || '<span class="muted">Chưa có.</span>'}</div>
      </div>
      ${STATIC ? `<div class="det-acts"><button class="btn dark" type="button" id="dRefresh">Nhờ Claude tổng hợp lại</button></div>` : ''}${caps.canEdit ? `<div class="det-acts"><button class="btn dark" type="button" id="dRefresh">Tổng hợp lại</button><button class="btn" type="button" id="dEdit">Sửa</button><button class="btn danger" type="button" id="dDel">Xoá</button></div>` : ''}`;
    const ed = $('#dEdit'); if (ed) ed.onclick = () => openForm(r);
    const del = $('#dDel'); if (del) del.onclick = () => confirmDel(r);
    const rf = $('#dRefresh'); if (rf) rf.onclick = () => sendRequest(r.type, r.title, 'Cập nhật review đã có (id ' + r.id + ')');
  }

  function renderReq() {
    $('#reqName').placeholder = state.reqType === 'quan-an' ? 'Tên món (vd: phở bò) hoặc tên quán' : state.reqType === 'game' ? 'vd: Elden Ring' : 'vd: Frieren, Wildwood…';
    $('#reqType').innerHTML = TYPES.map((k) => `<button type="button" class="pill" role="radio" aria-checked="${state.reqType === k}" data-rtype="${k}">${esc(tShort(k))}</button>`).join('');
    const L = { pending: 'Đang chờ', done: 'Xong', failed: 'Không tìm được' };
    $('#reqHint').hidden = !STATIC || !!ghToken();
    $('#reqList').innerHTML = !caps.db && !STATIC ? '<li class="muted">Mở web trên Claude để gửi yêu cầu.</li>' : reqs.length ? reqs.map((q) => {
      const open = q.status === 'done' && q.reviewId && repo.get(q.reviewId) ? `<a class="link" href="#${esc(q.reviewId)}">Xem review</a>` : '';
      return `<li><span class="chip">${esc(tShort(S.canonType(q.type)))}</span><b>${esc(q.name)}</b><span class="st st-${esc(q.status)}">${esc(L[q.status] || q.status)}</span>${q.message ? `<span class="muted">${esc(q.message)}</span>` : ''}${open}${q.url ? `<a class="link" href="${esc(q.url)}" target="_blank" rel="noopener">Xem trên GitHub</a>` : q.status !== 'done' ? `<button type="button" class="link" data-cancel="${esc(q.id)}">Huỷ</button>` : ''}</li>`;
    }).join('') : '<li class="muted">Chưa có yêu cầu nào.</li>';
  }

  function renderMe() {
    if (document.activeElement !== $('#areaInput')) $('#areaInput').value = area();
    if ($('#syncWrap')) $('#syncWrap').hidden = !STATIC || !settingsDiffer();
    $('#tokBox').hidden = !STATIC;
    $('#tokState').textContent = ghToken() ? 'Đã kết nối trên máy này: gửi yêu cầu và cài đặt ngay trên web.' : 'Chưa kết nối: bấm gửi yêu cầu sẽ mở trang GitHub.';
    $('#tokDel').hidden = !ghToken(); $('#tokForm').hidden = !!ghToken();
    $('#areaGps').hidden = !(state.geoName && state.settings.areaManual);
    if (STATIC && state.geo) { $('#geoNote').textContent = 'Đang dùng vị trí hiện tại' + (state.geoName ? ' (' + state.geoName + ')' : '') + '. Gợi ý mỗi sáng làm cho khu vực đã lưu trên GitHub: ' + ((state.serverSettings && state.serverSettings.area) || 'Hà Nội') + '.'; } else
    $('#geoNote').textContent = state.geo ? 'Đang dùng vị trí hiện tại để tìm quán gần bạn. Gợi ý buổi sáng vẫn dựa theo khu vực dưới đây.' : 'Trang này không lấy được vị trí GPS, nên gợi ý quán dựa theo khu vực bạn chọn (mặc định Hà Nội).';
    const pl = state.settings.platforms || [];
    $('#platPills').innerHTML = PLATFORMS.map((p) => `<button type="button" class="pill" role="checkbox" aria-checked="${pl.includes(p)}" data-plat="${p}">${p}</button>`).join('');
    $('#storeNote').textContent = storeNote;
  }

  // ---------- sự kiện ----------
  let qTimer;
  $('#qTop').addEventListener('input', (e) => { clearTimeout(qTimer); qTimer = setTimeout(() => { state.q = e.target.value; state.page = 1; if (state.view !== 'cat') location.hash = state.type || 'kham-pha'; else render(); }, 200); });
  $('#qCat').addEventListener('input', (e) => { clearTimeout(qTimer); qTimer = setTimeout(() => { state.q = e.target.value; state.page = 1; $('#qTop').value = state.q; render(); }, 150); });
  $('#fMin').onchange = (e) => { state.min = e.target.value; state.page = 1; render(); };
  $('#fSort').onchange = (e) => { state.sort = e.target.value; render(); };
  $('#fFacets').addEventListener('change', (e) => { const k = e.target.dataset.facet; if (k) { state.facets[k] = e.target.value; state.page = 1; render(); } });
  $('#fReset').onclick = () => { Object.assign(state, { q: '', min: '', sort: '', facets: {}, tags: [], page: 1 }); $('#qTop').value = ''; $('#qCat').value = ''; render(); };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('button, a'); if (!el) return;
    const d = el.dataset;
    if (d.close !== undefined) return el.closest('dialog').close();
    if (d.new !== undefined) return STATIC ? (location.hash = 'yeu-cau') : openForm(null, { type: state.type || 'quan-an' });
    if (d.tag !== undefined) { state.tags = state.tags.includes(d.tag) ? state.tags.filter((x) => x !== d.tag) : state.tags.concat(d.tag); state.page = 1; return render(); }
    if (d.page) { state.page = +d.page; render(); return scrollTo(0, 0); }
    if (d.hsort) { state.homeSort = d.hsort; return render(); }
    if (d.hrank !== undefined) { state.homeRankType = d.hrank; return render(); }
    if (d.rank !== undefined) { state.rankType = d.rank; return render(); }
    if (d.rtype) { state.reqType = d.rtype; return render(); }
    if (d.plat) { const pl = state.settings.platforms || []; state.settings.platforms = pl.includes(d.plat) ? pl.filter((x) => x !== d.plat) : pl.concat(d.plat); saveSettings(); return render(); }
    if (d.cancel) return caps.db && caps.db.collection('requests').doc(d.cancel).delete().catch(() => toast('Không huỷ được.'));
    if (d.tried !== undefined) { toggleTried(d.tried, d.tname, d.tid); return; }
    if (d.course !== undefined) { state.course = d.course; return render(); }
    if (d.dtype) { state.dailyType = d.dtype; return render(); }
    if (d.pick !== undefined) {
      const it = dailyGroups(state.daily)[state.dailyType][+d.pick], type = state.dailyType;
      const fields = Object.assign({}, it.fields || {});
      if (type === 'quan-an') { fields.dish = it.dish || it.title; if (it.address) fields.address = it.address; }
      return openForm(null, { type, title: type === 'quan-an' ? (it.place || '') : it.title, fields, tags: it.tags || [] });
    }
  });
  document.addEventListener('change', (e) => {
    if (e.target.id === 'areaQuick') { state.settings.area = e.target.value.trim() || 'Hà Nội'; state.settings.areaManual = true; saveSettings('Đã lưu khu vực. Gợi ý quán từ sáng mai sẽ theo khu này.'); render(); }
  });
  $('#dishMore').onclick = () => { const n = $('#dishMore').dataset.dish; if (n) sendRequest('quan-an', n, 'Tìm thêm quán ngon bán món này ở ' + area()); };
  // Gợi ý khu vực khi gõ (kiểu app giao hàng): danh sách tự vẽ, không dùng datalist.
  const AREA_BASE = ['Ba Đình', 'Hoàn Kiếm', 'Hai Bà Trưng', 'Đống Đa', 'Tây Hồ', 'Cầu Giấy', 'Thanh Xuân', 'Hoàng Mai', 'Long Biên', 'Nam Từ Liêm', 'Bắc Từ Liêm', 'Hà Đông', 'Sơn Tây', 'Gia Lâm', 'Đông Anh', 'Thanh Trì', 'Ba Vì', 'Hoài Đức', 'Thường Tín', 'Thạch Thất'];
  let areaTimer = null;
  function showAreaList(ul, names) {
    const items = [...new Set(names)].slice(0, 8);
    ul.innerHTML = items.map((w) => `<li><button type="button" data-area="${esc(w)}">${esc(w)}</button></li>`).join('');
    ul.hidden = !items.length;
  }
  function suggestArea(input, ul) {
    const q = input.value.trim();
    const base = AREA_BASE.filter((w) => !q || Q.fold(w).includes(Q.fold(q)));
    showAreaList(ul, base);
    clearTimeout(areaTimer);
    if (q.length < 3) return;
    areaTimer = setTimeout(() => {
      fetch('https://nominatim.openstreetmap.org/search?format=json&countrycodes=vn&addressdetails=1&limit=6&accept-language=vi&q=' + encodeURIComponent(q + ' Hà Nội'))
        .then((r) => r.json()).then((rows) => {
          const names = (rows || []).map((x) => (x.display_name || '').split(',').slice(0, 3).map((p) => p.trim()).join(', '));
          if (input.value.trim() === q) showAreaList(ul, base.concat(names));
        }).catch(() => {});
    }, 350);
  }
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t && t.id === 'areaInput') suggestArea(t, $('#areaSugIn'));
    if (t && t.id === 'areaQuick') suggestArea(t, $('#areaSugQuick'));
  });
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if (t && t.id === 'areaInput') suggestArea(t, $('#areaSugIn'));
    if (t && t.id === 'areaQuick') suggestArea(t, $('#areaSugQuick'));
  });
  document.addEventListener('mousedown', (e) => {
    const b = e.target.closest && e.target.closest('[data-area]');
    if (b) {
      e.preventDefault();
      const ul = b.closest('ul'); const input = ul.dataset.for === 'areaInput' ? $('#areaInput') : $('#areaQuick');
      input.value = b.dataset.area; ul.hidden = true;
      if (input.id === 'areaQuick') input.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    if (!(e.target.closest && e.target.closest('.area-wrap'))) document.querySelectorAll('.area-sug').forEach((u) => { u.hidden = true; });
  });
  $('#areaSave').onclick = () => { state.settings.area = $('#areaInput').value.trim() || 'Hà Nội'; state.settings.areaManual = true; saveSettings('Đã lưu khu vực.'); render(); };

  $('#areaGps').onclick = () => { state.settings.areaManual = false; if (state.geoName) applyGeoName(state.geoName); toast('Đã chuyển về vị trí hiện tại.'); };
  $('#syncBtn').onclick = () => {
    const lines = ['area: ' + area(), 'platforms: ' + (state.settings.platforms || []).join(', ')];
    if (ghToken()) {
      ghCreateIssue('Cài đặt: ' + area(), lines.join('\n') + '\n\n_Gửi từ web Review lang thang._', 'cai-dat')
        .then(() => { state.serverSettings = Object.assign({}, state.serverSettings, { area: area(), platforms: (state.settings.platforms || []).slice() }); toast('Đã gửi. Gợi ý sáng mai sẽ theo cài đặt mới.'); render(); })
        .catch((err) => toast(err.message));
      return;
    }
    askToken(() => $('#syncBtn').onclick());
  };
  const okToken = (v) => /^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(v);
  let pendingSend = null;
  function askToken(then) { pendingSend = then; $('#tokInput2').value = ''; $('#dlgToken').showModal(); setTimeout(() => $('#tokInput2').focus(), 50); }
  $('#tokSave2').onclick = async () => {
    const v = $('#tokInput2').value.trim();
    if (!okToken(v)) return toast('Khoá không đúng dạng (bắt đầu bằng github_pat_).');
    try { localStorage.setItem('reviewapp.ghToken', v); } catch (e) {}
    $('#dlgToken').close(); loadIssues(); loadTried(); render();
    const f = pendingSend; pendingSend = null; if (f) await f(); else toast('Đã kết nối. Từ giờ gửi yêu cầu ngay trên web.');
  };
  $('#tokSave').onclick = () => {
    const v = $('#tokInput').value.trim();
    if (!okToken(v)) return toast('Khoá không đúng dạng (bắt đầu bằng github_pat_).');
    try { localStorage.setItem('reviewapp.ghToken', v); } catch (e) {}
    $('#tokInput').value = ''; toast('Đã lưu. Từ giờ gửi yêu cầu ngay trên web.'); loadIssues(); render();
  };
  $('#tokDel').onclick = () => { try { localStorage.removeItem('reviewapp.ghToken'); } catch (e) {} toast('Đã xoá khoá trên máy này.'); render(); };
  if (STATIC) { $('#manualBox').hidden = true; $('#importLbl').hidden = true; }

  // ---------- yêu cầu tổng hợp ----------
  async function sendRequest(type, name, note) {
    if (STATIC) {
      const lines = ['type: ' + S.canonType(type), 'name: ' + name, 'area: ' + area(), 'note: ' + (note || '')];
      if (ghToken()) {
        try {
          await ghCreateIssue(tShort(S.canonType(type)) + ': ' + name, lines.join('\n') + '\n\n_Gửi từ web Review lang thang._', 'yeu-cau');
          toast('Đã gửi. Review sẽ có sau lượt tổng hợp kế tiếp (10h, 13h, 16h, 19h, 22h).'); loadIssues(); return true;
        } catch (err) { toast(err.message); render(); return false; }
      }
      return new Promise((resolve) => askToken(async () => resolve(await sendRequest(type, name, note))));
    }
    if (!caps.db) return toast('Mở web trên Claude để gửi yêu cầu.');
    try {
      await caps.db.collection('requests').doc(M.newId()).set({ type, name, note: note || '', area: area(), status: 'pending', createdAt: new Date().toISOString() });
      toast('Đã gửi. Review sẽ có sau lượt tổng hợp kế tiếp.'); return true;
    } catch (err) { toast('Không gửi được: ' + (err.message || '')); return false; }
  }
  $('#reqForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#reqName').value.trim(); if (!name) return $('#reqName').focus();
    const dup = Q.search(repo.all(), { q: name, type: state.reqType }).items[0];
    if (dup && Q.fold(dup.title) === Q.fold(name)) { toast('Đã có review này rồi.'); location.hash = dup.id; return; }
    if (await sendRequest(state.reqType, name, $('#reqNote').value.trim())) { $('#reqName').value = ''; $('#reqNote').value = ''; }
  });

  function confirmDel(r) {
    $('#confirmText').textContent = `Xoá review "${r.title}"? Không hoàn tác được.`;
    const d = $('#dlgConfirm'); d.showModal();
    $('#confirmOk').onclick = async () => { try { await repo.remove(r.id); d.close(); toast('Đã xoá.'); location.hash = navHash(r.type); } catch (e) { d.close(); toast(e.message); } };
  }

  // ---------- form tự viết / sửa ----------
  const form = $('#form');
  let formType = 'quan-an', formImgs = [], formAi = null;
  $('#typePick').innerHTML = TYPES.map((k) => `<button type="button" class="pill" role="radio" data-ftype="${k}">${esc(tShort(k))}</button>`).join('');
  $('#typePick').addEventListener('click', (e) => { const k = e.target.dataset.ftype; if (k) { const keep = readForm(); formType = k; buildTypeParts({ ...keep, type: k }); } });

  function starInput(name, value) {
    let h = `<span class="stars-in" data-name="${name}" data-value="${value || ''}">`;
    for (let i = 1; i <= 5; i++) h += `<button type="button" data-v="${i}" aria-label="${i} sao" class="${value >= i ? 'on' : value >= i - 0.5 ? 'half' : ''}">★</button>`;
    return h + `<button type="button" class="clr" data-v="" aria-label="Bỏ điểm">✕</button></span>`;
  }
  form.addEventListener('click', (e) => {
    const b = e.target.closest('.stars-in button'); if (!b) return;
    const box = b.parentElement, cur = +box.dataset.value || 0, v = b.dataset.v === '' ? '' : +b.dataset.v;
    box.outerHTML = starInput(box.dataset.name, v === '' ? '' : (cur === v ? v - 0.5 : v));
  });
  function buildTypeParts(d) {
    const t = S.getType(formType);
    form.querySelectorAll('[data-ftype]').forEach((b) => b.setAttribute('aria-checked', b.dataset.ftype === formType));
    $('#starTotal').innerHTML = starInput('rating', d.rating);
    $('#critBox').innerHTML = '<p class="fl">Điểm theo tiêu chí <span class="hint">(không chấm tổng thì lấy trung bình)</span></p>' +
      t.criteria.map((c) => `<div class="critrow"><span>${esc(c.label)}</span>${starInput('s.' + c.key, d.scores && d.scores[c.key])}</div>`).join('');
    $('#fieldBox').innerHTML = t.fields.map((f) => {
      const v = d.fields && d.fields[f.key] != null ? d.fields[f.key] : '';
      const ctl = f.type === 'select'
        ? `<select name="f.${f.key}"><option value="">Chọn…</option>${f.options.map((o) => `<option${o === v ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`
        : f.type === 'list' ? `<textarea name="f.${f.key}" rows="5">${esc(v)}</textarea>`
        : `<input name="f.${f.key}" type="${f.type === 'number' ? 'number' : f.type === 'url' ? 'url' : 'text'}" value="${esc(v)}"${f.min != null ? ` min="${f.min}"` : ''}${f.max != null ? ` max="${f.max}"` : ''}>`;
      return `<label class="fl">${esc(f.label)}${f.required ? ' *' : ''}${ctl}</label><p class="err" data-err="fields.${f.key}"></p>`;
    }).join('');
  }
  function readForm() {
    const fd = new FormData(form), d = { type: formType, scores: {}, fields: {}, images: formImgs.slice(), ai: formAi };
    d.title = fd.get('title'); d.content = fd.get('content'); d.tags = fd.get('tags');
    form.querySelectorAll('.stars-in').forEach((s) => { const n = s.dataset.name, v = s.dataset.value; if (n === 'rating') d.rating = v; else d.scores[n.slice(2)] = v; });
    for (const [k, v] of fd.entries()) if (k.startsWith('f.')) d.fields[k.slice(2)] = v;
    return d;
  }
  function openForm(r, preset) {
    state.editing = r ? r.id : null;
    const d = r || preset || {};
    formType = S.canonType(d.type || 'quan-an'); formImgs = (d.images || []).slice(); formAi = d.ai || null;
    form.reset();
    form.title.value = d.title || ''; form.content.value = d.content || ''; form.tags.value = (d.tags || []).join(', ');
    $('#formTitle').textContent = r ? 'Sửa review' : 'Tự viết review';
    $('#aiBox').open = false; $('#aiSources').innerHTML = ''; addSrc(); $('#aiStatus').textContent = '';
    form.querySelectorAll('.err').forEach((p) => { p.textContent = ''; });
    buildTypeParts(d); renderImgs();
    $('#dlgForm').showModal();
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); form.querySelectorAll('.err').forEach((p) => { p.textContent = ''; });
    const d = readForm(); if (state.editing) d.id = state.editing;
    const btn = $('#btnSave'); btn.disabled = true;
    try {
      const saved = await repo.save(d, { userId: caps.user ? await caps.user.id().catch(() => null) : null });
      $('#dlgForm').close(); toast(state.editing ? 'Đã lưu thay đổi.' : 'Đã đăng review.');
      location.hash = saved.id; render();
    } catch (err) {
      if (err.fields) Object.entries(err.fields).forEach(([k, m]) => { const p = form.querySelector(`[data-err="${k}"]`); if (p) p.textContent = m; else $('#formErr').textContent = m; });
      else $('#formErr').textContent = err.code === 'quota_exceeded' ? 'Kho đã đầy. Hãy xoá bớt review hoặc ảnh.' : (err.message || 'Không lưu được, thử lại sau.');
    } finally { btn.disabled = false; }
  });

  // ---------- ảnh ----------
  function renderImgs() {
    $('#imgList').innerHTML = formImgs.map((im, i) => `<figure><img src="${esc(imgSrc(im.src))}" alt="" onerror="this.classList.add('broken')"><button type="button" class="btn" data-rm="${i}" aria-label="Bỏ ảnh">✕</button></figure>`).join('');
  }
  $('#imgList').addEventListener('click', (e) => { const i = e.target.dataset.rm; if (i != null) { formImgs.splice(+i, 1); renderImgs(); } });
  $('#imgAddUrl').onclick = () => {
    const u = $('#imgUrl').value.trim();
    if (!/^https?:\/\//i.test(u)) return toast('Link ảnh phải bắt đầu bằng https://');
    if (formImgs.length >= S.LIMITS.maxImages) return toast('Tối đa ' + S.LIMITS.maxImages + ' ảnh.');
    formImgs.push({ src: u }); $('#imgUrl').value = ''; renderImgs();
  };
  $('#imgFile').onchange = async (e) => {
    for (const f of Array.from(e.target.files)) {
      if (formImgs.length >= S.LIMITS.maxImages) { toast('Tối đa ' + S.LIMITS.maxImages + ' ảnh.'); break; }
      try { formImgs.push(await uploadImage(f)); renderImgs(); } catch (err) { toast('Không tải được ảnh: ' + (err.message || '')); }
    }
    e.target.value = '';
  };
  async function shrink(file, max) {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); return c;
  }
  async function uploadImage(file) {
    if (caps.assets) {
      const c = await shrink(file, 1600);
      const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.85));
      const a = await caps.assets.upload(blob);
      return { src: a.url || '/_blob/' + a.id, assetId: a.id };
    }
    return { src: (await shrink(file, 900)).toDataURL('image/jpeg', 0.72) };
  }

  // ---------- AI tổng hợp từ đoạn dán ----------
  function addSrc() {
    const n = $('#aiSources').children.length + 1;
    $('#aiSources').insertAdjacentHTML('beforeend', `<div class="src-in"><input placeholder="Tên nguồn (vd: Google Maps)" aria-label="Tên nguồn ${n}"><textarea rows="3" placeholder="Dán nội dung review ở đây" aria-label="Nội dung nguồn ${n}"></textarea></div>`);
  }
  $('#aiAddSrc').onclick = addSrc;
  let aiCtl = null;
  $('#aiRun').onclick = async () => {
    if (!caps.sample) return toast('Tính năng AI chưa sẵn sàng ở trang này.');
    const name = form.title.value.trim();
    if (!name) { $('#aiStatus').textContent = 'Nhập tên trước đã.'; form.title.focus(); return; }
    const sources = Array.from($('#aiSources').children).map((el) => ({ label: el.querySelector('input').value.trim(), text: el.querySelector('textarea').value.trim() })).filter((s) => s.text);
    if (aiCtl) aiCtl.abort(); aiCtl = new AbortController();
    const btn = $('#aiRun'); btn.disabled = true; $('#aiStatus').textContent = 'Đang tổng hợp…';
    try {
      const d = await A.ai.draft(caps.sample, formType, name, sources, $('#aiNote').value.trim(), { signal: aiCtl.signal });
      const cur = readForm(); formAi = d.ai;
      form.title.value = d.title || name; form.content.value = d.content; form.tags.value = d.tags.join(', ');
      buildTypeParts({ ...cur, rating: d.rating, scores: d.scores, fields: Object.assign({}, cur.fields, d.fields) });
      $('#aiStatus').textContent = 'Xong. Kiểm tra và sửa lại trước khi lưu' + (d.ai.confidence ? ' (độ tin cậy: ' + d.ai.confidence + ')' : '') + '.';
    } catch (err) {
      $('#aiStatus').textContent = err.code === 'rate_limited' ? 'Đang bị giới hạn lượt, thử lại sau ít phút.' : err.code === 'not_granted' ? 'Bạn chưa cho phép dùng AI ở trang này.' : 'Không tổng hợp được: ' + (err.message || 'lỗi không rõ');
    } finally { btn.disabled = false; }
  };

  // ---------- sao lưu ----------
  $('#btnExport').onclick = () => { $('#exportText').value = repo.exportJSON(); $('#dlgExport').showModal(); };
  $('#btnCopy').onclick = async () => { try { await navigator.clipboard.writeText($('#exportText').value); toast('Đã chép.'); } catch (e) { $('#exportText').select(); toast('Bấm Ctrl+C để chép.'); } };
  $('#fileImport').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { const r = await repo.importJSON(await f.text()); toast(`Đã nhập ${r.imported} review${r.skipped ? ', bỏ qua ' + r.skipped + ' cái lỗi' : ''}.`); } catch (err) { toast(err.message); }
    e.target.value = '';
  };

  let tTimer;
  function toast(m) { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(tTimer); tTimer = setTimeout(() => { t.hidden = true; }, 3200); }

  // chỉ để thử khi mở file trên máy
  if (location.protocol === 'file:') window.__setDaily = (d) => { state.daily = d; render(); };
  repo.start();
  route();
}
