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
title: 組織で Infinitary を管理する
description: 管理者向け。管理するコンピューターで、乗組員のブラウザ、リモートアクセス、診断、各自の使用量レポートを、Mac のプロファイル、Windows のグループ ポリシー、またはポリシーファイルでオフにし、乗組員のブラウザが開くサイトとサインインするアカウントを制限し、ほかのデバイスがコンピューターを操作する前に許可を求め、乗組員が自分だけで行える範囲を制限し、乗組員の各操作の前に自分のフックを実行し、使用量、エラー、監査ログを自分のコレクターに送ります。
---

このページは、Infinitary が動くコンピューターの管理者向けです。
設定したポリシーは、管理するコンピューターで Infinitary の一部をオフにし、そのコンピューターを使う人も、そこで作業するプロジェクトも、それをオンに戻せません。
そのために必要なアカウントや私たちのサーバーはありません。各コンピューターは、管理者だけが書き込める場所からポリシーを読み取ります。

## オフにできるもの {#what-you-can-turn-off}

各設定はスイッチです。`true` はその部分をオフにし、`false` または省略した場合は何もオフにしません。

| キー | `true` でオフになるもの |
| --- | --- |
| `disableBrowser` | 乗組員のブラウザ。どのタスクも自分のブラウザで Web ページを開かず、タスクに **ブラウザ** タブはありません。すでに開いているブラウザは閉じます。 |
| `disableRemoteAccess` | ほかのデバイスとのすべての接続。スマートフォン、タブレット、ほかのコンピューターはペアリングも接続もできず、内蔵の Tailscale、SSH での接続、別のコンピューターに置いた一等航海士のコピー、スマートフォンへの通知も止まります。一等航海士に届くのは、このコンピューター自身のウインドウとコマンドラインだけです。 |
| `disableDiagnostics` | 診断。Infinitary はこのコンピューターからも、ペアリングしたスマートフォンからも診断を保存も送信もせず、インストール ID と送信待ちのイベントを消去します。 |
| `disableUsageConnection` | その人自身の使用量レポート。設定でレポート接続を追加も編集もできず、保存済みの接続は何も送りませんが、**削除** は引き続き表示されます。Claude Code の管理対象設定にある会社のレポート設定はこの接続ではなく、引き続き報告します。 |

各コンピューターは自分のポリシーを読み取ります。
タスクがその人の別のコンピューターで実行されるときは、2 台のコンピューターのポリシーのうち厳しいほうに従うので、一等航海士がいるコンピューターのポリシーは、そこからほかへ送る作業にも適用されます。
診断と使用量レポートの接続は一等航海士がいるコンピューターからだけ送るので、`disableDiagnostics` と `disableUsageConnection` はそのコンピューターに適用されます。

キーを知らないバージョンの Infinitary は、そのキーを設定に一覧表示し、それについては何もオフにしません。

## 一部の種類のリモート接続だけを許可する {#allow-only-some-kinds-of-remote-connection}

すべてのリモート接続をオフにする代わりに、`allowRemoteAccess` は許可したままにする種類を一覧にします。
一覧にない種類は、どちらの方向にも閉じられます。

| 種類 | 許可されるもの |
| --- | --- |
| `phones` | スマートフォンとタブレット。ペアリング、その接続、コンピューターから離れたスマートフォンのための内蔵の Tailscale、スマートフォンへの通知です。 |
| `computer-windows` | ほかのコンピューターのウインドウからこの一等航海士を操作すること、およびこのコンピューターのウインドウからほかのコンピューターの一等航海士を操作すること。 |
| `work-computers` | 作業を実行するほかのコンピューター。リンク、コマンド、アドレスによるペアリング、近くのコンピューターの検出、内蔵の Tailscale、そこに置いた一等航海士のコピー、一等航海士の引き継ぎと移動です。 |
| `this-computer-users` | このコンピューター上で作業を実行する別のアカウント。コンピューター自身のループバックで接続するので、この種類だけではネットワークに何も開きません。 |

```json
{ "allowRemoteAccess": ["phones", "work-computers"] }
```

空の一覧はどの種類も許可せず、`disableRemoteAccess` と同じになります。
複数の場所が一覧を設定したときは、すべての場所が挙げている種類だけが許可されたままになり、`disableRemoteAccess` はどの一覧よりも優先されます。
読み取れない場所は、どの種類も許可しません。
一覧から外れた種類の接続は、すぐに閉じます。

各サンプルにこの一覧が含まれています。Mac のプロファイルでは、`disableRemoteAccess` と、一覧を囲むコメントの 2 行を削除します。Windows では **Allow only some kinds of remote access**（一部の種類のリモートアクセスだけを許可する）を有効にし、1 行に 1 つずつ種類を入力します。ファイルの場合は `managed-policy.json` から `disableRemoteAccess` を削除し、`remote-access.json` を `managed-policy.d` に追加します。
Windows では、このポリシーを **無効** にしても、行を入れずに有効にしても、**未構成** と同じく何も制限しません。どの種類も許可しないには、**Turn off remote access**（`disableRemoteAccess`）を有効にします。

## ほかのデバイスがコンピューターを操作する前に本人に確認する {#ask-the-person-before-another-device-drives-a-computer}

スイッチがもう 1 つあります。`requireLocalApproval` は、リモートアクセスをオンのままにして、先に確認します。
自身のポリシーでこれを `true` にしたコンピューターでは、そのコンピューターの前にいる人が許可するまで、ほかのデバイスはそこで次のように Infinitary を操作できません。

- 別のコンピューターの一等航海士が、そこで乗組員の会話を開く、メッセージを送る、そこからファイルをコピーする、またはそこで Infinitary をアップデートする。
- 別のコンピューターのウインドウ、またはスマートフォンやタブレットが、そこにいる一等航海士を操作する。

本人は、そのコンピューターの Infinitary のウインドウ、**許可** と **今はしない** のあるシステム通知、または画面のないコンピューターではターミナルの `work allow` と `work end` で答えます。
乗組員が起動したプログラムは答えられません。
許可には求めたデバイスの名前が示され、本人が設定または `work end` で先に終了しない限り 8 時間続きます。
アップデートは毎回確認し、そこにあるバージョンとアップデート後のバージョンを示します。
ターミナルでは、`work allow --update` でその1回のアップデートだけを許可します。
コンピューターが待っている間、もう一方のデバイスのタスクには、そのコンピューターの名前とともに **許可待ち** と表示されます。
**今はしない** の後、Infinitary が自動で配置したタスクは別のコンピューターに移り、あなたがそのコンピューターに置いたタスクは、あなたが開始するまでバックログで待ちます。

## 承認モードと自動レビュー {#approval-modes-and-automatic-review}

各自が設定 → **一般** で **乗組員の操作** を選びます。乗組員がその人の承認なしにどこまで行うかです。
`allowedApprovalModes` は選べるモードを制限し、`autoReview` は自動レビューのレビュー担当に組織のルールを渡します。

