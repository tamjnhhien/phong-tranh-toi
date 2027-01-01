# Nguồn dữ liệu và giấy phép

## Tác phẩm và ảnh nguồn
- **Tác phẩm:** *Những người gặt lúa* (*The Harvesters*), Pieter Bruegel Cha, 1565.
- **Chất liệu & kích thước:** Sơn dầu trên gỗ sồi, 119 × 162 cm (46 7/8 × 63 3/4 in.).
- **Nơi lưu giữ:** The Metropolitan Museum of Art, New York — số hiệu `19.164` (Rogers Fund, 1919).
- **Trang nguồn:** https://www.metmuseum.org/art/collection/search/435809
- **Giấy phép:** CC0 1.0 Universal (Public Domain Dedication) — https://creativecommons.org/publicdomain/zero/1.0/
- **File ảnh lưu trong repo:** `data/nguon.jpg` (3811 × 2809 px), mã kiểm tra SHA-256 `3d2a611f7787bee1a38ba1e9976535ea5497c2e4a26cd52ae2142c5f74dc6a49`. Khi build được cắt bỏ viền chụp thành `3772 × 2776` px và chia thành 65 ô chuẩn IIIF Image API 3 level 0.
- **Nguồn lời kể chi tiết:** Mô tả tác phẩm của The Met (các tu sĩ tắm ao, trò chơi với con ngỗng, tàu buồm gợi cảng Antwerp); các chi tiết còn lại dựa trên quan sát trực tiếp bức tranh.

## Kiểu chữ và thư viện
- **Cormorant Garamond** (Google Fonts, hỗ trợ đầy đủ bộ dấu tiếng Việt): SIL Open Font License 1.1.
- **OGL** (`ogl`): giấy phép MIT — dùng cho WebGL2, `RenderTarget`, `Program`, `Texture`, `Mesh`.
- **sharp** (`sharp`): giấy phép Apache-2.0 — dùng trong `core/build.mjs` để cắt mép và sinh ô IIIF3 lúc build.
- **esbuild** (`esbuild`): giấy phép MIT — dùng đóng gói `web/src/main.js` vào `dist/app.js`.
- **Playwright** (`playwright`, chỉ dùng để kiểm thử `test/e2e.mjs`): giấy phép Apache-2.0.
