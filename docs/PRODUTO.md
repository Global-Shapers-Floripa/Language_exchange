# Language Exchange — Visão de Produto

Este documento explica **o que** a plataforma faz e **para quem**, sem entrar em detalhes de código. Se você vai mexer no código, veja também [ARQUITETURA.md](./ARQUITETURA.md).

---

## 0. Glossário rápido

Alguns termos aparecem várias vezes neste documento sem explicação — aqui está o significado de cada um, de forma direta:

- **Global Shapers** — uma iniciativa do Fórum Econômico Mundial que organiza "hubs" (grupos locais) de jovens líderes ao redor do mundo, cada hub ligado a uma cidade. O Language Exchange nasceu dentro do hub de Florianópolis.
- **Hub** — o grupo local de Global Shapers ao qual uma pessoa pertence (ex: "Florianópolis", "Lisboa", "Buenos Aires"). No perfil de cada usuário, o campo "hub" registra a qual hub do Global Shapers essa pessoa pertence — é usado tanto para mostrar de onde a pessoa é dentro da rede quanto, hoje, como um pequeno bônus no cálculo de compatibilidade (ver seção 3).
- **WeForum** — a rede social interna dos Global Shapers (não é uma rede pública tipo Instagram). O link do perfil WeForum, pedido no cadastro, ajuda o admin a confirmar que quem está se cadastrando é de fato um membro reconhecido da comunidade antes de aprovar a conta.
- **Match / compatibilidade** — a porcentagem calculada entre dois perfis com base nos idiomas que um fala e o outro quer aprender (e vice-versa). Não é uma medida de "quão bem vocês vão se dar", só de sobreposição de idiomas.
- **Sessão de prática** — um registro de que duas pessoas praticaram idiomas juntas (data, duração, idiomas praticados, uma nota opcional e, opcionalmente, uma foto como prova).
- **Sessão pública** — uma sessão de prática que, com a concordância das duas pessoas envolvidas, passa a aparecer no feed da Comunidade para todo mundo ver.
- **Badge** (conquista) — um selo visual que aparece no perfil de alguém no mural da Comunidade, ganho automaticamente ao atingir algum critério (ex: praticar em vários idiomas diferentes). Não dá nenhum benefício funcional — é só reconhecimento social.
- **Nomes dos badges ativos hoje** (detalhes e critérios na seção 5):
  - **Poliglota** — sessões públicas em vários idiomas diferentes (com níveis).
  - **Photo Memory** — pelo menos uma sessão pública com foto.
  - **Praticante** — número de sessões públicas registradas (com níveis).
  - **Dedicação** — horas somadas em sessões públicas (com níveis).
  - **Parceiro Fiel** — várias sessões públicas com a mesma pessoa.
  - **Quebra-Gelo** — sessões públicas com muitas pessoas diferentes.

---

## 1. O que é o Language Exchange

O Language Exchange é uma plataforma web para **conectar pessoas que querem praticar idiomas em conjunto** — cada uma ensina o idioma que fala e aprende o idioma que a outra fala. Não é uma escola de idiomas nem tem professores: é uma ferramenta de "match" entre pessoas com interesses linguísticos complementares, mais um jeito de registrar e mostrar essas trocas de prática.

### O problema que resolve

Dentro da comunidade de Global Shapers Florianópolis, várias pessoas queriam praticar idiomas (inglês, espanhol, francês etc.) trocando aulas informais umas com as outras, mas não havia um jeito organizado de:
- saber quem mais na comunidade fala o idioma que você quer aprender e quer aprender o idioma que você fala;
- entrar em contato com essa pessoa sem expor o e-mail/telefone de todo mundo publicamente;
- ter um registro simples das sessões de prática já feitas, e mostrar isso pra comunidade como incentivo.

### Para quem é

A plataforma é fechada — não é cadastro aberto para qualquer pessoa da internet. É pensada para **membros da comunidade Global Shapers Florianópolis** (ver glossário acima). Por isso, todo cadastro passa por **aprovação manual de um admin** antes da pessoa conseguir usar o app de verdade: isso funciona como uma checagem informal de "essa pessoa é realmente parte da comunidade?", já que não existe nenhuma verificação automática (tipo confirmação por domínio de e-mail corporativo) que garanta isso sozinha.

