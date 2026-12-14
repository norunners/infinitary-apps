---
source:
  start:
    "363a59988a0fbe60"
  "#where-runbooks-live":
    "aa84e75e33b67321"
  "#turn-a-runbook-on-or-off":
    "4a743c64bda75e82"
  "#the-built-in-runbooks":
    "c2a98d4013104fb3"
  "#read-a-runbook":
    "24bd42779c54ae45"
  "#make-your-own":
    "e8f69a71c316a9d6"
  "#make-a-built-in-runbook-yours":
    "33383ed4e56637b8"
  "#add-a-runbook-someone-shared":
    "6959af2be494a9d1"
  "#from-another-computer":
    "3dcf50c7e7a414fe"
  "#use-the-keyboard":
    "5a468dbc69944e02"
title: Manuais
description: As orientações escritas que seu imediato e sua tripulação seguem em cada tipo de trabalho, e como ativá-las ou desativá-las, lê-las e criar ou adicionar as suas.
---

Um manual é uma orientação escrita que seu imediato e sua tripulação seguem em um tipo de trabalho, como planejar uma mudança, dar uma aula ou nomear commits.
Ele contém palavras, exemplos e imagens, e não executa nada no seu computador.
O Infinitary vem com manuais próprios, e você pode criar ou adicionar outros.

<img class="picture-dark" src="/pictures/runbooks-dark.webp" alt="Ajustes, seção Manuais: a lista Incluídos com Common workflows, Delivery judgment, Testing rules, Rigor levels, Commit and PR naming, Programs e Casual projects, cada um com uma descrição curta, um botão Ver e um interruptor ligado." width="1168" height="618" />
<img class="picture-light" src="/pictures/runbooks-light.webp" alt="Ajustes, seção Manuais: a lista Incluídos com Common workflows, Delivery judgment, Testing rules, Rigor levels, Commit and PR naming, Programs e Casual projects, cada um com uma descrição curta, um botão Ver e um interruptor ligado." width="1168" height="618" />

## Onde ficam os manuais {#where-runbooks-live}

Abra **Ajustes** e depois **Manuais**.
Você também pode procurar **Abrir Manuais** na busca de comandos.

A seção tem três grupos:

- **Incluídos** lista os manuais que vêm com o Infinitary.
- **Seus** lista os manuais que você adicionou ou criou com seu imediato.
- **Crie os seus** tem **Sua pasta de manuais** e exemplos do que pedir.

Cada linha mostra o nome de um manual, para que ele serve e o interruptor dele.

## Ativar ou desativar um manual {#turn-a-runbook-on-or-off}

Use o interruptor de um manual para ativá-lo ou desativá-lo.
Você também pode pedir ao seu imediato, como “desative Lessons”.

Seu imediato passa a seguir a mudança assim que termina o que está fazendo, e o mesmo vale para cada tripulante que começar depois.
Um tripulante que já está trabalhando mantém a orientação com que começou.

Um manual desativado não orienta ninguém, mas continua na lista, então você pode ativá-lo de novo.

## Os manuais incluídos {#the-built-in-runbooks}

A maioria dos manuais incluídos começa ativada.
Seis começam desativados até você ativá-los: **Batched pull requests**, **Pull request comments**, **Heartbeat**, **Computer cleanup**, **Advanced architecture** e **Formal verification**.
**Computer cleanup** começa desativado só em uma instalação nova: se você já usava o Infinitary, ele mantém a configuração que você tinha.

