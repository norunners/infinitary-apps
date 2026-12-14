---
source:
  start:
    "d12644a3b9a4eb38"
  "#add-a-subscription":
    "94df10e72b4de4bf"
  "#name-your-accounts":
    "3efac4dd913976b8"
  "#more-than-one-claude-subscription":
    "4d8701f23ec98b6f"
  "#your-google-ai-plan-through-antigravity":
    "28abd3412a9a3a92"
  "#read-your-plans-allowance":
    "1ec09ec4907e7315"
  "#claude-code-access-through-a-hub":
    "d07234a332419e52"
  "#amazon-bedrock-through-your-organization":
    "7018e53e6dc805ec"
  "#choose-which-account-does-what":
    "8049cabb52c45143"
  "#new-models":
    "b1f2cf4c64080fe7"
  "#when-an-allowance-runs-out":
    "16dffff33b0481de"
  "#saved-codex-resets":
    "3df18a1eafaf612a"
  "#sign-in-again":
    "8db1c0aa66b73938"
  "#custom-api":
    "2e1518e1d11daa32"
  "#your-organizations-certificates":
    "59b035e615342af2"
  "#reasoning-on-your-own-server":
    "84555c2cd7666ab4"
  "#a-custom-apis-allowance":
    "cb66cde74bd78cbc"
  "#a-spending-budget":
    "36b179f2be217c30"
  "#connections-from-a-file":
    "db93c0184ee2b71b"
  "#on-your-other-computers":
    "4687a2d45ad0cb59"
  "#usage":
    "b5ee4ecde9b11381"
  "#long-conversations":
    "929a6d93f00adcc5"
title: Assinaturas e franquia
description: Como adicionar suas assinaturas de IA, ver quanto ainda resta da franquia do seu plano e o que sua tripulação faz quando ela acaba.
---

Seu imediato e sua tripulação trabalham com as assinaturas de IA que você já tem.
Você as gerencia nos Ajustes, em **Inteligência**, na lista **Assinaturas de IA**.

## Adicionar uma assinatura {#add-a-subscription}

1. Abra os Ajustes e escolha **Inteligência**.
2. No pé de **Assinaturas de IA**, em **Adicionar conta**, escolha seu provedor: Codex, Grok, Claude, Kimi Code, Copilot, OpenCode Go, OpenRouter ou Amazon Bedrock.
3. Faça login do jeito que o provedor pedir.
   Alguns abrem seu navegador, alguns mostram um código para digitar no site deles, e alguns pedem uma chave que você cola.
4. Quando o login terminar, a nova conta aparece na lista.

Você pode adicionar mais de uma conta do mesmo provedor.
O botão passa então a dizer **Adicionar outra conta do Codex**, por exemplo.

Ao entrar com outra conta aqui, a nova linha pergunta uma vez onde usá-la. Mantenha **Todos os projetos** selecionado ou escolha **Projetos selecionados** e marque os projetos desejados.

## Dar nome às suas contas {#name-your-accounts}

Cada conta tem um rótulo, para você distinguir uma conta pessoal de uma de trabalho.
Quando o login não diz o nome da conta, abre-se uma caixa para você digitar um.
Para mudá-lo depois, abra o menu da conta e escolha **Renomear**.

Uma conta do Claude é diferente.
Cada uma entra pelo próprio login do Claude Code no seu navegador, em uma pasta do Claude Code só dela na sua pasta pessoal, ao lado da pasta do Claude Code, então você pode adicionar mais de uma.
A linha dela mostra quem está com login feito e o plano, e ela não tem **Renomear**.
A linha também diz qual login ela usa: um só para o Infinitary ou o login do Claude do seu terminal.
Os limites de uma assinatura pressupõem o uso comum por uma pessoa.
Cada uma precisa ser sua própria assinatura do Claude, e a mesma conta do Claude não pode ser adicionada duas vezes.
Uma conta do Claude adicionada antes disso continua usando o login do Claude do seu Terminal até entrar de novo; um cartão pede esse login, e o login do seu Terminal continua como está.
Sua própria configuração do Claude Code, como suas instruções, skills e plugins, continua vindo da sua pasta do Claude Code.