| モード | 設定での表示 | コマンド、Web リクエスト、または乗組員自身のプロジェクトのコピー外での編集 |
| --- | --- | --- |
| `full` | **フルアクセス** | 実行されます。 |
| `auto` | **自動レビュー** | レビュー担当が許可したときに実行されます。 |
| `ask` | **先に確認** | その操作そのものを示すカードでその人が承認した後にだけ、1 回実行されます。 |

ファイルの読み取りと、乗組員自身のプロジェクトのコピー内での編集は、どのモードでも実行されます。
モードは、乗組員が使うすべてのモデルに、どのプロバイダーが動かしていても適用されます。

どの場所も `allowedApprovalModes` を設定していない間は、すべてのモードが許可され、**フルアクセス** が既定です。
いずれかの場所が設定すると、モードが許可されたままになるのは、それを設定しているすべての場所がそのモードを挙げている場合だけです。
残るモードがない場合、またはある場所を読み取れない場合は、`ask` だけが許可されます。
ポリシーが許可しないモードは設定に表示されますが選べず、選んだモードが許可されていない乗組員は、許可されたモードのうち、より厳しく最も近いモードで動きます。

### レビュー担当のルール {#the-reviewers-rules}

**自動レビュー** では、レビュー担当がそうした操作を一つずつ、実行前に確認します。
レビュー担当は、操作、タスクの目的、その人自身の言葉、乗組員の最近の作業、ルールを読み、プロジェクト自身に登録された送り先と、プロジェクトの保管先のホストを信頼します。
ルールがなくても、顧客や個人のデータ、シークレット、認証情報が信頼していない送り先へ出ていくことと、その人が頼んでいないサインイン、パスワード、コード、多要素認証の手順は止めます。
止められた操作は、カードでその人が承認した後にだけ実行されます。
失敗したレビューや、20 秒より長くかかったレビューも、その操作を止めます。
レビュー担当はその人が設定で選んだ判断用モデルで、どれも応答しないときは、レビューの対象になるすべての操作がその人の承認を待ちます。

`autoReview` は、平易な言葉で書いたあなたのルールを、Claude Code の `autoMode` 設定と同じ 4 つのリストに追加します。

| リスト | そのルール |
| --- | --- |
| `environment` | 信頼するリポジトリ、ドメイン、サービスなど、組織についてレビュー担当に伝えます。 |
| `allow` | レビュー担当が実行を許す操作を挙げます。 |
| `soft_deny` | `allow` のルールかその人自身の言葉が当てはまらない限り止める操作を挙げます。その人が承認すれば実行できます。 |
| `hard_deny` | 常に止める操作を挙げます。承認しても実行されません。 |

すべての場所のルールが結合されます。
各リストは最大 64 個のルール、すべてのリストを合わせて最大 16,000 文字までで、それを超えると、ルールが途中で切られることはないため、**自動レビュー** は許可されません。

## 組織のフックを実行する {#run-your-organizations-hooks}

フックは、乗組員が行う各操作を、実行の前または後に確認し、止めることができるコマンドです。
`hooks` は組織のフックを設定します。形は Claude Code 自身の `hooks` 設定と同じなので、組織がすでに Claude Code に設定しているフックを写せます。
組織のフックは、各自のフックより先に、対象となるすべての操作で、乗組員が使うどのモデルでも実行されます。本人が **フック** をオンにしているかどうかは問いません。
`allowManagedHooksOnly` を `true` にすると、組織のフックだけが残ります。各自のフックとそのプロジェクトのフックは実行されなくなり、設定の **フック** は **オフ** と表示され、このキーがなくなるまで変更できません。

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

各イベントにはフックのグループが入り、各グループの `matcher` が、どのモデルでも対象とする操作を指定します。たとえば、シェルコマンドには `Bash`、編集と新しいファイルには `Edit|Write` を使います。
Infinitary は、操作の前の `PreToolUse` と、操作の後の `PostToolUse` で `command` フックを実行します。ほかのイベントや種類のフックは、設定に実行されないものとして表示されます。
フックは Claude Code と同じように答えます。操作の前では、終了コード 2 または `deny` で操作を止め、`ask` で本人の許可まで保留します。操作の後では、終了コード 2 または `block` でその結果を失敗にします。
起動できないフックや、秒単位の `timeout`（省略時は 60）を超えて動くフックは、操作を止めるか、操作の後ならその結果を失敗にします。

フックが実行するプログラムは、管理者だけが書き込めるフォルダーに、絶対パスでインストールしてください。プログラムを変更できる人が、フックの動作を決められるからです。
Infinitary が書かれたとおりに実行できないフックは、対象となるすべての操作を止めるので、間違いがあっても操作が素通りすることはありません。たとえば、絶対パスなしで指定したプログラムやスクリプト、プロジェクトのフォルダー内のファイル、正規表現になっていない `matcher`、1 から 600 秒の範囲外の `timeout` です。
Infinitary は Claude Code の `if` フィルターを読まないため、これを持つフックは、`matcher` が対象とするすべての操作で実行されます。

すべての場所のフックは結合され、いくつの場所が同じフックを挙げても、各フックは 1 回だけ実行されます。
読み取れない場所はフックを追加せず、`allowManagedHooksOnly` をオンにします。
タスクがその人のほかのコンピューターで動くときは、そのコンピューター自身のポリシーのフックもそこで実行されます。
Claude では、Claude Code 自身の管理対象設定にもあるフックは Claude Code に任され、Claude Code が自身のルールで 1 回実行します。その場合、本人のフックより先ではなく、並んで実行されます。

各サンプルに両方のキーが含まれています。Mac のプロファイルでは、それらを囲むコメントの 2 行を削除します。Windows では **Run your organization's hooks**（組織のフックを実行する）を有効にしてフックを 1 行の JSON テキストとして入力し、**Run only your organization's hooks**（組織のフックだけを実行する）も有効にします。ファイルの場合は `hooks.json` を `managed-policy.d` に追加します。
サンプルのコマンドは、インストールしたプログラムのパスに置き換えてください。そこにプログラムが置かれるまで、サンプルのフックはすべてのシェルコマンドを止めます。

## 一部の MCP サーバーだけを許可する {#allow-only-some-mcp-servers}

`allowedMcpServers` は実行してよい MCP サーバーを、`deniedMcpTools` はそのサーバーで乗組員が呼び出せないツールを、Claude Code の管理設定と同じエントリーの形で並べます。
エントリーはサーバーを `serverUrl`（`*` が任意の文字列を表すアドレス）か、`serverCommand`（実行されるとおりのプログラムと引数）で指定します。
`serverUrl` はスキーム、ホスト、ポート、パスを別々に照合するため、ホストの `*` がパスにまで及ぶことはなく、ホストの大文字小文字や `:443` のように書いた既定のポートは結果を変えません。
パスのないパターンはそのサーバー上のすべてのパスに、ポートのないパターンはスキームの既定のポートだけに当てはまるため、任意のポートには `:*` と書きます。`*` のように `://` のないパターンはアドレス全体と照合され、その `*` はパスにまで及びます。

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

