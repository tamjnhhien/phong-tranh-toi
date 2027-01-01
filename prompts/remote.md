# Prompt chạy từ xa (Antigravity Remote): trọn trang Phòng Tranh Tối

Bạn làm một mình trong repo `tamjnhhien/phong-tranh-toi`. Claude sẽ review PR.

## Bước 0: kiểm tra chỗ làm
1. Tìm repo `tamjnhhien/phong-tranh-toi`:
   - Đã có, và `site.json` ghi `"id": "arts"`: clone về rồi làm tiếp.
   - Chưa có: tự tạo bằng script dưới đây, không cần hỏi tôi. Script dựng sẵn khung, brief, thiết kế và hợp đồng; đừng tự chế khung từ `web-template`.
     ```bash
     export GH_PAGER=cat GIT_PAGER=cat PAGER=cat
     gh api user --jq .login          # phải là tamjnhhien, khác thì DỪNG
     for r in web-ci web-template; do gh repo clone tamjnhhien/$r; done
     bash web-ci/tools/new_repo.sh arts phong-tranh-toi
     ```
   - Script dừng ở bước bật Pages vì thiếu quyền thì vẫn làm tiếp, và ghi vào PR: "cần bật Settings → Pages → Source: GitHub Actions".
   - Repo có nội dung khác `id` trên thì DỪNG và báo tôi.
2. Môi trường mới mỗi phiên. `.agents/environment.json` tự cài công cụ theo `mise.toml`. Kiểm bằng `mise ls`; chưa có thì chạy đúng lệnh `install` trong file đó. Cần thêm công cụ thì khai vào `mise.toml` để CI cũng có.
3. Đặt tên và email commit cho riêng repo này theo tài khoản GitHub đã kết nối, dùng địa chỉ `users.noreply.github.com`. Không biết địa chỉ thì lấy từ commit đầu tiên: `git log --reverse --format='%an <%ae>' | head -1`.
4. Thử quyền ghi sớm: tạo nhánh `lat-cat-1`, push ngay một commit nhỏ. Không push được thì DỪNG và báo tôi; đừng xin hay dán token vào chat hoặc file.
5. Mở PR và đọc CI bằng kết nối GitHub có sẵn. Không có quyền mở PR thì push nhánh, đưa tôi link so sánh nhánh và nguyên văn mô tả PR.

## Việc cần làm
Đọc `AGENTS.md`, `docs/brief.md`, `contract/`, `docs/design/`. Bạn lo trọn trang này: lõi trong `core/`, giao diện trong `web/`.

**Mục tiêu đợt này, không làm hơn:** Một bức tranh tải theo ô, một đèn pin viết bằng shader, 11 chỗ có lời kể

**Mở trang ra là làm được ngay:** Rọi đèn vào tranh.
**Tính năng chữ ký:** Đèn pin: di chuột để rọi, kèm lời kể đúng chỗ đang nhìn. Mẫu đã vẽ sẵn thì làm luôn; chưa có thì chừa chỗ.

### Lõi
- Ngôn ngữ: JavaScript + GLSL. Cách chạy: Script Node cắt tranh thành ô ảnh nhiều mức trong CI.
- Kiến trúc: Tải ảnh theo ô: phóng tới đâu tải tới đó.
- Mô hình dữ liệu: Artwork, Artist, Movement, TileLevel. Database (Manifest IIIF dạng JSON) chưa làm ở đợt này; giữ dữ liệu trong bộ nhớ.
- Có `contract/core.d.ts` thì làm đúng theo nó; thấy sai thì ghi vào PR, không tự sửa. Chưa có thì đề xuất bản ngắn nhất rồi DỪNG chờ tôi duyệt.

Luật nghiệp vụ, mỗi luật liên quan tới lát cắt này cần ít nhất một test đúng và một test cố tình vi phạm:
1. Chỉ dùng tranh đã thuộc phạm vi công cộng
2. Luôn ghi tác giả, năm, nơi lưu giữ
3. Ảnh lớn không được chặn màn hình đầu

