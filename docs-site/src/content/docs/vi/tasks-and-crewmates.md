---
source:
  start:
    "806201a37b5f0720"
  "#where-a-task-stands":
    "efaed21c967abc09"
  "#the-mark-beside-each-task":
    "b439081ad954bb46"
  "#the-task-board":
    "3e251e34b174a872"
  "#a-tasks-card":
    "4364e2928c2d27d5"
  "#a-task-split-into-parts":
    "c785bee0ef72aedb"
  "#tags":
    "6bed00f97966b8f6"
  "#steering-a-crewmate":
    "1d3f51a22bed8474"
  "#rigor":
    "ef3bd6c097ab587b"
  "#when-a-new-review-runs":
    "6a247cbcabfa7cff"
  "#when-a-live-check-cannot-run":
    "9eacaca65498afce"
  "#which-model-reviews":
    "aafa49e9940f1417"
  "#switch-a-tasks-model":
    "d0c2bc351801c401"
  "#asking-before-merging":
    "253f96cb080d6559"
  "#a-step-that-waits-on-work":
    "0b054ac81962355a"
  "#closing-a-task":
    "7c8ffc068dacebfc"
title: Tác vụ và thủy thủ
description: Tác vụ là gì, cách nó đi từ kho chờ đến xong, theo dõi nó ở đâu, và cách điều hướng thủy thủ đang làm nó.
---

