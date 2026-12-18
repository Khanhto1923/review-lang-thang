/* Tạo, chuẩn hoá và kiểm tra một review. Không phụ thuộc giao diện. */
(function (root) {
  'use strict';
  var schema = (typeof require !== 'undefined' && typeof module !== 'undefined')
    ? require('./schema.js') : root.ReviewApp.schema;

  function newId() {
    var rnd = Math.random().toString(36).slice(2, 8);
    return 'r' + Date.now().toString(36) + rnd;
  }

  function str(v) { return v == null ? '' : String(v).trim(); }

  function clampStar(v) {
    var n = Number(v);
    if (!isFinite(n) || n <= 0) return null;          // 0 / rỗng = chưa chấm
    n = Math.round(n * 2) / 2;                          // cho phép nửa sao
    return Math.min(5, Math.max(0.5, n));
  }

  // Điểm tổng: nếu người viết chấm tổng thì dùng, không thì lấy TB các tiêu chí đã chấm.
  function computeOverall(review) {
    if (review.rating != null) return review.rating;
    var vals = Object.keys(review.scores || {}).map(function (k) { return review.scores[k]; })
      .filter(function (v) { return v != null; });
    if (!vals.length) return null;
    var avg = vals.reduce(function (a, b) { return a + b; }, 0) / vals.length;
    return Math.round(avg * 10) / 10;
  }

  function normTags(tags) {
    var list = Array.isArray(tags) ? tags : str(tags).split(',');
    var seen = {}, out = [];
    list.forEach(function (t) {
      t = str(t).replace(/^#/, '').toLowerCase().slice(0, schema.LIMITS.tagMax);
      if (t && !seen[t]) { seen[t] = 1; out.push(t); }
    });
    return out.slice(0, schema.LIMITS.maxTags);
  }

  function normImages(imgs) {
    return (Array.isArray(imgs) ? imgs : []).map(function (im) {
      if (typeof im === 'string') im = { src: im };
      if (!im || !str(im.src)) return null;
      return { src: str(im.src), assetId: im.assetId || null, caption: str(im.caption), credit: str(im.credit), link: /^https:\/\//i.test(str(im.link)) ? str(im.link) : '' };
    }).filter(Boolean).slice(0, schema.LIMITS.maxImages);
  }

  /* Một nguồn đã tổng hợp: chuỗi, hoặc {name, url, rating, scale, count, quote}.
   * vd {name:'Google Maps', rating:4.3, scale:5, count:1200, url:'https://…'} */
  function normSource(s) {
    if (typeof s === 'string') s = { name: s };
    if (!s || !str(s.name)) return null;
    var num = function (v) { var n = Number(v); return v === '' || v == null || !isFinite(n) ? null : n; };
    return {
      name: str(s.name).slice(0, 60),
      tier: /^[ABCD]$/.test(str(s.tier).toUpperCase()) ? str(s.tier).toUpperCase() : null,
      url: /^https:\/\//i.test(str(s.url)) ? str(s.url) : null,
      rating: num(s.rating), scale: num(s.scale) || (num(s.rating) != null ? 5 : null),
      count: num(s.count), quote: str(s.quote).slice(0, 300) || null
    };
  }

  /* Nhận dữ liệu thô (từ form hoặc kho), trả về review đã chuẩn hoá.
   * Giữ id/createdAt cũ khi sửa. */
  function normalize(input, now) {
    input = input || {};
    now = now || new Date().toISOString();
    if (input.type) {
      var oldType = input.type;
      input = Object.assign({}, input, { type: schema.canonType(input.type) });
      // review "món ăn" kiểu cũ: placeName -> address
      if (oldType === 'mon-an' && input.fields) {
        var f0 = Object.assign({}, input.fields);
        if (!f0.address && f0.placeName) f0.address = f0.placeName;
        input.fields = f0;
      }
    }
    var t = schema.getType(input.type);
    var scores = {}, fields = {};
    if (t) {
      t.criteria.forEach(function (c) {
        var s = clampStar(input.scores && input.scores[c.key]);
        if (s != null) scores[c.key] = s;
      });
      t.fields.forEach(function (f) {
        var v = input.fields ? input.fields[f.key] : undefined;
        if (f.type === 'number') {
          var n = v === '' || v == null ? null : Number(v);
          if (n != null && isFinite(n)) fields[f.key] = n;
        } else if (f.type === 'list') {
          v = (Array.isArray(v) ? v : String(v == null ? '' : v).split(/\n+/)).map(str).filter(Boolean).join('\n');
          if (v) fields[f.key] = v;
        } else {
          v = str(v);
          if (v) fields[f.key] = v;
        }
      });
    }
    var r = {
      id: input.id || newId(),
      type: input.type,
      title: str(input.title),
      content: str(input.content),
      rating: clampStar(input.rating),
      scores: scores,
      fields: fields,
      tags: normTags(input.tags),
      images: normImages(input.images),
      author: str(input.author),
      authorId: input.authorId || null,
      // Có khi review được Claude tổng hợp: mức tin cậy + nguồn đã dùng.
      ai: input.ai && typeof input.ai === 'object' ? {
        confidence: str(input.ai.confidence) || null,
        auto: !!input.ai.auto,
        sources: (Array.isArray(input.ai.sources) ? input.ai.sources : []).map(normSource).filter(Boolean).slice(0, 12)
      } : null,
      // Độ hot (0–10) để xếp danh mục; giữ lại khi chuẩn hoá.
      hot: input.hot == null || input.hot === "" || !isFinite(Number(input.hot)) ? 0 : Math.max(0, Math.min(10, Number(input.hot))),
      createdAt: input.createdAt || now,
      updatedAt: now
    };
    r.overall = computeOverall(r);
    return r;
  }

  /* Trả về { ok, errors: {tênTrường: 'thông báo'} } */
  function validate(r) {
    var e = {}, L = schema.LIMITS;
    var t = schema.getType(r.type);
    if (!t) e.type = 'Chọn loại review.';
    if (!r.title) e.title = 'Nhập tên.';
    else if (r.title.length > L.titleMax) e.title = 'Tên tối đa ' + L.titleMax + ' ký tự.';
    if (r.content.length > L.contentMax) e.content = 'Nội dung tối đa ' + L.contentMax + ' ký tự.';
    if (r.overall == null) e.rating = 'Chấm điểm tổng hoặc ít nhất một tiêu chí.';
    if (t) {
      t.fields.forEach(function (f) {
        var v = r.fields[f.key];
        if (f.required && (v == null || v === '')) e['fields.' + f.key] = 'Nhập ' + f.label.toLowerCase() + '.';
        if (v == null) return;
        if (f.type === 'number') {
          if (f.min != null && v < f.min) e['fields.' + f.key] = f.label + ' phải ≥ ' + f.min + '.';
          if (f.max != null && v > f.max) e['fields.' + f.key] = f.label + ' phải ≤ ' + f.max + '.';
        }
        if (f.type === 'select' && f.options.indexOf(v) < 0) e['fields.' + f.key] = 'Giá trị không hợp lệ.';
        if (f.type === 'url' && !/^https?:\/\//i.test(v)) e['fields.' + f.key] = 'Link phải bắt đầu bằng http(s)://';
      });
    }
    r.images.forEach(function (im, i) {
      if (!/^(https?:\/\/|data:image\/|\/_blob\/|blob:)/i.test(im.src)) e['images.' + i] = 'Ảnh ' + (i + 1) + ' không hợp lệ.';
    });
    return { ok: Object.keys(e).length === 0, errors: e };
  }

  var api = { normalize: normalize, validate: validate, computeOverall: computeOverall, clampStar: clampStar, newId: newId };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.ReviewApp.model = api; }
})(typeof window !== 'undefined' ? window : this);
