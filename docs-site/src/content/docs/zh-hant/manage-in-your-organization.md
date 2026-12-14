---
source:
  start:
    "4fedbfcecd3cbbc3"
  "#what-you-can-turn-off":
    "76b616b8e61f2914"
  "#allow-only-some-kinds-of-remote-connection":
    "7fd06f337df30086"
  "#ask-the-person-before-another-device-drives-a-computer":
    "afd182ab4ca0e4e3"
  "#approval-modes-and-automatic-review":
    "66c1a478bc69b9e8"
  "#the-reviewers-rules":
    "e5a1fb566fedc593"
  "#run-your-organizations-hooks":
    "b8d462f8e5666041"
  "#allow-only-some-mcp-servers":
    "1559cf764ae221be"
  "#limit-what-the-crews-browser-opens":
    "4f28b2714f8f4613"
  "#keep-sign-ins-to-your-organizations-accounts":
    "e0c30b9396bd948f"
  "#download-the-samples":
    "056a924464d3f6ae"
  "#where-the-policy-lives":
    "02e77818291fbab3"
  "#on-a-mac":
    "645ff194b2de3ae1"
  "#on-windows":
    "c23dbab501f94316"
  "#on-linux-or-as-a-file-on-any-computer":
    "eaa7155044bb5e4b"
  "#the-strictest-value-wins":
    "1318ffac50392861"
  "#serve-the-policy-from-your-own-address":
    "ee0604c45b0b09a0"
  "#what-the-address-answers":
    "4d92d93e26ab946a"
  "#how-each-computer-reads-it":
    "191d5d4a4676b70b"
  "#what-people-see-on-a-managed-computer":
    "98a4862b3e42bdd3"
  "#what-the-switches-leave-out":
    "526cad75fc76f61d"
  "#send-usage-errors-and-an-audit-log-to-your-collector":
    "f8a79c67f5187092"
  "#the-managed-settings-file":
    "79c91f2078ffd095"
  "#keep-the-collectors-token-out-of-the-file":
    "3e2e6bce455f7caa"
  "#what-arrives":
    "89c997088b75a360"
  "#the-audit-events":
    "4fdab5b94a3bacad"
  "#forward-audit-events-to-your-siem":
    "abc321695ed3b305"
  "#notice-a-computer-that-stops-reporting":
    "bab1f76afa9a90de"
  "#what-the-audit-log-leaves-out":
    "b8c39dcd133b423f"
  "#infinitary-is-its-own-harness":
    "d9d106eb6360d399"
  "#carry-over-a-claude-code-or-codex-policy":
    "574e2da20251fd52"
  "#what-claude-code-and-antigravity-still-enforce":
    "906c4068edf75cdb"
title: 在你的組織中管理 Infinitary
description: 給管理員看的。透過 Mac 設定描述檔、Windows 群組原則或原則檔案，在你管理的電腦上關閉船員的瀏覽器、遠端存取、診斷，以及個人自己的用量回報，限制船員的瀏覽器開啟的網站和登入的帳號，在其他裝置操作某台電腦之前先取得許可，限制船員自行處理的範圍，在船員的每項操作之前執行你自己的 Hook，並把用量、錯誤和稽核日誌傳送到你自己的收集器。
---

這一頁寫給執行 Infinitary 的電腦的管理員。
你設定的原則會在你管理的電腦上關閉 Infinitary 的部分功能，使用這台電腦的人和它處理的專案都無法再把它們打開。
這不需要任何帳號，也不需要我們的伺服器：每台電腦都從只有管理員能寫入的地方讀取原則。

## 你可以關閉什麼 {#what-you-can-turn-off}

每項設定都是一個開關：`true` 會關閉對應的部分，`false` 或不寫這個鍵則不會關閉任何東西。

| 鍵 | `true` 關閉的內容 |
| --- | --- |
| `disableBrowser` | 船員的瀏覽器。任何任務都不會在自己的瀏覽器裡開啟網頁，任務也沒有 **瀏覽器** 分頁。已經開啟的瀏覽器會關閉。 |
| `disableRemoteAccess` | 和其他裝置之間的所有連線。手機、平板和其他電腦都無法配對或連線，內建的 Tailscale、透過 SSH 的連線、保存在另一台電腦上的大副副本和手機通知都會停止。只有這台電腦自己的視窗和命令列能連到它的大副。 |
| `disableDiagnostics` | 診斷。Infinitary 不會保留或傳送來自這台電腦或與它配對的手機的診斷，並會忘記它的安裝 ID 和等待傳送的事件。 |
| `disableUsageConnection` | 個人自己的用量回報。無法在設定中新增或編輯回報連線，已儲存的連線不再傳送任何內容，但仍提供 **移除**。Claude Code 受管理設定中的公司回報設定不屬於這種連線，會繼續回報。 |

每台電腦讀取自己的原則。
任務在這個人的另一台電腦上執行時，會遵循兩台電腦的原則中較嚴格的那一個，所以大副所在電腦上的原則，對它送到別處的工作同樣有效。
診斷和用量回報連線只從大副所在的電腦傳送，所以 `disableDiagnostics` 和 `disableUsageConnection` 在那台電腦上生效。

不認識某個鍵的 Infinitary 版本會在設定中列出它，但不會因它關閉任何東西。

## 只允許部分類型的遠端連線 {#allow-only-some-kinds-of-remote-connection}

`allowRemoteAccess` 不會關閉所有遠端連線，而是列出仍然允許的類型，沒有列出的每種類型在兩個方向上都會關閉。

| 類型 | 允許的內容 |
| --- | --- |
| `phones` | 手機和平板：配對它們、它們的連線、給不在電腦旁的手機使用的內建 Tailscale，以及手機通知。 |
| `computer-windows` | 另一台電腦的視窗控制這裡的大副，以及這台電腦的視窗控制另一台電腦的大副。 |
| `work-computers` | 執行工作的其他電腦：透過連結、指令或位址配對它們、尋找附近的電腦、內建的 Tailscale、保存在那裡的大副副本，以及接手和移動大副。 |
| `this-computer-users` | 這台電腦上執行工作的另一個帳號。它透過電腦自己的回送介面連線，所以光是這種類型不會對網路開放任何東西。 |

```json
{ "allowRemoteAccess": ["phones", "work-computers"] }
```

空白清單不允許任何類型，與 `disableRemoteAccess` 相同。
多個位置都設定了清單時，只有每個位置都列出的類型仍然允許，而且 `disableRemoteAccess` 優先於任何清單。
無法讀取的位置不允許任何類型。
某種類型一旦不在清單中，它的連線會立即關閉。

每個範例都帶有這份清單：在 Mac 描述檔中，刪除 `disableRemoteAccess` 以及清單前後那兩行註解；在 Windows 上，啟用 **Allow only some kinds of remote access**，每行填一種類型；使用檔案時，從 `managed-policy.json` 刪除 `disableRemoteAccess`，並把 `remote-access.json` 加到 `managed-policy.d`。
在 Windows 上，把這項原則設為 **已停用**，或啟用它但不填任何一行，都不會限制任何連線，與 **尚未設定** 相同；若要不允許任何種類，請啟用 **Turn off remote access**（`disableRemoteAccess`）。

