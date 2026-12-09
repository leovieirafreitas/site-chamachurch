# Site da Chama Church

Site estático (HTML + CSS + JS puro), sem instalação e sem servidor especial.
Para ver no computador, basta abrir o `index.html` no navegador.

Visual baseado na estrutura do site da Elevation Church: fundo escuro neutro,
fonte DM Sans, cards cinza arredondados, títulos centralizados e nenhum efeito.

```
index.html        → todo o conteúdo (textos, links, seções)
css/style.css     → visual (cores no topo, em :root)
js/main.js        → menu lateral, carrosséis, aviso de "próximo culto", copiar PIX
assets/img/       → logo e fotos (veja a lista abaixo)
```

## Seções (na ordem)

1. Cabeçalho + aviso branco com o próximo culto (mostra "Ao vivo agora" durante o culto)
2. Destaques em carrossel: boas-vindas, Chama Ponta Negra, última mensagem
3. Encontre o seu lugar: Cidade Nova, Ponta Negra, online, GRs
4. Mais formas de se conectar (carrossel): Há Esperança, Ele Virá, Love Day, Missões em Moçambique, Batismo
5. Um lugar para você e sua família: GR, Skyhouse, Kids, Jovens, AME, Louvor, Instituto Chama do Bem, Missões
6. Como se envolver: servir, liderar, contribuir
7. Quem somos: fundadores, história (desde 2003) e visão 2030
8. Contribua: PIX e dados bancários
9. Planeje sua visita: as duas unidades com endereço e horários
10. Rodapé

As informações reais vieram do Instagram e de uma pesquisa em notícias:
veja **PESQUISA.md** (com as fontes e o que ainda precisa ser confirmado).

## O que falta preencher ou confirmar

Quase tudo abaixo agora se muda pelo **admin** (veja a seção Admin).

| O quê | Onde |
|---|---|
| Número na Av. Bispo Pedro Massa (826 ou 9?) | unidade Cidade Nova, rodapé |
| Horários da Ponta Negra (hoje só 10h) | unidade Ponta Negra; também na lista `CULTOS` do js/main.js |
| WhatsApp oficial: o site usa (92) 98404-5474, achado nas matérias | todos os botões de WhatsApp |
| Chave PIX + banco/agência/conta | "Contribua" (troque também o `data-copy` do botão) |
| Descrição do Skyhouse | "Um lugar para você e sua família" |
| Se o AME ainda existe; nomes de Kids, Jovens e Louvor | "Um lugar para você e sua família" |
| Link do vídeo da última mensagem | 3º destaque do carrossel do topo |
| Endereço final do site | `og:image` no topo do index.html |

## Admin (painel para editar o site)

Endereço: **`/admin`** (ex.: `seudominio.com.br/admin`). No computador: abra `admin/index.html`.

O que dá para editar pelo painel, sem mexer em código:

| Aba | O que muda no site |
|---|---|
| Geral | faixa de aviso, horários dos cultos (aviso "Próximo culto"), WhatsApp, redes sociais, frase do rodapé |
| Destaques | carrossel do topo (fotos, textos, botões) |
| Agenda | carrossel "Mais formas de se conectar" |
| Ministérios | cards de GRs e ministérios (grandes ou normais) |
| Unidades | cards de "Planeje sua visita" e endereços do rodapé |
| Times de voluntários | os times da página Servir (nome, frase, texto, foto) |
| Página Servir | topo, textos, 3 fotos do carrossel e perguntas frequentes da página Servir |
| Contribuição | PIX e dados bancários |
| Quem somos | história, fundadores (com foto) e números |
| Planos de leitura | planos da Bíblia em dias (estudo + leituras) |
| Administradores | quem pode entrar no painel |

- Fotos enviadas pelo painel são reduzidas automaticamente (pode mandar foto do celular).
- "Mostrar no site" desligado esconde o item sem apagar.
- Continuam fixos no HTML: "Encontre o seu lugar", "Como se envolver" e os títulos das seções.

**Dar acesso a alguém:** em Administradores, adicione o e-mail da pessoa. Ela abre o painel,
clica em "Primeiro acesso" e cria a própria senha.

**Página Servir** (`/servir/`), no modelo da página de voluntários da referência: topo com foto, "Use seus
dons", carrossel de fotos, 3 passos ("Conheça os times", "Fale com a gente", "Comece a servir"), "Encontre o
seu time" (cada time com o botão "Quero servir neste time", que abre o WhatsApp com o nome do time), chamada
final e perguntas frequentes. No computador, um índice à direita acompanha a parte da página que está na tela.
O "Servir" do menu, do menu lateral, do rodapé e o "Saiba mais" de "Como se envolver" levam para ela.
Banco: `supabase/servir.sql` (times) e `supabase/servir-textos.sql` (textos iniciais; já aplicados).

**Banco de dados:** Supabase, projeto `chamachurch` (região São Paulo).
- Estrutura e regras de segurança: `supabase/schema.sql`
- Conteúdo inicial: `supabase/seed.sql`
- Conexão: `js/config.js` (URL + chave pública; pode ficar no site)
- Se o banco não responder, o site mostra o conteúdo fixo que está no `index.html`.

## Área do Membro

Endereço: **`/membro`** (ex.: `seudominio.com.br/membro`). No site, é o botão redondo no canto superior direito.