複数の場所が `allowedMcpServers` を設定したときは、すべての一覧に含まれるサーバーだけが実行されます。空の一覧はどのサーバーも許可せず、読み取れない場所も同じです。
どこかの場所が拒否したツールは拒否されます。
ツール名にも `*` を使えるので、`delete_*` は名前が `delete_` で始まるすべてのツールを拒否します。
Notion、Linear、Atlassian、Slack、Google のサービスも MCP サーバーを通じて接続し、`https://mcp.slack.com/mcp` や `https://gmailmcp.googleapis.com/mcp/v1` のようなアドレスで照合されます。
`allowedMcpServers` が設定されている間は、`PATH` や、ほかのコードを読み込む変数（`NODE_OPTIONS`、`LD_PRELOAD`、`DYLD_INSERT_LIBRARIES` など）を設定するコマンドは拒否されます。これにより、一覧にあるコマンドはそのプログラム自身だけを実行します。
一覧にないサーバーは追加できず、以前に追加したサーバーは停止して **組織がブロック中** と表示されます。キーとサインインは、本人が削除するかあなたが許可するまで保持されます。
一覧が Google のサービスをどれも許可しないとき、Google の行は **組織がブロック中** と表示され、サインインは保持されます。一部を許可している間は、それ以外のサービスへのクルーの操作が拒否されます。
Windows では、各エントリーを JSON テキストとして 1 行ずつ書きます（例: `{"serverUrl":"https://mcp.notion.com/*"}`）。
Infinitary が読むのはこれらのキーだけです。Claude Code の管理設定にある `allowedMcpServers` と `deniedMcpServers` は Claude Code を制限するもので、Infinitary は制限しません。

## 乗組員のブラウザが開くものを制限する {#limit-what-the-crews-browser-opens}

さらに 5 つのキーで、乗組員のブラウザをオフにせずに、それが動くコンピューターで制限できます。
その人の別のコンピューターで動くタスクは、ほかのキーと同じく、これらのキーについても、そのコンピューターのポリシーと一等航海士がいるコンピューターのポリシーのうち厳しい方に従います。

| キー | 働き |
| --- | --- |
| `browserBlockedUrls` | 乗組員のブラウザのどのページもフレームも開かないアドレスの一覧。 |
| `browserAllowedUrls` | ページやフレームが開けるアドレスだけを挙げた一覧。両方の一覧に挙がっているアドレスはブロックされたままです。 |
| `browserRequestHeaders` | 各ルールが挙げるアドレスへのすべてのリクエストに、ブラウザが追加するヘッダー。 |
| `disableBrowserDownloads` | `true` にすると、Web サイトが提供するファイルをブラウザは一切保存しません。 |
| `disableBrowserHttpOverride` | `true` にすると **http で開く** がなくなり、ブラウザは公開の Web サイトを素の http で開くことがありません。 |

Chrome 用に管理している一覧をそのまま貼り付けられるよう、各アドレスは Chrome の `URLBlocklist` ポリシーと同じように書きます。

- `example.com` は、そのサイトとその下のすべての名前を、どのスキームとパスでも対象にします。
- `.example.com` のように先頭にドットを付けると、`example.com` そのものだけが対象です。
- `https://*` はすべての https アドレスを、`*` はすべてのアドレスを対象にします。
- `example.com:8443` はそのポートだけを、`example.com/admin` はそのパスとその下のすべてのパスを対象にします。

`*.example.com` は Chrome と同じく何にも一致しないので、代わりに `example.com` と書きます。
クエリ付きのアドレスや `file:` アドレスは、このバージョンが読み取らないものとして設定に一覧表示され、何にも一致しません。

```json
{
  "browserBlockedUrls": ["example.com/admin", "files.example.net"],
  "browserAllowedUrls": ["example.com", "github.com"],
  "disableBrowserDownloads": true
}
```

一覧は Chrome の一覧と同じく、ブラウザが開くページとフレームを判定します。ブロックされたアドレスからページが読み込む画像やスクリプトは、そのまま読み込まれます。
複数の場所がブロック一覧を設定したときは、いずれかの場所が挙げたアドレスはすべてブロックされます。
複数の場所が許可一覧を設定したときは、すべての場所が挙げているアドレスだけが許可されたままになるので、それぞれに同じ項目を書きます。
許可一覧があると、開発サーバーやタスクが提供するプレビューなど、このコンピューター自身のページもブラウザで開けなくなります。それらを開けるようにするには、`localhost` と `127.0.0.1` を挙げます。
Chrome は `*` の `URLBlocklist` と `URLAllowlist` の例外で設定されることがよくあります。ここではブロック一覧が挙げたアドレスはブロックされたままなので、その例外は `browserAllowedUrls` だけに書き、`browserBlockedUrls` には `*` を入れません。
読み取れない場所があると、乗組員のブラウザはオフになります。

### サインインを組織のアカウントに限る {#keep-sign-ins-to-your-organizations-accounts}

いくつかのサインインサービスは、そこへのすべてのリクエストに組織のアカウントを指定するヘッダーが付いていると、ブラウザをその組織自身のアカウントに限定します。
`browserRequestHeaders` の各ルールは、送り先のアドレス（`urls`、書き方は上と同じ）、ヘッダーの `name`、その `value` を持つオブジェクトです。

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

