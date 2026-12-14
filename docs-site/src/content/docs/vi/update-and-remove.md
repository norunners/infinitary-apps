---
source:
  start:
    "78e6646d23bafc62"
  "#when-a-new-version-is-out":
    "d311cf916f598c83"
  "#a-mac-copy-from-the-downloads-page":
    "fd5b2b314d8b1410"
  "#a-mac-copy-from-homebrew":
    "c6ad36d0920072a7"
  "#linux":
    "e0ce30057f1435ea"
  "#windows":
    "87eab9a58ad7fddf"
  "#stable-or-alpha":
    "0f0cd436ad84740e"
  "#your-other-computers-and-your-phone":
    "1405c36a95fea1a7"
  "#remove-infinitary":
    "6e29f8f528dc984c"
  "#what-deletes-your-saved-work":
    "349e8a9a01aed78c"
  "#reset-infinitary":
    "a7ac295a17a2ec48"
title: Cập nhật và gỡ bỏ Infinitary
description: Cách từng kiểu cài đặt nhận phiên bản ổn định mới, và cách gỡ bỏ Infinitary mà vẫn giữ công việc đã lưu của bạn.
---

Infinitary kiểm tra phiên bản ổn định mới vài giờ một lần.
Việc kiểm tra không tải gì xuống, và không có gì được cài đặt cho đến khi bạn chọn.
Bản cập nhật giữ nguyên công việc đã lưu của bạn.

## Khi có phiên bản mới {#when-a-new-version-is-out}

Một nút tròn có mũi tên chỉ xuống xuất hiện ở góc trên bên phải cửa sổ.
Đặt con trỏ lên nút để đọc “Có bản cập nhật” cùng số phiên bản mới, và nhấn vào để xem bước tiếp theo.
Cài đặt → **Chung** cũng hiển thị như vậy, dưới mục **Phiên bản**.

Để tự kiểm tra, hãy dùng một trong các cách sau:

- **Kiểm tra bản cập nhật** dưới mục **Phiên bản** trong Cài đặt → **Chung**.
- **Kiểm tra bản cập nhật** trong tìm kiếm lệnh.
- Trên Mac, **Kiểm tra bản cập nhật…** trong menu Infinitary.

Bước tiếp theo tùy thuộc vào cách bạn đã cài đặt Infinitary.

## Bản cho Mac tải từ trang tải xuống {#a-mac-copy-from-the-downloads-page}

1. Nhấn **Cập nhật và khởi động lại**.
2. Infinitary tải phiên bản mới xuống và kiểm tra mã kiểm tra cùng chữ ký Apple của phiên bản đó.
3. Ứng dụng lưu công việc của thủy thủ đoàn.
   Công việc đang chạy sẽ hoàn tất phần đang chạy trước, nên không có gì bị mất.
4. Infinitary khởi động lại trên phiên bản mới và tiếp tục công việc mà bản cập nhật đã tạm dừng.

Trong khi chờ công việc đang chạy, **Cập nhật sau** cho phép bỏ qua bản cập nhật cho đến khi bạn chọn lại.
Công việc của bạn vẫn tiếp tục.

Nếu sau 2 phút công việc vẫn đang chạy, Infinitary dừng nó tại chỗ và cập nhật.
Công việc đó tiếp tục sau khi khởi động lại.

Nếu Infinitary không thể khởi động lại xong, nút sẽ hiển thị **Khởi động lại**.
Hãy nhấn lại nút đó khi công việc đang chạy của bạn đã dừng.

Infinitary chỉ tự cập nhật khi chạy từ thư mục Ứng dụng.
Nếu ứng dụng đang chạy từ ảnh đĩa, hãy kéo nó vào Ứng dụng, đẩy ảnh đĩa ra và mở bản trong Ứng dụng.

## Bản cho Mac cài bằng Homebrew {#a-mac-copy-from-homebrew}

Bản bạn cài bằng Homebrew được cập nhật qua Homebrew.
Thông báo hiển thị lệnh, kèm **Sao chép lệnh**:

```sh wrap
brew update && brew upgrade --cask infinitary-labs/tap/infinitary
```

Hãy chạy lệnh đó trong Terminal.
Homebrew sẽ thoát Infinitary trong lúc thay thế ứng dụng, nên hãy mở lại Infinitary khi quá trình hoàn tất.

## Linux {#linux}

- **Ubuntu, Debian, Fedora và openSUSE**, cài từ gói .deb hoặc .rpm: nhấn **Cài đặt**.
  Infinitary tải phiên bản mới xuống, kiểm tra nó, lưu công việc của thủy thủ đoàn và hỏi mật khẩu của bạn, rồi khởi chạy lại.
  Để Infinitary không hỏi mật khẩu nữa, hãy đánh dấu **Từ nay, cài đặt bản cập nhật không cần mật khẩu** bên cạnh **Cài đặt** một lần.
  Mật khẩu chỉ được hỏi lần đó, và các bản cập nhật sau sẽ cài đặt không cần mật khẩu, kể cả từ máy tính khác và trên máy tính bạn đã thêm.
  Trên máy tính không có màn hình, hãy chạy dòng lệnh mà Cài đặt → **Chung** hiển thị dưới mục **Phiên bản**, kèm **Sao chép dòng lệnh**, một lần trong cửa sổ dòng lệnh tại máy đó.
  **Tắt** dưới mục **Phiên bản** sẽ hỏi lại mật khẩu từ bản cập nhật tiếp theo, và gỡ bỏ Infinitary cũng gỡ bỏ quyền này.