O membro entra com o **e-mail** e um **código de 6 números que chega por e-mail** (quem é novo faz o cadastro
ali mesmo e espera a igreja aprovar; veja "Entrada e cadastro pelo e-mail" abaixo). A área tem um **menu
lateral** (no celular, abre pelo botão ☰ no topo), e cada item é uma página:

- **Início**: resumo de tudo: o plano de leitura em andamento (com "Continuar"), o total contribuído no ano,
  onde serve, quantas marcações e anotações tem na Bíblia, atalho para contribuir e a escala (em breve).
- **Contribuir**: PIX (chave, banco, favorecido) e cartão (link de pagamento configurado em Admin → Contribuição;
  vazio = "em breve").
- **Minhas contribuições**: total do ano e histórico (lançado pela tesouraria no admin).
- **Bíblia**
  - **Planos de leitura**: os planos dele (com progresso e "Continuar") e os outros planos da igreja, com
    "Ver plano" e "Começar". O plano em si é feito na Bíblia do site.
  - **Marcações e anotações**: os versículos marcados e as anotações.
  - **Abrir a Bíblia**.
- **Voluntário**
  - **Área do voluntário**: os times em que ele serve (função, unidade e quando), cadastrados em Admin → Servindo.
  - **Minha escala**: "em breve". Por enquanto mostra o que está combinado em cada time. É aqui que vai entrar a
    escala de cultos (confirmar presença, pedir troca).
- **Meus dados**.

Cada página tem endereço próprio (ex.: `/membro/#planos`, `/membro/#voluntario`).

**Entrada e cadastro pelo e-mail:**
1. A pessoa digita o e-mail e toca em **Entrar**. O banco manda um código de 6 números para esse e-mail (pelo
   **Resend**, remetente `nao-responda@chamachurch.com.br`). O código vale 10 minutos e só serve uma vez. Se não
   chegar, o botão **Reenviar código** libera depois de 1 minuto (com contagem na tela).
2. **Membro aprovado:** digita o código e entra.
3. **E-mail novo:** depois do código, aparece **Complete seu cadastro** (nome completo, WhatsApp e unidade). O
   cadastro fica **aguardando aprovação** e os administradores recebem um e-mail avisando.
4. Em Admin → Membros, o cadastro aparece no topo com o selo **Aguardando aprovação** e o botão **Aprovar**. Ao
   aprovar, a pessoa recebe um e-mail dizendo que o acesso foi liberado.
- Enquanto não é aprovado, quem tenta entrar vê **Cadastro em análise**. Se o admin desligar "Acesso liberado",
  a pessoa vê o aviso de que o acesso está desligado.
- Em todas as telas há o link **Precisa de ajuda? Fale com a igreja** (WhatsApp de Admin → Geral).

**Como funciona o acesso** (do mesmo jeito que o ClaudPlan): o membro fica numa tabela própria do banco
(`members`), não no login do Supabase. O código é guardado só criptografado (ninguém consegue ler o código no
banco). Depois de 5 erros o e-mail trava por 15 minutos, e cada rede tem limite de 20 erros a cada 15 minutos.
Pedidos de código também têm limite: 1 por minuto e 5 por hora por e-mail, 40 por hora por rede e 100 por hora no
total (protege a cota do Resend). A sessão dura 30 dias. Ninguém lê essas tabelas direto: tudo passa por funções
protegidas no banco (`member_request_code`, `member_login`, `member_signup`, `member_dashboard`,
`member_set_reading`, `member_logout`).

**Chave do Resend:** fica no **cofre do Supabase** (Vault), com o nome `resend_api_key`, e nunca no código do
site. Como guardar e como trocar está no topo de `supabase/membros-email.sql`. O domínio `chamachurch.com.br`
precisa estar verificado no Resend para o remetente funcionar.

**No admin:**
- **Membros**: quem se cadastrou sozinho aparece no topo, com o selo "Aguardando aprovação" e o botão
  **Aprovar** (o total no topo da lista mostra quantos estão esperando). Também dá para cadastrar a pessoa direto
  pelo admin: ela já nasce aprovada e entra com o e-mail, recebendo o código por e-mail. A situação do cadastro
  ("Aprovado" ou "Aguardando aprovação") também muda em Editar. O admin não gera mais código.
- **Contribuições**: lançar dízimos e ofertas (filtro por membro e total)
- **Servindo**: em que time cada membro serve
- **Planos de leitura**: cada plano é um bloco (ex.: "7 dias de jejum") com nome, texto de apresentação,
  foto de capa e os **dias**. Em cada dia: título (opcional), o **estudo** escrito pelo pastor e as
  **leituras da Bíblia** (ex.: "Isaías 58", "Mateus 6:16-18", "Gênesis 1-3"). O admin confere cada leitura na
  hora. Dá para mudar a ordem dos dias e deixar o plano como rascunho (desligando "Publicado").

**Membro de demonstração** (para testar; pode apagar em Admin → Membros):
`demo@chamachurch.com.br`. Como o código agora chega por e-mail, só entra com ele quem lê essa caixa de entrada.
Para testar, o mais simples é entrar em `/membro` com um e-mail seu, fazer o cadastro e aprovar em Admin → Membros
(códigos de acesso nunca ficam escritos aqui, porque este arquivo vai para o GitHub).

Banco: `supabase/membros.sql` (estrutura e segurança), `supabase/membros-email.sql` (entrada e cadastro pelo
e-mail, aprovação e envio pelo Resend; rode depois de `membros.sql`), `supabase/membros-exemplo.sql` (membro
demo) e `supabase/planos.sql` (planos de leitura em dias; já aplicado). O plano antigo "Evangelho de João em 21 dias"
(lista por data) virou um plano de 21 dias, com o que os membros já tinham marcado.

