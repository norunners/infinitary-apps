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
title: 在你的组织中管理 Infinitary
description: 面向管理员。通过 Mac 配置描述文件、Windows 组策略或策略文件，在你管理的电脑上关闭船员的浏览器、远程访问、诊断以及个人自己的用量报告，限制船员的浏览器打开的网站和登录的账户，在其他设备操作某台电脑之前先征得许可，限制船员自行处理的范围，在船员的每项操作之前运行你自己的钩子，并把用量、错误和审计日志发送到你自己的收集器。
---

本页面向运行 Infinitary 的电脑的管理员。
你设置的策略会在你管理的电脑上关闭 Infinitary 的部分功能，使用这台电脑的人和它所处理的项目都无法重新开启它们。
这不需要任何账户，也不需要我们的服务器：每台电脑都从只有管理员才能写入的位置读取策略。

## 你可以关闭什么 {#what-you-can-turn-off}

每项设置都是一个开关：`true` 会关闭对应的部分，`false` 或不写这个键则不关闭任何内容。

| 键 | `true` 关闭的内容 |
| --- | --- |
| `disableBrowser` | 船员的浏览器。任何任务都不会在自己的浏览器中打开网页，任务也没有“**浏览器**”标签页。已经打开的浏览器会关闭。 |
| `disableRemoteAccess` | 与其他设备之间的所有连接。手机、平板电脑和其他电脑都无法配对或连接，内置的 Tailscale、通过 SSH 的连接、保存在另一台电脑上的大副副本和手机通知都会停止。只有这台电脑自己的窗口和命令行能连到它的大副。 |
| `disableDiagnostics` | 诊断。Infinitary 不会保留或发送来自这台电脑或与它配对的手机的诊断，并会忘记它的安装 ID 和等待发送的事件。 |
| `disableUsageConnection` | 个人自己的用量报告。无法在设置中添加或编辑报告连接，已保存的连接不再发送任何内容，但仍提供“**移除**”。Claude Code 托管设置中的公司报告设置不属于这种连接，会继续报告。 |

每台电脑读取自己的策略。
任务在这个人的另一台电脑上运行时，会遵循两台电脑的策略中更严格的那一个，所以大副所在电脑上的策略，对它发往别处的工作同样有效。
诊断和用量报告连接只从大副所在的电脑发送，所以 `disableDiagnostics` 和 `disableUsageConnection` 在那台电脑上生效。

不认识某个键的 Infinitary 版本会在设置中列出它，但不会因它关闭任何内容。

## 只允许部分类型的远程连接 {#allow-only-some-kinds-of-remote-connection}

`allowRemoteAccess` 不会关闭所有远程连接，而是列出仍然允许的类型，未列出的每种类型在两个方向上都会关闭。

| 类型 | 允许的内容 |
| --- | --- |
| `phones` | 手机和平板电脑：配对它们、它们的连接、供不在电脑旁的手机使用的内置 Tailscale，以及手机通知。 |
| `computer-windows` | 另一台电脑的窗口控制这里的大副，以及这台电脑的窗口控制另一台电脑的大副。 |
| `work-computers` | 运行工作的其他电脑：通过链接、命令或地址配对它们、查找附近的电脑、内置的 Tailscale、保存在那里的大副副本，以及接手和移动大副。 |
| `this-computer-users` | 这台电脑上运行工作的另一个账户。它通过电脑自己的环回接口连接，所以仅凭这种类型不会向网络开放任何内容。 |

```json
{ "allowRemoteAccess": ["phones", "work-computers"] }
```

空列表不允许任何类型，与 `disableRemoteAccess` 相同。
多个位置都设置了列表时，只有每个位置都列出的类型仍然允许，并且 `disableRemoteAccess` 优先于任何列表。
无法读取的位置不允许任何类型。
某种类型一旦不在列表中，它的连接会立即关闭。

每个示例都带有这个列表：在 Mac 描述文件中，删除 `disableRemoteAccess` 以及列表前后那两行注释；在 Windows 上，启用“**Allow only some kinds of remote access**”，每行填写一种类型；使用文件时，从 `managed-policy.json` 中删除 `disableRemoteAccess`，并把 `remote-access.json` 添加到 `managed-policy.d`。
在 Windows 上，把该策略设为“**已禁用**”，或启用它但不填任何一行，都不会限制任何连接，与“**未配置**”相同；若要不允许任何种类，请启用“**Turn off remote access**”（`disableRemoteAccess`）。

## 在其他设备操作电脑之前先询问那里的人 {#ask-the-person-before-another-device-drives-a-computer}

另一个开关 `requireLocalApproval` 会保持远程访问开启，但会先询问。
在自己的策略把它设为 `true` 的电脑上，在那台电脑前的人同意之前，其他设备都不能在那里操作 Infinitary：

- 另一台电脑上的大副在那里打开船员对话、给它发消息、从那里复制文件，或在那里更新 Infinitary；
- 另一台电脑上的窗口，或手机、平板电脑，操作住在那里的大副。

那个人可以在那台电脑上的 Infinitary 窗口里回答，也可以在带有“**允许**”和“**暂不**”的系统通知中回答；在没有屏幕的电脑上，则在终端中用 `work allow` 和 `work end` 回答。
船员启动的程序无法回答。
许可会写明提出请求的设备，持续 8 小时，除非那个人提前在设置中或用 `work end` 结束它。
更新每次都会询问，并写明那里的版本和将要更新到的版本。
在终端中，`work allow --update` 只允许这一次更新。
电脑等待期间，另一台设备上的任务会显示“**正在等待许可**”，并写明那台电脑。
选择“**暂不**”后，Infinitary 自动安排的任务会换到另一台电脑，你放到那台电脑上的任务会在待办列表中等待，直到你开始它。

## 审批模式和自动审查 {#approval-modes-and-automatic-review}

每个人都会在设置 → “**通用**”中选择“**船员操作**”：船员在没有得到他们同意的情况下能做多少事。
`allowedApprovalModes` 限制他们可以选择的模式，`autoReview` 则把你的组织的规则交给自动审查者。

| 模式 | 在设置中 | 一条命令、一次网络请求，或在船员自己的项目副本之外的编辑 |
| --- | --- | --- |
| `full` | “**完全访问**” | 运行。 |
| `auto` | “**自动审查**” | 审查者允许时运行。 |
| `ask` | “**先询问**” | 只有在这个人对一张指明这项确切操作的卡片表示同意后才运行，且只运行一次。 |

