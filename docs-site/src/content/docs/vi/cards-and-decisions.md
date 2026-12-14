---
source:
  start:
    "9d7e569be61670c2"
  "#the-stack":
    "825662c3f206eb1f"
  "#which-project-a-card-is-about":
    "18593b55bd1241fb"
  "#the-list":
    "67cce1561ba5ecb6"
  "#side-by-side-on-a-wide-window":
    "2de24cc20d9b6468"
  "#notes-and-decisions":
    "bf6b3aee1900440d"
  "#answering-a-decision":
    "bcfa5ef78ceec0be"
  "#old-and-new-wording":
    "c05bed1b00287465"
  "#the-reply-field-and-the-thread":
    "8861058583725f9d"
  "#pointing-at-part-of-a-card":
    "59a116f170d01d5d"
  "#pointing-at-a-picture":
    "fcd6ef23f15f740f"
  "#putting-a-card-aside":
    "991e188c22a3d426"
  "#maximizing-a-card":
    "85b900b8ab9b6012"
  "#when-a-card-no-longer-fits":
    "7933ab3dbe226270"
  "#finding-words-in-a-card":
    "b8d71a7e044ef381"
  "#links-in-a-card":
    "385e226415cbfc72"
  "#merge-cards":
    "2d88f0eeb6edcf79"
  "#critique-a-plan":
    "b0dd380476e9a04a"
  "#things-only-you-can-do":
    "025ed1270e1337c3"
  "#past-cards":
    "db44c21a731ab8a2"
title: Thẻ và quyết định
description: Cách thuyền phó và thủy thủ đoàn của bạn mang đến cho bạn câu trả lời và quyết định dưới dạng thẻ, và cách trả lời chúng.
---

Thẻ là cách thuyền phó hoặc một thủy thủ mang đến cho bạn điều gì đó.
Mỗi thẻ mang một câu trả lời, một phát hiện hoặc một quyết định, kèm bằng chứng đứng sau nó.
Thẻ hiện lên ở giữa cửa sổ, phía trên thuyền phó của bạn.

## Chồng thẻ {#the-stack}

Khi có nhiều hơn một thẻ đang chờ, chúng xếp thành một chồng, và bạn thấy từng thẻ một.
Một thẻ mới đến mà không đẩy thẻ bạn đang đọc sang một bên.
Trong các thẻ cùng loại, thẻ về tác vụ khẩn cấp hơn đứng trước, rồi đến thẻ cũ nhất; khi mức ưu tiên của một tác vụ thay đổi, các thẻ được sắp xếp lại mà không di chuyển thẻ bạn đang đọc.

