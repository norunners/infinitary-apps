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
title: 조직에서 Infinitary 관리하기
description: 관리자용. 관리하는 컴퓨터에서 선원들의 브라우저, 원격 접근, 진단, 각 사람의 사용량 보고를 Mac 프로파일, Windows 그룹 정책 또는 정책 파일로 끄고, 선원들의 브라우저가 여는 사이트와 로그인하는 계정을 제한하고, 다른 기기가 컴퓨터를 조작하기 전에 허용을 받도록 하고, 선원들이 스스로 하는 범위를 제한하고, 선원들의 각 동작 전에 자체 훅을 실행하고, 사용량, 오류, 감사 로그를 자체 컬렉터로 보내요.
---

이 페이지는 Infinitary가 실행되는 컴퓨터의 관리자를 위한 거예요.
설정한 정책은 관리하는 컴퓨터에서 Infinitary의 일부를 끄고, 그 컴퓨터를 쓰는 사람도, 그 컴퓨터에서 작업하는 프로젝트도 다시 켤 수 없어요.
이를 위해 계정이나 저희 서버는 필요 없어요. 각 컴퓨터는 관리자만 쓸 수 있는 곳에서 정책을 읽어요.

## 끌 수 있는 것 {#what-you-can-turn-off}

각 설정은 스위치예요. `true`는 해당 부분을 끄고, `false`이거나 설정하지 않으면 아무것도 끄지 않아요.

| 키 | `true`가 끄는 것 |
| --- | --- |
| `disableBrowser` | 선원들의 브라우저. 어떤 작업도 자체 브라우저로 웹 페이지를 열지 않고, 작업에 **브라우저** 탭이 없어요. 이미 열린 브라우저는 닫혀요. |
| `disableRemoteAccess` | 다른 기기와 주고받는 모든 연결. 휴대폰, 태블릿, 다른 컴퓨터는 페어링하거나 연결할 수 없고, 내장 Tailscale, SSH 연결, 다른 컴퓨터에 둔 일등항해사의 사본, 휴대폰 알림이 멈춰요. 이 컴퓨터 자체의 창과 명령줄만 일등항해사에게 닿아요. |
| `disableDiagnostics` | 진단. Infinitary는 이 컴퓨터와 페어링된 휴대폰에서 진단을 보관하지도 보내지도 않고, 설치 ID와 전송을 기다리는 이벤트를 잊어요. |
| `disableUsageConnection` | 그 사람이 직접 설정하는 사용량 보고. 설정에서 보고 연결을 추가하거나 편집할 수 없고, 이미 저장된 연결은 아무것도 보내지 않지만, **제거**는 계속 제공돼요. Claude Code 관리형 설정에 있는 회사의 보고 설정은 이 연결이 아니며 계속 보고해요. |

각 컴퓨터는 자기 정책을 읽어요.
작업이 그 사람의 다른 컴퓨터에서 실행되면 두 컴퓨터의 정책 중 더 엄격한 쪽을 따르므로, 일등항해사가 있는 컴퓨터의 정책은 거기서 다른 곳으로 보내는 작업에도 적용돼요.
진단과 사용량 보고 연결은 일등항해사가 있는 컴퓨터에서만 보내므로, `disableDiagnostics`와 `disableUsageConnection`은 그 컴퓨터에 적용돼요.

키를 모르는 버전의 Infinitary는 그 키를 설정에 표시하고, 그 키에 대해서는 아무것도 끄지 않아요.

## 일부 종류의 원격 연결만 허용하기 {#allow-only-some-kinds-of-remote-connection}

모든 원격 연결을 끄는 대신, `allowRemoteAccess`는 계속 허용할 종류를 나열하고, 빠진 종류는 양방향 모두 닫혀요.

| 종류 | 허용하는 것 |
| --- | --- |
| `phones` | 휴대폰과 태블릿: 페어링, 연결, 컴퓨터에서 떨어진 휴대폰을 위한 내장 Tailscale, 휴대폰 알림. |
| `computer-windows` | 다른 컴퓨터의 창에서 이 일등항해사를 조작하는 것, 그리고 이 컴퓨터의 창에서 다른 컴퓨터의 일등항해사를 조작하는 것. |
| `work-computers` | 작업을 실행하는 다른 컴퓨터: 링크, 명령 또는 주소로 페어링하기, 주변 컴퓨터 찾기, 내장 Tailscale, 거기에 둔 일등항해사의 사본, 일등항해사 이어받기와 옮기기. |
| `this-computer-users` | 이 컴퓨터에서 작업을 실행하는 다른 계정. 컴퓨터 자체의 루프백으로 연결하므로, 이 종류만으로는 네트워크에 아무것도 열지 않아요. |

```json
{ "allowRemoteAccess": ["phones", "work-computers"] }
```

빈 목록은 어떤 종류도 허용하지 않아서 `disableRemoteAccess`와 같아요.
여러 위치에서 목록을 설정하면 모든 위치가 나열한 종류만 계속 허용되고, `disableRemoteAccess`는 어떤 목록보다 우선해요.
읽을 수 없는 위치는 어떤 종류도 허용하지 않아요.
목록에서 빠진 종류의 연결은 바로 닫혀요.

각 샘플에 이 목록이 들어 있어요. Mac 프로파일에서는 `disableRemoteAccess`와 목록을 감싼 주석 두 줄을 삭제하고, Windows에서는 **Allow only some kinds of remote access**(일부 종류의 원격 접근만 허용)를 사용으로 설정한 뒤 한 줄에 종류를 하나씩 넣고, 파일을 쓸 때는 `managed-policy.json`에서 `disableRemoteAccess`를 삭제하고 `remote-access.json`을 `managed-policy.d`에 추가하세요.
Windows에서 이 정책을 **사용 안 함**으로 설정하거나 줄 없이 사용하도록 설정하면 **구성되지 않음**과 같이 아무것도 제한하지 않아요. 어떤 종류도 허용하지 않으려면 **Turn off remote access**(`disableRemoteAccess`)를 사용하세요.

## 다른 기기가 컴퓨터를 조작하기 전에 그 사람에게 묻기 {#ask-the-person-before-another-device-drives-a-computer}

스위치가 하나 더 있어요. `requireLocalApproval`은 원격 접근을 켜 둔 채 먼저 물어요.
자체 정책에서 이 값을 `true`로 설정한 컴퓨터에서는 그 컴퓨터 앞에 있는 사람이 허용할 때까지 다른 기기가 다음과 같이 그곳의 Infinitary를 조작할 수 없어요.

- 다른 컴퓨터의 일등항해사가 그곳에서 선원 대화를 열거나, 메시지를 보내거나, 그곳에서 파일을 복사하거나, 그곳의 Infinitary를 업데이트하는 것
- 다른 컴퓨터의 창, 또는 휴대폰이나 태블릿이 그곳에 있는 일등항해사를 조작하는 것

그 사람은 그 컴퓨터의 Infinitary 창에서, **허용**과 **나중에**가 있는 시스템 알림에서, 또는 화면이 없는 컴퓨터에서는 터미널의 `work allow`와 `work end`로 답해요.
선원들이 시작한 프로그램은 답할 수 없어요.
허용은 요청한 기기를 밝히고 8시간 동안 유지되며, 그 사람이 설정이나 `work end`로 더 일찍 끝낼 수 있어요.
업데이트는 매번 묻고, 그곳의 버전과 바뀔 버전을 밝혀요.
터미널에서는 `work allow --update`로 그 한 번의 업데이트만 허용해요.
컴퓨터가 기다리는 동안 다른 기기의 작업에는 그 컴퓨터 이름과 함께 **허용 대기 중**이 표시돼요.
**나중에** 다음에는 Infinitary가 스스로 배치한 작업은 다른 컴퓨터로 가고, 직접 그 컴퓨터에 둔 작업은 시작할 때까지 백로그에서 기다려요.

## 승인 모드와 자동 검토 {#approval-modes-and-automatic-review}

