---
source:
  start:
    "78e6646d23bafc62"
  "#when-a-new-version-is-out":
    "d311cf916f598c83"
  "#a-mac-copy-from-the-downloads-page":
    "fd5b2b314d8b1410"
  "#a-mac-copy-from-homebrew":
    "c6ad36d0920072a7"
  "#linux":
    "e0ce30057f1435ea"
  "#windows":
    "87eab9a58ad7fddf"
  "#stable-or-alpha":
    "0f0cd436ad84740e"
  "#your-other-computers-and-your-phone":
    "1405c36a95fea1a7"
  "#remove-infinitary":
    "6e29f8f528dc984c"
  "#what-deletes-your-saved-work":
    "349e8a9a01aed78c"
  "#reset-infinitary":
    "a7ac295a17a2ec48"
title: Atualizar e remover o Infinitary
description: Como cada tipo de instalação recebe uma nova versão estável e como remover o Infinitary mantendo seu trabalho salvo.
---

O Infinitary procura uma nova versão estável a cada poucas horas.
Procurar não baixa nada, e nada é instalado até você escolher.
Uma atualização mantém seu trabalho salvo.

## Quando sai uma nova versão {#when-a-new-version-is-out}

Um botão redondo com uma seta para baixo aparece no canto superior direito da janela.
Pare o ponteiro sobre ele para ler “Atualização disponível” e o número da nova versão, e aperte-o para ver o que fazer em seguida.
Ajustes → **Geral** mostra o mesmo, em **Versão**.

Para verificar você mesmo, use qualquer uma destas opções:

- **Verificar atualizações** em **Versão**, em Ajustes → **Geral**.
- **Verificar atualizações** na busca de comandos.
- No Mac, **Verificar Atualizações…** no menu Infinitary.

O que fazer em seguida depende de como você instalou o Infinitary.

## Uma cópia para Mac da página de downloads {#a-mac-copy-from-the-downloads-page}

1. Aperte **Atualizar e reiniciar**.
2. O Infinitary baixa a nova versão e verifica o checksum e a assinatura da Apple dela.
3. Ele salva o trabalho da sua tripulação.
   O trabalho em andamento termina primeiro o que está rodando, então nada se perde.
4. O Infinitary reinicia na nova versão e retoma o trabalho que a atualização pausou.

Enquanto ele espera pelo trabalho em andamento, **Atualizar mais tarde** deixa a atualização para quando você a escolher de novo.
Seu trabalho continua.

Se ainda houver trabalho rodando depois de 2 minutos, o Infinitary o para onde está e atualiza.
Esse trabalho continua depois do reinício.

Se o Infinitary não conseguir terminar de reiniciar, o botão mostra **Reiniciar**.
Aperte-o de novo quando o trabalho em andamento parar.

O Infinitary só se atualiza a partir de Aplicativos.
Se ele estiver rodando a partir da imagem de disco, arraste-o para Aplicativos, ejete a imagem de disco e abra a cópia em Aplicativos.

## Uma cópia para Mac do Homebrew {#a-mac-copy-from-homebrew}

Uma cópia que você instalou com o Homebrew é atualizada pelo Homebrew.
O aviso mostra o comando, com **Copiar comando**:

```sh wrap
brew update && brew upgrade --cask infinitary-labs/tap/infinitary
```

Execute-o no Terminal.
O Homebrew fecha o Infinitary enquanto o substitui, então abra o Infinitary de novo quando ele terminar.

## Linux {#linux}

- **Ubuntu, Debian, Fedora e openSUSE**, a partir do pacote .deb ou .rpm: aperte **Instalar**.
  O Infinitary baixa a nova versão, verifica-a, salva o trabalho da sua tripulação e pede sua senha, depois inicia de novo.
  Para ele parar de pedir sua senha, marque uma vez **A partir de agora, instalar atualizações sem senha** ao lado de **Instalar**.
  Sua senha é pedida só essa vez, e as próximas atualizações são instaladas sem senha, também a partir de outro computador e em um computador que você adicionou.
  Em um computador sem tela, execute uma vez em um terminal lá a linha que Ajustes → **Geral** mostra em **Versão**, com **Copiar linha**.
  **Desativar** em **Versão** volta a pedir a senha a partir da próxima atualização, e remover o Infinitary remove a permissão.