### Giao diện
- Có `docs/design/mau.html` thì đó là chuẩn: mở trong trình duyệt, bấm hết, đọc `docs/design/README.md`. Dựng lại bằng WebGL (OGL) + shader tự viết, giữ mọi điều "Phải giữ", rồi làm tốt hơn ở phần "Được làm tốt hơn". Chưa có mẫu thì vẽ 2 phác thảo khác hẳn nhau, chụp ảnh, rồi DỪNG để tôi chọn.
- Ẩn dụ: Bảo tàng sau giờ đóng cửa. Che hết chữ vẫn phải đoán ra.
- Bố cục: Hành lang ngang vô tận, mỗi lúc một tranh.
- Điều hướng: Đi tới, đi lui.
- Font: Cormorant Garamond, nạp đủ bộ chữ tiếng Việt.
- Màu nền, chữ, chính, nhấn: #14110f · #efe6d8 · #8c6a3f · #d9c48f. Chỉ thêm sắc độ của chúng và các màu đã có trong mẫu. Chữ thường đạt tương phản 4,5:1.
- Chuyển động: Ánh đèn có quầng mềm, bước đi có nhịp. Tắt khi máy bật giảm chuyển động.
- Tham khảo: Google Arts & Culture (phóng tới nét cọ); Rijksmuseum (tranh là nhân vật chính). Ghi vào `docs/ux-notes.md` hai điều học được và một điều họ làm dở. Không chép logo, ảnh, chữ hay bố cục nguyên mẫu.

**Cấm:** Không làm lưới ảnh kiểu Pinterest, không theo dõi thư viện cá nhân

### Thứ tự
Làm trên nhánh `lat-cat-1` tạo từ `main`. Nếu đã có nhánh hoặc PR `core/lat-cat-1` hay `lat-cat-1` thì đọc và làm tiếp từ đó, không viết lại phần đã xong. **Xong mỗi bước thì commit và push ngay**, để mất phiên cũng không mất việc.

1. **Thử đường ống:** một hàm nhỏ nhất đi hết JavaScript + GLSL → `dist/core.js` → gọi được trong trình duyệt. Không thông sau 3 cách thử thì DỪNG, báo vướng ở đâu. Không lặng lẽ đổi sang ngôn ngữ khác.
2. **Test trước:** viết test luật nghiệp vụ, chạy và thấy đỏ.
3. **Lõi:** viết cho test xanh. Lõi không gọi giao diện, mạng hay đồng hồ hệ thống.
4. **Giao diện:** dựng theo mẫu, gọi lõi qua đúng một file `web/src/core-client`.
5. **Nối thật:** không còn dữ liệu giả nào thay cho lõi. `make setup`, `make check`, `make build` chạy được từ máy sạch; phiên bản ngôn ngữ khai trong `mise.toml`.
6. **Tự kiểm:** mở bản `dist/` ở 360px, 820px và 1360px, bấm hết thao tác, dùng thử bằng bàn phím, so với ảnh trong `docs/design/`, sửa lỗi console. Lưu ảnh vào `docs/shots/`.
7. **Mở PR** vào `main`. Mô tả gồm: đã làm gì; kết quả test dán nguyên văn; ảnh hai kích thước; chỗ khác mẫu và vì sao; chỗ chưa chắc; mục "Đáng học" gồm 3 đặc điểm của JavaScript + GLSL bạn đã dùng, chỉ đúng file và dòng, và viết bằng JavaScript thì khác thế nào.
8. **Chờ CI.** Đỏ thì đọc log và sửa. Đỏ quá 3 lần thì dừng, tóm tắt cho tôi.

Không tự merge, không `push --force`, không đụng repo khác, không đổi cài đặt repo. Không nói test đã qua nếu chưa chạy.