---

## 2. Papéis de usuário

### Usuário comum (aprovado)

Depois de aprovado, um usuário pode:
- editar seu perfil (idiomas que fala/aprende, país, hub, foto, interesses);
- ver a lista de parceiros sugeridos, ordenada por compatibilidade;
- enviar e receber solicitações de conexão;
- ver o contato (e-mail/telefone) de quem aceitou se conectar com ele;
- mandar um oi com mensagem pronta e propor, aceitar, recusar ou cancelar calls com suas conexões;
- trocar mensagens de texto com suas conexões pelo chat (para combinar as calls);
- registrar sessões de prática, com ou sem foto;
- pedir para tornar uma sessão pública (sujeito à aprovação da outra pessoa envolvida);
- ver e curtir sessões públicas de outras pessoas no feed da Comunidade;
- ver o mural de badges da comunidade;
- ver estatísticas próprias no Dashboard (países com quem já praticou, tempo total, etc.).

### Admin

Um admin tem tudo que um usuário comum tem, mais acesso ao **Painel Admin** (`/admin`), de onde pode:
- ver a lista de contas pendentes de aprovação e aprová-las;
- ver todos os usuários cadastrados;
- excluir uma conta de usuário (ação irreversível, com confirmação explícita na tela);
- (indiretamente, fora do painel) decidir manualmente pedidos de sessão pública nunca é uma função de admin — essa decisão é sempre de quem participou da sessão como parceiro, não do admin.

O Painel Admin é **responsivo**: funciona inteiro no celular (antes mostrava um aviso para abrir no computador). Abaixo de 768px as 5 abas viram pílulas presas no topo; Usuários e Eventos viram cards (aprovar direto no card; "Excluir conta" só dentro dos detalhes); o filtro de Sessões abre numa gaveta de baixo; os modais ficam em tela cheia. No computador o visual é o mesmo de antes.

**Como alguém vira admin hoje:** não existe nenhuma tela para "promover" um usuário a admin dentro do app. É uma coluna (`is_admin`) na tabela de perfis no banco de dados, alterada manualmente por quem já tem acesso ao banco (hoje, só a desenvolvedora do projeto). Se no futuro mais de uma pessoa precisar desse papel, essa promoção continua sendo uma operação de banco, não de interface — vale ter isso em mente para quem for dar suporte.

---

## 3. Jornada do usuário, passo a passo

**1. Cadastro (SignUp).**
A pessoa preenche um formulário (nome, e-mail, senha, hub, idiomas que fala/aprende, etc.) e aceita os termos. A conta é criada, mas fica marcada como **não aprovada**. Curiosidade técnica sem impacto pro usuário: tecnicamente a "sessão" de login já fica ativa por um instante no navegador assim que a conta é criada, mas o sistema desloga a pessoa imediatamente em seguida — então, na prática, ela não consegue entrar em nada antes de ser aprovada.

**2. Aguardando aprovação.**
Se a pessoa tentar fazer login antes de ser aprovada, ela é levada para uma tela de "aguardando aprovação" (e não consegue ver nada do app). Quando um admin aprova a conta, um e-mail automático avisa a pessoa.

**3. Login e primeiro acesso.**
Depois de aprovado, o login normal leva direto ao Dashboard (a página inicial autenticada, com um resumo de atividade: quantas sessões, quantos países diferentes, etc. — ainda meio vazio no início, claro).

**4. Montar o perfil.**
A pessoa preenche/edita seu perfil: idiomas que fala e idiomas que quer aprender, país, foto, uma breve descrição, interesses. Isso é o que alimenta o cálculo de match — sem preencher "idiomas que falo" e "idiomas que quero aprender", a pessoa não aparece bem posicionada (ou não aparece de forma útil) na busca de parceiros de ninguém.