각 사람은 설정 → **일반**에서 **선원들의 동작**을 골라요. 선원들이 그 사람의 허락 없이 얼마나 할지 정하는 설정이에요.
`allowedApprovalModes`는 고를 수 있는 모드를 제한하고, `autoReview`는 자동 검토자에게 조직의 규칙을 줘요.

| 모드 | 설정에서 | 명령, 웹 요청, 또는 선원 자신의 프로젝트 사본 밖의 편집 |
| --- | --- | --- |
| `full` | **전체 권한** | 실행돼요. |
| `auto` | **자동 검토** | 검토자가 허용하면 실행돼요. |
| `ask` | **먼저 묻기** | 바로 그 동작을 적은 카드에서 그 사람이 허락한 뒤에만 한 번 실행돼요. |

파일 읽기, 그리고 선원 자신의 프로젝트 사본 안에서의 편집은 모든 모드에서 실행돼요.
모드는 선원들이 쓰는 모든 모델에, 어느 제공자가 실행하든 똑같이 적용돼요.

어느 곳도 `allowedApprovalModes`를 설정하지 않은 동안에는 모든 모드가 허용되고 **전체 권한**이 기본값이에요.
한 곳이라도 설정하면, 그 키를 설정한 모든 곳이 나열한 모드만 계속 허용돼요.
남는 모드가 없거나 어느 한 곳을 읽을 수 없으면 `ask`만 허용돼요.
정책이 허용하지 않는 모드는 설정에 표시되지만 고를 수 없고, 고른 모드가 허용되지 않은 선원들은 허용된 모드 중 더 엄격하면서 가장 가까운 모드로 일해요.

### 검토자의 규칙 {#the-reviewers-rules}

**자동 검토**에서는 검토자가 이런 동작을 실행 전에 하나씩 확인해요.
검토자는 동작, 작업의 목표, 그 사람이 직접 한 말, 선원의 최근 작업, 규칙을 읽고, 프로젝트 자체의 원격 저장소와 프로젝트가 있는 호스트를 신뢰해요.
규칙이 없어도 고객 데이터나 개인 데이터, 비밀 정보나 자격 증명이 신뢰하지 않는 곳으로 나가는 것, 그리고 그 사람이 요청하지 않은 로그인, 암호, 코드, 다단계 인증 단계는 막아요.
막힌 동작은 카드에서 그 사람이 허락한 뒤에만 실행돼요.
실패한 검토나 20초보다 오래 걸린 검토도 동작을 막아요.
검토자는 그 사람이 설정에서 고른 결정 모델이며, 아무 모델도 응답하지 않으면 검토 대상인 모든 동작이 그 사람의 허락을 기다려요.

`autoReview`는 쉬운 말로 쓴 내 규칙을 Claude Code의 `autoMode` 설정이 쓰는 네 가지 목록에 더해요.

| 목록 | 규칙 내용 |
| --- | --- |
| `environment` | 신뢰하는 저장소, 도메인, 서비스처럼 조직에 관한 내용을 검토자에게 알려 줘요. |
| `allow` | 검토자가 실행을 허용할 동작을 적어요. |
| `soft_deny` | `allow` 규칙이나 그 사람이 직접 한 말이 다루지 않으면 막을 동작을 적어요. 그 사람이 허락하면 실행될 수 있어요. |
| `hard_deny` | 항상 막을 동작을 적어요. 허락해도 실행되지 않아요. |

모든 곳의 규칙이 합쳐져요.
각 목록은 규칙을 최대 64개, 모든 목록을 합쳐 최대 16,000자까지 담을 수 있고, 이를 넘으면 규칙을 절대 자르지 않으므로 **자동 검토**가 허용되지 않아요.

## 조직의 훅 실행하기 {#run-your-organizations-hooks}

훅은 선원이 하는 각 동작을 실행 전이나 후에 확인하고, 멈출 수 있는 명령이에요.
`hooks`는 조직의 훅을 설정해요. 형식이 Claude Code 자체의 `hooks` 설정과 같아서, 조직이 이미 Claude Code에 주는 훅을 그대로 옮겨 올 수 있어요.
조직의 훅은 각 사람의 훅보다 먼저, 다루는 모든 동작에서, 선원들이 쓰는 모든 모델에서 실행돼요. 그 사람이 **훅**을 켰는지는 상관없어요.
`allowManagedHooksOnly`를 `true`로 설정하면 조직의 훅만 남아요. 각 사람의 훅과 그 사람의 프로젝트 훅은 더 이상 실행되지 않고, 설정의 **훅**은 **꺼짐**으로 표시되며 이 키가 없어질 때까지 바꿀 수 없어요.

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

각 이벤트에는 훅 그룹이 들어 있고, 각 그룹의 `matcher`는 모든 모델에서 그 그룹이 다루는 동작을 지정해요. 예를 들어 셸 명령에는 `Bash`, 편집과 새 파일에는 `Edit|Write`를 써요.
Infinitary는 동작 전인 `PreToolUse`와 동작 후인 `PostToolUse`에서 `command` 훅을 실행해요. 다른 이벤트나 유형의 훅은 설정에 실행되지 않는 훅으로 표시돼요.
훅은 Claude Code에서와 같은 방식으로 답해요. 동작 전에는 종료 코드 2나 `deny`가 동작을 멈추고, `ask`는 그 사람이 허용할 때까지 동작을 보류해요. 동작 후에는 종료 코드 2나 `block`이 결과를 실패로 처리해요.
시작할 수 없거나 초 단위의 `timeout`(생략하면 60)을 넘겨 실행되는 훅은 동작을 멈추거나, 동작 후라면 그 결과를 실패로 처리해요.

훅이 실행하는 프로그램은 관리자만 쓸 수 있는 폴더에 절대 경로로 설치하세요. 프로그램을 바꿀 수 있는 사람이 훅이 하는 일을 정하기 때문이에요.
Infinitary가 적힌 그대로 실행할 수 없는 훅은 다루는 모든 동작을 멈추므로, 실수가 있어도 동작이 그냥 통과하지 않아요. 예를 들어 절대 경로 없이 적은 프로그램이나 스크립트, 프로젝트 폴더에 있는 파일, 정규 표현식이 아닌 `matcher`, 1초에서 600초 사이가 아닌 `timeout`이 그래요.
Infinitary는 Claude Code의 `if` 필터를 읽지 않으므로, 이 필터가 있는 훅은 `matcher`가 다루는 모든 동작에서 실행돼요.

모든 곳의 훅은 합쳐지고, 몇 곳에서 같은 훅을 적어도 각 훅은 한 번만 실행돼요.
읽을 수 없는 곳은 훅을 추가하지 않고 `allowManagedHooksOnly`를 켜요.
작업이 그 사람의 다른 컴퓨터에서 실행되면, 그 컴퓨터 자체 정책의 훅도 거기서 실행돼요.
Claude에서는 Claude Code 자체의 관리형 설정에도 있는 훅을 Claude Code에 맡기고, Claude Code가 자체 규칙에 따라 한 번 실행해요. 이때 그 훅은 그 사람의 훅보다 먼저가 아니라 나란히 실행돼요.

각 샘플에 두 키가 모두 들어 있어요. Mac 프로파일에서는 두 키를 감싼 주석 두 줄을 삭제하고, Windows에서는 **Run your organization's hooks**(조직의 훅 실행)를 사용으로 설정해 훅을 한 줄의 JSON 텍스트로 넣고 **Run only your organization's hooks**(조직의 훅만 실행)도 사용으로 설정하고, 파일을 쓸 때는 `hooks.json`을 `managed-policy.d`에 추가하세요.
샘플의 명령은 설치한 프로그램의 경로로 바꾸세요. 그곳에 프로그램이 있기 전까지 샘플 훅은 모든 셸 명령을 멈춰요.

## 일부 MCP 서버만 허용하기 {#allow-only-some-mcp-servers}

