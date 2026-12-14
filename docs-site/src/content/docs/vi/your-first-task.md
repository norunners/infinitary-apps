---
source:
  start:
    "63f61c5cb7a186c3"
  "#1-say-what-you-want":
    "b50c11d9c34edf40"
  "#2-your-first-mate-takes-it":
    "d40fcd89239331ef"
  "#3-a-crewmate-does-the-work":
    "974293cbde085de0"
  "#4-the-merge-card":
    "e2cebaa298c2fa5b"
  "#5-merge-it":
    "6f767099af980a34"
  "#6-after-the-merge":
    "77229c584df7e6f0"
  "#merging-without-asking":
    "9370703c65490bd4"
title: Tác vụ đầu tiên của bạn
description: Đi qua một tác vụ, từ lúc gõ điều bạn muốn đến lúc gộp thay đổi.
---

Trang này theo một yêu cầu từ đầu đến cuối.
Trang giả định một gói đăng ký đã được kết nối và dự án của bạn đã được thêm.
Nếu chưa, hãy bắt đầu với [Lần khởi chạy đầu tiên](/vi/first-launch/).

## 1. Nói điều bạn muốn {#1-say-what-you-want}

Gõ yêu cầu của bạn vào ô tin nhắn ở cuối cửa sổ, rồi gửi đi.
Hãy viết như khi bạn nhờ một người: điều bạn muốn, và bất cứ điều gì quan trọng với bạn.
Ví dụ: “Trên trang web, làm cho nút đăng ký dễ thấy hơn trên điện thoại.”
[Những gì bạn có thể yêu cầu](/vi/what-you-can-ask-for/) giới thiệu thêm các loại yêu cầu.

Bạn cũng có thể nói thay vì gõ, hoặc thêm ảnh và tệp.
Xem [Thuyền phó](/vi/the-first-mate/).

## 2. Thuyền phó tiếp nhận {#2-your-first-mate-takes-it}

Tin nhắn của bạn xuất hiện ngay phía trên ô tin nhắn.
Bên dưới nó, biểu tượng của thuyền phó xoay bên cạnh “Đang làm…” cho đến khi câu trả lời của thuyền phó thế vào chỗ đó.
Câu trả lời là một câu ngắn cho biết thuyền phó đã làm gì, chẳng hạn khởi chạy một tác vụ.

Một câu hỏi thuyền phó tự trả lời được sẽ quay lại dưới dạng một thẻ.
Công việc trên dự án của bạn trở thành một tác vụ, với một mã như `WEB-12`, và một thủy thủ bắt tay vào làm.
Mỗi yêu cầu đều có một hồ sơ trong Tác vụ, ở bên phải cửa sổ.

## 3. Một thủy thủ thực hiện công việc {#3-a-crewmate-does-the-work}

Thủy thủ làm việc trong bản sao làm việc riêng của dự án, nên các tệp của bạn vẫn giữ nguyên.
Trong khi làm việc, thủy thủ xoay quanh thuyền phó ở giữa cửa sổ.
Khi có hơn 48 thủy thủ, hai quỹ đạo của họ mở ra thành một thiên hà xoay chậm.
Những dòng ngắn về việc nó đang làm xuất hiện trong Hoạt động, ở bên trái.

Bạn không cần theo dõi.
Để xem thêm, hãy mở tác vụ từ Tác vụ, hoặc đặt con trỏ lên thủy thủ.
Xem [Tác vụ và thủy thủ](/vi/tasks-and-crewmates/).

Nếu thủy thủ cần bạn quyết định, nó sẽ mang đến một thẻ.
Với một yêu cầu lớn hơn, thẻ đó có thể là một kế hoạch chờ bạn đồng ý trước khi xây dựng.
Hãy trả lời, và thủy thủ sẽ tiếp tục.

## 4. Thẻ gộp {#4-the-merge-card}

Khi công việc đã xong và đã được kiểm tra, thủy thủ mang đến một thẻ gộp.
Đó là toàn bộ bản mô tả của thay đổi:

- **Lý do**, trong một câu.
- **Những gì đã thay đổi**, dưới dạng vài ý ngắn.
- Ảnh **Trước** và **Sau** của mỗi màn hình mà thay đổi chạm đến.
- Những gì thủy thủ đã kiểm tra, và kiểm tra thế nào.
- Một hình vẽ nhỏ về mức rủi ro của thay đổi, ở góc trên bên phải thẻ.

Nhấn vào một ảnh để xem lớn hơn.
Đặt con trỏ lên một điểm của hình vẽ rủi ro để đọc nó đánh giá điều gì và vì sao.
Xem [Thẻ và quyết định](/vi/cards-and-decisions/) để biết thêm về cách đọc một thẻ.

## 5. Gộp thay đổi {#5-merge-it}

Đọc thẻ, rồi chọn:

- **Gộp pull request** gộp thay đổi tại nơi lưu trữ dự án của bạn.
  Với dự án được giữ trên máy tính này, nút ghi **Gộp nhánh**.
- **Rà soát kỹ**, trên một pull request, yêu cầu một lần rà soát độc lập trước.
  Một thẻ gộp mới sẽ quay lại khi lần rà soát đạt.
- **Hủy bỏ** bỏ đi công việc.

Nếu các kiểm tra vẫn đang chạy, nút ghi **Gộp khi các kiểm tra đạt**.
Nhấn vào đó, và Infinitary gộp ngay khi các kiểm tra đạt.
Nếu các kiểm tra thất bại, nút ghi **Gộp sau khi sửa các sự cố**.
Nhấn vào đó, và Infinitary gộp khi các sự cố đã được sửa và các kiểm tra đạt.

Để yêu cầu một thay đổi thay vào đó, hãy gõ vào ô của thẻ, ô ghi “có gì muốn thêm không?”, rồi nhấn **TrÃ² chuyá»n**.
Thủy thủ trả lời trong một chuỗi trao đổi bên cạnh thẻ, và cập nhật thẻ khi đã xong.

## 6. Sau khi gộp {#6-after-the-merge}

Tác vụ đóng lại và chuyển sang Xong trong Tác vụ.
Hồ sơ của tác vụ giữ lại những gì bạn đã yêu cầu, những gì đã thay đổi, bằng chứng và những gì bạn đã quyết định.

Nếu sau khi gộp, thay đổi cần một việc mà chỉ bạn làm được, thẻ gộp sẽ nói điều đó sau phần trình bày về thay đổi, dưới “Sau khi gộp, bạn cần…”.
Xem [Thẻ và quyết định](/vi/cards-and-decisions/).

## Gộp mà không cần hỏi {#merging-without-asking}

Một dự án sẽ hỏi trước khi gộp cho đến khi bạn nói khác đi.
Để công việc đã xong được gộp khi vượt qua các kiểm tra, hãy tắt **Hỏi trước khi gộp** cho dự án đó trong Cài đặt → Dự án.
Bạn vẫn nhận được một thẻ với bản mô tả của thay đổi sau khi nó được gộp.