- **Một AppImage**: nhấn **Cài đặt**.
  Infinitary thay tệp AppImage bằng phiên bản mới rồi khởi chạy lại, không cần mật khẩu.
  Ứng dụng cần có quyền thay đổi thư mục chứa AppImage.
- **Arch, Omarchy và NixOS** cập nhật qua trình quản lý gói của riêng chúng.
  Thông báo hiển thị lệnh, kèm **Sao chép lệnh**; hãy chạy lệnh đó trong một cửa sổ dòng lệnh.

Nếu không thể cài đặt xong, không có gì thay đổi và công việc của thủy thủ đoàn vẫn tiếp tục.
Khi đó thông báo sẽ hiển thị một lệnh để cài đặt thủ công cùng phiên bản đó.

## Windows {#windows}

1. Nhấn **Cập nhật và khởi động lại**.
2. Infinitary tải trình cài đặt mới xuống, kiểm tra mã kiểm tra của nó và lưu công việc của thủy thủ đoàn.
3. Infinitary đóng lại, trình cài đặt thay thế ứng dụng, và Infinitary mở lại trên phiên bản mới.

Nếu không thể cài đặt xong, không có gì thay đổi và công việc của thủy thủ đoàn vẫn tiếp tục.

## Ổn định hay alpha {#stable-or-alpha}

Cài đặt → **Chung** có hàng **Kênh cập nhật** dưới mục **Phiên bản** trên bản cho Mac tải từ trang tải xuống, trên Windows, và trên Linux khi cài từ gói .deb hoặc .rpm hoặc một AppImage.
**Ổn định** theo các bản phát hành đã công bố, còn **Alpha** gồm cả các bản phát hành sớm.
Việc đổi kênh không bao giờ cài một phiên bản cũ hơn: khi đang ở bản alpha mới hơn bản ổn định gần nhất, **Ổn định** sẽ chờ bản ổn định tiếp theo.
Bản cài từ Homebrew, Arch, Omarchy hoặc NixOS theo kênh mà gói của nó đã cài.

## Các máy tính khác và điện thoại của bạn {#your-other-computers-and-your-phone}

Một máy tính bạn đã thêm sẽ cập nhật từ máy tính nơi thuyền phó của bạn ở.
Khi kết nối với phiên bản cũ hơn, máy tính đó tự nhận phiên bản của máy tính kia.
Công việc đang chạy trên máy được lưu trước và tiếp tục sau đó.
Khi máy không thể tự cập nhật, chẳng hạn khi bản cập nhật hỏi mật khẩu tại máy đó, một thẻ sẽ hỏi bạn.
Một máy tính Ubuntu hoặc Fedora có bản cập nhật cài đặt không cần mật khẩu, như trong phần Linux ở trên, sẽ tự cập nhật.
Cho đến khi máy được cập nhật, một tác vụ cần phiên bản mới hơn ở đó sẽ chờ: tác vụ vẫn mở, Hoạt động báo một lần rằng nó chờ máy tính đó cập nhật, và nó tự tiếp tục khi máy đã cập nhật.
Trong Cài đặt → **Thiết bị**, một máy tính đang ở phiên bản khác sẽ hiển thị **Khớp** trên hàng của nó.
Hãy nhấn nút đó để đưa máy tính kia về phiên bản của máy tính này, dù phiên bản đó mới hơn hay cũ hơn.

Ứng dụng đang mở trên một máy tính điều khiển thuyền phó của bạn cũng theo cùng phiên bản.
Khi ứng dụng cũ hơn, nó tự nhận phiên bản đó, và khởi chạy lại trên phiên bản mới khi không còn ai dùng nó tại đó.
Hàng của nó trong Cài đặt → **Thiết bị** cho biết tiến độ, và **Cập nhật ứng dụng** nhận phiên bản đó ngay.
Những chữ đã gõ tại đó mà chưa gửi sẽ giữ việc khởi động lại cho đến khi được gửi hoặc xóa.
Bản cài từ Homebrew chạy lệnh nâng cấp của Homebrew ngay khi Homebrew có phiên bản đó, còn AppImage thay tệp của nó.
Khi ứng dụng đó không thể tự cập nhật, chẳng hạn bản cài từ gói .deb hoặc .rpm, vốn hỏi mật khẩu, hàng của nó và một thẻ sẽ cho biết cần làm gì tại đó.

