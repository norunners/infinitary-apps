---
source:
  start:
    "c66c3127740a6480"
  "#on-a-mac":
    "41e34bebe6aafab9"
  "#on-linux":
    "fde4398c6d62f791"
  "#on-windows":
    "58efc96df0345ded"
  "#on-iphone-and-ipad":
    "37bf114272f9b390"
  "#what-you-need":
    "8edaeb9a7c639d07"
  "#your-first-launch":
    "fb31037e15ecc404"
title: Cài đặt
description: Tải về Infinitary bản ổn định cho Mac, Linux hoặc Windows, hoặc tải cho iPhone và iPad trên App Store.
---

Tải về bản phát hành ổn định của Infinitary cho [Mac](https://getinfinitary.com/downloads/#macos), [Linux](https://getinfinitary.com/downloads/#linux) hoặc [Windows](https://getinfinitary.com/downloads/#windows).
Nếu bạn muốn xác minh một tệp tải về, hãy so sánh mã kiểm tra SHA-256 của nó với mã hiển thị bên cạnh tệp đó trên trang tải về.

## Trên Mac {#on-a-mac}

Tải về **ảnh đĩa (.dmg)** cho Mac dùng Apple silicon hoặc Intel.
Mở tệp đó và kéo Infinitary vào **Ứng dụng**.
Nếu bạn chọn **ZIP**, hãy mở tệp đó và chuyển ứng dụng Infinitary đã giải nén vào **Ứng dụng**.

## Trên Linux {#on-linux}

Chọn gói **.deb** cho Ubuntu hoặc Debian, hoặc gói **.rpm** cho Fedora hoặc openSUSE, rồi mở nó bằng trình cài đặt phần mềm của hệ thống.
openSUSE hỏi lại trước khi cài một gói không có chữ ký, nên trên openSUSE hãy cài gói .rpm từ cửa sổ dòng lệnh bằng `sudo zypper install --allow-unsigned-rpm ./infinitary-*.rpm`.
Với Arch hoặc Omarchy, hãy dùng công thức gói Arch; với NixOS, hãy dùng công thức Nix.
Trên các hệ thống Linux x64 hoặc ARM64 khác, hãy tải về **AppImage**, cho phép nó chạy như một chương trình trong phần thuộc tính tệp, rồi mở nó.
AppImage không thể để máy tính của bạn xác nhận đó là bạn, nên việc thủy thủ đoàn dùng bí mật ở đó chỉ được cho phép từ một điện thoại, máy Mac hoặc PC Windows duyệt các yêu cầu đó; các gói .deb, .rpm và Arch xác nhận bạn ngay trên chính máy tính.

## Trên Windows {#on-windows}

Infinitary cho Windows đang ở giai đoạn thử nghiệm.
Tải về **trình cài đặt (.exe)** cho PC Windows 11 có bộ xử lý 64 bit của Intel hoặc AMD.
Trình cài đặt chưa được ký bằng chứng chỉ mà Microsoft xác minh, nên Windows không biết nhà phát hành của nó và cảnh báo hai lần trước khi cài đặt:

1. Nếu trình duyệt của bạn nói tệp này không thường được tải về, hãy chọn **Giữ lại**, rồi **Vẫn giữ lại**.
2. Khi bạn mở tệp, Windows nói “Windows đã bảo vệ PC của bạn” với một nhà phát hành không xác định.
   Chọn **Thêm thông tin**, rồi **Vẫn chạy**.

Nếu Smart App Control đang bật, Windows sẽ chặn bản dựng này và không cho cách nào để chạy nó.
Vui lòng giữ Smart App Control ở trạng thái bật và chờ bản dựng đã ký.

Trình cài đặt cài Infinitary chỉ cho riêng bạn, thêm nó vào menu Start và mở nó.
Nếu PC của bạn chưa có Git for Windows, Infinitary sẽ đề nghị cài đặt nó ở lần khởi chạy đầu tiên, vì thủy thủ đoàn của bạn cần đến nó.

## Trên iPhone và iPad {#on-iphone-and-ipad}

Tải Infinitary cho iPhone và iPad trên [App Store](https://apps.apple.com/app/infinitary/id6838484382).
Để dùng thử sớm các phiên bản mới, [gửi thư đến help@getinfinitary.com để tham gia TestFlight](mailto:help@getinfinitary.com?subject=Infinitary%20TestFlight%20request).
Xem [iPhone và iPad](/vi/iphone-and-ipad/) để biết cách tham gia máy tính của bạn.

## Những gì bạn cần {#what-you-need}

- **Một máy tính.**
  Một máy Mac chạy macOS 12 trở lên, một máy tính Linux có bộ xử lý x64 hoặc ARM64, hoặc một PC Windows 11 có bộ xử lý x64 (thử nghiệm).
- **Một gói đăng ký AI.**
  Thuyền phó của bạn cần ít nhất một gói đăng ký có thể trả lời: Codex, Grok, Claude, Kimi Code, Copilot, OpenCode Go, OpenRouter với khóa API, hoặc Amazon Bedrock với đăng nhập AWS của bạn.
- **Claude Code, cho Claude.**
  Nếu bạn dùng gói đăng ký Claude, hãy cài Claude Code trên máy tính đó trước.
  Infinitary dùng Claude Code mà bạn đã cài.

## Lần khởi chạy đầu tiên của bạn {#your-first-launch}

1. Mở Infinitary.
   Cửa sổ chào đón bạn và hiển thị một nút cho mỗi nhà cung cấp.
2. Chọn nhà cung cấp của bạn và đăng nhập theo cách nhà cung cấp yêu cầu: trong trình duyệt, bằng một mã, hoặc bằng một khóa bạn dán vào.
3. Khi một gói đăng ký có thể trả lời, ô tin nhắn sẽ mở và thuyền phó của bạn đã sẵn sàng.

Hãy thiết lập thuyền phó trên một máy tính luôn bật nhiều nhất có thể.
Các thiết bị khác của bạn cần thuyền phó đang thức.

Để cập nhật hoặc gỡ Infinitary sau này, xem [Cập nhật và gỡ Infinitary](/vi/update-and-remove/).
Nếu có gì đó không hoạt động, xem [Nhận trợ giúp](/vi/get-help/).