**5. Buscar parceiros e entender o "% de match".**
Na página **Conexões**, aba **"Explorar a rede"**, a pessoa vê uma lista de outros usuários aprovados, ordenada por uma porcentagem de compatibilidade. Essa porcentagem soma, basicamente: se a outra pessoa fala algo que você quer aprender, e se ela quer aprender algo que você fala — cada uma dessas condições vale metade da nota — mais um pequeno bônus se vocês são do mesmo hub. Não considera nível de proficiência (alguém "iniciante" em inglês conta igual a alguém "fluente" para efeito de match).

Acima da lista há filtros, que se somam:
- **Atalhos** "Fala Francês", "Fala Italiano"… — um botão para cada idioma que a própria pessoa quer aprender. Clicar de novo desliga.
- **Fala ("Adicionar idioma"):** dá para escolher **vários idiomas** (pelos atalhos ou pelo seletor, cada um vira um chip removível) — a lista mostra só quem fala **todos** os escolhidos. O seletor só oferece idiomas que alguém da lista fala, com a quantidade de pessoas.
- **País:** idem, só países que têm alguém na lista.
- **Busca por texto** (nome, hub ou idioma — o idioma em português).
- **Limpar filtros**, que só aparece com algum filtro ativo, e um contador de resultados.

Os filtros ficam no endereço da página, então continuam lá depois de abrir um perfil, voltar ou recarregar — e dá para mandar o link já filtrado para alguém.

A página Conexões tem duas abas: **"Minhas conexões"** e **"Explorar a rede"**. Ela abre em "Minhas conexões" para quem já tem pelo menos uma conexão, e em "Explorar a rede" para quem ainda não tem nenhuma.

**6. Enviar e aceitar conexão.**
A pessoa manda uma solicitação de conexão a alguém da lista. Se a outra pessoa também já tinha mandado uma solicitação (coincidência de interesse mútuo), o sistema já trata como aceito automaticamente, sem precisar de uma segunda ação. Caso contrário, a outra pessoa vê o pedido chegando e decide aceitar ou recusar.

Os pedidos ficam no topo da aba "Minhas conexões", num bloco **"Solicitações"** que começa fechado, com duas linhas: **"Recebidas (N)"** e **"Enviadas (N)"**. O número conta só os pedidos que ainda esperam resposta; quando há pedido recebido esperando, "Recebidas" fica em laranja. Abaixo vêm as conexões, em cards menores (foto, nome, hub/país, até 2 idiomas de cada tipo — o resto aparece como "+N"; o botão "Dados" mostra o perfil completo), um convite para explorar a rede e o banner "Precisa falar com a gente?" (só nesta aba). O e-mail de novo pedido de conexão leva direto para essa aba, com "Recebidas" já aberto.
- **Se aceito:** as duas passam a ver o e-mail/telefone uma da outra — antes disso, o contato fica escondido, mesmo que os perfis sejam públicos e visíveis. Quem tinha enviado o pedido recebe um e-mail "Você e Fulano agora estão conectados!" (e uma notificação, se ativou). No **match mútuo** (as duas pediram, e o segundo pedido vira aceite automático), as **duas** recebem.
- **Se recusado:** o pedido é apagado e simplesmente desaparece da lista de "Enviadas" de quem pediu; não há e-mail nem aviso de "seu pedido foi recusado" — quem enviou só percebe que não está mais pendente. (O código ainda tem um rótulo "Rejeitado" para pedidos com status de recusa, mas nenhum fluxo atual grava esse status: recusar sempre apaga o pedido.)

