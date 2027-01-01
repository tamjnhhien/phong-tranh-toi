# Phòng Tranh Tối: Arts & Entertainment

Đi trong phòng tranh tối, chỉ chỗ bạn soi đèn mới sáng lên.

> Sinh từ `web-ci/catalog`. Muốn đổi bản sắc thì sửa catalog rồi sinh lại, đừng sửa tay ở đây.

## Lát cắt đầu tiên (làm xong mới được mở rộng)
Một bức tranh tải theo ô, một đèn pin viết bằng shader, 11 chỗ có lời kể

## Tính năng chữ ký
Đèn pin: di chuột để rọi, kèm lời kể đúng chỗ đang nhìn

Hành động đầu tiên người dùng làm khi mở trang: **Rọi đèn vào tranh**.

## Business
Bảo tàng sống nhờ vé, tài trợ và quyền dùng ảnh. Trải nghiệm số kéo người tới xem thật.

Luật nghiệp vụ, mỗi luật phải có ít nhất một test mang đúng tên luật:
1. Chỉ dùng tranh đã thuộc phạm vi công cộng
2. Luôn ghi tác giả, năm, nơi lưu giữ
3. Ảnh lớn không được chặn màn hình đầu

Thuật ngữ cần học: IIIF, Texture, Fragment shader, Provenance

## Tính năng
- Đi dọc hành lang theo thời gian
- Phóng tới từng nét cọ
- So hai tranh cạnh nhau
- Lời dẫn từng chi tiết

## Kỹ thuật
| Phần | Chọn |
|---|---|
| Ngôn ngữ chính | JavaScript + GLSL |
| Frontend | WebGL (OGL) + shader tự viết |
| Backend | Script Node cắt tranh thành ô ảnh nhiều mức trong CI |
| Nơi chạy | GitHub Actions lúc build |
| Database | Manifest IIIF dạng JSON |
| Mô hình dữ liệu | Artwork, Artist, Movement, TileLevel |
| Kiến trúc | Tải ảnh theo ô: phóng tới đâu tải tới đó |
| Dữ liệu | The Met Open Access (CC0) |

## Thiết kế
| Phần | Chọn |
|---|---|
| Ẩn dụ | Bảo tàng sau giờ đóng cửa |
| Bố cục | Hành lang ngang vô tận, mỗi lúc một tranh |
| Điều hướng | Đi tới, đi lui |
| Font | Cormorant Garamond |
| Màu nền, chữ, chính, nhấn | #14110f · #efe6d8 · #8c6a3f · #d9c48f |
| Chuyển động | Ánh đèn có quầng mềm, bước đi có nhịp |

Học UX từ: Google Arts & Culture (phóng tới nét cọ); Rijksmuseum (tranh là nhân vật chính)

## Cấm ở trang này
Không làm lưới ảnh kiểu Pinterest, không theo dõi thư viện cá nhân

## Học được gì
Shader, toán vector, quản lý bộ nhớ GPU
