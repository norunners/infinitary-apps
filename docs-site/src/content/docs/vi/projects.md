---
source:
  start:
    "ffd055e0083c7e6c"
  "#add-a-project":
    "090669ea089c0625"
  "#your-github-gitlab-or-bitbucket-sign-in":
    "aa29f8ec21026628"
  "#several-repositories-in-one-project":
    "32a59e372a5d527f"
  "#move-a-repository-to-another-project":
    "c8f36ce7b626de8d"
  "#tags":
    "6943174dfe3fb49d"
  "#working-copies":
    "d41ec02a271c0d74"
  "#focus-on-one-project":
    "063e21dd28f4633a"
  "#how-changes-reach-your-project":
    "5d43118fa2735990"
  "#settings-from-a-projects-files":
    "0a8db2ad1713381e"
  "#the-accounts-a-project-uses":
    "a5e960276b4c3c6e"
  "#remove-a-project":
    "075fb61057ceb150"
  "#next":
    "064e29330dd32907"
title: Dự án
description: Cách thêm một dự án vào Infinitary, đặt nhiều kho lưu trữ vào một dự án, gắn nhãn cho dự án, tập trung cửa sổ vào một dự án, chọn cách gộp các thay đổi của dự án và gỡ bỏ dự án.
---

Dự án là thứ thủy thủ đoàn của bạn làm việc trên đó: một kho lưu trữ, hoặc nhiều kho lưu trữ đi cùng nhau, chẳng hạn một ứng dụng và dịch vụ của nó.
Kho lưu trữ là một thư mục của riêng bạn, được quản lý bằng git.
Mỗi tác vụ thuộc về một dự án, và mỗi mã tác vụ bắt đầu bằng mã của dự án đó, chẳng hạn `WEB-12`.
Các dự án của bạn được liệt kê trong **Cài đặt → Dự án**, và nhấn vào dòng của một dự án sẽ mở trang của dự án đó.

## Thêm một dự án {#add-a-project}

Bạn có thể thêm một dự án theo hai cách.

- **Hỏi thuyền phó của bạn.**
  Hãy nói dự án nào cần làm, ví dụ “Clone dự án tại” kèm theo liên kết của nó, hoặc yêu cầu bắt đầu công việc trong một dự án mới.
  Khi yêu cầu của bạn nêu công việc cần làm, thẻ thiết lập sẽ đặt công việc đó lên đầu, gộp các cài đặt được gợi ý vào một dòng, và bắt đầu khi bạn nhấn **Bắt đầu**.
  Khi chưa có công việc nào để bắt đầu, thẻ nêu tên dự án và các cài đặt của nó, và không có gì được thêm cho đến khi bạn nhấn **Thêm dự án**.
- **Tự thêm.**
  Mở **Cài đặt → Dự án** và dùng hàng **Thêm dự án** ở cuối danh sách.

Hàng **Thêm dự án** có bốn nút:

1. **Thư mục trên máy tính này** thêm một thư mục bạn đã có.
   Nếu thư mục chưa dùng git, Infinitary khởi tạo git ở đó với một commit đầu tiên trống.
2. **Dự án GitHub**, **Dự án GitLab** hoặc **Dự án Bitbucket** clone một dự án từ nơi lưu trữ dự án.
   Chọn nó từ **Các dự án GitHub của bạn**, dùng **Tìm dự án** để tìm kiếm, hoặc dán liên kết của nó.
   Khi có nhiều dự án, một số có thể chưa được kiểm tra, và danh sách sẽ cho biết điều đó; hãy dán liên kết để thêm một dự án còn thiếu.
3. **Dự án mới** bắt đầu một dự án trống với tên bạn nhập.
4. **Chuyển thiết lập kunchenguid/firstmate sang đây** mở trình chọn thư mục trên máy tính của thuyền phó và soạn sẵn một yêu cầu chuyển đổi, kèm đường dẫn của thư mục đó, trong ô tin nhắn mà không gửi đi (hoặc chỉ soạn sẵn lời yêu cầu khi ở máy tính khác); xem [Chuyển từ kunchenguid/firstmate](/vi/from-firstmate/).