读取文件，以及在船员自己的项目副本中编辑，在每种模式下都会运行。
这个模式适用于船员使用的每个模型，无论由哪个服务商运行。

在没有任何位置设置 `allowedApprovalModes` 时，每种模式都允许，默认为“**完全访问**”。
一旦有位置设置了它，只有每个设置它的位置都列出的模式才保持允许。
如果一个模式都不剩，或者某个位置无法读取，就只允许 `ask`。
策略不允许的模式会显示在设置中，但无法选择；如果船员所选的模式不被允许，就会按比它更严格、离它最近的允许模式运行。

### 审查者的规则 {#the-reviewers-rules}

在“**自动审查**”下，审查者会在每项这样的操作运行前检查它。
它会读取这项操作、任务的目标、这个人自己的话、船员最近的工作以及这些规则，并信任项目自己的远程地址和项目托管处。
即使没有规则，它也会阻止客户或个人数据、机密或登录凭据被发往任何它不信任的地方，也会阻止这个人没有要求的登录、密码、验证码或多重验证步骤。
被阻止的操作只有在这个人在卡片上表示同意后才会运行。
审查失败或耗时超过 20 秒，同样会阻止这项操作。
审查者就是这个人在设置中选择的决策模型；当没有任何决策模型应答时，每项要审查的操作都会等待这个人的同意。

`autoReview` 用通俗的文字添加你的规则，放在 Claude Code 的 `autoMode` 设置所用的四个列表中：

| 列表 | 其中的规则 |
| --- | --- |
| `environment` | 向审查者介绍你的组织，例如它信任的仓库、域名和服务。 |
| `allow` | 指明审查者允许运行的操作。 |
| `soft_deny` | 指明它会阻止的操作，除非有 `allow` 规则或这个人自己的话涵盖它们；这个人的同意仍可以让其中一项运行。 |
| `hard_deny` | 指明它总是阻止的操作；任何同意都无法让其中一项运行。 |

所有位置的规则会合并在一起。
每个列表最多 64 条规则，所有列表加起来最多 16,000 个字符；超出时就不允许使用“**自动审查**”，因为规则永远不会被截断。

## 运行你的组织的钩子 {#run-your-organizations-hooks}

钩子是一条命令，它会在船员的每项操作运行之前或之后检查这项操作，并且可以停止它。
`hooks` 设置你的组织的钩子，格式与 Claude Code 自己的 `hooks` 设置相同，所以你可以直接照搬你的组织已经给 Claude Code 的钩子。
它们会先于每个人自己的钩子运行，在它们涵盖的每项操作上运行，也在船员使用的每个模型上运行，无论这个人是否打开了“**钩子**”。
把 `allowManagedHooksOnly` 设为 `true` 就只保留你的组织的钩子：每个人自己的钩子和其项目中的钩子都不再运行，设置中的“**钩子**”显示“**关闭**”，在这个键被删除之前无法更改。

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

每个事件包含若干钩子组，每组的 `matcher` 指明它在每个模型上涵盖的操作，例如 `Bash` 表示 shell 命令，`Edit|Write` 表示编辑和新文件。
Infinitary 在操作之前的 `PreToolUse` 和操作之后的 `PostToolUse` 运行 `command` 钩子；其他事件或类型的钩子，设置会列为不运行。
钩子的回答方式与 Claude Code 中相同：在操作之前，退出代码 2 或 `deny` 会停止操作，`ask` 会让它等待这个人的许可；在操作之后，退出代码 2 或 `block` 会把它的结果判为失败。
无法启动的钩子，或运行时间超过其 `timeout` 秒数（省略时为 60）的钩子，会停止这项操作，或在操作之后把它的结果判为失败。

请把钩子运行的每个程序安装在绝对路径下、只有管理员可以写入的文件夹中，因为谁能更改这个程序，谁就能决定钩子做什么。
Infinitary 无法按所写内容运行的钩子会停止它涵盖的每项操作，因此出错时绝不会放过任何操作：没有写出绝对路径的程序或脚本、来自项目文件夹的文件、不是正则表达式的 `matcher`，或不在 1 到 600 秒之间的 `timeout`。
Infinitary 不读取 Claude Code 的 `if` 过滤条件，所以带有这种条件的钩子会在其 `matcher` 涵盖的每项操作上运行。

所有位置的钩子会合并在一起，无论有多少个位置列出同一个钩子，它都只运行一次。
无法读取的位置不会添加任何钩子，并会打开 `allowManagedHooksOnly`。
当任务在这个人的另一台电脑上运行时，那台电脑自己的策略中的钩子也会在那里运行。
在 Claude 上，如果 Claude Code 自己的托管设置中也有某个钩子，这个钩子就交给 Claude Code，由它按自己的规则运行一次，与这个人的钩子并列运行，而不是先于它们。

每个示例都带有这两个键：在 Mac 描述文件中，删除它们前后那两行注释；在 Windows 上，启用“**Run your organization's hooks**”，把钩子写成一行 JSON 文本，并启用“**Run only your organization's hooks**”；使用文件时，把 `hooks.json` 添加到 `managed-policy.d`。
请把示例中的命令换成你所安装程序的路径，因为在那里有程序之前，示例钩子会停止每条 shell 命令。

## 只允许部分 MCP 服务器 {#allow-only-some-mcp-servers}

`allowedMcpServers` 列出可以运行的 MCP 服务器，`deniedMcpTools` 列出船员不能在这些服务器上调用的工具，条目形式与 Claude Code 的托管设置相同。
条目用 `serverUrl` 指定服务器，即一个地址，其中 `*` 代表任意一串字符；或用 `serverCommand` 指定，即与运行时完全一致的程序及其参数。
`serverUrl` 会分别比对协议、主机、端口和路径，所以主机中的 `*` 不会延伸到路径，主机的大小写或写出来的默认端口（如 `:443`）也不影响结果。
没有路径的模式涵盖其服务器上的所有路径，没有端口的模式只涵盖该协议的默认端口，所以要匹配任意端口请写 `:*`；没有 `://` 的模式（如 `*`）会与整个地址比对，所以其中的 `*` 会延伸到路径。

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

