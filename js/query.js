/* Tìm kiếm (không dấu), lọc, sắp xếp và thống kê danh sách review. */
(function (root) {
  'use strict';
  var schema = (typeof require !== 'undefined' && typeof module !== 'undefined')
    ? require('./schema.js') : root.ReviewApp.schema;

  // "Phở Bò Đà Nẵng" -> "pho bo da nang", để gõ không dấu vẫn tìm ra.
  function fold(s) {
    return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/đ/g, 'd').replace(/Đ/g, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function haystack(r) {
    var parts = [r.title, r.content, r.author, (r.tags || []).join(' ')];
    Object.keys(r.fields || {}).forEach(function (k) { parts.push(r.fields[k]); });
    var t = schema.getType(r.type);
    if (t) parts.push(t.label);
    return fold(parts.join(' '));
  }

  /* Điểm khớp đơn giản: mọi từ phải có; khớp ở tiêu đề được cộng thêm. */
  function matchScore(r, q) {
    var words = fold(q).split(' ').filter(Boolean);
    if (!words.length) return 1;
    var hay = haystack(r), title = fold(r.title), score = 0;
    for (var i = 0; i < words.length; i++) {
      if (hay.indexOf(words[i]) < 0) return 0;
      score += title.indexOf(words[i]) >= 0 ? 3 : 1;
    }
    if (title.indexOf(fold(q)) === 0) score += 5;
    return score;
  }

  var SORTS = {
    newest: { label: 'Mới nhất', fn: function (a, b) { return cmp(b.createdAt, a.createdAt); } },
    oldest: { label: 'Cũ nhất', fn: function (a, b) { return cmp(a.createdAt, b.createdAt); } },
    hotDesc: { label: 'Đang hot', fn: function (a, b) { return (b.hot || 0) - (a.hot || 0) || (b.overall || 0) - (a.overall || 0) || cmp(b.createdAt, a.createdAt); } },
    ratingDesc: { label: 'Điểm cao nhất', fn: function (a, b) { return (b.overall || 0) - (a.overall || 0) || cmp(b.createdAt, a.createdAt); } },
    ratingAsc: { label: 'Điểm thấp nhất', fn: function (a, b) { return (a.overall || 0) - (b.overall || 0) || cmp(b.createdAt, a.createdAt); } },
    title: { label: 'Tên A–Z', fn: function (a, b) { return a.title.localeCompare(b.title, 'vi'); } }
  };
  function inArea(r, area) { var f = r.fields || {}; return fold(f.area || '') === fold(area) || fold(f.address || '').indexOf(fold(area)) >= 0; }
  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

  /* opts: { q, type, minRating, tags:[], fields:{key:value}, sort, page, pageSize }
   * sort mặc định: 'relevance' khi có q, ngược lại 'newest'. */
  function search(reviews, opts) {
    opts = opts || {};
    var q = String(opts.q || '').trim();
    var tags = (opts.tags || []).map(function (t) { return String(t).toLowerCase(); });
    var ff = opts.fields || {};
    var list = [];
    reviews.forEach(function (r) {
      if (opts.type && r.type !== opts.type) return;
      if (opts.minRating && (r.overall || 0) < opts.minRating) return;
      if (tags.length && !tags.every(function (t) { return (r.tags || []).indexOf(t) >= 0; })) return;
      for (var k in ff) {
        if (ff[k] === '' || ff[k] == null) continue;
        if (fold(r.fields && r.fields[k]) !== fold(ff[k])) return;
      }
      var s = matchScore(r, q);
      if (s > 0) list.push({ r: r, s: s });
    });
    var sort = opts.sort || (q ? 'relevance' : 'newest');
    if (sort === 'relevance') list.sort(function (a, b) { return b.s - a.s || SORTS.newest.fn(a.r, b.r); });
    else list.sort(function (a, b) { if (opts.area && sort === 'hotDesc') { var ma = inArea(a.r, opts.area) ? 1 : 0, mb = inArea(b.r, opts.area) ? 1 : 0; if (ma !== mb) return mb - ma; } return (SORTS[sort] || SORTS.newest).fn(a.r, b.r); });
    var items = list.map(function (x) { return x.r; });
    var total = items.length, size = opts.pageSize || 0, page = Math.max(1, opts.page || 1);
    if (size) items = items.slice((page - 1) * size, page * size);
    return { items: items, total: total, page: page, pages: size ? Math.max(1, Math.ceil(total / size)) : 1 };
  }

  /* Thống kê cho trang danh mục / trang chủ. */
  function stats(reviews, type) {
    var list = type ? reviews.filter(function (r) { return r.type === type; }) : reviews;
    var dist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }, sum = 0, n = 0, crit = {};
    list.forEach(function (r) {
      if (r.overall != null) { sum += r.overall; n++; dist[Math.min(5, Math.max(1, Math.round(r.overall)))]++; }
      Object.keys(r.scores || {}).forEach(function (k) {
        crit[k] = crit[k] || { sum: 0, n: 0 }; crit[k].sum += r.scores[k]; crit[k].n++;
      });
    });
    var critAvg = {};
    Object.keys(crit).forEach(function (k) { critAvg[k] = Math.round(crit[k].sum / crit[k].n * 10) / 10; });
    return { count: list.length, avg: n ? Math.round(sum / n * 10) / 10 : null, distribution: dist, criteria: critAvg };
  }

  /* Giá trị có sẵn của một trường (để dựng bộ lọc dạng chọn). */
  function facet(reviews, type, key) {
    var seen = {};
    reviews.forEach(function (r) {
      if (r.type !== type) return;
      var v = r.fields && r.fields[key];
      if (v != null && v !== '') seen[v] = (seen[v] || 0) + 1;
    });
    return Object.keys(seen).sort(function (a, b) { return seen[b] - seen[a]; })
      .map(function (v) { return { value: v, count: seen[v] }; });
  }

  function allTags(reviews, type) {
    var c = {};
    reviews.forEach(function (r) { if (!type || r.type === type) (r.tags || []).forEach(function (t) { c[t] = (c[t] || 0) + 1; }); });
    return Object.keys(c).sort(function (a, b) { return c[b] - c[a]; });
  }

  // "Bánh trôi tàu" -> "banh-troi-tau" (dùng trong #mon-...)
  function slug(s) { return fold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }
  function dishNames(r) { return String((r.fields && r.fields.dish) || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); }

  /* Nhóm các quán theo món. Trả về [{name, slug, count, avg, best, reviews:[...] (điểm cao trước)}] */
  function dishes(reviews, q) {
    var map = {};
    reviews.forEach(function (r) {
      if (r.type !== 'quan-an') return;
      dishNames(r).forEach(function (d) {
        var k = slug(d); if (!k) return;
        var g = map[k] || (map[k] = { name: d, slug: k, reviews: [] });
        g.reviews.push(r);
      });
    });
    var qf = fold(q || '');
    return Object.keys(map).map(function (k) {
      var g = map[k], rated = g.reviews.filter(function (r) { return r.overall != null; });
      g.reviews.sort(function (a, b) { return (b.overall || 0) - (a.overall || 0); });
      g.count = g.reviews.length;
      g.avg = rated.length ? Math.round(rated.reduce(function (s, r) { return s + r.overall; }, 0) / rated.length * 10) / 10 : null;
      g.best = g.reviews[0];
      var cnt = {};
      g.reviews.forEach(function (r) { var c = r.fields && r.fields.course; if (c) cnt[c] = (cnt[c] || 0) + 1; });
      g.course = Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a]; })[0] || '';
      return g;
    }).filter(function (g) {
      return !qf || fold(g.name).indexOf(qf) >= 0 || g.reviews.some(function (r) { return matchScore(r, q) > 0; });
    }).sort(function (a, b) { return b.count - a.count || (b.avg || 0) - (a.avg || 0); });
  }

  var api = { fold: fold, slug: slug, dishes: dishes, dishNames: dishNames, search: search, stats: stats, facet: facet, allTags: allTags, SORTS: SORTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.ReviewApp.query = api; }
})(typeof window !== 'undefined' ? window : this);
