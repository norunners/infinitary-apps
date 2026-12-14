---
source:
  start:
    "58f760ea0cb8cda0"
  "#what-the-window-shows":
    "67dd11e10c6bbc45"
  "#connect-a-subscription":
    "7a7e19bcb81c8068"
  "#set-it-up-on-another-computer":
    "7d5b8745b4e7e204"
  "#with-commands":
    "786a954212f936e8"
  "#if-your-first-mate-already-lives-on-another-computer":
    "999b1884e79f89f8"
  "#the-diagnostics-notice":
    "1391c90b9f61dd6d"
  "#what-greets-you-after-sign-in":
    "b46ed796cb1e9b44"
  "#your-first-crewmate":
    "fcdc6b0e84fb759e"
  "#add-your-first-project":
    "c9e6ee30d7a4c9d6"
  "#later-launches":
    "929dc9f5544022f1"
title: Lần mở đầu tiên
description: Những gì Infinitary hiển thị lần đầu bạn mở ứng dụng, cách chọn nơi thuyền phó của bạn hoạt động, cách kết nối gói đăng ký và cách thêm dự án đầu tiên.
---

Trước khi bắt đầu, hãy xem [những gì bạn cần](/vi/install/).
Trang này hướng dẫn lần đầu tiên bạn mở Infinitary và những gì thay đổi sau đó.

## Cửa sổ hiển thị gì {#what-the-window-shows}

Lần đầu bạn mở Infinitary, thuyền phó của bạn chào bạn ở giữa cửa sổ.
Bên dưới là dòng **Chào mừng đến với Infinitary, thuyền trưởng**, kèm một lời từ thuyền phó:

> Tôi là thuyền phó của bạn.
> Tôi sẽ giúp bạn điều phối thủy thủ đoàn.

Sau đó thuyền phó hỏi nên hoạt động ở đâu:

> Tôi nên hoạt động ở đâu?
> Hãy chọn máy tính luôn bật càng nhiều càng tốt.

Tiếp theo là ba lựa chọn, mỗi lựa chọn nói rõ nó làm gì:

- **Máy tính này**: bạn đăng nhập gói đăng ký tại đây, và thuyền phó của bạn hoạt động và làm việc trên máy tính này.
- **Máy tính khác**: thuyền phó của bạn chạy trên một máy tính khác, và bạn điều khiển nó từ máy này.
- **Máy đang chạy sẵn**: bạn kết nối tới một thuyền phó đang chạy sẵn trên máy tính khác, và điều khiển nó từ đây.

<img class="picture-dark" src="/pictures/first-launch-dark.webp" alt="Lần mở đầu tiên: thuyền phó ở giữa cửa sổ, lời chào mừng, câu hỏi nên hoạt động ở đâu, và ba lựa chọn Máy tính này, Máy tính khác và Máy đang chạy sẵn phía trên ô tin nhắn." width="995" height="560" />
<img class="picture-light" src="/pictures/first-launch-light.webp" alt="Lần mở đầu tiên: thuyền phó ở giữa cửa sổ, lời chào mừng, câu hỏi nên hoạt động ở đâu, và ba lựa chọn Máy tính này, Máy tính khác và Máy đang chạy sẵn phía trên ô tin nhắn." width="995" height="560" />

Chọn một lựa chọn để mở nó.
Bằng bàn phím, phím Tab đi tới từng lựa chọn, các phím mũi tên di chuyển giữa chúng, và Enter hoặc Space mở một lựa chọn.
**‹ Nơi tôi hoạt động**, phía trên một lựa chọn đang mở, đưa bạn trở lại cả ba lựa chọn.
Bên dưới các lựa chọn, thuyền phó cho biết bạn có thể chuyển nó sang máy tính khác sau, trong Cài đặt → Thiết bị.

Ô tin nhắn ở phía dưới chưa nhận nhập chữ và ghi “Hãy kết nối gói đăng ký trước”.
Không có gì khác hoạt động cho đến khi một gói đăng ký có thể trả lời thuyền phó của bạn.

## Kết nối gói đăng ký {#connect-a-subscription}