## 在其他裝置操作電腦之前先詢問那裡的人 {#ask-the-person-before-another-device-drives-a-computer}

另一個開關 `requireLocalApproval` 會讓遠端存取保持開啟，但會先詢問。
在自己的原則把它設為 `true` 的電腦上，在那台電腦前的人同意之前，其他裝置都不能在那裡操作 Infinitary：

- 另一台電腦上的大副在那裡開啟船員對話、傳訊息給它、從那裡複製檔案，或在那裡更新 Infinitary；
- 另一台電腦上的視窗，或手機、平板，操作住在那裡的大副。

那個人可以在那台電腦的 Infinitary 視窗中回答，也可以在有 **允許** 和 **暫時不要** 的系統通知中回答；在沒有螢幕的電腦上，則在終端機中用 `work allow` 和 `work end` 回答。
船員啟動的程式無法回答。
許可會寫明提出請求的裝置，持續 8 小時，除非那個人提前在設定中或用 `work end` 結束它。
更新每次都會詢問，並寫明那裡的版本和將要更新到的版本。
在終端機中，`work allow --update` 只允許這一次更新。
電腦等待期間，另一台裝置上的任務會顯示 **正在等待許可**，並寫明那台電腦。
選擇 **暫時不要** 後，Infinitary 自動安排的任務會換到另一台電腦，你放到那台電腦上的任務會在待辦清單中等待，直到你開始它。

## 核准模式和自動審查 {#approval-modes-and-automatic-review}

每個人都會在設定 → **一般** 中選擇 **船員操作**：船員在沒有得到他們同意的情況下能做多少事。
`allowedApprovalModes` 限制他們可以選擇的模式，`autoReview` 則把你的組織的規則交給自動審查者。

| 模式 | 在設定中 | 一個指令、一次網路要求，或在船員自己的專案副本之外的編輯 |
| --- | --- | --- |
| `full` | **完整存取** | 執行。 |
| `auto` | **自動審查** | 審查者允許時執行。 |
| `ask` | **先問過你** | 只有在這個人對一張指明這項確切操作的卡片表示同意後才執行，而且只執行一次。 |

讀取檔案，以及在船員自己的專案副本中編輯，在每種模式下都會執行。
這個模式適用於船員使用的每個模型，不論由哪個供應商執行。

在沒有任何位置設定 `allowedApprovalModes` 時，每種模式都允許，預設為 **完整存取**。
一旦有位置設定了它，只有每個設定它的位置都列出的模式才會保持允許。
如果一個模式都不剩，或某個位置無法讀取，就只允許 `ask`。
原則不允許的模式會顯示在設定中，但無法選擇；如果船員所選的模式不被允許，就會依照比它更嚴格、離它最近的允許模式執行。

### 審查者的規則 {#the-reviewers-rules}

在 **自動審查** 下，審查者會在每項這樣的操作執行前檢查它。
它會讀取這項操作、任務的目標、這個人自己的話、船員最近的工作以及這些規則，並信任專案自己的遠端位置和專案所在處。
即使沒有規則，它也會阻止客戶或個人資料、機密或登入憑證被送往任何它不信任的地方，也會阻止這個人沒有要求的登入、密碼、驗證碼或多重要素驗證步驟。
被阻止的操作只有在這個人在卡片上表示同意後才會執行。
審查失敗或耗時超過 20 秒，同樣會阻止這項操作。
審查者就是這個人在設定中選擇的決策模型；當沒有任何決策模型回應時，每項要審查的操作都會等待這個人的同意。

`autoReview` 用淺白的文字加入你的規則，放在 Claude Code 的 `autoMode` 設定所用的四個清單中：

| 清單 | 其中的規則 |
| --- | --- |
| `environment` | 向審查者介紹你的組織，例如它信任的存放庫、網域和服務。 |
| `allow` | 指明審查者允許執行的操作。 |
| `soft_deny` | 指明它會阻止的操作，除非有 `allow` 規則或這個人自己的話涵蓋它們；這個人的同意仍可以讓其中一項執行。 |
| `hard_deny` | 指明它一律阻止的操作；任何同意都無法讓其中一項執行。 |

所有位置的規則會合併在一起。
每個清單最多 64 條規則，所有清單加起來最多 16,000 個字元；超過時就不允許使用 **自動審查**，因為規則永遠不會被截斷。

## 執行你的組織的 Hook {#run-your-organizations-hooks}

Hook 是一條指令，會在船員的每項操作執行之前或之後檢查這項操作，並且可以停止它。
`hooks` 設定你的組織的 Hook，格式和 Claude Code 自己的 `hooks` 設定相同，所以你可以直接沿用你的組織已經給 Claude Code 的 Hook。
它們會先於每個人自己的 Hook 執行，在它們涵蓋的每項操作上執行，也在船員使用的每個模型上執行，無論這個人是否開啟了 **Hook**。
把 `allowManagedHooksOnly` 設為 `true` 就只保留你的組織的 Hook：每個人自己的 Hook 和其專案中的 Hook 都不再執行，設定中的 **Hook** 顯示 **關閉**，在這個鍵被刪除之前無法變更。

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "/opt/example-org/bin/command-guard",
            "timeout": 30
          }
        ]
      }
    ]
  },
  "allowManagedHooksOnly": true
}
```

每個事件包含若干 Hook 群組，每個群組的 `matcher` 指出它在每個模型上涵蓋的操作，例如 `Bash` 代表 shell 指令，`Edit|Write` 代表編輯和新檔案。
Infinitary 在操作之前的 `PreToolUse` 和操作之後的 `PostToolUse` 執行 `command` Hook；其他事件或類型的 Hook，設定會列為不執行。
Hook 的回答方式和 Claude Code 中相同：在操作之前，結束代碼 2 或 `deny` 會停止操作，`ask` 會讓它等待這個人的許可；在操作之後，結束代碼 2 或 `block` 會把它的結果判為失敗。
無法啟動的 Hook，或執行時間超過其 `timeout` 秒數（省略時為 60）的 Hook，會停止這項操作，或在操作之後把它的結果判為失敗。

請把 Hook 執行的每個程式安裝在絕對路徑下、只有管理員可以寫入的資料夾中，因為誰能變更這個程式，誰就能決定 Hook 做什麼。
Infinitary 無法依所寫內容執行的 Hook 會停止它涵蓋的每項操作，因此出錯時絕不會放過任何操作：沒有寫出絕對路徑的程式或指令碼、來自專案資料夾的檔案、不是規則運算式的 `matcher`，或不在 1 到 600 秒之間的 `timeout`。
Infinitary 不讀取 Claude Code 的 `if` 篩選條件，所以帶有這種條件的 Hook 會在其 `matcher` 涵蓋的每項操作上執行。

所有位置的 Hook 會合併在一起，無論有多少個位置列出同一個 Hook，它都只執行一次。
無法讀取的位置不會新增任何 Hook，並會開啟 `allowManagedHooksOnly`。
當任務在這個人的另一台電腦上執行時，那台電腦自己的原則中的 Hook 也會在那裡執行。
在 Claude 上，如果 Claude Code 自己的受管理設定中也有某個 Hook，這個 Hook 就交給 Claude Code，由它依自己的規則執行一次，和這個人的 Hook 並列執行，而不是先於它們。

每個範例都帶有這兩個鍵：在 Mac 描述檔中，刪除它們前後那兩行註解；在 Windows 上，啟用 **Run your organization's hooks**，把 Hook 寫成一行 JSON 文字，並啟用 **Run only your organization's hooks**；使用檔案時，把 `hooks.json` 加到 `managed-policy.d`。
請把範例中的指令換成你所安裝程式的路徑，因為在那裡有程式之前，範例 Hook 會停止每條 shell 指令。

## 只允許部分 MCP 伺服器 {#allow-only-some-mcp-servers}

`allowedMcpServers` 列出可以執行的 MCP 伺服器，`deniedMcpTools` 列出船員不能在這些伺服器上呼叫的工具，項目形式與 Claude Code 的受管設定相同。
項目用 `serverUrl` 指定伺服器，即一個位址，其中 `*` 代表任意一串字元；或用 `serverCommand` 指定，即與執行時完全一致的程式及其引數。
`serverUrl` 會分別比對協定、主機、連接埠和路徑，所以主機中的 `*` 不會延伸到路徑，主機的大小寫或寫出來的預設連接埠（如 `:443`）也不影響結果。
沒有路徑的模式涵蓋其伺服器上的所有路徑，沒有連接埠的模式只涵蓋該協定的預設連接埠，所以要比對任意連接埠請寫 `:*`；沒有 `://` 的模式（如 `*`）會與整個位址比對，所以其中的 `*` 會延伸到路徑。