Quando uma conta do Claude esgota a cota, as tarefas nela passam sozinhas, entre um turno e outro, para a conta do Claude com mais cota sobrando que o projeto delas pode usar, e cada conversa continua lá.
Seu imediato passa do mesmo jeito, só para uma conta em **Todos os projetos**, e Atividade avisa a cada vez; nada volta quando a primeira conta é redefinida.
Quando você move seu imediato para outro provedor a partir de um cartão de pausa, um cartão oferece voltar assim que a conta original puder atender de novo; toque em **Ficar em** para manter o provedor atual e parar de receber a pergunta nas próximas recuperações.
Se nenhuma conta que o projeto pode usar tiver cota, o trabalho espera a redefinição.
Quando seu imediato oferece num cartão mover o trabalho do Claude em espera para outra conta, o cartão conta as tarefas paradas até a redefinição separadas das ociosas, que mudam com o mesmo clique.

## Mais de uma assinatura do Claude {#more-than-one-claude-subscription}

Neste computador, adicione uma conta do Claude para cada assinatura do Claude que você tem: cada uma faz login em uma pasta própria, como explicado acima, e assim sua tripulação pode usá-las lado a lado.

Um computador que roda trabalho para você guarda as contas do Claude dele do mesmo jeito.
Abaixo desse computador em **Ajustes → Inteligência**, aperte **Claude** em **Adicionar conta**, abra o link, faça login no Claude no seu navegador e cole na caixa o código que o Claude mostra: ele vai para esse computador uma vez só.
Cada conta guarda o login dela em uma pasta própria ali, e assim o login do Claude que um terminal ali usa continua como está.
Para adicionar outra assinatura do Claude ali, aperte **Adicionar outra conta do Claude** e faça login do mesmo jeito.
O trabalho que roda nesse computador usa as contas do Claude dele: primeiro a conta marcada com **Preferir para o trabalho da tripulação**, depois a que tiver mais franquia para gastar.
O trabalho lá usa só as contas de lá cujo **Usar em** inclui o projeto dele.
Quando uma conta de lá esgota a cota no meio de uma tarefa, as tarefas nela passam sozinhas, entre um turno e outro, para outra conta do Claude de lá com cota sobrando que o projeto delas pode usar, e o trabalho continua naquele computador.
**Desconectar** faz logout da pasta dessa conta ali.