Chọn **Máy tính này** để giữ thuyền phó của bạn ở đây.
Một nút xuất hiện cho mỗi nhà cung cấp mà thuyền phó có thể dùng: Codex, Grok, Claude, Kimi Code, Copilot, OpenCode Go, OpenRouter, Amazon Bedrock và API tùy chỉnh.

1. Chọn nút của nhà cung cấp của bạn.
2. Đăng nhập theo cách nhà cung cấp đó yêu cầu.
   Một số nhà cung cấp mở trang đăng nhập trong trình duyệt của bạn.
   Copilot và Kimi Code hiển thị một mã: nhấn **Sao chép mã**, rồi nhập mã đó trên trang của nhà cung cấp.
   OpenRouter nhận một khóa API bạn dán vào.
   OpenCode Go nhận khóa bạn dán vào từ OpenCode Console.
   Với Amazon Bedrock, chọn một vùng và dùng một hồ sơ AWS trên máy tính này hoặc dán một khóa API Bedrock.
   Nhà cung cấp nào hỗ trợ cả hai cách sẽ hỏi bạn muốn **Đăng nhập bằng trình duyệt của bạn** hay dán **Khóa API**.
3. Chờ trong khi cửa sổ cho biết đang kết nối.
   Khi gói đăng ký có thể trả lời, màn hình chào mừng mờ dần và ô tin nhắn mở ra.

Nếu bạn dùng Claude, Infinitary dùng Claude Code bạn đã cài trên máy tính này.
Nếu chưa có, nút Claude sẽ nhắc bạn cài Claude Code trước.

Nếu gói đăng ký đã được kết nối nhưng vẫn không thể trả lời, cửa sổ ghi **Thiết lập thuyền phó của bạn trên máy tính này**, mở ở lựa chọn Máy tính này và cho biết còn thiếu gì.

## Thiết lập trên máy tính khác {#set-it-up-on-another-computer}

Chọn **Máy tính khác** để thuyền phó của bạn hoạt động trên một máy tính luôn bật, chẳng hạn máy tính để bàn hoặc máy chủ, trong khi bạn điều khiển nó từ máy này.
Cửa sổ hiển thị **Thiết lập tôi trên một máy tính khác**.

1. Nhập tài khoản và máy tính theo cách bạn đăng nhập vào máy đó bằng SSH, chẳng hạn `you@mini.local`, và cổng của máy nếu khác 22.
   Đăng nhập từ xa phải được bật trên máy đó; trên Linux là máy chủ SSH của máy.
   Các máy tính trong cùng mạng được liệt kê dưới **Trên mạng này**, để bạn có thể chọn một máy.
2. Nhấn **Tiếp tục**.

Sau đó Infinitary thiết lập thuyền phó của bạn ở đó, từng bước một, dưới dòng “Đang thiết lập thuyền phó của bạn trên” kèm tên máy tính đó:

1. **Đọc khóa SSH của máy**: hiển thị dòng khóa của máy tính và yêu cầu bạn xác nhận trước khi đăng nhập.
2. **Đăng nhập bằng khóa SSH của bạn**: nếu máy tính không nhận khóa của bạn, Infinitary sẽ hỏi mật khẩu của tài khoản đó một lần.
3. **Kiểm tra hệ thống của máy**.
4. **Gửi Infinitary**.
5. **Khởi chạy thuyền phó của bạn ở đó**, để nó khởi chạy lại sau mỗi lần khởi động lại máy.
6. **Kết nối từ đây**.
7. **Kết nối gói đăng ký cho máy đó**.

Mỗi bước đã xong cho biết nó tìm thấy gì.
Nếu một bước dừng lại, nó cho biết điều gì đã làm nó dừng và nên thử gì, kèm **Hỏi lại**, **Thiết lập bằng câu lệnh** và **Quay lại**.
Nếu Infinitary đã chạy sẵn ở đó, nó đề nghị **Kết nối tới máy đó**.
Một máy tính Linux đăng nhập cho bạn bằng root sẽ được đề nghị một tài khoản thường tên là `infinitary` cho thuyền phó của bạn, vì Infinitary không chạy dưới quyền root.
**Hủy** dừng ở bước tiếp theo; nếu thuyền phó của bạn chưa khởi chạy ở đó, bản Infinitary đã gửi sang sẽ bị xóa.