`allowedMcpServers`는 실행해도 되는 MCP 서버를, `deniedMcpTools`는 그 서버에서 선원들이 호출할 수 없는 도구를 Claude Code 관리 설정과 같은 항목 형태로 나열합니다.
항목은 서버를 `serverUrl`(`*`가 임의의 문자열을 뜻하는 주소)이나 `serverCommand`(실행되는 그대로의 프로그램과 인수)로 지정합니다.
`serverUrl`은 스킴, 호스트, 포트, 경로를 따로 맞춰 보므로 호스트의 `*`가 경로까지 닿지 않고, 호스트의 대소문자나 `:443`처럼 적은 기본 포트는 결과를 바꾸지 않습니다.
경로가 없는 패턴은 그 서버의 모든 경로에, 포트가 없는 패턴은 스킴의 기본 포트에만 해당하므로 아무 포트에나 맞추려면 `:*`를 적으세요. `*`처럼 `://`가 없는 패턴은 주소 전체와 맞춰 보므로 그 `*`가 경로까지 닿습니다.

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

여러 곳에서 `allowedMcpServers`를 설정하면 모든 목록에 있는 서버만 실행됩니다. 빈 목록은 어떤 서버도 허용하지 않으며, 읽을 수 없는 곳도 마찬가지입니다.
어느 한 곳이라도 거부한 도구는 거부됩니다.
도구 이름에도 `*`를 쓸 수 있으므로, `delete_*`는 이름이 `delete_`로 시작하는 모든 도구를 거부합니다.
Notion, Linear, Atlassian, Slack, Google 서비스도 MCP 서버로 연결되며, `https://mcp.slack.com/mcp`, `https://gmailmcp.googleapis.com/mcp/v1` 같은 주소로 대조됩니다.
`allowedMcpServers`가 설정되어 있는 동안에는 `PATH`나 다른 코드를 불러오는 변수(예: `NODE_OPTIONS`, `LD_PRELOAD`, `DYLD_INSERT_LIBRARIES`)를 설정하는 명령이 거부되므로, 목록에 있는 명령은 자기 프로그램만 실행합니다.
목록에 없는 서버는 추가할 수 없고, 이전에 추가한 서버는 멈추고 **조직이 차단함**으로 표시됩니다. 키와 로그인은 그 사람이 제거하거나 관리자가 허용할 때까지 유지됩니다.
목록이 Google의 서비스를 하나도 허용하지 않으면 Google 행은 **조직이 차단함**으로 표시되고 로그인은 유지됩니다. 목록이 일부를 허용하는 동안에는 나머지 서비스에 대한 크루의 작업이 거부됩니다.
Windows에서는 각 항목을 JSON 텍스트로 한 줄에 하나씩 씁니다(예: `{"serverUrl":"https://mcp.notion.com/*"}`).
Infinitary는 이 키만 읽습니다. Claude Code 관리 설정의 `allowedMcpServers`와 `deniedMcpServers`는 Claude Code를 제한할 뿐 Infinitary는 제한하지 않습니다.

## 선원들의 브라우저가 여는 것 제한하기 {#limit-what-the-crews-browser-opens}

키 다섯 개를 더 쓰면 선원들의 브라우저를 끄지 않고, 브라우저가 실행되는 컴퓨터에서 제한할 수 있어요.
그 사람의 다른 컴퓨터에서 실행되는 작업은 다른 모든 키처럼 이 키들에 대해서도 그 컴퓨터의 정책과 일등항해사가 있는 컴퓨터의 정책 중 더 엄격한 쪽을 따라요.

| 키 | 하는 일 |
| --- | --- |
| `browserBlockedUrls` | 선원들의 브라우저에서 어떤 페이지나 프레임도 열지 않는 주소 목록. |
| `browserAllowedUrls` | 페이지나 프레임이 열 수 있는 유일한 주소 목록. 두 목록에 모두 있는 주소는 계속 차단돼요. |
| `browserRequestHeaders` | 각 규칙이 지정한 주소로 가는 모든 요청에 브라우저가 추가하는 헤더. |
| `disableBrowserDownloads` | `true`는 웹사이트가 제공하는 어떤 파일도 브라우저가 저장하지 못하게 해요. |
| `disableBrowserHttpOverride` | `true`는 **http로 열기**를 없애서, 브라우저가 공개 웹사이트를 일반 http로 절대 열지 않아요. |

Chrome용으로 관리하는 목록을 그대로 붙여 넣을 수 있도록, 각 주소는 Chrome의 `URLBlocklist` 정책과 같은 방식으로 적어요.

- `example.com`은 그 사이트와 그 아래의 모든 이름을 어떤 스킴과 경로로든 포함해요.
- 앞에 점을 붙인 `.example.com`은 `example.com` 자체만 포함해요.
- `https://*`는 모든 https 주소를, `*`는 모든 주소를 포함해요.
- `example.com:8443`은 그 포트만, `example.com/admin`은 그 경로와 그 아래의 모든 경로를 포함해요.

`*.example.com`은 Chrome에서처럼 아무것에도 일치하지 않으니, 대신 `example.com`이라고 적으세요.
쿼리가 있는 주소나 `file:` 주소는 이 버전이 읽지 않는 주소로 설정에 표시되고, 아무것에도 일치하지 않아요.

```json
{
  "browserBlockedUrls": ["example.com/admin", "files.example.net"],
  "browserAllowedUrls": ["example.com", "github.com"],
  "disableBrowserDownloads": true
}
```

목록은 Chrome의 목록처럼 브라우저가 여는 페이지와 프레임을 판단해요. 페이지가 차단된 주소에서 불러오는 이미지나 스크립트는 그대로 불러와져요.
여러 위치에서 차단 목록을 설정하면, 어느 위치든 나열한 주소는 모두 차단돼요.
여러 위치에서 허용 목록을 설정하면, 모든 위치가 나열한 주소만 계속 허용되므로 각 위치에 같은 항목을 적으세요.
허용 목록은 개발 서버나 작업이 제공하는 미리 보기처럼 이 컴퓨터 자체의 페이지도 브라우저가 열지 못하게 해요. 그런 페이지를 열려면 `localhost`와 `127.0.0.1`을 나열하세요.
Chrome은 흔히 `*`로 된 `URLBlocklist`와 `URLAllowlist` 예외로 설정해요. 여기서는 차단 목록이 나열한 주소는 계속 차단되므로, 그 예외는 `browserAllowedUrls`에만 적고 `browserBlockedUrls`에는 `*`를 넣지 마세요.
읽을 수 없는 위치가 있으면 선원들의 브라우저가 꺼져요.

### 로그인을 조직의 계정으로 제한하기 {#keep-sign-ins-to-your-organizations-accounts}

여러 로그인 서비스는 자기에게 가는 모든 요청에 조직의 계정을 지정하는 헤더가 있으면 브라우저를 그 조직 자체의 계정으로 제한해요.
`browserRequestHeaders`의 각 규칙은 보낼 주소(`urls`, 위와 같은 방식으로 적음), 헤더의 `name`, 그 `value`를 가진 객체예요.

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