Từ một máy tính điều khiển thuyền phó của bạn, bạn cũng có thể cập nhật máy tính nơi thuyền phó của bạn ở.
Cài đặt → **Chung** có một hàng cho Infinitary trên máy tính đó.
Khi máy tính đó có bản cập nhật sẵn sàng, hãy nhấn **Cập nhật** kèm theo tên của máy.
Infinitary hỏi trước: ứng dụng nêu công việc đang chạy sẽ hoàn tất trước khi khởi động lại, và cho biết cần có người ở máy tính đó nếu phiên bản mới không khởi chạy.
Trong khi công việc đó được lưu, **Cập nhật sau** cho phép bỏ qua bản cập nhật.
Điện thoại của bạn cũng có thể bắt đầu bản cập nhật đó, sau khi hỏi bạn trước.
Xem [Các máy tính khác của bạn](/vi/your-other-computers/) và [iPhone và iPad](/vi/iphone-and-ipad/).

## Gỡ bỏ Infinitary {#remove-infinitary}

Gỡ bỏ ứng dụng vẫn để nguyên công việc đã lưu của bạn, nên khi cài lại Infinitary, bạn sẽ tiếp tục từ chỗ đã dừng.
Nếu máy tính này chạy công việc cho một máy khác, hãy nhấn **Rời khỏi** trong Cài đặt → **Thiết bị** trước.

- **Bản cho Mac tải từ trang tải xuống**: thoát Infinitary và chuyển ứng dụng từ Ứng dụng vào Thùng rác.
- **Bản cho Mac cài bằng Homebrew**: chạy `brew uninstall --cask infinitary` trong Terminal.
  Đừng bao giờ thêm `--zap`: tùy chọn đó xóa công việc đã lưu của bạn.
- **Linux**: gỡ gói bằng trình cài đặt phần mềm hoặc trình quản lý gói bạn đã dùng để cài.
  Với AppImage, hãy xóa tệp đó.
- **Windows**: trong Cài đặt Windows → **Ứng dụng** → **Ứng dụng đã cài đặt**, chọn **Gỡ cài đặt** trong menu của Infinitary.

Công việc đã lưu của bạn vẫn nằm trong `~/Library/Application Support/infinitary` trên Mac, trong `~/.config/infinitary` trên Linux, và trong `%APPDATA%\infinitary` trên Windows.

### Những gì xóa công việc đã lưu của bạn {#what-deletes-your-saved-work}

Những việc sau sẽ xóa thư mục đó, cùng mọi thứ Infinitary đã giữ trong đó:

- `brew uninstall --zap`.
- Một ứng dụng gỡ cài đặt có xóa cả các tệp hỗ trợ của ứng dụng.
- Chuyển chính thư mục đó vào Thùng rác, hoặc xóa nó.
- **Đặt lại Infinitary**, dành cho việc bắt đầu lại từ đầu: xem [Đặt lại Infinitary](#reset-infinitary).

Trên một máy tính chạy công việc cho máy khác, thư mục đó chứa khóa riêng của máy, các bản sao làm việc và tệp của các tác vụ trên máy.
Không có thư mục này, máy tính sẽ tham gia lại như một mục mới, và công việc mà máy chưa mang về sẽ bị mất.
Xem [Một máy tính xuất hiện hai lần](/vi/troubleshooting/#a-computer-is-listed-twice).

## Đặt lại Infinitary {#reset-infinitary}

**Đặt lại Infinitary**, một hàng trong Cài đặt → **Chung**, đưa Infinitary trên máy tính này về trạng thái như vừa cài đặt, và vẫn giữ ứng dụng.
Thao tác này xóa mọi thứ Infinitary giữ trên máy tính này, gồm tác vụ, thông tin đăng nhập, Bí mật, cài đặt và các thiết bị đã ghép nối.
Các dự án trong thư mục riêng của bạn vẫn giữ nguyên mọi tệp và commit.
Để chỉ xóa tác vụ, hãy dùng **Xóa sạch dữ liệu tác vụ**, hàng nằm ngay trên.

1. Nhấn **Đặt lại**.
   Infinitary cho biết những gì sẽ bị xóa và bao nhiêu tác vụ đang mở sẽ dừng.
2. Nhấn **Đặt lại Infinitary**, hoặc **Giữ lại mọi thứ** để không thay đổi gì.
3. Xác nhận đó là bạn theo cách máy tính của bạn yêu cầu, chẳng hạn bằng Touch ID hoặc mật khẩu.
4. Infinitary thoát, rồi mở ở màn hình chào mừng như vừa cài đặt.

Một máy tính chạy công việc cho máy khác sẽ rời khỏi máy đó trong quá trình đặt lại.
Trên một máy tính điều khiển thuyền phó của bạn, hàng này đặt lại Infinitary trên cả hai máy tính: máy đó, và máy tính nơi thuyền phó của bạn ở.
Nếu máy tính kia không phản hồi, không có gì được đặt lại trên cả hai máy.

Khi Infinitary không thể mở, bạn vẫn có thể đặt lại: xem [Infinitary không thể khởi chạy](/vi/troubleshooting/#infinitary-could-not-start).