Khi đã kết nối, cửa sổ này hiển thị thuyền phó trên máy tính đó.
Cửa sổ ghi **Kết nối gói đăng ký để bắt đầu**: chọn một nhà cung cấp và đăng nhập từ đây, như trong [Kết nối gói đăng ký](#connect-a-subscription).

### Bằng câu lệnh {#with-commands}

**Thiết lập bằng câu lệnh** hiển thị cùng quá trình thiết lập dưới dạng các lệnh để chạy trên máy tính kia:

1. Cài Infinitary ở đó.
2. Khởi chạy thuyền phó của bạn ở đó:

   ```sh
   infinitary start-at-boot
   ```

3. Tạo một liên kết ở đó cho máy tính này:

   ```sh
   infinitary link
   ```

4. Dán liên kết mà lệnh in ra vào đây: nhấn **Dán liên kết**.

Mỗi lệnh có nút **Sao chép** riêng.
Trên Mac, nhập `/Applications/Infinitary.app/Contents/MacOS/Infinitary` thay cho `infinitary`.
Xem [Máy tính không có màn hình](/vi/a-computer-with-no-screen/) cho máy chủ bạn chỉ truy cập qua SSH.

## Nếu thuyền phó của bạn đã hoạt động trên máy tính khác {#if-your-first-mate-already-lives-on-another-computer}

Chọn **Máy đang chạy sẵn**.
Một nhóm ghi “Thuyền phó của bạn đang ở trên máy tính khác” và đưa ra các cách vào sau:

- **Thiết lập từ máy tính của thuyền phó**, trên Mac hoặc máy tính Linux x64 hoặc ARM64, đứng đầu tiên.
  Lựa chọn này hiển thị địa chỉ của máy tính này để nhập trên máy tính nơi thuyền phó của bạn hoạt động.
  Khi máy tính đó thêm máy này, cửa sổ này tự mở thuyền phó của bạn, miễn là chưa có gì được thiết lập trong cửa sổ, chẳng hạn một lần đăng nhập hay một dự án.
- **Dán liên kết**: dán một liên kết được tạo trên máy tính nơi thuyền phó của bạn hoạt động, trong Cài đặt → Thiết bị hoặc bằng cách hỏi thuyền phó, rồi nhấn **Tiếp tục**.
- **Tham gia bằng địa chỉ**: nhập địa chỉ bạn dùng để đăng nhập vào máy tính đó qua SSH.
  Nếu Infinitary chưa mở ở đó, **Thiết lập từ đây** sẽ thiết lập thuyền phó của bạn trên máy đó, như trong [Thiết lập trên máy tính khác](#set-it-up-on-another-computer).

Infinitary hỏi một lần có điều khiển thuyền phó của bạn từ đó hay không; nhấn **Điều khiển từ đây**.

Một cửa sổ mà bạn đã thiết lập gì đó sẽ giữ thuyền phó riêng của nó: dùng **Dán liên kết** hoặc **Tham gia bằng địa chỉ** để điều khiển thuyền phó kia từ đây.
Nếu Infinitary đang đóng khi máy tính đó thêm máy này, ứng dụng sẽ mở thuyền phó của bạn ở lần khởi chạy tiếp theo, bất kể đã thiết lập gì trong đó.
Một cửa sổ bên cạnh một Infinitary bạn tự khởi chạy từ Terminal sẽ giữ thuyền phó của Infinitary đó và không đưa ra cách nào trong hai cách trên; hãy dừng Infinitary đó trước để dùng chúng.
Một máy tính Windows chỉ hiển thị **Dán liên kết** và **Tham gia bằng địa chỉ**.
Xem [Các máy tính khác của bạn](/vi/your-other-computers/).

## Thông báo về Chẩn đoán {#the-diagnostics-notice}

Một thông báo dưới ô tin nhắn cho biết Chẩn đoán gửi những gì và không bao giờ gồm những gì bạn nhập.
Thông báo hiển thị dù gói đăng ký đã được kết nối hay chưa, và ở lại cho đến khi bạn trả lời.
Chọn **OK** để giữ Chẩn đoán bật, hoặc **Tắt**.
Bạn có thể đổi lại sau trong [Cài đặt](/vi/settings/#general).
Xem [Những gì rời khỏi máy tính của bạn](/vi/what-leaves-your-computer/).

## Những gì chào đón bạn sau khi đăng nhập {#what-greets-you-after-sign-in}

Khi thuyền phó của bạn có thể trả lời, khoảng trống giữa cửa sổ hỏi **Chúng ta nên làm gì trước tiên?** bên dưới thuyền phó, với **Hãy cho tôi biết trong ô tin nhắn.** ở bên dưới.

<img class="picture-dark" src="/pictures/first-launch-welcome-dark.webp" alt="Khoảng trống giữa cửa sổ sau khi đăng nhập: thuyền phó phía trên Chúng ta nên làm gì trước tiên?, Hãy cho tôi biết trong ô tin nhắn., Hoặc bắt đầu bằng một gợi ý mở đầu:, bốn gợi ý mở đầu (Tạo một thứ mới, Làm việc trong một thư mục trên máy tính của tôi, Clone một dự án, Tìm hiểu một điều gì đó), và dòng nhạt hơn Chuyển các dự án của tôi sang đây dành cho kunchenguid/firstmate phía trên ô tin nhắn." width="930" height="523" />
<img class="picture-light" src="/pictures/first-launch-welcome-light.webp" alt="Khoảng trống giữa cửa sổ sau khi đăng nhập: thuyền phó phía trên Chúng ta nên làm gì trước tiên?, Hãy cho tôi biết trong ô tin nhắn., Hoặc bắt đầu bằng một gợi ý mở đầu:, bốn gợi ý mở đầu (Tạo một thứ mới, Làm việc trong một thư mục trên máy tính của tôi, Clone một dự án, Tìm hiểu một điều gì đó), và dòng nhạt hơn Chuyển các dự án của tôi sang đây dành cho kunchenguid/firstmate phía trên ô tin nhắn." width="930" height="523" />

Bên dưới **Hoặc bắt đầu bằng một gợi ý mở đầu:** có bốn gợi ý mở đầu:

- **Tạo một thứ mới** đặt “Tạo cho tôi ” vào ô tin nhắn.
- **Làm việc trong một thư mục trên máy tính của tôi** mở trình chọn thư mục của máy tính bạn, thêm thư mục bạn chọn làm một dự án (khởi tạo git với một commit đầu tiên trống nếu thư mục chưa phải là dự án git), và đặt “Trong `<project>`, ” vào ô tin nhắn.
- **Clone một dự án** đặt “Clone dự án tại ” vào ô tin nhắn.
- **Tìm hiểu một điều gì đó** đặt “Tìm hiểu ” vào ô tin nhắn.

Hãy hoàn thành câu và gửi đi.
Một gợi ý mở đầu tự nó không gửi gì cả.
Trên một máy tính điều khiển thuyền phó ở máy tính khác, hoặc trên iPhone và iPad, **Làm việc trong một thư mục trên máy tính của tôi** sẽ đặt “Làm việc trong thư mục ” vào ô tin nhắn, vì trình chọn thư mục sẽ hiển thị nhầm các thư mục của một máy tính khác.
Bên dưới bốn gợi ý mở đầu có một lựa chọn nhạt hơn dành cho những ai chuyển từ `kunchenguid/firstmate`: **Chuyển các dự án của tôi sang đây** mở trình chọn thư mục của máy tính bạn và soạn sẵn yêu cầu chuyển đổi kèm đường dẫn của thư mục đó trong ô tin nhắn (hoặc chỉ soạn sẵn lời nhắn khi dùng từ máy tính khác hoặc điện thoại của bạn); xem [Chuyển từ kunchenguid/firstmate](/vi/from-firstmate/).

Lời chào biến mất ngay khi bạn gửi tin nhắn đầu tiên, nên thẻ đầu tiên bạn thấy là câu trả lời cho chính yêu cầu của bạn.

## Thủy thủ đầu tiên của bạn {#your-first-crewmate}

Lần đầu thuyền phó giao một yêu cầu cho một thủy thủ, một thẻ có tiêu đề **Một thủy thủ đang xử lý** xuất hiện.

<img class="picture-dark" src="/pictures/first-launch-crewmate-dark.webp" alt="Thẻ Một thủy thủ đang xử lý: thuyền phó cử một thủy thủ đi, một khung Bây giờ cho biết thủy thủ đang làm việc và không cần theo dõi, một khung Sau đó cho biết một thẻ sẽ quay lại đây với câu trả lời hoặc một lựa chọn, và Đã hiểu." width="1163" height="654" />
<img class="picture-light" src="/pictures/first-launch-crewmate-light.webp" alt="Thẻ Một thủy thủ đang xử lý: thuyền phó cử một thủy thủ đi, một khung Bây giờ cho biết thủy thủ đang làm việc và không cần theo dõi, một khung Sau đó cho biết một thẻ sẽ quay lại đây với câu trả lời hoặc một lựa chọn, và Đã hiểu." width="1163" height="654" />

Thẻ cho biết thủy thủ làm việc ở chế độ nền, việc này có thể mất một lúc, và bạn không cần theo dõi.
Khi thủy thủ có câu trả lời, hoặc cần bạn lựa chọn, nó sẽ quay lại dưới dạng một thẻ.
Thẻ là phần duy nhất cần đến bạn.

Nếu thẻ đầu tiên của thủy thủ đó đến trong khi thẻ này vẫn đang hiển thị, thẻ này sẽ nhường chỗ để câu trả lời được ưu tiên, trừ khi bạn đang nhập trả lời trong đó.
Thẻ chỉ hiển thị một lần.
Nhấn **Đã hiểu**; công việc vẫn tiếp tục, và trong lúc đó bạn có thể yêu cầu việc khác.
Xem [Tác vụ đầu tiên của bạn](/vi/your-first-task/).

## Thêm dự án đầu tiên của bạn {#add-your-first-project}

Thuyền phó của bạn cần một dự án để làm việc.
Cách dễ nhất là một gợi ý mở đầu trên màn hình lời chào, hoặc cùng những lời đó trong tin nhắn của chính bạn.

**Làm việc trong một thư mục trên máy tính của tôi** thêm ngay thư mục bạn chọn.
Với các gợi ý mở đầu khác, thuyền phó hiển thị một thẻ ghi tên dự án và cách dự án sẽ được thiết lập.
Kiểm tra các lựa chọn trên thẻ, rồi nhấn **Thêm dự án**, hoặc **Để sau** để bỏ đó.
Không có gì được thêm cho đến khi bạn nhấn **Thêm dự án**.

Bạn cũng có thể tự thêm dự án trong Cài đặt → Dự án bằng **Thêm dự án**.
Xem [Dự án](/vi/projects/) để biết các lựa chọn ở đó.

## Những lần mở sau {#later-launches}

Khi một gói đăng ký có thể trả lời, Infinitary mở thẳng tới ô tin nhắn.
Thẻ, tác vụ và thủy thủ đoàn của bạn vẫn ở nguyên chỗ bạn để lại.

Sau khi Infinitary cập nhật, một thẻ ghi phiên bản mới và những gì đã thay đổi.
Bạn có thể đọc lại sau trong [Cài đặt → Chung](/vi/settings/#general), dưới mục Phiên bản.
Trên Mac, mục **Có gì mới trong Infinitary** trong menu Trợ giúp cũng mở thẻ đó.

Nếu gói đăng ký cuối cùng của bạn ngừng hoạt động, chẳng hạn vì bạn đã đăng xuất, màn hình chào mừng sẽ quay lại cho đến khi một gói có thể trả lời trở lại.
Nếu hạn mức gói của bạn đã hết, thuyền phó sẽ hiển thị một thẻ cho biết điều đó, và giữ lại tin nhắn của bạn cho đến khi có thể trả lời.
Xem [Gói đăng ký và hạn mức](/vi/subscriptions-and-quota/).

Để mở Infinitary khi bạn đăng nhập vào máy tính, hãy bật **Khởi chạy khi đăng nhập** trong Cài đặt → Chung.