```json
{
  "allowedMcpServers": [
    { "serverUrl": "https://mcp.notion.com/*" },
    { "serverUrl": "https://*.googleapis.com/*" },
    { "serverCommand": ["npx", "-y", "@modelcontextprotocol/server-memory"] }
  ],
  "deniedMcpTools": [
    { "serverUrl": "https://mcp.example.com/*", "tools": ["delete_page"] }
  ]
}
```

多個位置都設定了 `allowedMcpServers` 時，只有每個清單都列出的伺服器才會執行；空清單不允許任何伺服器，無法讀取的位置也一樣。
任何位置拒絕的工具都會被拒絕。
工具名稱也可以帶 `*`，所以 `delete_*` 會拒絕名稱以 `delete_` 開頭的每個工具。
Notion、Linear、Atlassian、Slack 和 Google 的服務也透過 MCP 伺服器連線，依 `https://mcp.slack.com/mcp`、`https://gmailmcp.googleapis.com/mcp/v1` 這類位址比對。
設定了 `allowedMcpServers` 時，會拒絕設定 `PATH` 或載入其他程式碼的變數（例如 `NODE_OPTIONS`、`LD_PRELOAD` 或 `DYLD_INSERT_LIBRARIES`）的命令，這樣清單中的命令只執行它自己的程式。
清單之外的伺服器無法加入，之前加入的伺服器會停止並顯示 **已被你的組織封鎖**，它的金鑰和登入會保留，直到那個人移除它或你允許它。
清單不允許 Google 的任何服務時，Google 那一列顯示 **已被你的組織封鎖**，登入會保留；清單只允許其中一部分時，團隊對其餘服務的操作會被拒絕。
在 Windows 上，把每個項目寫成 JSON 文字，每行一個，例如 `{"serverUrl":"https://mcp.notion.com/*"}`。
Infinitary 只讀取這些鍵：Claude Code 受管設定中的 `allowedMcpServers` 和 `deniedMcpServers` 限制的是 Claude Code，而不是 Infinitary。

## 限制船員的瀏覽器開啟的內容 {#limit-what-the-crews-browser-opens}

另有五個鍵可以在船員的瀏覽器執行的電腦上限制它，而不必關閉它。
在這個人的另一台電腦上執行的任務，在這些鍵上也和其他鍵一樣，遵循那台電腦的原則與大副所在電腦的原則中較嚴格的一方。

| 鍵 | 作用 |
| --- | --- |
| `browserBlockedUrls` | 一份網址清單，船員的瀏覽器中的任何頁面或框架都不會開啟其中的網址。 |
| `browserAllowedUrls` | 頁面或框架唯一可以開啟的網址清單。兩份清單都列出的網址仍會被封鎖。 |
| `browserRequestHeaders` | 瀏覽器對每條規則列出的網址發出的每個要求都會加上的標頭。 |
| `disableBrowserDownloads` | `true` 會讓瀏覽器不儲存網站提供的任何檔案。 |
| `disableBrowserHttpOverride` | `true` 會移除 **透過 http 開啟**，所以瀏覽器絕不會透過一般 http 開啟公開網站。 |

依照 Chrome 的 `URLBlocklist` 原則的寫法寫每個網址，這樣你為 Chrome 維護的清單就能原樣貼上：

- `example.com` 涵蓋該網站及其下的每個名稱，不限通訊協定和路徑；
- 開頭加一個點的 `.example.com` 只涵蓋 `example.com` 本身；
- `https://*` 涵蓋每個 https 網址，`*` 涵蓋每個網址；
- `example.com:8443` 只涵蓋該連接埠，`example.com/admin` 涵蓋該路徑及其下的每個路徑。

和 Chrome 一樣，`*.example.com` 不會比對到任何網址；請改寫成 `example.com`。
帶有查詢字串的網址或 `file:` 網址，會在設定中列為這個版本不讀取的網址，而且不會比對到任何網址。

```json
{
  "browserBlockedUrls": ["example.com/admin", "files.example.net"],
  "browserAllowedUrls": ["example.com", "github.com"],
  "disableBrowserDownloads": true
}
```

和 Chrome 的清單一樣，清單判斷的是瀏覽器開啟的頁面和框架：頁面從被封鎖的網址載入的圖片或指令碼仍會載入。
多個位置都設定了封鎖清單時，其中任何一個列出的每個網址都會被封鎖。
多個位置都設定了允許清單時，只有每個位置都列出的網址仍然允許，所以請在每個位置寫相同的項目。
允許清單也會讓瀏覽器打不開這台電腦自己的頁面，例如開發伺服器或任務提供的預覽；列出 `localhost` 和 `127.0.0.1` 即可保留它們。
Chrome 常被設定為 `URLBlocklist` 為 `*`、例外寫在 `URLAllowlist` 中；而這裡封鎖清單列出的網址一律保持封鎖，所以請只把這些例外寫在 `browserAllowedUrls` 中，不要把 `*` 寫進 `browserBlockedUrls`。
無法讀取的位置會關閉船員的瀏覽器。

### 讓登入只限於你組織的帳號 {#keep-sign-ins-to-your-organizations-accounts}

當送往某些登入服務的每個要求都帶有指明你組織帳號的標頭時，這些服務會讓瀏覽器只能使用你組織自己的帳號。
`browserRequestHeaders` 中的每條規則都是一個物件，包含它送往的網址（`urls`，寫法同上）、標頭的 `name` 和它的 `value`：

```json
{
  "browserRequestHeaders": [
    {
      "urls": ["google.com"],
      "name": "X-GoogApps-Allowed-Domains",
      "value": "example.com,example.org"
    }
  ]
}
```