**7. Primeiro contato e primeira call.**
Com a conexão aceita, o perfil da outra pessoa (aberto em "Minhas conexões") passa a mostrar três ajudas para sair do "e agora?":
- **Mandar oi** — botões "Mandar oi no WhatsApp" e "Mandar oi por e-mail", que abrem o WhatsApp ou o e-mail já com uma mensagem pronta (apresentação + idiomas em comum + convite para uma call de 30 minutos), no idioma da interface de quem envia. O botão do WhatsApp só aparece quando o telefone da outra pessoa tem o código do país (ex.: +55), porque sem isso não dá para saber para qual número mandar.
- **Como fazer a primeira call** — um roteiro curto, que abre e fecha: formato sugerido (30 minutos, 15 em cada idioma), duas dicas para perder a vergonha de errar e algumas perguntas para quebrar o gelo.
- **Propor uma call** — a pessoa escolhe de 1 a 3 horários (cada um com **pelo menos 1 hora de antecedência**), a duração (30, 45 ou 60 minutos), os idiomas da call e, se quiser, um link de videochamada (pode gerar uma sala Jitsi ou criar no Google Meet). Só pode existir um convite pendente por vez entre as mesmas duas pessoas. Depois de enviar, a mensagem de sucesso tem um botão **"Ver em Sessões"**.

Depois de proposto:
- A outra pessoa recebe um **e-mail** e vê o convite na seção **"Calls"**, no topo da página **Sessões** (os e-mails de call levam direto para lá), onde escolhe um dos horários ou clica em **"Nenhum horário serve"**. Horários que já passaram deixam de aparecer como opção.
- **Aceitou (escolheu um horário):** as duas pessoas recebem e-mail de confirmação, com a data no idioma e no fuso de cada uma (ex.: "segunda-feira, 30/11, 21h51 (horário de Brasília)"), botão "Adicionar ao Google Calendar" e, se houver link, "Entrar na call". No app, a call aparece em "Próximas calls", com os botões Google Calendar e "Baixar convite (.ics)" (para Outlook, Apple Calendar etc.).
- **Recusou ("Nenhum horário serve"):** quem propôs recebe um e-mail sugerindo propor outros horários; quem recusou vê uma sugestão de mandar um oi.
- **Cancelou:** quem propôs pode cancelar um convite ainda pendente; numa call confirmada, qualquer uma das duas pode cancelar até a call acontecer. A outra pessoa recebe um e-mail avisando.
- Os e-mails saem no idioma salvo no perfil de quem recebe (ver gap na seção 6).
- Quem ativou as notificações recebe também um **aviso no celular/computador** em cada um desses momentos (convite, confirmação, recusa, cancelamento) e um **lembrete 1 hora antes** de cada call confirmada (ver "Notificações", abaixo).

**Notificações (push).**
Além dos e-mails, a pessoa pode ativar avisos no aparelho — eles aparecem como notificação do celular ou do computador, mesmo com o app fechado. Os e-mails continuam saindo do mesmo jeito; o aviso é um extra.
- **O que avisa:** pedido de conexão recebido, conexão aceita, convite de call, call confirmada, "nenhum horário serviu", call cancelada, o lembrete 1 hora antes da call e mensagem nova no chat (só com a conversa fechada; uma notificação por conversa). Nada de curtidas nem do feed. Avisos do mesmo tipo se substituem em vez de empilhar (e tocam de novo). O lembrete de call é separado por call e nunca substitui outro aviso. Tocar no aviso abre a tela certa (Conexões ou a seção Calls de Sessões).
- **Como ativa:** o app nunca pede ao abrir. Depois de enviar um pedido de conexão ou um convite de call, aparece um convite "Quer ser avisado quando responderem?" com "Ativar" e "Agora não" (que só volta depois de 30 dias). No Início, abaixo de "O que precisa de você", há um cartão "Não perca nenhuma call" para quem ainda não ativou (fechar no × também esconde por 30 dias). No Perfil fica a chave **"Notificações neste aparelho"**, para ligar e desligar.
- **Vale por aparelho:** ativar no celular não ativa no computador, e vice-versa. Ao sair da conta, os avisos daquele aparelho são desligados (para outra pessoa que entrar no mesmo navegador não receber os avisos da anterior).
- **iPhone/iPad:** só funciona com o app **instalado** na Tela de Início (exigência da Apple, iOS 16.4 ou mais novo). Fora do app instalado, no lugar do "Ativar" aparece "No iPhone, instale o app primeiro" com o passo a passo.
- Ao ativar, o idioma da tela é salvo no perfil — avisos e e-mails passam a sair nesse idioma.

