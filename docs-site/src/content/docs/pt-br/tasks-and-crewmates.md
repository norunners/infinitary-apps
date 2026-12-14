---
source:
  start:
    "806201a37b5f0720"
  "#where-a-task-stands":
    "efaed21c967abc09"
  "#the-mark-beside-each-task":
    "b439081ad954bb46"
  "#the-task-board":
    "3e251e34b174a872"
  "#a-tasks-card":
    "4364e2928c2d27d5"
  "#a-task-split-into-parts":
    "c785bee0ef72aedb"
  "#tags":
    "6bed00f97966b8f6"
  "#steering-a-crewmate":
    "1d3f51a22bed8474"
  "#rigor":
    "ef3bd6c097ab587b"
  "#when-a-new-review-runs":
    "6a247cbcabfa7cff"
  "#when-a-live-check-cannot-run":
    "9eacaca65498afce"
  "#which-model-reviews":
    "aafa49e9940f1417"
  "#switch-a-tasks-model":
    "d0c2bc351801c401"
  "#asking-before-merging":
    "253f96cb080d6559"
  "#a-step-that-waits-on-work":
    "0b054ac81962355a"
  "#closing-a-task":
    "7c8ffc068dacebfc"
title: Tarefas e tripulantes
description: O que é uma tarefa, como ela vai do backlog até concluída, onde acompanhá-la e como orientar o tripulante que a faz.
---

