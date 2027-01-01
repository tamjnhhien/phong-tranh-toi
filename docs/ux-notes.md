# Ghi chú UX từ các trang bảo tàng tham khảo

Tham khảo: **Google Arts & Culture** và **Rijksmuseum**. Không chép logo, ảnh, chữ hay bố cục của hai trang này.

## Hai điều học được

1. **Phóng sâu tới từng nét cọ bằng kim tự tháp ô ảnh (Google Arts & Culture):**
   Khi người xem phóng từ toàn cảnh vào một chi tiết rộng vài centimet (như các tu sĩ tắm ao hay chữ ký *BRVEGEL* ở góc tối), việc tải ảnh theo ô giúp màn hình đầu mở ngay bằng mức thô, rồi chỉ nạp các ô nét ngay vùng đang nhìn. Phòng Tranh Tối áp dụng nguyên lý này với IIIF Image API 3 và ưu tiên tải ô có tâm gần quầng đèn nhất trước.

2. **Đặt bức tranh làm nhân vật chính tuyệt đối (Rijksmuseum):**
   Rijksmuseum loại bỏ phần lớn thanh công cụ rườm rà để bức tranh chiếm gần trọn khung nhìn trên nền tối, không để hộp chữ che lấp bề mặt sơn. Phòng Tranh Tối giữ nguyên tinh thần đó: toàn bộ phần trên dành riêng cho tường tối, khung gỗ và bức tranh; lời kể, nhãn bảo tàng, sơ đồ mini và nút điều khiển đặt gọn dưới dải sàn đặc tách biệt.

## Một điều họ làm dở

- **Phơi bày cả bức tranh sáng trưng ngay giây đầu và tách rời lời dẫn khỏi nhịp quan sát:**
  Cả hai trang thường dựng câu chuyện theo kiểu cuộn trang (scrollytelling) dẫn sẵn hoặc bày trọn bức tranh dưới ánh sáng đều, khiến người xem lướt nhanh qua toàn cảnh mà dễ bỏ sót những chi tiết nhỏ giấu trong góc khuất. Ở Phòng Tranh Tối, phòng tối thật cùng quầng đèn pin buộc người xem tự dò tìm từng mảnh tranh, chỉ hiện gợi ý khi đứng xa (`GLIMPSE`) và chỉ mở trọn lời kể khi chịu lại gần (`SEEN`), đồng thời giữ lại vệt sáng mờ ở những chỗ đã soi.