Một dự án được clone hoặc dự án mới sẽ nằm trong thư mục dự án của bạn.
Dòng **Các dự án mới nằm trong** hiển thị thư mục đó, và **Chọn thư mục** thay đổi nó.
Các dự án bạn đã thêm không bao giờ bị di chuyển khi bạn thay đổi thư mục này.

**Mã tác vụ** là tùy chọn.
Nhập tối đa bốn chữ cái hoặc chữ số, và các tác vụ của dự án tiếp theo sẽ được đánh số theo mã đó.
Nếu để trống, Infinitary sẽ tạo mã từ tên dự án.

Với một dự án trên máy chủ dự án khác, hãy hỏi thuyền phó của bạn.

Nếu có tài khoản nào bị giới hạn cho các dự án đã chọn, **Thêm dự án** liệt kê chúng với các ô chưa đánh dấu. Chỉ đánh dấu những tài khoản mà dự án mới này được dùng. Các tài khoản được đặt **Tất cả dự án** đã bao gồm dự án này.

## Đăng nhập GitHub, GitLab hoặc Bitbucket của bạn {#your-github-gitlab-or-bitbucket-sign-in}

Để clone một dự án và đề xuất các thay đổi của nó, Infinitary dùng tài khoản đăng nhập GitHub, GitLab hoặc Bitbucket của bạn.

Nếu bạn chưa đăng nhập khi nhấn **Dự án GitHub**, **Dự án GitLab** hoặc **Dự án Bitbucket**, hàng sẽ hiển thị **Đăng nhập vào GitHub**, **Đăng nhập vào GitLab** hoặc **Đăng nhập vào Bitbucket** thay cho các dự án của bạn.
Nút đó mở **Cài đặt → Tích hợp**, nơi giữ các lần đăng nhập của bạn; xem [Tích hợp](/vi/integrations/).
Với GitHub, bạn nhập một mã trên trang của GitHub trong trình duyệt.
Với GitLab, bạn có thể đăng nhập trong trình duyệt hoặc dán một khóa, trên gitlab.com hoặc trên máy chủ GitLab của riêng bạn.
Với Bitbucket, bạn tạo một API token trên tài khoản Atlassian của mình rồi dán vào, cho các dự án trên bitbucket.org.
Biểu mẫu nhập khóa nêu các phạm vi cần đánh dấu trên trang của Atlassian.
Với máy chủ Bitbucket Data Center của riêng bạn, phiên bản 8.19 trở lên, bạn nhập địa chỉ của máy chủ và dán một HTTP access token có quyền Project read và Repository write.
Các thay đổi của một dự án Data Center được đề xuất dưới dạng pull request, và việc gộp chỉ diễn ra ở đúng phiên bản bạn đã duyệt: nếu có ai đó đẩy lên trong lúc đó, không có gì được gộp và tác vụ sẽ cho biết điều đó.
Một dự án Data Center cũng có thể chọn pull request theo lô, và thủy thủ đoàn của bạn có thể đọc và ghi trên máy chủ, đóng góp qua bản fork của bạn, và được đánh thức khi có bình luận mới trên pull request của nó và khi một kiểm tra thất bại trên nhánh chính của nó.
Một máy chủ Data Center không tự giữ nhật ký kiểm tra, lần chạy hay tệp phát hành: các kiểm tra của nó đến từ một dịch vụ khác, và mỗi kiểm tra liên kết tới nơi có nhật ký của nó.
Các dự án Bitbucket của bạn được liệt kê từ những workspace bạn thuộc về; khi có nhiều, một số có thể chưa được kiểm tra, và danh sách sẽ cho biết điều đó.
Các thay đổi của một dự án Bitbucket được đề xuất dưới dạng pull request, như trên GitHub và GitLab; một dự án bạn đã thêm trước đây cũng hoạt động như vậy từ tác vụ tiếp theo của nó.
Phần mô tả của một pull request Bitbucket mang bản mô tả dưới dạng văn bản, còn các ảnh của nó ở lại trên thẻ.
Một dự án Bitbucket cũng có thể chọn pull request theo lô, và việc gộp của nó tuân theo các chiến lược gộp và hàng chờ gộp mà nhánh chính của nó có trên bitbucket.org.
Trên một dự án Bitbucket, thủy thủ đoàn của bạn cũng có thể đọc các pipeline của dự án và nhật ký của một bước, đặt một tệp phát hành vào mục Downloads của nó, và được đánh thức khi có bình luận mới trên pull request của nó, như trên GitHub và GitLab; Bitbucket không cho tải xuống các artifact của một pipeline.
Đăng nhập của bạn ở lại trên máy tính này.