**Atenção:** `membros.sql` ainda tem a entrada antiga (código gerado no admin). Se rodar `membros.sql` de novo (por
exemplo, para acertar uma permissão), rode `membros-email.sql` logo em seguida. Senão a entrada volta para o jeito
antigo sem dar erro: todo código que chega por e-mail passa a dar "Código incorreto" e ninguém consegue entrar.

**Próximo passo combinado:** contribuição automática (PIX/cartão por um serviço de pagamento, preenchendo o
histórico sozinho).

## Área do Criativo

Endereço: **`/criativo`** (ex.: `chamachurch.com.br/criativo`). É o painel de materiais do time criativo (artes,
vídeos, pautas), no estilo de um quadro do Trello. Não aparece no menu do site nem no Google: o time recebe o endereço.

- **Entrada:** só quem está no time. A pessoa digita o e-mail e recebe um código de 6 números (o mesmo envio pelo
  Resend da Área do Membro). A sessão vale 30 dias.
- **Menu lateral, como no Trello:** *Quadros* (um por mês: aparecem os meses com material, o mês atual e "Sem
  data"; "Outro mês" abre os 12 meses), *Calendário*, *Campanhas*, *Meu time* e, no pé, quem está logado e o botão
  de sair.
- **Período:** ano, mês e semana (de segunda a domingo). As semanas do mês aberto ficam em cima do quadro. Cada
  período tem endereço próprio: `/criativo/#2026`, `/criativo/#2026/12`, `/criativo/#2026/12/s2`,
  `/criativo/#sem-data`.
- **Sem data:** material sem data não aparece dentro dos meses, só em "Sem data". Quem quiser ver junto liga em
  "+ Adicionar filtro" → "Materiais sem data".
- **Vistas:** Quadro (colunas por andamento, arrastar muda o andamento), Campanhas (uma coluna por campanha,
  arrastar muda a campanha), Lista e Calendário (no ano mostra os 12 meses, no mês uma coluna por semana, na
  semana os 7 dias, e arrastar muda a data).
- **Largura da tela:** o painel ocupa a largura toda da janela, sem faixa vazia à direita em tela grande ou com
  o zoom do navegador reduzido (antes parava em 1500 px). As colunas do Quadro, de Campanhas e do Calendário
  têm 280 px e crescem por igual até 440 px quando sobra espaço; quando não cabem, ficam com 280 px e o quadro
  rola de lado (`.main` e `.col` em `criativo.css`). A página Meu time continua com 900 px, por ser um
  formulário.
- **Meu time:** um item só na lateral, que abre uma página no lugar dos materiais (o menu lateral continua o
  mesmo). Nela ficam as pessoas, os convites e, para o admin, o que cada pessoa vê no Google Drive. O admin
  convida, troca o papel e remove. "Materiais", ao lado de cada pessoa, leva ao quadro só com os materiais dela.
  - *Convidar:* basta digitar o e-mail. Quem já tem cadastro no banco (Área do Membro ou admin do site) aparece
    na hora, com o nome, pronto para convidar. Quem não tem também pode ser convidado: escreve o próprio nome
    quando entra.
  - *Aceitar:* a pessoa recebe o convite por e-mail, entra com o e-mail e o código e toca em **Aceitar convite**.
    Só depois disso ela vê os materiais e aparece no time. Enquanto não aceita, fica em "Convites esperando" (só o
    admin vê), onde dá para reenviar ou retirar o convite.
  - O primeiro admin é quem já era admin do site quando o Criativo foi instalado; todos os outros entram por
    convite.

  Papéis:
  - *Só vê* (padrão de quem é convidado): abre os cartões e vê tudo, mas o cartão fica fechado, sem alterar nada.
  - *Edita*: cria, altera e move os materiais.
  - *Admin*: também cuida do time, das campanhas e dos avisos.
- **Data e horário do material:** o calendário e a lista de horários são do próprio Criativo (verde, mesma
  fonte), não os do navegador.
- **Caixas de escolha:** campanha, andamento, prioridade, período (no celular) e papel abrem uma lista com o
  visual do Criativo, não a lista do navegador. Funcionam também pelo teclado.
- **Google Drive:** na lateral aparecem só duas entradas, **Drives compartilhados** (os drives do Workspace, onde
  o time trabalha) e **Meu Drive** (as pastas da conta). Cada uma abre uma página no lugar dos materiais, com o
  mesmo menu lateral: a lateral não cresce com as pastas.
  - *Duas formas de ver* (o botão fica em cima da pasta, e o painel lembra a escolha): **Lista**, um arquivo
    embaixo do outro, com a miniatura das fotos e dos vídeos; e **Grade**, com as miniaturas grandes lado a lado,
    para bater o olho no que tem na pasta.
  - *Cada arquivo tem três caminhos:* **ver aqui dentro** (clicar no arquivo abre a foto, o vídeo ou o áudio no
    próprio Criativo, com anterior e próximo), **baixar** (o botão da seta, na lista, na grade e no visualizador)
    e **Abrir no Google Drive ↗** (dentro do visualizador). Ninguém precisa entrar no Google para ver, nem para
    baixar.
  - *Foto baixa rápido:* foto, PDF, áudio e arquivo de design descem pelo relé (o caminho rápido, explicado mais
    abaixo), e a foto original do visualizador também vem por ele. Se o relé falhar, tudo isso volta sozinho para
    o nosso servidor, mais devagar, sem ninguém precisar fazer nada.
  - *Vídeo se assiste e se baixa aqui.* O botão de baixar do vídeo (na lista, na grade e no visualizador) traz o
    arquivo pelo relé, direto para os downloads do navegador, sem a pessoa precisar entrar no Google. Se o
    download cair no meio, o navegador consegue retomar de onde parou, em vez de começar do zero (o relé
    responde só com o que falta; testado do lado do relé). Vídeo só desce pelo relé: pelo
    nosso servidor seria lento demais. Por isso, se o relé estiver fora do ar (ou desligado), o botão abre o
    download do próprio Google Drive em outra aba, e a tela avisa. Nesse caso a pessoa precisa estar com uma
    conta Google que tenha acesso àquela pasta (conferido em 08/12/2026: arquivo que está no Google como
    "qualquer pessoa com o link" baixa sem conta; os outros pedem a entrada no Google), e em vídeo com mais de
    100 MB o Google mostra antes uma página de aviso ("não foi possível verificar vírus") com o botão **Fazer o
    download mesmo assim**.
  - *Baixar pasta:* dentro de uma pasta, o botão **Baixar pasta** junta os arquivos dela e das pastas de dentro
    num único `.zip`. Antes de começar, a tela mostra quantos arquivos são e quanto pesam. Os vídeos ficam de
    fora (vídeo se baixa um por um, no botão de baixar de cada um), e documentos do Google também. Vale para pastas de até 2.000
    arquivos e 3,5 GB; acima disso, a tela manda abrir no Google Drive. Com o relé ligado, o próprio navegador
    busca os arquivos pelo caminho rápido, seis de cada vez, e monta o `.zip`: um cartão no canto da tela
    mostra o andamento ("12 de 138 arquivos · 40 MB de 443 MB") e tem o botão **Cancelar**; quando termina, o
    `.zip` aparece nos downloads do navegador. É uma pasta de cada vez, e a página precisa ficar aberta até o
    fim. Isso vale para pastas de até 2 GB no computador e 300 MB no celular e no tablet. Acima disso, ou se o
    relé falhar, o `.zip` vem pelo nosso servidor, mais devagar, e pasta com mais de 200 MB vem com o aviso de
    que pode demorar.
  - *O que não abre aqui:* documentos do Google (Docs, Planilhas, Apresentações) só abrem no Google Drive; vídeo
    em formato de edição (ProRes, MXF, MKV) o navegador não toca, e a tela manda baixar para assistir; foto
    HEIC ou RAW aparece na prévia do Google, e o original vem baixando.
  - *Cada pessoa vê as pastas que o admin escolher*, em **Meu time** → botão "Drive" da pessoa: **Tudo**, **Só o
    que eu escolher** (marca os drives compartilhados e as pastas do Meu Drive) ou **Nada**. A pessoa vê cada
    item marcado e tudo o que está dentro dele. A mudança vale em até meio minuto. Admin sempre vê tudo.
  - *Pasta da arte no material:* na janela do material, ao lado de "Link da arte", o botão **Escolher pasta**
    abre os drives e as pastas ali mesmo. Dá para navegar (clicar no nome abre a pasta e mostra o que tem dentro)
    ou **buscar pelo nome** da pasta, e então **Escolher** / **Usar esta pasta**. O link da pasta entra sozinho no
    campo. Depois, no material e no cartão, a pasta aparece com o nome e dois caminhos: **Abrir aqui** (mostra a
    pasta dentro do Criativo) e **Abrir no Google Drive ↗**. Colar um link de pasta à mão também funciona; link
    de arquivo segue como "Abrir arte ↗". Cada pessoa só encontra e abre as pastas que pode ver. A busca olha o
    começo de cada palavra do nome (é assim que o Google busca): "design" acha "Design antigo", "sign" não.
    Maiúscula não importa. Sem acento também acha, desde que a palavra esteja inteira: "videos" acha "Vídeos",
    "vide" não.
  - *Espaço:* embaixo na lateral, em cima do nome de quem está logado, uma barra mostra quanto do Drive já foi
    usado e o total ("9,57 TB de 100 TB usados"). No celular ela fica no menu "Mais ações". O número é o que o
    Google informa para a conta ligada ao Criativo; em conta de organização, vale para a organização inteira
    (Drive, e-mail e fotos). Atualiza a cada 10 minutos.
  - *Aparece na hora:* a parte do Drive na lateral e a barra de espaço não esperam o serviço responder. O
    navegador guarda como o começo do Drive estava da última vez (as entradas, as pastas do começo e o número do
    espaço), mostra isso assim que o painel abre e confere com o serviço por trás. O admin vê as duas entradas
    até na primeira vez. Pasta que já foi aberta reaparece na hora e é conferida por trás; parar o mouse em cima
    de uma pasta (ou encostar o dedo) já vai buscando a lista dela. Essa lembrança fica só no aparelho, é de quem
    está logado e some ao sair. Ela não libera nada: cada pedido continua sendo conferido pelo serviço.
  - É só leitura: o Criativo não envia, não muda e não apaga nada no Drive.
- **Ao mesmo tempo:** o que uma pessoa muda aparece para as outras em até 15 segundos. Se duas mexem no mesmo
  material, a segunda vê o que mudou antes de gravar por cima. Só aparece aviso se a conexão cair.

Arquivos: `criativo/` (página, visual e código). Banco: `supabase/criativo.sql` (tabelas e funções; pode rodar de
novo) e `supabase/criativo-dados.sql` (carga inicial: 44 materiais, 5 campanhas e 3 avisos do painel original). Este
último e a pasta `pacote-leo/` (o painel original) têm links do Drive, por isso ficam fora do GitHub e do site
publicado (`.gitignore` e `.dockerignore`).

### Google Drive no Criativo

Quem lê o Drive é um serviço separado do site, no Easypanel: **`criativo-drive`** (código na pasta `drive/`).
Dentro dele rodam o rclone, que fala com o Google, e um programa pequeno que confere a sessão do Criativo antes
de responder (função `criativo_quem` no banco). O site sabe onde ele está por `driveUrl`, em `js/config.js`;
com `driveUrl` vazio o Drive some do Criativo.

Variáveis do serviço no Easypanel:

| Variável | Para que serve |
| --- | --- |
| `DRIVE_TOKEN` | A autorização do Google gerada pelo rclone, em base64. Sem ela, o admin vê "Falta conectar a conta do Google". |
| `DRIVE_CLIENT_ID`, `DRIVE_CLIENT_SECRET` | O "aplicativo" do Google do próprio Chama Church, com o qual a autorização foi gerada (ver abaixo). |
| `SUPABASE_URL`, `SUPABASE_KEY` | O banco do site (os mesmos valores de `js/config.js`). |
| `ORIGENS` | Endereços do site que podem chamar o serviço, separados por vírgula. |
| `DRIVE_QUEM` | `admin` (padrão): só os admins do Criativo veem o Drive. `time`: o time também vê, cada pessoa com as pastas que o admin escolher. |
| `DRIVE_PADRAO` | O que vê quem ainda não teve as pastas escolhidas: `tudo` (padrão) ou `nada`. Só vale com `DRIVE_QUEM=time`. |
| `DRIVE_PASTA_ID` | Opcional. Mostra só o que está dentro de uma pasta (o código que aparece no endereço da pasta no Drive). Vazio: o "Meu Drive" inteiro e os drives compartilhados da conta. |

**Quem vê o quê.** O serviço enxerga o que a conta Google autorizada enxerga. Com `DRIVE_QUEM=time`, cada
pessoa vê o que o admin escolheu para ela em **Meu time** (fica guardado na pessoa, coluna `drive` de
`criativo_equipe`); quem ainda não teve escolha segue o `DRIVE_PADRAO`. Quem confere é o serviço, a cada pedido:
esconder na tela não é a proteção. Para o time começar sem ver nada até o admin liberar, use `DRIVE_PADRAO=nada`.

**Ver e baixar.** Ao listar uma pasta, o serviço entrega junto um "bilhete" daquela pasta (um código sorteado,
que vale 12 horas e só funciona enquanto a sessão da pessoa valer e ela ainda puder ver a pasta). É com ele que
a página pede a miniatura, o arquivo para ver e o arquivo para baixar. A sessão da pessoa e a autorização do
Google nunca vão no endereço. O arquivo vem do Google e passa direto pelo serviço até o navegador: **nada é
gravado no disco do servidor**, nem miniatura, nem vídeo. Ele usa a internet do servidor enquanto alguém assiste
ou baixa; o disco, não. Vídeo muito pesado (4K bruto) demora para começar: nesses casos, baixar é o caminho.
"Abrir no Google Drive" e o download de vídeo quando não há relé (que vai para
`drive.google.com/uc?export=download&id=…`) dependem do acesso que a pessoa tem no próprio Google.

**Baixar pasta.** A página pede a conta em `/pasta` (quantos arquivos, quanto pesa, quantos vídeos ficaram de
fora). Há dois caminhos para o `.zip`:

- *Pelo relé (o rápido).* Com o relé ligado, `/pasta` devolve também a lista dos arquivos (código, caminho dentro
  do `.zip`, tamanho e data). O navegador busca cada um em `<relé>/baixar/<bilhete>/<arquivo>`, seis de cada
  vez, confere o tamanho, calcula a conferência (CRC) e monta o `.zip` ali mesmo, sem compressão. O que já veio
  fica guardado pelo navegador, no aparelho da pessoa, não no nosso servidor. Pedido que falha é tentado até
  3 vezes; se mesmo assim não der, o relé descansa 10 minutos e a pasta desce pelo serviço.
  O limite é o aparelho: 2 GB no computador, 300 MB em celular e tablet (`ZIP_MESA` e `ZIP_TOQUE` em
  `criativo/criativo.js`).
- *Pelo serviço (o de reserva).* A página baixa em `/zip/<bilhete>`. O `.zip` é montado na hora: cada arquivo vem
  do Google e segue para o navegador, um depois do outro, sem compressão e **sem gravar nada no servidor**. O
  tamanho total é avisado antes, então o navegador mostra o andamento; se um arquivo mudar no meio do caminho, o
  download é derrubado (um `.zip` pela metade não serve) e basta pedir de novo. No máximo 4 pastas sendo
  baixadas ao mesmo tempo.

**Relé (para assistir e baixar rápido; ligado desde 08/12/2026).** O caminho entre o servidor e algumas operadoras
fica lento em certos horários (medido na tarde de 08/12/2026: 0,4 MB por segundo até uma internet que recebe
44 MB por segundo da rede do Cloudflare; na noite do mesmo dia estava rápido de novo).
Para o arquivo não dar essa volta, existe um relé: um programa pequeno em `drive/rele/` que roda no **Cloudflare
Workers, plano grátis**. Com ele ligado, passam por um ponto do Cloudflare perto da pessoa, direto do Google:

- o vídeo e o áudio que tocam no visualizador, e a foto original (`<relé>/ver/…`);
- o download de foto, vídeo, PDF, áudio e arquivo de design, e cada arquivo do **Baixar pasta**
  (`<relé>/baixar/…`). O arquivo vai com uma marca (`ETag`, feita do código, do tamanho e da data dele): se o
  download cair no meio, o navegador manda a marca de volta e pede só o que falta; se o arquivo mudou nesse meio
  tempo, vem inteiro de novo.

O relé não decide nada sozinho: a cada arquivo ele pergunta ao serviço do Drive (`/rele`, com uma chave) se
aquele bilhete pode ver ou baixar aquele arquivo, e o serviço confere a sessão e a permissão como sempre; a
resposta vale 1 minuto. Arquivo de dentro de uma subpasta só é liberado depois que a pessoa pediu o **Baixar
pasta** daquela pasta. Só as páginas do site conseguem ler a resposta (variável `ORIGENS` no `wrangler.toml`,
com os endereços do site). Se o relé falhar, o player, a foto e o download voltam sozinhos para o serviço e o
relé descansa 10 minutos (o download de vídeo é a exceção: sem o relé, ele abre no Google Drive). Arquivo que o navegador não sabe tocar (vídeo em formato de edição, por exemplo) não
conta como falha: antes de culpar o relé, a página pede a ele só o começo do arquivo; se vier, o aviso de "não
toca no navegador" aparece na hora e o relé continua valendo.

Hoje ele está em `https://criativo-video.chamachurch.workers.dev`, na conta do Cloudflare que cuida do
`chamachurch.com.br` (Worker `criativo-video`; o nome `chamachurch` do endereço `workers.dev` vale para a conta
inteira e se troca no painel do Cloudflare, em Workers). Medido em 08/12/2026 na página de produção, com um
vídeo 4K de 470 MB: pelo relé ficou pronto para tocar em 7 segundos e carregou uns 30 MB por segundo; pelo
serviço, depois de 20 segundos ainda não tocava (0,3 MB por segundo). Na noite do mesmo dia, com o caminho do
serviço rápido de novo, os dois empataram: o mesmo vídeo pronto em 4 a 5 segundos e uma foto de 20 MB aberta em
uns 3 segundos, pelos dois lados. O que o relé garante é não depender desse caminho. **Baixar pasta**, medido
nessa noite na página de produção: uma pasta de 63 fotos (298 MB) virou `.zip` em 17 segundos, com os 63
arquivos conferidos um a um. Cada arquivo leva de 1 a 2 segundos só para começar a vir (a pergunta ao serviço e
a resposta do Google); por isso vêm seis ao mesmo tempo. **Baixar vídeo**, na mesma noite: o vídeo de 470 MB começou a
vir em menos de 1 segundo, a 38 MB por segundo (uns 12 segundos para o arquivo todo), e o pedido de continuar a
partir de um ponto voltou só com o resto.

Para desligar, basta tirar `RELE_URL` do `criativo-drive` e implantar. Para ligar de novo ou em outra conta:

1. Na pasta `drive/rele`, com a conta do Cloudflare (`npx wrangler login` uma vez): `npx wrangler deploy`
   (publica o relé e mostra o endereço, algo como `https://criativo-video.<conta>.workers.dev`). Conta que
   nunca usou Workers precisa escolher antes o nome `<conta>` do endereço `workers.dev`.
2. Sortear uma chave longa e gravá-la nos dois lados: no relé, `npx wrangler secret put RELE_CHAVE`; no serviço
   `criativo-drive` do Easypanel, a variável `RELE_CHAVE` com o mesmo valor.
3. No `criativo-drive`, a variável `RELE_URL` com o endereço do relé, e **Implantar**.

Sem `RELE_URL` e `RELE_CHAVE`, tudo toca pelo serviço, como antes, e o download de vídeo vai para o Google
Drive. Depois de mexer no `worker.js`, é só
rodar `npx wrangler deploy` de novo (a chave continua guardada no Cloudflare). A regra do Cloudflare que proíbe vídeo no
plano comum fala do serviço de CDN deles; o Workers é outro produto, sem essa proibição escrita, mas também sem
um "pode" explícito para vídeo guardado fora do Cloudflare. Limite do plano grátis: 100 mil pedidos por dia
(cada arquivo baixado, cada foto original e cada trecho de vídeo conta um; uma pasta de 150 fotos gasta 150).
Se o limite do dia estourar, o relé passa a recusar e tudo segue pelo serviço até virar o dia.

**Buscar pasta, abrir pela pasta e espaço.** Três pedidos a mais do serviço, todos conferindo a sessão e as
pastas da pessoa: `/buscar` (pastas pelo nome, direto no Google, no máximo 40; a pergunta junta `name contains`,
que acha pelo começo da palavra, com `fullText contains`, que não liga para acento), `/onde` (dado o código de uma
pasta, diz em que drive e caminho ela fica, para o Criativo abrir a pasta a partir do link) e `/espaco` (usado e
total da conta, pelo rclone). A busca e o "abrir aqui" precisam do `DRIVE_CLIENT_ID` e do `DRIVE_CLIENT_SECRET`;
sem eles a janela de escolher continua, só navegando. No material, o link fica em `k` e o nome da pasta em `kn`.

Depois de mudar uma variável, clique em **Implantar** no serviço `criativo-drive`.

**A conta do Google.** O rclone tem um aplicativo do Google padrão, dividido com o mundo inteiro, e o Google
costuma bloquear o login nele ("Erro 403: rate_limit_exceeded"). Por isso o Criativo usa um aplicativo próprio,
criado uma vez no Google Cloud com uma conta do Workspace do Chama Church:

1. Em `console.cloud.google.com`, criar um projeto e ativar a **Google Drive API**.
2. Em **Google Auth Platform**, configurar o aplicativo com o público **Interno**.
3. Em **Clientes**, criar um cliente do tipo **App para computador**. Dele saem o `DRIVE_CLIENT_ID` e o
   `DRIVE_CLIENT_SECRET`.

Para refazer o login (trocar de conta, ou se o Google cancelar a autorização), num computador com rclone:
`rclone config create gdrive drive client_id=... client_secret=... scope=drive.readonly`. O navegador abre,
escolhe-se a conta, e o valor de `token` que o rclone guarda vai, em base64, para `DRIVE_TOKEN`. O login só
precisa de um computador nessa hora: depois quem conversa com o Google é o servidor, o dia inteiro.

## Bíblia

Endereço: **`/biblia`** (ex.: `seudominio.com.br/biblia/?r=JHN.3`). Fica no menu do site como "Bíblia".

- **Versões**
  - **Com áudio narrado:** NTLH (padrão), NAA e NVT. Texto e áudio vêm do **Bible Brain** (Faith Comes By
    Hearing), sempre da mesma versão: o que se ouve é exatamente o que está escrito.
  - **Só para leitura:** NVI, Bíblia Livre, Nova Bíblia Viva, O Livro (vêm da YouVersion). Nelas o botão de
    ouvir avisa que a versão não tem áudio e oferece trocar para NTLH, NAA ou NVT (o texto muda junto).
- **Leitura** no estilo do bible.com: título do capítulo, seções, números de versículo, poesia recuada,
  capítulo anterior/próximo (ou setas do teclado), busca por livro ou referência ("João 3:16", "Sl 23",
  "1co 13") e tamanho da letra (botão "Aa": no topo no computador, flutuando entre as setas no celular).
- **Ouvir** (botão do fone): abre o player no rodapé, igual ao do bible.com: voltar 10 s, tocar/pausar,
  avançar 10 s, nome da versão, barra de tempo, velocidade (0.75x a 2x), "Acompanhar a leitura" e fechar.
  - **Começa direto no versículo 1.** O arquivo de áudio traz antes a introdução do livro (em Mateus são
    2 min 24 s) e o anúncio "Livro, capítulo N". O player pula isso e mostra o tempo a partir do versículo 1.
  - **O texto acompanha a narração** (versículo destacado) e **tocar num versículo** leva a narração até ele.
    O botão "Acompanhar a leitura" liga e desliga o destaque.
  - Ao terminar, passa sozinho para o próximo capítulo.
- **De onde vêm os tempos de cada versículo:** de `biblia/tempos/<versão>/<LIVRO>.json`. Esses arquivos são
  **medidos ouvindo a gravação**: o programa `ferramentas/gerar-tempos.py` transcreve o áudio de cada capítulo
  no computador (Whisper), compara com o texto e anota o segundo em que cada versículo começa, encostando na
  pausa do narrador. Os tempos que a própria API informa **não são confiáveis** (em Mateus 1 ela marcava os
  versículos 1 e 2 no meio da introdução), por isso não são usados quando existe o arquivo medido.
  - Se um capítulo não tiver tempos medidos, o site calcula na hora pelas pausas do narrador
    (`biblia/alinhamento.js`) e o player mostra "acompanhamento aproximado".
  - Para medir de novo (ou medir outra versão): `python3 ferramentas/gerar-tempos.py --versao ntlh --livros TODOS
    --modelo /caminho/ggml-large-v3-turbo.bin`. Precisa de `whisper-cli` (whisper.cpp) e `ffmpeg`. A Bíblia
    inteira leva cerca de 3 horas por versão num Mac recente; dá para parar e continuar. O áudio é baixado só
    para a medição e apagado em seguida. `--reparar` procura trechos que a transcrição pulou e ouve de novo só
    esses trechos; `--realinhar` refaz as contas sem ouvir de novo.
- A chave do Bible Brain fica no **cofre do Supabase** (Vault) e o site busca texto e áudio pela função
  `bible_brain` (`supabase/biblia-audio.sql`), porque a licença proíbe expor a chave. O aviso de direitos do
  áudio aparece no fim do capítulo. Licença: grátis para uso não comercial, o site tem de ser gratuito para
  quem usa e o áudio não pode ser oferecido para download (só tocado).
- **Painel lateral** (botão ao lado da versão):
  - **Explorar**: "Neste capítulo" (títulos de seção, clique para pular), notas da tradução (quando a versão
    tem) e **versículo do dia** (referência e imagem da YouVersion, texto na versão que a pessoa está lendo).
  - **Anotações** (só para quem entrou na Área do Membro): marcações e anotações do capítulo, com editar e
    excluir, e o **histórico** de tudo que a pessoa já marcou e anotou.
- **Marcar e anotar:** com o áudio fechado, tocar em versículos seleciona; dá para marcar em amarelo, verde,
  azul ou rosa, **escrever uma anotação** e copiar. O botão **"+"** abre mais seis cores (laranja, vermelho,
  roxo, turquesa, marrom e cinza). Tudo fica salvo no histórico do membro.
- **Planos de leitura** (montados no admin, como no app da Bíblia): aba **Planos** no painel, com "Meus planos"
  e os planos da igreja. Cada plano mostra a apresentação, o botão **Começar este plano** e a lista de dias.
  - **O dia do plano** abre no lugar do capítulo: o estudo e, logo abaixo, o texto de cada leitura na versão
    escolhida (só os versículos pedidos). Cada parte tem um "✓"; no fim, **Concluir o dia** e "Ir para o Dia 2".
    As setas passam de um dia para o outro.
  - "Ouvir e marcar na Bíblia" abre a leitura no leitor normal (com áudio, marcações e anotações) e um aviso no
    topo leva de volta ao dia.
  - Qualquer pessoa pode ler os planos; para começar um plano e salvar o progresso é preciso entrar na Área do
    Membro. No topo do capítulo aparece o aviso "Seu plano de leitura · Dia N · Continuar".
  - Links diretos: `biblia/?plano=<id>` (o plano) e `biblia/?plano=<id>&dia=3` (um dia).
- **O que as APIs não oferecem:** comentários, "Sobre este capítulo", introdução escrita dos livros e vídeos.
- Configuração em `js/config.js`: `bibleVersion` (versão padrão: `'ntlh'`, `'naa'`, `'nvt'` ou o número de uma
  versão da YouVersion, como `129` para a NVI) e `bibleKey` (chave da YouVersion: versões só de leitura e
  versículo do dia).
- Banco: `supabase/biblia.sql` (marcações), `supabase/biblia-anotacoes.sql` (anotações e histórico),
  `supabase/biblia-cores.sql` (cores extras de marcação, já aplicado), `supabase/biblia-plano.sql` (plano de
  leitura visível na Bíblia, já aplicado) e `supabase/biblia-audio.sql` (texto e
  áudio pelo Bible Brain).

### Ver o site no computador

`python3 ferramentas/servidor-local.py` e abra `http://localhost:8080`. Esse servidor avisa o navegador para
nunca usar cópia antiga dos arquivos: depois de qualquer mudança, basta recarregar a página.

## Fotos

Coloque os arquivos em `assets/img/` com estes nomes exatos. Enquanto a foto
não existir, aparece um bloco cinza no lugar (como na referência).

| Arquivo | Uso | Tamanho sugerido |
|---|---|---|
| `hero-1.jpg` | destaque 1, boas-vindas (foto de culto) | 2880×1300 |
| `hero-2.jpg` | destaque 2, templo da Ponta Negra | 2880×1300 |
| `hero-3.jpg` | destaque 3, arte da última mensagem | 2880×1300 |
| `conectar-1.jpg` … `conectar-5.jpg` | Há Esperança, Ele Virá, Love Day, Moçambique, Batismo | 1970×1110 |
| `min-gr.jpg`, `min-skyhouse.jpg`, `min-kids.jpg`, `min-jovens.jpg`, `min-ame.jpg`, `min-louvor.jpg`, `min-chama-do-bem.jpg`, `min-missoes.jpg` | GRs e ministérios | 1200×800 |
| `fundadores.jpg` | Ap. Richard e Ap. Giseli Mattos | 1200×900 |
| `servir.jpg`, `liderar.jpg`, `contribuir.jpg` | "Como se envolver" | 1200×600 |

Dica: exporte em JPG com qualidade ~80% para o site carregar rápido.

**Pelo admin** (o jeito normal): envie a foto de qualquer tamanho e abre a janela **"Posicionar foto"**, com
quadros no formato exato de cada lugar do site (computador e celular). Arraste a foto para escolher o que
aparece e use "Aproximar" para dar zoom; depois clique em Salvar. A foto nunca estica: ela preenche o quadro
e corta o excesso. O botão "Posicionar foto" fica ao lado da foto para ajustar de novo quando quiser.
A posição é guardada no fim do link da foto (ex.: `...foto.jpg#pos=50,30&z=1.2`).

## Logo

Feito a partir dos arquivos oficiais (`CC-LOGO BRANCO Grande.png` e `CC-LOGO PRETO.png`):

- `assets/img/logo-branco.png`: versão leve usada no site.
- `assets/img/logo-preto.png`, `icone-branco.png`, `icone-preto.png`: versões extras, guardadas para uso futuro.
- `assets/favicon.png`, `assets/apple-touch-icon.png` e `assets/img/og.jpg` (imagem de compartilhamento) foram gerados a partir do logo.

Os dois arquivos originais na raiz não são usados pelo site.

## Publicar

Qualquer hospedagem de site estático serve. As mais simples:

- **Netlify Drop** (app.netlify.com/drop): arraste a pasta inteira e pronto.
- **Vercel** ou **GitHub Pages**: gratuitos, permitem domínio próprio. Está publicado na Vercel em
  `site-chamachurch.vercel.app`, a partir do GitHub (`leovieirafreitas/site-chamachurch`): cada envio para o
  GitHub publica sozinho. Não precisa de variáveis de ambiente (a conexão fica em `js/config.js`). O
  `vercel.json` faz `/admin`, `/membro`, `/biblia` e `/servir` abrirem com a barra no fim.
- **Hostinger / Locaweb**: envie os arquivos para a pasta `public_html`.
