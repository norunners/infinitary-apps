---
source:
  start:
    "d12644a3b9a4eb38"
  "#add-a-subscription":
    "94df10e72b4de4bf"
  "#name-your-accounts":
    "3efac4dd913976b8"
  "#more-than-one-claude-subscription":
    "4d8701f23ec98b6f"
  "#your-google-ai-plan-through-antigravity":
    "477c93a7179ac950"
  "#read-your-plans-allowance":
    "1ec09ec4907e7315"
  "#claude-code-access-through-a-hub":
    "d07234a332419e52"
  "#amazon-bedrock-through-your-organization":
    "7018e53e6dc805ec"
  "#choose-which-account-does-what":
    "6a1e6a723f6a7bfc"
  "#new-models":
    "b1f2cf4c64080fe7"
  "#when-an-allowance-runs-out":
    "16dffff33b0481de"
  "#saved-codex-resets":
    "3df18a1eafaf612a"
  "#sign-in-again":
    "8db1c0aa66b73938"
  "#custom-api":
    "2e1518e1d11daa32"
  "#your-organizations-certificates":
    "59b035e615342af2"
  "#reasoning-on-your-own-server":
    "84555c2cd7666ab4"
  "#a-custom-apis-allowance":
    "cb66cde74bd78cbc"
  "#a-spending-budget":
    "36b179f2be217c30"
  "#connections-from-a-file":
    "db93c0184ee2b71b"
  "#on-your-other-computers":
    "4687a2d45ad0cb59"
  "#usage":
    "b5ee4ecde9b11381"
  "#web-search":
    "10c7499e6c2c21a0"
  "#image-generation":
    "c71828a1d99f3fb1"
  "#long-conversations":
    "f756a03c1df3f4c5"
title: Gói đăng ký và hạn mức
description: Cách thêm các gói đăng ký AI của bạn, xem hạn mức gói của bạn còn lại bao nhiêu, và thủy thủ đoàn làm gì khi hết hạn mức.
---

Thuyền phó và thủy thủ đoàn của bạn làm việc thông qua các gói đăng ký AI bạn đã có.
Bạn quản lý chúng trong Cài đặt, ở mục **Trí tuệ**, trong danh sách **Gói đăng ký AI**.

## Thêm một gói đăng ký {#add-a-subscription}

1. Mở Cài đặt và chọn **Trí tuệ**.
2. Ở cuối **Gói đăng ký AI**, dưới **Thêm tài khoản**, chọn nhà cung cấp của bạn: Codex, Grok, Claude, Kimi Code, Copilot, OpenCode Go, OpenRouter hoặc Amazon Bedrock.
3. Đăng nhập theo cách nhà cung cấp yêu cầu.
   Một số nhà cung cấp mở trình duyệt của bạn, một số hiển thị một mã để nhập trên trang của họ, và một số nhận một khóa bạn dán vào.
4. Khi đăng nhập xong, tài khoản mới xuất hiện trong danh sách.

Bạn có thể thêm nhiều tài khoản của cùng một nhà cung cấp.
Khi đó nút của nhà cung cấp sẽ ghi, chẳng hạn, **Thêm một tài khoản Codex khác**.

Khi bạn đăng nhập vào một tài khoản khác ở đây, hàng mới của tài khoản đó hỏi một lần nơi sẽ dùng nó. Giữ nguyên lựa chọn **Tất cả dự án**, hoặc chọn **Dự án đã chọn** rồi đánh dấu các dự án bạn muốn.

## Đặt tên cho tài khoản {#name-your-accounts}

Mỗi tài khoản có một nhãn tên, để bạn phân biệt tài khoản cá nhân với tài khoản công việc.
Khi đăng nhập không cho biết tên tài khoản, một ô nhập tên sẽ mở để bạn gõ tên.
Để đổi tên sau này, mở menu của tài khoản và chọn **Đổi tên**.

Tài khoản Claude thì khác.
Mỗi tài khoản đăng nhập qua trang đăng nhập riêng của Claude Code trong trình duyệt của bạn, vào một thư mục Claude Code riêng trong thư mục chính của bạn, bên cạnh thư mục của chính Claude Code, nên bạn có thể thêm nhiều tài khoản.
Hàng của tài khoản cho biết ai đang đăng nhập và gói của họ, và không có **Đổi tên**.
Hàng đó cũng cho biết tài khoản dùng đăng nhập nào: một đăng nhập chỉ dành cho Infinitary, hay đăng nhập Claude mà terminal của bạn sử dụng.
Giới hạn của một gói đăng ký được tính cho mức sử dụng thông thường của một người.
Mỗi tài khoản phải là gói đăng ký Claude của chính bạn, và cùng một tài khoản Claude không thể được thêm hai lần.
Một tài khoản Claude được thêm trước thay đổi này vẫn dùng đăng nhập Claude của Terminal cho đến khi đăng nhập lại một lần; một thẻ sẽ yêu cầu lần đăng nhập đó, và đăng nhập của Terminal vẫn giữ nguyên.
Thiết lập Claude Code của riêng bạn, như hướng dẫn, kỹ năng và plugin, vẫn lấy từ thư mục Claude Code của bạn.

Khi một tài khoản Claude hết hạn mức, các tác vụ trên tài khoản đó tự chuyển, giữa các lượt, sang tài khoản Claude còn nhiều hạn mức nhất mà dự án của chúng được phép dùng, và mỗi cuộc trò chuyện tiếp tục ở đó.
Thuyền phó của bạn cũng chuyển như vậy, nhưng chỉ sang tài khoản được đặt **Tất cả dự án**, và Hoạt động ghi lại mỗi lần chuyển; không có gì chuyển ngược lại khi tài khoản đầu tiên được đặt lại.
Khi bạn chuyển thuyền phó sang nhà cung cấp khác từ một thẻ tạm dừng, một thẻ sẽ đề nghị chuyển về khi tài khoản ban đầu có thể phục vụ trở lại; nhấn **Ở lại trên nhà cung cấp hiện tại** để giữ nhà cung cấp hiện tại, và những lần khôi phục sau sẽ không hỏi nữa.
Nếu không tài khoản nào mà dự án được phép dùng còn hạn mức, công việc sẽ chờ đến lúc đặt lại.
Khi thuyền phó của bạn đề nghị trên một thẻ chuyển công việc Claude đang chờ sang tài khoản khác, thẻ đếm riêng các tác vụ dừng lại cho đến khi hạn mức đặt lại và các tác vụ đang rảnh, vốn cũng chuyển theo cùng một cú nhấp.