Nếu một lần đăng nhập ngừng hoạt động, một thẻ sẽ yêu cầu bạn đăng nhập lại.
Công việc cần đến nó sẽ chờ cho đến khi bạn đăng nhập lại.

Trong **Cài đặt → Tích hợp**, nhấn **Đổi** ở **Commit với tên**, dưới một đăng nhập trong nhóm của một máy tính, để đặt tên và email cho các commit mới của tác vụ trên máy tính đó.
Chọn **Dùng cài đặt của Git** để giữ mặc định.
Việc này không thay đổi đăng nhập của bạn hay các commit trước đó.

## Nhiều kho lưu trữ trong một dự án {#several-repositories-in-one-project}

Một dự án bắt đầu với một kho lưu trữ và có thể chứa thêm.
Trang của dự án liệt kê chúng dưới **Kho lưu trữ**, mỗi kho có một thẻ mục.

Bạn có thể thêm một kho lưu trữ vào dự án theo hai cách.

- **Hỏi thuyền phó của bạn.**
  Hãy nói kho lưu trữ sẽ tham gia dự án nào.
  Thuyền phó của bạn mang đến một thẻ, và không có gì được thêm cho đến khi bạn nhấn **Thêm kho lưu trữ** trên thẻ đó.
- **Tự thêm.**
  Nhấn **Thêm kho lưu trữ**, sau thẻ mục cuối cùng, rồi chọn một thư mục, một dự án để clone hoặc **Kho lưu trữ mới**, như khi thêm một dự án.

Các tác vụ của kho lưu trữ dùng mã tác vụ của dự án.
Mỗi tác vụ làm việc trong một kho lưu trữ, và thẻ mục **Thông tin** của tác vụ nêu tên kho đó bên cạnh dự án.
Mỗi kho lưu trữ giữ các cài đặt riêng, chẳng hạn **Nơi chuyển các thay đổi**, **Hỏi trước khi gộp** và **Độ kỹ lưỡng**: hãy chọn thẻ mục của kho đó để thay đổi chúng.
Một dự án gồm nhiều kho lưu trữ có tên riêng, có thể đổi bằng **Tên** trong ô **Dự án**.

## Chuyển một kho lưu trữ sang dự án khác {#move-a-repository-to-another-project}

Một kho lưu trữ có thể chuyển sang một dự án khác, hoặc thành một dự án riêng.

- **Hỏi thuyền phó của bạn.**
  Khi bạn nêu chính xác việc chuyển, nó diễn ra ngay lập tức.
  Khi thuyền phó của bạn gợi ý một việc chuyển, một thẻ sẽ hiển thị mỗi kho lưu trữ đi đâu và những tác vụ nào đi theo, và không có gì được chuyển cho đến khi bạn nhấn **Áp dụng di chuyển**.
- **Tự chuyển.**
  Trên thẻ mục của kho lưu trữ, chọn một dự án ở dòng đề nghị chuyển kho, nhấn **Di chuyển**, rồi nhấn **Di chuyển** lần nữa để xác nhận.

Kho lưu trữ giữ nguyên tên, thư mục và các cài đặt của nó.
Các tác vụ của nó đi cùng, và mọi tác vụ đều giữ nguyên mã.
Một dự án không còn kho lưu trữ nào sẽ rời khỏi danh sách: các tác vụ còn lại, nhãn và các tự động hóa của nó gia nhập dự án kia, và mã của nó không bao giờ được dùng lại.
Để kết hợp hai dự án, hãy chuyển các kho lưu trữ của dự án này sang dự án kia.