- **Hiện thẻ tiếp theo**: ⇧⌘] (Ctrl+Shift+] trên Linux và Windows).
- **Hiện thẻ trước đó**: ⇧⌘[ (Ctrl+Shift+[ trên Linux và Windows).

Để tìm thẳng một thẻ, hãy mở tìm kiếm lệnh bằng ⌘K (Ctrl+K trên Linux và Windows) và gõ một phần tiêu đề, dự án hoặc mã tác vụ của thẻ.
Chọn thẻ dưới **Thẻ** và nhấn Enter để đưa nó lên trước, kể cả khi bạn đã đặt nó sang một bên hoặc chế độ tập trung vào dự án của bạn đang giữ nó lại.
Chọn **Đi tới một thẻ** trong tìm kiếm lệnh để liệt kê mọi thẻ đang mở mà không cần gõ bộ lọc.

Tác vụ có thẻ đang chờ bạn được liệt kê dưới Đang chờ bạn trong Tác vụ.
Các phím trên trang này là phím tiêu chuẩn; [Bàn phím](/vi/keyboard/) liệt kê mọi phím, cho từng bộ phím bạn có thể chọn.

## Thẻ thuộc về dự án nào {#which-project-a-card-is-about}

Một thẻ về một tác vụ mở đầu dòng trên cùng bằng mã tác vụ, chẳng hạn `WEB-12`.
Phần dự án của mã, `WEB`, sáng hơn phần số, nên bạn nhận ra ngay dự án nào đã gửi thẻ.
Chỉ vào phần dự án, hoặc chuyển tới nó bằng Tab, để xem tên dự án, số tác vụ của dự án đang chờ bạn, đang làm hoặc đang nghỉ, và các kho lưu trữ của dự án khi nó có nhiều hơn một kho.
Chỉ vào phần số để xem tóm tắt của tác vụ.
Nhấp vào một trong hai phần, hoặc nhấn Enter trên phần đó, sẽ mở tác vụ.
Mã tác vụ trong nội dung thẻ, trong chuỗi trao đổi của thẻ hoặc trong bảng Hoạt động cũng được chia như vậy, và các phần của nó hoạt động giống hệt.
Thẻ do thuyền phó của bạn viết không ghi tác vụ nào ở dòng trên cùng. Thay vào đó, thẻ ghi các dự án của những tác vụ mà nó tác động hoặc nhắc đến, chẳng hạn `APP · WEB · first mate`, và một con số như `+1` cho các dự án sau hai dự án đầu.
Chỉ vào một dự án, hoặc chuyển tới nó bằng Tab, để xem tóm tắt của dự án; nhấp vào nó sẽ mở tác vụ thuộc dự án đó.

## Danh sách {#the-list}

Để xem mọi thẻ đang chờ cùng lúc, hãy nhấn **Danh sách** trong bộ chuyển chế độ xem ở bên trái các số thứ tự thẻ, hoặc ⇧⌘U (Ctrl+Shift+U trên Linux và Windows).
Bộ chuyển có ba phần, **Danh sách**, **Xếp chồng** và **Cuộc trò chuyện**, và làm sáng chế độ xem bạn đang thấy; ⌥⌘← và ⌥⌘→ hiện chế độ xem ở bên trái hoặc bên phải của nó.
Khi không dùng tới, nó chỉ hiện chế độ xem bạn đang ở; hai phần còn lại hiện ra khi con trỏ hoặc bàn phím đến nó.
Mỗi thẻ trở thành một hàng, theo cùng thứ tự với chồng thẻ, với loại thẻ, mã tác vụ, tiêu đề và thời điểm thẻ đến; một chấm xanh lam đánh dấu thẻ bạn chưa đọc, và một chấm cam đánh dấu thẻ có thủy thủ đang làm việc lúc này (thay cho chấm xanh lam trong khi tiêu đề vẫn sáng và in đậm).
Nhấn vào một hàng, hoặc di chuyển tới nó bằng ↑ và ↓ rồi nhấn Enter, để mở thẻ của hàng đó.
Khi bạn trả lời hoặc đặt thẻ sang một bên, danh sách trở lại với thẻ tiếp theo được chọn; Esc hoặc **Danh sách** trong bộ chuyển quay về mà không trả lời.
Khi con trỏ chuột nằm trên một hàng, hàng đó có **Đặt sang một bên**, và một ghi chú còn có dấu kiểm riêng của nó, để bạn xử lý mà không cần mở ra.
Dấu trừ ở góc trên bên phải thanh tiêu đề của danh sách đặt mọi thẻ sang một bên cùng lúc, như ⌥⇧⌘M (Ctrl+Alt+Shift+M trên Linux và Windows), để dọn trống phần giữa cửa sổ.
Các thẻ bạn đã đặt sang một bên được gấp lại ở cuối danh sách.
Nhấn **Xếp chồng** để quay lại xem từng thẻ một; ứng dụng ghi nhớ lựa chọn của bạn.

## Cạnh nhau trên cửa sổ rộng {#side-by-side-on-a-wide-window}

Trên cửa sổ rộng, danh sách, thẻ và cuộc trò chuyện hiển thị cạnh nhau thành các cột, ở nơi phần giữa cửa sổ lẽ ra để trống bên cạnh một thẻ.
Khi đủ chỗ cho hai cột, danh sách nằm cạnh thẻ, và khi mở cuộc trò chuyện, nó hiện ở chỗ của danh sách; khi đủ chỗ cho ba cột, cả ba cùng hiện.
Mỗi lúc chỉ một cột nhận ↑, ↓ và Enter, và phần của cột đó trên nút chuyển được gạch chân: ⌥⌘← và ⌥⌘→ chuyển giữa các cột, còn ⇧⌘U (Ctrl+Shift+U trên Linux và Windows) chuyển giữa danh sách và thẻ.
Trong danh sách, ↑ và ↓ hiện ngay từng thẻ bên cạnh, và Enter chuyển sang thẻ.
Esc quay lại cột bạn vừa rời; khi có hai cột, Esc trong cuộc trò chuyện sẽ đóng nó và đưa danh sách trở lại.
Một thẻ phóng to vẫn che các cột, và Esc đưa các cột trở lại.
Để chỉ xem một chế độ mỗi lúc, hãy tắt **Hiển thị các chế độ xem cạnh nhau trên cửa sổ rộng** trong Cài đặt, Giao diện.

## Ghi chú và quyết định {#notes-and-decisions}

<img class="picture-dark" src="/pictures/window-dark.webp" alt="Một thẻ quyết định ở giữa cửa sổ, phía trên ô tin nhắn: một câu hỏi với hai lựa chọn, ô trả lời, và các nút Từ chối, Lưu và hoãn lại, Phê duyệt và xây dựng." width="1280" height="720" />
<img class="picture-light" src="/pictures/window-light.webp" alt="Một thẻ quyết định ở giữa cửa sổ, phía trên ô tin nhắn: một câu hỏi với hai lựa chọn, ô trả lời, và các nút Từ chối, Lưu và hoãn lại, Phê duyệt và xây dựng." width="1280" height="720" />

Thẻ thuộc một trong hai loại, được ghi ở đầu thẻ:

- **Ghi chú** cho bạn biết điều gì đó và không hỏi gì.
  Nút duy nhất của nó là **Đã hiểu**, hoặc **Xong** khi việc đọc nó khép lại tác vụ mà nó trả lời.
- **Quyết định** đề nghị bạn chọn.
  Nó đưa ra hai hoặc ba lựa chọn, và lựa chọn mà người viết đề xuất là nút chính.

Hầu hết các quyết định còn có một nút **Từ chối** kín đáo, để kết thúc thẻ mà không chọn lựa chọn nào; hãy gõ vào ô bên dưới nếu bạn muốn nói lý do.

## Trả lời một quyết định {#answering-a-decision}

Nhấn một nút để chọn.
⌘1 (Ctrl+1 trên Linux và Windows) nhấn nút chính, và ⌘2 đến ⌘4 nhấn các nút còn lại.

Một số thẻ hỏi nhiều hơn một câu hỏi trong phần thân, đặt cạnh phần mà mỗi câu hỏi nói tới.
Chọn một câu trả lời cho từng câu, rồi nhấn một nút để gửi tất cả cùng lúc.
Nhấp vào bên trong thẻ không bao giờ tự gửi đi điều gì.
Để gửi câu trả lời mà không chọn, nhấn ⌘Enter (Ctrl+Enter trên Linux và Windows) trong một câu hỏi: chúng được gửi như một phản hồi, kèm những gì đã gõ trong ô phản hồi, và thẻ vẫn ở lại.

- Không có gì được chọn sẵn cho bạn.
  Lựa chọn mà người viết đề xuất mang nhãn **Đề xuất**.
- Câu hỏi bạn có thể bỏ qua thì gắn nhãn **Mặc định** cho lựa chọn đó.
  Nếu bạn để nguyên câu hỏi, câu trả lời của bạn là lựa chọn mặc định.
- Một con số cạnh các nút cho biết còn bao nhiêu câu hỏi cần trả lời.
  Khi các nút không vừa trên một hàng, con số đó và **Từ chối** nằm cạnh ô trả lời.
- Mỗi câu hỏi có lựa chọn đều kết thúc bằng **Điều khác**.
  Chọn nó và viết câu trả lời của riêng bạn vào ô vừa mở ra.

## Cách viết cũ và mới {#old-and-new-wording}

Khi một thẻ đề nghị bạn xác nhận cách viết mới cho một thứ đang có hiệu lực, chẳng hạn một chỉ dẫn, yêu cầu của một tự động hóa, một runbook hay tệp hướng dẫn của một dự án, thẻ sẽ hiển thị cách viết hiện tại bên cạnh cách viết đề xuất.
Những từ mà cách viết mới bỏ đi bị gạch ngang, còn những từ nó thêm vào được tô sáng.
Trên thẻ hẹp, cách viết đề xuất nằm bên dưới cách viết hiện tại.
Cách viết rất dài, hoặc gần như không có gì chung với cách viết hiện tại, được hiển thị nguyên vẹn và không đánh dấu.

## Ô trả lời và chuỗi trao đổi {#the-reply-field-and-the-thread}

Mọi thẻ đều có một ô dưới phần thân ghi “có gì muốn thêm không?”, trừ thẻ chào mừng.
Câu trả lời dưới một thẻ được hiển thị khi thuyền phó của bạn đang ngừng hoạt động sẽ chờ đến khi thuyền phó trở lại, và thẻ vẫn ở đó cho đến khi thuyền phó trả lời tại đó.

- Gõ vào ô và nhấn **TrÃ² chuyá»n** để gửi câu trả lời mà không chọn.
- Gõ vào ô và nhấn một lựa chọn để gửi lời của bạn kèm lựa chọn đó.

Câu trả lời được gửi tới người đã viết thẻ.
Trên một thẻ do chính Infinitary đưa ra, câu trả lời được gửi tới thủy thủ đã yêu cầu thẻ đó, hoặc nếu không thì tới thuyền phó của bạn.
Câu trả lời đầu tiên mở một chuỗi trao đổi bên cạnh thẻ, và người viết trả lời tại đó.
Ô trả lời và các nút của thẻ chuyển xuống cuối chuỗi trao đổi, với **TrÃ² chuyá»n** vẫn ở cuối, sau lựa chọn chính.
Khi người viết thay đổi thẻ để trả lời, thẻ được sửa ngay tại chỗ, và chuỗi trao đổi ghi lại điều đó.
Để gấp chuỗi trao đổi trở lại vào thẻ, hãy nhấn ⌘\ (Ctrl+\ trên Linux và Windows).

Thẻ vẫn giữ nguyên vị trí trong khi người viết xử lý câu trả lời của bạn.
Một thủy thủ vẽ lại thẻ của mình một lần, khi đã làm xong.

Khi lời bạn viết trong chuỗi trao đổi quyết định điều một thẻ quyết định đang hỏi, tác giả của thẻ có thể đánh dấu câu trả lời của mình là đã chốt thẻ.
Các lựa chọn của thẻ biến mất, và thẻ vẫn ở trước mặt bạn với dòng "Đã chốt theo trả lời của bạn", điều đã quyết định và một nút **Đóng**.
Lời bạn được giữ làm câu trả lời của thẻ, nên cùng câu hỏi đó sẽ không bị hỏi lại.

## Chỉ vào một phần của thẻ {#pointing-at-part-of-a-card}

Để nói lời của bạn nhắm tới phần nào của thẻ, hãy chỉ vào phần đó.

1. Nhấn **Chỉ vào**, biểu tượng con trỏ ở góc trên bên phải thẻ, trước kính lúp, hoặc ⇧⌘A (Ctrl+Shift+A trên Linux và Windows).
2. Nhấp vào một phần của thẻ, hoặc di chuyển tới nó bằng các phím mũi tên rồi nhấn Enter.
3. Gõ một nhận xét, hoặc để trống, rồi nhấn **Xếp hàng**.

Bạn cũng có thể chọn các từ trong thẻ và nhấn **Ghi chú** bên dưới chúng.
**Sao chép** nằm bên cạnh và sao chép nguyên vẹn các từ đã chọn, như ⌘C (Ctrl+C trên Linux và Windows).
Nhấp chuột phải vào các từ đã chọn trong cửa sổ chính của Infinitary sẽ mở một menu có **Sao chép**; trong ô nhập chữ, menu còn có **Cắt**, **Dán** và **Chọn tất cả**.
Trang web trên thẻ mục Trình duyệt của một tác vụ, ảnh đang mở và đồ thị kiến thức giữ menu chuột phải riêng của chúng.

Bạn cũng có thể di chuyển con trỏ qua các từ của thẻ và chọn hoặc trả lời bằng bàn phím, giống như chế độ normal và visual của Vim.
Với bộ phím Vim hoặc Tmux, nhấn một phím di chuyển trên thẻ (`h`, `j`, `k`, `l`, `w`, `b`, `e`, `0`, `$`, `G`, ←, →, Home hoặc End) sẽ hiện con trỏ tại chỗ bạn đã nhấp hoặc tại những từ đầu tiên đang hiển thị, còn ↑, ↓ và Space vẫn cuộn và mang con trỏ theo.
Với các bộ phím khác, hãy tìm lệnh **Di chuyển con trỏ trong thẻ** (hoặc **Chọn từ trong thẻ** để chọn ngay).
Trên thẻ quyết định, dùng `{` và `}` với Vim hoặc Tmux (hoặc **Câu hỏi tiếp theo** và **Câu hỏi trước** với các bộ phím khác) để chuyển giữa các câu hỏi và tới các nút ở chân thẻ sau câu hỏi cuối cùng; Space chọn một lựa chọn, Enter chọn một lựa chọn dạng nút radio và chuyển sang câu hỏi tiếp theo, `1` đến `9` chọn một lựa chọn theo số, và `i` hoặc Enter mở một ô nhập để gõ, với Escape để quay về con trỏ.
Từ con trỏ, nhấn Shift cùng một phím mũi tên (hoặc `v` với Vim hoặc Tmux) để chọn từ, mở rộng vùng chọn bằng các phím di chuyển (`o` đổi chỗ hai đầu vùng chọn với Vim hoặc Tmux), rồi nhấn Enter để viết ghi chú, `y` để sao chép, hoặc `V` (Shift+V) với Vim hoặc Tmux để chỉ vào toàn bộ phần đó.
Escape thoát vùng chọn về lại con trỏ và Escape lần thứ hai ẩn con trỏ; sau khi bạn xếp hàng một ghi chú, con trỏ trở về cuối những từ đó.
Một dải ở cuối cửa sổ liệt kê các phím đang dùng được cho từng chế độ.

Mỗi ghi chú chờ trong chuỗi trao đổi, được ghi **Chưa gửi**, với **Sửa** và **Gỡ bỏ**.
**Chỉ vào** tắt sau mỗi ghi chú, nên hãy nhấn lại cho phần tiếp theo.
Khi có hai ghi chú đang chờ, **TrÃ² chuyá»n** đổi thành **Gửi 2 ghi chú**, và gửi chúng cùng nhau thành một câu trả lời.
Người viết thẻ đọc từng ghi chú cùng với phần mà nó chỉ vào, và với vị trí của nó bằng lời: lựa chọn hoặc dòng chứa những từ bạn đã chọn, câu hỏi hoặc tiêu đề phía trên, và trên thẻ của một tự động hóa là việc có dòng chứa những từ đó.
Vì vậy, một ghi chú trên một từ mà thẻ lặp lại nhiều lần vẫn đến đúng câu hỏi bạn muốn nói.
Thuyền phó của bạn chỉ chuyển ghi chú đến nhiệm vụ hoặc mục mà vị trí đó nêu tên; khi vị trí có thể chỉ nhiều mục, nó hỏi bạn trong chuỗi trao đổi của thẻ xem bạn muốn nói mục nào trước khi chuyển ghi chú.

### Chỉ vào một bức ảnh {#pointing-at-a-picture}

Nhấp vào một bức ảnh trên thẻ để xem lớn hơn.
Tại đó, nhấn **Chỉ vào** để đánh dấu một chỗ trên ảnh.

- Với **Khung hoặc điểm**, hãy kéo một khung hoặc nhấn vào một điểm.
- Với **Nét vẽ tay**, hãy vẽ một nét.
- Từ bàn phím, các phím mũi tên di chuyển khung, Shift cùng một phím mũi tên đổi kích thước khung, và Enter viết ghi chú.

Mỗi dấu đánh dấu được gán một số, và ghi chú của nó chờ trong chuỗi trao đổi kèm một bản thu nhỏ của ảnh.
Khi bạn gửi, người viết nhận được ảnh với mọi dấu đánh dấu được vẽ lên đó.
Một câu trả lời mang theo ảnh tổng cộng tối đa 25 MB.

## Đặt một thẻ sang một bên {#putting-a-card-aside}

Mỗi thẻ có một dấu trừ ở góc, **Đặt sang một bên**.
Nó ẩn thẻ mà không trả lời.
Các lựa chọn của bạn và mọi thứ bạn đã gõ vẫn được giữ cùng thẻ.
Thẻ chờ dưới Đang chờ bạn trong Tác vụ, và trở lại khi người viết thay đổi nó.
Với một quyết định, công việc đang chờ quyết định đó vẫn bị tạm giữ cho đến khi bạn trả lời hoặc nhấn **Từ chối**.

- **Đặt thẻ sang một bên**: ⇧⌘M (Ctrl+Shift+M trên Linux và Windows).
- **Đặt mọi thẻ sang một bên hoặc đưa chúng trở lại**: ⌥⇧⌘M (Ctrl+Alt+Shift+M trên Linux và Windows).

Để đưa một thẻ trở lại, hãy nhấp vào tác vụ của nó trong Tác vụ.

## Phóng to một thẻ {#maximizing-a-card}

**Phóng to thẻ**, mũi tên ngay trước dấu trừ ở góc thẻ, cho thẻ toàn bộ chiều cao của cửa sổ để đọc nội dung dài; **Khôi phục kích thước thẻ** hoặc Esc trả thẻ về kích thước thường.
Ô tin nhắn lùi sang một bên khi một thẻ đang phóng to.
Các bảng bên đang mở vẫn ở cạnh thẻ chừng nào khoảng trống giữa chúng còn vừa một thẻ cỡ Đầy đủ, và F6 vẫn tới được chúng.
Trong cửa sổ hẹp hơn, các bảng lùi sang một bên và thẻ chiếm cả cửa sổ; hãy thu gọn các bảng để thẻ chiếm cả cửa sổ trên cửa sổ rộng.

## Khi một thẻ không còn phù hợp {#when-a-card-no-longer-fits}

Mỗi lý do khiến bạn muốn một thẻ biến mất có một cách riêng:

- **Không, không lựa chọn nào cả**: nhấn **Từ chối**. Thẻ đóng lại, và người viết tiếp tục mà không dùng các lựa chọn đó.
- **Đã giải quyết ở nơi khác**: gõ nơi việc đó đã được giải quyết rồi nhấn **Từ chối**. Thẻ đóng lại, và người viết đọc công việc đó rồi tiếp tục từ đó mà không làm lại hay hoàn tác nó.
- **Không còn áp dụng**: gõ lý do rồi nhấn **Từ chối**. Thẻ đóng lại, và người viết bỏ câu hỏi đó.
- **Chưa phải lúc**: nhấn **Đặt sang một bên**. Thẻ được ẩn đi, và công việc của nó vẫn chờ bạn.
- **Muốn trao đổi thêm**: gõ lời của bạn rồi nhấn **TrÃ² chuyá»n**. Thẻ vẫn mở trong khi người viết trả lời, sửa lại hoặc rút lại thẻ.
- **Đã xem và xong**: nhấn **Đóng** trên một thẻ đã kết thúc, hoặc **Đã hiểu** trên một ghi chú. Thẻ rời khỏi màn hình của bạn và hồ sơ vẫn giữ nguyên.

## Tìm từ trong thẻ {#finding-words-in-a-card}

Nhấn ⌘F (Ctrl+F trên Linux và Windows), hoặc kính lúp ở đầu thẻ, để tìm từ trong thẻ đang hiển thị.
Gõ vào ô vừa mở ra, và các kết quả khớp sáng lên ngay khi bạn gõ.
Chữ hoa và dấu thanh không tạo ra khác biệt.
Một con số như “2 / 7” cho biết bạn đang ở kết quả nào.

- **Kết quả tiếp theo**: Enter hoặc ⌘G (Ctrl+G trên Linux và Windows).
- **Kết quả trước**: Shift+Enter hoặc ⇧⌘G (Ctrl+Shift+G trên Linux và Windows).
- **Đóng tìm kiếm**: Escape.

Với bộ phím Vim hoặc Tmux, / mở tìm kiếm trên thẻ đang hiển thị, Enter rời ô nhập để về thẻ trong khi các kết quả khớp vẫn sáng, và N cùng Shift+N chuyển tới kết quả tiếp theo và kết quả trước.

Tìm kiếm duyệt qua toàn bộ thẻ: tiêu đề, phần thân, các phần được gấp lại và chuỗi trao đổi.
Một phần được gấp lại sẽ mở ra khi kết quả khớp nằm bên trong nó.
Tìm kiếm hoạt động giống vậy trong một thẻ đã qua, trong [toàn bộ cuộc trò chuyện](/vi/the-first-mate/#the-whole-conversation) và trên thẻ của một tác vụ, trừ thẻ mục Trình duyệt của nó.

## Liên kết trong thẻ {#links-in-a-card}

Một địa chỉ web trong thẻ sẽ mở trong trình duyệt mặc định của bạn khi bạn nhấp, chạm hoặc nhấn Enter vào nó.
Điều đó bao gồm cả địa chỉ mà một thủy thủ viết dưới dạng chữ thường, chẳng hạn một bước bảo mở trang đăng nhập, trên máy tính của bạn và trên iPhone hoặc iPad của bạn.
Nó nhận các địa chỉ bắt đầu bằng https://, và các địa chỉ http:// trên chính máy tính của bạn.
Một địa chỉ dài sẽ xuống dòng bên trong thẻ.
Một địa chỉ mà ứng dụng không mở được sẽ giữ nguyên là chữ, trong thẻ và trong chuỗi trao đổi, để không bao giờ trông như một liên kết không làm gì cả.
Một địa chỉ trong chuỗi trao đổi của thẻ, trong câu trả lời của bạn và của thủy thủ đoàn, cũng mở theo cách đó.

## Thẻ gộp {#merge-cards}

Khi một thay đổi đã sẵn sàng, thủy thủ của nó mang đến một thẻ gộp.
Thẻ kể bản mô tả của thay đổi: vì sao, điều gì đã thay đổi, và điều gì đã được kiểm tra.

**Ảnh Trước và Sau.**
Mỗi màn hình mà thay đổi chạm tới cho thấy nó trông như thế nào trước đây và bây giờ, đặt cạnh nhau.
Một màn hình mới chỉ có Sau.
Nhấp vào một bức ảnh để xem lớn hơn, và để [chỉ vào một chỗ trên ảnh](#pointing-at-a-picture).
Trong chế độ xem lớn, các phím mũi tên hoặc các mũi tên ở hai bên sẽ đi qua mọi ảnh trên thẻ, nên ảnh Trước và Sau của một màn hình chỉ cách nhau một phím.
Một bản ghi minh họa có nút phát.

**Hình vẽ rủi ro.**
Ở góc trên bên phải thẻ, một hình vẽ nhỏ chấm điểm thay đổi theo bảy khía cạnh: Phạm vi ảnh hưởng, Hành vi, Hoàn tác, Bằng chứng, Độ nhạy cảm, Mức độ mới và Phụ thuộc.
Mỗi khía cạnh là thấp, trung bình hoặc cao, và hình vẽ phình ra về phía các khía cạnh cao hơn.
Đặt con trỏ lên một chấm để đọc lý do của thủy thủ.
Không có điểm tổng.

**Tệp để lưu.**
Một thay đổi có thể mang theo tệp để bạn giữ, chẳng hạn một tài liệu mà nó sửa hoặc một bức ảnh được tạo từ nó.
Mỗi tệp có một hàng với **Lưu**, và không gì đến được máy tính của bạn cho đến khi bạn nhấn nút đó.
Khi lời của thẻ cần thêm chỗ, từ hai tệp trở lên được gấp lại thành một hàng nêu tên chúng, với **Hiện tất cả** và **Lưu tất cả**.
Một tệp PDF, bản ghi, ảnh hoặc âm thanh còn có **Xem**, mở tệp trong trình xem riêng của ứng dụng phủ lên cửa sổ: lật trang hoặc phóng to PDF bằng các phím mũi tên và + hoặc -, phát bản ghi bằng phím Space, lưu từ đó, và nhấn Esc để đóng.
Một tệp trong thay đổi lấy từ phiên bản đang được đề xuất, và hàng của nó cho biết khi tệp được tạo từ một phiên bản trước đó.

**Các nút.**
**Gộp pull request** gộp nó, **Rà soát kỹ** yêu cầu một lượt rà soát độc lập trước, và **Hủy bỏ** bỏ đi công việc.
Khi máy chủ dự án vẫn cần một người rà soát, nút ghi **Gộp ngay khi được phê duyệt**: lần nhấp của bạn được giữ lại, tác vụ chờ những người rà soát mà nó nêu tên, và thay đổi được gộp ngay khi họ phê duyệt. Nếu GitHub cho phép tài khoản đăng nhập của bạn gộp mà không cần rà soát, nút vẫn là **Gộp pull request**, dòng Phê duyệt cho biết tài khoản đăng nhập của bạn có thể gộp mà không cần rà soát, và lần nhấp của bạn gộp ngay lập tức.
Khi việc gộp của một dự án cần rà soát, pull request của nó mở dưới dạng bản nháp, và nút ghi **Gửi đi rà soát**: lần nhấp của bạn đánh dấu nó sẵn sàng cho những người rà soát mà thẻ nêu tên, hoặc cho biết ai có thể phê duyệt khi máy chủ không yêu cầu ai cả, và thay đổi được gộp ngay khi được phê duyệt.
Xem [Tác vụ đầu tiên của bạn](/vi/your-first-task/) để biết mỗi nút làm gì trong khi các kiểm tra đang chạy hoặc sau khi chúng thất bại.

## Phản biện một kế hoạch {#critique-a-plan}

Thẻ kế hoạch đã sẵn sàng để duyệt có nút **Phản biện** bên trái nút chính.
Nhấn nút để một người đánh giá độc lập đọc kế hoạch trước khi bạn duyệt: nó đọc thẻ, lời của bạn và báo cáo của người lập kế hoạch, không bao giờ đọc cuộc trò chuyện của người lập kế hoạch, và xem hướng đi cùng hình dạng của kế hoạch có đúng không.
Không gì được duyệt hay đóng, và thẻ vẫn ở đó với một dòng phản biện cho biết mô hình nào đang đọc.
Khi phản biện xong, dòng này đếm các phát hiện theo mức nghiêm trọng, và người lập kế hoạch sửa chính thẻ đó: đổi kế hoạch ở chỗ đồng ý, hỏi bạn ở chỗ chỉ lựa chọn của bạn mới quyết được, và gộp các phát hiện vào thẻ.
Sau khi kế hoạch thay đổi, nút đổi thành **Phản biện lại**.
Tự động quyết định và vuốt không bao giờ nhấn nút này.

## Những việc chỉ bạn mới làm được {#things-only-you-can-do}

Đôi khi một thay đổi cần một việc sau khi gộp mà chỉ bạn mới làm được, chẳng hạn cập nhật một ứng dụng trên máy tính khác.
Khi đó, thẻ gộp liệt kê việc này sau phần kể về thay đổi, dưới “Sau khi gộp, bạn cần…”, kèm điều sẽ xảy ra nếu bạn chờ.
Một kế hoạch cũng có thể cần một bước như vậy, chẳng hạn một lần mua hàng hoặc một yêu cầu đứng tên bạn.
Thẻ của kế hoạch liệt kê bước đó dưới “Các bước chỉ bạn mới làm được”, và khi bạn phê duyệt kế hoạch, các phần cần bước đó sẽ chờ nó.
Một kế hoạch được chia thành nhiều phần hiển thị “Thời điểm bắt đầu của từng phần và bước” dưới dạng biểu đồ sau lời và câu hỏi của chính nó, với các bước này ngay sau biểu đồ; mọi kế hoạch khác liệt kê các bước của mình ở đầu thẻ.
Trong biểu đồ, mỗi phần và bước là một thanh đặt tại chỗ nó bắt đầu, chẳng hạn khi bạn phê duyệt kế hoạch hoặc ngay khi một phần trước đó được gộp, với một đường nét đứt từ mỗi thứ mà nó chờ.
Mọi thanh đều dài như nhau: ứng dụng biết thứ tự các phần bắt đầu, chứ không biết mỗi phần mất bao lâu.
Một chú giải dưới biểu đồ nêu tên từng ký hiệu mà biểu đồ vẽ, và một phần đưa ra thay đổi có dấu tích rà soát cẩn thận trong hàng của nó; một phần chỉ tìm câu trả lời thì ghi rằng nó không thay đổi gì và không có dấu tích.
Khi mọi phần và bước đều bắt đầu ngay khi bạn phê duyệt kế hoạch, thẻ liệt kê chúng mà không có biểu đồ, mỗi mục kèm thời điểm bắt đầu, điều kiện và dấu tích rà soát cẩn thận của nó.
Thẻ của một bước chỉ đến khi thủy thủ đoàn đã làm xong công việc mà bước đó cần.
Một bước cũng có thể chờ một bản phát hành: thẻ của nó quay lại ngay khi một tag của dự án chứa công việc đó, và nêu tên tag.
Một kế hoạch có thể ghi điều này ngay trên thẻ của nó, cho một bước hoặc một phần chỉ nên bắt đầu khi một bản phát hành chứa công việc nó cần, và biểu đồ nêu sự chờ đó trong hàng của nó.

Lời đề xuất và thẻ riêng của bước giải thích vì sao thủy thủ đoàn không thể làm bước đó thay bạn.
Sau khi bạn gộp thay đổi hoặc phê duyệt kế hoạch, mỗi việc như vậy trở lại thành một thẻ riêng.
Hãy làm theo những gì thẻ nói, rồi nhấn nút của thẻ để xác nhận.
Nếu không được, hãy dán những gì bạn thấy vào ô của thẻ và chọn **Không thành công**, và thuyền phó của bạn sẽ sắp xếp cách khắc phục.
Một bước làm trên trang web cũng có thể có **Làm trong trình duyệt của thủy thủ đoàn**: thuyền phó của bạn bắt đầu một tác vụ làm bước đó trong trình duyệt của thủy thủ đoàn, còn bạn chỉ đăng nhập, nhập mã, thanh toán hoặc chọn ở đó.
**Để sau** để nó lại dưới Đang chờ bạn trong Tác vụ.
**Từ chối** cho biết bạn sẽ không làm việc đó: thẻ đóng lại, bước bị bỏ qua, và thuyền phó của bạn nhận được lời từ chối của bạn kèm mọi điều bạn đã gõ.

Một bước cần quyền quản trị, chẳng hạn dựng lại hệ thống của một máy Mac, hiện nguyên vẹn lệnh chính xác của nó, kèm **Sao chép**.
Trong cửa sổ Infinitary trên một máy tính mà bước đó nêu, **Chạy trong Terminal** mở lệnh trong terminal của chính bạn ở đó.
Terminal hiện lại lệnh và chỉ chạy khi bạn nhấn Return; đóng cửa sổ thì không có gì chạy.
Kết quả quay về luồng của thẻ cùng phần cuối đầu ra, và một bước hoàn tất khi lệnh thành công sẽ tự hoàn tất.
Trong cửa sổ trên máy tính khác, hoặc trên điện thoại, thẻ cho biết nơi nhấn **Chạy trong Terminal**.

## Thẻ đã qua {#past-cards}

Một thẻ bạn đã trả lời được giữ lại.
Mở tác vụ của nó và chọn thẻ mục **Thẻ** để đọc lại, kèm lựa chọn của bạn.
Nếu thẻ mang theo tệp, chúng lại xuất hiện bên dưới với **Lưu** (hoặc **Mở** khi đã lưu) và **Lưu tất cả** khi chúng được gấp lại, lấy từ phiên bản mới nhất của thẻ; không gì được sao chép cho đến khi bạn nhấn chúng.
Một tệp PDF, bản ghi, ảnh hoặc âm thanh ở đó cũng có **Xem**.
[Toàn bộ cuộc trò chuyện](/vi/the-first-mate/#the-whole-conversation) cũng liệt kê các thẻ bạn đã trả lời, trong chế độ xem **Thẻ** của nó.