- **Common workflows**: como seu imediato encara o planejamento, a construção, as correções e a pesquisa.
- **Delivery judgment**: como os tripulantes avaliam as verificações, os reparos e quando uma mudança está pronta para ser mesclada, no trabalho que passa por uma solicitação de pull.
- **Testing rules**: o que testar quando um tripulante planeja ou muda um projeto.
- **Rigor levels**: o que cada nível pede de uma mudança: **Rápido**, **Padrão** e **Cuidadoso**.
  Veja [Cuidado](/pt-br/tasks-and-crewmates/#rigor).
- **Commit and PR naming**: como commits, solicitações de pull e branches de trabalho são nomeados.
  A tripulação segue primeiro as instruções do projeto e as orientações permanentes aplicáveis. O manual oferece padrões de nomenclatura, mas as expressões de manuais antigos não rejeitam nomes.
- **Programs**: em trabalhos que um script consegue dividir, um tripulante escreve um script curto que registra cada parte como uma tarefa própria.
- **Casual projects**: como seu imediato monta projetos pequenos por diversão ou para uso pessoal.
  Veja [O que você pode pedir](/pt-br/what-you-can-ask-for/#a-small-project-for-fun).
- **Lessons**: orientações e partes de cartão para aprender um assunto ao longo de vários dias.
  Veja [O que você pode pedir](/pt-br/what-you-can-ask-for/#a-subject-learned-across-days).
- **Batched pull requests**: mescla suas mudanças aprovadas juntas, como uma única solicitação de pull em lote, para que as verificações delas rodem uma vez só.
  Ative-o para poder escolher solicitações de pull em lote para um projeto em Ajustes → **Projetos**.
  O painel **Lotes** dele pode começar, pausar, retomar e parar os lotes de um projeto.
  Veja [Projetos](/pt-br/projects/#how-changes-reach-your-project).
- **Pull request comments**: um tripulante responde aos comentários na solicitação de pull dele até ela ser mesclada.
  Ele faz sozinho as correções claras e traz as que não estão claras para você, como uma escolha.
- **Outside work items**: quando um trabalho responde a uma issue, um ticket ou um pedido guardado fora do Infinitary, uma tarefa própria responde a esse item e o fecha quando o trabalho é lançado.
  Cada resposta ou fechamento espera o seu clique, a menos que você tenha permitido.
  Ele também define o que um tripulante que lê uma issue pode propor e as escolhas que o cartão dele dá a você, como **Receber uma solicitação de pull** em uma ideia: nada é registrado, e o tripulante pede para responder, do jeito do projeto, que uma solicitação de pull é bem-vinda.
  Veja [Um passo que espera o trabalho](/pt-br/tasks-and-crewmates/#a-step-that-waits-on-work).
- **Heartbeat**: quando um trabalho começa a esperar sem nada que o mencione, ou depois de um longo período de calma, seu imediato revisa o trabalho em espera, faz ele avançar ou pergunta a você uma vez.
  Ele traz uma automação que você pode pausar em Ajustes → **Automação**, e desativar o manual a remove.
- **Computer cleanup**: uma análise que só lê, depois que você concorda, e um cartão para escolher quais sobras parar.
  Veja [O que você pode pedir](/pt-br/what-you-can-ask-for/#a-look-at-a-computer-under-strain).
  Enquanto ele está ativado, o Infinitary também acompanha o serviço de alterações de arquivos do macOS em cada Mac e mostra um cartão quando ele usa memória demais, que oferece **Reiniciar e manter sob controle**; enquanto está desativado, o Infinitary não verifica esse serviço.
  Ao desativá-lo, um cartão oferece remover o reinício automático de cada Mac em que ele está ativado.
- **Moving secrets in**: como um tripulante traz segredos de outra ferramenta para **Segredos** sem que nenhum agente veja um valor.
  Um tripulante só o lê durante uma transferência desse tipo.
  Veja [Segredos](/pt-br/secrets/).
- **Migrar do kunchenguid/firstmate**: como seu imediato e um tripulante migram projetos, trabalho na fila, preferências permanentes e arquivos de segredos de uma pasta do `kunchenguid/firstmate` para o Infinitary sem alterar essa pasta.
  Veja [Migrar do kunchenguid/firstmate](/pt-br/from-firstmate/).
- **Feedback**: digite `/feedback` e algumas palavras em qualquer caixa de mensagem, e um tripulante redige uma issue para o criador do Infinitary que você lê e publica.
  Ela leva fatos sobre o app e o seu sistema, nunca seus nomes, caminhos ou projetos.
- **Advanced architecture**: mapeia as partes de um projeto e como elas se conectam, e mostra o que uma mudança mexe nesse mapa.
  É um experimento.
- **Formal verification**: quando uma mudança cria ou altera uma regra que precisa valer em todos os casos, como quem pode fazer o quê ou em que ordem as coisas podem acontecer, um tripulante verifica essa regra no código real do seu projeto, com o método mais forte que servir: uma prova, uma verificação de cada ordem de eventos ou de cada caso até um limite, ou então em muitos casos gerados, e o cartão de merge dele nomeia a regra, como ela foi verificada e o que ficou sem verificar.
  O cartão mostra isso em um bloco chamado Formal verification que lista cada regra em uma linha que começa, em inglês, por como ela foi verificada, como Property test · 2,000 cases tried, e só escreve Proof para uma prova de verdade; tocar na linha mostra o que a verificação encontrou, cada ponto sem verificar tem sua própria linha Not checked, e o rodapé do cartão conta as regras verificadas.
  Uma mudança sem uma regra assim custa só uma linha no relatório.
  É um experimento.

O Infinitary não deixa você desativar **Batched pull requests** enquanto um projeto usa solicitações de pull em lote, e diz qual é esse projeto.

## Ler um manual {#read-a-runbook}

Pressione **Ver** ao lado de um manual incluído.
Isso abre uma cópia somente leitura da pasta do manual no seu computador.
Para mudar como um manual incluído funciona, peça ao seu imediato para torná-lo seu, como explicado abaixo.

## Crie os seus {#make-your-own}

Peça ao seu imediato, com as suas palavras.
**Crie os seus**, em Ajustes, dá exemplos, como:

- “Dê a cada tripulante uma habilidade para escrever notas de versão em palavras simples.”
- “Crie um manual que diga ao imediato que eu prefiro respostas curtas.”

Um tripulante escreve o novo manual em **Sua pasta de manuais**.
Ele aparece em **Seus** e já fica ativado, a não ser que você tenha pedido para ele começar desativado.

**Abrir pasta** abre **Sua pasta de manuais** no seu computador.
Uma mudança em um manual ali chega ao seu imediato e à sua tripulação do mesmo jeito que um interruptor.

Um manual também pode adicionar sua própria seção aos cartões de merge.
Ele guarda na própria pasta um esquema do que o tripulante informa e um modelo para o cartão e outro para o pull request.
Peça um ao seu imediato, como "Crie um manual que adicione uma seção Leitor de tela aos cartões de merge, listando cada página lida em voz alta."
O próximo cartão de merge mostra a seção, sem atualizar o Infinitary.
Um manual pode redesenhar da mesma forma a tabela Live validation do cartão de merge, como "Crie um manual que mostre Live validation em uma linha por cenário."
O Infinitary a preenche com o próprio registro do que foi verificado ao vivo, então o tripulante nunca a escreve.
Ele também pode redesenhar a lista de verificações em Checked e a seção recolhida How it was checked, como "Crie um manual que mostre as verificações em uma tabela."
O tripulante continua escrevendo as verificações que fez, e o Infinitary as desenha com os modelos do manual.

## Tornar seu um manual incluído {#make-a-built-in-runbook-yours}

Peça ao seu imediato para copiar um manual incluído, como “Copie Common workflows e faça com que ele sempre planeje antes de construir.”

1. Seu imediato copia o manual inteiro para **Sua pasta de manuais**, com um nome novo.
2. A cópia aparece em **Seus** e começa desativada, então nada muda ainda.
3. Mude a cópia você mesmo, ou peça ao seu imediato para mudá-la.
4. Ative a cópia.
   O manual incluído é desativado ao mesmo tempo.

O manual incluído continua como estava.
Para voltar atrás, desative sua cópia e ative o incluído.

## Adicionar um manual que alguém compartilhou {#add-a-runbook-someone-shared}

Peça ao seu imediato para adicionar um manual de um endereço da web ou de uma pasta, como “Adicione o manual do endereço da web ou da pasta que alguém compartilhou.”

Nada é adicionado até você responder ao cartão dele, que tem o nome do manual como título, como “Adicionar Release notes?”.
O cartão diz de onde o manual vem, quem o criou, o que ele alcança e qualquer manual incluído que ele desativa.

- **Adicionar** adiciona o manual e o ativa.
- **Não adicionar** recusa e apaga o que foi baixado.

Um cartão que você deixa de lado mantém a oferta esperando.
Uma atualização de um manual adicionado pergunta de novo a você no mesmo tipo de cartão.

Para remover um manual adicionado, peça ao seu imediato para removê-lo pelo nome.
Um manual incluído que ele desativou continua desativado até você ativá-lo de novo.

Um manual em **Seus** que o Infinitary não consegue ler mostra o motivo, sem interruptor, e não orienta ninguém até ser corrigido.

## De outro computador {#from-another-computer}

Em um computador que controla seu imediato de outro lugar, os interruptores mudam os manuais onde seu imediato vive.
**Ver** e **Abrir pasta** só funcionam naquele computador, e a linha da pasta diz qual é ele.
Veja [Seus outros computadores](/pt-br/your-other-computers/).

## Usar o teclado {#use-the-keyboard}

Tab chega a cada botão **Ver** e a cada interruptor.
A busca de comandos tem **Abrir Manuais** e **Abrir a sua pasta de manuais**, e você pode dar uma tecla a qualquer um deles em Ajustes → **Teclado**.
Veja [Teclado](/pt-br/keyboard/).
