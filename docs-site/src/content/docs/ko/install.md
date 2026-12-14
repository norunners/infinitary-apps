---
source:
  start:
    "c66c3127740a6480"
  "#on-a-mac":
    "41e34bebe6aafab9"
  "#on-linux":
    "fde4398c6d62f791"
  "#on-windows":
    "58efc96df0345ded"
  "#on-iphone-and-ipad":
    "37bf114272f9b390"
  "#what-you-need":
    "8edaeb9a7c639d07"
  "#your-first-launch":
    "fb31037e15ecc404"
title: 설치
description: Mac, Linux 또는 Windows용 Infinitary 안정 버전을 내려받거나, iPhone과 iPad용을 App Store에서 받으세요.
---

[Mac](https://getinfinitary.com/downloads/#macos), [Linux](https://getinfinitary.com/downloads/#linux) 또는 [Windows](https://getinfinitary.com/downloads/#windows)용 Infinitary 안정 릴리스를 내려받으세요.
내려받은 파일을 확인하고 싶다면, 그 SHA-256 체크섬을 다운로드 페이지에서 그 파일 옆에 표시된 값과 비교하세요.

## Mac에서 {#on-a-mac}

Apple 실리콘 Mac이나 Intel Mac에 맞는 **디스크 이미지(.dmg)** 파일을 내려받으세요.
파일을 열고 Infinitary를 **응용 프로그램**으로 끌어다 놓으세요.
대신 **ZIP**을 고른 경우, 압축을 풀고 꺼낸 Infinitary 앱을 **응용 프로그램**으로 옮기세요.

## Linux에서 {#on-linux}

Ubuntu나 Debian이라면 **.deb** 패키지를, Fedora나 openSUSE라면 **.rpm** 패키지를 고르고, 시스템의 소프트웨어 설치 프로그램으로 여세요.
openSUSE는 서명이 없는 패키지를 설치하기 전에 확인을 요청하므로, openSUSE에서는 터미널에서 `sudo zypper install --allow-unsigned-rpm ./infinitary-*.rpm`으로 .rpm을 설치하세요.
Arch나 Omarchy에서는 Arch 패키지 레시피를, NixOS에서는 Nix 레시피를 쓰세요.
다른 x64 또는 ARM64 Linux 시스템에서는 **AppImage**를 내려받고, 파일 속성에서 프로그램으로 실행하도록 허용한 다음 여세요.
AppImage에서는 컴퓨터가 선장님 본인인지 확인할 수 없어서, 그곳에서는 선원들의 비밀 정보 사용을 승인하는 휴대폰, Mac 또는 Windows PC에서만 허용할 수 있어요. .deb, .rpm, Arch 패키지는 컴퓨터 자체에서 본인을 확인해요.

## Windows에서 {#on-windows}

Windows용 Infinitary는 실험 버전이에요.
Intel 또는 AMD 64비트 프로세서를 쓰는 Windows 11 PC용 **설치 프로그램(.exe)**을 내려받으세요.
설치 프로그램이 아직 Microsoft가 확인하는 인증서로 서명되지 않아서, Windows는 게시자를 알지 못하고 설치 전에 두 번 경고해요.

1. 브라우저가 이 파일은 일반적으로 다운로드되지 않는다고 하면 **유지**를 고른 다음 **그래도 계속**을 고르세요.
2. 파일을 열면 Windows가 알 수 없는 게시자라며 "Windows의 PC 보호"를 보여 줘요.
   **추가 정보**를 고른 다음 **실행**을 고르세요.

스마트 앱 컨트롤이 켜져 있으면 Windows가 이 빌드를 차단하고 실행할 방법을 주지 않아요.
스마트 앱 컨트롤은 켜 둔 채로 서명된 빌드를 기다려 주세요.

설치 프로그램은 Infinitary를 선장님 한 사람만 쓰도록 설치하고, 시작 메뉴에 추가한 뒤 열어요.
PC에 Git for Windows가 없으면 선원들에게 필요하기 때문에 Infinitary가 처음 실행될 때 설치를 제안해요.

## iPhone과 iPad에서 {#on-iphone-and-ipad}

iPhone과 iPad용 Infinitary는 [App Store](https://apps.apple.com/app/infinitary/id6838484382)에서 받을 수 있어요.
새 버전을 먼저 써 보려면 [help@getinfinitary.com으로 메일을 보내 TestFlight에 참여하세요](mailto:help@getinfinitary.com?subject=Infinitary%20TestFlight%20request).
컴퓨터에 연결하는 방법은 [iPhone과 iPad](/ko/iphone-and-ipad/)를 보세요.

## 필요한 것 {#what-you-need}

- **컴퓨터.**
  macOS 12 이상의 Mac, x64 또는 ARM64 프로세서를 쓰는 Linux 컴퓨터, 또는 x64 프로세서를 쓰는 Windows 11 PC(실험 버전)예요.
- **AI 구독.**
  일등항해사에게는 답할 수 있는 구독이 하나 이상 필요해요: Codex, Grok, Claude, Kimi Code, Copilot, OpenCode Go, API 키를 쓰는 OpenRouter, 또는 AWS 로그인을 쓰는 Amazon Bedrock이에요.
- **Claude를 쓴다면 Claude Code.**
  Claude 구독을 쓴다면, 먼저 그 컴퓨터에 Claude Code를 설치하세요.
  Infinitary는 설치된 Claude Code를 사용해요.

## 처음 실행 {#your-first-launch}

1. Infinitary를 여세요.
   창이 환영 인사를 하고 제공자마다 버튼을 보여 줘요.
2. 제공자를 고르고, 그 제공자가 요청하는 방식으로 로그인하세요: 브라우저에서, 코드로, 또는 붙여 넣는 키로요.
3. 구독이 답할 수 있게 되면 메시지 상자가 열리고 일등항해사가 준비돼요.

일등항해사는 되도록 계속 켜져 있는 컴퓨터에 설정하세요.
다른 기기들은 일등항해사가 깨어 있어야 해요.

나중에 Infinitary를 업데이트하거나 제거하려면 [Infinitary 업데이트와 제거](/ko/update-and-remove/)를 보세요.
무언가 잘 안 되면 [도움 받기](/ko/get-help/)를 보세요.