## Nhiều hơn một gói đăng ký Claude {#more-than-one-claude-subscription}

Trên máy tính này, hãy thêm một tài khoản Claude cho mỗi gói đăng ký Claude bạn có: mỗi tài khoản đăng nhập vào một thư mục riêng, như ở trên, để thủy thủ đoàn có thể dùng chúng song song.

Một máy tính chạy công việc cho bạn cũng giữ các tài khoản Claude của nó theo cách tương tự.
Dưới máy tính đó trong **Cài đặt → Trí tuệ**, nhấn **Claude** dưới **Thêm tài khoản**, mở liên kết, đăng nhập Claude trong trình duyệt của bạn, rồi dán mã Claude hiển thị vào ô: mã được gửi đến máy tính đó một lần.
Mỗi tài khoản giữ đăng nhập của nó trong một thư mục riêng ở đó, nên đăng nhập Claude mà terminal ở đó sử dụng vẫn giữ nguyên.
Để thêm một gói đăng ký Claude khác ở đó, nhấn **Thêm một tài khoản Claude khác** và đăng nhập theo cách tương tự.
Công việc chạy trên máy tính đó dùng các tài khoản Claude của chính máy tính đó, trước tiên là tài khoản được đặt **Ưu tiên cho công việc thủy thủ đoàn**, sau đó là tài khoản còn nhiều hạn mức nhất để dùng.
Công việc ở đó chỉ dùng những tài khoản ở đó có **Dùng cho** bao gồm dự án của công việc.
Khi một tài khoản ở đó hết hạn mức giữa chừng một tác vụ, các tác vụ trên tài khoản đó tự chuyển, giữa các lượt, sang một tài khoản Claude khác ở đó còn hạn mức mà dự án của chúng được phép dùng, và công việc vẫn ở trên máy tính đó.
**Ngắt kết nối** đăng xuất thư mục của tài khoản đó ở đó.