- **Um AppImage**: aperte **Instalar**.
  O Infinitary substitui o arquivo AppImage pela nova versão e inicia de novo, sem senha.
  Ele precisa poder alterar a pasta em que o AppImage está.
- **Arch, Omarchy e NixOS** são atualizados pelo próprio gerenciador de pacotes.
  O aviso mostra o comando, com **Copiar comando**; execute-o em um terminal.

Se a instalação não puder terminar, nada muda e o trabalho da sua tripulação continua.
O aviso então mostra um comando que instala a mesma versão manualmente.

## Windows {#windows}

1. Aperte **Atualizar e reiniciar**.
2. O Infinitary baixa o novo instalador, verifica o checksum dele e salva o trabalho da sua tripulação.
3. O Infinitary fecha, o instalador o substitui e o Infinitary abre de novo na nova versão.

Se a instalação não puder terminar, nada muda e o trabalho da sua tripulação continua.

## Estável ou alfa {#stable-or-alpha}

Ajustes → **Geral** tem uma linha **Canal de atualização** em **Versão** em uma cópia de Mac da página de downloads, no Windows e no Linux a partir do pacote .deb ou .rpm ou de um AppImage.
**Estável** segue as versões publicadas, e **Alfa** inclui versões antecipadas.
Trocar de canal nunca instala uma versão mais antiga: em uma alfa mais nova que a última estável, **Estável** espera a próxima estável.
Uma cópia do Homebrew, Arch, Omarchy ou NixOS segue o canal que o pacote dela instalou.

## Seus outros computadores e seu celular {#your-other-computers-and-your-phone}

Um computador que você adicionou é atualizado a partir do computador onde fica o seu imediato.
Quando ele se conecta em uma versão mais antiga, recebe sozinho a versão desse computador.
O trabalho em andamento dele é salvo primeiro e continua depois.
Quando ele não consegue se atualizar sozinho, por exemplo porque a atualização pede uma senha lá, um cartão pergunta a você.
Um computador Ubuntu ou Fedora cujas atualizações são instaladas sem senha, como em Linux acima, se atualiza sozinho.
Até ele ser atualizado, uma tarefa que precisa da versão mais nova lá espera: ela continua aberta, a Atividade diz uma vez que ela espera a atualização desse computador, e ela continua sozinha assim que ele for atualizado.
Em Ajustes → **Dispositivos**, um computador em outra versão mostra **Igualar** na linha dele.
Aperte para levar esse computador à versão deste computador, seja ela mais nova ou mais antiga.

O app aberto em um computador que controla o seu imediato segue a mesma versão.
Quando ele é mais antigo, obtém essa versão sozinho e reinicia nela quando ninguém o estiver usando lá.
A linha dele em Ajustes → **Dispositivos** diz até onde ele chegou, e **Atualizar app** obtém a versão na hora.
As palavras digitadas lá e ainda não enviadas seguram o reinício até serem enviadas ou apagadas.
Uma cópia do Homebrew executa a atualização do Homebrew assim que o Homebrew oferece essa versão, e um AppImage substitui o próprio arquivo.
Quando esse app não consegue se atualizar sozinho, como uma cópia de um pacote .deb ou .rpm, que pede uma senha, a linha dele e um cartão dizem o que fazer lá.

