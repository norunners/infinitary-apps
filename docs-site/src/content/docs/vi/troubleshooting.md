---
source:
  start:
    "d3d868fc33767f98"
  "#a-subscription-needs-you-to-sign-in-again":
    "f42f9260cfecf48f"
  "#your-plans-allowance-ran-out":
    "80737f491e714212"
  "#your-first-mate-is-not-answering":
    "5387c94a2c8542df"
  "#a-crewmate-is-waiting":
    "cc82fce1890bbc60"
  "#the-checks-failed-on-a-pull-request":
    "d463089ee3437801"
  "#another-computer-is-out-of-reach":
    "d9438a4e80f53599"
  "#a-computer-is-listed-twice":
    "289823aac24ea8ee"
  "#the-window-stops-answering":
    "a961dd55a956a04f"
  "#infinitary-could-not-start":
    "4fe5c8eebae5340b"
  "#reset-from-a-terminal":
    "86d79a4f756d1371"
  "#macos-asks-about-other-apps-data":
    "200e1559573a7d1b"
  "#claude-code-is-missing":
    "c6c5482eb9430d5e"
  "#still-stuck":
    "0226f3408ff7aff0"
title: Khắc phục sự cố
description: Các sự cố thường gặp trong Infinitary, những chữ ứng dụng hiển thị cho từng sự cố, và việc cần làm.
---

Mỗi sự cố dưới đây bắt đầu bằng những chữ Infinitary hiển thị cho bạn.

## Một gói đăng ký cần bạn đăng nhập lại {#a-subscription-needs-you-to-sign-in-again}

Bạn có thể thấy một thẻ có tiêu đề “Thuyền phó của bạn cần bạn đăng nhập lại”, hoặc một gói đăng ký trong Cài đặt → **Trí tuệ** hiển thị “đăng nhập lại”.
Công việc trên gói đăng ký đó sẽ chờ: “Công việc tạm dừng cho đến khi bạn đăng nhập lại.”

1. Nhấn **Đăng nhập** trên thẻ, hoặc mở Cài đặt → **Trí tuệ**.
2. Đăng nhập vào gói đăng ký đó theo cách nhà cung cấp của bạn yêu cầu.
3. Công việc đang chờ sẽ tự tiếp tục.

Một tác vụ chạy trên máy tính khác dùng thông tin đăng nhập riêng của máy tính đó, nên hãy đăng nhập lại cho máy tính đó, dưới tên của máy.

## Hạn mức gói của bạn đã hết {#your-plans-allowance-ran-out}

Thuyền phó của bạn hiển thị một thẻ có tiêu đề “Thuyền phó của bạn đã dùng hết hạn mức”.
Một phản hồi gửi tới thủy thủ trên gói đăng ký đó hiển thị “Đã lưu, chưa gửi”, kèm thời điểm hạn mức được đặt lại.
Công việc sẽ tự tiếp tục khi hạn mức được đặt lại.

Để tiếp tục sớm hơn:

- Nhấn **Kiểm tra lại hạn mức** nếu bạn đã thay đổi gì đó ở phía nhà cung cấp.
- Nếu lần kiểm tra lại không thấy gì thay đổi, thẻ cũng đề nghị thử lại nhà cung cấp của bạn, chẳng hạn **Thử lại Claude**: lời nhắn của bạn được gửi một lần, và nếu hạn mức vẫn đã dùng hết, thuyền phó sẽ tạm dừng lại.
- Nhấn **Chuyển sang** một nhà cung cấp khác, khi thẻ đề nghị.
- Nhờ thuyền phó của bạn chuyển công việc sang một mô hình khác, hoặc tự [đổi mô hình của tác vụ](/vi/tasks-and-crewmates/#switch-a-tasks-model).

Cài đặt → **Trí tuệ** cho biết hạn mức của từng gói còn lại bao nhiêu, và khi nào được đặt lại.
Với Claude và Codex, **Tiếp tục dùng tín dụng** cho phép một tài khoản tiếp tục bằng tín dụng đã thiết lập với nhà cung cấp của bạn.

## Thuyền phó của bạn không trả lời {#your-first-mate-is-not-answering}

Nếu một tin nhắn không nhận được phản hồi nào, một thẻ sẽ hiển thị “Thuyền phó của bạn chưa trả lời tin nhắn của bạn”.
Nhấn **Hỏi lại** để gửi lại một lần nữa, hoặc **Bỏ qua**.

Nếu chính nhà cung cấp không trả lời, một thẻ sẽ cho biết nhà cung cấp đó “hiện không trả lời thuyền phó của bạn”.
Nhấn **Thử lại Claude**, hoặc nút tương tự mang tên nhà cung cấp của bạn, hoặc **Mở cài đặt** để chọn một gói đăng ký khác.
Khi nhà cung cấp gặp sự cố ngắn, Hoạt động sẽ cho biết, và ứng dụng tự thử lại.

## Một thủy thủ đang chờ {#a-crewmate-is-waiting}

Một tác vụ hiển thị **Đang chờ bạn** có một thẻ dành cho bạn.
Mở tác vụ và nhấn **Hiện thẻ**, rồi đưa ra quyết định.

Những chữ khác trên một tác vụ cho biết điều gì đang giữ nó lại:

- “Đang chờ các kiểm tra”: thủy thủ của tác vụ đang chờ các kiểm tra trên pull request của nó.
- “Đang thử lại ở nhà cung cấp”: nhà cung cấp đã thất bại, và ứng dụng tự thử lại.
- “Đang bị kẹt ở nhà cung cấp”: nhà cung cấp đã từ chối cùng một yêu cầu ba lần, và thuyền phó của bạn đang chọn cách xử lý.
- “Đang bị chặn bởi tác vụ khác”: tác vụ sẽ bắt đầu khi tác vụ kia hoàn tất.
- “Đang chờ” kèm một điều gì đó bên ngoài ứng dụng, chẳng hạn bản phát hành của một dự án khác: một phần của kế hoạch đã duyệt sẽ bắt đầu khi điều đó đến.

## Các kiểm tra thất bại trên một pull request {#the-checks-failed-on-a-pull-request}

Khi các kiểm tra thất bại, thủy thủ đã tạo pull request sẽ sửa chúng và mang đến một phiên bản mới.
Khi đó một thẻ gộp đề nghị **Gộp sau khi sửa các sự cố**.
Nếu bạn nhấn nút đó, lệnh gộp của bạn được giữ lại: “Lệnh gộp của bạn đang chờ bản sửa: các kiểm tra đã thất bại.”
Lệnh gộp chạy khi các kiểm tra của bản sửa đạt, hoặc thủy thủ sẽ hỏi lại bạn trên một thẻ mới nếu bản sửa đã thay đổi công việc.
Trên một tác vụ tự động gộp, một bản sửa đã thay đổi công việc sẽ được gộp khi các kiểm tra của nó đạt, mà không hỏi lại bạn.

## Một máy tính khác ngoài tầm với {#another-computer-is-out-of-reach}

Một cửa sổ trên máy tính khác cho biết “Thay đổi tạm tắt cho đến khi” máy tính kia “quay lại. Có thể máy đang ngủ, hoặc ở mạng khác.”
Hoặc: “Infinitary đang đóng trên” máy tính đó.

1. Đánh thức máy tính nơi thuyền phó của bạn ở, và mở Infinitary tại đó.
2. Đưa cả hai máy tính vào cùng một mạng, hoặc cùng một mạng riêng.
3. Trong Cài đặt → **Thiết bị**, nhấn **Thử lại** trên hàng của máy đó.

Nếu một máy tính bạn đã thêm bằng địa chỉ có địa chỉ mới, hãy mở menu của máy, ba dấu chấm trên hàng của nó, và chọn **Đổi địa chỉ**.
Trên Mac, macOS có thể chặn Infinitary khỏi mạng cục bộ cho đến khi có người tại máy Mac đó cho phép.
Khi đó hàng của máy sẽ đề nghị **Thêm bằng địa chỉ** thay thế.
Xem [Các máy tính khác của bạn](/vi/your-other-computers/).

## Một máy tính xuất hiện hai lần {#a-computer-is-listed-twice}

Cài đặt → **Thiết bị** hiển thị cùng một tên hai lần: một hàng trong tầm với, và một hàng ngoài tầm với vẫn còn tác vụ trên đó.
Việc này xảy ra khi một máy tính chạy công việc tham gia lại sau khi công việc đã lưu của nó bị xóa, hoặc sau khi Infinitary được cài mới tại đó.
Hàng trong tầm với hiển thị “Một mục cũ cùng tên và người dùng này đang ngoài tầm với”.

1. Trên hàng trong tầm với, nhấn **Chuyển tiếp các tác vụ về đây**.
2. Đọc những gì sẽ tiếp tục và những gì ở lại, rồi nhấn **Chuyển tiếp các tác vụ**.
3. Mỗi tác vụ tiếp tục từ commit gần nhất mà máy tính nơi thuyền phó của bạn ở đã mang về.
   Hàng cũ sẽ rời khỏi danh sách của bạn khi mọi tác vụ đã được chuyển.

Các commit sau commit đó, những chỉnh sửa chưa commit và các tệp trong thư mục tác vụ cũ sẽ ở lại với mục cũ.
Với một hàng ngoài tầm với không có hàng tương ứng, hãy nhấn **Chuyển tác vụ sang…** và chọn một máy tính.
Xem [Những gì xóa công việc đã lưu của bạn](/vi/update-and-remove/#what-deletes-your-saved-work).

## Cửa sổ ngừng phản hồi {#the-window-stops-answering}

Trước hết hãy chờ một lát.
Nếu cửa sổ vẫn bị treo, hãy thoát Infinitary và mở lại.
Những tin nhắn mà thuyền phó hoặc thủy thủ của bạn chưa xử lý xong sẽ được tiếp tục khi ứng dụng mở.

## Infinitary không thể khởi chạy {#infinitary-could-not-start}

Sau hai lần khởi chạy bị dừng trước khi Infinitary khởi động xong, ứng dụng hiển thị một màn hình có tiêu đề “Infinitary không thể khởi chạy”.
Màn hình cho biết “Ứng dụng đã dừng hai lần trước khi khởi động xong. Công việc đã lưu của bạn không bị thay đổi.”

- **Thử lại** khởi chạy Infinitary thêm một lần.
- **Đặt lại Infinitary** bắt đầu lại như vừa cài đặt.
  Ứng dụng hỏi trước, kèm **Giữ lại mọi thứ** để quay lại, rồi máy tính của bạn xác nhận đó là bạn.
  Thao tác này xóa mọi thứ Infinitary giữ trên máy tính này, trong khi các dự án trong thư mục riêng của bạn vẫn giữ nguyên mọi tệp và commit.
- **Thoát** đóng màn hình, và màn hình sẽ hiện lại vào lần tới Infinitary khởi chạy.

Các màn hình Infinitary hiển thị khi không thể mở công việc đã lưu của bạn cũng đề nghị **Đặt lại Infinitary**.
Xem [Đặt lại Infinitary](/vi/update-and-remove/#reset-infinitary) để biết việc đặt lại xóa những gì.

### Đặt lại từ cửa sổ dòng lệnh {#reset-from-a-terminal}

Khi không có cửa sổ nào mở được, hãy thoát Infinitary và chạy lệnh này trong một cửa sổ dòng lệnh:

```sh
infinitary reset
```

Trên Mac, hãy gõ `/Applications/Infinitary.app/Contents/MacOS/Infinitary` thay cho `infinitary`, và với AppImage, hãy gõ đường dẫn của tệp.
Máy tính của bạn xác nhận đó là bạn, và lệnh trả lời “Đã đặt lại Infinitary. Ứng dụng sẽ mở ở màn hình chào mừng vào lần tới.”
Trong khi Infinitary đang mở trên máy tính này, hoặc khi bạn không xác nhận, lệnh sẽ cho biết chưa có gì bị đặt lại.

## macOS hỏi về dữ liệu của ứng dụng khác {#macos-asks-about-other-apps-data}

macOS có thể hỏi “Infinitary muốn truy cập dữ liệu từ các ứng dụng khác.”
Việc này xảy ra khi một lần tìm kiếm của thủy thủ chạm tới các tệp do ứng dụng khác giữ.
Công việc của Infinitary hiếm khi cần đến chúng, nên **Không cho phép** thường không sao.
Hồ sơ của tác vụ hiển thị “Đang chờ macOS” cho đến khi bạn trả lời, rồi lần tìm kiếm tiếp tục.

## Thiếu Claude Code {#claude-code-is-missing}

Để dùng gói đăng ký Claude, trước hết hãy cài Claude Code trên máy tính đó.
Nếu chưa có, Infinitary sẽ báo “Claude Code chưa được cài trên máy tính này. Hãy cài đặt để dùng Claude tại đây.”
Nếu bản của bạn quá cũ, ứng dụng nêu phiên bản cần có và bảo bạn chạy `claude update`.
Trên máy tính khác, Claude Code tự đăng nhập tại máy đó: hãy đăng nhập vào Claude Code tại đó một lần, và Infinitary sẽ dùng thông tin đăng nhập đó.

## Vẫn chưa giải quyết được {#still-stuck}

Xem [Nhận trợ giúp](/vi/get-help/).
Hãy cho biết bạn đã làm gì, bạn mong đợi điều gì, và điều gì đã xảy ra thay vào đó.