**Chat (Mensagens).**
Um chat simples entre conexões aceitas, feito para **combinar calls** (não para conversar à toa). Fica no item **"Mensagens"** do menu (logo abaixo de Início).
- **Como abre:** pelo botão **"Mensagem"** no card de cada conexão (em "Minhas conexões") ou no perfil de uma conexão aceita, ou pela lista de conversas em Mensagens. No computador, a lista fica à esquerda e a conversa à direita; no celular, a conversa abre em tela cheia com o botão Voltar (a barra de menu de baixo some enquanto ela está aberta).
- **Lista de conversas:** foto, nome, começo da última mensagem, hora/data e a bolinha de não lidas, da conversa mais recente para a mais antiga. Uma conexão sem nenhuma mensagem não aparece na lista — só ao abrir pelo botão "Mensagem".
- **Só texto**, de 1 a 1.000 caracteres (o contador aparece a partir de 900). Sem fotos, arquivos, áudio nem links clicáveis. No computador, Enter envia e Shift+Enter pula linha; no celular, envia pelo botão.
- **Mensagens ficam 90 dias** e depois são apagadas automaticamente — a conversa tem um aviso fixo lembrando disso. Abre com as 50 mais recentes; "Carregar mensagens anteriores" (ou rolar até o topo) traz mais 50. Separadores de dia ("Hoje", "Ontem" ou a data).
- **Aparecem na hora** para a outra pessoa, se ela estiver com o app aberto. Não há "visto" nem "digitando...".
- **Não lidas:** bolinha com o número no item "Mensagens" do menu, em cada conversa da lista e "N mensagens não lidas" no quadro "O que precisa de você" do Início.
- **Propor horário (📅):** ao lado do campo de texto, abre o mesmo formulário de "Propor uma call". Todo convite de call entre as duas pessoas — feito pelo chat ou pelo perfil — aparece como um **cartão** na conversa, no momento em que foi criado, mostrando o estado atual (aguardando, confirmada, recusada, cancelada) e com as mesmas ações da seção Calls. O convite continua aparecendo em Sessões também.
- **Menu ⋯** no topo da conversa: "Ver perfil" e "Reportar" (o mesmo aviso de "Precisa falar com a gente?", com o e-mail do hub).
- **Notificação:** quem ativou as notificações recebe um aviso com o **nome de quem mandou** no título e o começo da mensagem embaixo (como no WhatsApp) — **só se não estiver com aquela conversa aberta na tela**. Várias mensagens seguidas da mesma pessoa viram um aviso só (atualizado). Tocar abre a conversa. Não há e-mail de mensagem nova.
- **Limite:** no máximo 20 mensagens por minuto por pessoa ("Calma! Você mandou muitas mensagens seguidas...").
- **Conexão desfeita:** a conversa fica **só para leitura** ("Vocês não estão mais conectados...") até as mensagens serem apagadas pelos 90 dias. Se as duas pessoas se conectarem de novo, a conversa volta a aceitar mensagens. A confirmação do "Desfazer conexão" avisa isso.
- **Privacidade:** só as duas pessoas leem a conversa pelo app — nem os admins. A política de privacidade (versão 1.1) explica o chat.

**8. "Vocês praticaram?"**
Depois que uma call confirmada termina, ela aparece em "Calls que já passaram" por até 14 dias com a pergunta "Vocês praticaram com Fulano?" e um botão "Registrar esta sessão", que abre o registro de sessão já preenchido (parceiro, data, duração, idiomas). O lembrete é de cada pessoa: some para quem registrou a sessão, mas continua aparecendo para o parceiro até ele registrar a dele — de propósito, porque as estatísticas do Dashboard de cada um só contam as sessões que a própria pessoa registrou. Não precisa de nenhuma configuração: é calculado na hora em que a página abre, sem e-mail.