Uma tarefa é um trabalho que seu imediato está acompanhando, com uma chave como `WEB-12`.
Um tripulante é o ajudante de IA que faz o trabalho de uma tarefa, na própria cópia de trabalho do seu projeto.
Toda tarefa guarda um registro do que você pediu, do que mudou e do que você decidiu.
As evidências e outros arquivos de trabalho de um tripulante ficam uma semana depois que a tarefa fecha, ou mais se você escolher isso nos [Ajustes](/pt-br/settings/#general).

## Onde a tarefa está {#where-a-task-stands}

Tarefas, à direita da janela, lista suas tarefas conforme onde cada uma está:

- **Aguardando você**: um cartão da tarefa precisa da sua decisão.
- **Trabalhando**: um tripulante está nela agora.
  Uma tarefa que só outra pessoa pode mover, como os mantenedores de outro projeto, aparece por último em **aguardando outras pessoas**, e uma que você adiou até dizer aparece em **adiado por você**; nenhuma conta como trabalhando.
  Uma tarefa que você adiou sai de **adiado por você** assim que volta a trabalhar por conta própria.
- **Na fila**: ela começa sozinha assim que aquilo que ela aguarda estiver concluído, como outra tarefa.
- **Backlog**: ela espera você iniciá-la.
  Pressione **Iniciar** na linha dela quando quiser que ela comece.
  Uma tarefa atribuída ao seu imediato, como uma etapa que ele faz sozinho depois de uma mesclagem, também espera aqui: o **Iniciar** dela a entrega ao seu imediato em vez de a um tripulante. Quando seu imediato a recebe, ela passa para **Trabalhando**, mostra *Com seu imediato* e não tem mais **Iniciar**, e fica até seu imediato fechá-la.
- **Concluídas · 7 d**: terminadas nesta semana.

Uma linha pode trazer uma palavra depois do título, como “bloqueada”, “retida”, “verificações” ou “não iniciou”.
Uma tarefa que não iniciou oferece **Tentar de novo**.

Clique em uma linha para abrir a tarefa.
Se um cartão dela estiver esperando por você, esse cartão aparece primeiro.

### A marca ao lado de cada tarefa {#the-mark-beside-each-task}

Cada linha em Tarefas começa com uma pequena marca.
O formato dela diz onde a tarefa está, e a cor reforça isso.

- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/></svg> **Backlog**: ela espera você pressionar **Iniciar**.
  Uma tarefa que um tripulante criou enquanto trabalhava em outra mostra, quando você para o ponteiro sobre ela ou sobre o cartão dela no quadro de tarefas, se o seu imediato já olhou para ela e, depois que ele olha, por que ela espera por você.
- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg> **Na fila**: ela começa sozinha quando puder.
- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><circle class="task-mark-track" cx="8" cy="8" r="5" fill="none" stroke-width="1.5"/><path class="task-mark-ring" d="M8 3a5 5 0 1 1-5 5" fill="none" stroke-width="1.5"/></svg> **Iniciando**: o Infinitary está preparando o tripulante dela.
- <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="currentColor" stroke="currentColor" stroke-width="1.2"/></svg> **Trabalhando**: um tripulante está trabalhando nela agora.
- <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><circle class="task-mark-ring" cx="8" cy="8" r="6" fill="none" stroke-width="1.2" stroke-dasharray="2.6 2.1"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **Trabalhando, em trabalho em segundo plano**: algo que o tripulante dela começou, como uma compilação ou uma rodada de testes demorada, ainda está em execução.
- <svg class="task-mark task-mark-calm" viewBox="0 0 16 16" aria-hidden="true"><circle class="task-mark-ring" cx="8" cy="8" r="6" fill="none" stroke-width="1.2" stroke-dasharray="2.6 2.1"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **Trabalhando, aguardando as verificações**: o tripulante dela espera as verificações da mudança terminarem.
  A linha acrescenta “verificações”.
- <svg class="task-mark task-mark-calm" viewBox="0 0 16 16" aria-hidden="true"><path d="M11.441 3.085 A6 6 0 0 1 11.441 12.915 M4.559 12.915 A6 6 0 0 1 4.559 3.085" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **Trabalhando, aguardando o lote**: a mudança aprovada dela espera as verificações do lote em que entrou.
  A linha acrescenta “lote”.
- <svg class="task-mark task-mark-ok" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="currentColor" stroke="currentColor" stroke-width="1.2"/></svg> **Ociosa**: ela começou, mas o tripulante dela não está trabalhando agora, e o trabalho dela fica guardado.
  Quando ela aguarda outra tarefa, a linha acrescenta “aguardando”.
- <svg class="task-mark task-mark-lava" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="currentColor" stroke="currentColor" stroke-width="1.2"/></svg> **Interrompida**: a vez do tripulante dela parou antes de terminar.
  Diga a ele o que fazer em seguida.
- <svg class="task-mark task-mark-calm" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **Aguardando você**: um cartão da tarefa precisa da sua decisão.
- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8 6 12 14 3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg> **Concluída**: ela está terminada.
- <svg class="task-mark task-mark-dim" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3 13 13 M13 3 3 13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg> **Abandonada**: ela foi abandonada.
  O trabalho abandonado aparece no quadro de tarefas, não em Tarefas.

Quando o computador em que uma tarefa roda está fora de alcance, a marca dela mantém o formato e fica laranja, e a linha termina com “fora de alcance” ([Seus outros computadores](/pt-br/your-other-computers/#a-computer-that-runs-work)).
Por exemplo, uma tarefa do Backlog nesse computador mostra <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>.

Uma tarefa dividida em partes lista as partes embaixo dela.
Assim que uma das partes começa, a tarefa passa a aparecer em Trabalhando, com as partes abertas embaixo dela.
Uma tarefa na fila mantém ali a marca de Na fila, enquanto uma tarefa do Backlog cujas partes fazem o trabalho mostra a marca da parte aberta mais urgente, como Aguardando você enquanto o cartão de uma parte espera.

Enquanto uma tarefa está aberta ou em andamento, uma prioridade urgente, alta ou baixa acrescenta uma marca ao lado da marca de status: <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 8.5 8 4.5 12 8.5 M4 12.5 8 8.5 12 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg> **Urgente**, <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 10 8 6 12 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg> **Alta**, <svg class="task-mark task-mark-dim" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6 8 10 12 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg> **Baixa**.
Uma tarefa com prioridade normal não mostra nenhuma.
O bloco dela no quadro e os cartões dela mostram a mesma marca, o registro dela diz a prioridade, e deixar o ponteiro sobre a marca mostra a palavra.
Em cada grupo de Tarefas, as tarefas mais urgentes aparecem primeiro.
**Agrupar tarefas**, no cabeçalho de Tarefas, também pode listar suas tarefas **Por prioridade**: um grupo para cada prioridade, com Urgente e Alta abertos e Normal e Baixa recolhidos até você abri-los.

Para ler em palavras o status de uma tarefa e o motivo dele, deixe o ponteiro sobre a linha dela ou vá até a linha com o teclado.

## O quadro de tarefas {#the-task-board}

Para uma visão mais completa, pressione **Abrir o quadro de tarefas** no topo de Tarefas.
O quadro mostra Aguardando você no alto e depois três colunas: Backlog, Na fila e Trabalhando.

<img class="picture-dark" src="/pictures/task-board-dark.webp" alt="O quadro de tarefas: uma fileira com as etiquetas do projeto, uma tarefa aguardando você no alto e depois as colunas Backlog, Na fila e Trabalhando." width="876" height="493" />
<img class="picture-light" src="/pictures/task-board-light.webp" alt="O quadro de tarefas: uma fileira com as etiquetas do projeto, uma tarefa aguardando você no alto e depois as colunas Backlog, Na fila e Trabalhando." width="876" height="493" />

As visualizações dele também listam o backlog inteiro, Concluídas · 7 d e o trabalho abandonado nesta semana.
Digite uma chave ou um título em **Buscar uma tarefa** para filtrar todas as faixas, inclusive trabalhos concluídos mais antigos.
Quando seu projeto tem etiquetas, o quadro mostra uma fileira com elas, e pressionar uma delas deixa no quadro só as tarefas que a levam; veja [Etiquetas](#tags).

Para mover uma tarefa, arraste o bloco dela para outra coluna ou use o menu ⋯ dela:

- Para **Na fila**, ela começa sozinha quando puder.
- Para **Trabalhando**, ela começa agora.
- De volta para **Backlog**, ela espera de novo a sua palavra.
  Uma tarefa que já começou mantém o trabalho dela.
- Para a bandeja **Abandonar tarefa**, ela é abandonada.

Um movimento que iniciaria ou abandonaria um trabalho pergunta uma vez antes.
O quadro nunca mescla nada: uma mesclagem só acontece no cartão de mesclagem da tarefa.

Um tripulante pode parar a própria tarefa quando as instruções do projeto, uma verificação ou as suas palavras dizem para pausar antes que a revisão continue.
A tarefa volta para o Backlog, e o status dela diz quem a parou e por quê.
Nada volta para revisão até você pressionar **Iniciar**, ou seu imediato iniciá-la com base nas suas palavras ou quando o que ela aguardava se resolver.
A **Atividade** dela diz quem a iniciou de novo e com base em quê.

## O cartão da tarefa {#a-tasks-card}

Abra uma tarefa para ver o cartão dela.
Embaixo do título fica uma fileira de abas:

- **Info**: o que você pediu, onde ela está, as etiquetas dela e como ela é entregue.
- **Linha do tempo**: para onde foi o tempo da tarefa, de quando ela foi criada até quando foi fechada, ou até agora. Cada faixa - Trabalhando, Verificações, Revisão, Aguardando você, Esperando na fila, Mesclagem e Nada registrado - mostra seus trechos em um mesmo relógio e seu total. As faixas podem se sobrepor, então os totais podem somar mais que o todo. Passe de uma faixa para outra com as setas para cima e para baixo para ouvir o total de cada uma e ver seus trechos. Quando uma tarefa é fechada, o app guarda o tempo total dela e o total de cada faixa, então você pode perguntar ao imediato para onde foi o tempo das tarefas de uma semana, ou mostrá-lo em um painel seu.
- **Cartões**: os cartões que a tarefa mostrou a você, com a quantidade.
- **Arquivos**: cada arquivo, imagem, gravação e clipe de som dos cartões da tarefa, cada um uma vez, com a quantidade. Salve ou abra os arquivos, salve todos de uma vez e abra as imagens e gravações no visualizador de imagens. Um arquivo que é um PDF, uma gravação, uma imagem ou um som tem **Ver**, que o abre no visualizador do próprio app.
- **Atividade**: cada linha que a tarefa escreveu, em ordem.
- **Tripulante**: a conversa do próprio tripulante, linha por linha, enquanto ele trabalha.
- **Navegador**: uma página que o tripulante abriu no próprio navegador, quando ele tem uma.
  Veja [O navegador da tripulação](/pt-br/the-crews-browser/).

Uma aba só aparece quando a tarefa tem algo para mostrar nela.

## Uma tarefa dividida em partes {#a-task-split-into-parts}

Na aba **Info** de uma tarefa dividida em partes, a linha **Partes** conta as partes encerradas e lista cada parte com o status dela, na ordem em que foram registradas.
Toque na contagem para recolher a lista, e toque de novo para abri-la.
Com mais de oito partes, as encerradas ficam recolhidas atrás de uma linha que você pode abrir.
Para abrir o cartão de uma parte, clique nela, ou chegue até ela pelo teclado e pressione Enter; inicie-a ou responda a ela lá.

Uma tarefa do seu backlog cujas partes fazem o trabalho nunca pede o próprio **Iniciar**.
Em vez disso, o topo da aba **Info** dela diz o que as partes aguardam, como "A última parte dela aguarda você tocar em Iniciar", e a tarefa se encerra sozinha quando as partes dela se encerrarem.

Quando você aprova um plano de duas ou mais partes que não está sob nenhuma outra tarefa, as partes dele são registradas sob o próprio plano.
O plano continua encerrado como respondido, e fixá-lo mantém as partes abertas dele juntas sob ele em **Fixadas**.

## Etiquetas {#tags}

Uma tarefa pode levar qualquer uma das etiquetas do projeto dela, como bug ou recurso.
Você cria as etiquetas de um projeto em Ajustes → Projetos; veja [Projetos](/pt-br/projects/#tags).

Para etiquetar uma tarefa, abra a aba **Info** dela e pressione **Editar etiquetas** na linha **Etiquetas**.
Um menu lista as etiquetas do projeto, e cada etiqueta que você marca é salva na hora.
A linha **Etiquetas** aparece quando o projeto tem etiquetas.
Você também pode pedir ao seu imediato para etiquetar uma tarefa.

Você pode encontrar tarefas por etiqueta em três lugares:

- **Buscar tarefas**, no topo de Tarefas, mostra uma fileira com as etiquetas do projeto.
  Pressione uma etiqueta para listar só as tarefas que a levam, **Sem etiqueta** para as tarefas que não levam nenhuma ou **Todas as etiquetas** para ver todas as tarefas de novo.
- **Agrupar tarefas**, logo ao lado, lista suas tarefas **Por etiqueta** em vez de **Por status**.
  Cada etiqueta é um grupo, que fica recolhido até você abri-lo.
  Em cada grupo, as tarefas mais urgentes aparecem primeiro; uma tarefa **Aguardando você** continua visível mesmo com o grupo dela recolhido.
- O quadro de tarefas tem a própria fileira de etiquetas, e a visualização **Por etiqueta** dele conta as tarefas de cada etiqueta conforme onde cada uma está.

As etiquetas aparecem para um projeto de cada vez: o projeto em foco ou seu único projeto com etiquetas.
Para focar em um projeto, veja [Projetos](/pt-br/projects/#focus-on-one-project).

## Orientar um tripulante {#steering-a-crewmate}

Você pode dizer algo a um tripulante de três jeitos:

1. Digite embaixo de um dos cartões dele e pressione **Chat**.
2. Digite na caixa no pé da aba **Tripulante** dele.
   Você também pode colar, soltar ou adicionar imagens e arquivos ali, e enviá-los sem digitar nada.
   Um tripulante trabalhando recebe suas palavras enquanto trabalha; um ocioso recomeça a partir delas.
   Um tripulante fazendo uma revisão independente só as recebe quando o turno atual dele termina; até lá, a aba **Atividade** as mostra como aguardando entrega.
3. Diga ao seu imediato, na caixa de mensagem.

Para parar a vez de um tripulante, pressione **Parar** na aba Tripulante dele.
A tarefa continua aberta, e você pode dizer a ele o que fazer em seguida.

## Cuidado {#rigor}

O cuidado é o quanto o trabalho é verificado antes de chegar até você.
Ele tem três níveis:

- **Rápido**: as verificações passam, e pouco mais.
- **Padrão**: o tripulante mostra a mudança funcionando, com imagens, e roda os testes que importam.
- **Cuidadoso**: o Padrão e, depois, uma revisão independente e a prova de que a mudança funciona, antes do cartão de mesclagem.

Cada projeto tem o próprio Cuidado, em Ajustes → Projetos.
Para uma tarefa só, diga quanto cuidado ter quando pedir, como “tenha cuidado com esta”.
Em um cartão de mesclagem, **Revisar com cuidado** eleva essa tarefa para Cuidadoso.

### Quando acontece uma nova revisão {#when-a-new-review-runs}

No Cuidadoso, a revisão independente e a prova cobrem a versão que leram.
Um envio posterior mantém as duas quando os arquivos são os mesmos, como um envio que só reescreve, reordena ou junta commits.
O dado **Revisão** da tarefa mostra então “mesmos arquivos desta versão”.
As verificações que seu projeto exige antes de um envio, como repetir os testes, rodam ao lado da revisão em vez de segurá-la: quem revisa aprova o código enquanto elas rodam, e a última revisão antes do envio confirma que passaram naquela versão.
Um envio que atualiza a tarefa com o ramo principal mantém a revisão do código quando a mudança em si é lida da mesma forma, e quem revisa julga se a prova ainda vale.
Um envio que refaz a mudança sobre outras mudanças aprovadas que entram junto com ela mantém a revisão do código do mesmo jeito: só contam as linhas da própria mudança, e ficam de fora os arquivos que o projeto marca como gerados.
Antes de aprovar a mesclagem, um envio que muda o trabalho pode exigir uma revisão das diferenças e novas provas dos cenários afetados.
Depois que você aprova a mesclagem daquela mudança, o tripulante verifica as atualizações e os reparos posteriores sem uma nova revisão de rotina.
Um reparo que altera o trabalho aprovado encerra a aprovação da mesclagem; as verificações obrigatórias, revisões solicitadas e regras do projeto continuam valendo.
Cada passo entre a revisão e o tripulante aparece na **Atividade** da tarefa como uma linha, como "A rodada de revisão 2 em 7551832 encontrou 8 pontos a corrigir; o app os enviou ao tripulante.", e as palavras enviadas ao tripulante ficam na aba **Tripulante**.
Uma linha de uma rodada de revisão também diz o tamanho da mudança naquela versão, como "A mudança em 7551832 soma +4.621 −0 linhas.", contando à parte os arquivos que o projeto marca como gerados, para você ver uma mudança crescer de uma rodada para a outra.
Quando uma mudança cresce muito além do plano aprovado ao longo das rodadas de revisão, o revisor, ou o tripulante quando não há revisão aberta, para de acrescentar ao mesmo desenho e pergunta a você em um cartão: um passo menor que já funcione, um desenho mais simples que mantenha cada garantia, ou seguir como está. Sua resposta vale até a mudança ultrapassar o que você aceitou.

### Quando uma verificação ao vivo não pode rodar {#when-a-live-check-cannot-run}

Quando uma verificação da prova não pode rodar, como uma que precisa de um segundo computador, o tripulante pergunta a você em um cartão quais verificações podem seguir sem prova ao vivo; o resto fica retido.
Seu imediato pode fazer a mesma pergunta no próprio cartão, e sua resposta ali vale para aquela tarefa.
O tripulante pode continuar corrigindo o trabalho enquanto o cartão espera: sua resposta continua valendo enquanto as verificações que ele nomeia disserem o mesmo e nada mais novo as tiver rodado.

### Qual modelo revisa {#which-model-reviews}

Uma revisão independente roda em um modelo de um provedor diferente do que construiu a mudança, no mesmo nível, para que outra família de modelos a leia.
Quando nenhum outro provedor em que você entrou tem um modelo nesse nível, a revisão roda no provedor de quem construiu a mudança.

Sua franquia é a única exceção.
Quando todo modelo dos outros provedores nesse nível tem 10% ou menos restante, ou está gastando créditos, e o provedor de quem construiu a mudança tem ali um modelo com mais de 10%, a revisão fica nesse provedor.
Um modelo de outro provedor cuja franquia ainda não foi lida continua fazendo a revisão.

O **Why this model** da tarefa diz qual modelo revisa e nomeia o que ficou de lado.

Para escolher você mesmo o modelo, diga ao seu imediato:

- "Revise minhas mudanças com" e o nome do modelo: seu imediato guarda isso como uma orientação permanente para as próximas revisões, usada enquanto esse modelo puder fazer a revisão.
- "Mova" a chave de uma revisão "para" um modelo: seu imediato move aquela revisão em andamento.

## Trocar o modelo de uma tarefa {#switch-a-tasks-model}

Uma tarefa que já começou pode trocar para outro modelo e continuar de onde está.
Ela mantém a chave, a branch, a cópia de trabalho, o registro e o pull request; só muda o modelo que faz o trabalho.

Na aba **Info** da tarefa, toque no valor de **Modelo**, ou execute **Trocar o modelo da tarefa** na busca de comandos.
O menu lista os quatro níveis de Dificuldade, Premium, Difícil, Normal e Simples.
Cada nível abre uma lista ao lado:

- **Auto** nomeia o modelo que o app escolheria agora naquele nível; escolha-o para deixar o app escolher.
- Depois, cada modelo que você colocou naquele nível em Ajustes → **Inteligência**. O que está trabalhando agora diz **Em uso**.

Um modelo que não pode assumir a tarefa agora continua na lista, esmaecido, com o motivo: por exemplo, a franquia do plano dele acabou, ou ele não consegue ler as imagens do que você pediu.
Use as setas para se mover pelo menu, a seta para a direita para abrir um nível, a seta para a esquerda para voltar e Esc para fechá-lo.

Você também pode pedir ao seu imediato, como "Troque WEB-12 para" e o nome de um modelo.

Um tripulante no meio de um turno o termina primeiro: a troca espera, e o registro da tarefa diz “Vai trocar para” o novo modelo “quando este turno terminar”, com o modelo atual ainda trabalhando até lá.
O valor de **Modelo** mostra o modelo atual, uma seta e o novo, e **Dificuldade** mostra o novo nível do mesmo jeito quando ele muda.
Enquanto ela espera:

- **Trocar agora** interrompe o turno e troca na hora, e o novo modelo continua o trabalho.
- **Manter**, seguido do nome do modelo atual, continua no modelo atual.

Cada passo ganha uma linha na **Atividade** da tarefa.

Trocar não é o mesmo que pedir um resultado melhor.
Uma nova tentativa em um modelo mais forte começa uma tarefa nova que continua o trabalho, com a própria chave; uma troca mantém a mesma tarefa.

## Perguntar antes de mesclar {#asking-before-merging}

Cada projeto pergunta antes de mesclar ou mescla por conta própria.
O interruptor **Perguntar antes de mesclar** em Ajustes → Projetos define isso.
Quando ele está ligado, o trabalho terminado espera o seu cartão de mesclagem.
Quando está desligado, o trabalho que passa nas verificações pode ser mesclado sem perguntar a você, e você recebe depois um cartão com a história dele.
Para mudar isso em uma tarefa só, diga ao seu imediato.

## Um passo que espera o trabalho {#a-step-that-waits-on-work}

Quando você pede algo fora do seu projeto para quando o trabalho terminar, como fechar uma issue ou publicar uma novidade, seu imediato registra esse passo como uma tarefa própria.
Ela espera cada tarefa que faz o trabalho, inclusive as partes adicionadas depois.

- Ela só começa quando cada uma dessas tarefas mesclou a sua mudança, ou terminou sem nada para mesclar.
- Se uma delas for abandonada, o passo não faz nada e seu imediato avisa você.
- Se você pediu o passo para quando o trabalho estiver em uma versão publicada, ele espera até uma das tags do seu projeto conter o trabalho; veja [Automação](/pt-br/automation/#when-it-runs).
  O Infinitary lê por conta própria as tags do seu projeto a cada 5 minutos, então o passo começa logo depois que uma tag contém o trabalho; um projeto que nunca coloca tags nas suas versões não tem pelo que esperar.

O Infinitary não adiciona a uma mudança mesclada palavras que fechem uma issue, então uma issue se fecha pela própria tarefa desse passo.

## Fechar uma tarefa {#closing-a-task}

A maioria das tarefas se fecha sozinha:

- Mesclar a mudança dela fecha a tarefa.
- **Descartar** no cartão de mesclagem dela abandona o trabalho.
- **Concluído** em uma nota que responde à sua pergunta fecha a tarefa como respondida.

Você também pode fechar uma pelo cartão dela:

- **Abandonar tarefa** a encerra.
  Um tripulante que esteja trabalhando para, e o trabalho inacabado dele fica guardado.
- **Fechar como concluída**, em uma tarefa que já começou, diz que o trabalho está concluído.

Uma tarefa fechada mantém o registro dela.
O trabalho abandonado fica no quadro por uma semana, só para leitura.