Một tài khoản Claude được kết nối ở đó trước thay đổi này vẫn giữ đăng nhập của terminal, với **Đăng nhập Claude trên** và tên máy tính đó dưới tên tài khoản.
Thuyền phó của bạn hỏi một lần trên một thẻ để đăng nhập lại tài khoản đó: nhấn **Đăng nhập**, mở liên kết và dán mã, và tài khoản sẽ chuyển vào một thư mục riêng ở đó.
Thẻ nêu tên tổ chức mà tài khoản đăng nhập gần nhất, và hỏi lại nếu một lần đăng nhập vẫn để tài khoản ở đăng nhập của terminal.
Nếu bạn cất thẻ đi trước, tài khoản vẫn có nút **Đăng nhập** riêng trên hàng của nó ở đó.
Xem [Một máy tính chạy công việc](/vi/your-other-computers/#a-computer-that-runs-work).

Mỗi tài khoản Claude phải là gói đăng ký của chính bạn.
Điều khoản của Anthropic không cho phép dùng chung một đăng nhập, và giới hạn gói của Anthropic được tính cho mức sử dụng thông thường của một cá nhân.

## Gói Google AI của bạn qua Antigravity {#your-google-ai-plan-through-antigravity}

Antigravity chỉ chạy các thủy thủ của bạn, không bao giờ chạy thuyền phó.
Infinitary chạy Antigravity CLI đúng như Google phát hành và giao cho mỗi thủy thủ trọn một tác vụ, đúng cách dùng mà điều khoản của Google và [câu trả lời của Google trên trình theo dõi vấn đề của Antigravity CLI](https://github.com/google-antigravity/antigravity-cli/issues/2065) cho phép.
Nút của nó nằm cùng các gói đăng ký được đánh dấu **chỉ dành cho thủy thủ đoàn**, và thuyền phó của bạn chạy trên một gói đăng ký khác.
Nếu thuyền phó đang dùng một mô hình Antigravity, Infinitary chuyển nó sang lựa chọn tự động trong các gói đăng ký khác của bạn ở lần khởi động tiếp theo, và một thẻ nêu tên mô hình mới; nếu chưa kết nối gói đăng ký nào khác, màn hình đầu tiên sẽ đề nghị bạn kết nối một gói.

Nếu Antigravity CLI (`agy`) của Google đã được cài trên máy tính của bạn, **Thêm tài khoản** cũng có **Antigravity**, để các thủy thủ có thể làm việc trên các mô hình Gemini trong gói Google AI của bạn.
Infinitary chạy Antigravity CLI, thứ Google cài riêng với ứng dụng và IDE Antigravity.
Nếu chưa có, nút **Antigravity** sẽ mờ đi với **hãy cài đặt Antigravity CLI trước**, và liên kết **Cài đặt Antigravity CLI** bên cạnh mở [trang cài đặt của Google](https://antigravity.google/docs/getting-started/?tab=cli).
Trên máy Mac có ứng dụng hoặc IDE Antigravity nhưng chưa có Antigravity CLI, nút sẽ nói rõ điều đó khi bạn dừng con trỏ trên nó.

Một máy tính đã ghép nối chạy công việc cũng có thể dùng bản cài Antigravity và đăng nhập Google của chính nó.
Chọn **Antigravity** dưới các nút **Thêm tài khoản** của máy tính đó sau khi cập nhật cả hai máy tính.
Trước khi bạn đăng nhập, Infinitary cho thấy điều khoản của Google nói gì: điều khoản cho phép một ứng dụng khác chạy Antigravity mà không sửa đổi, chỉ các thủy thủ của bạn chạy trên đó, và nếu Google cho rằng một cách sử dụng vi phạm điều khoản, Google có thể tạm ngưng quyền truy cập Antigravity của bạn, và bạn có thể khiếu nại.
Khi công việc của một thủy thủ quay về kèm lời từ chối của nhà cung cấp, như việc tạm ngưng đó, thuyền phó của bạn chuyển tác vụ sang nhà cung cấp khác và giữ tài khoản đó, nên không có công việc mới nào của thủy thủ đoàn bắt đầu ở đó và công việc đang có trên đó sẽ chờ; một thẻ trích lời nhà cung cấp, và **Tiếp tục công việc của thủy thủ đoàn ở đó** trên thẻ đó kết thúc việc giữ lại. Tài khoản mà chính thuyền phó của bạn đang chạy trên đó không bao giờ bị giữ theo cách này.
Infinitary dùng tài khoản Google mà Antigravity CLI đang đăng nhập trên mỗi máy tính và không lưu đăng nhập riêng nào, nên không bao giờ thấy mật khẩu hay mã thông báo của bạn.
Nếu Antigravity CLI chưa đăng nhập, **Đăng nhập bằng Google** sẽ bắt đầu đăng nhập riêng của nó: mở liên kết Google và dán mã vào Cài đặt, trên máy chính nếu đó là máy tính chạy công việc.
Mỗi máy tính kết nối một tài khoản Antigravity, tài khoản này phải là gói Google AI của chính bạn, và hàng của nó hiển thị cấp gói và tên bạn đặt, không bao giờ hiển thị địa chỉ Google của bạn.
Để dùng một tài khoản Google khác, hãy đăng nhập Antigravity CLI bằng tài khoản đó trên máy tính; Infinitary sẽ theo nó.
Hãy dừng mọi công việc trên Antigravity ở máy tính đó trước, vì Antigravity CLI đang chạy có thể ghi lại tài khoản cũ.
Nếu bạn đã kết nối nhiều hơn một tài khoản Antigravity trên một máy tính, Infinitary giữ tài khoản đang hoạt động, gỡ các tài khoản khác, xóa các đăng nhập Antigravity mà nó từng lưu và một thẻ sẽ báo điều đó.
Infinitary hỏi Antigravity xem gói của bạn cung cấp những mô hình Gemini nào ngay sau khi bạn đăng nhập, khi khởi động, vài giờ một lần và khi bạn mở **Trí tuệ** trong Cài đặt, mà không gửi tin nhắn nào, nên mô hình Google thêm vào gói của bạn sẽ tự xuất hiện.
Các mô hình Orchestrator của Antigravity không được đưa vào vì chúng chỉ hoạt động bên trong Antigravity.
Hạn mức của nó được đọc mỗi năm phút khi đội của bạn làm việc trên đó, và khi bạn mở **Trí tuệ** hoặc nhấn **Làm mới**.

## Xem hạn mức gói của bạn {#read-your-plans-allowance}

<img class="picture-dark" src="/pictures/subscriptions-dark.webp" alt="Cài đặt, mục Trí tuệ: hai tài khoản trong Gói đăng ký AI, Codex và Claude, mỗi tài khoản có một đồng hồ theo phiên và một đồng hồ theo tuần, cùng một lượt đặt lại đã lưu trên tài khoản Codex, tiếp theo là các nút Thêm tài khoản, hàng Tệp kết nối và Mô hình của thuyền phó." width="1048" height="524" />
<img class="picture-light" src="/pictures/subscriptions-light.webp" alt="Cài đặt, mục Trí tuệ: hai tài khoản trong Gói đăng ký AI, Codex và Claude, mỗi tài khoản có một đồng hồ theo phiên và một đồng hồ theo tuần, cùng một lượt đặt lại đã lưu trên tài khoản Codex, tiếp theo là các nút Thêm tài khoản, hàng Tệp kết nối và Mô hình của thuyền phó." width="1048" height="524" />

Mỗi tài khoản hiển thị một đồng hồ nhỏ cho mỗi hạn mức mà nhà cung cấp có, chẳng hạn theo phiên và theo tuần.
Con số là phần còn lại.
Đặt con trỏ lên một đồng hồ để xem khi nào hạn mức được đặt lại.

- Thanh chuyển sang màu hổ phách khi bạn đi nhanh hơn thời gian: dùng nhanh hơn mức đều đặn đủ kéo dài đến lúc đặt lại.
- Con số chuyển sang màu hổ phách khi dưới một nửa, và màu đỏ khi dưới một phần năm.
- Bên cạnh các đồng hồ, một cụm từ tóm tắt tài khoản: **đúng nhịp**, **hết sau** một khoảng thời gian, hoặc **hiện đã hết**.
- **tính đến 3 giờ trước** nghĩa là lần đọc gần nhất đã cũ, nên các con số của nó bị làm mờ.
  Một lần đọc Claude vẫn cũ trong lúc Claude từ chối đăng nhập đã lưu hoặc yêu cầu Infinitary chờ, vì khi đó Infinitary ngừng đọc.
  Hạn mức được đọc lại khi đăng nhập thay đổi hoặc có công việc chạy trên tài khoản đó, sau thời gian chờ của Claude, hoặc khi bạn nhấn **Làm mới**.
  Trong lúc Claude từ chối đăng nhập, Infinitary cũng yêu cầu Claude Code gia hạn đăng nhập mỗi 30 phút, và đọc lại khi việc gia hạn thành công.
- Dấu gạch ngang nghĩa là hạn mức đó chưa được đọc.
- Một tài khoản Codex có [lượt đặt lại đã lưu](#saved-codex-resets) cho biết số lượt dưới các đồng hồ.

**Làm mới**, ở đầu danh sách, đọc lại mọi hạn mức.
Infinitary không đọc hạn mức của OpenRouter, hay của một API tùy chỉnh không có trình đọc hạn mức, và hàng đó sẽ nói rõ điều này.
Amazon Bedrock tính phí theo mức dùng trên tài khoản AWS của bạn.
OpenRouter, Amazon Bedrock và mỗi API tùy chỉnh không có trình đọc hạn mức hiển thị số tiền đã chi trong tháng dương lịch này, theo ước tính của Infinitary từ công việc nó đã ghi lại trên bất kỳ máy tính nào của bạn.
Dòng này đếm các câu trả lời không có giá hoặc không báo số token, và không bao giờ coi chúng là miễn phí.
Khi một mô hình của API tùy chỉnh chưa có giá, dòng này nêu tên nó, và **Thêm giá** mở **Tên và giá** của mô hình đó trong **Sửa**.
Ước tính chỉ để tham khảo, không phải hóa đơn: hóa đơn của nhà cung cấp mới là con số cuối cùng.

### Quyền truy cập Claude Code qua một hub {#claude-code-access-through-a-hub}

Khi cài đặt Claude Code của công ty bạn cấp quyền truy cập qua hub riêng của công ty, hàng **Quyền truy cập Claude Code** không tự đọc được hạn mức đó.
Chọn **Trình đọc hạn mức** trong menu của hàng, hoặc tìm **Đặt trình đọc hạn mức**, rồi gõ một lệnh hỏi hub của bạn xem còn lại bao nhiêu.
**Kiểm tra ngay** chạy lệnh một lần và cho thấy kết quả đọc được.
**Lưu** hiển thị toàn bộ lệnh trước, và chỉ **Chạy và lưu** mới đặt lệnh.
Sau đó Infinitary chạy lệnh mỗi năm phút và khi bạn nhấn **Làm mới**, từ thư mục chính của bạn trên máy tính giữ tài khoản, và dừng lệnh sau một phút.
Hàng hiển thị kết quả đọc được, lần đọc đã cũ bao lâu, và một nhãn **Trình đọc**.
Khi hub từ chối công việc, Infinitary chạy trình đọc ngay lập tức, và một hạn mức đọc được ở mức 0% sẽ tạm dừng tài khoản cho đến khi hạn mức đó được đặt lại.

Lệnh in ra một lần đọc dưới dạng JSON:

```json
{"windows":[{"id":"seven_day","left_percent":62,"resets_at":"2026-12-07T17:00:00Z","window_seconds":604800}],"plan":"optional"}
```

Mỗi khung cần một `id` và một `left_percent` từ 0 đến 100; `resets_at`, `window_seconds` và `label` là tùy chọn.
Các id `five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet` và `monthly` giữ ý nghĩa thông thường của chúng, và mọi id khác được tính cho toàn bộ tài khoản.
Khi lệnh thất bại hoặc in ra bất cứ thứ gì khác, hàng giữ lần đọc gần nhất kèm độ cũ của nó, không bao giờ hiển thị số không.

## Amazon Bedrock qua tổ chức của bạn {#amazon-bedrock-through-your-organization}

Khi bạn thêm Amazon Bedrock, Infinitary hỏi các yêu cầu của nó nên đi đâu: **Trực tiếp đến AWS** hay **Địa chỉ của tổ chức tôi**.
Gõ địa chỉ của tổ chức bạn, và Infinitary hiển thị máy chủ của địa chỉ đó và mạng mà nó thuộc về: máy tính này, mạng của tổ chức bạn hay internet công cộng.
Nhấn **Gửi yêu cầu đến đó** để chấp thuận.
Sau đó các yêu cầu chỉ đi đến địa chỉ đó, chỉ khi tên của nó vẫn trỏ đến mạng đó, và chỉ khi chứng chỉ của nó là chứng chỉ máy tính của bạn tin cậy.
Các yêu cầu Amazon Bedrock, kể cả những yêu cầu gửi trực tiếp đến AWS, không còn đi qua proxy được đặt trong môi trường máy tính của bạn.
Nếu địa chỉ của tổ chức bạn tự ký các yêu cầu, hãy chọn **Không cần khóa: địa chỉ của tổ chức tôi sẽ ký các yêu cầu** thay vì một hồ sơ cấu hình hay một khóa.
Khi Claude Code trên máy tính của bạn đã dùng Amazon Bedrock, phần đăng nhập bắt đầu với địa chỉ, vùng và hồ sơ cấu hình của nó được điền sẵn, và cho biết chúng lấy từ đâu.
Sau đó hàng của tài khoản cho biết các yêu cầu của nó được **gửi qua** địa chỉ nào.

## Chọn tài khoản nào làm việc gì {#choose-which-account-does-what}

Mở menu của tài khoản, ba dấu chấm trên hàng của nó, để có các lựa chọn sau.
Các cài đặt của tài khoản nằm đầu tiên, mỗi cài đặt có một công tắc cho biết nó đang bật hay không; chọn một cài đặt sẽ bật hoặc tắt nó và giữ menu mở.

- **Ưu tiên cho công việc thủy thủ đoàn** khiến thủy thủ đoàn dùng tài khoản này trước.
  Một dấu ✱ đánh dấu tài khoản đó.
- **Đang tạm dừng** dừng mọi công việc trên tài khoản này trong lúc công tắc của nó bật.
- **Dùng cho** đặt những dự án nào được dùng tài khoản này: **Tất cả dự án**, mặc định, hoặc **Dự án đã chọn**, được đánh dấu trong một danh sách mở ra dưới hàng.
  Một tài khoản bị giới hạn cho biết số dự án, chẳng hạn **2 dự án**.
  Tìm theo tên hoặc mã của dự án, hoặc dùng **Chọn tất cả đang hiện**.
- **Ngắt kết nối** gỡ tài khoản khỏi Infinitary.

Công việc của một dự án chỉ dùng những tài khoản được đặt **Tất cả dự án** hoặc có liệt kê dự án đó, trên máy tính này và trên các máy tính khác của bạn.
Công việc không gắn với dự án nào, chẳng hạn cuộc trò chuyện của chính thuyền phó, chỉ dùng những tài khoản được đặt **Tất cả dự án**, và thuyền phó ở lại trên tài khoản bạn chọn cho nó.
Khi không tài khoản nào được phép chạy một dự án, công việc của dự án đó sẽ chờ, và một dòng trong Hoạt động cho biết dự án nào và nơi để cho phép một tài khoản.

Khi bạn có từ hai tài khoản trở lên của nhà cung cấp mà thuyền phó đang dùng, Cài đặt cho phép bạn chọn tài khoản mà thuyền phó trả lời trên đó.
Một nhãn **thuyền phó** đánh dấu tài khoản đó.

## Mô hình mới {#new-models}

Khi một nhà cung cấp bắt đầu cung cấp một mô hình mới cho một trong các tài khoản của bạn, mô hình đó xuất hiện dưới **Không dùng** trong **Mô hình**, và một dòng trong Hoạt động sẽ báo điều đó.
Infinitary kiểm tra các mô hình của mỗi tài khoản khi khởi động, khoảng bốn giờ một lần, ngay sau khi gói của bạn thay đổi, và khi bạn mở **Trí tuệ**.
Một lần kiểm tra không gửi yêu cầu nào, nên không dùng chút hạn mức nào của bạn.
Amazon Bedrock và các kết nối API tùy chỉnh không được kiểm tra theo cách này.
Để kiểm tra một tài khoản ngay lập tức, mở menu **⋯** của tài khoản và chọn **Kiểm tra mô hình mới**.
Việc này không dùng hạn mức, và sau đó hàng sẽ ghi **Vừa kiểm tra xong** hoặc lý do lần kiểm tra không chạy được.

## Khi một hạn mức hết {#when-an-allowance-runs-out}

Thủy thủ đoàn của bạn tự tiếp tục.
Công việc mới được giao cho một mô hình còn hạn mức.
Nếu không còn mô hình nào ở mức đó, công việc của thủy thủ đoàn chuyển sang một mô hình yếu hơn hoặc chờ đến khi hạn mức được đặt lại.

Khi tài khoản riêng của thuyền phó hết hạn mức, thuyền phó trước tiên chuyển sang một tài khoản khác của cùng nhà cung cấp còn hạn mức.
Nếu không có, một thẻ sẽ báo **Thuyền phó của bạn đã dùng hết hạn mức**.
Lời nhắn của bạn được giữ chờ, và không có gì bị mất.
Trên thẻ, bạn có thể chọn **Kiểm tra lại hạn mức**, chuyển thuyền phó sang nhà cung cấp khác, hoặc **Mở cài đặt**.
Nếu lần kiểm tra lại cho thấy không có gì thay đổi, thẻ cũng đề nghị thử lại nhà cung cấp của bạn, chẳng hạn **Thử lại Claude**, cho trường hợp thuyền phó kết nối được nhà cung cấp đó qua một đăng nhập khác; nếu hạn mức vẫn đã hết, thuyền phó lại tạm dừng.

Một số nhà cung cấp có thể tiếp tục trả lời bằng tín dụng bạn thiết lập với họ.
Với tài khoản Claude hoặc Codex, menu có **Tiếp tục dùng tín dụng**.
Khi đó thủy thủ đoàn chỉ dùng tín dụng sau khi đã dùng hết mọi hạn mức có sẵn trong gói.
Infinitary không bao giờ mua tín dụng hay đặt giới hạn cho tín dụng; việc đó do trang của chính nhà cung cấp đảm nhận.

### Lượt đặt lại Codex đã lưu {#saved-codex-resets}

ChatGPT có thể cấp cho một tài khoản Codex các lượt đặt lại đã lưu.
Mỗi lượt nạp đầy một hạn mức trước khi hạn mức đó tự đặt lại.
Hàng của tài khoản cho biết tài khoản có bao nhiêu lượt và dùng ở đâu, chẳng hạn “1 lượt đặt lại đã lưu · dùng trên chatgpt.com”.

Khi có thể dùng một lượt ngay, menu của tài khoản có **Dùng một lượt đặt lại đã lưu**.
Thẻ báo một hạn mức đã hết cũng cho biết điều đó, với cùng nút đó và một liên kết đến trang sử dụng trên chatgpt.com.
Sau đó Infinitary để Codex trên máy tính của bạn dùng lượt đặt lại sắp hết hạn trước tiên.
Việc này cần Codex 0.143 trở lên, và ở lần đầu, Codex sẽ yêu cầu bạn đăng nhập vào tài khoản ChatGPT đó.
Một lượt đặt lại đã dùng thì không thể lấy lại.
Hoạt động cho biết điều gì đã xảy ra, và còn lại bao nhiêu lượt.

Infinitary cũng có thể dùng các lượt này mà không cần bạn nhấn.
Bật **Tự động dùng lượt đặt lại đã lưu** trong menu của tài khoản, hoặc trên thẻ đó; tùy chọn này tắt cho đến khi bạn bật.
Khi đó Infinitary chỉ dùng một lượt khi có công việc đang chờ và không tài khoản nào còn chỗ, và chỉ khi chờ hạn mức nạp lại sẽ mất lâu.
Các tài khoản còn hạn mức luôn được dùng trước.
Hoạt động ghi lại mỗi lần một lượt được dùng.

## Đăng nhập lại {#sign-in-again}

Một đăng nhập có thể hết hiệu lực.
Khi đó, hàng của tài khoản ghi **đăng nhập lại** và hiển thị nút **Đăng nhập**.
Chọn nút đó và đăng nhập như lần đầu tiên.
Việc này gia hạn đúng tài khoản đó, giữ nguyên nhãn tên và các lựa chọn của nó.
Thuyền phó của bạn cũng hỏi trên một thẻ, thẻ này nêu tên máy tính khi tài khoản nằm trên một máy tính khác chạy công việc.

## API tùy chỉnh {#custom-api}

Nếu tổ chức của bạn chạy máy chủ AI riêng, hãy chọn **API tùy chỉnh** dưới **Thêm tài khoản**.
Đặt cho nó một tên, địa chỉ của máy chủ, một khóa nếu cần, và các mô hình sẽ dùng.
**Lấy từ máy chủ** liệt kê các mô hình của máy chủ: gõ vào **Lọc mô hình** để thu hẹp danh sách, nhấn một mô hình để thêm hoặc nhấn lần nữa để bỏ đi, hoặc nhấn **Thêm N mục đang hiện** để thêm mọi mô hình trò chuyện mà danh sách đang hiển thị.
Mỗi mô hình bạn thêm từ danh sách sẽ nhận kích thước ngữ cảnh và đầu ra mà máy chủ nêu. Khi danh sách mô hình của máy chủ không nêu kích thước nào, như máy chủ LiteLLM, Infinitary đọc thêm thông tin mô hình của LiteLLM một lần để lấy kích thước; kích thước bạn tự nhập luôn được giữ nguyên.
Khi máy chủ không nêu kích thước nào, mô hình có cấu hình suy luận nêu kích thước trong danh mục sẽ hiện **Dùng các kích thước này**, nút này điền cả hai để bạn thay đổi; giới hạn riêng của máy chủ bạn có thể thấp hơn của danh mục.
**Lưu** kiểm tra từng mô hình trước khi thủy thủ đoàn có thể dùng.
Sau đó bạn chọn trên bảng **Mô hình** xem thủy thủ đoàn có dùng các mô hình này hay không.

### Chứng chỉ của tổ chức bạn {#your-organizations-certificates}

Nếu máy chủ của tổ chức bạn dùng chứng chỉ do cơ quan cấp chứng chỉ riêng của tổ chức cấp, **Lưu** sẽ báo không xác minh được chứng chỉ của máy chủ và hiện **Chứng chỉ tổ chức**.
Hãy chọn tệp chứng chỉ CA của tổ chức bạn ở đó: tệp `.pem`, `.crt` hoặc `.cer`, kể cả dạng nhị phân mà Windows xuất ra.
Infinitary liệt kê từng chứng chỉ CA trong tệp và nêu tên từng chứng chỉ bị bỏ ra: chứng chỉ riêng của một máy chủ, chứng chỉ đã hết hạn hoặc một bản sao thứ hai.
Đánh dấu **Tôi chỉ chấp thuận các chứng chỉ này cho kết nối riêng tư này** rồi nhấn **Lưu**: chỉ các chứng chỉ CA trong danh sách được lưu, và chỉ kết nối này tin cậy chúng.
Nếu tệp bị từ chối, dòng dưới trường sẽ nói lý do, chẳng hạn tệp có khóa riêng tư hoặc là một gói PKCS #7.

### Suy luận trên máy chủ riêng của bạn {#reasoning-on-your-own-server}

Khi không **Cấu hình suy luận** nào phù hợp với một mô hình, hãy giữ lựa chọn **Tìm khi kiểm tra** để Lưu tìm một cài đặt mà máy chủ làm theo.
Lưu giữ lại một cài đặt sau khi quan sát thấy suy luận của mô hình thay đổi và kiểm tra các mức mà cài đặt đó cung cấp, hoặc, với các mức máy chủ của bạn liệt kê, sau khi máy chủ chấp nhận chúng, như bên dưới. Lưu có thể gửi thêm tối đa bốn yêu cầu dò tìm ngắn cho mỗi mô hình; một máy chủ trả phí có thể tính tiền cho các yêu cầu này.
Khi Lưu tìm thấy một cài đặt, dòng của mô hình ghi **Theo mức suy luận của bạn**, hoặc **Bật suy luận ở mọi mức** khi máy chủ chỉ có một công tắc.
Khi danh sách mô hình của máy chủ nêu các mức suy luận của một mô hình, dòng của mô hình đó ghi **Máy chủ liệt kê** và các mức đó, và Lưu thử đúng các mức đó, kể cả **Rất cao** và **Tối đa**, mỗi mức hai yêu cầu ngắn. Khi đó mô hình chỉ cung cấp những mức được liệt kê mà máy chủ đã chấp nhận; một mức máy chủ đã từ chối được nêu trên dòng sau **Không được cung cấp: máy chủ từ chối**.
Nếu không phản hồi nào cho thấy cài đặt làm thay đổi suy luận của mô hình, như trên một máy chủ ẩn suy luận, mô hình vẫn cung cấp những mức được liệt kê mà máy chủ đã chấp nhận, và dòng của nó ghi **Đã gửi mức · không hiển thị suy luận**.
Chọn **Của riêng mô hình · không gửi gì** để bỏ qua việc dò tìm. Nếu bạn chọn mục này hoặc Lưu không tìm thấy gì, Infinitary không gửi cài đặt suy luận nào.
Khi đó bảng **Mô hình** hiển thị suy luận của mô hình là **Mặc định của mô hình**: mô hình suy luận hay không là do máy chủ của nó quyết định.
Nếu **Lưu** thấy mô hình vẫn suy luận, dòng của nó hiển thị **Tự suy luận**.
Nếu máy chủ của bạn từ chối các cài đặt mà **Cấu hình suy luận** của một mô hình gửi nhưng vẫn phản hồi khi không có chúng, **Lưu** sẽ báo điều đó dưới phần suy luận của mô hình ấy và giữ nguyên cấu hình bạn đã chọn.
Nhấn **Tìm khi kiểm tra** ở đó để Lưu tìm một cài đặt mà máy chủ làm theo; khi đó **Lưu giữ bộ nhớ đệm** chuyển sang **Không**, vì yêu cầu được phản hồi không gửi cài đặt bộ nhớ đệm nào.

**Lưu giữ bộ nhớ đệm** chỉ đưa ra những tùy chọn mà giao thức của mô hình và **Cấu hình suy luận** của nó cho phép, và một dòng bên dưới cho biết vì sao các tùy chọn còn lại bị tắt.
Trên Chat Completions hoặc Responses, **Ngắn** và **Dài** cần một cấu hình có lưu bộ nhớ đệm ở đó, dù máy chủ vẫn có thể tự lưu bộ nhớ đệm; trên Anthropic Messages, **Dài** cần một cấu hình có bộ nhớ đệm một giờ; một cấu hình đã chọn thiếu tùy chọn nào thì sẽ nói rõ.

### Hạn mức của một API tùy chỉnh {#a-custom-apis-allowance}

Khi một API tùy chỉnh kết nối bằng **Kết nối bằng → Lệnh lấy mã thông báo**, nó cũng có thể có một **Trình đọc hạn mức**: một lệnh hỏi máy chủ xem còn lại bao nhiêu hạn mức và in ra dưới cùng dạng JSON như [trình đọc cho quyền truy cập Claude Code](#claude-code-access-through-a-hub).
Ô này nằm dưới lệnh lấy mã thông báo, và **Xem định dạng JSON** mở định dạng JSON đó.
**Lưu** hiển thị toàn bộ trình đọc bên cạnh lệnh lấy mã thông báo và chấp thuận cả hai; chỉ đổi trình đọc thì không kiểm tra lại mô hình nào.
Sau đó Infinitary chạy trình đọc mỗi năm phút, và kết nối hiển thị kết quả đọc được, lần đọc đã cũ bao lâu, và một nhãn **Trình đọc**.
Khi đó thủy thủ đoàn cân nhắc các mô hình của kết nối đó theo hạn mức còn lại, giống như với một gói đăng ký.
Khi máy chủ từ chối công việc vì quá nhiều yêu cầu, Infinitary chạy trình đọc ngay lập tức, và một hạn mức đọc được ở mức 0% sẽ tạm dừng kết nối cho đến khi hạn mức đó được đặt lại.
Không có trình đọc, hạn mức của kết nối vẫn chưa biết.

### Ngân sách chi tiêu {#a-spending-budget}

OpenRouter, Amazon Bedrock và một API tùy chỉnh không có trình đọc hạn mức có thể dùng ngân sách chi tiêu thay thế: một số tiền bằng đô la Mỹ mỗi ngày, mỗi tuần hoặc mỗi tháng.
Đặt ngân sách từ menu của tài khoản bằng **Ngân sách chi tiêu**, từ nút **Ngân sách** hoặc **Sửa** của một API tùy chỉnh, hoặc bằng **Đặt ngân sách chi tiêu** trong tìm kiếm lệnh.
Một ngày bắt đầu lúc nửa đêm, một tuần vào thứ Hai và một tháng vào ngày 1, theo giờ của máy tính này.
Infinitary tính số tiền tài khoản đã tiêu trong khoảng thời gian đó từ giá của từng mô hình, trên bất kỳ máy tính nào của bạn, và thủy thủ đoàn cân nhắc tài khoản đó giống như cân nhắc hạn mức của một gói đăng ký.
Khi mức chi tiêu còn chậm hơn nhịp đều đến cuối kỳ, thủy thủ đoàn dùng tài khoản đó nhiều hơn; khi đã vượt nhịp, thủy thủ đoàn dùng các tài khoản khác trước.
Khi ngân sách đã tiêu hết, tài khoản tạm dừng cho đến khi ngày, tuần hoặc tháng tiếp theo bắt đầu.
Nếu có từ hai tài khoản OpenRouter hoặc Amazon Bedrock trở lên, hãy đặt ngân sách cho từng tài khoản: cho đến khi tài khoản nào cũng có ngân sách, tất cả đều được cân nhắc như khi không có ngân sách.
Một API tùy chỉnh trước hết cần có giá hoặc **Miễn phí** trên mọi mô hình, và một API tùy chỉnh có toàn bộ mô hình **Miễn phí** thì không có gì để tính.
Khi có câu trả lời không có giá hoặc không có số token, hàng sẽ ghi rằng số tiền ít nhất là con số đang hiển thị; khi chưa có câu trả lời nào có giá, tài khoản được cân nhắc như khi không có ngân sách.
Nếu có trình đọc hạn mức, trình đọc hạn mức được ưu tiên hơn ngân sách.
Mục **Vì sao chọn mô hình này** và thẻ báo hết hạn mức đều nêu tên ngân sách.

### Kết nối từ một tệp {#connections-from-a-file}

Nếu bạn đã lưu các kết nối của mình trong một tệp theo định dạng `models.json` của Pi, Infinitary có thể đọc chúng từ tệp đó.
Trên hàng **Tệp kết nối** dưới **Gói đăng ký AI**, nhấn **Chọn tệp** và chọn tệp.
Infinitary chỉ đọc tệp: không bao giờ thay đổi tệp, và không bao giờ dùng khóa được ghi trong tệp.

Mỗi kết nối mà tệp định nghĩa xuất hiện với dấu **Từ tệp của bạn** và **Chưa được chấp thuận**.
Nhấn **Chấp thuận**, gõ khóa riêng của máy tính này và mọi kích thước mô hình mà tệp bỏ trống, rồi nhấn **Lưu**, thao tác này kiểm tra từng mô hình.

Sau đó Infinitary theo dõi tệp.
Một tên hoặc giá mới được áp dụng ngay, và một giới hạn thay đổi sẽ khiến mô hình đó được kiểm tra lại.
Một địa chỉ, giao thức hoặc tiêu đề (header) thay đổi sẽ tạm dừng kết nối cho đến khi bạn nhấn **Chấp thuận lại**.
Một kết nối bị xóa khỏi tệp sẽ được tạm dừng, không bao giờ bị xóa.
**Ngừng đọc** ngừng theo dõi tệp, và các kết nối bạn đã chấp thuận vẫn được giữ.

### Trên các máy tính khác của bạn {#on-your-other-computers}

Khi một máy tính khác chạy công việc cho bạn, hàng của một kết nối tùy chỉnh có nút **Dùng**, kèm tên máy tính đó.
Bạn gõ khóa riêng của máy tính đó, và máy tính đó tự giữ khóa; máy tính này không giữ bản sao nào.
Với khóa đó, máy tính kia kiểm tra mô hình đầu tiên mà máy tính này đã kiểm tra, rồi dùng lại các lần kiểm tra của máy tính này cho những mô hình khác có trong danh sách mô hình của chính nó; mọi mô hình khác nó tự kiểm tra.
Những thay đổi sau này của kết nối cũng được áp dụng ở đó.
Xem [Các máy tính khác của bạn](/vi/your-other-computers/).

## Sử dụng {#usage}

Cài đặt → **Sử dụng** cho thấy thuyền phó và thủy thủ đoàn đã dùng bao nhiêu, trên mọi dự án.
Mục này mở ở chế độ **$ ước tính**; dưới **Hiển thị sử dụng theo** bạn có thể chuyển sang **Token**.
Chọn một **Khoảng thời gian** và loại **Công việc** cần tính.
Số đô la ước tính là chỉ dẫn về giá trị, không phải hóa đơn.

**Chi phí trên mỗi tác vụ** vẽ biểu đồ chi phí của một tác vụ đã xong, kể cả các lượt rà soát của nó.
Mỗi điểm là trung vị của các tác vụ đã xong trong bảy ngày trước điểm đó, và dải màu chứa nửa giữa của các tác vụ đó.
Một đường đi lên nghĩa là các tác vụ đang tốn nhiều công sức hơn trước.
**Dự án** và **Loại** thu hẹp biểu đồ về phần công việc bạn muốn so sánh.

**Tác vụ gần đây** liệt kê mức dùng của từng tác vụ.
Dùng **Sắp xếp** để hiển thị các tác vụ mới nhất hoặc chi phí ước tính cao nhất trước; **Xem thêm** thêm mười tác vụ mỗi lần.

**Wrapped**, ở góc trên bên phải của Sử dụng, vẽ một bức ảnh về những gì thủy thủ đoàn đã làm, để bạn đăng lên.
Vào tháng Mười Hai, nút **Wrapped** trên thanh trên cùng cũng mở mục này, và thuyền phó có thể đưa ra khi bạn muốn xem.
Chọn **Bố cục**, **Màu sắc** và **Khoảng thời gian**, và thêm tên của bạn nếu muốn.
Nhấn vào một con số trên ảnh để đổi sang một con số khác vào vị trí đó; **Đặt lại con số** đưa chúng về như cũ.
**Lưu ảnh…** hỏi nơi lưu, bắt đầu từ thư mục Tải về, và **Sao chép ảnh** đưa ảnh vào bộ nhớ tạm.
Wrapped ghi nhớ các lựa chọn của bạn cho lần sau.
Ảnh được vẽ trên máy tính của bạn, và không có gì được tải lên.

Dưới **Trí tuệ**, **Hỏi trước khi tác vụ chi nhiều hơn** đặt một số tiền.
Một tác vụ vượt quá số tiền đó sẽ dừng ở một điểm an toàn và hỏi bạn trên một thẻ trước khi chi thêm.

## Tìm kiếm trên web {#web-search}

Dưới **Trí tuệ**, sau **Mô hình**, **Tìm kiếm trên web** liệt kê những gì thủy thủ đoàn của bạn có thể dùng để tìm kiếm trên web, mỗi mục có một công tắc.

- **Codex** tìm kiếm bằng gói Codex của bạn và tính vào hạn mức của gói; truy vấn của thủy thủ đoàn được gửi tới OpenAI. Mục này hiện khi có một gói đăng ký Codex được kết nối.
- **Claude** tìm kiếm bằng gói Claude của bạn và tính vào hạn mức của gói; truy vấn được gửi tới Anthropic. Mục này hiện khi có một gói đăng ký Claude được kết nối.
- **Brave Search** và **Exa** xuất hiện khi bạn thêm chúng bằng khóa API của riêng bạn, sau các gói của bạn; truy vấn của chúng được gửi tới dịch vụ đó, tính phí vào khóa của bạn.
- **Exa Free** là tìm kiếm công khai miễn phí của Exa, không cần tài khoản; Exa có thể lưu các truy vấn nhận được. Mục này luôn có, ở cuối.

Mọi nguồn đều bắt đầu ở trạng thái được cho phép.
Thủy thủ tìm kiếm bằng tìm kiếm của gói riêng khi nguồn đó được cho phép, nếu không thì bằng nguồn được cho phép đầu tiên trong danh sách.
Thủy thủ làm việc trên một máy tính khác của bạn sẽ tìm kiếm từ máy đó, bằng các gói đăng ký được kết nối ở đó, và bỏ qua gói mà máy đó không có.
Chỉ những từ thủy thủ tìm kiếm được gửi đi, không bao giờ là dự án của bạn.
Khi Exa Free đang bận, thủy thủ được báo rằng nguồn này tạm thời bị giới hạn và thử lại sau hoặc dùng những địa chỉ đã biết.
Tắt mọi nguồn thì thủy thủ đoàn của bạn không có công cụ tìm kiếm.
Phím Tab đi tới từng công tắc, và Space bật hoặc tắt công tắc đó.

Dưới danh sách, **Thêm dịch vụ tìm kiếm** có **Brave Search** và **Exa bằng khóa của bạn**, cho một dịch vụ tìm kiếm bạn trả tiền bằng khóa API của riêng bạn.
Chọn một dịch vụ, dán khóa API của nó rồi chọn **Thêm**; ô nhập không bao giờ hiện khóa, và Escape để hủy.
Infinitary giữ khóa trong [Bí mật](/vi/secrets/) và chỉ gửi nó tới dịch vụ đó, kèm mỗi lần tìm kiếm.
Dịch vụ khi đó hiện trong danh sách sau các gói của bạn và trước Exa Free, với công tắc riêng.
Nếu dịch vụ từ chối khóa của bạn, hàng của nó sẽ báo: gỡ bỏ dịch vụ, rồi thêm lại với một khóa dùng được.
Để gỡ bỏ một dịch vụ, chọn **Gỡ bỏ** trên hàng của nó, rồi **Gỡ bỏ dịch vụ**; Infinitary quên khóa của nó.

## Tạo hình ảnh {#image-generation}

Dưới **Trí tuệ**, sau **Tìm kiếm trên web**, **Tạo hình ảnh** liệt kê những gì thủy thủ đoàn của bạn có thể dùng để tạo hình ảnh, mỗi mục có một công tắc.

- **Codex** tạo hình ảnh bằng mô hình hình ảnh của OpenAI qua gói Codex của bạn và tính vào hạn mức của gói; câu lệnh của thủy thủ và các hình ảnh nó chỉ định được gửi tới OpenAI. Mục này hiện khi có một gói đăng ký Codex trả phí được kết nối, trên máy tính này hoặc trên một máy tính chạy công việc của bạn.
- **Grok** tạo hình ảnh bằng Grok Imagine của xAI qua gói đăng ký Grok của bạn và tính vào hạn mức của gói; câu lệnh của thủy thủ và các hình ảnh nó chỉ định được gửi tới xAI. Mục này hiện khi có một gói đăng ký Grok được kết nối, trên máy tính này hoặc trên một máy tính chạy công việc của bạn; một khóa API Grok không bao giờ tạo hình ảnh.

Ban đầu mỗi mục đều được bật.
Thủy thủ tạo một hình ảnh khi công việc cần, chẳng hạn một biểu tượng, một sprite hay một hình minh họa, và lưu nó thành một tệp PNG hoặc JPEG mới trong bản sao làm việc hoặc thư mục tác vụ, không bao giờ ghi đè lên một tệp.
Nó xem từng hình ảnh trước khi dùng.
Thủy thủ đoàn thử Codex trước, rồi đến Grok. Grok chỉ tạo hình ảnh JPEG không có nền trong suốt, nên một tệp PNG hay một hình ảnh trong suốt chỉ đến từ Codex.
Thủy thủ làm việc trên một máy tính khác của bạn tạo hình ảnh ở đó, bằng các gói đăng ký được kết nối trên máy tính đó.
Gói Codex Free không tạo hình ảnh, và khi hạn mức của một gói đã dùng hết, thủy thủ đoàn không tạo thêm bằng gói đó trừ khi **Tiếp tục dùng tín dụng** được bật cho tài khoản đó.
Thủy thủ đoàn chỉ tạo hình ảnh bằng Grok khi đồng hồ Grok còn hiển thị tín dụng dùng chung.
Tắt một công tắc thì thủy thủ đoàn không tạo hình ảnh bằng mục đó nữa.
Tab tới từng công tắc, và Space bật hoặc tắt nó.

## Cuộc trò chuyện dài {#long-conversations}

Khi một cuộc trò chuyện trở nên dài, thuyền phó và thủy thủ đoàn tóm tắt nó và tiếp tục từ bản tóm tắt, để mỗi tin nhắn tốn ít chi phí hơn mà vẫn vừa với mô hình.
Dưới **Trí tuệ**, **Tóm tắt cuộc trò chuyện dài ở mốc** đặt nơi việc này diễn ra.

- **Tự động** tóm tắt ở mốc 300.000 token, hoặc sớm hơn khi một mô hình tính phí cao hơn sau một ngưỡng thấp hơn.
- **150.000 token**, **200.000 token**, **300.000 token** hoặc **500.000 token** tóm tắt ở con số đó, hoặc ở giới hạn riêng của mô hình khi giới hạn đó nhỏ hơn.
- **Giới hạn của từng mô hình** chỉ tóm tắt khi gần chạm giới hạn riêng của từng mô hình, có thể lên tới một triệu token.

Khi gần chạm giới hạn riêng của mô hình, cuộc trò chuyện tóm tắt sớm hơn mốc của nó một chút, trong lúc bản tóm tắt vẫn còn chỗ để viết.
Con số thấp hơn tốn ít chi phí hơn; con số cao hơn giữ được nhiều phần của cuộc trò chuyện ở dạng đầy đủ hơn.
Khi con số bạn chọn để một mô hình chạy quá một ngưỡng mà ở đó yêu cầu của nó tốn nhiều chi phí hơn, hàng sẽ nêu tên mô hình đó và ngưỡng đó.
Một cuộc trò chuyện đang mở sẽ áp dụng thay đổi ở tin nhắn tiếp theo, kể cả trên các máy tính khác của bạn; một cuộc trò chuyện với Claude áp dụng thay đổi khi nó bắt đầu lần tới.