**9. Registrar uma sessão de prática.**
Depois de conectada com alguém, a pessoa pode registrar que praticou com aquele parceiro: data, duração, idiomas praticados, uma nota, e opcionalmente uma foto como prova. A sessão nasce **privada** — só quem registrou e o parceiro dela conseguem vê-la — a menos que a pessoa já marque, no próprio registro, o pedido para torná-la pública (passo seguinte).

**10. Tornar a sessão pública.**
Quem registrou pode pedir para tornar aquela sessão pública — já no momento de registrar (marcando a opção no formulário) ou depois, numa sessão que já existe. Isso não acontece na hora: um e-mail avisa o parceiro, que precisa aprovar o pedido explicitamente (ele é quem decide, não quem registrou a sessão). Só depois dessa aprovação a sessão passa a aparecer no feed da Comunidade. Se o parceiro recusar, a sessão continua privada — um e-mail avisa quem pediu sobre a decisão, seja ela qual for.

**11. Feed da Comunidade.**
Sessões públicas aparecem para todo mundo aprovado, com opção de curtir (❤️). Junto do feed, existe um mural de badges/conquistas, mostrando quem já atingiu certos marcos (ver seção 5).

### O que o usuário vê quando algo dá errado

Vale saber isso ao dar suporte, para diferenciar comportamento esperado de bug real:

- **Perfil incompleto (sem idiomas preenchidos):** a pessoa não trava em lugar nenhum, mas aparece mal posicionada (ou com match zerado/pouco útil) na lista de parceiros de todo mundo — não há um aviso explícito tipo "complete seu perfil para aparecer melhor".
- **Solicitação de conexão recusada:** quem enviou não recebe nenhuma notificação de recusa; o pedido só some da lista de "Enviadas" dele. Isso é esperado, não é bug.
- **"Essa call mudou enquanto a página estava aberta":** aparece quando a pessoa tenta confirmar, recusar ou cancelar uma call que a outra pessoa já tinha cancelado, confirmado ou recusado. A lista de calls é atualizada na hora — é esperado, não é bug.
- **"Esse horário já passou":** a pessoa tentou escolher um horário que venceu com a página aberta. Basta escolher outro ou clicar em "Nenhum horário serve".
- **Botão "Mandar oi no WhatsApp" não aparece:** o telefone do parceiro está salvo sem o código do país. O botão de e-mail e o telefone (com botão de copiar) continuam disponíveis.
- **E-mail de call chegou em inglês para alguém que usa o app em português:** a conta é anterior a dezembro de 2026 e a pessoa nunca trocou o idioma pelo seletor do painel nem ativou as notificações (ver gap na seção 6). Trocar o idioma no seletor resolve.
- **"Não recebo as notificações":** conferir se ativou **naquele aparelho** (chave no Perfil). Se o Perfil diz que estão bloqueadas, a pessoa recusou no navegador e precisa liberar nas configurações do site. No iPhone, só funciona com o app instalado na Tela de Início. Depois de sair da conta e entrar de novo, é preciso ativar outra vez.
- **"Vocês não estão mais conectados" no chat:** a conexão foi desfeita (por qualquer uma das duas pessoas). A conversa fica só para leitura — é esperado.
- **"Calma! Você mandou muitas mensagens seguidas":** passou de 20 mensagens em 1 minuto. Basta esperar um minuto.
- **Mensagem que eu mandei pelo celular não aparece no computador:** aparece ao recarregar a página ou voltar para a aba — de propósito, o "aparecer na hora" é só para mensagens recebidas.
- **"Não recebi notificação de uma mensagem":** se a conversa estava aberta na tela naquele momento (até ~45 segundos depois de fechar), o aviso não sai — de propósito.
- **Pedido de sessão pública recusado:** ao contrário da conexão, aqui *existe* um e-mail avisando quem pediu que foi recusado.
- **Tentativa de login sem estar aprovado ainda:** a pessoa é redirecionada para a tela de "aguardando aprovação" e deslogada — não é um erro de senha, é o comportamento esperado até um admin aprovar a conta.
- **Tentar acessar `/admin` sem ser admin:** a pessoa é redirecionada para fora, silenciosamente (sem mensagem de "acesso negado" explícita).
- **Sessão registrada não aparece no feed da Comunidade na hora, mesmo já aprovada:** pode ser só o cache de 5 minutos do feed ainda não ter expirado — não é necessariamente bug (ver gap conhecido na seção 6).

