/* Mô hình dữ liệu: các loại review, tiêu chí chấm điểm và trường riêng theo loại.
 * Dùng được cả trong trình duyệt (window.ReviewApp.schema) lẫn Node (require). */
(function (root) {
  'use strict';

  // Mỗi loại: tiêu chí chấm sao (1–5) + trường thông tin riêng.
  // field.type: text | number | select | url ; field.options cho select.
  // Nhóm món trong mục Món ăn.
  var COURSES = ['Món chính', 'Món phụ', 'Ăn vặt', 'Tráng miệng'];
  var TYPES = {
    // Món ăn: mỗi review là MỘT QUÁN cho MỘT (hoặc vài) MÓN. Trang Món ăn nhóm theo món,
    // chọn món rồi mới tới danh sách quán.
    'quan-an': {
      label: 'Món ăn',
      short: 'Món ăn',
      icon: '🍜',
      criteria: [
        { key: 'mon', label: 'Hương vị' },
        { key: 'phucVu', label: 'Phục vụ' },
        { key: 'khongGian', label: 'Không gian' },
        { key: 'gia', label: 'Giá cả' },
        { key: 'veSinh', label: 'Vệ sinh' }
      ],
      fields: [
        { key: 'dish', label: 'Món', hint: 'cách nhau dấu phẩy', type: 'text', required: true },
        { key: 'course', label: 'Loại món', type: 'select', options: COURSES },
        { key: 'address', label: 'Địa chỉ quán', type: 'text', required: true },
        { key: 'area', label: 'Khu vực', type: 'text' },
        { key: 'price', label: 'Giá một phần (VNĐ)', type: 'number', min: 0 },
        { key: 'priceRange', label: 'Mức giá', type: 'select', options: ['Dưới 50k', '50k–150k', '150k–300k', 'Trên 300k'] },
        { key: 'openHours', label: 'Giờ mở cửa', type: 'text' },
        { key: 'mapUrl', label: 'Link bản đồ', type: 'url' }
      ]
    },
    'tu-nau': {
      label: 'Món tự nấu',
      short: 'Tự nấu',
      icon: '🍳',
      criteria: [
        { key: 'ngon', label: 'Hương vị' },
        { key: 'deLam', label: 'Dễ làm' },
        { key: 'nhanh', label: 'Nhanh gọn' },
        { key: 'tietKiem', label: 'Tiết kiệm' },
        { key: 'boDuong', label: 'Bổ dưỡng' }
      ],
      fields: [
        { key: 'course', label: 'Loại món', type: 'select', options: COURSES, required: true },
        { key: 'time', label: 'Thời gian (phút)', type: 'number', min: 1 },
        { key: 'difficulty', label: 'Độ khó', type: 'select', options: ['Dễ', 'Vừa', 'Khó'] },
        { key: 'servings', label: 'Khẩu phần (người)', type: 'number', min: 1 },
        { key: 'cost', label: 'Chi phí ước tính (VNĐ)', type: 'number', min: 0 },
        { key: 'ingredients', label: 'Nguyên liệu (mỗi dòng một thứ)', type: 'list' },
        { key: 'steps', label: 'Cách làm (mỗi dòng một bước)', type: 'list' },
        { key: 'recipeUrl', label: 'Công thức gốc', type: 'url' },
        { key: 'videoUrl', label: 'Video hướng dẫn', type: 'url' }
      ]
    },
    game: {
      label: 'Game',
      icon: '🎮',
      criteria: [
        { key: 'gameplay', label: 'Gameplay' },
        { key: 'doHoa', label: 'Đồ hoạ' },
        { key: 'amThanh', label: 'Âm thanh' },
        { key: 'cotTruyen', label: 'Cốt truyện' },
        { key: 'doBen', label: 'Độ cuốn / chơi lại' }
      ],
      fields: [
        { key: 'platform', label: 'Nền tảng', type: 'select', options: ['PC', 'PlayStation', 'Xbox', 'Switch', 'Mobile', 'Nhiều nền tảng'], required: true },
        { key: 'genre', label: 'Thể loại', type: 'text' },
        { key: 'developer', label: 'Nhà phát triển', type: 'text' },
        { key: 'year', label: 'Năm phát hành', type: 'number', min: 1970, max: 2100 },
        { key: 'hoursPlayed', label: 'Số giờ đã chơi', type: 'number', min: 0 }
      ]
    },
    'phim-rap': {
      label: 'Phim chiếu rạp',
      short: 'Phim rạp',
      icon: '🎬',
      criteria: [
        { key: 'kichBan', label: 'Kịch bản' },
        { key: 'dienXuat', label: 'Diễn xuất / lồng tiếng' },
        { key: 'hinhAnh', label: 'Hình ảnh' },
        { key: 'amNhac', label: 'Âm nhạc' },
        { key: 'camXuc', label: 'Cảm xúc' }
      ],
      fields: [
        { key: 'status', label: 'Tình trạng', type: 'select', options: ['Đang chiếu', 'Sắp chiếu', 'Đã ngừng chiếu'] },
        { key: 'format', label: 'Hình thức', type: 'select', options: ['Phim lẻ', 'Phim bộ', 'Hoạt hình', 'Anime', 'Tài liệu'] },
        { key: 'genre', label: 'Thể loại', type: 'text' },
        { key: 'director', label: 'Đạo diễn / studio', type: 'text' },
        { key: 'country', label: 'Quốc gia', type: 'text' },
        { key: 'year', label: 'Năm', type: 'number', min: 1880, max: 2100 },
        { key: 'releaseDate', label: 'Khởi chiếu ở VN', type: 'text' },
        { key: 'duration', label: 'Thời lượng (phút)', type: 'number', min: 1 }
      ]
    },
    'phim-online': {
      label: 'Phim online',
      short: 'Phim online',
      icon: '📺',
      criteria: [
        { key: 'kichBan', label: 'Kịch bản' },
        { key: 'dienXuat', label: 'Diễn xuất / lồng tiếng' },
        { key: 'hinhAnh', label: 'Hình ảnh' },
        { key: 'amNhac', label: 'Âm nhạc' },
        { key: 'camXuc', label: 'Cảm xúc' }
      ],
      fields: [
        { key: 'platform', label: 'Xem ở đâu', type: 'select', options: ['Netflix', 'FPT Play', 'VieON', 'Galaxy Play', 'TV360', 'Disney+', 'Prime Video', 'Apple TV+', 'Crunchyroll', 'YouTube', 'Nhiều nền tảng', 'Khác'] },
        { key: 'format', label: 'Hình thức', type: 'select', options: ['Phim lẻ', 'Phim bộ', 'Hoạt hình', 'Anime', 'Tài liệu'] },
        { key: 'genre', label: 'Thể loại', type: 'text' },
        { key: 'director', label: 'Đạo diễn / studio', type: 'text' },
        { key: 'country', label: 'Quốc gia', type: 'text' },
        { key: 'year', label: 'Năm', type: 'number', min: 1880, max: 2100 },
        { key: 'episodes', label: 'Số tập', type: 'number', min: 1 },
        { key: 'duration', label: 'Thời lượng (phút/tập)', type: 'number', min: 1 }
      ]
    }
  };

  var LIMITS = { titleMax: 120, contentMax: 10000, maxImages: 6, maxTags: 10, tagMax: 30 };

  function typeKeys() { return Object.keys(TYPES); }
  // Loại cũ: 'phim' -> phim chiếu rạp; 'mon-an' (món ở quán) -> gộp vào 'quan-an'.
  var ALIASES = { phim: 'phim-rap', 'mon-an': 'quan-an' };
  function canonType(key) { return ALIASES[key] || key; }
  function getType(key) { return TYPES[canonType(key)] || null; }

  var api = { COURSES: COURSES, TYPES: TYPES, LIMITS: LIMITS, typeKeys: typeKeys, getType: getType, canonType: canonType };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.ReviewApp = root.ReviewApp || {}; root.ReviewApp.schema = api; }
})(typeof window !== 'undefined' ? window : this);
