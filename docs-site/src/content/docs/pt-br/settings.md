---
source:
  start:
    "fbd0ab74252b686a"
  "#the-sections":
    "acc8f324980df860"
  "#general":
    "29a5c99d0d2bd918"
  "#appearance":
    "edcfa9907ae23156"
  "#fonts":
    "1aabbfb466bd221d"
  "#language":
    "525df963d359e5a4"
  "#sound":
    "ce8c318fad843683"
  "#runbooks":
    "c087bb55ce4698c1"
title: Ajustes
description: O que cada seção dos Ajustes contém, com Geral e Aparência explicadas aqui e um link para as demais.
---

Abra os Ajustes com ⌘, (Ctrl+, no Linux e no Windows), com o botão **Ajustes** no topo da janela ou com **Abrir Ajustes** na busca de comandos.
As seções ficam listadas à esquerda.
As setas para cima e para baixo passam de uma para outra, e Escape ou **Voltar** sai dos Ajustes.

Você também pode pedir ao seu imediato para mudar um ajuste por você, como “mude para o tema claro” ou “ative a música ambiente”.

Quando um cartão pede que você mude um ajuste, o botão dele diz onde esse ajuste fica, como **Ajustes › Integrações › Comando do Infinitary**, quando você para o ponteiro sobre ele ou chega a ele com Tab.
Ao pressioná-lo, a seção abre com o ajuste à vista e o controle pronto, e mudá-lo continua sendo escolha sua.

Para encontrar um ajuste pelas palavras dele, digite em **Encontrar um ajuste**, no alto da lista de seções, ou pressione ⌘K (Ctrl+K no Linux e no Windows) e digite ali.
Palavras como caixa de entrada, tema ou gastos encontram o ajuste mesmo quando o nome dele não as tem; escolha um com as setas e pressione Enter para abri-lo como faz o botão de um cartão.

<img class="picture-dark" src="/pictures/command-search-settings-dark.webp" alt="A busca de comandos depois de digitar inbox: um grupo Ajustes mostra Comando do Infinitary, com a seção dele, Integrações, na linha de baixo. Acima aparece um comando da janela cujas palavras incluem inbox." width="600" height="300" />
<img class="picture-light" src="/pictures/command-search-settings-light.webp" alt="A busca de comandos depois de digitar inbox: um grupo Ajustes mostra Comando do Infinitary, com a seção dele, Integrações, na linha de baixo. Acima aparece um comando da janela cujas palavras incluem inbox." width="600" height="300" />

<img class="picture-dark" src="/pictures/settings-dark.webp" alt="Ajustes abertos em Geral: as seções à esquerda, de Geral a Dispositivos com Observar abaixo, e as linhas Abrir ao fazer login, Mostrar no Dock, avisos, Ditado, Seus painéis, Manter os arquivos de trabalho de uma tarefa fechada, Excluir dados das tarefas e Redefinir o Infinitary. O campo Encontrar um ajuste fica acima das seções, e a linha das ações da tripulação fica abaixo da linha de avisos." width="1280" height="866" />
<img class="picture-light" src="/pictures/settings-light.webp" alt="Ajustes abertos em Geral: as seções à esquerda, de Geral a Dispositivos com Observar abaixo, e as linhas Abrir ao fazer login, Mostrar no Dock, avisos, Ditado, Seus painéis, Manter os arquivos de trabalho de uma tarefa fechada, Excluir dados das tarefas e Redefinir o Infinitary. O campo Encontrar um ajuste fica acima das seções, e a linha das ações da tripulação fica abaixo da linha de avisos." width="1280" height="866" />

## As seções {#the-sections}

