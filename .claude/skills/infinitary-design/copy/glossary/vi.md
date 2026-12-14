# Vietnamese (`vi`)

This file is read by anyone in Vietnam who uses Infinitary, most of whom have never opened a terminal.
The register is calm, plain and courteous Vietnamese, the way a careful colleague writes, never cute and never salesy.
The person is addressed as "bạn", with "của bạn" for what belongs to them, and buttons and instructions use direct verbs ("Mở", "Chọn", "Nhấn").
Quotation marks are curly double quotes “ ”, numbers use a dot for thousands and a comma for decimals ("1.234,5", "1,6 GB"), a space sits between a number and its unit ("3 phút", "1,6 GB"), and "%" sits right after the number ("40%").
Vietnamese does not inflect nouns for plural, so every plural message gives only the `other` form (`Intl.PluralRules("vi")` has `other` alone).

## Terms

| English | Vietnamese | Note |
| --- | --- | --- |
| a panel by <name> | bảng của <tên> | |
| A phone (the item under Devices) | Một điện thoại | |
| a stronger model | mô hình mạnh hơn | "Đã chuyển sang mô hình mạnh hơn". |
| account | tài khoản | |
| action (an integration's) | thao tác | "Các thao tác của {name}"; kept apart from "tác vụ" (task). |
| administrative template (Windows) | mẫu quản trị | The Group Policy editor's own folder names (Administrative Templates, Computer Configuration, Enabled) stay in English, as most administrators see them. |
| agent plugins | plugin tác nhân | Only the plugins turned on in the person's coding agent; a panel stays "bảng". |
| AI-powered agent (what Google's Gmail and Calendar servers serve) | tác nhân dùng AI | "các tác nhân AI" for AI agents in general. |
| Allow (secrets approval button) | Cho phép | |
| Allow for this task (secrets approval button) | Cho phép trong tác vụ này | Lets the same program use the secret again within one task. |
| allowance left | hạn mức còn lại | "còn 40% hạn mức". |
| allowance reader (a command that reads an allowance Infinitary cannot) | trình đọc hạn mức | The row's menu item and its tag's short form follow it. |
| allowance reading (one measurement of an allowance) | lần đọc hạn mức | “Chưa đọc hạn mức” when none was read. |
| Always allow (secrets approval button) | Luôn cho phép | Saves one exact run for any task. |
| Appearance | Giao diện | |
| approval mode (`allowedApprovalModes`) | chế độ phê duyệt | One of the Crew actions modes an organization's policy allows. |
| Approve and build / Save and defer (a plan card's buttons) | Duyệt và xây dựng / Lưu và để sau | |
| Approves secret uses (switch) | Duyệt việc dùng bí mật | The computer's Settings → Devices should show the same words. |
| Ask before merging | Hỏi trước khi gộp | |
| Ask first | Hỏi trước | a Crew actions mode |
| Asks first | Hỏi trước | |
| audit log, audit event (sent to an organization's collector) | nhật ký kiểm tra, sự kiện kiểm tra | What the crew did outside the person's projects, sent through Claude Code's managed settings. |
| Automatic review | Rà soát tự động | a Crew actions mode |
| automation | tự động hóa | The Settings section and each scheduled prompt in it. |
| backlog | kho chờ | Plain word for tasks waiting for your Start. |
| batch (your approved changes, combined) | lô | "lô gộp", "pull request theo lô". |
| batched pull request | pull request theo lô | |
| borderless (a game's display mode) | không viền | As games name it in their display settings. |
| branch | nhánh | |
| brief (a crewmate's) | bản giao việc | |
| bring up to date | cập nhật | Replaces rebase and conflict; "không thể cập nhật". |
| browser | trình duyệt | |
| budget (an account's spending budget) | ngân sách, ngân sách chi tiêu | An amount in US dollars per day, week or month; kept apart from "hạn mức" (a plan's allowance) and "giới hạn chi phí". |
| builder (the crewmate whose change a review reads) | người xây dựng | The crewmate whose change a review reads; "nhà cung cấp của người xây dựng". |
| built in place | xây dựng tại chỗ | |
| Calendar, Drive, Docs, Sheets (Google's products) | Lịch, Drive, Tài liệu, Trang tính | Google's own Vietnamese names; Gmail stays Gmail. |
| call (one request an integration action sends) | lệnh gọi | "{place} đã dừng lệnh gọi". |
| Can run your first mate, Runs your first mate (a computer's switches) | Có thể chạy thuyền phó của bạn; Chạy thuyền phó của bạn | Same verb as the runner's fixed reason. |
| captain | thuyền trưởng | The word a ship's crew uses; lowercase mid-sentence ("Chào mừng đến với Infinitary, thuyền trưởng."). |
| card | thẻ | |
| Chat (card button) | Trò chuyện | A verb, as buttons are ("nhấn **Trò chuyện**"); pages name it as the button shows. |
| checksum | mã kiểm tra | "mã kiểm tra SHA-256". |
| claim (a recorded relationship) | nhận định | "Đã ghi nhận nhận định". |
| clipboard | bộ nhớ tạm | Where Copy value puts a secret's value. |
| clone | sao chép kho (clone) | "đã clone", never "sao chép tệp". |
| collector (an organization's OpenTelemetry collector) | bộ thu thập | "bộ thu thập OpenTelemetry"; the product keeps its name, OpenTelemetry Collector. |
| command search | tìm kiếm lệnh | |
| commit | commit | Standard in Vietnamese Git and GitHub usage. |
| computer | máy tính | For every computer, Mac, Linux or Windows alike. |
| concept / finding | khái niệm / phát hiện | "phát hiện" keeps the card's "Phát hiện {id}". |
| configuration profile (Mac) | hồ sơ cấu hình | As macOS and the app's policy row name it; its settings payload is the "phần cài đặt". |
| connection (to a server) | kết nối | Statuses: "Sẵn sàng", "Đã kiểm tra", "Tạm dừng". |
| connection file | tệp kết nối | The file in Pi's models.json format that Settings → Intelligence reads custom connections from. |
| conversation | cuộc trò chuyện | Never "phiên" or "bản ghi" for a crewmate's notes. |
| cost limit | giới hạn chi phí | A project's estimated-dollar cap; kept apart from the plan's allowance ("hạn mức"). |
| could not start (the Tasks count) | không khởi chạy được | Short enough for the collapsed Tasks header; a task's own status keeps its full wording. |
| credits (a provider's, paid past the allowance) | tín dụng | ChatGPT's Codex credits; Claude's are called mức dùng thêm. |
| crew | thủy thủ đoàn | |
| Crew actions | Thao tác của thủy thủ đoàn | Settings → General's setting |
| crew's browser (a task's own browser) | trình duyệt của thủy thủ đoàn | |
| crewmate | thủy thủ | Pairs directly with thuyền trưởng, thuyền phó and thủy thủ đoàn. |
| custom API | API tùy chỉnh | |
| decision record | bản ghi quyết định | What Contribution sends; "đã ẩn thông tin riêng" for redacted. |
| default (a card question's option a skip sends) | mặc định | The option a skipped card question sends: "{count} mặc định". |
| delivery | bàn giao | The record label "Bàn giao". |
| demo / recording | bản minh họa / bản ghi | Never "video" or "clip". |
| Devices | Thiết bị | |
| Diagnostics (Sharing) | Chẩn đoán | The Sharing switch's name. |
| direction (a standing instruction in Knowledge) | chỉ dẫn | A standing instruction in Knowledge. |
| discard | hủy bỏ | "Đã hủy bỏ", "Không thể hủy bỏ". |
| disk image (.dmg) | ảnh đĩa | macOS's own word. |
| Done / Got it (a note's button) | Xong / Đã hiểu | |
| drop (a task) | bỏ qua | "Đã bỏ qua", kept apart from "hủy bỏ" (discard). |
| early run (a held batch's checks run with its fix before the fix is approved) | lượt chạy sớm | |
| End access (on a secret's row) | Kết thúc quyền truy cập | Ends what Allow for this task allowed. |
| error (never said) | what happened | "Không thể gộp", "không thể thực hiện", never "lỗi" where a plain reason works. |
| evidence | bằng chứng | "Bằng chứng khác nhau", "Mở bằng chứng". |
| exclusive full screen (a game's display mode) | toàn màn hình độc quyền | As games name it in their display settings. |
| extra usage (Claude's credits past the allowance) | mức dùng thêm | |
| feed / activity | Hoạt động | |
| feedback (/feedback, to Infinitary's maker) | phản hồi | "Gửi phản hồi". |
| fetch (a server's list of models) | lấy danh sách | "Lấy từ máy chủ", "Đang lấy…". |
| file (to the backlog) | đưa vào kho chờ | Only for the backlog. |
| file chip (an attachment in the message box) | chip tệp | Never "thẻ", which is a card. |
| fingerprint (a computer's key) | dấu vân tay | |
| first mate | thuyền phó | A ship's second-in-command; common noun, lowercase mid-sentence ("thuyền phó của bạn"), "Thuyền phó" as a short label or sentence start. |
| fold (where an iPhone Duo folds) | nếp gấp | |
| folder picker | trình chọn thư mục | The system window for choosing a folder. |
| font (Settings → Appearance) | phông chữ | |
| forget (a computer, on the phone) | Quên | Pairs with "Rời khỏi" for Leave. |
| frame (a frame inside a web page) | khung | In the administrator guide's section on the crew's browser. |
| Full access | Toàn quyền | a Crew actions mode |
| gate (the checks work passes before it merges) | cổng kiểm duyệt | Kept apart from "các kiểm tra" (the checks). |
| Group Policy (Windows) | Chính sách Nhóm | |
| harness (the program the crew runs in, which enforces its rules) | môi trường chạy | "Infinitary là môi trường chạy của riêng nó". |
| header (a request's) | tiêu đề (header) | |
| heartbeat (a computer's regular report to the collector) | nhịp tim | |
| held (a batch that stopped) | đang tạm giữ | "Lô đang tạm giữ", "Tạm giữ từ {since}". |
| hold (on a task) | tạm giữ | "đang tạm giữ", "khi hết tạm giữ". |
| holds an override passes (named on a task's Activity) | asking first: hỏi trước; the open decisions: các quyết định đang mở; the waits: các mục đang chờ; the open parts: các phần đang mở; the checks: các kiểm tra; the delivery proof: bằng chứng bàn giao; the saved story: bản mô tả đã lưu; the heavy-run line: hàng chờ tác vụ nặng; the cost limit: giới hạn chi phí; a retired hold: một mục tạm giữ không còn dùng | Joined as one list in the reader's language on the line. |
| hook (Claude Code's, run before or after a call) | hook | Kept in English, as Claude Code's Vietnamese docs and Vietnamese developers say it; the setting is "Hook". |
| How to get it (an ask for a secret) | Cách lấy | The heading over the steps a crewmate lays out for making or finding a secret. |
| hub (a company's own service Claude Code access goes through) | hub | |
| idle (a count under Working) | đang nghỉ | The tasks under Working whose row mark is not the ember working mark. |
| Infinitary | Infinitary | Never translated. |
| intake round (a docs site guide) | lượt tiếp nhận | A scheduled task that reads new issues and pull requests and drafts replies. |
| Intelligence | Trí tuệ | |
| issue (where the project lives) | vấn đề (issue) | Or "vấn đề" in plain UI; "issue" where GitHub's own term is clearer. |
| join (the phone joins a computer) | tham gia | "Tham gia máy tính của bạn"; "In reach" is "Trong tầm với". |
| key (an integration's key) | khóa | "khóa Linear"; also "khóa khôi phục" for Secrets. |
| keyboard key / shortcut | phím / phím tắt | "Reset All Keys" is "Đặt lại tất cả phím tắt". |
| keyring (a Linux secret store's) | chuỗi khóa | The store's own container for secrets, as GNOME Keyring names it. |
| kinds of work (Why this model): Plan, Research, Lookup, Reproduce, Build, Fix, Maintenance, Review, Operation, Unclear | Kế hoạch, Nghiên cứu, Tra cứu, Tái hiện, Triển khai, Sửa chữa, Bảo trì, Rà soát, Vận hành, Chưa rõ | Usage's kinds; step label “1 Loại”. |
| Knowledge (the panel) | Kiến thức | The panel's name: "Mở Kiến thức". |
| land, ship (never said) | gộp | |
| Leave (a device) | Rời khỏi | |
| level (a model's slot) | mức | "slot" is never said: "Mức mô hình", "ở mức {level}". |
| live validation | kiểm chứng trực tiếp | Trying the change for real; kept apart from các kiểm tra. |
| log (a check's kept output) | nhật ký | Distinct from the task's record, "hồ sơ". |
| loopback (a computer's own network address) | loopback | The computer's own network address. |
| machine (never said) | máy tính | "Chạy trên máy tính này" in the voice consent line. |
| main message | tin nhắn chính | |
| maintainers (of another project, who review a contribution) | người bảo trì | |
| managed settings (Claude Code's) | cài đặt được quản lý | "tệp cài đặt được quản lý". |
| mark (a place marked on a picture or a page) | dấu đánh dấu | "dấu {mark}", "Ảnh đã đánh dấu". |
| matcher (a Claude Code hook's) | matcher | Claude Code's own field name, kept. |
| MCP service (one turned on in a Google Cloud project) | dịch vụ MCP | "dịch vụ MCP cho Gmail"; off is "tắt", turn on is "bật". |
| median (Usage, Cost per task) | trung vị | The middle task of a week's finished tasks; never "trung bình" (average). |
| merge | gộp | "Gộp pull request", "Gộp nhánh", "Không thể gộp". |
| merge queue (the host's own) | hàng chờ gộp | |
| Merges on its own | Tự động gộp | |
| message box | ô tin nhắn | |
| middle half (Usage, Cost per task) | nửa giữa | The band between the quarter and three-quarter marks of a week's tasks. |
| model | mô hình | |
| mount (a FUSE file system's, on Linux) | điểm gắn kết | |
| Not now | Để sau | |
| note (a comment pointed at part of a card) | ghi chú | The queued comment: "Chưa gửi", "Gửi {count} ghi chú". |
| offline, disconnected (never said) | ngoài tầm với | |
| Only this time (secrets approval button) | Chỉ lần này | Gives the secret to one run. |
| out of reach | ngoài tầm với | Never "ngoại tuyến" or "mất kết nối". |
| Overruled (the Wrapped number) | Đã điều chỉnh | |
| pace (the crew's work, to a budget) | điều chỉnh nhịp làm việc | "điều chỉnh nhịp làm việc theo số tiền bạn chọn". |
| pair / paired (a device) | ghép nối / đã ghép nối | "thiết bị đã ghép nối", "không cần ghép nối lại". |
| panel | bảng | |
| part (of a task) | phần | "tất cả các phần". |
| passcode (iOS) | mật mã | As Vietnamese iOS says "Face ID & Mật mã". |
| personal context (Knowledge) | ngữ cảnh cá nhân | |
| phone | điện thoại | |
| picture | ảnh | |
| plan | gói | The word on a subscription bill. |
| plugin, extension (never said) | bảng | |
| Point at | Chỉ vào | The button; "chỉ vào đó" in a sentence. |
| policy (an organization's) | chính sách | "chính sách của tổ chức bạn"; the Settings group is **Do tổ chức của bạn đặt**. |
| policy address | địa chỉ chính sách | The HTTPS address an administrator serves a signed policy from. |
| polkit authentication agent (Linux, the desktop program that asks for the password) | tác nhân xác thực polkit | The technical name Linux guides use; never an AI agent. |
| port (a computer's SSH port) | cổng | "cổng, nếu khác 22". |
| PR #N | PR #N | Kept as is, in mono. |
| Premium / Hard / Normal / Simple (a task's level), Difficulty | Cao cấp / Khó / Thường / Đơn giản, Độ khó | How hard the task is, never a reasoning word. |
| preset (keyboard) | bộ phím mẫu | |
| priority: urgent / high / normal / low (a task's) | Khẩn cấp / Cao / Bình thường / Thấp | The record's Priority cell, the priority mark's label and Tasks' By priority headers; normal shows only as a header. |
| private sites; signed-in sites | trang riêng tư; trang đã đăng nhập | Settings → Secrets and the browser page use the same words. |
| project | dự án | |
| prompt (an automation's) | yêu cầu | What the first mate is told on a schedule, as in "Yêu cầu tác vụ". |
| provider | nhà cung cấp | |
| pull request | pull request | Kept as GitHub's Vietnamese usage says it; "PR #N" in mono. |
| purge (task data) | xóa sạch | "Xóa sạch dữ liệu tác vụ", "Đã xóa {count} tác vụ". |
| push | đẩy lên | "Đã đẩy nhánh lên". |
| Put aside (a card) | Đặt sang một bên | |
| put off (a card, until a time, an event or your word) | đã hoãn | |
| put off by you (sub-line under Working) | bạn đã hoãn | |
| queued | đang xếp hàng | |
| Quick answer (a card's mark) | Trả lời nhanh | The chip on a quick answer's card. |
| quota, rate limit (never said) | hạn mức gói của bạn | |
| rail | thanh bên | The column of panels at a window's side. |
| reach (another computer) | liên lạc | "Không thể liên lạc với {host}", matching "ngoài tầm với". |
| reading (of the allowance) | lần đọc | "lần đọc gần nhất đã cũ", "chưa có lần đọc hạn mức". |
| Reasoning | Suy luận | None / Minimal / Low / Medium / High / Extra high: Không / Tối thiểu / Thấp / Trung bình / Cao / Rất cao. |
| rebase merges, merge commits (the host's settings) | gộp kiểu rebase, commit gộp | Named only as the settings where the project lives; the app's own action stays "cập nhật". |
| rebase, conflict (never said) | cập nhật, không khớp với | "không khớp với công việc mới hơn trong dự án". |
| Recommended (an option's tag on a card question) | Đề xuất | |
| relay (Infinitary's push relay) | trạm chuyển tiếp của Infinitary | Passes sealed notifications and notes it cannot read; a sealed note is "ghi chú niêm phong". |
| released (closed through an outside process) | đã phát hành | "Đã phát hành bên ngoài tác vụ này". |
| remote access | quyền truy cập từ xa | What `disableRemoteAccess` turns off: every connection from or to another device. |
| Remote Login (macOS's own name) | Đăng nhập từ xa | macOS's own Vietnamese name in Sharing. |
| remote, origin (never said) | nơi lưu trữ dự án | |
| Remove (a device) | Gỡ bỏ | |
| repair (the task repairing a held batch) | sửa chữa | "{key} đang sửa" for the task at work; the change it makes stays bản sửa. |
| repo (never said) | dự án | The app's noun for what work belongs to stays dự án. |
| report | báo cáo | "báo cáo lại", "Báo cáo: …". |
| repository (one of a project's) | kho lưu trữ | "Thêm kho lưu trữ", "{count} kho lưu trữ". |
| reset (Infinitary on this computer) | đặt lại | Settings → General's row that deletes everything the app keeps on this computer; apart from "xóa sạch" (purge tasks). |
| resets | đặt lại | "đặt lại vào Th 6" for an allowance. |
| retire (a direction) | ngừng dùng | "Đã ngừng dùng"; kept apart from "gỡ bỏ" (Remove). |
| review | rà soát | "Đã qua rà soát". |
| reviewer (the one Automatic review uses) | trình rà soát | As Settings says it; "người rà soát" stays for a person who reviews a pull request. |
| revision (of a knowledge record) | phiên bản | Kept apart from "rà soát" (review). |
| rigor levels: Quick, Default, Careful | Nhanh, Mặc định, Cẩn thận | The setting is "Độ kỹ lưỡng"; "{care} rigor" is "Độ kỹ lưỡng {care}". |
| run (of an automation) | lần chạy | "Lần chạy tiếp theo", "Lần chạy gần nhất"; verb "chạy". |
| runbooks | quy trình | The Settings section "Quy trình". |
| Runs on | Chạy trên | |
| Save secret / Don't save (an ask for a secret) | Lưu bí mật / Không lưu | The ask card's buttons. |
| saved reset (a provider's, refills the allowance) | lượt đặt lại đã lưu | ChatGPT's saved resets for Codex. |
| Secrets | Bí mật | The Settings section's name. |
| send back (a change out of a batch) | gửi trả lại | "Gửi trả lại kèm lý do". |
| server, address (a custom API's) | máy chủ, địa chỉ | Said only where English names the person's own server and its address. |
| session, transcript (never said) | cuộc trò chuyện | |
| Settings | Cài đặt | Follows Apple's Vietnamese; macOS's own is "Cài đặt hệ thống". |
| sign in / sign in again | đăng nhập / đăng nhập lại | |
| sign-in | đăng nhập | "tài khoản đăng nhập GitHub của bạn", "đăng nhập {place} của ứng dụng". |
| Something else (a card question's last option) | Điều khác | |
| standing direction | chỉ dẫn cố định | As the card's "Có, và đặt làm chỉ dẫn cố định". |
| standing reply (your words kept on a task, which pass its holds) | phản hồi cố định | |
| start | bắt đầu / khởi chạy | "Đã khởi chạy", "Bắt đầu dự án mới". |
| starter | gợi ý mở đầu | A sentence start the person finishes. |
| Steer (button) | Điều hướng | |
| stop | dừng | |
| story (a change's) | bản mô tả | |
| subscription | gói đăng ký | "Kết nối gói đăng ký để bắt đầu". |
| switch (a setting's on/off control) | công tắc | |
| tab | thẻ mục | Or "tab" in keyboard/search words; kept apart from "thẻ" (card) where needed. |
| tag (a name a project gives one commit, such as v1.2.0) | tag | Kept as Git says it so it never collides with a task's "nhãn". |
| tag (a project's name for a kind of task) | nhãn | "Nhãn", "Thêm nhãn", "Chưa gắn nhãn". |
| Take control / Return control (browser) | Tiếp quản / Trả lại quyền điều khiển | |
| task | tác vụ | |
| task board / its lanes | bảng tác vụ / Đang chờ bạn, Kho chờ, Đang xếp hàng, Đang làm, Xong · 7 ng | |
| tenant (a Microsoft Entra tenant) | đối tượng thuê | Microsoft's own Vietnamese word ("hạn chế đối tượng thuê"); in the administrator guide's section on the crew's browser. |
| terminal | cửa sổ dòng lệnh | "Terminal" stays as written when it names the macOS app. |
| Text size; Text Size, Control Center (iOS's own names) | Cỡ chữ; Cỡ chữ, Trung tâm điều khiển | iOS's own Vietnamese names for the control. |
| the checks | các kiểm tra | "Các kiểm tra đã đạt", "Các kiểm tra thất bại", "Các kiểm tra đang chạy". |
| the project's host | máy chủ dự án | |
| the record (a task's record) | hồ sơ (tác vụ) | "Hồ sơ tác vụ" as a label. |
| the version (instead of SHA, hash or head) | phiên bản | Used for a commit or branch version (never "SHA", "hash" or "head"); shares the word with "revision (of a knowledge record)", so keep both senses clear from context. |
| Theme: Device / Dark / Light | Chủ đề: Theo thiết bị / Tối / Sáng | Kept apart from Appearance ("Giao diện"). |
| this computer | máy tính này | |
| thread (a card's) | chuỗi trao đổi | "chuỗi trao đổi của thẻ". |
| ticket (an outside work item) | phiếu | |
| token (a custom API's sign-in token) | mã thông báo | "Lệnh lấy mã thông báo"; billable model tokens stay "token". |
| token, OAuth, credential (never said) | đăng nhập, khóa | "token" appears only for billable model tokens, as English "tokens" does. |
| turn (one answer a model serves) | lượt | “phục vụ được lượt này”. |
| Turn on / Turn off | Bật / Tắt | |
| unmerged work | công việc chưa gộp | What another computer still holds when it is removed. |
| unsafe data reader | trình đọc dữ liệu không tin cậy | A crewmate that reads words anyone can write. |
| Usage (Settings section) | Sử dụng | The section's name only; never for the allowance. |
| usage record | mục ghi | One recorded model response in Usage. |
| Use on (an account's setting) | Dùng cho | Which projects an account may serve; “Tất cả dự án” or “Dự án đã chọn”. |
| Use this client for an AI-powered agent (Google Cloud's checkbox) | “Use this client for an AI-powered agent” | Google's console shows its own translation, which the app cannot check, so the label stays English in quotes. |
| user (another user account on this computer) | người dùng | "as {user}" is "dưới tên người dùng {user}". |
| waiting on others (sub-line under Working) | đang chờ người khác | |
| web search (Settings > Intelligence list) | tìm kiếm trên web | Exa Free keeps its own name. |
| where the project lives | nơi lưu trữ dự án | |
| widget (Home Screen) | tiện ích | iOS's own word; Home Screen is "Màn hình chính". |
| window wash | lớp phủ cửa sổ | The theme color laid over the blurred background. |
| working copy | bản sao làm việc | |
| workspace (the personal one) | không gian làm việc | |
| worktree (never said) | bản sao làm việc | |
| Wrapped (the Usage view) | Wrapped | The feature's name, never translated. |
| yes (a person's yes at a computer before another device drives it) | sự đồng ý | "đồng ý" for the verb; "Kết thúc mọi sự đồng ý" for End every yes. |
| your plan's allowance | hạn mức gói của bạn | Avoids "hạn ngạch" (quota) and "giới hạn tốc độ" (rate limit). |
| your project | dự án của bạn | |