| 서비스 | 헤더와 값 | 주소 | 공급업체 페이지 |
| --- | --- | --- | --- |
| Microsoft Entra 테넌트 제한 v2 | `sec-Restrict-Tenant-Access-Policy`: `<tenant ID>:<policy ID>` | `.login.microsoftonline.com`, `.login.microsoft.com`, `.login.windows.net`, `.login.live.com` 및 Microsoft가 나열한 다른 로그인 호스트 | [테넌트 제한 v2 설정하기](https://learn.microsoft.com/entra/external-id/tenant-restrictions-v2) |
| Microsoft Entra 테넌트 제한 v1 | `Restrict-Access-To-Tenants`: 쉼표로 구분한 테넌트 도메인 또는 ID, 그리고 `Restrict-Access-Context`: 디렉터리 ID | `.login.microsoftonline.com`, `.login.microsoft.com`, `.login.windows.net` | [테넌트에 대한 접근 제한하기](https://learn.microsoft.com/entra/identity/enterprise-apps/tenant-restrictions) |
| Google Workspace | `X-GoogApps-Allowed-Domains`: 쉼표로 구분한 도메인 | `google.com` | [개인 계정 접근 차단하기](https://knowledge.workspace.google.com/admin/security/block-access-to-consumer-accounts) |
| Slack | `X-Slack-Allowed-Workspaces-Requester`: 워크스페이스 또는 조직 ID, 그리고 `X-Slack-Allowed-Workspaces`: 쉼표로 구분한 허용 워크스페이스 또는 조직 ID | `slack.com` | [네트워크에서 쓸 Slack 워크스페이스 승인하기](https://slack.com/help/articles/360024821873) |
| Dropbox | Dropbox가 네트워크 제어를 위해 팀에 주는 헤더와 값 | Dropbox가 지정한 주소 | [네트워크 제어](https://help.dropbox.com/security/network-control) |

Dropbox의 네트워크 제어는 비즈니스 요금제에 포함되고, Dropbox는 헤더를 페이지에 밝히지 않고 팀마다 따로 주므로, 규칙을 적기 전에 Dropbox에 둘 다 문의하세요.
헤더가 두 개 필요한 서비스는 같은 주소로 규칙 두 개를 써요.

모든 위치의 규칙이 합쳐져요.
두 규칙이 같은 주소에서 한 헤더에 서로 다른 값을 주면, 어느 값을 보내도 다른 값을 느슨하게 만들기 때문에 브라우저는 그 주소에서 아무것도 열지 않고, 설정에 그 헤더와 주소가 표시돼요.
`Host`와 `Cookie`처럼 브라우저가 직접 설정하는 헤더가 있어서, 그중 하나를 지정한 규칙은 그 위치를 읽을 수 없게 만들어요.

Mac에서는 각 규칙을 `<array>` 안의 `<dict>`로, 파일에서는 위의 객체로, Windows에서는 Chrome의 목록 정책처럼 `browserRequestHeaders` 하위 키의 번호 매긴 값마다 규칙 하나의 JSON 텍스트로 적거나 JSON 배열 전체를 담은 `REG_SZ` 하나로 적어요.
차단 목록과 허용 목록은 다른 목록처럼 Mac에서는 `<string>` 항목으로 된 `<array>`로, Windows에서는 `REG_MULTI_SZ` 또는 번호 매긴 값으로 된 하위 키로 적어요.

## 샘플 내려받기 {#download-the-samples}

각 샘플은 다섯 스위치를 모두 `true`로 설정하고, **자동 검토**와 **먼저 묻기**만 허용하며, 검토 목록마다 예시 규칙을 하나씩 넣어 둬요.
해당 부분을 켜 두려면 키를 삭제하거나 스위치를 `false`로 설정하고, 예시 규칙은 내 규칙으로 바꾸세요.
각 샘플에는 조직의 훅 예시도 들어 있는데, 그 훅이 실행하는 프로그램을 설치할 때까지 나머지와 따로 떼어 두었어요([조직의 훅 실행하기](#run-your-organizations-hooks)).

- [Mac 구성 프로파일](/policy/infinitary.mobileconfig) (`infinitary.mobileconfig`)
- [Windows 관리 템플릿](/policy/Infinitary.admx) (`Infinitary.admx`)과 [영어 언어 파일](/policy/en-US/Infinitary.adml) (`en-US/Infinitary.adml`)
- [정책 파일](/policy/managed-policy.json) (`managed-policy.json`)과, 그 `managed-policy.d` 폴더에 넣을 [훅 파일](/policy/managed-policy.d/hooks.json), [정책 주소 파일](/policy/managed-policy.d/policy-address.json) 및 휴대폰과 다른 컴퓨터에서의 작업을 허용하는 [원격 접근 목록 파일](/policy/managed-policy.d/remote-access.json)

## 정책이 있는 곳 {#where-the-policy-lives}

Infinitary는 아래 중 정책이 있는 모든 곳을 시작할 때마다, 그리고 변경 후 30초 안에 다시, 재시작 없이 읽어요.
그 사람의 홈 폴더나 Infinitary 자체 데이터에 있는 것은 절대 정책으로 읽지 않아요.

| 컴퓨터 | 위치 | 쓰는 사람 |
| --- | --- | --- |
| Mac | `com.getinfinitary.infinitary`용 설정 페이로드가 있는 구성 프로파일로, macOS가 `/Library/Managed Preferences`에 보관해요 | 기기 관리 서비스, 또는 프로파일을 설치하는 관리자 |
| Windows | `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Infinitary`와 `HKEY_CURRENT_USER\SOFTWARE\Policies\Infinitary` | 그룹 정책, 또는 관리 템플릿을 가져오거나 레지스트리 값을 설정하는 관리 도구 |
| Mac | `/Library/Application Support/Infinitary`의 `managed-policy.json` | 관리자 |
| Windows | `C:\ProgramData\Infinitary`의 `managed-policy.json` | 관리자 |
| Linux | `/etc/infinitary`의 `managed-policy.json` | 관리자 |

`managed-policy.json` 옆의 `managed-policy.d` 폴더에 있는 모든 `.json` 파일도 읽으므로, 정책을 여러 조각으로 나눠 추가할 수 있어요.

### Mac에서 {#on-a-mac}

`infinitary.mobileconfig`를 기기 관리 서비스에 사용자 지정 프로파일로 올리고, 관리하는 Mac에 할당하세요.
프로파일의 설정 페이로드 유형은 `com.getinfinitary.infinitary`이고, 키는 위의 키로, 각 스위치는 `<true/>` 또는 `<false/>`, `allowedApprovalModes`는 모드를 담은 `<string>`의 `<array>`, `autoReview`는 목록 이름을 키로 하는 `<dict>`이며 그 값은 각각 규칙을 담은 `<string>`의 `<array>`, `hooks`는 이벤트를 키로 하는 `<dict>`이며 그 값은 각각 그룹을 담은 `<dict>`의 `<array>`예요.
Mac 한 대에서 시험해 보려면 파일을 연 다음, 시스템 설정 → **일반** → **기기 관리**에서 관리자 암호로 승인하세요.
한 계정에 설치한 프로파일은 그 계정에만 적용돼요.

### Windows에서 {#on-windows}

`Infinitary.admx`를 `C:\Windows\PolicyDefinitions`에, `Infinitary.adml`을 `C:\Windows\PolicyDefinitions\en-US`에 복사하거나, 도메인의 중앙 저장소에 복사하세요.
그러면 정책이 컴퓨터 구성과 사용자 구성 모두에서 **관리 템플릿** → **Infinitary** 아래에 나타나요.
**사용**은 값 `1`을 써서 해당 부분을 끄고, **사용 안 함**은 `0`을 써서 아무것도 끄지 않아요.
**Limit the crew's approval modes**(선원들의 승인 모드 제한)에는 허용할 모드를 한 줄에 하나씩, **Automatic review rules**(자동 검토 규칙)에는 각 목록의 규칙을 한 줄에 하나씩, **Run your organization's hooks**(조직의 훅 실행)에는 설명에 나온 대로 훅을 한 줄의 JSON 텍스트로 넣어요.
템플릿 없이 하려면 두 정책 키 중 하나 아래에 각 스위치를 값이 `1`인 `REG_DWORD`로, `allowedApprovalModes`를 모드의 `REG_MULTI_SZ`로, `autoReview`를 목록마다 목록 이름을 딴 규칙의 `REG_MULTI_SZ`를 하나씩 담은 하위 키로, `hooks`를 훅의 JSON 텍스트를 담은 `REG_SZ`로 직접 설정하세요.

### Linux에서, 또는 어느 컴퓨터에서나 파일로 {#on-linux-or-as-a-file-on-any-computer}

`managed-policy.json`을 컴퓨터의 시스템에 맞는 폴더에 두세요. 예를 들어 Linux에서는 이렇게 해요.

```sh
sudo mkdir -p /etc/infinitary
sudo install -m 644 managed-policy.json /etc/infinitary/managed-policy.json
```

이 파일은 위의 키로 이루어진 JSON 객체로, 각 스위치는 `true` 또는 `false`, `allowedApprovalModes`는 모드의 배열, `autoReview`는 네 목록으로 된 객체이며 각 목록은 규칙의 배열, `hooks`는 Claude Code 설정과 같은 방식으로 적은 이벤트의 객체예요.
정책 파일을 삭제할 수 있는 사람은 정책을 풀 수 있으므로, 폴더와 그 안의 파일은 관리자만 쓸 수 있게 하세요.
Windows에서는 `C:\ProgramData\Infinitary`를 직접 만들고 일반 사용자에게는 읽기 권한만 주세요. 그렇지 않으면 어떤 계정이든 그 폴더를 만들어 안의 내용을 소유할 수 있어요.

## 가장 엄격한 값이 우선해요 {#the-strictest-value-wins}

여러 곳에서 같은 키를 설정하면 가장 엄격한 값이 우선해요. 어느 한 곳이라도 끄면 그 부분은 꺼져요.
키를 `false`로 설정한 곳이 다른 곳에서 끈 것을 다시 켜는 일은 없으므로, 설정을 풀려면 그 설정이 있는 모든 곳에서 삭제하는 수밖에 없어요.
`allowedApprovalModes`는 그 키를 설정한 모든 곳이 나열한 모드만 계속 허용되고, `autoReview`는 모든 곳의 규칙을, `hooks`는 모든 곳의 훅을 합쳐요.

정책은 있지만 전체를 읽을 수 없는 곳, 예를 들어 올바른 JSON이 아닌 파일이나 형식이 잘못된 값은 모든 부분을 끄고 **먼저 묻기**만 허용한 것으로 간주돼요.
설정에서 그곳을 알려 주므로 어디를 고쳐야 할지 알 수 있어요.

## 직접 운영하는 주소에서 정책 제공하기 {#serve-the-policy-from-your-own-address}

매번 새 프로파일이나 파일을 보내는 대신, 나만 가진 키로 서명한 정책을 직접 운영하는 HTTPS 주소에서 제공할 수 있어요.
컴퓨터의 한 위치에서 세 가지 키로 주소를 지정해요.

| 키 | 담는 것 |
| --- | --- |
| `policyAddress` | 주소. `https`만 되고, 사용자 이름이나 암호는 넣지 않아요. |
| `policyKeys` | 정책에 서명할 수 있는 Ed25519 공개 키 1~4개, base64 형식. |
| `policyRefreshMinutes` | 주소를 다시 읽는 간격으로, 15~1440분이에요. 설정하지 않으면 60분이에요. |

각 샘플에 이 키들이 들어 있어요. Mac 프로파일에서는 이 키들을 감싼 주석 두 줄을 삭제하고, Windows에서는 **Read the policy from an address**(주소에서 정책 읽기)를 사용으로 설정하고, 파일을 쓸 때는 `policy-address.json`을 `managed-policy.d`에 추가하세요.
Windows에서 **사용 안 함** 또는 **구성되지 않음**으로 설정하면 주소를 읽지 않고, 설정한 다른 정책은 그대로 적용돼요.
샘플 키의 개인 키는 아무도 갖고 있지 않아 그 정책은 절대 적용되지 않으므로, 샘플의 주소와 키를 내 것으로 바꾸세요.

### 주소가 응답하는 내용 {#what-the-address-answers}

주소는 base64 값 두 개로 된 JSON 객체로 응답해요. `policy`는 정책의 정확한 바이트이고, `signature`는 그 바이트의 Ed25519 서명이에요.
정책은 절대 줄어들지 않는 정수인 `serial`, 선택 사항인 시각 `expires`, 그리고 위의 키 중 원하는 것을 담은 JSON 객체예요.

```json
{ "serial": 1, "expires": "2027-06-30T00:00:00Z", "disableBrowser": true, "disableRemoteAccess": true }
```

OpenSSL 3으로 키를 만들고 정책에 서명하려면 다음과 같이 하세요.

```sh
openssl genpkey -algorithm ed25519 -out policy-signing.pem
# The value for policyKeys:
openssl pkey -in policy-signing.pem -pubout -outform DER | base64
# Sign policy.json exactly as served, and write the answer:
openssl pkeyutl -sign -inkey policy-signing.pem -rawin -in policy.json -out policy.sig
printf '{"policy":"%s","signature":"%s"}' "$(base64 < policy.json | tr -d '\n')" "$(base64 < policy.sig | tr -d '\n')" > answer.json
```

`answer.json`을 그 주소에서 제공하고, 서명 키는 관리하는 컴퓨터에 두지 마세요.
두 번째 키를 고정해 두면 공백 없이 새 키로 옮겨 갈 수 있어요.

### 각 컴퓨터가 읽는 방식 {#how-each-computer-reads-it}

각 컴퓨터는 Infinitary가 시작할 때, 그리고 그 뒤 `policyRefreshMinutes`마다 주소를 읽으며, 요청에는 컴퓨터나 사람을 알 수 있는 내용이 전혀 없어요.
프록시 없이 직접 연결하고, 리디렉션을 따르지 않아요.
고정한 키로 서명이 확인되고, 일련번호가 마지막으로 적용한 것보다 낮지 않고, 만료되지 않은 사본만 적용하며, 마지막으로 받은 올바른 사본을 보관해 주소에 닿을 수 없는 동안에도 `expires`까지 계속 적용해요.
첫 번째 올바른 사본을 받기 전, 그리고 응답의 서명이 잘못됐거나 더 오래됐거나 만료된 경우에는 주소를 읽을 수 없는 것으로 간주해 모든 부분을 꺼요.

단계적으로 배포하려면 컴퓨터 그룹마다 자기 주소를 지정한 프로파일이나 파일을 주세요.

## 관리되는 컴퓨터에서 보이는 것 {#what-people-see-on-a-managed-computer}

설정 → **일반**에는 관리하는 컴퓨터에서만 **조직에서 설정함**이 표시되고, 설정한 키마다 한 줄씩 그 키가 온 위치와 함께 나타나요.
그곳의 어떤 것도 앱에서 바꿀 수 없어요.
읽을 수 없는 위치, 그리고 이 버전이 모르는 키나 값은 각각 자기 줄을 따로 가져요.

<img class="picture-dark" src="/pictures/organization-policy-dark.webp" alt="설정의 일반에서 Infinitary 재설정과 공유 사이에 조직에서 설정함이 있는 화면. 작업 브라우저와 다른 기기에서의 연결이 모두 꺼짐이고, 구성 프로파일에서 설정됐어요." width="984" height="492" />
<img class="picture-light" src="/pictures/organization-policy-light.webp" alt="설정의 일반에서 Infinitary 재설정과 공유 사이에 조직에서 설정함이 있는 화면. 작업 브라우저와 다른 기기에서의 연결이 모두 꺼짐이고, 구성 프로파일에서 설정됐어요." width="984" height="492" />

- 선원들의 브라우저가 꺼져 있으면 작업에 **브라우저** 탭이 없고, 브라우저를 요청한 선원은 조직이 이를 껐다는 안내를 받아요.
  예전부터 보관된 웹사이트 로그인은 설정에 계속 표시되고, **제거**도 계속 제공돼요.
- 원격 접근이 꺼져 있으면 설정 → **기기**에 조직이 이를 껐다고 표시되고, 페어링할 방법은 제공되지 않아요.
  페어링된 기기는 목록에 남고, 정책이 풀리면 다시 페어링하지 않고 다시 연결돼요.
  그 사람의 iPhone이나 iPad에는 이 컴퓨터가 연락 닿지 않음으로 표시돼요.
- 일부 종류의 원격 연결만 허용되어 있으면 설정 → **기기**에 조직이 허용하는 종류가 표시되고, 그 종류만 추가할 수 있어요.
  페어링된 컴퓨터의 **일등항해사를 조작할 수 있음** 또는 **작업을 맡을 수 있음** 스위치는 그 종류가 빠져 있으면 꺼짐으로 표시되고, 이유로 조직이 표시돼요.
- 진단이 꺼져 있으면 설정 → **일반**의 해당 줄에 스위치 대신 **꺼짐**과 그것을 설정한 위치가 표시돼요.
- 사용량 보고가 꺼져 있으면 설정 → **지능**의 해당 줄에도 같은 방식으로 **꺼짐**이 표시되고, 이미 저장된 연결에는 **제거**만 제공돼요.
- 허용이 필수이면 해당 줄에 규칙이 표시되고, 유효한 허용이 하나씩 나열되며 옆에 **모든 허용 끝내기**가 있어요.
- 승인 모드가 제한되어 있으면 설정 → **일반**의 **선원들의 동작**은 모든 모드를 보여 주지만 허용된 모드만 고를 수 있게 하고, 고른 모드가 허용되지 않으면 선원들이 어떤 모드로 일하는지 알려 줘요.
  **조직에서 설정함**에는 허용된 모드와 각 검토 목록에 든 규칙 수가 나와요.
- 훅이 설정되어 있으면 설정 → **일반**의 **훅**에서 **조직에서 설정함** 아래에 조직의 훅이 읽기 전용으로 나오고, 각각 명령, 제한 시간, 설정된 곳, 실행 여부가 함께 표시돼요.
  조직의 훅만 허용되면 **훅**은 그것을 설정한 곳과 함께 **꺼짐**으로 표시되고, 그 사람의 훅은 켜거나 바꿀 수 없어요.

일반의 나머지 항목은 [설정](/ko/settings/#general)을, 각 부분이 보내는 내용은 [컴퓨터 밖으로 나가는 것](/ko/what-leaves-your-computer/)을 보세요.

## 스위치가 다루지 않는 것 {#what-the-switches-leave-out}

- 선원의 셸은 Mac의 `open`이나 Linux의 `xdg-open`처럼 그 사람의 기본 브라우저를 여는 명령을 여전히 실행할 수 있어요.
- Claude 자체의 웹 가져오기·웹 검색 도구, 그리고 선원의 셸이 실행하는 네트워크 명령은 선원들의 브라우저가 꺼져 있어도 계속 작동해요.
- 그 사람이 여는 링크와 로그인은 계속 기본 브라우저에서 열려요.
- iPhone과 iPad 앱은 자체 정책을 읽지 않아요. 원격 접근이 꺼진 컴퓨터를 정책은 언급하지 않고 연락 닿지 않음으로 표시해요.
- 원격 접근이 꺼져 있어도 컴퓨터는 사용하는 AI 제공업체와 프로젝트가 있는 호스트에 계속 연결하고, 업데이트도 계속 확인해요.

## 사용량, 오류, 감사 로그를 컬렉터로 보내기 {#send-usage-errors-and-an-audit-log-to-your-collector}

Infinitary는 여러 컴퓨터에서 운영하는 데 필요한 것을 조직의 OpenTelemetry 컬렉터로 보내요: 모든 AI 제공자의 사용량, 오류, 하트비트, 그리고 선원들이 그 사람의 프로젝트 밖에서 한 일의 감사 로그예요.
이를 위한 자체 설정은 없어요: Claude Code의 관리 설정에 있는 보고 설정, 즉 관리자가 Claude Code 자체의 보고를 모으려고 이미 쓰는 파일을 읽어요.
이 파일을 직접 읽기 때문에, 아무도 Claude Code를 쓰거나 로그인하지 않는 컴퓨터도 보고를 보내요.
그 사람의 설정에 있는 어떤 것도 이를 덮어쓰지 않고, 앱에서 이를 없앨 수도 없어요.

각 컴퓨터는 자기 관리 설정을 읽고 자기 오류, 하트비트, 감사 이벤트를 보내요.
일등항해사가 있는 컴퓨터는 그 사람의 다른 컴퓨터에서 실행하는 작업을 포함해 모든 작업의 사용량을 보내요.
설정 → **일반**의 **조직에서 설정함** 아래에 컬렉터의 호스트가 표시돼요.

### 관리 설정 파일 {#the-managed-settings-file}

각 시스템에서 Claude Code가 관리 설정을 읽는 위치에 파일을 두세요:

| 컴퓨터 | 위치 |
| --- | --- |
| Mac | `/Library/Application Support/ClaudeCode/managed-settings.json` |
| Windows | `C:\Program Files\ClaudeCode\managed-settings.json` |
| Linux | `/etc/claude-code/managed-settings.json` |

기기 관리 서비스가 `com.anthropic.claudecode`용 Mac 프로파일이나 Windows 레지스트리처럼 Claude Code가 읽는 다른 방법으로 같은 설정을 전달해도 Infinitary는 그것을 읽어요.
시작할 샘플을 내려받으세요:

- [Mac 또는 Linux용 관리 설정](/policy/claude-code/managed-settings.json) (`claude-code/managed-settings.json`)
- [Windows용 관리 설정](/policy/claude-code/windows/managed-settings.json) (`claude-code/windows/managed-settings.json`)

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

| 키 | 하는 일 |
| --- | --- |
| `CLAUDE_CODE_ENABLE_TELEMETRY` | `1`이면 보고를 켜요. |
| `OTEL_METRICS_EXPORTER` | `otlp`이면 사용량 수치와 하트비트를 보내요. |
| `OTEL_LOGS_EXPORTER` | `otlp`이면 AI 호출마다의 기록, 오류, 감사 로그를 보내요. 이 키가 없으면 오류도 감사 이벤트도 보내지 않아요. |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf`, `http/json` 또는 `grpc`. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | 컬렉터의 주소. `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`처럼 신호마다 있는 키도 쓸 수 있어요. |
| `OTEL_LOG_TOOL_DETAILS` | `1`이면 감사 로그에 전체 주소, 명령, 연동 입력을, 오류에 오류 메시지를 더해요. 빼면 사이트와 이름만 보내요. |
| `OTEL_RESOURCE_ATTRIBUTES` | 팀 같은 직접 정한 라벨로, 모든 기록에 붙어요. |
| `otelHeadersHelper` | 토큰처럼 컬렉터가 요구하는 헤더를 출력하는 명령. |

Claude Code 자체 클라이언트도 같은 파일을 읽고 자기 보고를 보내므로, 모든 제공자의 작업이 같은 이름으로 도착해요.
`policyHelper`를 쓰는 관리 설정 파일에서는 Infinitary가 아무것도 보내지 않아요. 그 도우미가 무엇을 정하는지 Infinitary는 알 수 없기 때문이에요.

### 컬렉터의 토큰을 파일에 넣지 않기 {#keep-the-collectors-token-out-of-the-file}

관리 설정 파일은 컴퓨터를 쓰는 모든 계정이 읽을 수 있어야 하므로, `OTEL_EXPORTER_OTLP_HEADERS` 등에 적은 토큰은 모든 로컬 계정이 읽을 수 있어요.
대신 `otelHeadersHelper`를 쓰세요: `{"Authorization": "Bearer …"}`처럼 헤더의 JSON 객체를 출력하는 명령이에요.
Infinitary는 Claude Code와 똑같이 처음 보낼 때와 그 뒤 29분마다 이 명령을 실행하므로, 짧게 유효한 토큰을 내줄 수 있어요.
모든 계정이 읽을 수 있는 파일 대신, 기기 관리 서비스나 컴퓨터 자체의 인증서처럼 알맞은 계정만 읽을 수 있는 곳에서 명령이 토큰을 가져오게 하세요.
Claude Code는 `http/protobuf`와 `http/json`에서만 명령의 헤더를 쓰므로, 명령을 쓴다면 샘플의 프로토콜을 그대로 두세요.

### 도착하는 것 {#what-arrives}

모든 기록에는 `infinitary.computer`(일등항해사가 있는 컴퓨터는 `home`, 그 작업을 실행하는 컴퓨터는 `work`), `host.name`으로 컴퓨터 이름, `user.name`으로 Infinitary가 실행되는 계정, 그리고 있다면 `user.email`로 그 사람의 Claude Code 로그인 이메일이 붙어요.

- **사용량**: 메트릭 `claude_code.cost.usage`와 `claude_code.token.usage`, 그리고 AI 호출마다 `claude_code.api_request` 로그 기록이 오고, Claude Code가 자기 것에 붙이듯 각각에 `provider`가 붙어요.
- **오류**: 일등항해사나 선원의 실패한 단계마다, 실패로 끝난 작업마다, Infinitary 자체 프로세스의 충돌마다 `infinitary.error` 로그 기록이 오고, `error.source`, `error.kind`, 역할, 제공자, 모델이 붙어요.
  `OTEL_LOG_TOOL_DETAILS`가 켜져 있으면 키를 가리고 1,000자에서 자른 오류의 `message`를 더해요.
- **하트비트**: 5분마다 메트릭 `infinitary.heartbeat`, 그리고 `infinitary.report.waiting`(아래 "보고가 멈춘 컴퓨터 알아차리기" 참고).
- **감사 이벤트**: 아래에 이름이 나오는 로그 기록.

### 감사 이벤트 {#the-audit-events}

각 감사 이벤트는 Claude Code 자체의 이벤트처럼 본문이 그 이름인 로그 기록이고, `event.name`과 `event.timestamp`가 붙어요.
각각에는 다음도 붙어요:

| 필드 | 담는 것 |
| --- | --- |
| `infinitary.audit.id` | 이벤트마다 하나인 ID로, 도착하는 모든 컬렉터에서 같아서 중복을 버릴 수 있어요. |
| `infinitary.task.id`, `infinitary.task.key` | 이벤트가 속한 작업. |
| `infinitary.role` | `firstmate` 또는 `crewmate`. |
| `infinitary.harness` | `pi`, `claude` 또는 `antigravity`. |

이벤트와 각 이벤트의 필드, 그리고 `OTEL_LOG_TOOL_DETAILS`가 각각에 더하는 것은 다음과 같아요:

- `infinitary.browser.page`: 선원들의 브라우저가 열었거나 거부당한 페이지마다.
  `url.domain`으로 사이트, `browser.outcome`(`opened` 또는 `refused`), 거부된 경우 `browser.refusal`로 이유가 붙어요.
  이 스위치는 `url.full`로 전체 주소를 더해요.
- `infinitary.browser.download`: 다운로드마다, 시작할 때 한 번과 끝날 때 한 번(`download.phase`).
  `url.domain`, `file.size`, `download.outcome`(`completed`, `cancelled`, `interrupted` 또는 `not-saved`), 완료된 다운로드의 끝에는 `file.hash.sha256`으로 파일의 SHA-256이 붙어요.
  이 스위치는 `url.full`과 `file.name`으로 파일 이름을 더해요.
- `infinitary.integration.call`: 연동 호출마다.
  `integration.kind`, `integration.connection`, `integration.action`, `integration.effect`(`reads`, `changes` 또는 `sends`), `integration.caller`, `integration.approval`로 실행을 허락한 승인, `integration.outcome`(`ran`, `refused`, `unknown` 또는 `asked`)이 붙어요.
  이 스위치는 `integration.input`으로 2,000자에서 자른 호출의 입력을 더해요.
- `tool_name`이 `Bash`인 `claude_code.tool_result`: 일등항해사나 선원이 요청한 셸 명령마다, Claude Code가 자기 것을 보내는 방식 그대로.
  `tool_use_id`, `success`, `duration_ms`, 프로그램 이름을 `bash_command`로 담은 `tool_parameters`, 알 수 있으면 `infinitary.shell.exit_code`로 종료 코드가 붙어요.
  이 스위치는 전체 명령과 그 설명을 `tool_parameters`에 `full_command`와 `description`으로 더하고(`tool_input`에도 똑같이), 프로젝트 기준 상대 폴더를 `infinitary.shell.folder`로 더해요. 명령은 2,000자에서 잘라요.
- `infinitary.shell.job_end`: 백그라운드에서 계속 실행된 명령이 끝날 때.
  `tool_use_id`, `infinitary.shell.job_id`, `infinitary.shell.exit_code`, `success`, `duration_ms`가 붙어요.

Infinitary가 알아보는 키, 토큰, 비밀번호는 자르기 전에 가려지고, 주소의 사용자 이름과 비밀번호는 빠져요.
Claude에서 실행되는 작업은 Infinitary의 `claude_code.tool_result`를 보내지 않아요: 같은 `OTEL_LOG_TOOL_DETAILS`에 따라 Claude Code 자체 클라이언트가 자기 명령마다 하나씩 보내요.

### 감사 이벤트를 SIEM으로 전달하기 {#forward-audit-events-to-your-siem}

컬렉터는 감사 이벤트를 이름으로 골라 SIEM으로 보내고, 나머지는 모두 관측 백엔드로 보낼 수 있어요.
컬렉터의 contrib 배포판용인 이 [OpenTelemetry Collector 예시](/policy/otel-collector.yaml) (`otel-collector.yaml`)가 그렇게 해요:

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

필터는 SIEM의 파이프라인에 감사 이벤트만 남기고, 다른 파이프라인은 여전히 모든 기록을 받아요.
`claude_code.tool_result`에는 Claude Code 자체 클라이언트가 보고하는 다른 도구도 담겨요. 셸 명령만 남기려면 그 줄을 `or (body == "claude_code.tool_result" and attributes["tool_name"] == "Bash")`로 쓰세요.
예시의 주소를 내 주소로 바꾸고, 컬렉터가 실행되는 곳에 `SIEM_TOKEN`을 설정하세요.

### 보고가 멈춘 컴퓨터 알아차리기 {#notice-a-computer-that-stops-reporting}

각 컴퓨터는 Infinitary가 시작될 때와 그 뒤 5분마다 `infinitary.heartbeat`를 보내고, 여기에는 `host.name`, `user.name`, `infinitary.version`으로 버전, `infinitary.policy.digest`로 읽은 정책의 다이제스트, `infinitary.policy.on`으로 정책이 끄는 부분이 붙어요.
컴퓨터가 잠자기 상태이거나 꺼져 있을 거라 예상하는 시간보다 오래 하트비트가 멈춘 컴퓨터, 그리고 다이제스트가 같은 그룹의 나머지와 다른 컴퓨터에 경고를 거세요. 다이제스트가 다르면 누군가 정책을 바꾸거나 없앴다는 뜻이에요.

컬렉터에 연결할 수 없으면 Infinitary는 보낼 것을 최대 7일 또는 100 MB까지 컴퓨터에 보관하고, 컬렉터가 응답하면 보낸 뒤, 버려야 했던 것을 세는 `error.kind` `report_dropped`인 `infinitary.error`를 보내요.
`infinitary.report.waiting`은 대기 중인 묶음을 세므로, 공백 뒤에 한꺼번에 몰려오면 컴퓨터가 조용해진 것이 아니라 장애가 있었다는 뜻이에요.
보내기가 1분 동안 실패하면 설정 → **사용량**이 보고가 컬렉터에 닿지 않는다고 그 사람에게 알려요.

### 감사 로그가 다루지 않는 것 {#what-the-audit-log-leaves-out}

- 스크립트가 시작하는 것처럼 명령 자체의 자식 프로세스: 로그는 일등항해사나 선원이 요청한 명령마다 기록해요.
- 그 사람이 선원들의 브라우저를 잡고 있는 동안 하는 일, 예를 들어 사이트 로그인.
- 요청, 응답, 작업 제목. Claude Code 자체 클라이언트는 평소처럼 `OTEL_LOG_USER_PROMPTS`를 따라요.
- 관리 설정에서 `policyHelper`를 쓰는 컴퓨터, 그리고 관리 설정이 로그를 보내지 않는 컴퓨터.
- 페이지 안의 프레임, 그리고 `about:blank`로의 이동.
- 존재하지 않는 연결에 대한 호출처럼 확인되기 전에 거부된 연동 호출.
- 작업이 끝날 때 멈춘 백그라운드 명령의 종료.
- 비밀 정보 사용과 병합: 비밀 정보는 사용 기록을 따로 보관해요.

## Infinitary는 자체 하네스예요 {#infinitary-is-its-own-harness}

Infinitary는 일등항해사와 선원들이 실행되는 하네스예요.
Infinitary는 다른 프로그램, 즉 Infinitary 안의 Pi와 그 사람이 설치한 Claude Code와 Antigravity 프로그램을 통해 모델을 실행하지만, 선원들을 각 프로그램 자체의 정책에 맡기지는 않아요.
선원들의 규칙은 한 곳, 이 페이지의 정책에서 설정하고, 작업이 어느 모델이나 제공자에서 실행되든 같은 규칙이 적용돼요.

### Claude Code나 Codex 정책 옮겨 오기 {#carry-over-a-claude-code-or-codex-policy}

아래의 각 항목은 함께 적힌 Claude Code나 Codex 설정에 해당하므로, 기존 정책을 여기서 다시 쓸 수 있어요.

- **규칙을 설정하는 곳**
  - Infinitary: 이 페이지의 정책으로, Mac 구성 프로파일, Windows 그룹 정책, 정책 파일 또는 정책 주소로 설정해요.
  - Claude Code: 관리형 설정으로, `managed-settings.json`, 기기 관리 프로파일, Windows 레지스트리 또는 서버 관리형 설정으로 설정해요.
  - Codex: `requirements.toml`과 관리형 구성.
- **여러 곳이 합쳐지는 방식**
  - Infinitary: 모든 곳 중 가장 엄격한 값이 우선하고, 읽을 수 없는 곳은 가장 엄격한 것으로 간주돼요.
  - Claude Code: 관리형 계층이 다른 모든 설정 계층보다 우선해요.
  - Codex: requirements가 구성에서 고를 수 있는 것을 제한해요.
- **허용되는 승인 모드**
  - Infinitary: `allowedApprovalModes`.
  - Claude Code: `permissions.disableBypassPermissionsMode`와 `permissions.disableAutoMode`.
  - Codex: `allowed_approval_policies`와 `allowed_approvals_reviewers`.
- **선원들이 사람에게 묻는 때**
  - Infinitary: **전체 권한**, **자동 검토**, **먼저 묻기** 중 하나인 **선원들의 동작**, 민감하거나 비용이 드는 일에 대한 카드, 그리고 모든 병합에 필요한 그 사람의 클릭.
  - Claude Code: 권한 모드(`defaultMode`)와 `ask` 규칙.
  - Codex: `approval_policy`.
- **자동 검토자의 규칙**
  - Infinitary: `autoReview`.
  - Claude Code: 같은 네 목록을 쓰는 `autoMode`.
  - Codex: Auto-review의 `guardian_policy_config`.
- **선원이 하는 각 동작**
  - Infinitary: 모든 모델에서 모든 동작 전에 하는 한 번의 확인으로, 선원 자신의 사본 안에서의 읽기와 편집은 실행되고 나머지는 승인 모드가 정해요.
  - Claude Code: `PreToolUse` 훅과 권한 규칙(`permissions.allow`, `ask`, `deny`).
  - Codex: 승인 정책과 샌드박스.
- **각 동작을 확인하는 훅**
  - Infinitary: Claude Code 형식의 `hooks`와 `allowManagedHooksOnly`, 모든 모델에 적용돼요.
  - Claude Code: 관리형 설정의 `hooks`와 `allowManagedHooksOnly`.
  - Codex: 해당하는 것이 없어요.
- **선원들이 건드릴 수 있는 것**
  - Infinitary: 각 선원은 프로젝트의 자기 사본에서 작업하고, Infinitary에는 자체 샌드박스가 없어요.
  - Claude Code: `sandbox`와 권한 규칙.
  - Codex: `allowed_permission_profiles` 또는 `allowed_sandbox_modes`.
- **연결하는 외부 도구**
  - Infinitary: 연동으로, 각 동작을 항상, 한 작업에서, 한 번만 허용하거나 매번 물어요.
  - Claude Code: `allowedMcpServers`와 `deniedMcpServers`.
  - Codex: `mcp_servers`.
- **선원들의 브라우저와 다른 기기에서의 연결**
  - Infinitary: `disableBrowser`와 `disableRemoteAccess`.
  - Claude Code와 Codex: 해당하는 것이 없어요.
- **실행되는 모델**
  - Infinitary: 그 사람이 연결한 계정과, 그중에서 Infinitary가 고르는 모델.
  - Claude Code: `model`과 `availableModels`.
  - Codex: `model`.
- **회사를 위한 사용량 기록**
  - Infinitary: 관리형 설정에 있는 Claude Code 보고 설정은 계속 보고하고, `disableUsageConnection`은 그 사람이 직접 설정한 보고를 꺼요.
  - Claude Code: `env` 보고 키와 `otelHeadersHelper`.
  - Codex: `otel`.

Codex의 requirements는 읽지 않아요. Codex 모델은 Pi를 통해 Infinitary 안에서 실행되고, 거기서는 이 페이지의 정책만 적용되기 때문이에요.
기존 Codex 정책은 여기서 다시 쓰세요. 다시 쓰기 전까지 Codex 모델은 이 페이지의 정책만 따라요.

### Claude Code와 Antigravity가 여전히 적용하는 것 {#what-claude-code-and-antigravity-still-enforce}

Infinitary가 모델을 실행할 때 거치는 프로그램 중 두 개는 자체 회사 정책을 가진 완전한 프로그램으로, Infinitary가 무엇을 요청하든 모든 대화 안에서 그 정책을 적용해요.
둘 중 하나에서 실행되는 모델은 이 페이지의 정책과 그 프로그램의 정책, 두 가지를 따르고, Pi를 거치는 모델은 이 페이지의 정책만 따라요.

- **Claude Code**는 모든 대화에서 관리형 설정을 읽어요. `deny`와 `ask` 규칙, 훅, 샌드박스, MCP 서버 목록, 자동 모드의 `autoMode` 규칙, 받아들이는 권한 모드예요.
  Infinitary는 그 설정이 허용하는 모드만 요청해요. 허용되면 권한 우회, 아니면 자동 모드, 그것도 아니면 먼저 묻기 모드이고, 이 모드에서는 읽기와 선원 자신의 사본 안에서의 편집을 뺀 모든 동작이 카드에서 그 사람의 허락을 기다려요.
  서버 관리형 설정은 Claude Code가 시작된 뒤에야 도착할 수 있어요. 그 설정이 권한 우회를 끄면 선원의 Claude Code는 그 설정이 허용하는 모드로 바뀌고, 선원은 계속 일해요.
  Claude Code가 사람에게 맡기려고 멈춰 둔 동작은 카드에서 그 사람이 허락한 뒤에만 실행돼요.
  Claude Code 정책이 자동 모드를 강제하면 Claude 자체의 검토자가 각 동작을 판단하고, 내 `autoReview` 규칙은 그 검토자에게 `autoMode` 설정으로 전달되며, Infinitary의 검토자에게는 따로 묻지 않으므로 검토가 두 번 겹치지 않아요.
  설정 → **일반**에는 권한 우회를 끄는 Claude Code 정책이 표시되고, Claude 선원이 어떤 모드로 일하는지 알려 줘요.
- **Antigravity**는 그 사람의 Google 계정과 Google 약관 아래에서 자체 에이전트 루프를 실행해요.
  모든 동작 전에 Infinitary에 묻고, Infinitary는 다른 모든 모델과 같은 확인으로, **자동 검토**에서는 자체 검토자를 써서 각각에 답해요.
  Antigravity가 스스로 거부한 동작은 계속 거부된 채로 남아요.

Infinitary는 어느 프로그램의 정책도 느슨하게 하지 않아요. 정책을 약하게 하는 설정을 넘기지 않고, 거부된 동작을 다른 방법으로 실행하지도 않아요.
