# Truco do Paulo: como colocar online (de graça)

Você vai usar dois serviços gratuitos:

- **GitHub**: guarda os arquivos do jogo.
- **Render**: deixa o jogo rodando na internet e te dá um link para mandar aos amigos.

Não precisa programar nem instalar nada. Leva uns 15 minutos.

---

## Passo 1: colocar os arquivos no GitHub

1. Crie uma conta grátis em https://github.com/signup (se ainda não tiver).
2. Já logado, abra https://github.com/new
   - **Repository name**: `truco-do-paulo`
   - Deixe como **Public**.
   - Clique em **Create repository**.
3. Na página que abrir, clique no link **"uploading an existing file"**.
4. Abra a pasta do jogo no seu computador, selecione **tudo o que está dentro dela**
   (`public`, `tests`, `bots.js`, `game.js`, `server.js`, `package.json`,
   `package-lock.json`, `COMO-PUBLICAR.md` e `.gitignore`) e arraste para a página do GitHub.
   - Se aparecer uma pasta `node_modules`, **não envie** essa. O Render baixa ela sozinho.
   - A pasta `public` precisa ir junto, com os 3 arquivos dentro.
   - Se o `.gitignore` não aparecer no Windows, tudo bem, ele não é obrigatório.
5. Clique em **Commit changes** e espere terminar.

## Passo 2: publicar no Render

1. Crie uma conta grátis em https://render.com. O mais fácil é clicar em
   **"Sign in with GitHub"**, usando a conta do passo 1.
2. No painel do Render, clique em **New +** → **Web Service**.
3. Escolha **Git Provider → GitHub**. Autorize o Render a ver o repositório
   `truco-do-paulo` e selecione ele.
4. Preencha:
   - **Name**: `truco-do-paulo` (vira parte do link)
   - **Language / Runtime**: `Node`
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: **Free**
5. Clique em **Deploy Web Service** e espere de 2 a 5 minutos, até aparecer **Live**.
6. O seu link fica no topo da página, algo como
   `https://truco-do-paulo.onrender.com`. **Esse é o link do jogo.**

## Passo 3: jogar

1. Abra o link, digite seu apelido e clique em **Criar sala** (1x1 ou 2x2).
2. Clique em **🔗 convidar** no topo: o link da sala é copiado.
   Mande no grupo do WhatsApp.
3. Quando todos estiverem sentados, clique em **Começar partida**.
4. Para conversar por voz, cada um clica no 🎙️ e aceita a permissão do microfone.
   Clique de novo para desligar. O 🔊 silencia as vozes dos outros só para você.

Funciona no celular (Android e iPhone) e no computador, direto no navegador.

### Jogar contra robôs

- **Sozinho**: na tela inicial, escolha 1 contra 1 ou 2 contra 2 e clique em
  **🤖 Jogar sozinho contra robôs**. A partida começa na hora.
- **Faltando gente**: no lobby, clique em **🤖 Robô** num lugar vazio, ou em
  **🤖 Completar com robôs**. Para tirar, use **Tirar robô**, ou sente no lugar dele.
- Se o seu parceiro for um robô, quem responde aos pedidos de truco e decide a
  mão de onze é você.

---

## Bom saber

- **O plano grátis "dorme"**: se ninguém usar por uns 15 minutos, o servidor desliga.
  O primeiro a abrir o link espera até 1 minuto para ele acordar. Depois fica rápido.
- **Quando o servidor dorme ou reinicia, as salas somem** (inclusive o placar de
  partidas). É só criar uma sala nova.
- **Caiu a internet ou fechou a aba?** Abra o mesmo link de novo: você volta para o
  seu lugar na mesa. A partida fica esperando.
- **Alguém não volta?** Use **Encerrar partida** para voltar ao lobby e reorganizar.

### Se alguém não conseguir ouvir ou ser ouvido

A voz vai direto entre os aparelhos. Em algumas redes (principalmente 4G/5G de
algumas operadoras e redes de empresa) essa conexão direta é bloqueada. Para
resolver, dá para adicionar um "servidor TURN" gratuito:

1. Crie uma conta grátis em https://www.metered.ca/stun-turn
   (plano free do "Open Relay").
2. No painel deles, copie o endereço TURN, o usuário e a senha.
3. No Render, abra seu serviço → **Environment** → **Add Environment Variable**
   e crie três variáveis:
   - `TURN_URL` = o endereço (ex.: `turn:global.relay.metered.ca:80`). Se vierem
     vários endereços, separe por vírgula.
   - `TURN_USER` = o usuário
   - `TURN_PASS` = a senha
4. Salve. O Render reinicia sozinho.

### Como atualizar o jogo depois

Se eu (ou alguém) mudar algum arquivo, é só enviar o arquivo novo pelo GitHub
(**Add file → Upload files** no repositório). O Render publica a nova versão
sozinho em alguns minutos.

---

## Regras usadas

- Baralho de 28 cartas: A, 2, 3, J, Q e K dos 4 naipes, mais 4♣, 7♥, 7♦ e o coringa.
  3 cartas para cada um.
- Manilhas: **4♣ (Zap) > 7♥ (Sete copas) > A♠ (Espadilha) > 7♦ (Sete ouros) >
  Coringa (Três e meio)**.
- Depois: 3 > 2 > A > K > J > Q. O naipe não desempata as comuns.
- Melhor de 3 rodadas. Se a 1ª empatar, quem ganhar a 2ª leva. Se a 1ª tiver dono
  e outra empatar, leva quem ganhou a 1ª.
- A mão vale **1**. Truco **3**, Seis **6**, Nove **9**, Doze **12**.
  Quem corre entrega o valor que estava valendo antes do pedido.
- Partida até **12 pontos**.
- **Tento de pomada e cheiro**: quem ganhar a primeira mão da partida leva 1 ponto a mais.
- **Mão de onze**: o time com 11 pontos vê as cartas do parceiro (no 2x2) e decide:
  jogar (vale 3) ou correr (o adversário ganha 1). Não vale truco nessa mão.
- **Mão de ferro**: os dois times com 11. Não vale truco.
- Da 2ª rodada em diante dá para jogar carta **coberta** (vale zero).

As cartas, a ordem das manilhas e os pontos ficam no começo do arquivo `game.js`,
caso o seu grupo jogue diferente.

## Testar no próprio computador (opcional)

Só se quiser testar antes de publicar: instale o Node.js (versão LTS) em
https://nodejs.org, abra o PowerShell dentro da pasta do jogo e rode
`npm install` e depois `npm start`. Aí abra http://localhost:3000.
