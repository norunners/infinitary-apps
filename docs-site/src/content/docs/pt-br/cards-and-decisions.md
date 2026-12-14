---
source:
  start:
    "9d7e569be61670c2"
  "#the-stack":
    "825662c3f206eb1f"
  "#which-project-a-card-is-about":
    "18593b55bd1241fb"
  "#the-list":
    "67cce1561ba5ecb6"
  "#side-by-side-on-a-wide-window":
    "2de24cc20d9b6468"
  "#notes-and-decisions":
    "bf6b3aee1900440d"
  "#answering-a-decision":
    "bcfa5ef78ceec0be"
  "#old-and-new-wording":
    "c05bed1b00287465"
  "#the-reply-field-and-the-thread":
    "8861058583725f9d"
  "#pointing-at-part-of-a-card":
    "59a116f170d01d5d"
  "#pointing-at-a-picture":
    "fcd6ef23f15f740f"
  "#putting-a-card-aside":
    "991e188c22a3d426"
  "#maximizing-a-card":
    "85b900b8ab9b6012"
  "#when-a-card-no-longer-fits":
    "7933ab3dbe226270"
  "#finding-words-in-a-card":
    "b8d71a7e044ef381"
  "#links-in-a-card":
    "385e226415cbfc72"
  "#merge-cards":
    "2d88f0eeb6edcf79"
  "#critique-a-plan":
    "b0dd380476e9a04a"
  "#things-only-you-can-do":
    "025ed1270e1337c3"
  "#past-cards":
    "db44c21a731ab8a2"
title: Cartões e decisões
description: Como o seu imediato e a sua tripulação trazem respostas e decisões para você em cartões, e como respondê-los.
---

Um cartão é a forma como o seu imediato ou um tripulante traz algo para você.
Ele traz uma resposta, uma constatação ou uma decisão, com as evidências por trás dela.
Os cartões aparecem no meio da janela, por cima do seu imediato.

## A pilha {#the-stack}

Quando há mais de um cartão esperando, eles formam uma pilha, e você vê um de cada vez.
Um cartão novo chega sem tirar do lugar o que você está lendo.
Entre cartões do mesmo tipo, os de tarefas mais urgentes vêm primeiro, depois os mais antigos; quando a prioridade de uma tarefa muda, os cartões se reordenam sem tirar do lugar o que você está lendo.