多个位置都设置了 `allowedMcpServers` 时，只有每个列表都列出的服务器才会运行；空列表不允许任何服务器，无法读取的位置也一样。
任何位置拒绝的工具都会被拒绝。
工具名也可以带 `*`，所以 `delete_*` 会拒绝名称以 `delete_` 开头的每个工具。
Notion、Linear、Atlassian、Slack 和 Google 的服务也通过 MCP 服务器连接，按 `https://mcp.slack.com/mcp`、`https://gmailmcp.googleapis.com/mcp/v1` 这样的地址匹配。
设置了 `allowedMcpServers` 时，会拒绝设置 `PATH` 或加载其他代码的变量（例如 `NODE_OPTIONS`、`LD_PRELOAD` 或 `DYLD_INSERT_LIBRARIES`）的命令，这样列表中的命令只运行它自己的程序。
列表之外的服务器无法添加，之前添加的服务器会停止并显示 **已被你的组织阻止**，它的密钥和登录会保留，直到那个人移除它或你允许它。
列表不允许 Google 的任何服务时，Google 那一行显示 **已被你的组织阻止**，登录会保留；列表只允许其中一部分时，团队对其余服务的操作会被拒绝。
在 Windows 上，把每个条目写成 JSON 文本，每行一个，例如 `{"serverUrl":"https://mcp.notion.com/*"}`。
Infinitary 只读取这些键：Claude Code 托管设置中的 `allowedMcpServers` 和 `deniedMcpServers` 限制的是 Claude Code，而不是 Infinitary。

## 限制船员的浏览器打开的内容 {#limit-what-the-crews-browser-opens}

另有五个键可以在船员的浏览器运行的电脑上限制它，而不必关闭它。
在这个人的另一台电脑上运行的任务，在这些键上也和其他键一样，遵循那台电脑的策略与大副所在电脑的策略中更严格的一方。

| 键 | 作用 |
| --- | --- |
| `browserBlockedUrls` | 一个地址列表，船员的浏览器中的任何页面或框架都不会打开其中的地址。 |
| `browserAllowedUrls` | 页面或框架唯一可以打开的地址列表。两个列表都列出的地址仍会被阻止。 |
| `browserRequestHeaders` | 浏览器向每条规则列出的地址发出的每个请求都会加上的请求头。 |
| `disableBrowserDownloads` | `true` 会让浏览器不保存网站提供的任何文件。 |
| `disableBrowserHttpOverride` | `true` 会移除“**通过 http 打开**”，所以浏览器绝不会通过普通 http 打开公共网站。 |

按 Chrome 的 `URLBlocklist` 策略的写法写每个地址，这样你为 Chrome 维护的列表就能原样粘贴进来：

- `example.com` 涵盖该网站及其下的每个名称，不限协议和路径；
- 带前导点的 `.example.com` 只涵盖 `example.com` 本身；
- `https://*` 涵盖每个 https 地址，`*` 涵盖每个地址；
- `example.com:8443` 只涵盖该端口，`example.com/admin` 涵盖该路径及其下的每个路径。

与 Chrome 一样，`*.example.com` 不匹配任何地址；请改写为 `example.com`。
带查询参数的地址或 `file:` 地址会在设置中列为这个版本不读取的地址，并且不匹配任何地址。

```json
{
  "browserBlockedUrls": ["example.com/admin", "files.example.net"],
  "browserAllowedUrls": ["example.com", "github.com"],
  "disableBrowserDownloads": true
}
```

与 Chrome 的列表一样，列表判断的是浏览器打开的页面和框架：页面从被阻止的地址加载的图片或脚本仍会加载。
多个位置都设置了阻止列表时，其中任何一个列出的每个地址都会被阻止。
多个位置都设置了允许列表时，只有每个位置都列出的地址仍然允许，所以请在每个位置写相同的条目。
允许列表也会让浏览器打不开这台电脑自己的页面，例如开发服务器或任务提供的预览；列出 `localhost` 和 `127.0.0.1` 即可保留它们。
Chrome 常被设置为 `URLBlocklist` 为 `*`、例外写在 `URLAllowlist` 中；而这里阻止列表列出的地址始终被阻止，所以请只把这些例外写在 `browserAllowedUrls` 中，不要把 `*` 写进 `browserBlockedUrls`。
无法读取的位置会关闭船员的浏览器。

### 让登录只限于你组织的账户 {#keep-sign-ins-to-your-organizations-accounts}

当发往某些登录服务的每个请求都带有指明你组织账户的请求头时，这些服务会让浏览器只能使用你组织自己的账户。
`browserRequestHeaders` 中的每条规则都是一个对象，包含它发往的地址（`urls`，写法同上）、请求头的 `name` 和它的 `value`：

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