---

## 4. Funcionalidades hoje

- **Início (Dashboard)** — no topo, o quadro **"O que precisa de você"**: a próxima call confirmada (data no fuso da pessoa + nome do parceiro) e o que está esperando resposta (mensagens não lidas, convites de call e pedidos de conexão recebidos, com link direto para cada um; "Tudo em dia!" quando não há nada). Abaixo, o resumo de atividade: total de sessões, tempo praticado, quantos países diferentes já praticou com parceiros de lá, e um mapa/lista de bandeiras representando esse progresso.
- **Conexões** — duas abas: "Minhas conexões" (pedidos de conexão + conexões) e "Explorar a rede" (lista ordenada por compatibilidade de idiomas, com filtros por idioma falado, país e texto).
- **Conexões e privacidade de contato** — contato só visível depois de conexão aceita.
- **Mensagens (chat)** — só texto, entre conexões aceitas, para combinar calls; mensagens apagadas após 90 dias, cartões dos convites de call dentro da conversa, notificação de mensagem nova (ver "Chat" na seção 3).
- **Primeira call** — mensagem pronta para mandar oi (WhatsApp/e-mail), roteiro da primeira call, convites de call com horários (aceitar, recusar, cancelar, com e-mails), Google Calendar/.ics e o lembrete "Vocês praticaram?".
- **Sessões de prática** — privadas por padrão, com opção de foto. A seção "Calls" (convites, próximas calls e o lembrete "Vocês praticaram?") fica no topo desta página.
- **Sessões públicas** — sujeitas a aprovação mútua, aparecem no feed.
- **Comunidade** — feed público de sessões, curtidas, mural de badges.
- **Perfil e foto** — edição com recorte/compressão de imagem antes de salvar.
- **Painel Admin** — aprovação de contas, exclusão de usuário.
- **Idiomas da interface** — a plataforma inteira (não o conteúdo dos perfis, mas os textos da interface) está disponível em português, inglês e espanhol, com troca em tempo real.
- **Notificações push** — avisos no aparelho para pedidos, conexões aceitas, calls, lembrete 1 hora antes e mensagens novas (ver "Notificações" na seção 3).
- **App instalável (PWA)** — o Language Exchange pode ser "instalado" no celular ou computador como se fosse um app nativo (ícone na tela inicial, abre em janela própria sem barra de navegador). O menu lateral tem um botão **"Instalar app"** (no celular, na barra de baixo), que só aparece com o app ainda não instalado: no Android/computador abre a instalação do navegador; no iPhone/iPad mostra o passo a passo (Compartilhar → Adicionar à Tela de Início). Também funciona parcialmente offline: se a internet cair, a pessoa ainda consegue ver páginas já visitadas antes (o conteúdo dinâmico, tipo dados vindos do banco, não funciona offline — só a "casca" visual do app). Quando sai uma atualização nova do site, aparece um aviso perguntando se a pessoa quer atualizar o app instalado.

---

## 5. Sistema de badges — o que está ativo vs. planejado

**Seis badges têm lógica funcionando.** Todos contam só **sessões públicas** — sessão privada nunca conta para badge nenhum.

| Badge | Como ganha | Níveis | Conta sessões em que a pessoa foi só parceira? |
|---|---|---|---|
| **Poliglota** | Idiomas diferentes praticados | 3, 4 e 6 idiomas | Não, só as que ela registrou |
| **Photo Memory** | Ao menos uma sessão com foto | — (tem ou não tem) | Não, só as que ela registrou |
| **Praticante** | Número de sessões | 1, 5, 10 e 25 sessões | Não, só as que ela registrou |
| **Dedicação** | Horas somadas (duração das sessões) | 10, 25 e 50 horas | Não, só as que ela registrou |
| **Parceiro Fiel** | Sessões com a **mesma** pessoa | — (5 sessões) | **Sim**, registradas ou como parceira |
| **Quebra-Gelo** | Pessoas **diferentes** com quem praticou | — (10 pessoas) | **Sim**, registradas ou como parceira |