Uma conta do Claude conectada ali antes disso mantém o login do terminal, com **login do Claude em** e o nome desse computador abaixo do nome.
Seu imediato pede uma vez em um cartão que você faça login nela de novo: aperte **Entrar**, abra o link e cole o código, e a conta passa para uma pasta própria ali.
O cartão mostra a organização em que a conta fez login pela última vez e pergunta de novo se um login deixar a conta no login do terminal.
Se você deixar o cartão de lado antes, a conta mantém o próprio **Entrar** na linha dela ali.
Veja [Um computador que roda trabalho](/pt-br/your-other-computers/#a-computer-that-runs-work).

Cada conta do Claude precisa ser uma assinatura sua.
Os termos da Anthropic não permitem compartilhar um login, e os limites dos planos dela pressupõem um uso comum e individual.

## Seu plano do Google AI pelo Antigravity {#your-google-ai-plan-through-antigravity}

Se o Antigravity CLI (`agy`) do Google estiver instalado no seu computador, **Adicionar conta** também oferece **Antigravity**, para que seus tripulantes trabalhem com os modelos Gemini do seu plano do Google AI.
O Infinitary executa o Antigravity CLI, que o Google instala separado do app e do IDE Antigravity.
Sem ele, o chip **Antigravity** fica esmaecido com **instale o Antigravity CLI primeiro**, e o link **Instalar o Antigravity CLI** ao lado abre [a página de instalação do Google](https://antigravity.google/docs/getting-started/?tab=cli).
Em um Mac com o app ou o IDE Antigravity, mas sem o Antigravity CLI, o chip diz isso quando você para o ponteiro sobre ele.

Um computador de trabalho emparelhado também pode usar sua própria instalação do Antigravity e seu próprio login do Google.
Atualize os dois computadores e escolha **Antigravity** nas opções para adicionar uma conta desse computador.
Abra o link do Google no computador principal e cole o código nos ajustes para entrar com essa conta na própria pasta dela no computador de trabalho.
Para trocar a conta do Google do computador de trabalho, escolha **Fazer login com outra conta do Google** no menu da conta dele; isso entra na pasta própria dessa conta e deixa como está o Antigravity do terminal desse computador.
Seu imediato também pode usá-lo: escolha um modelo Gemini em **Modelo do imediato**.
Enquanto roda no Antigravity, seu imediato não lê Gmail, Agenda nem outro conteúdo do Google por conta própria, porque o Antigravity guarda a própria cópia da conversa, que **Excluir conteúdo do Google** não alcança; seus tripulantes continuam lendo.
Antes de você entrar, o Infinitary mostra o que dizem os termos do Google: eles permitem que outro app execute o Antigravity sem alterações, e se o Google decidir que um uso viola os termos, pode suspender seu acesso ao Antigravity, e você pode recorrer.
O próprio login do Google do Antigravity entra cada conta em sua própria pasta dentro do Infinitary, separada do login do Antigravity do seu terminal, então o Infinitary nunca vê sua senha nem seus tokens.
Você pode conectar mais de uma conta do Antigravity — cada uma deve ser o seu próprio plano do Google AI — e cada linha mostra o nível do plano e o nome que você der, nunca o seu endereço do Google.
Apenas uma conta do Antigravity fica ativa por vez em cada computador, e o Infinitary nunca alterna entre contas sozinho.
Quando um computador tem duas ou mais, **Inteligência** nos Ajustes as mostra como um só grupo marcado **uma por vez**, com um ponto aceso ao lado da conta em uso e **não ativa** nas outras.
Para trocar, toque no ponto de outra conta ou escolha **Tornar ativa** no menu dela e confirme, ou clique no cartão de troca quando a conta ativa acabar.
Contas do Antigravity já conectadas continuam usando o login do seu terminal até você entrar mais uma vez no cartão que o Infinitary mostra.
O Infinitary pergunta ao Antigravity quais modelos Gemini seu plano ativo oferece ao iniciar, a cada poucas horas e quando você abre **Inteligência** nos Ajustes, sem enviar nenhuma mensagem, então um modelo que o Google adiciona ao seu plano ativo aparece sozinho; as outras linhas do Antigravity só verificam quando você escolhe **Verificar novos modelos** no menu delas.
Os modelos Orchestrator do Antigravity ficam de fora porque funcionam só dentro do Antigravity.
Para usar outra conta do Google em uma linha existente, escolha **Fazer login com outra conta do Google** no menu da conta; isso entra na pasta própria dessa linha e deixa o Antigravity do seu terminal intacto.
A franquia da conta ativa é lida a cada cinco minutos enquanto sua tripulação ou seu imediato trabalham nela; as outras contas do Antigravity são lidas apenas quando você abre **Inteligência** ou pressiona **Atualizar**, e uma vez quando a conta ativa acaba para que o cartão de troca possa indicar uma com folga.

## Ver a franquia do seu plano {#read-your-plans-allowance}

<img class="picture-dark" src="/pictures/subscriptions-dark.webp" alt="Ajustes, seção Inteligência: duas contas em Assinaturas de IA, Codex e Claude, cada uma com um medidor da sessão e um medidor semanal, e uma redefinição salva na conta do Codex, depois os botões Adicionar conta, a linha Arquivo de conexões e Modelo do imediato." width="1048" height="524" />
<img class="picture-light" src="/pictures/subscriptions-light.webp" alt="Ajustes, seção Inteligência: duas contas em Assinaturas de IA, Codex e Claude, cada uma com um medidor da sessão e um medidor semanal, e uma redefinição salva na conta do Codex, depois os botões Adicionar conta, a linha Arquivo de conexões e Modelo do imediato." width="1048" height="524" />

Cada conta mostra um pequeno medidor para cada franquia que o provedor dela tem, como a de uma sessão e a de uma semana.
O número é quanto resta.
Deixe o ponteiro sobre um medidor para ver quando ele renova.

- A barra fica âmbar quando você está à frente do relógio: gastando mais rápido do que um ritmo constante duraria até a renovação.
- O número fica âmbar abaixo da metade e vermelho abaixo de um quinto.
- Ao lado dos medidores, uma palavra resume a conta: **no ritmo**, **esgota em** um certo tempo, ou **esgotada**.
- **há 3 h** quer dizer que a última leitura está desatualizada, então os números dela ficam esmaecidos.
  Uma leitura do Claude continua desatualizada enquanto o Claude recusa o login salvo ou pede ao Infinitary que espere, porque o Infinitary para de lê-la nesse período.
  Ela é lida de novo quando o login muda ou algum trabalho roda nessa conta, depois da espera do Claude, ou quando você toca em **Atualizar**.
  Enquanto o Claude recusa o login, o Infinitary também pede ao Claude Code que o renove a cada 30 minutos, e lê de novo assim que ele é renovado.
- Um traço quer dizer que aquela franquia não foi lida.
- Uma conta do Codex que tem [redefinições salvas](#saved-codex-resets) diz quantas, abaixo dos medidores dela.

**Atualizar**, no topo da lista, lê todas as franquias de novo.
O Infinitary não lê a franquia do OpenRouter nem de uma API personalizada sem leitor de franquia, e a linha avisa isso.
O Amazon Bedrock é cobrado pelo uso na sua conta da AWS.
OpenRouter, Amazon Bedrock e cada API personalizada sem leitor de limite mostram quanto gastaram neste mês do calendário, conforme o Infinitary estima a partir do trabalho que registrou em qualquer um dos seus computadores.
A linha conta as respostas que não tinham preço ou não informaram tokens, e nunca as trata como gratuitas.
Quando um modelo de uma API personalizada não tem preço, a linha o nomeia, e **Adicionar preços** abre **Nome e preço** desse modelo em **Editar**.
A estimativa é uma referência, não uma fatura: vale a fatura do seu provedor.

### Acesso ao Claude Code por um hub {#claude-code-access-through-a-hub}

Quando as configurações do Claude Code da sua empresa dão acesso pelo próprio hub dela, a linha **Claude Code access** não consegue ler essa franquia sozinha.
Escolha **Leitor de franquia** no menu da linha, ou busque **Definir um leitor de franquia**, e digite um comando que pergunte ao seu hub quanto resta.
**Verificar agora** executa o comando uma vez e mostra o que ele leu.
**Salvar** mostra primeiro o comando inteiro, e só **Executar e salvar** o define.
Depois, o Infinitary o executa a cada cinco minutos e quando você aperta **Atualizar**, a partir da sua pasta pessoal no computador que guarda a conta, e o interrompe depois de um minuto.
A linha mostra o que ele leu, a idade da leitura e uma etiqueta **Leitor**.
Quando o hub recusa trabalho, o Infinitary executa o leitor na hora, e uma franquia que ele lê em 0% pausa a conta até essa franquia ser renovada.

O comando imprime uma leitura em JSON:

```json
{"windows":[{"id":"seven_day","left_percent":62,"resets_at":"2026-12-07T17:00:00Z","window_seconds":604800}],"plan":"optional"}
```

Cada janela precisa de um `id` e de um `left_percent` de 0 a 100; `resets_at`, `window_seconds` e `label` são opcionais.
Os ids `five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet` e `monthly` mantêm o significado de sempre, e qualquer outro id vale para a conta inteira.
Quando o comando falha ou imprime outra coisa, a linha mantém a última leitura com a idade dela, nunca um zero.

## Amazon Bedrock pela sua organização {#amazon-bedrock-through-your-organization}

Quando você adiciona o Amazon Bedrock, o Infinitary pergunta para onde as solicitações devem ir: **Direto para a AWS** ou **O endereço da minha organização**.
Digite o endereço da sua organização, e o Infinitary mostra o host e a rede em que ele está: este computador, a rede da sua organização ou a internet pública.
Pressione **Enviar solicitações para lá** para aprová-lo.
As solicitações então vão só para esse endereço, só enquanto o nome dele ainda apontar para essa rede, e só quando o seu computador confia no certificado dele.
As solicitações do Amazon Bedrock, incluindo as enviadas direto para a AWS, não passam mais por um proxy definido no ambiente do seu computador.
Se o endereço da sua organização assina as solicitações sozinho, escolha **Sem chave: o endereço da minha organização assina as solicitações** em vez de um perfil ou uma chave.
Quando o Claude Code no seu computador já usa o Amazon Bedrock, o login começa com o endereço, a região e o perfil dele preenchidos, e diz de onde vieram.
A linha da conta então diz por qual endereço as solicitações são **enviadas**.

## Escolher qual conta faz o quê {#choose-which-account-does-what}

Abra o menu de uma conta, os três pontos na linha dela, para estas opções.
As configurações vêm primeiro, cada uma com um interruptor que mostra se está ligada; escolher uma liga ou desliga e deixa o menu aberto.

- **Preferir para o trabalho da tripulação** faz sua tripulação usar esta conta primeiro.
  Um ✱ a marca.
- **Pausada** para todo o trabalho nesta conta enquanto o interruptor estiver ligado.
- **Usar em** define quais projetos podem usar esta conta: **Todos os projetos**, o padrão, ou **Projetos escolhidos**, que você marca numa lista que se abre embaixo da linha.
  Uma conta limitada mostra quantos são, por exemplo **2 projetos**.
- **Desconectar** remove a conta do Infinitary.

O trabalho de um projeto usa só contas em **Todos os projetos** ou que o incluem, neste computador e nos seus outros computadores.
O trabalho que não é de nenhum projeto, como a conversa do seu imediato, usa só contas em **Todos os projetos**, e seu imediato fica na conta que você escolhe para ele.
Quando nenhuma conta pode rodar um projeto, o trabalho dele espera, e uma linha no seu feed avisa qual projeto e onde liberar uma conta.

Quando você tem duas ou mais contas do provedor que seu imediato usa, os Ajustes deixam você escolher em qual delas seu imediato responde.
Uma etiqueta **imediato** marca essa conta.

## Modelos novos {#new-models}

Quando um provedor começa a oferecer um modelo novo a uma das suas contas, ele aparece em **Sem uso** em **Modelos**, e uma linha no seu feed avisa.
O Infinitary verifica os modelos de cada conta ao iniciar, mais ou menos a cada quatro horas, logo depois que o seu plano muda e quando você abre **Inteligência**.
Uma verificação não envia nenhum prompt, então não gasta nada da sua franquia.
Conexões do Amazon Bedrock e de API personalizada não são verificadas assim.
Para verificar uma conta na hora, abra o menu **⋯** dela e escolha **Verificar novos modelos**.
Isso não usa a franquia, e a linha mostra **Verificado agora mesmo** ou por que a verificação não pôde ser feita.

## Quando uma franquia acaba {#when-an-allowance-runs-out}

Sua tripulação segue em frente sozinha.
O trabalho novo vai para um modelo que ainda tem franquia.
Se não sobrar nenhum nesse nível, o trabalho da tripulação passa para um modelo mais fraco ou espera até a franquia renovar.

Quando a conta do próprio imediato acaba, ele primeiro passa para outra conta do mesmo provedor que ainda tenha franquia.
Se não houver nenhuma, um cartão diz **Seu imediato esgotou a franquia**.
Suas palavras esperam, e nada se perde.
No cartão, você pode escolher **Verificar a franquia de novo**, passar seu imediato para outro provedor ou **Abrir Ajustes**.
Se a verificação não encontrar mudança, o cartão também oferece tentar seu provedor de novo, como **Try Claude again**, para quando seu imediato chega a ele por outro login; se a franquia ainda estiver esgotada, ele pausa de novo.

Alguns provedores podem continuar respondendo com créditos que você configura com eles.
Em uma conta do Claude ou do Codex, o menu tem **Continuar com créditos**.
Sua tripulação então só gasta créditos depois de usar todas as franquias incluídas.
O Infinitary nunca compra créditos nem define o limite deles; quem faz isso é o próprio site do provedor.

### Redefinições salvas do Codex {#saved-codex-resets}

O ChatGPT pode dar redefinições salvas a uma conta do Codex.
Cada uma renova uma franquia antes que ela renove sozinha.
A linha da conta diz quantas ela tem e onde usar uma, como “1 redefinição salva · use em chatgpt.com”.

Enquanto uma puder ser usada agora, o menu da conta tem **Usar uma redefinição salva**.
O cartão que diz que uma franquia se esgotou também avisa isso, com o mesmo botão e um link para a página de uso em chatgpt.com.
O Infinitary então faz o Codex do seu computador usar a redefinição que vence primeiro.
Isso precisa do Codex 0.143 ou mais recente, e na primeira vez o Codex pede que você faça login nessa conta do ChatGPT.
Uma redefinição usada não pode ser recuperada.
A Atividade diz o que aconteceu e quantas restam.

O Infinitary também pode usá-las sem um clique seu.
Ative **Usar redefinições salvas por conta própria** no menu da conta, ou nesse cartão; isso fica desativado até você ativar.
O Infinitary então só usa uma quando há trabalho esperando e nenhuma conta tem franquia, e só quando esperar a franquia renovar levaria muito tempo.
As contas que ainda têm franquia sempre vêm primeiro.
A Atividade avisa cada vez que ele usa uma.

## Fazer login de novo {#sign-in-again}

Um login pode expirar.
Quando isso acontece, a linha da conta diz **faça login de novo** e mostra um botão **Fazer login**.
Escolha-o e faça login do mesmo jeito que da primeira vez.
Isso renova a mesma conta, mantendo o rótulo e as escolhas dela.
Seu imediato também pede em um cartão, que mostra o computador quando a conta está em outro computador que roda trabalho.

## API personalizada {#custom-api}

Se a sua organização tem o próprio servidor de IA, escolha **API personalizada** em **Adicionar conta**.
Dê a ela um nome, o endereço do servidor, uma chave se ele precisar e os modelos a usar.
**Buscar no servidor** lista os modelos do servidor: digite em **Filtrar modelos** para estreitar a lista, pressione um modelo para adicioná-lo ou pressione de novo para retirá-lo, ou pressione **Adicionar N exibidos** para adicionar cada modelo de chat que a lista mostra.
Cada modelo adicionado da lista recebe os tamanhos de contexto e de saída que o servidor informa. Quando a lista de modelos dele não informa nenhum, como a de um servidor LiteLLM, o Infinitary também lê uma vez as informações de modelos do LiteLLM para obter os tamanhos; um tamanho que você digita sempre prevalece.
Quando o servidor não informa nenhum tamanho, um modelo cujo perfil de raciocínio os informa no catálogo oferece **Usar estes tamanhos**, que preenche os dois para você mudar; os limites do seu servidor podem ser menores que os do catálogo.
**Salvar** verifica cada modelo antes que sua tripulação possa usá-lo.
Depois, você escolhe no quadro **Modelos** se sua tripulação usa esses modelos.

### Os certificados da sua organização {#your-organizations-certificates}

Se o servidor da sua organização usa um certificado da própria autoridade certificadora, **Salvar** avisa que não foi possível verificar o certificado do servidor e mostra **Certificados da organização**.
Escolha ali o arquivo do certificado de CA da sua organização: um arquivo `.pem`, `.crt` ou `.cer`, inclusive na forma binária que o Windows exporta.
O Infinitary lista cada certificado de CA do arquivo e nomeia cada certificado que deixa de fora: o certificado próprio de um servidor, um expirado ou uma segunda cópia.
Marque **Aprovo estes certificados só para esta conexão privada** e toque em **Salvar**: só os certificados de CA da lista são salvos, e só esta conexão confia neles.
Se o arquivo for recusado, a linha abaixo do campo diz por quê, como uma chave privada no arquivo ou um pacote PKCS #7.

### Raciocínio no seu próprio servidor {#reasoning-on-your-own-server}

Se nenhum **Perfil de raciocínio** servir, deixe **Detectar ao verificar** selecionado para que Salvar procure uma configuração que o servidor respeite.
Salvar mantém uma configuração após observar uma mudança no raciocínio e verificar os níveis disponíveis ou, para níveis que seu servidor lista, depois que o servidor os aceita, como explicado abaixo. Pode enviar até quatro solicitações curtas de detecção por modelo, que um servidor pago pode cobrar.
Quando encontra uma configuração, a linha mostra **Segue seu nível de raciocínio** ou **Raciocínio ativo em todos os níveis** se o servidor tiver apenas uma chave.
Se a lista de modelos do seu servidor indicar os níveis de raciocínio de um modelo, a linha dele mostra **O servidor lista** e esses níveis, e Salvar testa exatamente esses, incluindo **Muito alto** e **Máximo**, com duas solicitações curtas cada. Depois, o modelo oferece só os níveis listados que o servidor aceitou; um nível recusado aparece na linha após **Não oferecido: o servidor recusou**.
Se nenhuma resposta mostrar a configuração mudando o raciocínio do modelo, como num servidor que o oculta, o modelo ainda oferece os níveis listados que o servidor aceitou, e a linha dele mostra **Nível enviado · raciocínio não exibido**.
Escolha **Padrão do modelo · nada é enviado** para pular a detecção. Nesse caso, ou se nada for encontrado, o Infinitary não envia configuração de raciocínio.
O quadro **Modelos** mostra então o raciocínio dele como **Padrão do modelo**: o modelo raciocina, ou não, conforme o servidor decide.
Se **Salvar** vir o modelo raciocinar mesmo assim, a linha dele mostra **Raciocina por conta própria**.
Se o seu servidor recusar as configurações que o **Perfil de raciocínio** de um modelo envia, mas responder sem elas, **Salvar** avisa isso abaixo do raciocínio desse modelo e mantém o perfil que você escolheu.
Pressione **Detectar ao verificar** ali para que Salvar procure em vez disso uma configuração que o servidor respeite; a **Retenção de cache** passa então para **Nenhuma**, já que a solicitação respondida não enviou nenhuma configuração de cache.

**Retenção de cache** oferece só as opções que o protocolo do modelo e seu **Perfil de raciocínio** permitem, e uma linha abaixo diz por que as outras estão desativadas.
No Chat Completions ou no Responses, **Curta** e **Longa** precisam de um perfil que use cache ali, embora o servidor possa usar cache por conta própria; no Anthropic Messages, **Longa** precisa de um perfil com cache de uma hora; um perfil escolhido que não tem uma opção diz isso.

### A franquia de uma API personalizada {#a-custom-apis-allowance}

Quando uma API personalizada se conecta com **Conectar com → Comando de token**, ela também pode ter um **Leitor de franquia**: um comando que pergunta ao servidor quanto resta da franquia e mostra isso no mesmo JSON que [um leitor do acesso ao Claude Code](#claude-code-access-through-a-hub).
O campo fica abaixo do comando de token, e **Ver o formato JSON** abre esse JSON.
**Salvar** mostra o leitor inteiro ao lado do comando de token e aprova os dois; mudar só o leitor não verifica nenhum modelo de novo.
O Infinitary passa a executá-lo a cada cinco minutos, e a conexão mostra o que ele leu, a idade dessa leitura e uma etiqueta **Leitor**.
Sua tripulação então pesa os modelos dessa conexão pela franquia que resta, como faz com uma assinatura.
Quando o servidor recusa trabalho por excesso de solicitações, o Infinitary executa o leitor na hora, e uma franquia lida em 0% pausa a conexão até que essa franquia seja renovada.
Sem leitor, a franquia da conexão continua desconhecida.

### Um orçamento de gastos {#a-spending-budget}

O OpenRouter, o Amazon Bedrock e uma API personalizada sem leitor de franquia podem ter um orçamento de gastos no lugar dela: um valor em dólares americanos por dia, semana ou mês.
Defina-o no menu da conta com **Orçamento de gastos**, pelo botão **Orçamento** ou por **Editar** de uma API personalizada, ou com **Definir um orçamento de gastos** na busca de comandos.
Um dia começa à meia-noite, uma semana na segunda-feira e um mês no dia 1º, no horário deste computador.
O Infinitary conta o que a conta gastou nesse período pelo preço de cada modelo, em qualquer um dos seus computadores, e sua tripulação pesa a conta como pesa a franquia de uma assinatura.
Enquanto o gasto está abaixo de um ritmo uniforme até o fim do período, a tripulação usa mais a conta; quando passa à frente, a tripulação usa outras contas primeiro.
Quando o orçamento acaba, a conta fica pausada até começar o próximo dia, semana ou mês.
Com duas ou mais contas do OpenRouter ou do Amazon Bedrock, dê um orçamento a cada uma: até que todas tenham um, todas são avaliadas como sem orçamento.
Uma API personalizada precisa antes de um preço ou **Grátis** em cada modelo, e uma API personalizada cujos modelos são todos **Grátis** não tem o que contar.
Quando respostas não tinham preço ou contagem de tokens, a linha diz que o valor é pelo menos o que mostra; sem nenhuma resposta com preço ainda, a conta é pesada como se não tivesse orçamento.
Um leitor de franquia, quando definido, prevalece sobre um orçamento.
O **Why this model** e o cartão de franquia esgotada citam o orçamento.

### Conexões de um arquivo {#connections-from-a-file}

Se você já guarda suas conexões em um arquivo no formato `models.json` do Pi, o Infinitary pode lê-las dele.
Na linha **Arquivo de conexões**, em **Assinaturas de IA**, pressione **Escolher arquivo** e selecione o arquivo.
O Infinitary só lê o arquivo: nunca o altera e nunca usa uma chave escrita nele.

Cada conexão que o arquivo define aparece marcada com **Do seu arquivo** e **Ainda não aprovada**.
Pressione **Aprovar**, digite a chave própria deste computador e qualquer tamanho de modelo que o arquivo omita, e depois **Salvar**, que verifica cada modelo.

Depois disso, o Infinitary acompanha o arquivo.
Um nome ou preço novo vale na hora, e um limite alterado faz esse modelo ser verificado de novo.
Um endereço, protocolo ou cabeçalho alterado pausa a conexão até você pressionar **Aprovar de novo**.
Uma conexão que sai do arquivo é pausada, nunca excluída.
**Parar de ler** deixa de acompanhar o arquivo, e as conexões que você aprovou ficam.

### Nos seus outros computadores {#on-your-other-computers}

Quando outro computador roda trabalho para você, a linha de uma conexão personalizada oferece **Usar**, com o nome desse computador.
Você digita a chave própria desse computador, e ele guarda a chave ele mesmo; este computador não guarda nenhuma cópia.
Com essa chave ele verifica o primeiro modelo que este computador já verificou e depois reaproveita as verificações deste computador para os outros modelos que a própria lista de modelos dele nomeia; qualquer outro modelo ele verifica sozinho.
Mudanças feitas depois na conexão também chegam lá.
Veja [Seus outros computadores](/pt-br/your-other-computers/).

## Uso {#usage}

Ajustes → **Uso** mostra quanto seu imediato e sua tripulação já usaram, somando todos os projetos.
A seção abre em **$ estimados**; em **Mostrar o uso em**, você pode mudar para **Tokens**.
Escolha um **Período** e o tipo de **Trabalho** a contar.
Os dólares estimados são uma referência de valor, não uma fatura.

**Custo por tarefa** mostra em um gráfico quanto custa uma tarefa concluída, incluindo as revisões dela.
Cada ponto é a mediana das tarefas concluídas nos sete dias anteriores a ele, e a faixa mostra a metade central delas.
Uma linha que sobe indica que as tarefas estão exigindo mais trabalho do que antes.
**Projetos** e **Tipos** restringem o gráfico ao trabalho que você quer comparar.

**Tarefas recentes** lista o que cada tarefa usou.
Use **Ordenar** para mostrar primeiro as mais recentes ou o maior custo estimado; **Ver mais** acrescenta dez tarefas por vez.

**Wrapped**, no canto superior direito de Uso, desenha uma imagem do que sua tripulação fez, para você publicar.
Em dezembro, um botão **Wrapped** na barra superior também o abre, e seu imediato pode oferecê-lo quando você pedir para vê-lo.
Escolha um **Estilo**, as **Cores** e um **Período**, e adicione seu nome se quiser.
Pressione um número na imagem para colocar outro no lugar dele; **Redefinir números** os traz de volta.
**Salvar imagem…** pergunta onde guardá-la, começando em Downloads, e **Copiar imagem** a coloca na área de transferência.
O Wrapped lembra suas escolhas para a próxima vez.
Ela é desenhada no seu computador, e nada é enviado.

Em **Inteligência**, **Perguntar antes que uma tarefa gaste mais de** define um valor.
Uma tarefa que passa dele para em um ponto seguro e pergunta a você em um cartão antes de gastar mais.

## Conversas longas {#long-conversations}

Quando uma conversa fica longa, seu imediato e sua tripulação a resumem e continuam a partir do resumo, para que cada mensagem custe menos e ainda caiba no modelo.
Em **Inteligência**, **Resumir conversas longas em** define onde isso acontece.

- **Automático** resume em 300.000 tokens, ou antes quando um modelo cobra mais a partir de um ponto mais baixo.
- **150.000 tokens**, **200.000 tokens**, **300.000 tokens** ou **500.000 tokens** resume nesse número, ou no limite do próprio modelo quando ele é menor.
- **O limite de cada modelo** só resume perto do limite de cada modelo, que pode chegar a um milhão de tokens.

Um número menor custa menos; um maior mantém mais da conversa inteira.
Quando o número que você escolhe deixa um modelo passar de um ponto em que as solicitações dele custam mais, a linha nomeia esse modelo e esse ponto.
Uma conversa já aberta segue uma mudança na próxima mensagem, também nos seus outros computadores; uma conversa com o Claude segue quando começa de novo.