| Seção | O que contém | Mais |
| --- | --- | --- |
| **Geral** | Abrir ao fazer login, avisos, ditado, seus painéis, por quanto tempo os arquivos de trabalho de uma tarefa fechada ficam, Compartilhamento e a versão que você usa | [Abaixo](#general) |
| **Aparência** | Tamanho, cartões, tema, fontes, idioma e música ambiente | [Abaixo](#appearance) |
| **Painéis** | Onde cada painel fica nas laterais da janela, quais aparecem, e remover os seus | [Painéis](/pt-br/panels/#arrange-your-panels) |
| **Teclado** | Seu conjunto de teclas e as teclas de cada comando e **Mostrar a dica de tecla quando o campo de entrada estiver sem foco** | [Teclado](/pt-br/keyboard/) |
| **Projetos** | Seus projetos e, para cada um, o cuidado, como ele mescla e onde ele roda | [Projetos](/pt-br/projects/) |
| **Inteligência** | Suas assinaturas de IA, o modelo do seu imediato, os modelos que sua tripulação usa e um limite de gastos | [Assinaturas e franquia](/pt-br/subscriptions-and-quota/) |
| **Manuais** | Orientações que seu imediato segue em cada tipo de trabalho, inclusive as suas | [Manuais](/pt-br/runbooks/) |
| **Uso** | Quanto seu imediato e sua tripulação já usaram | [Uso](/pt-br/subscriptions-and-quota/#usage) |
| **Automação** | Pedidos que rodam em um horário marcado ou quando algo acontece, e serviços mantidos em execução | [Automação](/pt-br/automation/) |
| **Integrações** | Seus logins do GitHub, do GitLab e do Bitbucket, serviços que você conecta, como o Google, e o que cada um pode fazer sem perguntar a você | [Integrações](/pt-br/integrations/) |
| **Segredos** | Valores que sua tripulação usa mas nunca vê, e os sites em que você fez login no navegador de uma tarefa | [Segredos](/pt-br/secrets/) |
| **Dispositivos** | Seus outros computadores e celulares, e como eles encontram este computador | [Seus outros computadores](/pt-br/your-other-computers/), [iPhone e iPad](/pt-br/iphone-and-ipad/) |

Em um computador que controla seu imediato de outro lugar, Aparência, Teclado e Painéis pertencem a esse computador, e as outras seções ao computador em que seu imediato vive.
Veja [Seus outros computadores](/pt-br/your-other-computers/).

## Geral {#general}

- **Abrir ao fazer login** abre o Infinitary quando você faz login no seu computador.
- **Mostrar no Dock**, no Mac, esconde o ícone do Dock quando está desligado, e a janela continua.
- **Avisar quando meu imediato precisar de mim** manda um aviso discreto para decisões e relatórios enquanto a janela está em segundo plano.
- **Hooks** executa seus próprios hooks do Claude Code antes e depois de cada chamada de um tripulante, da mesma forma em modelos Claude, Pi e Antigravity.
  Ele começa desativado; ativado, lista cada hook das suas configurações de usuário do Claude Code, das configurações `.claude` dos seus projetos e os que você adiciona ali, com o comando exato e os arquivos que ele executa.
  Nenhum é executado até você pressionar o **Ativar** dele, e um hook pode parar uma chamada ou marcar o resultado dela como falha.
  Se o comando ou os arquivos de um hook mudarem depois, ele mostra **Alterado**, e a versão que você ativou continua sendo executada até você pressionar **Ativar de novo**.
  Cada arquivo que um comando executa tem um botão **Ler** que mostra o texto dele, e a linha diz que os hooks são executados no computador que executa o tripulante, na cópia de trabalho dele.
  Em um computador que a sua organização gerencia, os hooks dela aparecem primeiro em **Definidos pela sua organização**, com onde cada um foi definido; eles são executados antes dos seus em qualquer modelo, com Hooks ativado ou não, e você não pode alterá-los.
  Em um tripulante do Claude, um hook que as configurações gerenciadas do próprio Claude Code também têm fica a cargo do Claude Code, que responde a ele pelas próprias regras e o executa junto com os seus.
  Se a sua organização executa só os próprios hooks, Hooks mostra **Desativado** com onde isso foi definido, e os seus continuam desativados.
- **Ditado** permite pressionar ou segurar uma tecla para falar em vez de digitar, e a fala vira texto no seu computador.
  Desligado, ele deixa a tecla e o microfone para outros apps.
  Veja [O imediato](/pt-br/the-first-mate/#talk-instead-of-typing).
- **Seus painéis** tira do ar todos os painéis que seu imediato criou para você, e os que você adicionou, até você ligá-lo de novo.
- **Manter os arquivos de trabalho de uma tarefa fechada** define por quanto tempo as evidências, a pasta temporária e os rascunhos de um tripulante ficam depois que a tarefa fecha: **Uma semana**, **30 dias**, **90 dias**, **Um ano** ou **Até eu removê-los**.
  Um tempo maior os move para uma pasta de arquivos de trabalho mantidos, separada do registro da tarefa, e os exclui quando o tempo acaba.
  **Abrir pasta** mostra os arquivos, e **Remover** exclui todos depois de uma pergunta; um tempo menor diz de quantas tarefas exclui arquivos e pergunta antes.
  Em um computador que executa o trabalho, eles vão para uma pasta de arquivos de trabalho mantidos nesse computador, e a linha mostra quanto cada computador mantém.
  Um computador com uma versão mais antiga continua apagando a pasta temporária de uma tarefa quando ela fecha, e deixa os outros arquivos onde estão até o tempo acabar.
  Alguns arquivos saem pela própria regra, seja qual for a escolha: arquivos do Google depois de 30 dias, a cópia de trabalho de uma tarefa quando ela fecha e os arquivos que o Infinitary cria para si.
  Outros estão fora do alcance do Infinitary: os arquivos dos próprios programas de IA, os rascunhos que eles deixam na pasta temporária do seu computador, o que os provedores de IA guardam, os logs no host do seu projeto e seus backups.
- **Excluir dados das tarefas** remove todas as tarefas, com a cópia de trabalho, as notas, os cartões e os arquivos de trabalho mantidos de cada uma, e o conhecimento que sua tripulação registrou.
  Seus projetos, logins e ajustes ficam.
  Pressione **Excluir** e depois **Confirmar exclusão**.
- **Redefinir o Infinitary** deixa o Infinitary neste computador como estava logo depois de instalado.
  Ele apaga tudo o que o Infinitary guarda aqui, incluindo tarefas, logins, Segredos, ajustes e dispositivos pareados, enquanto os projetos nas suas próprias pastas mantêm todos os arquivos e commits.
  Pressione **Redefinir**, depois **Redefinir o Infinitary**, e confirme que é você do jeito que seu computador pedir.
  Veja [Redefinir o Infinitary](/pt-br/update-and-remove/#reset-infinitary).
- **Compartilhamento** contém o interruptor **Diagnóstico**, uma linha sobre o que a verificação de atualizações nos informa seja qual for a posição desse interruptor, e **O que sairia deste computador**.
  **Política de privacidade** abre nossa política de privacidade, que está em inglês, no seu navegador; os Ajustes do celular → **Geral** também a têm.
  Veja [O que sai do seu computador](/pt-br/what-leaves-your-computer/#diagnostics-the-one-switch-that-sends-to-us).
- **Versão** diz a versão que você usa e abre de novo cada nota de versão que já foi mostrada a você.
  Embaixo dela, o Infinitary diz se você está com a versão mais recente, com um botão como **Verificar atualizações**.
  Veja [Atualizar e remover o Infinitary](/pt-br/update-and-remove/).

Em um computador que sua organização gerencia, Geral também mostra **Definido pela sua organização**: o que a política dela desativa e de onde vem cada ajuste.
Nada ali pode ser alterado no app; veja [Gerenciar o Infinitary na sua organização](/pt-br/manage-in-your-organization/).

Em um computador que controla seu imediato de outro lugar, Geral também lista **Logins em sites**: os sites em que você fez login no [navegador de uma tarefa](/pt-br/the-crews-browser/#signed-in-sites) ali.
No computador em que seu imediato vive, eles ficam em **Sites com login** em **Segredos**.

Você pode remover um painel seu ou adicionado pela lista sem reativar os painéis, mesmo no modo de segurança.
Com **Seus painéis** desativado, a lista aparece abaixo do interruptor em **Ajustes → Geral**. Escolha **Remover** ao lado do painel e confirme.

## Aparência {#appearance}

- **Tamanho** deixa o texto e tudo em volta maiores ou menores, em 80, 90, 100, 110, 125 ou 150%.
- **Tamanho padrão dos cartões** escolhe como os cartões se abrem: **Normal**, **Largo**, **Completo** ou **Maximizado**.
  Você ainda pode redimensionar cada cartão.
- **Manter os cartões maximizados** mantém todos os cartões maximizados depois que você maximiza um, até você restaurar um.
- **Mostrar as visualizações lado a lado em janelas largas** vem ativado e mostra a lista de cartões, o cartão e a conversa como colunas em uma janela larga.
- **Nomes dos modelos da tripulação** mostra os nomes dos modelos enquanto seus tripulantes usam só uma órbita.
- **Agrupar a animação da tripulação por projeto** reúne os tripulantes de cada projeto na animação da tripulação, seja qual for o computador que os executa.
  Vem desligado e aparece enquanto você tiver dois projetos ou mais.
  A busca de comandos e o seu imediato também podem alterá-lo.
- **Véu da janela**, no Mac, define quanto da cor do tema cobre o fundo desfocado.
  40% é o padrão, o que mantém o texto legível sobre uma área de trabalho clara.
- **Tema** é **Escuro**, **Claro** ou um de treze temas com o nome que o autor deu, como **Dracula**, **Catppuccin Mocha** ou **Rosé Pine Dawn**.
  A escolha muda na hora as cores da janela, dos cartões e dos painéis, e as setas do teclado passam de uma opção para outra.
  Para ter um tema seu, descreva-o ao seu imediato, como "um terminal verde antigo": ele salva o tema em **Seus** e o aplica na hora, e o Infinitary mantém todas as cores fáceis de ler.
  **Descrever o seu** começa essa mensagem, e **Remover** apaga o tema seu que está em uso.
  Seus temas estão em todos os seus computadores, então **Remover** tira um de todos, e um computador que o usava volta para **Escuro** ou **Claro**.

### Fontes {#fonts}

O Infinitary tem três fontes que você pode escolher:

- **Fonte do app**: as palavras da janela, dos painéis, dos botões e dos Ajustes.
- **Fonte de leitura**: o que a tripulação escreve nos cartões.
  Ela fica como **A mesma do app** até você escolher outra.
- **Fonte de código**: código, teclas e chaves de tarefa.

Cada uma oferece a fonte própria do Infinitary, **Fonte deste computador** ou uma das suas **Fontes instaladas**.

### Idioma {#language}

**Idioma** define as palavras que o Infinitary mostra e o idioma em que seu imediato e sua tripulação escrevem para você.
Inglês é o padrão.
Os outros são chinês simplificado, chinês tradicional, japonês, coreano, espanhol, francês, alemão, português do Brasil, vietnamita, árabe e russo, cada um com o nome no próprio idioma.
Algumas partes do Infinitary ainda aparecem em inglês.

### Som {#sound}

**Música ambiente** toca uma música tranquila feita no seu computador enquanto toca, então ela nunca se repete.
Ela acompanha a tripulação e soa um sininho quando algo espera por você.
Ela fica desligada até você ligá-la.

- **Estilo** escolhe a música, entre dez estilos de quatro tipos: **Espaço**, **Piratas**, **Náutico** e **Ilha**.
  Ele começa em **Infinitary**.
- **Sua própria música** tem **Descrever a sua**, que começa uma mensagem para o seu imediato.
  Descreva a música que você quer, e seu imediato a escreve como um estilo, listado em **Seus**, em **Estilo**.
  **Remover** aparece enquanto um dos seus próprios estilos está escolhido, e o tira da lista.
  Seus estilos também estão em todos os seus computadores, então **Remover** tira um de todos, e um computador que o tocava passa a tocar **Infinitary**.
- **Volume** define o quanto a música toca alto.
- **Pausar quando você sair**, em um Mac ou um PC com Windows, pausa a música enquanto sua tela está desligada ou bloqueada, para que ela não mantenha seu computador acordado.
  Ela volta a tocar quando você retorna, e essa chave fica ligada até você desligá-la.

Um botão de som fica logo antes de **Ajustes**, no topo da janela, com a música ligada ou desligada.
Pressione-o para ligar ou desligar a música; a chave **Música ambiente** muda junto.
Deixe o ponteiro sobre ele e ele mostra o nome da música que está tocando; deixe-o sobre o nome, ou pressione o nome, para escolher outro estilo na lista que aparece abaixo.
A busca de comandos também tem **Tocar ou parar a música ambiente** e **Escolher a música ambiente**.

## Manuais {#runbooks}

Um manual é uma orientação escrita que seu imediato e sua tripulação seguem em um tipo de trabalho.

- **Incluídos** lista os que vêm com o Infinitary.
  **Ver** lê um deles, e o interruptor dele o ativa ou desativa.
- **Seus** lista os manuais que você adicionou ou criou com seu imediato.
- **Crie os seus** tem **Sua pasta de manuais**, onde eles ficam, com **Abrir pasta**.
  Para criar um, peça ao seu imediato com as suas palavras.

[O que você pode pedir](/pt-br/what-you-can-ask-for/) mostra alguns dos trabalhos que os manuais incluídos orientam, como aulas e projetos pequenos por diversão.
Veja [Manuais](/pt-br/runbooks/).
