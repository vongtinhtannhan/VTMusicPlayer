# 🎵 VT Music Player Pro v1.3.9

> **Phần mềm nghe nhạc & Podcasts chất lượng cao trên PC với giao diện hiện đại, kế thừa và hoàn thiện toàn bộ các tính năng từ dự án Aonsoku cùng những tiện ích âm thanh chuyên sâu.**

![Version](https://img.shields.io/badge/version-1.3.9-rose)
![Framework](https://img.shields.io/badge/React-19-blue)
![Desktop](https://img.shields.io/badge/Electron-45-teal)
![Styling](https://img.shields.io/badge/Tailwind-v4-cyan)
![State](https://img.shields.io/badge/Zustand-v5-purple)
![Lyrics](https://img.shields.io/badge/Lyrics-LRCLIB_%26_Local_.lrc-emerald)

---

## 🌟 Toàn bộ các tính năng đã hoàn thiện

### 1. 🎧 Trình phát âm thanh chuyên nghiệp & Tốc độ phát (Playback Speed)
* Tích hợp **Web Audio API** & **HTML5 Audio Engine** hỗ trợ chuẩn chất lượng cao: **MP3, FLAC, WAV, M4A, AAC, OGG**.
* Điều khiển tốc độ phát lại đa dạng: **0.5x, 0.75x, 1.0x, 1.25x, 1.5x, 2.0x** (cực kỳ hữu ích cho Podcasts & luyện nghe).
* Điều khiển đầy đủ: Phát, Tạm dừng, Tua bài mượt mà, Chỉnh âm lượng, Tắt tiếng (Mute).
* Chế độ lặp lại (**Lặp 1 bài**, **Lặp tất cả**, **Tắt lặp**) và chế độ **Xáo trộn bài hát ngẫu nhiên (Shuffle)**.
* **Thanh sóng âm Visualizer thời gian thực:** Nhảy theo nhịp điệu bài hát trực quan.

### 2. 🎙️ Kênh Podcasts chuyên sâu (Podcast Engine)
* Quản lý các kênh Podcast bằng **RSS Feeds** (tích hợp sẵn *TED Talks Daily*, *BBC The English We Speak* và cho phép thêm bất kỳ kênh nào).
* **Ghi nhớ vị trí nghe dở (*Resume Playback*):** Tự động lưu lại chính xác số phút bạn dừng nghe ở mỗi tập Podcast để nghe tiếp lần sau.

### 3. 🎨 Đổi màu giao diện động theo đĩa nhạc (Dynamic Color Palette)
* Tự động trích xuất màu sắc chủ đạo từ ảnh bìa album bài hát đang phát bằng Canvas.
* Toàn bộ thanh phát nhạc, nút bấm và luồng ánh sáng môi trường (*ambient light*) sẽ chuyển màu động theo tông màu của bài hát hiện tại phong cách Spotify & Apple Music.

### 4. 🎚️ Bộ cân bằng âm thanh 10 dải tần (10-Band Equalizer & Presets)
* Tùy chỉnh chi tiết 10 dải tần: **32Hz, 64Hz, 125Hz, 250Hz, 500Hz, 1kHz, 2kHz, 4kHz, 8kHz, 16kHz** (từ -12dB đến +12dB).
* Tích hợp sẵn các Preset chuẩn: *Flat, Bass Boost, Vocal Boost, Pop, Rock, EDM, Cổ điển, Jazz*.

### 5. 🎤 Lời bài hát Karaoke 2 chế độ & Dịch thuật song ngữ tự động (Bilingual Lyrics)
* **Chế độ hiển thị Karaoke đa phong cách:**
  * **Dòng chảy (Apple Music Mode):** Cuộn tự động mượt mà đưa câu hát hiện tại vào vị trí trung tâm, hiệu ứng quét sáng đổi màu từng từ theo tiến độ phát (`time / duration`).
  * **Karaoke 2 Dòng (Classic TV Karaoke Mode):** Phong cách phòng thu karaoke truyền thống hiển thị 2 câu hát so le, hiệu ứng quét màu vàng sáng rực rỡ (`linear-gradient`) chính xác theo từng mili-giây.
* **Tự động dịch lời song ngữ (Anh ⇄ Việt):**
  * Tùy chọn **bật/tắt trong Cài đặt** (`SettingsModal` ➔ Dịch lời bài hát) hoặc bấm nút nhanh **"Dịch Lời"** trực tiếp trên màn hình Lyrics.
  * **Quy tắc thông minh:** Nếu bài hát là **Tiếng Anh** ➔ tự động dịch sang **Tiếng Việt**; nếu bài hát là **Tiếng Việt** (hoặc ngôn ngữ khác) ➔ tự động dịch sang **Tiếng Anh**.
  * Bản dịch hiển thị trang nhã ngay dưới câu hát gốc, hỗ trợ bộ nhớ đệm (cache) giúp dịch tức thì không giật lag.
* **3 cách nạp lời bài hát linh hoạt:**
  * **Tự động nạp file `.lrc` trên máy:** Quét cùng thư mục với bài hát (sidecar file: `baihat.mp3` & `baihat.lrc`).
  * **Kéo & Thả (Drag & Drop):** Thả trực tiếp file `.lrc` hoặc `.txt` vào bất kỳ vị trí nào trên màn hình lời bài hát.
  * **Đồng bộ tự động từ LRCLIB API:** Tự động tìm kiếm theo tên ca sĩ & bài hát trực tuyến.
* **Căn chỉnh độ trễ (Offset Calibrator):** Tăng/giảm độ lệch thời gian `+0.5s` / `-0.5s` hoặc nhập số giây tùy ý để khớp từng nhịp nhạc.
* **Nút "Xuất file .lrc" (Download):** Tải file lời bài hát về máy tính để nghe offline mọi lúc mọi nơi.

### 6. 🎛️ Báo định dạng, dung lượng, bitrate, kHz & Bảng thông số kỹ thuật Audiophile (Audio Specs Inspector)
* **Bộ giải mã nhị phân trực tiếp (Native Binary Audio Header Parser):**
  * Tự động giải mã trực tiếp khối header chuẩn: **FLAC (STREAMINFO, Vorbis Comments, Picture)**, **WAV (fmt, data chunk)**, **MP3 (MPEG Frame sync & ID3v2)** mà không lo lỗi thư viện ngoài.
  * **Định dạng (Format & Container):** Nhận diện chính xác FLAC, MP3, WAV, AAC, M4A, ALAC, OGG, OPUS, AIFF kèm tên Codec chi tiết.
  * **Dung lượng tệp (File Size):** Báo chính xác dung lượng (MB, KB) và số bytes thực tế.
  * **Tốc độ bit (Bitrate):** Báo tốc độ truyền tải chuẩn phòng thu (ví dụ: `2,822 kbps`, `1,411 kbps`, `986 kbps`, `320 kbps`).
  * **Tần số lấy mẫu (Sample Rate / kHz):** Đọc chính xác `44.1 kHz` (chuẩn CD), `48.0 kHz`, `96.0 kHz`, `192.0 kHz`.
  * **Độ sâu bít (Bit Depth):** `16-bit`, `24-bit`, `32-bit float` kèm dải động Dynamic Range lên đến 144 dB.
  * **Kênh âm thanh (Channels):** `2.0 Stereo`, `1.0 Mono`, `5.1 Surround`.
  * **Tự động vá dữ liệu ngầm (Auto-Healing):** Ngay khi mở app, mở bảng thông số hoặc phát bài hát, hệ thống tự động quét và điền đầy đủ các thông số bị thiếu cho những bài hát đã thêm trước đó.
* **Huy hiệu chất lượng âm thanh Audiophile (Quality Badges):**
  * `HI-RES` (Vàng Gold): Âm thanh chất lượng cao vượt chuẩn CD (≥ 24-bit / 96kHz).
  * `LOSSLESS` (Xanh ngọc Emerald): Âm thanh nguyên bản không nén suy hao chuẩn đĩa CD Master (1,411 kbps / FLAC / WAV).
  * `HQ 320K` (Tím Violet): Chuẩn nén cao nhất 320 kbps.
  * `STANDARD` (Xám Zinc): Âm thanh tiêu chuẩn.
* **Cửa sổ chi tiết Audio Specs Modal:**
  * Bấm vào huy hiệu hoặc dòng thông số ở thanh phát nhạc `PlayerBar` hoặc nút `(i)` trong danh sách bài hát để mở bảng phân tích chi tiết.

### 7. 🗑️ Quản lý & Xóa Bài hát, Album, Nghệ sĩ khỏi thư viện
* **Xóa bài hát đơn lẻ:** Nút thùng rác (`Trash2`) trên từng dòng bài hát trong mục *Bài hát*.
* **Xóa toàn bộ Album:** Nút thùng rác trên góc từng bìa đĩa trong mục *Album* (hiển thị rõ số lượng bài hát sẽ gỡ).
* **Xóa toàn bộ Nghệ sĩ:** Nút thùng rác trên từng thẻ nghệ sĩ trong mục *Nghệ sĩ* (gỡ toàn bộ ca khúc của nghệ sĩ đó).
* **Hộp thoại xác nhận an toàn ([`ConfirmDeleteModal.tsx`](src/components/modals/ConfirmDeleteModal.tsx)):**
  * Thiết kế sang trọng, cảnh báo rõ ràng.
  * Xóa một bài lẻ hoặc một playlist thực hiện ngay, kèm nút **Hoàn tác** trong 8 giây.
  * Bảo đảm an toàn tuyệt đối: Chỉ gỡ thông tin trong thư viện ứng dụng, **hoàn toàn không xóa tệp gốc trên máy tính** của người dùng.

### 8. 🏷️ Chỉnh sửa thông tin bài hát (ID3 Tag Editor)
* Nút chỉnh sửa thẻ bài hát trực tiếp trên danh sách nhạc: Cho phép sửa lại **Tiêu đề, Ca sĩ, Album, Thể loại, Năm phát hành** và lưu bền vững vào IndexedDB.

### 9. 💽 Chế độ trình phát thu nhỏ (Mini Player)
* Bấm biểu tượng Mini Player hoặc nhấn phím tắt **`N`**.
* Widget thu nhỏ phong cách **đĩa than (Vinyl) xoay tròn** theo điệu nhạc.

### 10. 📻 Đài phát thanh Internet trực tuyến 24/7 (Live Radio)
* Tích hợp sẵn các luồng Radio stream trực tiếp (Lofi Girl, Smooth Jazz, Classic Rock, EDM, Top Hits) và cho phép thêm link stream riêng.

### 11. 📻 Đồng bộ Scrobble âm nhạc (Last.fm & ListenBrainz)
* Tự động ghi nhận lịch sử nghe nhạc (*Scrobble*) khi bạn nghe được >= 50% thời lượng bài hát, lưu lại lịch sử trực quan trong Cài đặt.

### 12. 🌙 Hẹn giờ tắt nhạc (Sleep Timer) & Chuyển bài mượt mà (Crossfade)
* **Sleep Timer:** Hẹn giờ dừng nhạc kèm hiệu ứng mờ dần âm lượng (*fade out*) trong 3 giây cuối.
* **Crossfade:** Chuyển bài mượt mà giữa bài cũ và bài mới (0s - 10s).

### 13. 💻 Tích hợp sâu vào Windows & Bản Desktop Electron
* **Global System Hotkeys (Phím tắt toàn cục chạy ngầm):**
  * `Ctrl + Alt + Space`: Play / Pause (ngay cả khi ứng dụng đang thu nhỏ).
  * `Ctrl + Alt + Right`: Next bài.
  * `Ctrl + Alt + Left`: Previous bài.
* **Discord Rich Presence (RPC):** Gửi thông tin bài hát đang phát sang ứng dụng Discord.
* **Windows MediaSession API:** Phím cứng trên bàn phím & widget âm lượng Windows.

### 14. 💾 Sao lưu & khôi phục dữ liệu cá nhân
* **Cài đặt ➔ Thư viện ➔ Sao lưu ra tệp…** lưu playlist, smart playlist, yêu thích, số sao (cả bài Subsonic), thẻ đã sửa, lời bài hát đính kèm, kênh podcast và cài đặt (gồm bộ chỉnh âm) vào một tệp JSON.
* **Khôi phục từ tệp…** gộp dữ liệu vào thư viện hiện tại; bài hát được nhận diện theo đường dẫn tệp (hoặc tiêu đề + nghệ sĩ + album + thời lượng), nên hãy thêm lại thư mục nhạc và đồng bộ Subsonic trước khi khôi phục.
* Không sao lưu tệp nhạc, ảnh bìa, cấu hình Subsonic/Scrobble (chứa mật khẩu). Thống kê nghe nhạc có mục xuất riêng trong **VT Wrapped**.

### 15. ⭐ Chấm sao & Smart Playlist tự định nghĩa
* Chấm 1–5 sao cho từng bài ở danh sách *Bài hát* (di chuột vào dòng) hoặc ở thanh phát nhạc; bấm lại đúng số sao để bỏ chấm.
* Ở mục *Playlist ➔ Danh sách phát thông minh*, bấm **+** để tạo smart playlist theo điều kiện: số sao, thể loại, năm, nghệ sĩ, album, lượt nghe, yêu thích, chất lượng (Hi-Res/Lossless/nén), ngày thêm, thời lượng; khớp *tất cả* hoặc *bất kỳ*, kèm sắp xếp và giới hạn số bài. Kiểu sắp xếp *Ngẫu nhiên* có nút **Xáo lại**.

### 16. 🔁 Lặp đoạn A–B, Gapless & Tự phát tiếp
* **A–B:** nút *A–B* ở thanh phát nhạc: bấm lần 1 đặt điểm A, lần 2 đặt điểm B và lặp đoạn, lần 3 tắt. Hai điểm và đoạn lặp hiện trên thanh thời gian. Tự xóa khi đổi bài.
* **Phát liền mạch (Gapless)** *(Cài đặt ➔ Chung, mặc định tắt)*: nạp sẵn bài kế tiếp và cho phát ngay khi bài hiện tại hết, không cắt phần đuôi (điểm nối có thể lệch vài chục mili giây), cả khi crossfade tắt hoặc bị bỏ qua cho bài liền nhau cùng album. Không áp dụng cho chế độ Exclusive, radio, podcast.
* **Tự phát tiếp** *(Cài đặt ➔ Chung, mặc định tắt)*: hết hàng đợi thì chọn bài liên quan trong thư viện (cùng nghệ sĩ/thể loại, ưu tiên nhiều sao), chỉ dùng dữ liệu cục bộ.

### 17. 🏷️ Sửa thẻ hàng loạt
* Mở một album hoặc nghệ sĩ ➔ **Sửa thẻ hàng loạt** để đổi nghệ sĩ/album/thể loại/năm cho mọi bài cùng lúc (trường để trống thì giữ nguyên). Chỉ đổi trong thư viện ứng dụng, không sửa tệp gốc.

---

## 🚀 Các tập tin khởi chạy nhanh

1. [**`start-electron.bat`**](start-electron.bat): Khởi chạy ứng dụng Desktop Windows (Electron) độc lập.
2. [**`chay-thu.bat`**](chay-thu.bat): Chạy thử, chọn bản Web (trình duyệt) hoặc bản Electron.
3. [**`build-installer.bat`**](build-installer.bat): Biên dịch toàn bộ dự án thành file cài đặt Windows Installer (`.msi`) trong thư mục `release/`.