Onde aparecem:

- **Perfil** — grade com os seis, coloridos quando conquistados (com bolinhas de nível) e cinza quando ainda não. Ao clicar, abre o detalhe com a descrição e, quando ainda há uma meta pela frente, o progresso ("3 de 5 sessões").
- **Comunidade** — mural de conquistas, uma medalha por pessoa por badge conquistado (só os conquistados aparecem).

Os badges refletem o **estado atual**: se uma sessão pública deixar de ser pública ou for apagada, o badge pode sumir. Não existe "conquista guardada para sempre".

Se o banco não conseguir responder sobre algum badge (por exemplo, uma consulta do banco ainda não foi criada), o Perfil e a Comunidade continuam funcionando: aquele badge só aparece cinza, sem progresso.

Ainda **sem lógica** (só ícone e cor reservados no código, não aparecem para ninguém): países alcançados, continentes alcançados e número de conexões.

---

## 6. Gaps conhecidos / o que falta

Estas são limitações conhecidas e intencionalmente deixadas de lado por ora (não são bugs escondidos):

- **Feed da Comunidade não atualiza instantaneamente.** Depois que uma sessão pública é aprovada, ela pode demorar até 5 minutos para aparecer no feed de quem já tinha carregado a página antes, por causa de um cache (ver detalhes técnicos em ARQUITETURA.md). Recarregar a página resolve na hora.
- **Fotos em GIF nas sessões não são comprimidas.** Todas as outras fotos são comprimidas automaticamente antes de subir; GIFs sobem do tamanho original (para não perder a animação), respeitando só um limite máximo de tamanho de arquivo.
- **Fotos antigas órfãs.** Antes de uma correção aplicada, algumas fotos de sessão ficaram "penduradas" no armazenamento sem sessão associada (por falhas no meio do processo de salvar). Essas fotos antigas não foram limpas manualmente ainda — não afeta o funcionamento do app, só ocupa espaço de armazenamento.
- **E-mails em inglês para contas antigas que nunca trocaram o idioma.** Desde dezembro de 2026, o cadastro salva o idioma em que a tela estava, e ativar as notificações também atualiza essa preferência. Quem se cadastrou antes disso continua com inglês até trocar o idioma no seletor do painel ou ativar as notificações (de propósito, ninguém foi alterado em massa).
- **Lembrete de 1 hora só por notificação.** Não há e-mail de lembrete; quem não ativou as notificações não recebe lembrete. Calls confirmadas a menos de 1h30 do início também não têm lembrete (quem confirmou acabou de ver o horário, e o lembrete chegaria logo depois do aviso de confirmada).
- **Notificações no iPhone dependem do app instalado** (regra da Apple), e não funcionam em iOS anterior ao 16.4.
- **Chat sem "visto", "digitando...", fotos ou e-mail** — decisões de propósito (o chat é para combinar calls). Convites de call criados antes do chat existir não aparecem como cartão nas conversas (continuam em Sessões).
- **Nome do fuso em inglês fora de São Paulo.** Nos e-mails de call, o fuso de São Paulo aparece como "horário de Brasília" / "São Paulo time" / "hora de São Paulo"; os outros fusos usam o nome da cidade em inglês (ex.: "horário de Lisbon").

---

## 7. Cuidado para não confundir: nomes parecidos

- **`/partners` (Conexões, antes "Buscar Parceiros")** é sobre **parceiros de idioma** — a grade de pessoas com quem você pode praticar, ordenada por compatibilidade.
- **`/project-partners` (Parceiros do Projeto)** é uma página completamente diferente — sobre **apoiadores/parceiros institucionais do próprio projeto Language Exchange** (organizações, patrocinadores), não tem nada a ver com prática de idiomas.

Os nomes são parecidos de propósito só porque ambos usam a palavra "parceiro" em português, mas são conceitos e públicos totalmente diferentes.