| サービス | ヘッダーと値 | アドレス | ベンダーのページ |
| --- | --- | --- | --- |
| Microsoft Entra テナント制限 v2 | `sec-Restrict-Tenant-Access-Policy`: `<tenant ID>:<policy ID>` | `.login.microsoftonline.com`、`.login.microsoft.com`、`.login.windows.net`、`.login.live.com`、および Microsoft が挙げるそのほかのサインインホスト | [テナント制限 v2 を設定する](https://learn.microsoft.com/entra/external-id/tenant-restrictions-v2) |
| Microsoft Entra テナント制限 v1 | `Restrict-Access-To-Tenants`: テナントのドメインまたは ID をコンマ区切りで、および `Restrict-Access-Context`: ディレクトリ ID | `.login.microsoftonline.com`、`.login.microsoft.com`、`.login.windows.net` | [テナントへのアクセスを制限する](https://learn.microsoft.com/entra/identity/enterprise-apps/tenant-restrictions) |
| Google Workspace | `X-GoogApps-Allowed-Domains`: ドメインをコンマ区切りで | `google.com` | [個人アカウントへのアクセスをブロックする](https://knowledge.workspace.google.com/admin/security/block-access-to-consumer-accounts) |
| Slack | `X-Slack-Allowed-Workspaces-Requester`: ワークスペースまたは組織の ID、および `X-Slack-Allowed-Workspaces`: 許可するワークスペースまたは組織の ID をコンマ区切りで | `slack.com` | [ネットワークで使う Slack ワークスペースを承認する](https://slack.com/help/articles/360024821873) |
| Dropbox | Dropbox がネットワーク制御のためにチームに渡すヘッダーと値 | Dropbox が指定するアドレス | [ネットワーク制御](https://help.dropbox.com/security/network-control) |

Dropbox のネットワーク制御はビジネス向けプランの機能で、Dropbox はヘッダーをページに載せずにチームごとに渡すので、ルールを書く前に両方を Dropbox に問い合わせてください。
ヘッダーが 2 つ必要なサービスには、同じアドレスでルールを 2 つ書きます。

すべての場所のルールが合算されます。
2 つのルールが同じアドレスで 1 つのヘッダーに異なる値を与えると、どちらの値を送ってももう一方を緩めることになるので、ブラウザはそのアドレスで何も開かず、設定にそのヘッダーとアドレスが表示されます。
`Host` や `Cookie` など一部のヘッダーはブラウザ自身が設定するので、そのどれかを指定したルールがあると、その場所は読み取れなくなります。

Mac では各ルールを `<array>` の中の `<dict>` として、ファイルでは上のオブジェクトとして、Windows では Chrome のリストポリシーと同じく `browserRequestHeaders` サブキーの番号付きの値それぞれに 1 つのルールの JSON テキストとして、または JSON 配列全体を収めた 1 つの `REG_SZ` として書きます。
ブロック一覧と許可一覧はほかの一覧と同じく、Mac では `<string>` 項目の `<array>` として、Windows では `REG_MULTI_SZ` か番号付きの値を持つサブキーとして書きます。

## サンプルをダウンロードする {#download-the-samples}

各サンプルは 5 つのスイッチをすべて `true` にし、**自動レビュー** と **先に確認** だけを許可し、各レビューリストに例のルールを 1 つずつ入れています。
その部分をオンのままにするにはキーを削除するかスイッチを `false` にし、例のルールは自分のルールに置き換えてください。
各サンプルには組織のフックの例も入っていますが、それが実行するプログラムをインストールするまでは、ほかの部分と切り離されています（[組織のフックを実行する](#run-your-organizations-hooks)）。

- [Mac の構成プロファイル](/policy/infinitary.mobileconfig)（`infinitary.mobileconfig`）
- [Windows の管理用テンプレート](/policy/Infinitary.admx)（`Infinitary.admx`）と[その英語の言語ファイル](/policy/en-US/Infinitary.adml)（`en-US/Infinitary.adml`）
- [ポリシーファイル](/policy/managed-policy.json)（`managed-policy.json`）と、その `managed-policy.d` フォルダー用の[フックのファイル](/policy/managed-policy.d/hooks.json)、[ポリシーのアドレスのファイル](/policy/managed-policy.d/policy-address.json)、およびスマートフォンとほかのコンピューターでの作業を許可する[リモートアクセスの一覧のファイル](/policy/managed-policy.d/remote-access.json)

## ポリシーの置き場所 {#where-the-policy-lives}

Infinitary は、以下のうちポリシーがある場所をすべて、起動のたびに、また変更から 30 秒以内に、再起動なしで読み取ります。
その人のホームフォルダーや Infinitary 自身のデータにあるものが、ポリシーとして読まれることはありません。

| コンピューター | 場所 | 書き込む人 |
| --- | --- | --- |
| Mac | `com.getinfinitary.infinitary` の設定ペイロードを持つ構成プロファイル。macOS が `/Library/Managed Preferences` に保管します | デバイス管理サービス、またはプロファイルをインストールする管理者 |
| Windows | `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Infinitary` と `HKEY_CURRENT_USER\SOFTWARE\Policies\Infinitary` | グループ ポリシー、または管理用テンプレートを取り込むかレジストリ値を設定する管理ツール |
| Mac | `/Library/Application Support/Infinitary` の `managed-policy.json` | 管理者 |
| Windows | `C:\ProgramData\Infinitary` の `managed-policy.json` | 管理者 |
| Linux | `/etc/infinitary` の `managed-policy.json` | 管理者 |

`managed-policy.json` と同じ場所にある `managed-policy.d` フォルダー内の `.json` ファイルもすべて読み取るので、ポリシーを分割して追加できます。

### Mac の場合 {#on-a-mac}

`infinitary.mobileconfig` をカスタムプロファイルとしてデバイス管理サービスにアップロードし、管理する Mac に割り当てます。
プロファイルの設定ペイロードのタイプは `com.getinfinitary.infinitary` で、キーは上記のもの、各スイッチは `<true/>` か `<false/>`、`allowedApprovalModes` はモードの `<string>` からなる `<array>`、`autoReview` はリスト名をキーとする `<dict>` で、その値はそれぞれルールの `<string>` からなる `<array>`、`hooks` はイベントをキーとする `<dict>` で、その値はそれぞれグループの `<dict>` からなる `<array>` です。
1 台の Mac で試すには、ファイルを開き、システム設定 → **一般** → **デバイス管理** で管理者のパスワードを入力して承認します。
1 つのアカウントにインストールしたプロファイルは、そのアカウントにだけ適用されます。

### Windows の場合 {#on-windows}

`Infinitary.admx` を `C:\Windows\PolicyDefinitions` に、`Infinitary.adml` を `C:\Windows\PolicyDefinitions\en-US` にコピーするか、ドメインのセントラル ストアにコピーします。
するとポリシーが、コンピューターの構成とユーザーの構成の両方で **管理用テンプレート** → **Infinitary** の下に表示されます。
**有効** は値 `1` を書き込み、その部分をオフにします。**無効** は `0` を書き込み、何もオフにしません。
**Limit the crew's approval modes**（乗組員の承認モードを制限する）には許可するモードを 1 行に 1 つ、**Automatic review rules**（自動レビューのルール）には各リストのルールを 1 行に 1 つ、**Run your organization's hooks**（組織のフックを実行する）にはその説明にあるとおりフックを 1 行の JSON テキストとして入力します。
テンプレートを使わない場合は、どちらかのポリシーキーの下に、各スイッチを値 `1` の `REG_DWORD` として、`allowedApprovalModes` をモードの `REG_MULTI_SZ` として、`autoReview` を、リストごとにリスト名を付けたルールの `REG_MULTI_SZ` を 1 つずつ持つサブキーとして、`hooks` をフックの JSON テキストを入れた `REG_SZ` として、自分で設定します。

### Linux の場合、または任意のコンピューターでファイルとして置く場合 {#on-linux-or-as-a-file-on-any-computer}

`managed-policy.json` を、コンピューターのシステムに応じたフォルダーに置きます。たとえば Linux では次のとおりです。

```sh
sudo mkdir -p /etc/infinitary
sudo install -m 644 managed-policy.json /etc/infinitary/managed-policy.json
```

ファイルは上記のキーからなる JSON オブジェクトで、各スイッチは `true` か `false`、`allowedApprovalModes` はモードの配列、`autoReview` は 4 つのリストからなるオブジェクトで、各リストはルールの配列、`hooks` は Claude Code の設定と同じ書き方のイベントのオブジェクトです。
ポリシーファイルを削除できる人はそのポリシーを解除できるので、フォルダーとそのファイルは管理者だけが書き込めるようにしてください。
Windows では `C:\ProgramData\Infinitary` を自分で作成し、標準ユーザーには読み取りだけを許可してください。そうしないと、どのアカウントでもそのフォルダーを作成し、中身を所有できてしまいます。

## 最も厳しい値が優先される {#the-strictest-value-wins}

複数の場所が同じキーを設定している場合は、最も厳しい値が優先されます。いずれかの場所がオフにすれば、その部分はオフです。
キーを `false` にした場所が、別の場所がオフにしたものをオンに戻すことはないので、設定を解除するには、それを設定しているすべての場所から削除するしかありません。
`allowedApprovalModes` では、そのキーを設定しているすべての場所が挙げるモードだけが許可されたままになり、`autoReview` はすべての場所のルールを、`hooks` はすべての場所のフックを結合します。

ポリシーがあるのに全体を読み取れない場所、たとえば正しい JSON ではないファイルや型の違う値は、すべての部分をオフにし、**先に確認** だけを許可したものとして扱われます。
設定にその場所が表示されるので、どこを直せばよいかがわかります。

## 自分のアドレスからポリシーを配信する {#serve-the-policy-from-your-own-address}

そのたびに新しいプロファイルやファイルを配る代わりに、自分だけが持つ鍵で署名したポリシーを、自分の HTTPS アドレスから配信できます。
コンピューター上の場所で、3 つのキーを使ってアドレスを指定します。

| キー | 内容 |
| --- | --- |
| `policyAddress` | アドレス。`https` のみで、ユーザー名やパスワードは含めません。 |
| `policyKeys` | ポリシーに署名できる Ed25519 公開鍵を、base64 で 1〜4 個。 |
| `policyRefreshMinutes` | アドレスを読み直す間隔。15〜1440 分で、省略すると 60 分です。 |

各サンプルにこれらが含まれています。Mac のプロファイルでは、それらを囲むコメントの 2 行を削除します。Windows では **Read the policy from an address**（アドレスからポリシーを読み取る）を有効にします。ファイルの場合は `policy-address.json` を `managed-policy.d` に追加します。
Windows で **無効** または **未構成** にすると、アドレスは読み取られず、設定したほかのポリシーはそのまま適用されます。
サンプルの鍵の秘密鍵は誰も持っておらず、そのポリシーが適用されることはないので、サンプルのアドレスと鍵は自分のものに置き換えてください。

### アドレスが返すもの {#what-the-address-answers}

アドレスは、base64 の 2 つの値からなる JSON オブジェクトを返します。`policy` はポリシーのバイト列そのもの、`signature` はそのバイト列の Ed25519 署名です。
ポリシーは、決して減らない整数 `serial`、省略できる日時 `expires`、そして上記の任意のキーを含む JSON オブジェクトです。

```json
{ "serial": 1, "expires": "2027-06-30T00:00:00Z", "disableBrowser": true, "disableRemoteAccess": true }
```

OpenSSL 3 で鍵を作り、ポリシーに署名するには次のようにします。

```sh
openssl genpkey -algorithm ed25519 -out policy-signing.pem
# The value for policyKeys:
openssl pkey -in policy-signing.pem -pubout -outform DER | base64
# Sign policy.json exactly as served, and write the answer:
openssl pkeyutl -sign -inkey policy-signing.pem -rawin -in policy.json -out policy.sig
printf '{"policy":"%s","signature":"%s"}' "$(base64 < policy.json | tr -d '\n')" "$(base64 < policy.sig | tr -d '\n')" > answer.json
```

`answer.json` をそのアドレスで配信し、署名用の鍵は管理するコンピューターに置かないでください。
2 つ目の鍵を固定しておけば、途切れることなく新しい鍵に移行できます。

### 各コンピューターの読み取り方 {#how-each-computer-reads-it}

各コンピューターは、Infinitary の起動時と、その後 `policyRefreshMinutes` ごとにアドレスを読み取ります。リクエストには、コンピューターや人を特定するものは何も含まれません。
プロキシを使わずに直接接続し、リダイレクトはたどりません。
コピーを適用するのは、固定した鍵で署名を検証でき、シリアルが最後に適用したものより小さくなく、有効期限が切れていない場合だけです。最後の正しいコピーは保持され、アドレスに届かない間も `expires` まで適用され続けます。
最初の正しいコピーを得るまでと、応答の署名が正しくない、古い、または期限切れの場合は、アドレスは読み取れないものとして扱われ、すべての部分がオフになります。

段階的に展開するには、コンピューターのグループごとに、それぞれのアドレスを指定したプロファイルやファイルを配布します。

## 管理対象のコンピューターで表示されるもの {#what-people-see-on-a-managed-computer}

設定 → **一般** には、管理対象のコンピューターでだけ **組織による設定** が表示され、設定した各キーとその出どころが 1 行ずつ並びます。
そこにあるものはアプリでは変更できません。
読み取れない場所や、このバージョンが知らないキーや値は、それぞれ専用の行に表示されます。

<img class="picture-dark" src="/pictures/organization-policy-dark.webp" alt="設定の一般で、Infinitary をリセットと共有の間に組織による設定がある画面。タスクのブラウザーとほかのデバイスからの接続はどちらもオフで、出どころは構成プロファイルです。" width="984" height="492" />
<img class="picture-light" src="/pictures/organization-policy-light.webp" alt="設定の一般で、Infinitary をリセットと共有の間に組織による設定がある画面。タスクのブラウザーとほかのデバイスからの接続はどちらもオフで、出どころは構成プロファイルです。" width="984" height="492" />

- 乗組員のブラウザがオフのときは、タスクに **ブラウザ** タブがなく、ブラウザを求めた乗組員には組織がオフにしたことが伝えられます。
  以前から保存されている Web サイトのサインインは設定に表示されたままで、**削除** も引き続き使えます。
- リモートアクセスがオフのときは、設定 → **デバイス** に組織がオフにしたことが表示され、ペアリングする方法は表示されません。
  ペアリング済みのデバイスは一覧に残り、ポリシーが解除されると、ペアリングし直さずに再接続します。
  その人の iPhone や iPad では、このコンピューターは連絡がつかないと表示されます。
- 一部の種類のリモート接続だけが許可されているときは、設定 → **デバイス** に組織が許可している種類が表示され、追加できるのはその種類だけになります。
  ペアリング済みのコンピューターの **一等航海士を操作できる** や **作業を引き受けられる** のスイッチは、その種類が外されているとオフと表示され、理由として組織が示されます。
- 診断がオフのときは、設定 → **一般** のその行に、スイッチの代わりに **オフ** と、それを設定した場所が表示されます。
- 使用量レポートがオフのときは、設定 → **インテリジェンス** のその行に同じように **オフ** と表示され、保存済みの接続には **削除** だけが表示されます。
- 許可が必須のときは、その行にルールが表示され、有効な許可がそれぞれ一覧になり、横に **すべての許可を終了** が表示されます。
- 承認モードが制限されているときは、設定 → **一般** の **乗組員の操作** にすべてのモードが表示されますが、選べるのは許可されたモードだけで、選んだモードが許可されていない場合は、乗組員がどのモードで動くかが表示されます。
  **組織による設定** には、許可されたモードと、各レビューリストにあるルールの数が表示されます。
- フックが設定されているときは、設定 → **一般** の **フック** の **組織による設定** に、組織のフックが読み取り専用で一覧表示され、それぞれのコマンド、制限時間、設定元の場所、実行されるかどうかが示されます。
  組織のフックだけが許可されているときは、**フック** に **オフ** と、それを設定した場所が表示され、本人のフックはオンにすることも変更することもできません。

一般のそのほかの項目は[設定](/ja/settings/#general)を、各部分が送るものは[コンピューターから送られるもの](/ja/what-leaves-your-computer/)を参照してください。

## スイッチの対象外のもの {#what-the-switches-leave-out}

- 乗組員のシェルは、Mac の `open` や Linux の `xdg-open` など、その人の既定のブラウザを開くコマンドを引き続き実行できます。
- Claude 自身の Web 取得ツールと Web 検索ツール、乗組員のシェルが実行するネットワークコマンドは、乗組員のブラウザがオフでも動作します。
- その人が開くリンクやサインインは、引き続きその人の既定のブラウザで開きます。
- iPhone と iPad のアプリは独自のポリシーを読み取りません。リモートアクセスがオフのコンピューターは、ポリシーには触れずに、連絡がつかないと表示します。
- リモートアクセスがオフでも、コンピューターは使用中の AI プロバイダーやプロジェクトのホストに引き続き接続し、アップデートも引き続き確認します。

## 使用量、エラー、監査ログをコレクターに送る {#send-usage-errors-and-an-audit-log-to-your-collector}

Infinitary は、多くのコンピューターで運用するために必要なものを、組織の OpenTelemetry コレクターに送ります。すべての AI プロバイダーの使用量、エラー、ハートビート、そしてその人のプロジェクトの外で乗組員が行ったことの監査ログです。
このための独自の設定はありません。Claude Code の管理設定にあるレポートの設定を読み取ります。これは、管理者が Claude Code 自身のレポートを集めるためにすでに使っているファイルです。
Infinitary はこのファイルを自分で読み取るため、だれも Claude Code を使っていない、またはサインインしていないコンピューターもレポートを送ります。
その人自身の設定でこれを上書きすることはできず、アプリで取り除くこともできません。

各コンピューターは自分の管理設定を読み取り、自分のエラー、ハートビート、監査イベントを送ります。
一等航海士がいるコンピューターは、その人のほかのコンピューターで実行するタスクも含め、すべてのタスクの使用量を送ります。
設定 → **一般** の **組織による設定** に、コレクターのホストが表示されます。

### 管理設定ファイル {#the-managed-settings-file}

各システムで Claude Code が管理設定を読み取る場所にファイルを置きます。

| コンピューター | 場所 |
| --- | --- |
| Mac | `/Library/Application Support/ClaudeCode/managed-settings.json` |
| Windows | `C:\Program Files\ClaudeCode\managed-settings.json` |
| Linux | `/etc/claude-code/managed-settings.json` |

デバイス管理サービスが、`com.anthropic.claudecode` 用の Mac のプロファイルや Windows のレジストリなど、Claude Code が読み取る別の方法で同じ設定を配布した場合も、Infinitary はそれを読み取ります。
まずはサンプルをダウンロードしてください。

- [Mac または Linux 用の管理設定](/policy/claude-code/managed-settings.json)（`claude-code/managed-settings.json`）
- [Windows 用の管理設定](/policy/claude-code/windows/managed-settings.json)（`claude-code/windows/managed-settings.json`）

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

| キー | 働き |
| --- | --- |
| `CLAUDE_CODE_ENABLE_TELEMETRY` | `1` でレポートをオンにします。 |
| `OTEL_METRICS_EXPORTER` | `otlp` で使用量のカウントとハートビートを送ります。 |
| `OTEL_LOGS_EXPORTER` | `otlp` で AI の呼び出しごとの記録、エラー、監査ログを送ります。これがないと、エラーも監査イベントも送られません。 |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf`、`http/json`、`grpc` のいずれか。 |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | コレクターのアドレス。`OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` のような、シグナルごとのキーも使えます。 |
| `OTEL_LOG_TOOL_DETAILS` | `1` で、監査ログに完全なアドレス、コマンド、連携への入力を、エラーにエラーメッセージを加えます。省くと、サイトと名前だけを送ります。 |
| `OTEL_RESOURCE_ATTRIBUTES` | チームなど、すべての記録に付ける独自のラベル。 |
| `otelHeadersHelper` | トークンなど、コレクターが求めるヘッダーを出力するコマンド。 |

Claude Code 自身のクライアントも同じファイルを読み取って自分のレポートを送るため、どのプロバイダーの作業も同じ名前で届きます。
`policyHelper` を使う管理設定ファイルでは、Infinitary からは何も送られません。そのヘルパーが何を決めたかを Infinitary が知ることはないためです。

### コレクターのトークンをファイルに書かない {#keep-the-collectors-token-out-of-the-file}

管理設定ファイルは、そのコンピューターを使うすべてのアカウントから読み取れる必要があるため、`OTEL_EXPORTER_OTLP_HEADERS` などに書いたトークンは、すべてのローカルアカウントから読み取れてしまいます。
代わりに `otelHeadersHelper` を使ってください。これは `{"Authorization": "Bearer …"}` のような、ヘッダーの JSON オブジェクトを出力するコマンドです。
Infinitary は Claude Code と同じように、最初に送るときと、その後 29 分ごとにこれを実行するため、有効期間の短いトークンを渡せます。
コマンドには、すべてのアカウントが読み取れるファイルからではなく、デバイス管理サービスやコンピューター自身の証明書など、正しいアカウントだけが読み取れる場所からトークンを取得させてください。
Claude Code がコマンドのヘッダーを使うのは `http/protobuf` と `http/json` のときだけなので、コマンドを使う場合はサンプルのプロトコルのままにしてください。

### 届くもの {#what-arrives}

すべての記録には、`infinitary.computer`（一等航海士がいるコンピューターは `home`、そのタスクを実行するコンピューターは `work`）、`host.name` としてコンピューターの名前、`user.name` として Infinitary を実行しているアカウント、そしてある場合は `user.email` としてその人の Claude Code のサインインのメールアドレスが付きます。

- **使用量**：メトリクス `claude_code.cost.usage` と `claude_code.token.usage`、そして AI の呼び出しごとの `claude_code.api_request` ログ記録。どれにも、Claude Code が自身の記録に付けるのと同じように `provider` が付きます。
- **エラー**：一等航海士や乗組員の失敗した各ステップ、失敗で終わった各タスク、Infinitary 自身のプロセスの各クラッシュについての `infinitary.error` ログ記録。`error.source`、`error.kind`、役割、プロバイダー、モデルが付きます。
  `OTEL_LOG_TOOL_DETAILS` がオンのときは、キーを隠し 1,000 文字で切った、エラーの `message` が加わります。
- **ハートビート**：5 分ごとのメトリクス `infinitary.heartbeat` と、`infinitary.report.waiting`（後述の「レポートが途絶えたコンピューターに気づく」を参照）。
- **監査イベント**：後述の名前のログ記録。

### 監査イベント {#the-audit-events}

各監査イベントは、Claude Code 自身のイベントと同じように、本文がその名前であるログ記録で、`event.name` と `event.timestamp` が付きます。
さらに、それぞれに次のものが付きます。

| フィールド | 内容 |
| --- | --- |
| `infinitary.audit.id` | イベントごとに 1 つの ID。届くどのコレクターでも同じなので、重複を捨てられます。 |
| `infinitary.task.id`、`infinitary.task.key` | そのイベントが属するタスク。 |
| `infinitary.role` | `firstmate` または `crewmate`。 |
| `infinitary.harness` | `pi`、`claude`、`antigravity` のいずれか。 |

イベントとそれぞれのフィールド、そして `OTEL_LOG_TOOL_DETAILS` がそれぞれに加えるものは次のとおりです。

- `infinitary.browser.page`：乗組員のブラウザが開いた、または拒否された各ページ。
  `url.domain` としてサイト、`browser.outcome`（`opened` または `refused`）、拒否の場合は `browser.refusal` として理由が付きます。
  このスイッチで、`url.full` として完全なアドレスが加わります。
- `infinitary.browser.download`：各ダウンロード。開始時と終了時に 1 回ずつ送られます（`download.phase`）。
  `url.domain`、`file.size`、`download.outcome`（`completed`、`cancelled`、`interrupted`、`not-saved` のいずれか）、完了したダウンロードの終了時には `file.hash.sha256` としてファイルの SHA-256 が付きます。
  このスイッチで、`url.full` と、`file.name` としてファイル名が加わります。
- `infinitary.integration.call`：各連携の呼び出し。
  `integration.kind`、`integration.connection`、`integration.action`、`integration.effect`（`reads`、`changes`、`sends` のいずれか）、`integration.caller`、`integration.approval` として実行を許可した承認、`integration.outcome`（`ran`、`refused`、`unknown`、`asked` のいずれか）が付きます。
  このスイッチで、`integration.input` として 2,000 文字で切った呼び出しの入力が加わります。
- `tool_name` が `Bash` の `claude_code.tool_result`：一等航海士や乗組員が求めた各シェルコマンド。Claude Code が自身のコマンドを送るのと同じ形です。
  `tool_use_id`、`success`、`duration_ms`、`bash_command` としてプログラム名を含む `tool_parameters`、わかる場合は `infinitary.shell.exit_code` として終了コードが付きます。
  このスイッチで、`tool_parameters` に `full_command` と `description` として完全なコマンドとその説明が（`tool_input` にも同じものが）、`infinitary.shell.folder` としてプロジェクトからの相対フォルダーが加わります。コマンドは 2,000 文字で切ります。
- `infinitary.shell.job_end`：バックグラウンドで実行し続けたコマンドが終了したとき。
  `tool_use_id`、`infinitary.shell.job_id`、`infinitary.shell.exit_code`、`success`、`duration_ms` が付きます。

Infinitary が認識したキー、トークン、パスワードは、切る前に隠され、アドレスのユーザー名とパスワードは取り除かれます。
Claude で動くタスクは、Infinitary の `claude_code.tool_result` を送りません。同じ `OTEL_LOG_TOOL_DETAILS` に従って、Claude Code 自身のクライアントが自分の各コマンドについて送ります。

### 監査イベントを SIEM に転送する {#forward-audit-events-to-your-siem}

コレクターは、監査イベントを名前で選んで SIEM に送り、それ以外をすべてオブザーバビリティのバックエンドに送れます。
コレクターの contrib ディストリビューション向けの、この [OpenTelemetry Collector の例](/policy/otel-collector.yaml)（`otel-collector.yaml`）がそれを行います。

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

フィルターは SIEM のパイプラインに監査イベントだけを残し、ほかのパイプラインには引き続きすべての記録が届きます。
`claude_code.tool_result` には Claude Code 自身のクライアントが報告するほかのツールも含まれます。シェルコマンドだけを残すには、その行を `or (body == "claude_code.tool_result" and attributes["tool_name"] == "Bash")` と書いてください。
例のアドレスを自分のものに置き換え、コレクターを実行する場所で `SIEM_TOKEN` を設定してください。

### レポートが途絶えたコンピューターに気づく {#notice-a-computer-that-stops-reporting}

各コンピューターは、Infinitary の起動時とその後 5 分ごとに `infinitary.heartbeat` を送ります。これには `host.name`、`user.name`、`infinitary.version` としてバージョン、`infinitary.policy.digest` として読み取ったポリシーのダイジェスト、`infinitary.policy.on` としてポリシーがオフにした部分が付きます。
コンピューターがスリープや電源オフで止まっていると考えられるよりも長くハートビートが途絶えたコンピューターと、ダイジェストが同じグループのほかと異なるコンピューターに、アラートを設定してください。後者は、だれかがポリシーを変更または削除したことを示します。

コレクターに接続できないとき、Infinitary は送るはずのものを最大 7 日間または 100 MB までコンピューターに保持し、コレクターが応答したら送ります。その後、捨てざるをえなかったものの数を示す、`error.kind` が `report_dropped` の `infinitary.error` を送ります。
`infinitary.report.waiting` は待機中のバッチを数えるため、途切れの後にまとまって届いた場合は、コンピューターが静かになったのではなく、障害があったことを意味します。
送信の失敗が 1 分続くと、設定 → **使用量** で、レポートがコレクターに届いていないことがその人に伝えられます。

### 監査ログの対象外のもの {#what-the-audit-log-leaves-out}

- スクリプトが起動するものなど、コマンド自身の子プロセス。ログには、一等航海士や乗組員が求めた各コマンドが記録されます。
- その人が乗組員のブラウザを操作している間に行うこと（サイトへのサインインなど）。
- プロンプト、応答、タスクのタイトル。Claude Code 自身のクライアントは、通常どおり `OTEL_LOG_USER_PROMPTS` に従います。
- 管理設定で `policyHelper` を使うコンピューターと、管理設定でログを送らないコンピューター。
- ページ内のフレームと、`about:blank` への移動。
- 存在しない接続に対するものなど、確認される前に拒否された連携の呼び出し。
- タスクの終了時に止められたバックグラウンドのコマンドの終了。
- シークレットの使用とマージ。シークレットは使用の履歴を独自に保持します。

## Infinitary は独自のハーネスです {#infinitary-is-its-own-harness}

Infinitary は、一等航海士と乗組員が動くハーネスです。
Infinitary はほかのプログラム（Infinitary 内の Pi と、その人がインストールした Claude Code と Antigravity のプログラム）を通してモデルを動かしますが、乗組員を各プログラム自身のポリシーに任せることはありません。
乗組員のルールは 1 か所、このページのポリシーで設定し、タスクがどのモデルやプロバイダーで動いても同じルールが適用されます。

### Claude Code や Codex のポリシーを移す {#carry-over-a-claude-code-or-codex-policy}

以下の各項目は、並べて示した Claude Code や Codex の設定に相当するので、既存のポリシーをここで書き直せます。

- **ルールを設定する場所**
  - Infinitary：このページのポリシーで、Mac の構成プロファイル、Windows のグループ ポリシー、ポリシーファイル、またはポリシーのアドレスとして設定します。
  - Claude Code：管理対象設定で、`managed-settings.json`、デバイス管理のプロファイル、Windows のレジストリ、またはサーバーで管理する設定として設定します。
  - Codex：`requirements.toml` と管理対象の構成。
- **場所の組み合わせ方**
  - Infinitary：すべての場所のうち最も厳しい値が優先され、読み取れない場所は最も厳しいものとして扱われます。
  - Claude Code：管理対象の階層が、ほかのすべての設定の階層より優先されます。
  - Codex：requirements が、構成で選べるものを制限します。
- **許可する承認モード**
  - Infinitary：`allowedApprovalModes`。
  - Claude Code：`permissions.disableBypassPermissionsMode` と `permissions.disableAutoMode`。
  - Codex：`allowed_approval_policies` と `allowed_approvals_reviewers`。
- **乗組員が人に尋ねるとき**
  - Infinitary：**フルアクセス**、**自動レビュー**、**先に確認** のいずれかを選ぶ **乗組員の操作**、慎重を要することや費用のかかることへのカード、そしてすべてのマージに必要なその人のクリック。
  - Claude Code：権限モード（`defaultMode`）と `ask` ルール。
  - Codex：`approval_policy`。
- **自動レビューのレビュー担当のルール**
  - Infinitary：`autoReview`。
  - Claude Code：同じ 4 つのリストを持つ `autoMode`。
  - Codex：Auto-review の `guardian_policy_config`。
- **乗組員が行う各操作**
  - Infinitary：すべてのモデルで操作のたびに先に行う 1 つのチェックで、乗組員自身のコピー内での読み取りと編集は実行され、それ以外は承認モードが決めます。
  - Claude Code：`PreToolUse` フックと権限ルール（`permissions.allow`、`ask`、`deny`）。
  - Codex：承認ポリシーとサンドボックス。
- **各操作を確認するフック**
  - Infinitary：Claude Code の形の `hooks` と `allowManagedHooksOnly`。どのモデルにも適用されます。
  - Claude Code：管理対象設定の `hooks` と `allowManagedHooksOnly`。
  - Codex：相当するものはありません。
- **乗組員が触れられる範囲**
  - Infinitary：各乗組員はプロジェクトの自分専用のコピーで作業し、Infinitary 自体にはサンドボックスがありません。
  - Claude Code：`sandbox` と権限ルール。
  - Codex：`allowed_permission_profiles` または `allowed_sandbox_modes`。
- **接続する外部ツール**
  - Infinitary：連携で、各操作を常に、1 つのタスクで、または 1 回だけ許可するか、毎回確認します。
  - Claude Code：`allowedMcpServers` と `deniedMcpServers`。
  - Codex：`mcp_servers`。
- **乗組員のブラウザとほかのデバイスからの接続**
  - Infinitary：`disableBrowser` と `disableRemoteAccess`。
  - Claude Code と Codex：相当するものはありません。
- **動かすモデル**
  - Infinitary：その人が接続するアカウントと、その中から Infinitary が選ぶモデル。
  - Claude Code：`model` と `availableModels`。
  - Codex：`model`。
- **会社向けの使用量の記録**
  - Infinitary：管理対象設定にある Claude Code のレポート設定は引き続き報告し、`disableUsageConnection` はその人自身のレポートをオフにします。
  - Claude Code：`env` のレポート用キーと `otelHeadersHelper`。
  - Codex：`otel`。

Codex の requirements は読み取られません。Codex のモデルは Pi を通して Infinitary の中で動き、そこではこのページのポリシーだけが適用されるからです。
既存の Codex のポリシーはここで書き直してください。書き直すまで、Codex のモデルはこのページのポリシーだけに従います。

### Claude Code と Antigravity が引き続き適用するもの {#what-claude-code-and-antigravity-still-enforce}

Infinitary がモデルを動かすプログラムのうち 2 つは、独自の会社向けポリシーを持つ完全なプログラムで、Infinitary が何を求めても、すべての会話の中でそのポリシーを適用します。
どちらかで動くモデルは、このページのポリシーとそのプログラムのポリシーの 2 つに従い、Pi を通るモデルは、このページのポリシーだけに従います。

- **Claude Code** は、すべての会話で管理対象設定を読み取ります。対象は、`deny` と `ask` のルール、フック、サンドボックス、MCP サーバーのリスト、オートモードの `autoMode` ルール、受け付ける権限モードです。
  Infinitary は、それらの設定が許可するモードだけを求めます。許可されていれば権限のバイパス、なければオートモード、それもなければ先に確認するモードで、このモードでは、読み取りと乗組員自身のコピー内での編集を除くすべての操作が、カードでのその人の承認を待ちます。
  サーバーで管理する設定は、Claude Code の起動後に届くことがあります。その設定が権限のバイパスをオフにすると、乗組員の Claude Code はその設定が許可するモードに切り替わり、乗組員は作業を続けます。
  Claude Code が人の判断を待つ操作は、カードでその人が承認した後にだけ実行されます。
  Claude Code のポリシーがオートモードを強制している場合は、Claude 自身のレビュー担当が各操作を判断し、`autoReview` のルールはその `autoMode` 設定として渡され、Infinitary のレビュー担当には重ねて尋ねないので、2 つのレビューが重なることはありません。
  設定 → **一般** には、権限のバイパスをオフにする Claude Code のポリシーが表示され、Claude の乗組員がどのモードで作業するかが示されます。
- **Antigravity** は、その人の Google アカウントと Google の規約のもとで、独自のエージェントループを動かします。
  すべての操作の前に Infinitary に確認し、Infinitary はそれぞれに、ほかのすべてのモデルと同じチェックで、**自動レビュー** では自身のレビュー担当を使って答えます。
  Antigravity が自分で拒否した操作は、拒否されたままです。

Infinitary はどちらのプログラムのポリシーも緩めません。ポリシーを弱める設定は渡さず、拒否された操作を別の方法で実行することもありません。