| 服务 | 请求头和值 | 地址 | 供应商页面 |
| --- | --- | --- | --- |
| Microsoft Entra 租户限制 v2 | `sec-Restrict-Tenant-Access-Policy`：`<tenant ID>:<policy ID>` | `.login.microsoftonline.com`、`.login.microsoft.com`、`.login.windows.net`、`.login.live.com` 以及 Microsoft 列出的其他登录主机 | [设置租户限制 v2](https://learn.microsoft.com/entra/external-id/tenant-restrictions-v2) |
| Microsoft Entra 租户限制 v1 | `Restrict-Access-To-Tenants`：你的租户域名或 ID，用逗号分隔；以及 `Restrict-Access-Context`：你的目录 ID | `.login.microsoftonline.com`、`.login.microsoft.com`、`.login.windows.net` | [限制对租户的访问](https://learn.microsoft.com/entra/identity/enterprise-apps/tenant-restrictions) |
| Google Workspace | `X-GoogApps-Allowed-Domains`：你的域名，用逗号分隔 | `google.com` | [阻止访问个人账户](https://knowledge.workspace.google.com/admin/security/block-access-to-consumer-accounts) |
| Slack | `X-Slack-Allowed-Workspaces-Requester`：你的工作区或组织 ID；以及 `X-Slack-Allowed-Workspaces`：允许的工作区或组织 ID，用逗号分隔 | `slack.com` | [为你的网络批准 Slack 工作区](https://slack.com/help/articles/360024821873) |
| Dropbox | Dropbox 为网络控制提供给你团队的请求头和值 | Dropbox 指定的地址 | [网络控制](https://help.dropbox.com/security/network-control) |

Dropbox 的网络控制属于其商业版套餐，而且 Dropbox 会把请求头单独提供给每个团队，而不是写在它的页面上，所以在写规则之前，请向 Dropbox 索取这两者。
需要两个请求头的服务要写两条地址相同的规则。

来自所有位置的规则会叠加。
当两条规则为同一地址的同一个请求头给出不同的值时，浏览器在该地址什么都不打开，因为发送任何一个值都会放宽另一个，并且设置中会写明该请求头及其地址。
浏览器自己会设置某些请求头，例如 `Host` 和 `Cookie`，写了其中任何一个的规则会让它所在的位置无法读取。

在 Mac 上，把每条规则写成 `<array>` 中的一个 `<dict>`；在文件中，写成上面那样的对象；在 Windows 上，按 Chrome 列表策略的写法，在 `browserRequestHeaders` 子项的每个编号值中写一条规则的 JSON 文本，或写成一个包含整个 JSON 数组的 `REG_SZ`。
阻止列表和允许列表的写法与其他列表相同：在 Mac 上是由 `<string>` 项组成的 `<array>`，在 Windows 上是 `REG_MULTI_SZ` 或由编号值组成的子项。

## 下载示例 {#download-the-samples}

每个示例都把五个开关设为 `true`，只允许“**自动审查**”和“**先询问**”，并在每个审查列表中给出一条示例规则。
删除某个键，或把某个开关设为 `false`，就会让对应的部分保持开启；请把示例规则换成你自己的规则。
每个示例还带有一个你的组织的钩子示例，在你安装它运行的程序之前，它与其余部分分开（[运行你的组织的钩子](#run-your-organizations-hooks)）。

- [Mac 配置描述文件](/policy/infinitary.mobileconfig)（`infinitary.mobileconfig`）
- [Windows 管理模板](/policy/Infinitary.admx)（`Infinitary.admx`）及[其英文语言文件](/policy/en-US/Infinitary.adml)（`en-US/Infinitary.adml`）
- [策略文件](/policy/managed-policy.json)（`managed-policy.json`），以及放在其 `managed-policy.d` 文件夹中的[钩子文件](/policy/managed-policy.d/hooks.json)、[策略地址文件](/policy/managed-policy.d/policy-address.json)和允许手机及其他电脑上工作的[远程访问列表文件](/policy/managed-policy.d/remote-access.json)

## 策略存放的位置 {#where-the-policy-lives}

Infinitary 会读取下面每个存有策略的位置，每次启动时读取一次，位置发生变化后 30 秒内再读取一次，无需重新启动。
这个人主文件夹中的任何内容，以及 Infinitary 自己的数据，都不会被当作策略读取。

| 电脑 | 位置 | 由谁写入 |
| --- | --- | --- |
| Mac | 一个配置描述文件，带有针对 `com.getinfinitary.infinitary` 的设置负载，macOS 会把它保存在 `/Library/Managed Preferences` 中 | 你的设备管理服务，或安装该描述文件的管理员 |
| Windows | `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Infinitary` 和 `HKEY_CURRENT_USER\SOFTWARE\Policies\Infinitary` | 组策略，或任何能导入管理模板或设置注册表值的管理工具 |
| Mac | `/Library/Application Support/Infinitary` 中的 `managed-policy.json` | 管理员 |
| Windows | `C:\ProgramData\Infinitary` 中的 `managed-policy.json` | 管理员 |
| Linux | `/etc/infinitary` 中的 `managed-policy.json` | 管理员 |

除了 `managed-policy.json`，`managed-policy.d` 文件夹中的每个 `.json` 文件也会被读取，所以你可以分几部分添加策略。

### 在 Mac 上 {#on-a-mac}

把 `infinitary.mobileconfig` 作为自定义描述文件上传到你的设备管理服务，并把它分配给你管理的 Mac。
描述文件的设置负载类型为 `com.getinfinitary.infinitary`，其中的键就是上面那些：每个开关是 `<true/>` 或 `<false/>`，`allowedApprovalModes` 是一个 `<array>`，其中每个模式是一个 `<string>`，`autoReview` 是一个 `<dict>`，它的键是列表名称，每个键的值是一个 `<array>`，其中每条规则是一个 `<string>`，`hooks` 是一个 `<dict>`，它的键是事件，每个键的值是一个 `<array>`，其中每个组是一个 `<dict>`。
要在一台 Mac 上试用，请打开该文件，然后在“系统设置”→“**通用**”→“**设备管理**”中用管理员密码批准它。
为某个账户安装的描述文件只对该账户生效。

### 在 Windows 上 {#on-windows}

把 `Infinitary.admx` 复制到 `C:\Windows\PolicyDefinitions`，把 `Infinitary.adml` 复制到 `C:\Windows\PolicyDefinitions\en-US`，或者复制到你所在域的中央存储。
这些策略随后会出现在“**管理模板**”→“**Infinitary**”下，“计算机配置”和“用户配置”中都有。
“**已启用**”会写入值 `1`，关闭对应的部分；“**已禁用**”会写入 `0`，不关闭任何内容。
“**Limit the crew's approval modes**”每行填写一个允许的模式，“**Automatic review rules**”每行填写各列表的一条规则，“**Run your organization's hooks**”按其说明把钩子写成一行 JSON 文本。
如果不用这些模板，也可以在任一策略注册表项下，自己把每个开关设为值为 `1` 的 `REG_DWORD`，把 `allowedApprovalModes` 设为由模式组成的 `REG_MULTI_SZ`，把 `autoReview` 设为一个子项，其中每个列表各有一个以列表命名、由规则组成的 `REG_MULTI_SZ`，并把 `hooks` 设为包含钩子 JSON 文本的 `REG_SZ`。

### 在 Linux 上，或在任何电脑上用文件设置 {#on-linux-or-as-a-file-on-any-computer}

把 `managed-policy.json` 放到对应电脑系统的文件夹中，例如在 Linux 上：

```sh
sudo mkdir -p /etc/infinitary
sudo install -m 644 managed-policy.json /etc/infinitary/managed-policy.json
```

这个文件是一个由上述键组成的 JSON 对象：每个开关的值为 `true` 或 `false`，`allowedApprovalModes` 是由模式组成的数组，`autoReview` 是由四个列表组成的对象，每个列表都是由规则组成的数组，`hooks` 是由事件组成的对象，写法与 Claude Code 的设置相同。
请让这个文件夹及其中的文件只有管理员可以写入，因为任何能删除策略文件的人都能解除它。
在 Windows 上，请自己创建 `C:\ProgramData\Infinitary`，并只给标准用户读取权限，否则任何账户都可能创建这个文件夹，并拥有其中的内容。

## 最严格的值生效 {#the-strictest-value-wins}

当多个位置设置了同一个键时，最严格的值生效：只要有一个位置关闭了某个部分，它就是关闭的。
把某个键设为 `false` 的位置，永远不会重新开启另一个位置关闭的内容，所以解除一项设置的唯一办法，是从每个设置了它的位置删除它。
对于 `allowedApprovalModes`，只有每个设置了这个键的位置都列出的模式才保持允许；`autoReview` 则会合并所有位置的规则，`hooks` 会合并所有位置的钩子。

一个存有策略却无法完整读取的位置，例如不是有效 JSON 的文件，或类型不对的值，会被视为关闭了每个部分，并且只允许“**先询问**”。
设置会指出这个位置，方便你看清要修正哪里。

## 从你自己的地址提供策略 {#serve-the-policy-from-your-own-address}

你可以从自己的 HTTPS 地址提供策略，并用只有你持有的密钥签名，而不必每次都发送新的描述文件或文件。
电脑上的某个位置用三个键指定这个地址：

| 键 | 内容 |
| --- | --- |
| `policyAddress` | 地址，只能是 `https`，其中不含用户名或密码。 |
| `policyKeys` | 一到四个可以为策略签名的 Ed25519 公钥，采用 base64 编码。 |
| `policyRefreshMinutes` | 多久重新读取一次地址，从 15 到 1440 分钟；不写时为 60。 |

每个示例都带有这些键：在 Mac 描述文件中，删除它们前后那两行注释；在 Windows 上，启用“**Read the policy from an address**”；使用文件时，把 `policy-address.json` 添加到 `managed-policy.d`。
在 Windows 上，设为“**已禁用**”或“**未配置**”时不读取任何地址，你设置的其他策略照常生效。
请把示例中的地址和密钥换成你自己的，因为没有人持有示例密钥的私钥部分，它的策略永远不会生效。

### 地址返回什么 {#what-the-address-answers}

这个地址返回一个包含两个 base64 值的 JSON 对象：`policy` 是策略的原始字节，`signature` 是这些字节的 Ed25519 签名。
策略是一个 JSON 对象，包含 `serial`（一个只增不减的整数）、可选的 `expires` 时间，以及上面的任意键：

```json
{ "serial": 1, "expires": "2027-06-30T00:00:00Z", "disableBrowser": true, "disableRemoteAccess": true }
```

用 OpenSSL 3 生成密钥并为策略签名：

```sh
openssl genpkey -algorithm ed25519 -out policy-signing.pem
# The value for policyKeys:
openssl pkey -in policy-signing.pem -pubout -outform DER | base64
# Sign policy.json exactly as served, and write the answer:
openssl pkeyutl -sign -inkey policy-signing.pem -rawin -in policy.json -out policy.sig
printf '{"policy":"%s","signature":"%s"}' "$(base64 < policy.json | tr -d '\n')" "$(base64 < policy.sig | tr -d '\n')" > answer.json
```

在这个地址提供 `answer.json`，并让签名密钥远离你管理的电脑。
固定第二个密钥，就能无缝切换到新密钥。

### 每台电脑如何读取 {#how-each-computer-reads-it}

每台电脑在 Infinitary 启动时读取这个地址，之后每隔 `policyRefreshMinutes` 读取一次，请求中不含任何能指明这台电脑或这个人的信息。
它直接连接，不经过代理，也不跟随重定向。
只有当某个固定的密钥验证了副本的签名、其序列号不低于上次应用的序列号且尚未过期时，它才会应用这个副本；它会保留最后一个有效副本，在地址无法访问时继续生效，直到其 `expires`。
在第一个有效副本到来之前，以及应答签名不对、较旧或已过期时，这个地址都被视为无法读取，也就是关闭了每个部分。

要分阶段推出，请给每组电脑一个指定其各自地址的描述文件或文件。

## 被管理的电脑上会看到什么 {#what-people-see-on-a-managed-computer}

只有在你管理的电脑上，设置 → “**通用**”才会显示“**由你的组织设置**”，你设置的每个键各占一行，并标明它来自哪个位置。
这里的任何内容都无法在应用中更改。
无法读取的位置，以及这个版本不认识的键或值，都会各自占一行。

<img class="picture-dark" src="/pictures/organization-policy-dark.webp" alt="设置的“通用”，“由你的组织设置”位于“重置 Infinitary”和“共享”之间：“任务浏览器”和“来自其他设备的连接”都显示“关闭”，来自配置描述文件。" width="984" height="492" />
<img class="picture-light" src="/pictures/organization-policy-light.webp" alt="设置的“通用”，“由你的组织设置”位于“重置 Infinitary”和“共享”之间：“任务浏览器”和“来自其他设备的连接”都显示“关闭”，来自配置描述文件。" width="984" height="492" />

- 船员的浏览器关闭后，任务没有“**浏览器**”标签页，请求浏览器的船员会被告知你的组织已关闭它。
  之前保留的网站登录仍会列在设置中，并且仍提供“**移除**”。
- 远程访问关闭后，设置 → “**设备**”会说明你的组织已关闭它，并且不提供任何配对方式。
  已配对的设备仍会列出，策略解除后会重新连接，无需再次配对。
  这个人的 iPhone 或 iPad 会把这台电脑显示为无法联系。
- 只允许部分类型的远程连接时，设置 → “**设备**”会列出你的组织允许的类型，并且只提供添加这些类型。
  已配对电脑的类型被排除在外时，它的“**可以控制你的大副**”或“**可以接工作**”开关显示为关闭，并注明原因是你的组织。
- 诊断关闭后，它在设置 → “**通用**”中的那一行会显示“**关闭**”以及设置它的位置，取代开关。
- 用量报告关闭后，它在设置 → “**智能**”中的那一行同样显示“**关闭**”，对于已保存的连接只提供“**移除**”。
- 需要许可时，它的那一行会写明这条规则，并列出每个仍然有效的许可，旁边有“**结束全部许可**”。
- 审批模式受到限制后，设置 → “**通用**”中的“**船员操作**”会列出每种模式，但只让这个人选择允许的模式；如果所选模式不被允许，它会说明船员按哪种模式运行。
  “**由你的组织设置**”会列出允许的模式，以及每个审查列表中有多少条规则。
- 设置了钩子后，设置 → “**通用**”中的“**钩子**”会在“**由你的组织设置**”下以只读方式列出你的组织的钩子，每个都附有它的命令、时间限制、来自哪个位置以及是否运行。
  只允许你的组织的钩子时，“**钩子**”显示“**关闭**”以及设置它的位置，这个人自己的钩子既不能打开也不能更改。

“通用”的其余内容请参阅[设置](/zh-hans/settings/#general)，每个部分发送什么请参阅[哪些内容会离开你的电脑](/zh-hans/what-leaves-your-computer/)。

## 这些开关不涵盖的内容 {#what-the-switches-leave-out}

- 船员的 shell 仍然可以运行打开这个人默认浏览器的命令，例如 Mac 上的 `open` 或 Linux 上的 `xdg-open`。
- 船员的浏览器关闭后，Claude 自己的网页获取和网页搜索工具，以及船员的 shell 运行的任何网络命令，都会继续工作。
- 这个人打开的链接和登录仍会在其默认浏览器中打开。
- iPhone 和 iPad 应用不读取自己的策略：它会把远程访问已关闭的电脑显示为无法联系，但不会提到策略。
- 远程访问关闭后，这台电脑仍会连接你使用的 AI 提供商和项目托管处，也仍会检查更新。

## 把用量、错误和审计日志发送到你的收集器 {#send-usage-errors-and-an-audit-log-to-your-collector}

Infinitary 会向你的组织的 OpenTelemetry 收集器发送在许多电脑上运行它所需的信息：每个 AI 服务商的用量、错误、心跳，以及船员在这个人的项目之外所做操作的审计日志。
它没有为此单独设置的选项：它读取 Claude Code 托管设置中的报告设置，也就是管理员已经用来收集 Claude Code 自身报告的那个文件。
它自己读取这个文件，所以即使一台电脑上没有人使用或登录 Claude Code，这台电脑也会报告。
这个人自己的设置中的任何内容都不能覆盖它，这个人也无法在应用中移除它。

每台电脑读取自己的托管设置，并发送自己的错误、心跳和审计事件。
大副所在的电脑会发送每个任务的用量，包括它在这个人的其他电脑上运行的任务。
设置 → “**通用**”会在“**由你的组织设置**”下列出你的收集器的主机。

### 托管设置文件 {#the-managed-settings-file}

把这个文件放到每个系统上 Claude Code 读取托管设置的位置：

| 电脑 | 位置 |
| --- | --- |
| Mac | `/Library/Application Support/ClaudeCode/managed-settings.json` |
| Windows | `C:\Program Files\ClaudeCode\managed-settings.json` |
| Linux | `/etc/claude-code/managed-settings.json` |

当你的设备管理服务通过 Claude Code 会读取的其他方式下发这些设置时，例如针对 `com.anthropic.claudecode` 的 Mac 配置描述文件或 Windows 注册表，Infinitary 也会读取同样的设置。
下载一个示例作为起点：

- [适用于 Mac 或 Linux 的托管设置](/policy/claude-code/managed-settings.json)（`claude-code/managed-settings.json`）
- [适用于 Windows 的托管设置](/policy/claude-code/windows/managed-settings.json)（`claude-code/windows/managed-settings.json`）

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

| 键 | 作用 |
| --- | --- |
| `CLAUDE_CODE_ENABLE_TELEMETRY` | `1` 开启报告。 |
| `OTEL_METRICS_EXPORTER` | `otlp` 发送用量计数和心跳。 |
| `OTEL_LOGS_EXPORTER` | `otlp` 发送每次 AI 调用的记录、错误和审计日志。不设置它，就不会发送任何错误或审计事件。 |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf`、`http/json` 或 `grpc`。 |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | 你的收集器的地址。每种信号自己的键，例如 `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`，同样可用。 |
| `OTEL_LOG_TOOL_DETAILS` | `1` 会在审计日志中加入完整的地址、命令和集成输入，并在错误中加入错误消息。不写它，就只发送网站和名称。 |
| `OTEL_RESOURCE_ATTRIBUTES` | 你自己的标签，例如团队，会附在每条记录上。 |
| `otelHeadersHelper` | 一个命令，输出你的收集器要求的请求头，例如令牌。 |

Claude Code 自己的客户端会读取同一个文件并发送它自己的报告，所以每个服务商的工作都以相同的名称到达。
使用 `policyHelper` 的托管设置文件不会让 Infinitary 发送任何内容，因为 Infinitary 永远无法知道这个辅助程序的决定。

### 不要把收集器的令牌写进文件 {#keep-the-collectors-token-out-of-the-file}

托管设置文件必须让使用这台电脑的每个账户都能读取，所以写在其中的令牌，例如写在 `OTEL_EXPORTER_OTLP_HEADERS` 中的令牌，每个本地账户都能读到。
请改用 `otelHeadersHelper`：一个输出请求头 JSON 对象的命令，例如 `{"Authorization": "Bearer …"}`。
Infinitary 会像 Claude Code 一样运行它：首次发送时运行一次，之后每 29 分钟再运行一次，所以它可以发放短期有效的令牌。
请让这个命令从只有相应账户才能读取的位置获取令牌，例如你的设备管理服务或这台电脑自己的证书，而不是从每个账户都能读取的文件中获取。
Claude Code 只在 `http/protobuf` 和 `http/json` 下使用这个命令的请求头，所以如果你使用这个命令，请保留示例中的协议。

### 会收到什么 {#what-arrives}

每条记录都带有 `infinitary.computer`（大副所在的电脑为 `home`，运行其任务的电脑为 `work`）、作为 `host.name` 的电脑名称、作为 `user.name` 的 Infinitary 运行所用的账户，以及在有的情况下作为 `user.email` 的这个人的 Claude Code 登录邮箱。

- **用量**：指标 `claude_code.cost.usage` 和 `claude_code.token.usage`，以及每次 AI 调用的一条 `claude_code.api_request` 日志记录，每条都带有其 `provider`，与 Claude Code 为自己命名的方式相同。
- **错误**：大副或船员每个失败的步骤、每个以失败结束的任务，以及 Infinitary 自身进程的每次崩溃，都会产生一条 `infinitary.error` 日志记录，带有 `error.source`、`error.kind`、角色、服务商和模型。
  开启 `OTEL_LOG_TOOL_DETAILS` 后，它会加入错误的 `message`，其中的密钥会被隐藏，并截断到 1,000 个字符。
- **心跳**：每 5 分钟一次的指标 `infinitary.heartbeat`，以及 `infinitary.report.waiting`（见下文“发现停止报告的电脑”）。
- **审计事件**：下面列出的日志记录。

### 审计事件 {#the-audit-events}

每个审计事件都是一条日志记录，其正文就是事件名称，与 Claude Code 自己的事件一样，并带有 `event.name` 和 `event.timestamp`。
每个事件还带有：

| 字段 | 内容 |
| --- | --- |
| `infinitary.audit.id` | 每个事件一个 ID，在它到达的每个收集器上都相同，因此可以丢弃重复项。 |
| `infinitary.task.id`、`infinitary.task.key` | 它所属的任务。 |
| `infinitary.role` | `firstmate` 或 `crewmate`。 |
| `infinitary.harness` | `pi`、`claude` 或 `antigravity`。 |

各事件及其自身的字段，以及 `OTEL_LOG_TOOL_DETAILS` 为每个事件加入的内容：

- `infinitary.browser.page`：船员的浏览器打开或被拒绝打开的每个网页。
  它带有作为 `url.domain` 的网站、`browser.outcome`（`opened` 或 `refused`），被拒绝时还有作为 `browser.refusal` 的原因。
  这个开关会加入作为 `url.full` 的完整地址。
- `infinitary.browser.download`：每次下载，在开始和结束时各一条（`download.phase`）。
  它带有 `url.domain`、`file.size`、`download.outcome`（`completed`、`cancelled`、`interrupted` 或 `not-saved`），已完成的下载在结束时还有作为 `file.hash.sha256` 的文件 SHA-256。
  这个开关会加入 `url.full`，以及作为 `file.name` 的文件名。
- `infinitary.integration.call`：每次集成调用。
  它带有 `integration.kind`、`integration.connection`、`integration.action`、`integration.effect`（`reads`、`changes` 或 `sends`）、`integration.caller`、作为 `integration.approval` 的允许它运行的那次同意，以及 `integration.outcome`（`ran`、`refused`、`unknown` 或 `asked`）。
  这个开关会加入作为 `integration.input` 的调用输入，截断到 2,000 个字符。
- `tool_name` 为 `Bash` 的 `claude_code.tool_result`：大副或船员要求运行的每个 shell 命令，与 Claude Code 发送它自己的命令时相同。
  它带有 `tool_use_id`、`success`、`duration_ms`、以 `bash_command` 记录程序名称的 `tool_parameters`，以及在已知时作为 `infinitary.shell.exit_code` 的退出码。
  这个开关会把完整命令及其说明作为 `full_command` 和 `description` 加入 `tool_parameters`，`tool_input` 中也是如此，并加入作为 `infinitary.shell.folder` 的相对于项目的文件夹；命令截断到 2,000 个字符。
- `infinitary.shell.job_end`：在后台持续运行的命令退出时。
  它带有 `tool_use_id`、`infinitary.shell.job_id`、`infinitary.shell.exit_code`、`success` 和 `duration_ms`。

Infinitary 识别出的密钥、令牌和密码会在任何截断之前被隐藏，地址中的用户名和密码会被删除。
在 Claude 上进行的对话不会发送 Infinitary 的 `claude_code.tool_result`：Claude Code 自己的客户端会根据同一个 `OTEL_LOG_TOOL_DETAILS`，为它的每个命令发送一条。

### 把审计事件转发到你的 SIEM {#forward-audit-events-to-your-siem}

你的收集器可以按名称把审计事件发送到你的 SIEM，把其他所有内容发送到你的可观测性后端。
这个 [OpenTelemetry Collector 示例](/policy/otel-collector.yaml)（`otel-collector.yaml`）适用于收集器的 contrib 发行版，正是这样做的：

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

过滤器只把审计事件保留在 SIEM 的管道中，而其他管道仍会收到每条记录。
`claude_code.tool_result` 还带有 Claude Code 自己的客户端报告的其他工具；要只保留 shell 命令，请把那一行写成 `or (body == "claude_code.tool_result" and attributes["tool_name"] == "Bash")`。
请把示例中的地址换成你自己的，并在收集器运行的地方设置 `SIEM_TOKEN`。

### 发现停止报告的电脑 {#notice-a-computer-that-stops-reporting}

每台电脑在 Infinitary 启动时以及之后每 5 分钟发送一次 `infinitary.heartbeat`，带有 `host.name`、`user.name`、作为 `infinitary.version` 的版本、作为 `infinitary.policy.digest` 的所读策略的摘要，以及作为 `infinitary.policy.on` 的策略关闭的部分。
如果一台电脑的心跳中断的时间超过你预期它处于睡眠或关机状态的时长，请发出警报；如果一个摘要与同组其他电脑的不同，也请发出警报，这说明有人更改或删除了策略。

当无法访问你的收集器时，Infinitary 会把要发送的内容保留在这台电脑上，最多 7 天或 100 MB，等收集器应答后再发送，然后发送一条 `error.kind` 为 `report_dropped` 的 `infinitary.error`，统计它不得不丢弃的内容。
`infinitary.report.waiting` 统计正在等待的批次，所以一段空白之后紧跟着一阵集中发送，意味着发生了中断，而不是某台电脑不再报告。
发送失败持续一分钟后，设置 → “**用量**”会告诉这个人，报告没有送达你的收集器。

### 审计日志不涵盖的内容 {#what-the-audit-log-leaves-out}

- 命令自己的子进程，例如脚本启动的内容：日志只记录大副或船员要求运行的每个命令。
- 这个人接管船员的浏览器期间所做的任何事，例如登录某个网站。
- 提示、回复和任务标题。Claude Code 自己的客户端照常遵循 `OTEL_LOG_USER_PROMPTS`。
- 托管设置使用 `policyHelper` 的电脑，以及托管设置不发送日志的电脑。
- 网页中的框架，以及跳转到 `about:blank`。
- 在检查之前就被拒绝的集成调用，例如针对不存在的连接的调用。
- 任务结束时被停止的后台命令的退出。
- 机密的使用和合并：“机密”会保留自己的使用历史。

## Infinitary 就是它自己的运行环境 {#infinitary-is-its-own-harness}

Infinitary 是它的大副和船员运行所在的运行环境。
它通过其他程序运行模型——Infinitary 内置的 Pi，以及这个人安装的 Claude Code 和 Antigravity 程序——但不会把船员交给每个程序自己的策略去管。
你在一个地方设置船员的规则，也就是本页的策略，无论任务在哪个模型或服务商上运行，都遵循同样的规则。

### 沿用 Claude Code 或 Codex 的策略 {#carry-over-a-claude-code-or-codex-policy}

下面每个控制项都对应它旁边的 Claude Code 或 Codex 设置，所以现有的策略可以在这里重新写一遍。

- **在哪里设置规则**
  - Infinitary：本页的策略，形式可以是 Mac 配置描述文件、Windows 组策略、策略文件或策略地址。
  - Claude Code：托管设置，形式可以是 `managed-settings.json`、设备管理描述文件、Windows 注册表或服务器托管设置。
  - Codex：`requirements.toml` 和托管配置。
- **各个位置如何组合**
  - Infinitary：所有位置中最严格的值生效，无法读取的位置算作最严格。
  - Claude Code：托管层级高于其他所有设置层级。
  - Codex：要求会限制配置可以选择的内容。
- **允许哪些审批模式**
  - Infinitary：`allowedApprovalModes`。
  - Claude Code：`permissions.disableBypassPermissionsMode` 和 `permissions.disableAutoMode`。
  - Codex：`allowed_approval_policies` 和 `allowed_approvals_reviewers`。
- **船员何时询问人**
  - Infinitary：“**船员操作**”，即“**完全访问**”“**自动审查**”和“**先询问**”之一；任何敏感或有费用的事都会发一张卡片；每次合并都要由人点击。
  - Claude Code：权限模式（`defaultMode`）和 `ask` 规则。
  - Codex：`approval_policy`。
- **自动审查者的规则**
  - Infinitary：`autoReview`。
  - Claude Code：`autoMode`，使用同样的四个列表。
  - Codex：Auto-review 的 `guardian_policy_config`。
- **船员执行的每项操作**
  - Infinitary：在每个模型上，每项操作前都有一次检查，船员自己副本中的读取和编辑会运行，其余由审批模式决定。
  - Claude Code：`PreToolUse` 钩子和权限规则（`permissions.allow`、`ask` 和 `deny`）。
  - Codex：审批策略和沙盒。
- **检查每项操作的钩子**
  - Infinitary：Claude Code 格式的 `hooks`，以及 `allowManagedHooksOnly`，适用于每个模型。
  - Claude Code：托管设置中的 `hooks` 和 `allowManagedHooksOnly`。
  - Codex：没有对应的设置。
- **船员可以触及什么**
  - Infinitary：每个船员都在自己的项目副本中工作，Infinitary 没有自己的沙盒。
  - Claude Code：`sandbox` 和权限规则。
  - Codex：`allowed_permission_profiles` 或 `allowed_sandbox_modes`。
- **可以连接哪些外部工具**
  - Infinitary：集成，每项操作可以始终允许、在一个任务中允许、允许一次，或每次都询问。
  - Claude Code：`allowedMcpServers` 和 `deniedMcpServers`。
  - Codex：`mcp_servers`。
- **船员的浏览器和来自其他设备的连接**
  - Infinitary：`disableBrowser` 和 `disableRemoteAccess`。
  - Claude Code 和 Codex：没有对应的设置。
- **运行哪个模型**
  - Infinitary：这个人连接的账户，以及 Infinitary 在其中挑选的模型。
  - Claude Code：`model` 和 `availableModels`。
  - Codex：`model`。
- **给你公司的用量记录**
  - Infinitary：托管设置中的 Claude Code 报告设置会继续报告，`disableUsageConnection` 会关闭这个人自己的报告。
  - Claude Code：`env` 报告键和 `otelHeadersHelper`。
  - Codex：`otel`。

Codex 的要求不会被读取：Codex 模型通过 Pi 在 Infinitary 中运行，在那里本页的策略是唯一的策略。
请在这里重新写出现有的 Codex 策略；在你这样做之前，Codex 模型只遵循本页的策略。

### Claude Code 和 Antigravity 仍会执行的规则 {#what-claude-code-and-antigravity-still-enforce}

Infinitary 用来运行模型的程序中，有两个是完整的程序，带有自己的公司策略，无论 Infinitary 提出什么要求，它们都会在每个会话中执行这些策略。
在这两个程序上运行的模型要遵循两份策略，即本页的策略和它所在程序的策略；通过 Pi 运行的模型只遵循本页的策略。

- **Claude Code** 在每个会话中都会读取它的托管设置：它的 `deny` 和 `ask` 规则、钩子、沙盒、MCP 服务器列表、自动模式的 `autoMode` 规则，以及它接受的权限模式。
  Infinitary 只会向它请求这些设置允许的模式：允许时使用权限绕过，否则使用自动模式，再否则使用先询问模式；在先询问模式下，除了在船员自己副本中的读取或编辑，每项操作都要等这个人在卡片上同意。
  服务器托管设置可能在 Claude Code 启动后才送达：当它们关闭权限绕过时，船员的 Claude Code 会切换到它们允许的模式，船员继续工作。
  Claude Code 留给人决定的操作，只有在这个人在卡片上同意后才会运行。
  当你的 Claude Code 策略强制使用自动模式时，由 Claude 自己的审查者决定每项操作，你的 `autoReview` 规则会作为它的 `autoMode` 设置传给它，Infinitary 的审查者不会再被询问，所以两次审查永远不会叠加。
  设置 → “**通用**”会指出关闭了权限绕过的 Claude Code 策略，并说明 Claude 船员以哪种模式工作。
- **Antigravity** 在这个人的 Google 账户和 Google 的条款下运行它自己的智能体循环。
  它在每项操作前都会询问 Infinitary，Infinitary 用与其他所有模型相同的检查来答复每一项，在“**自动审查**”下使用自己的审查者。
  Antigravity 自己拒绝的操作仍会被拒绝。

Infinitary 永远不会放宽任一程序的策略：它不会传递任何削弱策略的设置，也绝不会换一种方式运行被拒绝的操作。
