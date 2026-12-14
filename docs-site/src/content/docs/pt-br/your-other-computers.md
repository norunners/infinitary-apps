---
source:
  start:
    "1f791b6a915fd394"
  "#the-computer-where-your-first-mate-lives":
    "4b2f3b5445024d6a"
  "#add-a-computer":
    "4c6a82734bedff90"
  "#control-your-first-mate-from-another-computer":
    "c2534d300cf2cdb3"
  "#keep-several-first-mates":
    "c68466f31df2f3f3"
  "#rename-a-computer":
    "b1feef273d5da84f"
  "#choose-what-a-computer-can-do":
    "43c4df03c159b3ad"
  "#add-a-computer-that-only-takes-work":
    "5984b9c3f468ad3f"
  "#a-computer-that-runs-work":
    "356750b387362295"
  "#disk-space-on-a-computer-that-runs-work":
    "3f75e051c41b4c21"
  "#move-a-task-to-another-computer":
    "459a5044ad06307a"
  "#files-on-another-computer":
    "d6e1536f63b7c2d1"
  "#move-your-first-mate":
    "3e9c477acdc6339b"
  "#keep-a-copy-on-another-computer":
    "99f32f246ccf2f87"
  "#take-over":
    "e9f0cebe983eee11"
  "#if-the-lost-computer-comes-back":
    "9fb9c31ba707d999"
  "#how-computers-find-each-other":
    "cab0d4fde406a671"
  "#reach-your-first-mate-at-another-address":
    "a353ca76b8c6dcc7"
  "#built-in-tailscale":
    "63ac9f52dd4d636a"
title: Seus outros computadores
description: Adicione seus outros computadores para controlar seu imediato de qualquer um deles, deixar que eles rodem o trabalho dos seus projetos e manter uma cópia que possa assumir.
---

Se sua organização desativar o acesso remoto em um computador gerenciado, apenas a janela e a linha de comando dele podem acessar o imediato e a tripulação. Os dispositivos emparelhados continuam na lista e podem se reconectar quando a restrição for removida.

Seu imediato mora em um computador.
As tarefas, os cartões e a conversa dele ficam lá.
De qualquer computador que você adicionar, você pode controlar seu imediato, e qualquer computador que você adicionar pode rodar o trabalho de um projeto.

Você encontra tudo isso em Ajustes → **Dispositivos**, em **Seus dispositivos**.
Abra os Ajustes com ⌘, (Ctrl+, no Linux e no Windows).

## O computador onde seu imediato mora {#the-computer-where-your-first-mate-lives}

Escolha um computador que fique ligado o máximo possível.
Seus outros computadores e seu celular precisam dele acordado, com o Infinitary aberto.

Enquanto ele estiver em repouso ou fora de alcance:

- Outro computador mostra a última coisa que viu e diz “As alterações estão desativadas”.
  Uma mensagem que você digita lá não é enviada, e suas palavras ficam na caixa de mensagem até aquele computador voltar.
- As automações só rodam enquanto o Infinitary estiver aberto lá e o computador estiver acordado.
  Uma execução perdida nesse meio-tempo acontece uma vez quando ele volta.

## Adicionar um computador {#add-a-computer}

1. No computador onde seu imediato mora, abra Ajustes → **Dispositivos**.
2. Pressione **+ Um computador**.
3. Digite o endereço do outro computador e pressione **Adicionar**.

Adicionar um computador pelo endereço é o jeito de começar: este computador depois mantém o outro atualizado e chega até ele sozinho, sem precisar ir até lá depois da configuração.
Digite o endereço que você usa com SSH para o outro computador, como `you@mini.local`.
O Login Remoto precisa estar ativado lá; no Linux, o servidor SSH dele.
Os computadores da mesma rede aparecem em **Nesta rede**, para você escolher um.
Você também pode pedir ao seu imediato para adicionar um computador, e ele recomenda o endereço.