De um computador que controla o seu imediato, você também pode atualizar o computador onde fica o seu imediato.
Ajustes → **Geral** tem uma linha para o Infinitary nesse computador.
Quando esse computador tiver uma atualização pronta, aperte **Atualizar** seguido do nome dele.
O Infinitary pergunta primeiro: ele nomeia o trabalho em andamento que termina antes do reinício e diz que alguém precisa estar nesse computador se a nova versão não iniciar.
Enquanto esse trabalho é salvo, **Atualizar mais tarde** deixa a atualização para depois.
Seu celular também pode iniciar essa atualização, depois de perguntar a você primeiro.
Veja [Seus outros computadores](/pt-br/your-other-computers/) e [iPhone e iPad](/pt-br/iphone-and-ipad/).

## Remover o Infinitary {#remove-infinitary}

Remover o app deixa seu trabalho salvo no lugar, então instalar o Infinitary de novo retoma de onde você parou.
Se este computador roda trabalho para outro, aperte **Sair** em Ajustes → **Dispositivos** primeiro.

- **Uma cópia para Mac da página de downloads**: feche o Infinitary e mova-o de Aplicativos para o Lixo.
- **Uma cópia para Mac do Homebrew**: execute `brew uninstall --cask infinitary` no Terminal.
  Nunca acrescente `--zap`: isso exclui seu trabalho salvo.
- **Linux**: remova o pacote com o instalador de programas ou o gerenciador de pacotes que você usou para instalá-lo.
  Para um AppImage, exclua o arquivo.
- **Windows**: em Configurações do Windows → **Aplicativos** → **Aplicativos instalados**, escolha **Desinstalar** no menu do Infinitary.

Seu trabalho salvo fica em `~/Library/Application Support/infinitary` no Mac, em `~/.config/infinitary` no Linux e em `%APPDATA%\infinitary` no Windows.

### O que exclui seu trabalho salvo {#what-deletes-your-saved-work}

Estes excluem essa pasta, e o que o Infinitary guardava nela vai junto:

- `brew uninstall --zap`.
- Um app desinstalador que também remove os arquivos de suporte de um app.
- Mover a própria pasta para o Lixo, ou excluí-la.
- **Redefinir o Infinitary**, que existe para recomeçar do zero: veja [Redefinir o Infinitary](#reset-infinitary).

Em um computador que roda trabalho para outro, essa pasta guarda a chave do próprio computador, as cópias de trabalho dele e os arquivos das tarefas dele.
Sem ela, o computador entra de novo como uma entrada nova, e o trabalho que ele ainda não tinha trazido fica perdido.
Veja [Um computador aparece duas vezes](/pt-br/troubleshooting/#a-computer-is-listed-twice).

## Redefinir o Infinitary {#reset-infinitary}

**Redefinir o Infinitary**, uma linha em Ajustes → **Geral**, deixa o Infinitary neste computador como estava logo depois de instalado, e mantém o app.
Ele apaga tudo o que o Infinitary guarda neste computador, incluindo tarefas, logins, Segredos, ajustes e dispositivos pareados.
Os projetos nas suas próprias pastas mantêm todos os arquivos e commits.
Para apagar só as tarefas, use **Excluir dados das tarefas**, a linha acima dela.

1. Aperte **Redefinir**.
   O Infinitary diz o que apaga e quantas tarefas abertas param.
2. Aperte **Redefinir o Infinitary**, ou **Manter tudo** para não mudar nada.
3. Confirme que é você do jeito que seu computador pedir, por exemplo com Touch ID ou sua senha.
4. O Infinitary encerra e depois abre na tela de boas-vindas, como se tivesse acabado de ser instalado.

Um computador que roda trabalho para outro sai desse outro como parte da redefinição.
Em um computador que controla o seu imediato, a linha redefine o Infinitary nos dois computadores: este e o computador onde fica o seu imediato.
Se aquele computador não responder, nada é redefinido em nenhum dos dois.

Quando o Infinitary não consegue abrir, você ainda pode redefini-lo: veja [O Infinitary não conseguiu iniciar](/pt-br/troubleshooting/#infinitary-could-not-start).