- **Mostrar o próximo cartão**: ⇧⌘] (Ctrl+Shift+] no Linux e no Windows).
- **Mostrar o cartão anterior**: ⇧⌘[ (Ctrl+Shift+[ no Linux e no Windows).

Para encontrar um cartão diretamente, abra a busca de comandos com ⌘K (Ctrl+K no Linux e no Windows) e digite parte do título, do projeto ou da chave da tarefa.
Selecione o cartão em **Cartões** e pressione Enter para trazê-lo à frente, mesmo se você o deixou de lado ou se o foco do projeto o mantém oculto.
Escolha **Ir para um cartão** na busca de comandos para listar todos os cartões abertos sem digitar um filtro.

Uma tarefa com um cartão esperando por você aparece em Aguardando você, em Tarefas.
As teclas desta página são as padrão; [Teclado](/pt-br/keyboard/) lista todas as teclas, para cada conjunto de teclas que você pode escolher.

## De qual projeto é um cartão {#which-project-a-card-is-about}

Um cartão sobre uma tarefa começa sua linha de cima com a chave da tarefa, como `WEB-12`.
A parte do projeto, `WEB`, fica mais clara que o número, então você vê de relance qual projeto enviou um cartão.
Aponte para a parte do projeto, ou chegue a ela com Tab, para ver o nome do projeto, quantas tarefas dele aguardam você, trabalham agora ou estão ociosas, e seus repositórios quando ele tem mais de um.
Aponte para o número para ver o resumo da tarefa.
Clicar em qualquer uma das partes, ou pressionar Enter nela, abre a tarefa.
Uma chave de tarefa no texto de um cartão, na conversa dele ou no painel Atividade se divide do mesmo jeito, e suas partes funcionam do mesmo jeito.
Um cartão que seu imediato escreve não nomeia nenhuma tarefa na linha de cima. Em vez disso, ele nomeia os projetos das tarefas em que age ou que menciona, como `APP · WEB · first mate`, e uma contagem como `+1` para os projetos além dos dois primeiros.
Aponte para um projeto, ou chegue a ele com Tab, para ver o resumo; clicar nele abre a tarefa daquele projeto.

## A lista {#the-list}

Para ver todos os cartões em espera de uma vez, pressione **Lista** no seletor de visualizações à esquerda dos números dos cartões, ou ⇧⌘U (Ctrl+Shift+U no Linux e no Windows).
O seletor tem três partes, **Lista**, **Pilha** e **Conversa**, e destaca a visualização que você vê; ⌥⌘← e ⌥⌘→ mostram a visualização à esquerda ou à direita dela.
Em repouso, ele mostra só a visualização em que você está; as outras duas aparecem quando o ponteiro ou o teclado chega até ele.
Cada cartão vira uma linha, na mesma ordem da pilha, com o tipo, a chave da tarefa, o título e quando chegou; um ponto azul marca um cartão que você ainda não leu, e um ponto laranja marca um cujo tripulante está trabalhando agora (substituindo o ponto azul enquanto o título continua claro e em negrito).
Pressione uma linha, ou vá até ela com ↑ e ↓ e pressione Enter, para abrir o cartão.
Depois que você responde ou deixa o cartão de lado, a lista volta com o próximo cartão selecionado; Esc ou **Lista** no seletor volta sem responder.
Sob o ponteiro, uma linha oferece **Deixar de lado**, e uma nota oferece também a própria marca, para você resolvê-la sem abrir.
O sinal de menos no canto superior direito da barra de título da lista deixa todos os cartões de lado de uma vez, como faz ⌥⇧⌘M (Ctrl+Alt+Shift+M no Linux e no Windows), para liberar o meio da janela.
Os cartões deixados de lado ficam recolhidos no fim da lista.
Pressione **Pilha** para voltar a ver um cartão por vez; o app lembra a sua escolha.

## Lado a lado em uma janela larga {#side-by-side-on-a-wide-window}

Em uma janela larga, a lista, o cartão e a conversa aparecem lado a lado como colunas, onde o meio da janela ficaria vazio ao lado de um cartão.
Com espaço para duas, a lista fica ao lado do cartão, e abrir a conversa a mostra no lugar da lista; com espaço para três, as três aparecem.
Só uma coluna por vez recebe ↑, ↓ e Enter, e a parte dela no seletor fica sublinhada: ⌥⌘← e ⌥⌘→ passam de uma coluna para outra, e ⇧⌘U (Ctrl+Shift+U no Linux e no Windows) passa entre a lista e o cartão.
Na lista, ↑ e ↓ mostram cada cartão ao lado conforme você avança, e Enter passa para o cartão.
Esc volta para a coluna de onde você veio; com duas colunas, Esc na conversa a fecha e traz a lista de volta.
Um cartão maximizado continua cobrindo as colunas, e Esc traz as colunas de volta.
Para ver uma visualização por vez, desative **Mostrar as visualizações lado a lado em janelas largas** em Ajustes, Aparência.

## Notas e decisões {#notes-and-decisions}

<img class="picture-dark" src="/pictures/window-dark.webp" alt="Um cartão de decisão no meio da janela, acima da caixa de mensagem: uma pergunta com duas opções, o campo de resposta e os botões Recusar, Salvar e adiar, e Aprovar e construir." width="1280" height="720" />
<img class="picture-light" src="/pictures/window-light.webp" alt="Um cartão de decisão no meio da janela, acima da caixa de mensagem: uma pergunta com duas opções, o campo de resposta e os botões Recusar, Salvar e adiar, e Aprovar e construir." width="1280" height="720" />

Um cartão é de um entre dois tipos, indicado no topo:

- Uma **Nota** conta algo para você e não pergunta nada.
  O único botão dela é **Entendi**, ou **Concluído** quando lê-la encerra a tarefa a que ela responde.
- Uma **Decisão** pede que você escolha.
  Ela oferece duas ou três escolhas, e a que o autor recomenda é o botão principal.

A maioria das decisões também tem um botão discreto, **Recusar**, para encerrar o cartão sem nenhuma das escolhas; escreva no campo abaixo se quiser dizer o motivo.

## Responder a uma decisão {#answering-a-decision}

Pressione um botão para escolher.
⌘1 (Ctrl+1 no Linux e no Windows) pressiona o botão principal, e ⌘2 a ⌘4, os outros.

Alguns cartões fazem mais de uma pergunta no corpo, ao lado da parte de que cada pergunta trata.
Escolha uma resposta para cada uma e depois pressione um botão para enviar todas juntas.
Clicar dentro do cartão nunca envia nada por conta própria.
Para enviar suas respostas sem escolher, pressione ⌘Enter (Ctrl+Enter no Linux e no Windows) em uma pergunta: elas vão como resposta, com o que estiver no campo de resposta, e o cartão continua.

- Nada é escolhido por você.
  A opção que o autor recomenda leva a marca **Recomendado**.
- Uma pergunta que você pode pular marca essa opção como **Padrão**.
  Se você não mexer na pergunta, sua resposta é a padrão.
- Uma contagem ao lado dos botões diz quantas perguntas ainda precisam de resposta.
  Quando os botões não cabem em uma linha, a contagem e **Recusar** ficam ao lado do campo de resposta.
- Cada pergunta com opções termina com **Outra coisa**.
  Escolha essa opção e escreva sua própria resposta no campo que se abre.

## Redação antiga e nova {#old-and-new-wording}

Quando um cartão pede que você confirme uma nova redação para algo que já está em vigor, como uma diretriz, o pedido de uma automação, um manual ou o arquivo de instruções de um projeto, ele mostra a redação atual ao lado da redação proposta.
As palavras que a nova redação remove aparecem riscadas, e as que ela acrescenta aparecem destacadas.
Em um cartão estreito, a redação proposta fica abaixo da atual.
Uma redação muito longa, ou que quase não tem nada em comum com a atual, aparece inteira e sem marcas.

## O campo de resposta e a conversa {#the-reply-field-and-the-thread}

Todo cartão tem, embaixo do corpo, um campo que diz “algo a acrescentar?”, exceto o de boas-vindas.
Uma resposta em um cartão que aparece enquanto seu imediato está parado espera até ele voltar, e o cartão continua ali até seu imediato responder nele.

- Digite nele e pressione **Chat** para enviar uma resposta sem escolher.
- Digite nele e pressione uma escolha para enviar suas palavras junto com essa escolha.

Uma resposta vai para quem escreveu o cartão.
Em um cartão que o próprio Infinitary mostra, a resposta vai para o tripulante que o pediu, ou então para o seu imediato.
A primeira resposta abre uma conversa ao lado do cartão, e o autor responde ali.
O campo e os botões do cartão vão para o pé da conversa, com **Chat** ainda por último, depois da escolha principal.
Quando o autor muda o cartão em resposta, o cartão é revisado no mesmo lugar, e a conversa avisa.
Para recolher a conversa de volta para dentro do cartão, pressione ⌘\ (Ctrl+\ no Linux e no Windows).

O cartão fica no lugar enquanto o autor trabalha na sua resposta.
Um tripulante redesenha o cartão uma única vez, quando termina.

Quando suas palavras na conversa decidem o que um cartão de decisão pergunta, o autor pode marcar a resposta dele como a que resolve o cartão.
As opções do cartão somem, e ele fica na sua frente marcado como "Resolvido pela sua resposta", com o que foi decidido e um único **Fechar**.
Suas palavras ficam como a resposta do cartão, então a mesma pergunta não é feita de novo.

## Apontar para uma parte de um cartão {#pointing-at-part-of-a-card}

Para dizer de qual parte de um cartão as suas palavras falam, aponte para ela.

1. Pressione **Apontar para**, o ponteiro no canto superior direito do cartão, antes da lupa, ou ⇧⌘A (Ctrl+Shift+A no Linux e no Windows).
2. Clique em uma parte do cartão, ou vá até ela com as setas do teclado e pressione Enter.
3. Digite um comentário, ou deixe-o vazio, e pressione **Pôr na fila**.

Você também pode selecionar palavras no cartão e pressionar **Anotar** embaixo delas.
Ao lado, **Copiar** copia as palavras selecionadas por inteiro, como o ⌘C (Ctrl+C no Linux e no Windows).
Um clique com o botão direito em palavras selecionadas na janela principal do Infinitary abre um menu com **Copiar**; em um campo de texto, ele também tem **Recortar**, **Colar** e **Selecionar Tudo**.
Uma página da web na aba Navegador de uma tarefa, uma imagem aberta e o grafo de conhecimento mantêm o próprio clique com o botão direito.

Você também pode mover um cursor pelas palavras de um cartão e selecionar ou responder pelo teclado, como nos modos normal e visual do Vim.
Com as teclas do Vim ou do Tmux, pressionar uma tecla de movimento em um cartão (`h`, `j`, `k`, `l`, `w`, `b`, `e`, `0`, `$`, `G`, ←, →, Home ou End) mostra o cursor onde você clicou ou nas primeiras palavras visíveis, enquanto ↑, ↓ e Espaço continuam rolando e levando o cursor junto.
Com outras teclas, procure **Mover um cursor no cartão** nos comandos (ou **Selecionar palavras no cartão** para selecionar direto).
Em um cartão de decisão, use `{` e `}` com Vim ou Tmux (ou **Próxima pergunta** e **Pergunta anterior** com outras teclas) para passar entre perguntas e para os botões do rodapé depois da última; Espaço escolhe uma opção, Enter escolhe uma opção única e passa à próxima pergunta, `1` a `9` escolhem por número, e `i` ou Enter abrem um campo de texto onde Esc volta ao cursor.
A partir do cursor, pressione Shift com uma seta (ou `v` com Vim ou Tmux) para selecionar palavras, amplie a seleção com as teclas de movimento (`o` troca as pontas com Vim ou Tmux) e pressione Enter para escrever uma nota, `y` para copiar ou `V` (Shift+V) com Vim ou Tmux para apontar para a parte inteira.
Esc sai da seleção de volta ao cursor e um segundo Esc oculta o cursor; depois de colocar uma nota na fila, o cursor volta ao fim dessas palavras.
Uma faixa no pé da janela lista as teclas ativas de cada modo.

Cada nota espera na conversa do cartão, marcada **Não enviada**, com **Editar** e **Remover**.
**Apontar para** se desliga depois de cada nota, então pressione de novo para a próxima parte.
Com duas notas esperando, **Chat** mostra **Enviar 2 notas**, e as envia juntas como uma única resposta.
O autor do cartão lê cada nota com a parte para a qual ela aponta, e com onde ela está em palavras: a opção ou a linha que contém as palavras escolhidas, a pergunta ou o título acima delas e, no cartão de uma automação, a tarefa em cuja linha elas estão.
Assim, uma nota sobre uma palavra que o cartão repete muitas vezes ainda chega à única pergunta que você quis dizer.
Seu imediato passa uma nota só para a tarefa ou o item que esse lugar nomeia; quando o lugar pode indicar vários, ele pergunta na conversa do cartão qual você quis dizer antes de passar a nota.

### Apontar para um lugar em uma imagem {#pointing-at-a-picture}

Clique em uma imagem de um cartão para vê-la maior.
Ali, pressione **Apontar para** para marcar um lugar nela.

- Com **Caixa ou ponto**, arraste uma caixa ou pressione um ponto.
- Com **Linha à mão livre**, desenhe uma linha.
- Pelo teclado, as setas movem uma caixa, Shift com uma seta muda o tamanho dela e Enter escreve a nota.

Cada marca recebe um número, e a nota dela espera na conversa do cartão com uma cópia pequena da imagem.
Quando você envia, o autor recebe a imagem com todas as marcas desenhadas nela.
Uma resposta leva imagens até 25 MB no total.

## Deixar um cartão de lado {#putting-a-card-aside}

Cada cartão tem um sinal de menos no canto, **Deixar de lado**.
Ele esconde o cartão sem respondê-lo.
Suas escolhas e o que você digitou ficam com ele.
O cartão espera em Aguardando você, em Tarefas, e volta quando o autor o muda.
Em uma decisão, o trabalho que aguarda essa decisão continua parado até você responder ou pressionar **Recusar**.

- **Deixar o cartão de lado**: ⇧⌘M (Ctrl+Shift+M no Linux e no Windows).
- **Deixar todos os cartões de lado ou trazê-los de volta**: ⌥⇧⌘M (Ctrl+Alt+Shift+M no Linux e no Windows).

Para trazer um cartão de volta, clique na tarefa dele em Tarefas.

## Maximizar um cartão {#maximizing-a-card}

**Maximizar o cartão**, as setas logo antes do menos no canto de um cartão, dá ao cartão toda a altura da janela para uma leitura longa; **Restaurar o cartão** ou Esc devolve o tamanho habitual.
A caixa de mensagem sai do caminho enquanto um cartão está maximizado.
Seus painéis laterais abertos ficam ao lado do cartão enquanto o espaço entre eles ainda comporta um cartão Completo, e F6 continua chegando até eles.
Numa janela mais estreita, eles saem do caminho e o cartão ocupa a janela; recolha seus painéis para dar a janela inteira a ele também numa janela larga.

## Quando um cartão não faz mais sentido {#when-a-card-no-longer-fits}

Cada motivo pelo qual você quer encerrar ou tirar um cartão da frente tem um caminho:

- **Não, nenhuma destas**: pressione **Recusar**. O cartão fecha e o autor segue em frente sem essas escolhas.
- **Resolvido em outro lugar**: escreva onde foi resolvido e pressione **Recusar**. O cartão fecha e o autor lê esse trabalho e segue a partir dele sem refazê-lo nem desfazê-lo.
- **Não se aplica mais**: escreva o motivo e pressione **Recusar**. O cartão fecha e o autor descarta a pergunta.
- **Ainda não**: pressione **Deixar de lado**. O cartão se esconde e o trabalho continua esperando por você.
- **Conversar sobre isso**: escreva sua mensagem e pressione **Chat**. O cartão continua aberto enquanto o autor responde, revisa ou retira.
- **Visto e resolvido**: pressione **Fechar** em um cartão encerrado ou **Entendi** em uma nota. O cartão sai da tela e o registro não muda.

## Buscar palavras em um cartão {#finding-words-in-a-card}

Pressione ⌘F (Ctrl+F no Linux e no Windows), ou a lupa no alto do cartão, para buscar palavras no cartão que está na tela.
Digite no campo que se abre, e os resultados se acendem enquanto você digita.
Maiúsculas e acentos não fazem diferença.
Um contador como “2 de 7” diz em qual resultado você está.

- **Próximo resultado**: Enter ou ⌘G (Ctrl+G no Linux e no Windows).
- **Resultado anterior**: Shift+Enter ou ⇧⌘G (Ctrl+Shift+G no Linux e no Windows).
- **Fechar a busca**: Escape.

Com as teclas do Vim ou do Tmux, / abre a busca no cartão na tela, Enter sai do campo para o cartão com os resultados ainda destacados, e N e Shift+N vão para o próximo resultado e para o anterior.

A busca percorre o cartão inteiro: o título, o corpo, as seções recolhidas e a conversa do cartão.
Uma seção recolhida se abre quando o resultado está dentro dela.
Funciona do mesmo jeito em um cartão anterior, na [conversa inteira](/pt-br/the-first-mate/#the-whole-conversation) e no cartão de uma tarefa, menos na aba Navegador.

## Links em um cartão {#links-in-a-card}

Um endereço da web em um cartão abre no seu navegador padrão quando você clica nele, toca nele ou pressiona Enter sobre ele.
Isso inclui um endereço que um tripulante escreveu como texto comum, como um passo que diz para abrir uma página de login, no seu computador e no seu iPhone ou iPad.
Vale para endereços que começam com https:// e para endereços http:// do seu próprio computador.
Um endereço longo quebra a linha dentro do cartão.
Um endereço que o app não consegue abrir fica como texto, no cartão e na conversa, para nunca parecer um link que não faz nada.
Um endereço na conversa de um cartão, nas suas respostas e nas da tripulação, abre do mesmo jeito.

## Cartões de mesclagem {#merge-cards}

Quando uma mudança está pronta, o tripulante dela traz um cartão de mesclagem.
Ele conta a história da mudança: por quê, o que mudou e o que foi verificado.

**Imagens de Antes e Depois.**
Cada tela que a mudança toca mostra como era antes e como fica depois, lado a lado.
Uma tela nova mostra só o Depois.
Clique em uma imagem para vê-la maior e para [apontar para um lugar nela](#pointing-at-a-picture).
Na visualização maior, as teclas de seta ou as setas nas laterais passam por todas as imagens do cartão, então o Antes e o Depois de uma tela ficam a uma tecla de distância.
Uma gravação de demonstração tem um botão de reproduzir.

**O desenho de risco.**
No canto superior direito do cartão, um pequeno desenho avalia a mudança em sete aspectos: Alcance, Comportamento, Desfazer, Evidências, Sensibilidade, Novidade e Dependências.
Cada um é baixo, médio ou alto, e a forma cresce na direção dos mais altos.
Pare o ponteiro sobre um ponto para ler o motivo do tripulante.
Não há uma nota geral.

**Arquivos para salvar.**
Uma mudança pode trazer arquivos para você guardar, como um documento que ela edita ou uma imagem feita a partir dela.
Cada um tem uma linha com **Salvar**, e nada chega ao seu computador até você apertar.
Quando as palavras do cartão precisam do espaço, dois ou mais arquivos se recolhem em uma linha que os nomeia, com **Mostrar tudo** e **Salvar tudo**.
Um PDF, uma gravação, uma imagem ou um som também tem **Ver**, que abre o arquivo no visualizador do próprio app sobre a janela: passe as páginas ou dê zoom num PDF com as setas e + ou -, toque uma gravação com Espaço, salve de lá e aperte Esc para fechar.
Um arquivo da mudança vem da versão oferecida, e a linha diz quando um arquivo foi feito a partir de uma versão anterior.

**Os botões.**
**Mesclar a solicitação de pull** mescla a mudança, **Revisar com cuidado** pede antes uma revisão independente, e **Descartar** abandona o trabalho.
Quando o servidor do projeto ainda precisa da revisão de uma pessoa, o botão diz **Mesclar quando for aprovada**: seu clique fica guardado, a tarefa espera pelos revisores indicados, e a mudança é mesclada assim que eles aprovam. Se o GitHub deixa sua conta conectada mesclar sem a revisão, o botão continua **Mesclar a solicitação de pull**, a linha **Aprovação** diz que sua conta pode mesclar sem ela, e seu clique mescla na hora.
Quando as mesclagens de um projeto precisam de revisão, a solicitação de pull abre como um rascunho, e o botão diz **Enviar para revisão**: seu clique a marca como pronta para quem o cartão nomeia, ou o cartão diz quem pode aprovar quando o serviço não chama ninguém, e a mudança é mesclada quando aprovada.
Veja [Sua primeira tarefa](/pt-br/your-first-task/) para saber o que cada botão faz enquanto as verificações rodam ou depois que elas falham.

## Pedir uma crítica de um plano {#critique-a-plan}

Um cartão de plano pronto para aprovar tem um botão **Criticar** à esquerda do botão principal.
Aperte para que um revisor independente leia o plano antes de você aprovar: ele lê o cartão, suas palavras e o relatório do planejador, nunca a conversa do planejador, e vê se a direção e a forma do plano estão certas.
Nada é aprovado nem fechado, e o cartão continua aberto com uma linha de crítica que diz qual modelo está lendo.
Quando a crítica termina, a linha conta os apontamentos por gravidade, e o planejador revisa o mesmo cartão: muda o plano onde concorda, pergunta a você onde só sua escolha decide e recolhe os apontamentos no cartão.
Depois que o plano muda, o botão passa a ser **Criticar de novo**.
Decidir automaticamente e deslizar nunca apertam esse botão.

## Coisas que só você pode fazer {#things-only-you-can-do}

Às vezes uma mudança precisa, depois de mesclada, de algo que só você pode fazer, como atualizar um app em outro computador.
O cartão de mesclagem então lista isso depois de descrever a mudança, em “Depois da mesclagem, você precisa…”, com o que acontece se você esperar.
Um plano também pode precisar de uma etapa assim, como uma compra ou um pedido em seu nome.
O cartão dele lista isso em “Etapas que só você pode fazer”, e depois que você aprova o plano, as partes que precisam da etapa esperam por ela.
Um plano dividido em partes mostra “Quando cada parte e etapa começa” como um gráfico depois do próprio texto e das perguntas, com essas etapas logo em seguida; qualquer outro plano lista as etapas no topo.
No gráfico, cada parte e etapa é uma barra onde começa, como quando você aprova o plano ou quando uma parte anterior é mesclada, com uma linha tracejada saindo de cada coisa que ela espera.
Todas as barras têm o mesmo tamanho: o app sabe a ordem em que as partes começam, não quanto tempo cada uma leva.
Uma legenda abaixo do gráfico nomeia cada marca que ele desenha, e uma parte que entrega uma mudança tem sua caixa de revisão cuidadosa na linha dela; uma parte que só encontra uma resposta diz que não altera nada e não tem caixa.
Quando cada parte e etapa começa assim que você aprova o plano, o cartão as lista sem o gráfico, cada uma com seu início, sua condição e sua caixa de revisão cuidadosa.
O cartão de uma etapa só chega depois que a tripulação termina o trabalho de que a etapa precisa.
Uma etapa também pode esperar uma versão publicada: o cartão dela volta assim que uma das tags do seu projeto contém esse trabalho, e diz o nome da tag.
Um plano pode dizer isso no próprio cartão, para uma etapa ou para uma parte que só deve começar quando uma versão publicada contiver o trabalho de que precisa, e o gráfico mostra essa espera na linha dela.

O cartão que anuncia a etapa e o cartão da própria etapa explicam por que a tripulação não pode realizá-la por você.
Depois que você mescla a mudança ou aprova o plano, cada um desses itens volta como um cartão próprio.
Faça o que ele diz e depois pressione o botão dele para confirmar.
Se não deu certo, cole o que você viu no campo dele e escolha **Falhou**, e o seu imediato providencia uma correção.
Uma etapa feita num site também pode oferecer **Fazer no navegador da tripulação**: o seu imediato inicia uma tarefa que faz a etapa no navegador da tripulação, e lá você só entra na conta, digita um código, paga ou escolhe.
**Agora não** deixa o cartão em Aguardando você, em Tarefas.
**Recusar** diz que você não vai fazer: o cartão fecha, a etapa é descartada e o seu imediato recebe a sua recusa com o que você escreveu.

Uma etapa que precisa de permissões de administrador, como reconstruir o sistema de um Mac, mostra o comando exato por inteiro, com **Copiar**.
Na janela do Infinitary em um computador que a etapa indica, **Executar no Terminal** abre o comando no seu próprio terminal lá.
Seu terminal mostra o comando de novo e só o executa quando você pressiona Return; fechar a janela não executa nada.
Como terminou volta para a conversa do cartão com o final da saída, e uma etapa concluída pelo sucesso do comando se conclui sozinha.
Em uma janela em outro computador, ou no seu celular, o cartão diz onde tocar em **Executar no Terminal**.

## Cartões anteriores {#past-cards}

Um cartão que você respondeu fica guardado.
Abra a tarefa dele e escolha a aba **Cartões** para lê-lo de novo, com o que você escolheu.
Se o cartão trazia arquivos, eles voltam a aparecer abaixo dele com **Salvar** (ou **Abrir** depois de salvos) e **Salvar tudo** quando se recolhem, da versão mais recente do cartão; nada é copiado até você pressioná-los.
Um PDF, uma gravação, uma imagem ou um som ali também tem **Ver**.
[A conversa inteira](/pt-br/the-first-mate/#the-whole-conversation) também lista os cartões que você respondeu, na visualização **Cartões**.