Em um Mac novo ou em um computador Linux x64 ou ARM64 novo, a primeira abertura do Infinitary mostra o endereço a digitar: escolha **Configurar pelo computador do seu imediato**.
Ela mostra primeiro o endereço deste computador na rede privada, como o do Tailscale, e depois o endereço dele na rede local, cada um com **Copiar**.
Assim que o computador onde seu imediato mora adicioná-lo, essa janela abre seu imediato sozinha, desde que nada tenha sido configurado nela ainda.
Uma janela em que você já fez login, adicionou um projeto ou conversou com o imediato dela mantém o próprio imediato, e o mesmo vale para uma janela ao lado de um Infinitary que você mesmo iniciou pelo Terminal.
Se o Infinitary estava fechado naquele computador quando ele foi adicionado, ele abre seu imediato na próxima vez que iniciar, seja o que for que tenha sido configurado nele.
Um PC com Windows entra com **Colar o link dele**.

Abaixo do endereço, **Não dá para ativar o Login Remoto lá?** oferece outros dois jeitos.
Cada um adiciona um computador que pode fazer o que dizem os interruptores acima deles (veja [Adicione um computador que só aceita trabalho](#add-a-computer-that-only-takes-work)).

**Colar um link no Infinitary de lá**, quando você está naquele computador, ou quando ele é um PC com Windows.
Copie o link e abra o Infinitary no outro computador pela primeira vez.
Em **Seu imediato está em outro computador**, escolha **Colar o link dele**, cole-o e pressione **Continuar**.
O Infinitary pergunta uma vez se você quer controlar seu imediato de lá; pressione **Controlar daqui**.

**Executar um comando lá**, quando você consegue digitar no Terminal de lá, mas o Login Remoto está desativado.
Copie o comando e rode-o uma vez no Terminal do outro computador, como o usuário que deve rodar o trabalho dele.
Ele baixa o Infinitary deste computador, então os dois precisam estar na mesma rede.

Quando seu imediato mora em um PC com Windows, **+ Um computador** oferece só o link e o comando.

Um link ou comando funciona uma vez, por dez minutos, e você pode pressionar **Parar** antes disso.
Você também pode entrar a partir do outro computador: na primeira abertura dele, escolha **Entrar pelo endereço** e digite o endereço do computador onde seu imediato mora.

## Controlar seu imediato de outro computador {#control-your-first-mate-from-another-computer}

Depois que um computador entra, abrir o Infinitary nele mostra seu imediato.
O topo da janela mostra o nome daquele computador depois de um ponto; deixe o ponteiro sobre o ponto, ou chegue até ele com Tab, para ler “Controlando” e esse nome.
Seus cartões, tarefas e conversa ficam no computador onde seu imediato mora.

Cada computador mantém sua própria Aparência, seu Teclado e seus Painéis.
Seus próprios temas e estilos de música são a exceção: todos os computadores mostram os mesmos, guardados no computador onde seu imediato vive, e cada computador continua escolhendo qual usa e qual toca.
Quando você pede ao seu imediato para mudar um desses ajustes a partir de um computador, ele lê e muda nesse computador, a menos que você cite outro.
As outras seções dos Ajustes são lidas e alteradas no computador onde seu imediato mora.
Um painel que muda ajustes, como **Lotes**, também funciona lá: os ajustes do seu imediato mudam no computador onde ele mora, e a aparência própria deste computador muda neste computador.
Ajustes que só o computador onde seu imediato mora tem, como abrir ao iniciar a sessão, ficam de fora lá.

Para parar, abra Ajustes → **Dispositivos** nesse computador e pressione **Sair**.
Para desligar um computador do computador onde seu imediato mora, abra o menu dele, os três pontos na linha dele, e escolha **Remover**.
Um computador que só controla seu imediato precisa de um novo link para voltar.

## Manter vários imediatos {#keep-several-first-mates}

Um computador pode manter vários imediatos, como o seu e um em outro computador, e a janela mostra um de cada vez.
Para adicionar um, abra os Ajustes → **Dispositivos** e, em **Adicionar outro imediato**, escolha **Colar o link dele** ou **Entrar pelo endereço**.
Seus outros imediatos continuam, e um imediato neste computador segue rodando.
Na primeira abertura, quando nada foi configurado ainda, entrar substitui o imediato próprio deste computador, e a pergunta antes de entrar diz o que acontece.
Um computador que tem seu próprio imediato, ou executa trabalho para um, só controla os imediatos que adiciona, e o trabalho deles não roda ali.

Com mais de um, o canto superior esquerdo da janela mostra o nome do imediato exibido.
Clique nele, ou use ⌘I (Ctrl+I no Linux e no Windows), para trocar: o menu lista cada imediato e se ele responde daqui, depois **Adicionar outro imediato** e **Gerenciar imediatos**.
Cada imediato que você mantém e não está exibido envia seus cartões para cá como notificações, cada uma com o nome dele; clique em uma para exibir esse imediato e o cartão.

A linha de cada imediato em Ajustes → **Dispositivos** oferece **Sair**, esteja ele exibido ou não.
Ao sair do exibido, a janela mostra o que você exibia antes.

## Renomear um computador {#rename-a-computer}

Cada computador que você adiciona, seu celular e o computador onde seu imediato mora podem ter um nome escolhido por você.
Abra o menu da linha dele, os três pontos, e escolha **Renomear**, ou peça ao seu imediato para renomeá-lo.
Digite o nome e pressione Enter: todos os lugares do Infinitary passam a mostrá-lo, e o nome próprio dele continua selecionando-o quando você pede por ele.
Deixe o nome vazio para voltar ao nome próprio dele.
Um nome que outro dos seus dispositivos já mostra é recusado.

## Escolha o que um computador pode fazer {#choose-what-a-computer-can-do}

Cada computador da sua lista tem interruptores em **O que ele pode fazer**, na linha dele em Ajustes → Dispositivos.
**Pode controlar seu imediato**: o Infinitary aberto lá mostra seu imediato e os cartões dele.
Desative, e as janelas desse computador são cortadas na hora; ele continua na sua lista e continua executando trabalho.
**Pode aceitar trabalho**: novas tarefas podem começar lá.
Desative, e as tarefas que já estão lá terminam lá, nenhuma tarefa nova começa lá, e os projetos dele rodam no computador onde seu imediato mora.
Desativar um interruptor pergunta antes, e desativar o último que restar de **Pode controlar seu imediato**, **Pode aceitar trabalho** e **Pode executar seu imediato** (abaixo) pergunta se você quer remover o computador.
Um interruptor que um computador não pode usar fica desativado e diz por quê: um celular só controla, por exemplo.

No computador onde seu imediato mora, um computador que roda trabalho tem mais dois interruptores:

- **Pode executar seu imediato**: ele mantém uma cópia ao vivo do seu imediato, para poder [assumir](#take-over).
- **Executa seu imediato**: seu imediato roda lá.
  Só um computador o executa, e esse computador sempre pode controlá-lo e executá-lo.
  Ative-o em outro computador para [mudar seu imediato](#move-your-first-mate) para lá.

Nenhum interruptor espera por outro.
No computador que executa seu imediato, desativar **Executa seu imediato**, **Pode executar seu imediato** ou **Pode controlar seu imediato** pergunta antes para qual computador seu imediato se muda.

### Adicione um computador que só aceita trabalho {#add-a-computer-that-only-takes-work}

**+ Um computador** mostra os mesmos dois interruptores em **O que ele pode fazer**, os dois ativados, acima do endereço, do link e do comando.
Para adicionar um computador que só roda o trabalho dos seus projetos, desative **Pode controlar seu imediato** ali e depois adicione-o pelo endereço, por um link ou por um comando.
Para adicionar um que só controla seu imediato, desative **Pode aceitar trabalho** em vez disso.
Não dá para desativar os dois: desativar o que ainda está ativado ativa o outro.

O computador entra com o que você escolheu, nada além disso.
O link dele avisa isso onde você o cola, e **Aceitar trabalho para ele** substitui **Controlar daqui**; o comando avisa no Terminal; a Atividade avisa quando ele entra.
Um computador que já tem um imediato próprio só pode entrar para controlar o seu, então um link que só aceita trabalho não funciona lá.
Aqui você não escolhe se seu imediato se muda para esse computador: depois que ele entrar, você escolhe isso na linha dele.
Você também pode pedir ao seu imediato um computador que só aceita trabalho; o cartão dele abre **+ Um computador** com esse interruptor já desativado.

## Um computador que roda trabalho {#a-computer-that-runs-work}

Qualquer computador que você adicionar pode rodar o trabalho de um projeto, sem nenhuma janela aberta lá.
Ele faz login nas próprias assinaturas, e uma tarefa que roda lá usa só essas.
Faça login dele em uma assinatura em Ajustes → **Inteligência**, onde os logins de cada computador aparecem sob o nome dele.
Depois dê um projeto a ele.

Em Ajustes → **Projetos**, abra um projeto e defina **Roda em**: **Automático**, **Este computador** ou um de **Seus computadores**.
Enquanto aquele computador estiver fora de alcance, as tarefas do projeto esperam, e nunca rodam neste computador no lugar dele.

Um computador também pode rodar trabalho como outro usuário no computador onde seu imediato mora.
Pressione **+ Rodando como outro usuário** para criar o comando dele.

Remover um computador que roda trabalho traz de volta primeiro o trabalho não mesclado dele.

**Reiniciar o Infinitary** na linha de um computador inicia o Infinitary lá de novo, como fechar e abrir, sem mudar nada lá.
O trabalho da tripulação dele é salvo primeiro, por no máximo um minuto, e **Reiniciar mais tarde** desiste do reinício enquanto salva.
Um computador que você adicionou pelo endereço reinicia pelo seu SSH, o que funciona mesmo quando o Infinitary lá está travado.
Seu imediato também pode reiniciar um quando você pede.

Seu imediato sabe quais dos seus computadores ele alcança com sua chave SSH: os que você adicionou pelo endereço.
Um computador em que o Infinitary precisou colocar a própria chave com uma senha não está entre eles.
Em um deles, ele usa primeiro ações dos Ajustes, como atualizar ou reiniciar.
Para um passo que nenhuma ação cobre, como ler um registro lá, ele inicia uma tarefa no computador onde mora, que faz só esse passo pelo seu SSH e deixa todo o resto lá como está.

Um computador Linux vinculado que executa o Infinitary a partir de um pacote pode se atualizar sozinho se conseguir executar uma cópia sem desativar a sandbox.
Em Dispositivos, ele aparece como executando sua própria cópia do Infinitary.
O pacote e o comando `infinitary` permanecem na versão instalada. Remover o computador apaga a cópia e mantém o pacote.
Se o computador não puder manter sua própria cópia, atualizar o pacote do Ubuntu ainda exige um clique e a senha da conta.

## Espaço em disco em um computador que executa tarefas {#disk-space-on-a-computer-that-runs-work}

A Atividade avisa uma vez quando o disco pode ficar cheio em até duas horas ou tem menos de 20 GiB livres, mesmo quando a tripulação não está trabalhando.
Seu imediato avisa o tripulante cuja tarefa está gravando o arquivo ou consulta você se a tripulação não puder agir.
Um aviso não impede que novas tarefas sejam iniciadas.
Se o espaço livre em um Mac cair abaixo de 10 GiB, o Infinitary pode pausar um programa de uma tarefa cujo arquivo continua crescendo e ocuparia todo o disco em 30 minutos.
A atividade e o registro da tarefa mostram qual programa foi pausado. As outras tarefas continuam, e nada é pausado quando o pouco espaço livre permanece estável.
O tripulante pode encerrar ou retomar o programa. O Infinitary nunca o retoma automaticamente.

## Mover uma tarefa para outro computador {#move-a-task-to-another-computer}

Uma tarefa iniciada pode ir para outro computador que roda trabalho.
Abra o registro dela, pressione **Mover para um computador** e escolha para onde ela vai.
Ela mantém a chave, o branch, os arquivos e o registro.
A tarefa muda assim que o tripulante dela termina o que está fazendo; até lá, você pode pressionar **Cancelar mudança**.

## Arquivos em outro computador {#files-on-another-computer}

Um tripulante pode copiar um arquivo de outro dos seus computadores para a tarefa dele, para lê-lo.
Ele só lê: nada é escrito em outro computador.
Cada cópia acrescenta uma linha à Atividade da tarefa, com o nome do arquivo e o computador de onde ele veio.

## Mudar seu imediato de computador {#move-your-first-mate}

Ative **Executa seu imediato** na linha de um computador que roda trabalho para levar seu imediato para lá.
Uma lista mostra antes qualquer coisa que esteja no caminho, e só **Mudar agora** começa a mudança.
A lista também verifica se seus outros dispositivos alcançariam seu imediato lá: aquele computador escuta por um momento em cada endereço que daria a eles, e este o chama lá.
Com o Tailscale integrado ligado lá, ele também escuta pelo Tailscale, e este computador tenta esse endereço pelo próprio Tailscale integrado; quando um endereço responde, a lista o nomeia e diz se respondeu pelo Tailscale.
Quando nenhum responde, a lista nomeia cada endereço e o motivo, e **Mudar agora** fica desligado; se o firewall daquele computador pode bloquear seus dispositivos, a lista mostra o comando que os deixa entrar.
Se você souber outro endereço para esse computador, como uma porta encaminhada, escolha **Informar outro endereço**, digite-o e selecione **Verificar**.
Se o novo computador responder nesse endereço, seus dispositivos o tentam primeiro após a mudança.
Num Mac em que o macOS não deixou o Infinitary usar sua rede local, a lista diz isso e nomeia onde permitir: Ajustes do Sistema › Privacidade e Segurança › Rede Local.
Seus outros computadores, janelas e celulares conectados também o chamam, cada um pelo próprio Tailscale integrado quando ligado, e a lista nomeia os que chegaram; um que não conseguiu aparece como aviso com cada endereço que tentou, e **Mudar agora** continua disponível, já que você talvez alcance seu imediato de outro jeito depois da mudança.
Quando ele roda lá, esse computador pode controlar e executar seu imediato.
O computador que ele deixou continua aceitando trabalho, e mantém **Pode controlar seu imediato** e **Pode executar seu imediato** ativados, a menos que você tenha desativado um deles para começar a mudança.
Ele mantém as assinaturas e os outros logins que seu imediato tinha ali, então aceita trabalho sem pedir que você entre de novo.
Seus [Segredos](/pt-br/secrets/#when-your-first-mate-moves) vão junto quando você confirma no computador que ele deixa, e você faz login de novo lá só nas assinaturas que faltam nele.
O que esse computador já executava para você passa a ser do seu imediato: as assinaturas, os outros logins e as tarefas dele, então ele continua sendo um só computador na sua lista.
Quando falta a um computador o espaço em disco de que a mudança precisa, **Procurar espaço para liberar** abaixo dessa linha pede ao seu imediato que verifique lá; o cartão dele lista o que pode sair, e nada é apagado sem a sua escolha.

## Manter uma cópia em outro computador {#keep-a-copy-on-another-computer}

Um computador que roda trabalho pode manter uma cópia ao vivo do registro do seu imediato.
Se o computador onde seu imediato mora se perder, ou ficar fora de alcance por muito tempo, esse computador pode [assumir](#take-over).

1. No computador onde seu imediato mora, abra Ajustes → **Dispositivos** e escolha o outro computador.
2. Ative **Pode executar seu imediato** na linha dele.

Ele faz uma cópia completa e depois recebe cada mudança que seu imediato salva.
Abaixo desse interruptor, a linha dele diz em que ponto a cópia está, como **Cópia em dia** ou **Cópia se atualizando · 3 mudanças**, e, enquanto ele estiver fora de alcance, **Cópia das** e um horário.
Você pode manter uma cópia em mais de um computador.

A cópia guarda as tarefas, os cartões, a conversa, o conhecimento e as automações do seu imediato.
Esse computador nunca a abre até assumir.
Sozinha, a cópia não guarda nenhum dos seus projetos, logins ou Segredos:

- Quando ele assume, cada projeto é clonado de novo de onde o projeto fica.
  Um projeto guardado só no computador que se perdeu começa vazio lá.
- **Pronto para assumir**, abaixo do interruptor, lista o que esse computador ainda precisaria, como um login próprio em cada assinatura que seu imediato usa e onde seus projetos ficam.
  Um botão para cada um, como **Fazer login em GitHub lá**, começa esse login a partir desta janela.
- **Guardar os Segredos lá**, na mesma lista, mantém seus Segredos com a cópia assim que você confirma nesse próprio computador.
  Veja [Segredos](/pt-br/secrets/#when-your-first-mate-moves).

Desativar **Pode executar seu imediato**, ou **Parar de manter uma cópia** nessa lista, encerra a cópia, e esse computador a exclui assim que estiver ao alcance.

Antes de uma mesclagem, de um push ou do uso de um segredo, seu imediato espera até que cada cópia ao alcance tenha todas as mudanças até ali.
Um computador que assume sabe então o que já foi feito, e não faz de novo.

## Assumir {#take-over}

Enquanto o computador que executa seu imediato estiver fora de alcance, um computador que pode executar seu imediato pode assumir: seu imediato começa lá a partir da cópia.
Nada assume sozinho, e nenhum cronômetro decide: só o seu clique.

Abra o Infinitary em um computador que pode executar seu imediato e abra Ajustes → **Dispositivos**.
Se esse computador não puder controlar seu imediato, **Assumir** aparece no meio da janela dele em vez disso.
Se a janela dele mostrar outro imediato, **Assumir** aparece na linha do imediato que ele não pode controlar, no menu no topo da janela e em Ajustes → **Dispositivos**.
Em **Controlando**, **Assumir** diz de quando é esta cópia, e se o computador do seu imediato avisou que ia entrar em repouso ou que o Infinitary foi encerrado lá.
Ele lista também cada outra cópia, marcada com **pode ser mais recente** quando ela pode ter mais mudanças.
Se uma cópia mais recente estiver ao alcance, este computador a traz primeiro.

1. Pressione **Assumir**.
2. Pressione **Assumir** de novo para confirmar, ou **Ficar** para deixar tudo como está.
3. No Mac, confirme com Touch ID ou sua senha; em um PC com Windows, com o Windows Hello ou sua senha do Windows.

Seu imediato então começa neste computador, que agora executa seu imediato.
Seus outros computadores e seu celular o encontram lá sozinhos, sem um novo link.
Um cartão lá pede cada login que falta, e você adiciona seus Segredos de novo, a menos que ele os tenha guardado.

Seu celular também pode pedir que um computador assuma.
Enquanto seu computador estiver fora de alcance, toque na linha abaixo da barra superior do celular que avisa isso, ou abra Ajustes no celular e toque em **Seu computador**.
Ali aparece **Assumir** para cada computador que pode executar seu imediato, e depois é pedido Face ID ou o código.

### Se o computador perdido voltar {#if-the-lost-computer-comes-back}

Quando o computador que se perdeu volta, ele deixa de executar seu imediato e passa a manter uma cópia.
Em **Passou o posto**, os Ajustes → **Dispositivos** dele listam o que ele salvou depois da cópia, que nunca chegou ao seu imediato.
Ele guarda esse registro à parte, e nada o abre de novo.

Se dois computadores disserem que executam seu imediato, Ajustes → **Dispositivos** pergunta em **Dois imediatos**: **Manter este**, ou manter o outro.
Mesclagens, pushes e usos de um segredo esperam até você escolher, e aquele que você não mantém deixa de executar seu imediato e passa a manter uma cópia do outro.

## Como os computadores se encontram {#how-computers-find-each-other}

Ajustes → **Dispositivos** mostra **Como outros dispositivos encontram este computador**: **Nesta rede** e **Na sua rede privada**.
**Pela internet** diz “Nunca. O Infinitary não abre este computador para a internet.”
Para controlar seu imediato de outro lugar, coloque os dois computadores na mesma rede privada.

### Alcançar seu imediato em outro endereço {#reach-your-first-mate-at-another-address}

Um computador pode passar uma de suas portas para outro, como um PC com Windows para um sistema Linux que ele executa.
Seu imediato então responde em um endereço que o próprio computador dele não conhece.
Em um computador que o controla, enquanto ele está fora de alcance, abra Ajustes → **Dispositivos** e pressione **Alcançar … em outro endereço** abaixo da linha dele.
Digite o endereço, ou o endereço e a porta, e pressione **Tentar**.
O Infinitary guarda o endereço só se seu imediato responder ali com a própria chave, e então se conecta ali.
Seu imediato então oferece esse endereço aos seus outros dispositivos depois dos próprios, em **Endereços que seus dispositivos deram**, onde **Remover** o tira.

## Tailscale integrado {#built-in-tailscale}

Você também pode conectar um computador com o Infinitary diretamente à sua rede Tailscale sem instalar o app separado do Tailscale nele. Abra **Ajustes → Dispositivos**, ative **Tailscale** e entre na página do Tailscale. No computador onde seu imediato mora ou em qualquer computador de controle, você também pode ativar, entrar e sair do Tailscale integrado na linha de cada computador conectado em **Ajustes → Dispositivos**.
Em um computador que controla seu imediato, o botão do próprio computador fica na linha dele em **Seus dispositivos**, com o título **Tailscale neste computador**. Ele continua ali enquanto o computador do seu imediato está fora de alcance, na linha deste computador sozinha.

**Seus dispositivos** mostra quais dos seus dispositivos estão no Tailscale. Cada linha entre dois dispositivos diz **Sem Tailscale** em laranja quando uma das pontas está fora do Tailscale, e a barra conta quantos dos seus dispositivos estão nele. Um computador fora do Tailscale diz na linha dele que, de outra rede, não consegue alcançar o computador onde seu imediato mora. Um computador com o app separado do Tailscale conta como conectado. Um iPhone ou iPad diz se está no Tailscale, no Infinitary ou pelo app do Tailscale, e um que está fora diz na linha dele para ativar lá no Infinitary, em **Ajustes → Dispositivos**. Um telefone com uma versão mais antiga do Infinitary nunca avisa por conta própria.

Enquanto o Tailscale integrado estiver ativo, este computador aparece na sua tailnet como `infinitary-<computer>`, novos links de pareamento incluem seu endereço Tailscale e um computador de controle ou de trabalho com o Tailscale integrado ativado disca diretamente pelo seu próprio dispositivo quando os endereços locais não respondem. O acesso continua exigindo o pareamento do Infinitary e as chaves fixadas; o nome no Tailscale é exibido apenas como referência.

O Tailscale vê apenas que este computador está online na sua tailnet e retransmite pacotes WireGuard criptografados quando a conexão direta falha; ele nunca vê suas tarefas, mensagens, arquivos ou chaves, e o envio de logs do Tailscale é excluído na compilação.

Veja também [iPhone e iPad](/pt-br/iphone-and-ipad/) e [Solução de problemas](/pt-br/troubleshooting/).