| 服務 | 標頭和值 | 網址 | 廠商頁面 |
| --- | --- | --- | --- |
| Microsoft Entra 租用戶限制 v2 | `sec-Restrict-Tenant-Access-Policy`：`<tenant ID>:<policy ID>` | `.login.microsoftonline.com`、`.login.microsoft.com`、`.login.windows.net`、`.login.live.com` 以及 Microsoft 列出的其他登入主機 | [設定租用戶限制 v2](https://learn.microsoft.com/entra/external-id/tenant-restrictions-v2) |
| Microsoft Entra 租用戶限制 v1 | `Restrict-Access-To-Tenants`：你的租用戶網域或 ID，以逗號分隔；以及 `Restrict-Access-Context`：你的目錄 ID | `.login.microsoftonline.com`、`.login.microsoft.com`、`.login.windows.net` | [限制對租用戶的存取](https://learn.microsoft.com/entra/identity/enterprise-apps/tenant-restrictions) |
| Google Workspace | `X-GoogApps-Allowed-Domains`：你的網域，以逗號分隔 | `google.com` | [封鎖對個人帳號的存取](https://knowledge.workspace.google.com/admin/security/block-access-to-consumer-accounts) |
| Slack | `X-Slack-Allowed-Workspaces-Requester`：你的工作區或組織 ID；以及 `X-Slack-Allowed-Workspaces`：允許的工作區或組織 ID，以逗號分隔 | `slack.com` | [為你的網路核准 Slack 工作區](https://slack.com/help/articles/360024821873) |
| Dropbox | Dropbox 為網路控管提供給你團隊的標頭和值 | Dropbox 指定的網址 | [網路控管](https://help.dropbox.com/security/network-control) |

Dropbox 的網路控管屬於其商務方案，而且 Dropbox 會把標頭個別提供給每個團隊，而不是寫在它的頁面上，所以在寫規則之前，請向 Dropbox 索取這兩者。
需要兩個標頭的服務要寫兩條網址相同的規則。

來自所有位置的規則會累加。
當兩條規則為同一網址的同一個標頭給出不同的值時，瀏覽器在該網址什麼都不會開啟，因為傳送任何一個值都會放寬另一個，而且設定中會寫明該標頭及其網址。
瀏覽器自己會設定某些標頭，例如 `Host` 和 `Cookie`，寫了其中任何一個的規則會讓它所在的位置無法讀取。

在 Mac 上，把每條規則寫成 `<array>` 中的一個 `<dict>`；在檔案中，寫成上面那樣的物件；在 Windows 上，依照 Chrome 清單原則的寫法，在 `browserRequestHeaders` 子機碼的每個編號值中寫一條規則的 JSON 文字，或寫成一個包含整個 JSON 陣列的 `REG_SZ`。
封鎖清單和允許清單的寫法和其他清單相同：在 Mac 上是由 `<string>` 項目組成的 `<array>`，在 Windows 上是 `REG_MULTI_SZ` 或由編號值組成的子機碼。

## 下載範例 {#download-the-samples}

每個範例都把五個開關設為 `true`，只允許 **自動審查** 和 **先問過你**，並在每個審查清單中提供一條範例規則。
刪除某個鍵，或把某個開關設為 `false`，對應的部分就會保持開啟；請把範例規則換成你自己的規則。
每個範例也帶有一個你的組織的 Hook 範例，在你安裝它執行的程式之前，它和其餘部分分開（[執行你的組織的 Hook](#run-your-organizations-hooks)）。

- [Mac 設定描述檔](/policy/infinitary.mobileconfig)（`infinitary.mobileconfig`）
- [Windows 系統管理範本](/policy/Infinitary.admx)（`Infinitary.admx`）和[它的英文語言檔](/policy/en-US/Infinitary.adml)（`en-US/Infinitary.adml`）
- [原則檔案](/policy/managed-policy.json)（`managed-policy.json`），以及放在它的 `managed-policy.d` 資料夾裡的[Hook 檔案](/policy/managed-policy.d/hooks.json)、[原則位址檔案](/policy/managed-policy.d/policy-address.json)和允許手機及其他電腦上工作的[遠端存取清單檔案](/policy/managed-policy.d/remote-access.json)

## 原則存放的位置 {#where-the-policy-lives}

Infinitary 會讀取下面每個存有原則的位置，每次啟動時讀取一次，位置有變更後 30 秒內再讀取一次，不必重新啟動。
這個人個人資料夾裡的任何東西，以及 Infinitary 自己的資料，都不會被當成原則讀取。

| 電腦 | 位置 | 由誰寫入 |
| --- | --- | --- |
| Mac | 一個設定描述檔，帶有針對 `com.getinfinitary.infinitary` 的設定承載資料，macOS 會把它保存在 `/Library/Managed Preferences` 中 | 你的裝置管理服務，或安裝這個描述檔的管理員 |
| Windows | `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Infinitary` 和 `HKEY_CURRENT_USER\SOFTWARE\Policies\Infinitary` | 群組原則，或任何能匯入系統管理範本或設定登錄值的管理工具 |
| Mac | `/Library/Application Support/Infinitary` 中的 `managed-policy.json` | 管理員 |
| Windows | `C:\ProgramData\Infinitary` 中的 `managed-policy.json` | 管理員 |
| Linux | `/etc/infinitary` 中的 `managed-policy.json` | 管理員 |

除了 `managed-policy.json`，`managed-policy.d` 資料夾中的每個 `.json` 檔案也會被讀取，所以你可以分成幾部分加入原則。

### 在 Mac 上 {#on-a-mac}

把 `infinitary.mobileconfig` 當作自訂描述檔上傳到你的裝置管理服務，並把它指派給你管理的 Mac。
描述檔的設定承載資料類型是 `com.getinfinitary.infinitary`，其中的鍵就是上面那些：每個開關是 `<true/>` 或 `<false/>`，`allowedApprovalModes` 是一個 `<array>`，其中每個模式是一個 `<string>`，`autoReview` 是一個 `<dict>`，它的鍵是清單名稱，每個鍵的值是一個 `<array>`，其中每條規則是一個 `<string>`，`hooks` 是一個 `<dict>`，它的鍵是事件，每個鍵的值是一個 `<array>`，其中每個群組是一個 `<dict>`。
要在一台 Mac 上試用，請打開這個檔案，然後在「系統設定」→ **一般** → **裝置管理** 中用管理員密碼核准它。
為某個帳號安裝的描述檔只對那個帳號生效。

### 在 Windows 上 {#on-windows}

把 `Infinitary.admx` 複製到 `C:\Windows\PolicyDefinitions`，把 `Infinitary.adml` 複製到 `C:\Windows\PolicyDefinitions\en-US`，或是複製到你網域的中央存放區。
這些原則接著會出現在 **系統管理範本** → **Infinitary** 底下，「電腦設定」和「使用者設定」裡都有。
**已啟用** 會寫入值 `1`，關閉對應的部分；**已停用** 會寫入 `0`，不會關閉任何東西。
**Limit the crew's approval modes** 每行填入一個允許的模式，**Automatic review rules** 每行填入各清單的一條規則，**Run your organization's hooks** 依其說明把 Hook 寫成一行 JSON 文字。
如果不用這些範本，也可以在任一原則登錄機碼底下，自己把每個開關設成值為 `1` 的 `REG_DWORD`，把 `allowedApprovalModes` 設成由模式組成的 `REG_MULTI_SZ`，把 `autoReview` 設成一個子機碼，其中每個清單各有一個以清單命名、由規則組成的 `REG_MULTI_SZ`，並把 `hooks` 設成包含 Hook JSON 文字的 `REG_SZ`。

### 在 Linux 上，或在任何電腦上用檔案設定 {#on-linux-or-as-a-file-on-any-computer}

把 `managed-policy.json` 放到對應電腦系統的資料夾中，例如在 Linux 上：

```sh
sudo mkdir -p /etc/infinitary
sudo install -m 644 managed-policy.json /etc/infinitary/managed-policy.json
```

這個檔案是一個由上述鍵組成的 JSON 物件：每個開關的值都是 `true` 或 `false`，`allowedApprovalModes` 是由模式組成的陣列，`autoReview` 是由四個清單組成的物件，每個清單都是由規則組成的陣列，`hooks` 是由事件組成的物件，寫法和 Claude Code 的設定相同。
請讓這個資料夾和裡面的檔案只有管理員能寫入，因為任何能刪除原則檔案的人都能解除它。
在 Windows 上，請自己建立 `C:\ProgramData\Infinitary`，並只給標準使用者讀取權限，否則任何帳號都可能建立這個資料夾，並擁有裡面的內容。

## 最嚴格的值優先 {#the-strictest-value-wins}

當多個位置設定了同一個鍵時，最嚴格的值優先：只要有一個位置關閉了某個部分，它就是關閉的。
把某個鍵設為 `false` 的位置，永遠不會重新打開另一個位置關閉的東西，所以解除一項設定的唯一方法，是從每個設定了它的位置刪除它。
對於 `allowedApprovalModes`，只有每個設定了這個鍵的位置都列出的模式才會保持允許；`autoReview` 則會合併所有位置的規則，`hooks` 會合併所有位置的 Hook。

一個存有原則卻無法完整讀取的位置，例如不是有效 JSON 的檔案，或類型不對的值，會被當成關閉了每個部分，並且只允許 **先問過你**。
設定會指出這個位置，讓你知道要修正哪裡。

## 從你自己的位址提供原則 {#serve-the-policy-from-your-own-address}

你可以從自己的 HTTPS 位址提供原則，並用只有你持有的金鑰簽署，不必每次都傳送新的描述檔或檔案。
電腦上的某個位置用三個鍵指定這個位址：

| 鍵 | 內容 |
| --- | --- |
| `policyAddress` | 位址，只能是 `https`，裡面不含使用者名稱或密碼。 |
| `policyKeys` | 一到四個可以簽署原則的 Ed25519 公開金鑰，以 base64 編碼。 |
| `policyRefreshMinutes` | 多久重新讀取一次位址，從 15 到 1440 分鐘；不寫時為 60。 |

每個範例都帶有這些鍵：在 Mac 描述檔中，刪除它們前後那兩行註解；在 Windows 上，啟用 **Read the policy from an address**；使用檔案時，把 `policy-address.json` 加到 `managed-policy.d`。
在 Windows 上，設為 **已停用** 或 **尚未設定** 時不會讀取任何位址，你設定的其他原則照常生效。
請把範例中的位址和金鑰換成你自己的，因為沒有人持有範例金鑰的私密金鑰，它的原則永遠不會生效。

### 位址回應什麼 {#what-the-address-answers}

這個位址回應一個包含兩個 base64 值的 JSON 物件：`policy` 是原則的原始位元組，`signature` 是這些位元組的 Ed25519 簽章。
原則是一個 JSON 物件，包含 `serial`（一個只增不減的整數）、選用的 `expires` 時間，以及上面的任何鍵：

```json
{ "serial": 1, "expires": "2027-06-30T00:00:00Z", "disableBrowser": true, "disableRemoteAccess": true }
```

用 OpenSSL 3 產生金鑰並簽署原則：

```sh
openssl genpkey -algorithm ed25519 -out policy-signing.pem
# The value for policyKeys:
openssl pkey -in policy-signing.pem -pubout -outform DER | base64
# Sign policy.json exactly as served, and write the answer:
openssl pkeyutl -sign -inkey policy-signing.pem -rawin -in policy.json -out policy.sig
printf '{"policy":"%s","signature":"%s"}' "$(base64 < policy.json | tr -d '\n')" "$(base64 < policy.sig | tr -d '\n')" > answer.json
```

在這個位址提供 `answer.json`，並讓簽署金鑰遠離你管理的電腦。
固定第二把金鑰，就能無縫換成新的金鑰。

### 每台電腦怎麼讀取 {#how-each-computer-reads-it}

每台電腦在 Infinitary 啟動時讀取這個位址，之後每隔 `policyRefreshMinutes` 讀取一次，要求中不含任何能指出這台電腦或這個人的資訊。
它直接連線，不經過 Proxy，也不跟隨重新導向。
只有在某把固定的金鑰驗證了副本的簽章、它的序號不低於上次套用的序號，而且尚未過期時，它才會套用這個副本；它會保留最後一個有效副本，在位址無法連線時繼續生效，直到它的 `expires`。
在第一個有效副本到來之前，以及回應的簽章不對、較舊或已過期時，這個位址都會被當成無法讀取，也就是關閉了每個部分。

要分階段推出，請給每組電腦一個指定各自位址的描述檔或檔案。

## 受管理的電腦上會看到什麼 {#what-people-see-on-a-managed-computer}

只有在你管理的電腦上，設定 → **一般** 才會顯示 **由你的組織設定**，你設定的每個鍵各佔一列，並標出它來自哪個位置。
這裡的任何內容都無法在 App 中更改。
無法讀取的位置，以及這個版本不認識的鍵或值，都會各自佔一列。

<img class="picture-dark" src="/pictures/organization-policy-dark.webp" alt="設定的「一般」，「由你的組織設定」位於「重設 Infinitary」和「分享」之間：「任務瀏覽器」和「來自其他裝置的連線」都顯示「關閉」，來自設定描述檔。" width="984" height="492" />
<img class="picture-light" src="/pictures/organization-policy-light.webp" alt="設定的「一般」，「由你的組織設定」位於「重設 Infinitary」和「分享」之間：「任務瀏覽器」和「來自其他裝置的連線」都顯示「關閉」，來自設定描述檔。" width="984" height="492" />

- 船員的瀏覽器關閉後，任務沒有 **瀏覽器** 分頁，要求使用瀏覽器的船員會被告知你的組織已關閉它。
  之前保留的網站登入仍會列在設定中，而且仍提供 **移除**。
- 遠端存取關閉後，設定 → **裝置** 會說明你的組織已關閉它，並且不提供任何配對方式。
  已配對的裝置仍會列出，原則解除後會重新連線，不必再次配對。
  這個人的 iPhone 或 iPad 會把這台電腦顯示為連絡不上。
- 只允許部分類型的遠端連線時，設定 → **裝置** 會列出你的組織允許的類型，而且只提供新增這些類型。
  已配對電腦的類型被排除時，它的 **可以控制你的大副** 或 **可以接工作** 開關會顯示為關閉，並註明原因是你的組織。
- 診斷關閉後，它在設定 → **一般** 中的那一列會顯示 **關閉** 以及設定它的位置，取代開關。
- 用量回報關閉後，它在設定 → **智慧等級** 中的那一列同樣顯示 **關閉**，對已儲存的連線只提供 **移除**。
- 需要許可時，它的那一列會寫明這條規則，並列出每個仍然有效的許可，旁邊有 **結束全部許可**。
- 核准模式受到限制後，設定 → **一般** 中的 **船員操作** 會列出每種模式，但只讓這個人選擇允許的模式；如果所選模式不被允許，它會說明船員依照哪種模式執行。
  **由你的組織設定** 會列出允許的模式，以及每個審查清單中有多少條規則。
- 設定了 Hook 後，設定 → **一般** 中的 **Hook** 會在 **由你的組織設定** 下以唯讀方式列出你的組織的 Hook，每個都附有它的指令、時間限制、來自哪個位置以及是否執行。
  只允許你的組織的 Hook 時，**Hook** 顯示 **關閉** 以及設定它的位置，這個人自己的 Hook 既不能開啟也不能變更。

「一般」的其他內容請看 [設定](/zh-hant/settings/#general)，每個部分會傳送什麼請看 [哪些東西會離開你的電腦](/zh-hant/what-leaves-your-computer/)。

## 這些開關沒有涵蓋的內容 {#what-the-switches-leave-out}

- 船員的 shell 仍然可以執行打開這個人預設瀏覽器的指令，例如 Mac 上的 `open` 或 Linux 上的 `xdg-open`。
- 船員的瀏覽器關閉後，Claude 自己的網頁擷取和網頁搜尋工具，以及船員的 shell 執行的任何網路指令，都會繼續運作。
- 這個人打開的連結和登入仍會在他的預設瀏覽器中開啟。
- iPhone 和 iPad App 不會讀取自己的原則：它會把遠端存取已關閉的電腦顯示為連絡不上，但不會提到原則。
- 遠端存取關閉後，這台電腦仍會連到你使用的 AI 供應商和專案所在處，也仍會檢查更新。

## 把用量、錯誤和稽核日誌傳送到你的收集器 {#send-usage-errors-and-an-audit-log-to-your-collector}

Infinitary 會把在許多電腦上執行它所需的資訊傳送到你的組織的 OpenTelemetry 收集器：每個 AI 供應商的用量、錯誤、心跳，以及船員在這個人的專案之外所做操作的稽核日誌。
它沒有為此另外設的設定：它讀取 Claude Code 受管理設定中的回報設定，也就是管理員已經用來收集 Claude Code 自身回報的那個檔案。
它自己讀取這個檔案，所以即使一台電腦上沒有人使用或登入 Claude Code，這台電腦也會回報。
這個人自己的設定中的任何內容都不能覆寫它，這個人也無法在 App 中移除它。

每台電腦讀取自己的受管理設定，並傳送自己的錯誤、心跳和稽核事件。
大副所在的電腦會傳送每個任務的用量，包括它在這個人的其他電腦上執行的任務。
設定 → **一般** 會在 **由你的組織設定** 下列出你的收集器的主機。

### 受管理設定檔案 {#the-managed-settings-file}

把這個檔案放到每個系統上 Claude Code 讀取受管理設定的位置：

| 電腦 | 位置 |
| --- | --- |
| Mac | `/Library/Application Support/ClaudeCode/managed-settings.json` |
| Windows | `C:\Program Files\ClaudeCode\managed-settings.json` |
| Linux | `/etc/claude-code/managed-settings.json` |

當你的裝置管理服務透過 Claude Code 會讀取的其他方式派送這些設定時，例如針對 `com.anthropic.claudecode` 的 Mac 設定描述檔或 Windows 登錄檔，Infinitary 也會讀取同樣的設定。
下載一個範例作為起點：

- [適用於 Mac 或 Linux 的受管理設定](/policy/claude-code/managed-settings.json)（`claude-code/managed-settings.json`）
- [適用於 Windows 的受管理設定](/policy/claude-code/windows/managed-settings.json)（`claude-code/windows/managed-settings.json`）

```json
{
  "env": {
    "CLAUDE_CODE_ENABLE_TELEMETRY": "1",
    "OTEL_METRICS_EXPORTER": "otlp",
    "OTEL_LOGS_EXPORTER": "otlp",
    "OTEL_EXPORTER_OTLP_PROTOCOL": "http/protobuf",
    "OTEL_EXPORTER_OTLP_ENDPOINT": "https://otel.example.com:4318",
    "OTEL_LOG_TOOL_DETAILS": "1",
    "OTEL_RESOURCE_ATTRIBUTES": "department=engineering"
  },
  "otelHeadersHelper": "/usr/local/bin/otel-headers"
}
```

| 鍵 | 作用 |
| --- | --- |
| `CLAUDE_CODE_ENABLE_TELEMETRY` | `1` 開啟回報。 |
| `OTEL_METRICS_EXPORTER` | `otlp` 傳送用量計數和心跳。 |
| `OTEL_LOGS_EXPORTER` | `otlp` 傳送每次 AI 呼叫的紀錄、錯誤和稽核日誌。沒有設定它，就不會傳送任何錯誤或稽核事件。 |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf`、`http/json` 或 `grpc`。 |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | 你的收集器的位址。每種訊號自己的鍵，例如 `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`，同樣可用。 |
| `OTEL_LOG_TOOL_DETAILS` | `1` 會在稽核日誌中加入完整的位址、指令和整合輸入，並在錯誤中加入錯誤訊息。不寫它，就只傳送網站和名稱。 |
| `OTEL_RESOURCE_ATTRIBUTES` | 你自己的標籤，例如團隊，會附在每筆紀錄上。 |
| `otelHeadersHelper` | 一個指令，輸出你的收集器要求的標頭，例如權杖。 |

Claude Code 自己的用戶端會讀取同一個檔案並傳送它自己的回報，所以每個供應商的工作都以相同的名稱送達。
使用 `policyHelper` 的受管理設定檔案不會讓 Infinitary 傳送任何內容，因為 Infinitary 永遠無法得知這個輔助程式的決定。

### 不要把收集器的權杖寫進檔案 {#keep-the-collectors-token-out-of-the-file}

受管理設定檔案必須讓使用這台電腦的每個帳號都能讀取，所以寫在裡面的權杖，例如寫在 `OTEL_EXPORTER_OTLP_HEADERS` 中的權杖，每個本機帳號都讀得到。
請改用 `otelHeadersHelper`：一個輸出標頭 JSON 物件的指令，例如 `{"Authorization": "Bearer …"}`。
Infinitary 會像 Claude Code 一樣執行它：第一次傳送時執行一次，之後每 29 分鐘再執行一次，所以它可以發放短期有效的權杖。
請讓這個指令從只有對應帳號才能讀取的地方取得權杖，例如你的裝置管理服務或這台電腦自己的憑證，而不是從每個帳號都能讀取的檔案中取得。
Claude Code 只在 `http/protobuf` 和 `http/json` 下使用這個指令的標頭，所以如果你使用這個指令，請保留範例中的通訊協定。

### 會收到什麼 {#what-arrives}

每筆紀錄都帶有 `infinitary.computer`（大副所在的電腦為 `home`，執行其任務的電腦為 `work`）、作為 `host.name` 的電腦名稱、作為 `user.name` 的 Infinitary 執行時所用的帳號，以及在有的情況下作為 `user.email` 的這個人的 Claude Code 登入電子郵件。

- **用量**：指標 `claude_code.cost.usage` 和 `claude_code.token.usage`，以及每次 AI 呼叫的一筆 `claude_code.api_request` 日誌紀錄，每筆都帶有其 `provider`，和 Claude Code 為自己命名的方式相同。
- **錯誤**：大副或船員每個失敗的步驟、每個以失敗結束的任務，以及 Infinitary 自身程序的每次當機，都會產生一筆 `infinitary.error` 日誌紀錄，帶有 `error.source`、`error.kind`、角色、供應商和模型。
  開啟 `OTEL_LOG_TOOL_DETAILS` 後，它會加入錯誤的 `message`，其中的金鑰會被隱藏，並截斷到 1,000 個字元。
- **心跳**：每 5 分鐘一次的指標 `infinitary.heartbeat`，以及 `infinitary.report.waiting`（見下方「發現停止回報的電腦」）。
- **稽核事件**：下面列出的日誌紀錄。

### 稽核事件 {#the-audit-events}

每個稽核事件都是一筆日誌紀錄，其本文就是事件名稱，和 Claude Code 自己的事件一樣，並帶有 `event.name` 和 `event.timestamp`。
每個事件還帶有：

| 欄位 | 內容 |
| --- | --- |
| `infinitary.audit.id` | 每個事件一個 ID，在它送達的每個收集器上都相同，因此可以捨棄重複的事件。 |
| `infinitary.task.id`、`infinitary.task.key` | 它所屬的任務。 |
| `infinitary.role` | `firstmate` 或 `crewmate`。 |
| `infinitary.harness` | `pi`、`claude` 或 `antigravity`。 |

各事件及其自身的欄位，以及 `OTEL_LOG_TOOL_DETAILS` 為每個事件加入的內容：

- `infinitary.browser.page`：船員的瀏覽器開啟或被拒絕開啟的每個網頁。
  它帶有作為 `url.domain` 的網站、`browser.outcome`（`opened` 或 `refused`），被拒絕時還有作為 `browser.refusal` 的原因。
  這個開關會加入作為 `url.full` 的完整位址。
- `infinitary.browser.download`：每次下載，在開始和結束時各一筆（`download.phase`）。
  它帶有 `url.domain`、`file.size`、`download.outcome`（`completed`、`cancelled`、`interrupted` 或 `not-saved`），已完成的下載在結束時還有作為 `file.hash.sha256` 的檔案 SHA-256。
  這個開關會加入 `url.full`，以及作為 `file.name` 的檔案名稱。
- `infinitary.integration.call`：每次整合呼叫。
  它帶有 `integration.kind`、`integration.connection`、`integration.action`、`integration.effect`（`reads`、`changes` 或 `sends`）、`integration.caller`、作為 `integration.approval` 的讓它執行的那次同意，以及 `integration.outcome`（`ran`、`refused`、`unknown` 或 `asked`）。
  這個開關會加入作為 `integration.input` 的呼叫輸入，截斷到 2,000 個字元。
- `tool_name` 為 `Bash` 的 `claude_code.tool_result`：大副或船員要求執行的每個 shell 指令，和 Claude Code 傳送它自己的指令時相同。
  它帶有 `tool_use_id`、`success`、`duration_ms`、以 `bash_command` 記下程式名稱的 `tool_parameters`，以及在已知時作為 `infinitary.shell.exit_code` 的結束代碼。
  這個開關會把完整指令及其說明作為 `full_command` 和 `description` 加入 `tool_parameters`，`tool_input` 中也是如此，並加入作為 `infinitary.shell.folder` 的相對於專案的資料夾；指令截斷到 2,000 個字元。
- `infinitary.shell.job_end`：在背景持續執行的指令結束時。
  它帶有 `tool_use_id`、`infinitary.shell.job_id`、`infinitary.shell.exit_code`、`success` 和 `duration_ms`。

Infinitary 辨識出的金鑰、權杖和密碼會在任何截斷之前被隱藏，位址中的使用者名稱和密碼會被移除。
在 Claude 上進行的對話不會傳送 Infinitary 的 `claude_code.tool_result`：Claude Code 自己的用戶端會依同一個 `OTEL_LOG_TOOL_DETAILS`，為它的每個指令傳送一筆。

### 把稽核事件轉送到你的 SIEM {#forward-audit-events-to-your-siem}

你的收集器可以依名稱把稽核事件傳送到你的 SIEM，把其他所有內容傳送到你的可觀測性後端。
這個 [OpenTelemetry Collector 範例](/policy/otel-collector.yaml)（`otel-collector.yaml`）適用於收集器的 contrib 發行版，正是這麼做的：

```yaml
processors:
  filter/audit-events:
    error_mode: ignore
    logs:
      log_record:
        - >-
          not (body == "infinitary.browser.page"
          or body == "infinitary.browser.download"
          or body == "infinitary.integration.call"
          or body == "claude_code.tool_result"
          or body == "infinitary.shell.job_end")

service:
  pipelines:
    logs/siem:
      receivers: [otlp]
      processors: [filter/audit-events, batch]
      exporters: [otlphttp/siem]
```

篩選器只把稽核事件留在 SIEM 的管線中，而其他管線仍會收到每筆紀錄。
`claude_code.tool_result` 也帶有 Claude Code 自己的用戶端回報的其他工具；要只保留 shell 指令，請把那一行寫成 `or (body == "claude_code.tool_result" and attributes["tool_name"] == "Bash")`。
請把範例中的位址換成你自己的，並在收集器執行的地方設定 `SIEM_TOKEN`。

### 發現停止回報的電腦 {#notice-a-computer-that-stops-reporting}

每台電腦在 Infinitary 啟動時以及之後每 5 分鐘傳送一次 `infinitary.heartbeat`，帶有 `host.name`、`user.name`、作為 `infinitary.version` 的版本、作為 `infinitary.policy.digest` 的所讀原則摘要，以及作為 `infinitary.policy.on` 的原則關閉的部分。
如果一台電腦的心跳中斷的時間超過你預期它處於睡眠或關機狀態的時長，請發出警示；如果一個摘要和同組其他電腦的不同，也請發出警示，這表示有人更改或移除了原則。

當你的收集器連不上時，Infinitary 會把要傳送的內容保留在這台電腦上，最多 7 天或 100 MB，等收集器回應後再傳送，接著傳送一筆 `error.kind` 為 `report_dropped` 的 `infinitary.error`，計算它不得不捨棄的內容。
`infinitary.report.waiting` 計算正在等待的批次，所以一段空白之後緊接著一陣集中傳送，代表發生了中斷，而不是某台電腦不再回報。
傳送失敗持續一分鐘後，設定 → **用量** 會告訴這個人，回報沒有送達你的收集器。

### 稽核日誌沒有涵蓋的內容 {#what-the-audit-log-leaves-out}

- 指令自己的子程序，例如腳本啟動的內容：日誌只記下大副或船員要求執行的每個指令。
- 這個人接手船員的瀏覽器期間所做的任何事，例如登入某個網站。
- 提示、回覆和任務標題。Claude Code 自己的用戶端照常遵循 `OTEL_LOG_USER_PROMPTS`。
- 受管理設定使用 `policyHelper` 的電腦，以及受管理設定不傳送日誌的電腦。
- 網頁中的框架，以及跳轉到 `about:blank`。
- 在檢查之前就被拒絕的整合呼叫，例如針對不存在的連線的呼叫。
- 任務結束時被停止的背景指令的結束。
- 機密的使用和合併：「機密」會保留自己的使用紀錄。

## Infinitary 就是它自己的執行環境 {#infinitary-is-its-own-harness}

Infinitary 是它的大副和船員執行時所在的執行環境。
它透過其他程式執行模型——Infinitary 內建的 Pi，以及這個人安裝的 Claude Code 和 Antigravity 程式——但不會把船員交給每個程式自己的原則去管。
你在一個地方設定船員的規則，也就是本頁的原則，不論任務在哪個模型或供應商上執行，都遵循同樣的規則。

### 沿用 Claude Code 或 Codex 的原則 {#carry-over-a-claude-code-or-codex-policy}

下面每個控制項都對應它旁邊的 Claude Code 或 Codex 設定，所以現有的原則可以在這裡重新寫一遍。

- **在哪裡設定規則**
  - Infinitary：本頁的原則，形式可以是 Mac 設定描述檔、Windows 群組原則、原則檔案或原則位址。
  - Claude Code：受管理的設定，形式可以是 `managed-settings.json`、裝置管理描述檔、Windows 登錄或伺服器管理的設定。
  - Codex：`requirements.toml` 和受管理的組態。
- **各個位置如何組合**
  - Infinitary：所有位置中最嚴格的值優先，無法讀取的位置算作最嚴格。
  - Claude Code：受管理的層級高於其他所有設定層級。
  - Codex：需求會限制組態可以選擇的內容。
- **允許哪些核准模式**
  - Infinitary：`allowedApprovalModes`。
  - Claude Code：`permissions.disableBypassPermissionsMode` 和 `permissions.disableAutoMode`。
  - Codex：`allowed_approval_policies` 和 `allowed_approvals_reviewers`。
- **船員何時詢問人**
  - Infinitary：**船員操作**，也就是 **完整存取**、**自動審查** 和 **先問過你** 之一；任何敏感或有費用的事都會發一張卡片；每次合併都要由人點按。
  - Claude Code：權限模式（`defaultMode`）和 `ask` 規則。
  - Codex：`approval_policy`。
- **自動審查者的規則**
  - Infinitary：`autoReview`。
  - Claude Code：`autoMode`，使用同樣的四個清單。
  - Codex：Auto-review 的 `guardian_policy_config`。
- **船員執行的每項操作**
  - Infinitary：在每個模型上，每項操作前都有一次檢查，船員自己副本中的讀取和編輯會執行，其餘由核准模式決定。
  - Claude Code：`PreToolUse` 掛鉤和權限規則（`permissions.allow`、`ask` 和 `deny`）。
  - Codex：核准原則和沙盒。
- **檢查每項操作的 Hook**
  - Infinitary：Claude Code 格式的 `hooks`，以及 `allowManagedHooksOnly`，適用於每個模型。
  - Claude Code：受管理設定中的 `hooks` 和 `allowManagedHooksOnly`。
  - Codex：沒有對應的設定。
- **船員可以碰觸什麼**
  - Infinitary：每位船員都在自己的專案副本中工作，Infinitary 沒有自己的沙盒。
  - Claude Code：`sandbox` 和權限規則。
  - Codex：`allowed_permission_profiles` 或 `allowed_sandbox_modes`。
- **可以連到哪些外部工具**
  - Infinitary：整合，每項操作可以一律允許、在一項任務中允許、允許一次，或每次都詢問。
  - Claude Code：`allowedMcpServers` 和 `deniedMcpServers`。
  - Codex：`mcp_servers`。
- **船員的瀏覽器和來自其他裝置的連線**
  - Infinitary：`disableBrowser` 和 `disableRemoteAccess`。
  - Claude Code 和 Codex：沒有對應的設定。
- **執行哪個模型**
  - Infinitary：這個人連結的帳號，以及 Infinitary 在其中挑選的模型。
  - Claude Code：`model` 和 `availableModels`。
  - Codex：`model`。
- **給你公司的用量記錄**
  - Infinitary：受管理設定中的 Claude Code 回報設定會繼續回報，`disableUsageConnection` 會關閉這個人自己的回報。
  - Claude Code：`env` 回報鍵和 `otelHeadersHelper`。
  - Codex：`otel`。

Codex 的需求不會被讀取：Codex 模型透過 Pi 在 Infinitary 中執行，在那裡本頁的原則是唯一的原則。
請在這裡重新寫出現有的 Codex 原則；在你這麼做之前，Codex 模型只遵循本頁的原則。

### Claude Code 和 Antigravity 仍會執行的規則 {#what-claude-code-and-antigravity-still-enforce}

Infinitary 用來執行模型的程式中，有兩個是完整的程式，帶有自己的公司原則，不論 Infinitary 提出什麼要求，它們都會在每個對話中執行這些原則。
在這兩個程式上執行的模型要遵循兩份原則，也就是本頁的原則和它所在程式的原則；透過 Pi 執行的模型只遵循本頁的原則。

- **Claude Code** 在每個對話中都會讀取它的受管理設定：它的 `deny` 和 `ask` 規則、Hook、沙盒、MCP 伺服器清單、自動模式的 `autoMode` 規則，以及它接受的權限模式。
  Infinitary 只會向它要求這些設定允許的模式：允許時使用略過權限，否則使用自動模式，再不然就使用先詢問模式；在先詢問模式下，除了在船員自己副本中的讀取或編輯，每項操作都要等這個人在卡片上同意。
  伺服器管理的設定可能在 Claude Code 啟動後才送達：當它們關閉略過權限時，船員的 Claude Code 會切換到它們允許的模式，船員繼續工作。
  Claude Code 留給人決定的操作，只有在這個人在卡片上同意後才會執行。
  當你的 Claude Code 原則強制使用自動模式時，由 Claude 自己的審查者決定每項操作，你的 `autoReview` 規則會當作它的 `autoMode` 設定傳給它，Infinitary 的審查者不會再被詢問，所以兩次審查永遠不會疊加。
  設定 → **一般** 會指出關閉了略過權限的 Claude Code 原則，並說明 Claude 船員以哪種模式工作。
- **Antigravity** 在這個人的 Google 帳號和 Google 的條款下執行它自己的代理程式迴圈。
  它在每項操作前都會詢問 Infinitary，Infinitary 用與其他所有模型相同的檢查來回覆每一項，在 **自動審查** 下使用自己的審查者。
  Antigravity 自己拒絕的操作仍會被拒絕。

Infinitary 永遠不會放寬任一程式的原則：它不會傳遞任何削弱原則的設定，也絕不會換一種方式執行被拒絕的操作。