## Nhãn {#tags}

Mỗi dự án giữ danh sách nhãn riêng, chẳng hạn bug, feature hoặc idea.
Một nhãn có tên và phần mô tả cho biết những tác vụ nào phù hợp.
Nhãn giúp bạn tìm và nhóm các tác vụ, và không có gì khác trong Infinitary hành động dựa trên nhãn.

Trang của một dự án liệt kê các nhãn của nó dưới **Nhãn**, mỗi nhãn kèm số tác vụ mang nhãn đó.

- **Gợi ý nhãn**, hiển thị khi dự án chưa có nhãn nào, sẽ hỏi thuyền phó của bạn; thuyền phó đọc các tác vụ của dự án và trả lời bằng một thẻ gồm các nhãn được gợi ý mà bạn có thể thay đổi bằng cách trả lời.
- **Thêm nhãn** hỏi tên của nhãn và những tác vụ nào phù hợp.
- **Sửa** thay đổi tên hoặc phần mô tả của một nhãn.
  Một nhãn được đổi tên vẫn ở trên các tác vụ mang nó.
- **Gỡ bỏ** gỡ nhãn khỏi mọi tác vụ mang nó, sau một câu hỏi cho biết có bao nhiêu tác vụ.

Bạn cũng có thể yêu cầu thuyền phó thêm, thay đổi hoặc gỡ bỏ các nhãn của một dự án.
Một tác vụ chuyển sang dự án khác sẽ mất các nhãn của nó, trừ khi cả dự án của nó đã gia nhập dự án kia.
Để gắn nhãn cho một tác vụ và tìm tác vụ theo nhãn, xem [Tác vụ và thủy thủ](/vi/tasks-and-crewmates/#tags).

## Bản sao làm việc {#working-copies}

Thủy thủ đoàn của bạn không bao giờ làm việc trực tiếp trong thư mục dự án của bạn.
Mỗi thủy thủ làm việc trong bản sao làm việc riêng của dự án, trên nhánh riêng của mình.
Các tệp của bạn giữ nguyên cho đến khi bạn gộp một thay đổi.

## Tập trung vào một dự án {#focus-on-one-project}

Khi có từ hai dự án trở lên, thanh trên cùng hiển thị một nút dự án.
Nhấn vào nút đó, hoặc nhấn ⇧⌘P (Ctrl+Shift+P trên Linux và Windows), để mở một hàng gồm các dự án của bạn.
Mỗi nút đếm số tác vụ đang chờ bạn, số thủy thủ đang làm việc và số tác vụ đang nghỉ dưới Đang làm, chẳng hạn một tác vụ đang chờ các kiểm tra của nó.
Chọn một dự án để tập trung cửa sổ vào dự án đó.

Trong khi một dự án đang được tập trung:

- Bảng Tác vụ và bảng tác vụ chỉ hiển thị các tác vụ của dự án đó.
- Hoạt động chỉ hiển thị những dòng về dự án đó, và những dòng không thuộc tác vụ nào.
- Các thẻ về dự án khác sẽ chờ cho đến khi bạn đổi tiêu điểm.
  Không có gì bị đóng, và mọi dự án vẫn gửi thông báo.
- Các dòng phía trên ô tin nhắn và [toàn bộ cuộc trò chuyện](/vi/the-first-mate/#the-whole-conversation) chỉ hiển thị tin nhắn và thẻ của dự án đó, cùng những tin nhắn và thẻ không thuộc dự án nào.
- Một dòng ngắn bên cạnh nút cho biết có bao nhiêu tác vụ đang chờ bạn ở nơi khác, chẳng hạn “2 đang chờ nơi khác”.
- Thuyền phó của bạn được biết tiêu điểm này với mỗi tin nhắn bạn gửi.
  Trừ khi bạn nêu tên một dự án khác, nó sẽ đặt công việc mới vào dự án đó, và các câu trả lời cũng như các hành động trên nhiều tác vụ của nó chỉ bao gồm dự án đó và cho biết những gì đã bỏ ra ngoài.

Để xem công việc của một dự án đang chạy ở đâu mà không cần tập trung, hãy chỉ vào một thủy thủ ở giữa cửa sổ, hoặc chạm vào thủy thủ đó trên điện thoại.
Trong khi phần tóm tắt của thủy thủ đang mở, mọi thủy thủ của dự án khác sẽ mờ xuống còn một phần tư độ sáng, trên mọi máy tính, và không ai di chuyển.
Đóng phần tóm tắt thì độ sáng trở lại.

Mỗi mã tác vụ ở dòng đầu của thẻ, nội dung, tiêu đề và chuỗi trao đổi của thẻ, trang của một tác vụ, bảng Hoạt động và Cài đặt đều có phần dự án, chẳng hạn `WEB` trong `WEB-12`: chỉ vào đó để xem số liệu và các kho lưu trữ của dự án ấy.

Nhấn **×** bên cạnh nút (**Hiện tất cả dự án**), hoặc chọn **Tất cả dự án** trong hàng, để xem lại mọi thứ.
Infinitary ghi nhớ tiêu điểm của bạn khi bạn khởi động lại.

Trên iPhone hoặc iPad, chạm **Lọc** ở bên phải thanh trên cùng để tập trung điện thoại vào một dự án.
Điện thoại giữ tiêu điểm riêng cho từng máy tính, tách biệt với tiêu điểm trên máy tính của bạn.
Khi tiêu điểm đang bật, một hàng dưới thanh trên cùng nêu tên dự án; chạm vào **×** của hàng đó để xem lại mọi dự án.
Như trên máy tính, các thẻ về dự án khác sẽ chờ bên ngoài **Trang chủ** cho đến khi bạn chọn dự án của chúng hoặc **Tất cả dự án**; chạm vào thông báo của một thẻ để vẫn xem được thẻ đó.

## Cách các thay đổi đến với dự án của bạn {#how-changes-reach-your-project}

Mở một dự án trong **Cài đặt → Dự án** để chọn cách gộp công việc đã hoàn thành của dự án.

**Nhánh làm việc** là nhánh mà công việc mới bắt đầu từ đó, được cập nhật theo và được đề xuất vào.
Thư mục của dự án được cập nhật trên nhánh đó sau mỗi lần gộp.
Một máy tính đã ghép nối được yêu cầu cập nhật trước khi công việc mới của dự án đó bắt đầu ở đó.
Để trống để dùng nhánh mặc định của dự án.
Một tên không phải là nhánh tại nơi lưu trữ dự án sẽ bị từ chối, và công việc không bắt đầu từ một nhánh khác thay thế.
Một pull request bạn nhắm vào một nhánh khác vẫn được nhắm vào nhánh đó.
Khi bạn chỉ định một nhánh cho một phần việc, tác vụ đó bắt đầu từ nhánh ấy và thay đổi của nó đi vào nhánh ấy.
Thay đổi đó mở pull request riêng và được gộp riêng khi bạn duyệt, kể cả khi dự án gộp theo lô.
Phần chi tiết của tác vụ và thẻ gộp của nó ghi tên nhánh đó.
**Nơi chuyển các thay đổi** có các lựa chọn:

- **Pull request**: mỗi thay đổi được đề xuất dưới dạng một pull request trên GitHub, GitLab hoặc Bitbucket.
- **Pull request theo lô**: các thay đổi bạn đã duyệt được kết hợp vào một pull request theo lô, mỗi thay đổi một commit, và được gộp khi các kiểm tra của nó đạt.
- **Gộp cục bộ**: thay đổi được gộp vào dự án trên máy tính này, không có pull request.

Một dự án chỉ nằm trên máy tính này chỉ có lựa chọn **Gộp cục bộ**.

Khi một thay đổi đã sẵn sàng, thủy thủ của nó mang đến cho bạn một thẻ gộp.
Nút của thẻ cho biết nó làm gì, chẳng hạn **Gộp pull request**, **Gộp nhánh** hoặc **Gộp trong lô tiếp theo**.
Nếu các kiểm tra vẫn đang chạy, nút sẽ ghi **Gộp khi các kiểm tra đạt**, và Infinitary sẽ gộp khi chúng đạt.

Trên một dự án dùng pull request theo lô, bảng **Lô** cho phép bạn tự điều khiển các lô của dự án, và thuyền phó của bạn cũng làm như vậy khi bạn yêu cầu.
**Bắt đầu ngay** bắt đầu lô đang chờ trước khi hết thời gian chờ giữa các lô.
**Tạm dừng** giữ lại các lô mới, kể cả khi đã quá thời gian chờ đó và sau khi khởi động lại, cho đến khi bạn nhấn **Tiếp tục**.
Các nút này hoạt động như vậy trong cửa sổ Infinitary trên một máy tính khác đang điều khiển thuyền phó của bạn.
**Dừng** đóng lô đang được kiểm tra sau khi hỏi bạn: các thay đổi của lô quay về đầu hàng, giữ nguyên sự chấp thuận, và chờ ở trạng thái tạm dừng cho đến khi bạn bắt đầu chúng.
Các kiểm tra của lô còn đang chạy tại nơi lưu trữ dự án sẽ bị hủy, trừ trên Bitbucket Data Center, nơi các kiểm tra do một dịch vụ khác chạy.
**Thử lại** xuất hiện đầu tiên trên một lô đang tạm giữ khi một cài đặt chặn việc gộp, không có tác vụ sửa chữa nào đang xử lý lô, hoặc không có gì đang đẩy lô tiến lên (tác vụ sửa chữa đã dừng, không có kiểm tra nào đang chạy và không có bản sửa nào đang đến); nút này kết hợp lại lô và chạy lại mọi kiểm tra từ đầu.
Khi không có gì đang đẩy một lô đang tạm giữ tiến lên, thuyền phó của bạn được báo một lần và làm cho lô chạy lại: nhắc tác vụ sửa chữa, thử lại lô, hoặc cho bạn biết điều gì đang chặn nó.
Một lô chờ các kiểm tra mà pull request của chính nó chạy, kể cả khi nhánh của từng thay đổi không chạy kiểm tra nào.
Khi một lô chờ hai giờ mà không có kiểm tra nào bắt đầu, thuyền phó của bạn được báo một lần và đưa ra một lối ra, chẳng hạn tắt **Yêu cầu các kiểm tra pull request** cho một dự án mà pull request không chạy kiểm tra nào.
Trong khi một tác vụ sửa chữa đang xử lý hoặc một bản sửa đang chờ bạn phê duyệt, bảng **Lô** chỉ hiển thị trạng thái (với **Xem bản sửa** hoặc **Mở thẻ** khi có một thẻ đang chờ bạn), và các thao tác can thiệp bằng tay vẫn nằm trong **Cài đặt → Dự án** dưới **Tự can thiệp**.
Bảng cho biết điều đang diễn ra, như **đang sửa 14 phút** hoặc **đang chờ bạn 14 phút**, ai giữ bước tiếp theo và dòng báo cáo mới nhất của tác vụ sửa chữa, và chỉ hiện thanh kiểm tra trong khi các bước kiểm tra đang chạy.
Dưới các thay đổi đang chờ, một dòng đếm bao nhiêu thay đổi khớp với lô tiếp theo, đang xây dựng lại, đang chờ sửa chữa, đang chờ một thay đổi khác mà nó được xây dựng trên đó (nêu theo mã của thay đổi đó) hoặc chưa kiểm tra, và nêu tên bản sửa của lô đang tạm giữ đang chờ ở đó, nên các con số cộng lại bằng số thay đổi đang chờ.
Trong lúc các bước kiểm tra của một lô đang tạm giữ chạy lại với bản sửa của nó, dòng đó đếm các thay đổi đang chờ trên phiên bản của lượt chạy ấy, ghi **trên lượt chạy sớm**, và không yêu cầu thay đổi nào xây dựng lại cho đến khi lượt chạy đó trở thành phiên bản của lô; khi không có lượt chạy như vậy, dòng đó cho biết bao nhiêu thay đổi đang chờ lượt sửa chữa của lô.
Thẻ chi tiết của bảng, mở từ nút trên đầu bảng hoặc từ hàng của một lô, mở ngay tại lô đó, liệt kê từng bước kiểm tra thất bại, bản sửa và các thay đổi trong lô, cùng cách từng thay đổi đang chờ vừa với lô tiếp theo, kể cả khi được kiểm tra với ảnh chụp của một lô đang tạm giữ mà không trộn công việc đang chờ vào phần sửa chữa của lô đó.

Khi các kiểm tra của dự án bạn viết lại các tệp được sinh ra trên một lô (các tệp mà `.gitattributes` của dự án đánh dấu `linguist-generated`), một thay đổi chỉ xung đột với lô ở những tệp như vậy vẫn được đưa vào.
Những tệp đó giữ bản của lô, lô viết lại chúng, và phần mô tả của pull request theo lô nêu tên chúng.

**Hỏi trước khi gộp** quyết định ai gộp.
Tùy chọn này bật với một dự án mới, nên công việc đã hoàn thành sẽ chờ lời của bạn.
Tắt nó đi, và công việc vượt qua các kiểm tra có thể được gộp mà không hỏi bạn.

**Gộp cần được rà soát** tự bật khi các quy tắc của dự án, hoặc pull request đầu tiên của dự án, cho thấy việc gộp phải chờ một người rà soát, và bạn có thể tự bật hoặc tắt nó.
Khi tùy chọn này bật, mỗi pull request được mở dưới dạng bản nháp, và **Gửi đi rà soát** trên thẻ gộp của nó đánh dấu pull request là sẵn sàng để rà soát.
Nơi máy chủ dự án từ chối bản nháp, pull request sẽ không mở cho đến khi bạn tắt tùy chọn này.

**Thẻ quyết định** quyết định ai trả lời các thẻ quyết định của thủy thủ trong kho lưu trữ này.
**Hỏi tôi**, lựa chọn mặc định, chờ bạn trên mọi thẻ.
**Đề xuất mặc định** vẫn chờ bạn, nhưng các câu trả lời được đề xuất của mỗi thẻ đã được chọn sẵn, nên chỉ một lần nhấn lựa chọn được gợi ý là chấp nhận chúng.
**Tự động quyết định** lấy ngay lựa chọn được gợi ý và các câu trả lời được đề xuất của mỗi thẻ, và một ghi chú cho biết điều gì đã được quyết định; hãy trả lời bên dưới ghi chú đó để đổi hướng.
Việc gộp, bí mật, chi tiêu, đăng nhập và những sự đồng ý khác luôn hỏi bạn.
Để đặt tùy chọn này cho riêng một tác vụ, hãy hỏi thuyền phó của bạn.

**Độ kỹ lưỡng** đặt mức độ kiểm tra công việc kỹ đến đâu: **Nhanh**, **Mặc định** hoặc **Cẩn thận**.
Phần mô tả của một pull request chứa bản mô tả của thay đổi, không có dòng ẩn nào.
Trên GitHub, một thay đổi **Cẩn thận** kết thúc phần mô tả bằng một bản ghi rà soát, được ẩn khỏi trang, chỉ khi các kiểm tra của dự án có đọc bản ghi đó.

**Công khai sự hỗ trợ của AI** được bật cho một dự án có các thay đổi đi qua pull request.
Khi một thủy thủ rà soát pull request của người khác, bình luận nó đăng sẽ mở đầu bằng một dòng cho biết một thủy thủ của Infinitary đã viết bình luận đó.
Hãy sửa dòng đó và nhấn **Lưu**, hoặc tắt công tắc để bỏ dòng đó đi.

## Cài đặt từ các tệp của dự án {#settings-from-a-projects-files}

Một kho lưu trữ có thể tự đặt **Phạm vi**, **Độ kỹ lưỡng**, **Yêu cầu các kiểm tra pull request** và **Nhánh làm việc** trong `.infinitary/settings.json` trên nhánh mặc định của nó.

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-settings.schema.json",
  "scope": "The website and its blog.",
  "rigor": "reviewed",
  "requireChecks": true,
  "workingBranch": "staging"
}
```

`rigor` là `quick`, `standard` hoặc `reviewed`, tương ứng với **Nhanh**, **Mặc định** hoặc **Cẩn thận**.
`workingBranch` nêu tên nhánh mà công việc mới đi vào, như **Nhánh làm việc** vẫn làm; bản thân tệp vẫn được đọc từ nhánh mặc định.

- Một cài đặt mà tệp nêu ra sẽ hiển thị trên trang của dự án trong **Cài đặt → Dự án** cùng với tệp và phiên bản mà nó lấy từ đó, và chỉ thay đổi được trong tệp.
- Một cài đặt mà tệp bỏ qua vẫn do bạn thay đổi trong Cài đặt, và việc gỡ một cài đặt khỏi tệp sẽ đưa lại giá trị mà Cài đặt đã giữ.
- Trong một dự án gồm nhiều kho lưu trữ, mỗi tệp chỉ đặt cho kho lưu trữ của chính nó.
- Một thay đổi do chính bạn gộp có hiệu lực khi nó đã ở trên nhánh mặc định.
  Nếu nó đến nhánh mặc định từ nhánh làm việc trong một commit gộp duy nhất, nó sẽ chờ **Áp dụng**.
  Mọi thay đổi khác sẽ chờ trên trang của kho lưu trữ với **Trước**, **Sau** và **Áp dụng**.
- Nhãn, **Nơi chuyển các thay đổi**, **Hỏi trước khi gộp**, **Thẻ quyết định** và giới hạn chi phí vẫn nằm trong Cài đặt.

## Các tài khoản mà một dự án dùng {#the-accounts-a-project-uses}

Khi một tài khoản bị giới hạn bằng **Dùng cho**, trang của một dự án trong **Cài đặt → Dự án** sẽ hiển thị dòng **Tài khoản**: các tài khoản mà công việc của dự án có thể chạy trên đó, trên máy tính này và trên các máy tính khác của bạn.
Để thay đổi, hãy mở menu của tài khoản trong **Cài đặt → Trí tuệ** và chọn **Dùng cho**; xem [Chọn tài khoản nào làm việc gì](/vi/subscriptions-and-quota/#choose-which-account-does-what).
Nếu không tài khoản nào được phép chạy dự án, công việc của dự án sẽ chờ cho đến khi có một tài khoản được phép.

## Gỡ bỏ một dự án {#remove-a-project}

1. Mở dự án trong **Cài đặt → Dự án**.
2. Nhấn **Gỡ bỏ** ở dòng cuối cùng của dự án.
3. Nhấn **Gỡ bỏ** lần nữa để xác nhận.

Việc gỡ bỏ sẽ đưa dự án ra khỏi danh sách.
Thư mục và các tác vụ đã hoàn thành của dự án vẫn còn.
Khi thêm lại, Infinitary dùng thư mục mà dự án để lại trong thư mục dự án của bạn thay vì clone thêm một bản thứ hai, và dự án bắt đầu lại với các cài đặt mặc định.
Nếu dự án vẫn còn tác vụ, Infinitary sẽ nêu tên chúng, và bạn cần hoàn thành hoặc bỏ qua chúng trước.

Trong một dự án gồm nhiều kho lưu trữ, **Gỡ bỏ** sẽ gỡ kho lưu trữ có thẻ mục đang được chọn, và dự án giữ lại các kho còn lại.

## Tiếp theo {#next}

- [Tác vụ và thủy thủ](/vi/tasks-and-crewmates/)
- [Thẻ và quyết định](/vi/cards-and-decisions/)
