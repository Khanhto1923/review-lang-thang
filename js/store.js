/* Kho review: một "repo" dùng chung + các adapter lưu trữ thay thế được.
 * Adapter: { start(onData, onError) -> stop, put(review) -> Promise, del(id) -> Promise }
 *  - memoryAdapter: trong bộ nhớ (test, demo)
 *  - localAdapter: localStorage của trình duyệt (dự phòng, chỉ máy này)
 *  - dbAdapter: kho chung của artifact Claude (mỗi review là 1 document "reviews/<id>")
 * Muốn chuyển sang backend khác (Firebase, Supabase, API riêng) chỉ cần viết adapter mới. */
(function (root) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var model = isNode ? require('./model.js') : root.ReviewApp.model;

  var SCHEMA_VERSION = 1;

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function memoryAdapter(seed) {
    var data = {}, cb = null;
    (seed || []).forEach(function (r) { data[r.id] = clone(r); });
    function emit() { if (cb) cb(Object.keys(data).map(function (k) { return clone(data[k]); }), { fromCache: false }); }
    return {
      start: function (onData) { cb = onData; emit(); return function () { cb = null; }; },
      put: function (r) { data[r.id] = clone(r); emit(); return Promise.resolve(); },
      del: function (id) { delete data[id]; emit(); return Promise.resolve(); }
    };
  }

  function localAdapter(key, storage) {
    key = key || 'reviewapp.reviews.v1';
    storage = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    var cb = null;
    function read() {
      try {
        var raw = storage && storage.getItem(key);
        var obj = raw ? JSON.parse(raw) : null;
        return obj && Array.isArray(obj.items) ? obj.items : [];
      } catch (e) { return []; }
    }
    function write(items) {
      if (!storage) return Promise.reject(new Error('Trình duyệt không cho lưu dữ liệu.'));
      try { storage.setItem(key, JSON.stringify({ v: SCHEMA_VERSION, items: items })); }
      catch (e) { return Promise.reject(new Error('Hết dung lượng lưu trữ trên máy (thường do ảnh tải lên quá nhiều).')); }
      if (cb) cb(clone(items), { fromCache: false });
      return Promise.resolve();
    }
    return {
      start: function (onData) { cb = onData; onData(read(), { fromCache: false }); return function () { cb = null; }; },
      put: function (r) {
        var items = read().filter(function (x) { return x.id !== r.id; });
        items.push(clone(r)); return write(items);
      },
      del: function (id) { return write(read().filter(function (x) { return x.id !== id; })); }
    };
  }

  function dbAdapter(db, path) {
    var col = db.collection(path || 'reviews');
    return {
      start: function (onData, onError) {
        return col.onSnapshot(function (snap) {
          onData(snap.docs.map(function (d) { var o = clone(d.data()); o.id = d.id; return o; }), snap.metadata);
        }, function (e) { if (onError) onError(e); });
      },
      put: function (r) { var body = clone(r); body.v = SCHEMA_VERSION; return col.doc(r.id).set(body); },
      del: function (id) { return col.doc(id).delete(); }
    };
  }

  /* staticAdapter: đọc file JSON tĩnh (GitHub Pages). Chỉ đọc; dữ liệu do lịch tự động ghi vào repo. */
  function staticAdapter(url, fetchFn) {
    fetchFn = fetchFn || (typeof fetch !== 'undefined' ? fetch.bind(root) : null);
    var ro = function () { return Promise.reject(err('readonly', 'Bản web này chỉ đọc. Gửi yêu cầu để Claude cập nhật.')); };
    return {
      start: function (onData, onError) {
        var alive = true;
        fetchFn(url + (url.indexOf('?') < 0 ? '?' : '&') + 't=' + Date.now(), { cache: 'no-store' })
          .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
          .then(function (obj) { if (alive) onData(Array.isArray(obj) ? obj : (obj && obj.items) || [], { fromCache: false }); })
          .catch(function (e) { if (alive && onError) onError(e); });
        return function () { alive = false; };
      },
      put: ro, del: ro, readonly: true
    };
  }

  /* Repo: giữ danh sách hiện tại, kiểm tra dữ liệu trước khi ghi, báo thay đổi. */
  function createRepo(adapter) {
    var items = [], listeners = [], meta = { loaded: false, fromCache: true, error: null }, stop = null;

    function notify() { listeners.forEach(function (fn) { fn(items, meta); }); }

    function start() {
      if (stop) return;
      stop = adapter.start(function (list, m) {
        // Dữ liệu từ kho có thể cũ/hỏng: chuẩn hoá lại, giữ nguyên thời gian.
        items = list.map(function (r) {
          var n = model.normalize(r, r.updatedAt); n.updatedAt = r.updatedAt || n.updatedAt; return n;
        });
        meta = { loaded: true, fromCache: !!(m && m.fromCache), error: null };
        notify();
      }, function (e) { meta = { loaded: meta.loaded, fromCache: meta.fromCache, error: e }; notify(); });
    }

    function get(id) { for (var i = 0; i < items.length; i++) if (items[i].id === id) return items[i]; return null; }

    function save(input, ctx) {
      ctx = ctx || {};
      var prev = input.id ? get(input.id) : null;
      if (prev && ctx.canModify && !ctx.canModify(prev)) return Promise.reject(err('forbidden', 'Bạn không sửa được review của người khác.'));
      var merged = Object.assign({}, prev || {}, input);
      if (prev) { merged.createdAt = prev.createdAt; merged.authorId = prev.authorId; }
      else if (ctx.userId) merged.authorId = ctx.userId;
      var r = model.normalize(merged, ctx.now);
      var v = model.validate(r);
      if (!v.ok) return Promise.reject(err('invalid', 'Dữ liệu chưa hợp lệ.', v.errors));
      return adapter.put(r).then(function () { return r; });
    }

    function remove(id, ctx) {
      var prev = get(id);
      if (!prev) return Promise.resolve(false);
      if (ctx && ctx.canModify && !ctx.canModify(prev)) return Promise.reject(err('forbidden', 'Bạn không xoá được review của người khác.'));
      return adapter.del(id).then(function () { return true; });
    }

    /* Xuất / nhập JSON để sao lưu hoặc chuyển kho. */
    function exportJSON() { return JSON.stringify({ app: 'webreview', v: SCHEMA_VERSION, items: items }, null, 2); }
    function importJSON(text, ctx) {
      var obj; try { obj = JSON.parse(text); } catch (e) { return Promise.reject(err('invalid', 'File không phải JSON hợp lệ.')); }
      var list = Array.isArray(obj) ? obj : obj && obj.items;
      if (!Array.isArray(list)) return Promise.reject(err('invalid', 'Không thấy danh sách review trong file.'));
      var ok = 0, bad = 0;
      return list.reduce(function (p, raw) {
        return p.then(function () {
          var r = model.normalize(raw, raw && raw.updatedAt);
          if (raw && raw.createdAt) r.createdAt = raw.createdAt;
          if (!model.validate(r).ok) { bad++; return; }
          return adapter.put(r).then(function () { ok++; });
        });
      }, Promise.resolve()).then(function () { return { imported: ok, skipped: bad }; });
    }

    return {
      start: start,
      stop: function () { if (stop) stop(); stop = null; },
      all: function () { return items; },
      meta: function () { return meta; },
      get: get, save: save, remove: remove,
      exportJSON: exportJSON, importJSON: importJSON,
      onChange: function (fn) { listeners.push(fn); return function () { listeners = listeners.filter(function (f) { return f !== fn; }); }; }
    };
  }

  function err(code, message, fields) { var e = new Error(message); e.code = code; e.fields = fields || null; return e; }

  var api = { createRepo: createRepo, memoryAdapter: memoryAdapter, localAdapter: localAdapter, dbAdapter: dbAdapter, staticAdapter: staticAdapter };
  if (isNode) module.exports = api;
  else { root.ReviewApp.store = api; }
})(typeof window !== 'undefined' ? window : this);
