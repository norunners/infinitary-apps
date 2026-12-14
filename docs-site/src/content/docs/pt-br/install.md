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
title: Instalar
description: Baixe a versão estável do Infinitary para Mac, Linux ou Windows, ou baixe-o para iPhone e iPad na App Store.
---

Baixe a versão estável do Infinitary para [Mac](https://getinfinitary.com/downloads/#macos), [Linux](https://getinfinitary.com/downloads/#linux) ou [Windows](https://getinfinitary.com/downloads/#windows).
Se quiser verificar um download, compare o checksum SHA-256 dele com o que aparece ao lado desse arquivo na página de downloads.

## No Mac {#on-a-mac}

Baixe a **imagem de disco (.dmg)** para Mac com Apple silicon ou com Intel.
Abra-a e arraste o Infinitary para **Aplicativos**.
Se preferir o **ZIP**, abra-o e mova o app Infinitary extraído para **Aplicativos**.

## No Linux {#on-linux}

Escolha o pacote **.deb** para Ubuntu ou Debian, ou o pacote **.rpm** para Fedora ou openSUSE, e abra-o com o instalador de programas do seu sistema.
O openSUSE pergunta antes de instalar um pacote sem assinatura, então lá instale o .rpm pelo terminal com `sudo zypper install --allow-unsigned-rpm ./infinitary-*.rpm`.
Para Arch ou Omarchy, use a receita de pacote do Arch; para NixOS, use a receita do Nix.
Em outros sistemas Linux x64 ou ARM64, baixe o **AppImage**, permita que ele seja executado como programa nas propriedades do arquivo e depois abra-o.
Um AppImage não permite que seu computador confirme que é você, então os usos de segredos da sua tripulação só podem ser permitidos nele a partir de um celular, Mac ou PC com Windows que os aprove; os pacotes .deb, .rpm e Arch confirmam você no próprio computador.

## No Windows {#on-windows}

O Infinitary para Windows é experimental.
Baixe o **instalador (.exe)** para um PC com Windows 11 e processador Intel ou AMD de 64 bits.
O instalador ainda não é assinado com um certificado que a Microsoft verifica, então o Windows não conhece o editor dele e avisa duas vezes antes de instalar:

1. Se o seu navegador disser que o arquivo não é baixado com frequência, escolha **Manter** e depois **Manter assim mesmo**.
2. Quando você o abre, o Windows diz “O Windows protegeu o computador” com um editor desconhecido.
   Escolha **Mais informações** e depois **Executar assim mesmo**.

Se o Controle Inteligente de Aplicativos estiver ativado, o Windows bloqueia esta versão e não oferece como executá-la.
Mantenha o Controle Inteligente de Aplicativos ativado e espere a versão assinada.

O instalador instala o Infinitary só para você, adiciona-o ao menu Iniciar e o abre.
Se o seu PC não tiver o Git for Windows, o Infinitary oferece instalá-lo na primeira abertura, porque sua tripulação precisa dele.

## No iPhone e no iPad {#on-iphone-and-ipad}

Baixe o Infinitary para iPhone e iPad na [App Store](https://apps.apple.com/app/infinitary/id6838484382).
Para experimentar as versões novas antes, [envie um e-mail para help@getinfinitary.com para entrar no TestFlight](mailto:help@getinfinitary.com?subject=Infinitary%20TestFlight%20request).
Veja [iPhone e iPad](/pt-br/iphone-and-ipad/) para saber como conectar-se ao seu computador.

## Do que você precisa {#what-you-need}

- **Um computador.**
  Um Mac com macOS 12 ou posterior, um computador Linux com processador x64 ou ARM64, ou um PC com Windows 11 e processador x64 (experimental).
- **Uma assinatura de IA.**
  Seu imediato precisa de pelo menos uma assinatura que consiga responder: Codex, Grok, Claude, Kimi Code, Copilot, OpenCode Go, OpenRouter com uma chave de API, ou Amazon Bedrock com seu login da AWS.
- **Claude Code, para o Claude.**
  Se você usa uma assinatura do Claude, instale primeiro o Claude Code nesse computador.
  O Infinitary usa o Claude Code que você instalou.

## Sua primeira abertura {#your-first-launch}

1. Abra o Infinitary.
   A janela dá as boas-vindas e mostra um botão para cada provedor.
2. Escolha seu provedor e faça login do jeito que ele pedir: no navegador, com um código ou com uma chave que você cola.
3. Quando uma assinatura consegue responder, a caixa de mensagem se abre e seu imediato está pronto.

Configure seu imediato em um computador que fique ligado o máximo possível.
Seus outros dispositivos precisam do seu imediato acordado.

Para atualizar ou remover o Infinitary depois, veja [Atualizar e remover o Infinitary](/pt-br/update-and-remove/).
Se algo não funcionar, veja [Obter ajuda](/pt-br/get-help/).
