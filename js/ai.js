/* Tổng hợp review bằng Claude từ tên + các đoạn nguồn người dùng dán vào.
 * Trang không tự lên mạng được, nên nguồn do người dùng cung cấp; không có nguồn thì
 * Claude dùng kiến thức sẵn có và phải nói rõ điều đó. */
(function (root) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var schema = isNode ? require('./schema.js') : root.ReviewApp.schema;

  var MAX_SOURCE_CHARS = 24000;

  function buildPrompt(type, name, sources, note) {
    var t = schema.getType(type);
    if (!t) throw new Error('Loại review không hợp lệ.');
    var crit = t.criteria.map(function (c) { return '"' + c.key + '" (' + c.label + ')'; }).join(', ');
    var fields = t.fields.map(function (f) {
      return '"' + f.key + '" (' + f.label + (f.options ? ', chọn một trong: ' + f.options.join(' | ') : '') + (f.type === 'number' ? ', số' : '') + ')';
    }).join(', ');
    var src = (sources || []).map(function (s, i) {
      return '--- Nguồn ' + (i + 1) + (s.label ? ' (' + s.label + ')' : '') + ' ---\n' + String(s.text || '').trim();
    }).join('\n\n').slice(0, MAX_SOURCE_CHARS);

    return [
      'Bạn là người viết review bằng tiếng Việt cho một trang review cá nhân.',
      'Loại: ' + t.label + '. Tên: "' + String(name || '').trim() + '".',
      note ? 'Ghi chú của người dùng: ' + note : '',
      src ? 'Tổng hợp từ các nguồn dưới đây. Chỉ dùng thông tin có trong nguồn hoặc kiến thức chắc chắn; khi các nguồn mâu thuẫn thì nói rõ.\n\n' + src
          : 'Không có nguồn đi kèm: dựa vào kiến thức của bạn. Nếu không biết chắc về đối tượng này, nói thẳng là không đủ thông tin và để điểm null.',
      '',
      'Trả về DUY NHẤT một JSON object với các khoá:',
      '"title": tên chuẩn của đối tượng;',
      '"content": bài review 120–250 từ, có đoạn "Điểm cộng", "Điểm trừ", "Kết luận";',
      '"rating": điểm tổng 1–5 (bước 0.5) hoặc null;',
      '"scores": object điểm 1–5 cho các tiêu chí ' + crit + ' (bỏ tiêu chí không có thông tin);',
      '"fields": object với các trường có thông tin trong số ' + fields + ';',
      '"tags": tối đa 5 thẻ ngắn, chữ thường;',
      '"confidence": "cao" | "trung bình" | "thấp";',
      '"sourcesUsed": mảng nguồn đã dùng, mỗi nguồn {"name": tên nguồn, "rating": điểm nguồn đó cho (nếu có), "scale": thang điểm, "count": số lượt đánh giá (nếu có)}; không có nguồn thì [{"name":"kiến thức của Claude"}].'
    ].filter(Boolean).join('\n');
  }

  /* Chuyển kết quả của Claude thành input cho model.normalize. */
  function toDraft(type, out) {
    out = out || {};
    var t = schema.getType(type);
    var draft = {
      type: type,
      title: out.title || '',
      content: out.content || '',
      rating: out.rating == null ? null : Number(out.rating),
      scores: {}, fields: {},
      tags: Array.isArray(out.tags) ? out.tags.slice(0, 5) : [],
      ai: {
        confidence: out.confidence || null,
        sources: Array.isArray(out.sourcesUsed) ? out.sourcesUsed.slice(0, 10) : []
      }
    };
    t.criteria.forEach(function (c) { if (out.scores && out.scores[c.key] != null) draft.scores[c.key] = Number(out.scores[c.key]); });
    t.fields.forEach(function (f) {
      var v = out.fields && out.fields[f.key];
      if (v == null || v === '') return;
      if (f.options && f.options.indexOf(v) < 0) return; // bỏ giá trị ngoài danh sách
      draft.fields[f.key] = v;
    });
    return draft;
  }

  /* sample = await claude.use("sample"). Trả về bản nháp để đổ vào form. */
  function draft(sample, type, name, sources, note, opts) {
    var prompt = buildPrompt(type, name, sources, note);
    return sample.json(prompt, Object.assign({ modelTier: 'default' }, opts || {}))
      .then(function (out) { return toDraft(type, out); });
  }

  var api = { buildPrompt: buildPrompt, toDraft: toDraft, draft: draft };
  if (isNode) module.exports = api;
  else { root.ReviewApp.ai = api; }
})(typeof window !== 'undefined' ? window : this);