Tác vụ là một phần công việc mà thuyền phó của bạn đang theo dõi, với một mã như `WEB-12`.
Thủy thủ là trợ lý AI làm công việc của một tác vụ, trong bản sao làm việc riêng của dự án của bạn.
Mỗi tác vụ giữ một hồ sơ về những gì bạn đã yêu cầu, những gì đã thay đổi và những gì bạn đã quyết định.
Bằng chứng và các tệp làm việc khác của thủy thủ được giữ một tuần sau khi tác vụ đóng, hoặc lâu hơn nếu bạn chọn như vậy trong [Cài đặt](/vi/settings/#general).

## Tác vụ đang ở đâu {#where-a-task-stands}

Tác vụ, ở bên phải cửa sổ, liệt kê các tác vụ của bạn theo chỗ chúng đang đứng:

- **Đang chờ bạn**: một thẻ trên tác vụ cần bạn quyết định.
- **Đang làm**: một thủy thủ đang làm nó lúc này.
  Một tác vụ mà chỉ người khác mới đẩy tiếp được, chẳng hạn những người bảo trì của một dự án khác, được liệt kê cuối cùng dưới **đang chờ người khác**, và một tác vụ bạn đã hoãn cho đến khi bạn lên tiếng được liệt kê dưới **bạn đã hoãn**; cả hai đều không được tính là đang làm.
  Một tác vụ bạn đã hoãn sẽ rời khỏi **bạn đã hoãn** ngay khi nó tự quay lại làm việc.
- **Đang xếp hàng**: nó tự bắt đầu khi thứ nó chờ đã xong, chẳng hạn một tác vụ khác.
- **Kho chờ**: nó chờ bạn bắt đầu.
  Nhấn **Bắt đầu** trên hàng của nó khi bạn muốn nó bắt đầu.
  Một tác vụ được giao cho thuyền phó của bạn, chẳng hạn một bước thuyền phó tự làm sau khi gộp, cũng chờ ở đây: nút **Bắt đầu** của nó giao nó cho thuyền phó thay vì cho một thủy thủ. Khi thuyền phó đã nhận, nó chuyển sang **Đang làm**, ghi *Đang ở chỗ thuyền phó của bạn* và không có **Bắt đầu**, và nó ở đó cho đến khi thuyền phó đóng nó.
- **Xong · 7 ng**: đã hoàn thành trong tuần này.

Một hàng có thể thêm một từ sau tiêu đề, chẳng hạn “bị chặn”, “đang tạm giữ”, “các kiểm tra” hoặc “không khởi chạy được”.
Một tác vụ không khởi chạy được sẽ có **Thử lại**.

Nhấp vào một hàng để mở tác vụ.
Nếu có thẻ trên đó đang chờ bạn, thẻ đó sẽ hiện lên trước.

### Dấu bên cạnh mỗi tác vụ {#the-mark-beside-each-task}

Mỗi hàng trong Tác vụ bắt đầu bằng một dấu nhỏ.
Hình dạng của dấu cho biết tác vụ đang ở đâu, và màu sắc củng cố điều đó.

- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/></svg> **Kho chờ**: nó chờ bạn nhấn **Bắt đầu**.
  Một tác vụ mà thành viên thủy thủ đoàn tạo ra khi đang làm tác vụ khác sẽ cho bạn biết, khi bạn trỏ vào nó hoặc vào ô của nó trên bảng tác vụ, thuyền phó của bạn đã xem qua chưa, và sau khi đã xem, vì sao nó đang chờ bạn.
- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg> **Đang xếp hàng**: nó tự bắt đầu khi có thể.
- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><circle class="task-mark-track" cx="8" cy="8" r="5" fill="none" stroke-width="1.5"/><path class="task-mark-ring" d="M8 3a5 5 0 1 1-5 5" fill="none" stroke-width="1.5"/></svg> **Đang khởi chạy**: Infinitary đang chuẩn bị thủy thủ cho nó.
- <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="currentColor" stroke="currentColor" stroke-width="1.2"/></svg> **Đang làm**: một thủy thủ đang làm nó lúc này.
- <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><circle class="task-mark-ring" cx="8" cy="8" r="6" fill="none" stroke-width="1.2" stroke-dasharray="2.6 2.1"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **Đang làm, với công việc chạy nền**: một việc mà thủy thủ đã khởi chạy, chẳng hạn một lần build hoặc chạy kiểm thử dài, vẫn đang chạy.
- <svg class="task-mark task-mark-calm" viewBox="0 0 16 16" aria-hidden="true"><circle class="task-mark-ring" cx="8" cy="8" r="6" fill="none" stroke-width="1.2" stroke-dasharray="2.6 2.1"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **Đang làm, chờ các kiểm tra**: thủy thủ đang chờ các kiểm tra trên thay đổi của nó chạy xong.
  Hàng thêm “các kiểm tra”.
- <svg class="task-mark task-mark-calm" viewBox="0 0 16 16" aria-hidden="true"><path d="M11.441 3.085 A6 6 0 0 1 11.441 12.915 M4.559 12.915 A6 6 0 0 1 4.559 3.085" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **Đang làm, chờ lô**: thay đổi đã được phê duyệt của nó đang chờ các kiểm tra trên lô mà nó đã tham gia.
  Hàng thêm “lô”.
- <svg class="task-mark task-mark-ok" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="currentColor" stroke="currentColor" stroke-width="1.2"/></svg> **Đang nghỉ**: nó đã bắt đầu, nhưng thủy thủ của nó hiện không làm việc, và công việc của nó được giữ lại.
  Khi nó chờ một tác vụ khác, hàng thêm “đang chờ”.
- <svg class="task-mark task-mark-lava" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="currentColor" stroke="currentColor" stroke-width="1.2"/></svg> **Bị gián đoạn**: lượt của thủy thủ đã dừng trước khi làm xong.
  Hãy bảo nó việc cần làm tiếp theo.
- <svg class="task-mark task-mark-calm" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **Đang chờ bạn**: một thẻ trên tác vụ cần bạn quyết định.
- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8 6 12 14 3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg> **Xong**: nó đã hoàn thành.
- <svg class="task-mark task-mark-dim" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3 13 13 M13 3 3 13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg> **Đã bỏ qua**: nó đã bị bỏ qua.
  Công việc đã bỏ qua hiện trên bảng tác vụ, không hiện trong Tác vụ.

Khi máy tính mà một tác vụ chạy trên đó ở ngoài tầm với, dấu của nó giữ nguyên hình dạng và chuyển sang màu cam, và hàng kết thúc bằng “ngoài tầm với” ([Các máy tính khác của bạn](/vi/your-other-computers/#a-computer-that-runs-work)).
Ví dụ, một tác vụ Kho chờ trên máy tính đó hiện <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>.

Một tác vụ được chia thành nhiều phần liệt kê các phần của nó bên dưới.
Khi một trong các phần bắt đầu, tác vụ được liệt kê dưới Đang làm, với các phần đang mở bên dưới.
Một tác vụ đang xếp hàng giữ dấu Đang xếp hàng ở đó, còn một tác vụ trong kho chờ của bạn có các phần làm công việc sẽ mang dấu của phần đang mở cấp thiết nhất, chẳng hạn Đang chờ bạn khi thẻ của một phần đang chờ.

Khi một việc còn mở hoặc đang làm, mức ưu tiên khẩn cấp, cao hoặc thấp thêm một dấu bên cạnh dấu trạng thái: <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 8.5 8 4.5 12 8.5 M4 12.5 8 8.5 12 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg> **Khẩn cấp**, <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 10 8 6 12 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg> **Cao**, <svg class="task-mark task-mark-dim" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6 8 10 12 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg> **Thấp**.
Việc có mức ưu tiên bình thường không có dấu nào.
Ô của nó trên bảng và các thẻ của nó hiện cùng dấu đó, hồ sơ của nó ghi mức ưu tiên, và để con trỏ trên dấu sẽ hiện chữ của dấu.
Trong mỗi nhóm của Tác vụ, tác vụ khẩn hơn được liệt kê trước.
**Nhóm tác vụ**, ở đầu Tác vụ, cũng có thể liệt kê các tác vụ của bạn **Theo mức ưu tiên**: mỗi mức ưu tiên một nhóm, Khẩn cấp và Cao mở sẵn, Bình thường và Thấp được gấp lại cho đến khi bạn mở.

Để đọc trạng thái của tác vụ và lý do bằng lời, hãy đặt con trỏ lên hàng của nó, hoặc di chuyển tới hàng đó bằng bàn phím.

## Bảng tác vụ {#the-task-board}

Để có cái nhìn đầy đủ hơn, hãy nhấn **Mở bảng tác vụ** ở đầu mục Tác vụ.
Bảng hiển thị Đang chờ bạn ở trên cùng, rồi ba cột: Kho chờ, Đang xếp hàng và Đang làm.

<img class="picture-dark" src="/pictures/task-board-dark.webp" alt="Bảng tác vụ: một hàng nhãn của dự án, một tác vụ đang chờ bạn ở trên cùng, rồi các cột Kho chờ, Đang xếp hàng và Đang làm." width="876" height="493" />
<img class="picture-light" src="/pictures/task-board-light.webp" alt="Bảng tác vụ: một hàng nhãn của dự án, một tác vụ đang chờ bạn ở trên cùng, rồi các cột Kho chờ, Đang xếp hàng và Đang làm." width="876" height="493" />

Các chế độ xem của bảng còn liệt kê toàn bộ kho chờ, Xong · 7 ng, và công việc đã bỏ qua trong tuần này.
Gõ một mã hoặc tiêu đề vào **Tìm một tác vụ** để thu hẹp mọi làn, kể cả công việc đã xong từ lâu hơn.
Khi dự án của bạn có nhãn, bảng hiển thị một hàng nhãn, và nhấn vào một nhãn sẽ thu hẹp bảng về các tác vụ của nhãn đó; xem [Nhãn](#tags).

Để di chuyển một tác vụ, hãy kéo ô của nó sang cột khác, hoặc dùng menu ⋯ của nó:

- Sang **Đang xếp hàng**, nó tự bắt đầu khi có thể.
- Sang **Đang làm**, nó bắt đầu ngay.
- Trở lại **Kho chờ**, nó lại chờ lời của bạn.
  Một tác vụ đã bắt đầu vẫn giữ công việc của nó.
- Vào khay **Bỏ qua tác vụ**, nó bị bỏ qua.

Một thao tác di chuyển sẽ khởi chạy hoặc bỏ qua công việc sẽ hỏi lại một lần trước.
Bảng không bao giờ gộp gì cả: việc gộp chỉ diễn ra trên thẻ gộp của tác vụ.

Một thủy thủ có thể tự dừng tác vụ của mình khi hướng dẫn của dự án, một lượt kiểm tra hoặc lời của bạn bảo tạm dừng trước khi lượt rà soát tiếp tục.
Tác vụ trở lại Kho chờ, và trạng thái của nó cho biết ai đã dừng nó và vì sao.
Không có gì quay lại rà soát cho đến khi bạn nhấn **Bắt đầu**, hoặc thuyền phó của bạn bắt đầu nó theo lời bạn hoặc khi điều nó chờ đã được giải quyết.
Mục **Hoạt động** của nó cho biết ai đã bắt đầu lại và dựa trên điều gì.

## Thẻ của một tác vụ {#a-tasks-card}

Mở một tác vụ để xem thẻ của nó.
Dưới tiêu đề là một hàng thẻ mục:

- **Thông tin**: những gì bạn đã yêu cầu, tác vụ đang ở đâu, các nhãn của nó, và cách nó được bàn giao.
- **Dòng thời gian**: thời gian của tác vụ đã đi đâu, từ lúc tạo đến lúc đóng, hoặc đến bây giờ. Mỗi làn - Đang làm, Các kiểm tra, Rà soát, Đang chờ bạn, Đang xếp hàng, Gộp và Không có ghi nhận - hiện các đoạn của nó trên cùng một đồng hồ và tổng của nó. Các làn có thể chồng lên nhau, nên tổng của chúng có thể lớn hơn toàn bộ. Di chuyển giữa các làn bằng phím mũi tên lên và xuống để nghe tổng của từng làn và xem các đoạn của nó. Khi một tác vụ đóng, ứng dụng giữ lại toàn bộ thời gian của nó và tổng của từng làn, nên bạn có thể hỏi thuyền phó thời gian của các tác vụ trong một tuần đã đi đâu, hoặc vẽ biểu đồ trong một bảng của riêng bạn.
- **Thẻ**: các thẻ mà tác vụ đã cho bạn xem, kèm số lượng.
- **Tệp**: mọi tệp, ảnh, bản ghi và đoạn âm thanh trên các thẻ của tác vụ, mỗi thứ một lần, kèm số lượng. Lưu hoặc mở các tệp, lưu tất cả cùng lúc, và mở ảnh cùng bản ghi trong trình xem ảnh. Một tệp là PDF, bản ghi, ảnh hoặc âm thanh có **Xem**, mở tệp trong trình xem riêng của ứng dụng.
- **Hoạt động**: mọi dòng mà tác vụ đã viết, theo thứ tự.
- **Thủy thủ**: cuộc trò chuyện riêng của thủy thủ, từng dòng một, trong khi nó làm việc.
- **Trình duyệt**: một trang mà thủy thủ đã mở trong trình duyệt riêng của nó, khi có.
  Xem [Trình duyệt của thủy thủ đoàn](/vi/the-crews-browser/).

Một thẻ mục chỉ xuất hiện khi tác vụ có gì đó để hiển thị ở đó.

## Một tác vụ được chia thành nhiều phần {#a-task-split-into-parts}

Trên thẻ mục **Thông tin** của một tác vụ được chia thành nhiều phần, hàng **Các phần** đếm các phần đã đóng và liệt kê mọi phần kèm trạng thái, theo thứ tự chúng được tạo.
Nhấn vào con số để gấp danh sách lại, và nhấn lần nữa để mở ra.
Khi có hơn tám phần, các phần đã đóng được gấp lại sau một dòng mà bạn có thể mở.
Để mở thẻ của một phần, hãy nhấp vào phần đó, hoặc di chuyển tới nó bằng bàn phím và nhấn Enter; bắt đầu hoặc trả lời nó tại đó.

Một tác vụ trong kho chờ của bạn có các phần làm công việc sẽ không bao giờ yêu cầu **Bắt đầu** của riêng nó.
Thay vào đó, phần đầu thẻ mục **Thông tin** cho biết các phần của nó đang chờ gì, chẳng hạn “Phần cuối cùng của nó đang chờ bạn nhấn Bắt đầu”, và tác vụ tự đóng khi các phần của nó đóng.

Khi bạn duyệt một kế hoạch có hai phần trở lên và không nằm dưới tác vụ nào khác, các phần của nó được tạo dưới chính kế hoạch đó.
Kế hoạch vẫn đóng ở trạng thái đã trả lời, và việc ghim nó giữ các phần còn mở của nó cùng nhau bên dưới nó trong **Đã ghim**.

## Nhãn {#tags}

Một tác vụ có thể mang bất kỳ nhãn nào của dự án, chẳng hạn bug hoặc feature.
Bạn tạo nhãn của dự án trong Cài đặt → Dự án; xem [Dự án](/vi/projects/#tags).

Để gắn nhãn cho một tác vụ, hãy mở thẻ mục **Thông tin** của nó và nhấn **Sửa nhãn** trên hàng **Nhãn**.
Một menu liệt kê các nhãn của dự án, và mỗi dấu tích được lưu ngay.
Hàng **Nhãn** hiện ra khi dự án đã có nhãn.
Bạn cũng có thể nhờ thuyền phó gắn nhãn cho một tác vụ.

Bạn có thể tìm tác vụ theo nhãn ở ba nơi:

- **Tìm kiếm tác vụ**, ở đầu mục Tác vụ, hiển thị một hàng nhãn của dự án.
  Nhấn một nhãn để chỉ liệt kê các tác vụ mang nhãn đó, **Chưa gắn nhãn** cho các tác vụ không mang nhãn nào, hoặc **Tất cả nhãn** để thấy lại mọi tác vụ.
- **Nhóm tác vụ**, bên cạnh, liệt kê các tác vụ của bạn **Theo nhãn** thay vì **Theo trạng thái**.
  Mỗi nhãn là một nhóm, được gấp lại cho đến khi bạn mở.
  Trong mỗi nhóm, tác vụ khẩn hơn được liệt kê trước; một tác vụ đang chờ bạn vẫn được liệt kê ngay cả khi nhóm của nó đang gấp.
- Bảng tác vụ có hàng nhãn riêng, và chế độ xem **Theo nhãn** của nó đếm các tác vụ của mỗi nhãn theo chỗ chúng đang đứng.

Nhãn hiển thị cho từng dự án một: dự án đang được tập trung, hoặc dự án duy nhất của bạn có nhãn.
Để tập trung vào một dự án, xem [Dự án](/vi/projects/#focus-on-one-project).

## Điều hướng một thủy thủ {#steering-a-crewmate}

Bạn có thể nói với một thủy thủ theo ba cách:

1. Gõ dưới một trong các thẻ của nó, và nhấn **TrÃ² chuyá»n**.
2. Gõ vào ô ở cuối thẻ mục **Thủy thủ** của nó.
   Bạn cũng có thể dán, thả hoặc thêm ảnh và tệp ở đó, và gửi chúng mà không cần gõ gì.
   Một thủy thủ đang làm việc tiếp nhận lời của bạn trong khi làm; một thủy thủ đang nghỉ sẽ bắt đầu lại từ đó.
   Một thủy thủ đang làm rà soát độc lập chỉ tiếp nhận lời của bạn khi lượt hiện tại kết thúc; cho đến lúc đó, thẻ mục **Hoạt động** của nó hiển thị chúng là đang chờ được chuyển đến.
3. Nói với thuyền phó của bạn, trong ô tin nhắn.

Để dừng lượt của một thủy thủ, hãy nhấn **Dừng** trên thẻ mục Thủy thủ của nó.
Tác vụ vẫn mở, và bạn có thể bảo nó việc cần làm tiếp theo.

## Độ kỹ lưỡng {#rigor}

Độ kỹ lưỡng là mức độ công việc được kiểm tra kỹ trước khi đến tay bạn.
Nó có ba mức:

- **Nhanh**: các kiểm tra đạt, và không mấy hơn thế.
- **Mặc định**: thủy thủ cho thấy thay đổi hoạt động, kèm ảnh, và chạy các kiểm thử quan trọng.
- **Cẩn thận**: Mặc định, rồi thêm một lượt rà soát độc lập và bằng chứng rằng thay đổi hoạt động, trước thẻ gộp.

Mỗi dự án có Độ kỹ lưỡng riêng, trong Cài đặt → Dự án.
Với một tác vụ, hãy nói cần cẩn thận đến đâu khi bạn yêu cầu, chẳng hạn “hãy cẩn thận với việc này”.
Trên thẻ gộp, **Rà soát kỹ** nâng tác vụ đó lên Cẩn thận.

### Khi nào một lượt rà soát mới chạy {#when-a-new-review-runs}

Ở mức Cẩn thận, lượt rà soát độc lập và bằng chứng áp dụng cho phiên bản mà chúng đã đọc.
Một lần đẩy lên sau đó giữ nguyên cả hai khi các tệp vẫn như cũ, chẳng hạn một lần đẩy lên chỉ sửa lời, sắp xếp lại hoặc gộp các commit thành một.
Khi đó, thông tin **Rà soát** của tác vụ ghi “cùng tệp với phiên bản này”.
Các bước kiểm tra mà dự án của bạn yêu cầu trước khi đẩy lên, chẳng hạn chạy lại kiểm thử nhiều lần, chạy song song với lượt rà soát thay vì giữ nó lại: người rà soát duyệt mã trong lúc chúng chạy, và lượt rà soát cuối cùng trước khi đẩy lên xác nhận chúng đã đạt ở phiên bản đó.
Một lần đẩy lên để cập nhật tác vụ theo nhánh chính của nó giữ nguyên lượt rà soát mã khi bản thân thay đổi đọc vẫn như cũ, và người rà soát đánh giá xem bằng chứng có còn đúng không.
Một lần đẩy lên dựng lại thay đổi trên các thay đổi đã phê duyệt khác đang được gộp cùng nó cũng giữ lượt rà soát mã theo cách đó: chỉ các dòng của chính thay đổi được tính, và các tệp mà dự án đánh dấu là được tạo tự động bị bỏ ra.
Trước khi bạn duyệt gộp, một lần đẩy mã làm đổi phần việc có thể cần rà soát phần chênh lệch và kiểm chứng lại các tình huống bị ảnh hưởng.
Sau khi bạn duyệt gộp thay đổi đó, thành viên phi hành đoàn kiểm tra các lần đổi nền và sửa lỗi sau đó mà không rà soát lại theo thông lệ.
Bản sửa làm đổi phần việc đã duyệt sẽ chấm dứt phê duyệt gộp; các kiểm tra bắt buộc, lượt rà soát được yêu cầu và quy tắc dự án vẫn áp dụng.
Mỗi bước giữa rà soát và thủy thủ hiện trong **Hoạt động** của tác vụ thành một dòng, chẳng hạn "Vòng rà soát 2 ở 7551832 tìm thấy 8 điểm cần sửa; ứng dụng đã gửi chúng cho thủy thủ.", còn những lời đã gửi cho thủy thủ vẫn nằm trong thẻ **Thủy thủ**.
Dòng của một vòng rà soát cũng cho biết thay đổi lớn đến đâu ở phiên bản đó, chẳng hạn "Thay đổi ở 7551832 gồm +4.621 −0 dòng.", các tệp mà dự án đánh dấu là được tạo tự động được đếm riêng, để bạn thấy một thay đổi lớn dần qua từng vòng.
Khi một thay đổi lớn vượt xa kế hoạch đã duyệt qua các vòng rà soát, người rà soát, hoặc thủy thủ khi không có vòng rà soát nào đang mở, sẽ ngừng thêm vào cùng thiết kế đó và hỏi bạn trên một thẻ: một bước nhỏ hơn mà vẫn dùng được, một thiết kế đơn giản hơn giữ mọi bảo đảm, hoặc tiếp tục như đã xây. Câu trả lời của bạn giữ nguyên cho đến khi thay đổi vượt quá điều bạn đã chấp nhận.

### Khi một bước kiểm tra trực tiếp không chạy được {#when-a-live-check-cannot-run}

Khi một bước kiểm tra trong phần chứng minh không chạy được, chẳng hạn bước cần một máy tính thứ hai, thủy thủ hỏi bạn trên một thẻ những bước kiểm tra nào được đi tiếp mà không có chứng minh trực tiếp; phần còn lại vẫn bị giữ.
Thuyền phó của bạn cũng có thể hỏi câu đó trên thẻ của mình, và câu trả lời của bạn ở đó có hiệu lực cho tác vụ ấy.
Thủy thủ có thể tiếp tục sửa công việc trong khi thẻ chờ: câu trả lời của bạn vẫn có hiệu lực miễn là các bước kiểm tra thẻ nêu vẫn giữ nguyên nội dung và chưa có lần chạy nào mới hơn.

### Mô hình nào rà soát {#which-model-reviews}

Một lượt rà soát độc lập chạy trên một mô hình của nhà cung cấp khác với nhà cung cấp đã xây dựng thay đổi, ở cùng mức, để một họ mô hình thứ hai đọc nó.
Khi không có nhà cung cấp nào khác mà bạn đã đăng nhập có mô hình ở mức đó, lượt rà soát chạy trên nhà cung cấp của người xây dựng.

Hạn mức gói của bạn là ngoại lệ duy nhất.
Khi mô hình ở mức đó của mọi nhà cung cấp khác chỉ còn 10% hạn mức hoặc ít hơn, hoặc đang tiêu tín dụng, và nhà cung cấp của người xây dựng có mô hình ở mức đó còn hơn 10%, lượt rà soát ở lại với nhà cung cấp của người xây dựng.
Mô hình của một nhà cung cấp khác mà hạn mức chưa được đọc thì vẫn nhận lượt rà soát.

Mục **Vì sao chọn mô hình này** của tác vụ cho biết mô hình nào rà soát và nêu tên mô hình đã bị bỏ qua.

Để tự chọn mô hình, hãy nói với thuyền phó của bạn:

- “Rà soát các thay đổi của tôi bằng” kèm tên mô hình: thuyền phó giữ điều này làm chỉ dẫn cố định cho các lượt rà soát sau, được dùng khi mô hình đó có thể nhận lượt rà soát.
- “Chuyển” mã của một lượt rà soát “sang” một mô hình: thuyền phó chuyển lượt rà soát đang chạy đó.

## Đổi mô hình của một tác vụ {#switch-a-tasks-model}

Một tác vụ đã bắt đầu có thể đổi sang mô hình khác và tiếp tục từ chỗ nó đang dừng.
Nó giữ khóa, nhánh, bản làm việc, bản ghi và pull request của mình; chỉ mô hình làm việc là thay đổi.

Trong thẻ mục **Thông tin** của tác vụ, nhấn giá trị **Mô hình**, hoặc chạy **Chuyển mô hình của tác vụ** từ tìm kiếm lệnh.
Menu liệt kê bốn mức Độ khó: Cao cấp, Khó, Thường và Đơn giản.
Mỗi mức mở ra một danh sách bên cạnh:

- **Tự động** nêu tên mô hình mà ứng dụng sẽ chọn ở mức đó ngay bây giờ; chọn nó để ứng dụng tự chọn.
- Sau đó là từng mô hình bạn đã đặt ở mức đó trong Cài đặt → **Trí tuệ**. Mô hình đang làm việc ghi **Đang chạy**.

Một mô hình hiện không thể nhận tác vụ vẫn nằm trong danh sách, bị làm mờ, kèm lý do: chẳng hạn hạn mức của gói đó đã dùng hết, hoặc nó không đọc được hình ảnh trong điều bạn yêu cầu.
Dùng các phím mũi tên để di chuyển trong menu, mũi tên phải để mở một mức, mũi tên trái để quay lại và Escape để đóng.

Bạn cũng có thể nhờ thuyền phó của mình, chẳng hạn “Chuyển WEB-12 sang” rồi nêu tên một mô hình.

Một thủy thủ đang giữa một lượt sẽ hoàn thành lượt đó trước: việc đổi phải chờ, và bản ghi của tác vụ ghi “Sẽ chuyển sang” mô hình mới “khi lượt này kết thúc”, còn mô hình hiện tại vẫn làm việc cho đến lúc đó.
Giá trị **Mô hình** hiện mô hình hiện tại, một mũi tên và mô hình mới, còn **Độ khó** hiện mức mới theo cách tương tự khi nó thay đổi.
Trong lúc chờ:

- **Chuyển ngay** dừng lượt và đổi ngay, và mô hình mới tiếp tục công việc.
- **Giữ**, theo sau là tên mô hình hiện tại, giữ nguyên mô hình hiện tại.

Mỗi bước có một dòng trong mục **Hoạt động** của tác vụ.

Đổi mô hình không giống với việc yêu cầu một kết quả tốt hơn.
Thử lại trên một mô hình mạnh hơn sẽ bắt đầu một tác vụ mới tiếp nối công việc, với khóa riêng; còn đổi mô hình giữ nguyên cùng một tác vụ.

## Hỏi trước khi gộp {#asking-before-merging}

Mỗi dự án hoặc hỏi trước khi gộp, hoặc tự động gộp.
Công tắc **Hỏi trước khi gộp** trong Cài đặt → Dự án quyết định điều này.
Khi công tắc bật, công việc đã xong sẽ chờ thẻ gộp của bạn.
Khi công tắc tắt, công việc đạt các kiểm tra có thể được gộp mà không hỏi bạn, và sau đó bạn nhận được một thẻ kèm bản mô tả của nó.
Để thay đổi điều này cho một tác vụ, hãy nói với thuyền phó của bạn.

## Một bước chờ công việc {#a-step-that-waits-on-work}

Khi bạn yêu cầu một việc bên ngoài dự án của bạn sau khi công việc xong, chẳng hạn đóng một vấn đề (issue) hoặc đăng một cập nhật, thuyền phó tạo bước đó thành một tác vụ riêng.
Nó chờ mọi tác vụ làm công việc đó, kể cả các phần được thêm về sau.

- Nó chỉ bắt đầu khi mỗi tác vụ đó đã gộp thay đổi của mình, hoặc đã xong mà không có gì để gộp.
- Nếu một trong số đó bị bỏ qua, bước này không làm gì và thuyền phó sẽ báo cho bạn.
- Nếu bạn yêu cầu bước này khi công việc đã nằm trong một bản phát hành, nó chờ cho đến khi một tag của dự án chứa công việc đó; xem [Tự động hóa](/vi/automation/#when-it-runs).
  Infinitary tự đọc các tag của dự án mỗi 5 phút, nên bước này bắt đầu ngay sau khi một tag chứa công việc; một dự án không bao giờ gắn tag cho bản phát hành thì không có gì để bước này chờ.

Infinitary không thêm lời đóng nào vào một thay đổi đã gộp, nên vấn đề được đóng thông qua tác vụ riêng của bước đó.

## Đóng một tác vụ {#closing-a-task}

Hầu hết các tác vụ tự đóng:

- Gộp thay đổi của tác vụ sẽ đóng tác vụ.
- **Hủy bỏ** trên thẻ gộp sẽ bỏ đi công việc.
- **Xong** trên một ghi chú trả lời câu hỏi của bạn sẽ đóng tác vụ là đã được trả lời.

Bạn cũng có thể đóng một tác vụ từ thẻ của nó:

- **Bỏ qua tác vụ** kết thúc nó.
  Thủy thủ đang làm việc sẽ dừng, và công việc dở dang của nó được giữ lại.
- **Đóng là đã xong**, trên một tác vụ đã bắt đầu, cho biết công việc đã xong.

Một tác vụ đã đóng vẫn giữ hồ sơ của nó.
Công việc đã bỏ qua ở lại trên bảng trong một tuần, chỉ để đọc.
