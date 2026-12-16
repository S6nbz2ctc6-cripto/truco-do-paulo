'use strict';
const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

const SUIT = { s: '♠', h: '♥', d: '♦', c: '♣' };
const SEATS = 8;

function randomId() {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
};
// apelido e identificação são os mesmos do truco
let playerId = store.get('truco.pid');
if (!playerId) { playerId = randomId(); store.set('truco.pid', playerId); }

const socket = io('/poker');
let room = null;
let wantRoom = null;
let unread = 0;
let clockOffset = 0;
let raiseTo = null;
let raiseSeq = null;

// ---------- utilidades ----------
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add('hidden'), ms);
}
function send(event, data = {}) {
  return new Promise((resolve) => {
    socket.emit(event, data, (res) => {
      if (res && !res.ok && res.error) toast(res.error);
      resolve(res || {});
    });
  });
}
function cardEl(id, cls = '') {
  const c = el('div', 'card ' + cls);
  if (!id) { c.classList.add('back'); return c; }
  const r = id[0] === 'T' ? '10' : id[0], s = id[1];
  if (s === 'h' || s === 'd') c.classList.add('redsuit');
  const corner = el('div', 'corner');
  corner.append(document.createTextNode(r), el('span', '', SUIT[s]));
  const br = corner.cloneNode(true);
  br.classList.add('br');
  c.append(corner, br, el('div', 'pip', SUIT[s]));
  c.title = r + SUIT[s];
  return c;
}
const fmt = (n) => Number(n).toLocaleString('pt-BR');
const playerByPub = (pub) => room?.players.find((p) => p.pub === pub);
const playerAtSeat = (seat) => playerByPub(room?.seats[seat]);
const nameAt = (seat) => playerAtSeat(seat)?.name || `Lugar ${seat + 1}`;
const gp = (seat) => room?.game?.players.find((p) => p.seat === seat);
const inGame = () => room && room.game && room.mySeat !== null && !!gp(room.mySeat);

// ---------- tela inicial ----------
const params = new URLSearchParams(location.search);
const inviteCode = (params.get('sala') || '').toUpperCase().slice(0, 4);
$('#nick').value = store.get('truco.nick') || '';
if (inviteCode) {
  $('#inviteBox').classList.remove('hidden');
  $('#inviteCode').textContent = inviteCode;
  $('#joinCode').value = inviteCode;
}
const lastRoom = store.get('poker.room');
if (lastRoom && store.get('truco.nick') && (!inviteCode || inviteCode === lastRoom)) wantRoom = lastRoom;

function getNick() {
  const n = $('#nick').value.trim();
  if (!n) { $('#homeErr').textContent = 'Digite seu apelido primeiro.'; $('#nick').focus(); return null; }
  store.set('truco.nick', n);
  $('#homeErr').textContent = '';
  return n;
}
$('#btnCreate').onclick = () => {
  const name = getNick(); if (!name) return;
  socket.emit('create', { name, playerId }, (res) => {
    if (!res.ok) { $('#homeErr').textContent = res.error; return; }
    enterRoom(res.code);
  });
};
$('#btnSolo').onclick = () => {
  const name = getNick(); if (!name) return;
  const bots = Number($('#soloCount').value) || 5;
  socket.emit('create', { name, playerId }, async (res) => {
    if (!res.ok) { $('#homeErr').textContent = res.error; return; }
    enterRoom(res.code);
    await send('fillBots', { total: bots + 1 });
    await send('start');
  });
};
function joinByCode(code) {
  const name = getNick(); if (!name) return;
  code = code.trim().toUpperCase();
  if (code.length !== 4) { $('#homeErr').textContent = 'O código tem 4 letras.'; return; }
  socket.emit('join', { name, playerId, code }, (res) => {
    if (!res.ok) { $('#homeErr').textContent = res.error; return; }
    enterRoom(res.code);
  });
}
$('#btnJoin').onclick = () => joinByCode($('#joinCode').value);
$('#btnJoinInvite').onclick = () => joinByCode(inviteCode);
$('#joinCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinByCode($('#joinCode').value); });

function enterRoom(code) {
  wantRoom = code;
  store.set('poker.room', code);
  history.replaceState(null, '', '?sala=' + code);
  $('#home').classList.add('hidden');
  $('#room').classList.remove('hidden');
  unlockAudio();
}
function goHome(msg) {
  wantRoom = null;
  room = null;
  store.set('poker.room', null);
  voice.stopMic(false);
  voice.closeAll();
  history.replaceState(null, '', location.pathname);
  $('#room').classList.add('hidden');
  $('#home').classList.remove('hidden');
  $('#inviteBox').classList.add('hidden');
  $('#homeErr').textContent = msg || '';
}

socket.on('connect', () => {
  if (!wantRoom) return;
  const name = store.get('truco.nick') || $('#nick').value.trim();
  socket.emit('join', { name, playerId, code: wantRoom }, (res) => {
    if (res.ok) {
      enterRoom(res.code);
      if (voice.wantMic) voice.startMic();
    } else goHome(res.error);
  });
});
socket.on('disconnect', () => { if (wantRoom) toast('Conexão perdida. Reconectando...', 4000); voice.closeAll(); });
socket.on('kicked', (msg) => goHome(msg));

// ---------- barra superior ----------
$('#btnLeave').onclick = () => {
  if (room?.phase === 'playing' && inGame() && !gp(room.mySeat).out && !confirm('Sair no meio do torneio? Enquanto você estiver fora, o jogo dá mesa ou desiste por você.')) return;
  socket.emit('leave', {}, () => {});
  goHome();
};
$('#btnCopy').onclick = async () => {
  const link = `${location.origin}/poker?sala=${room?.code || wantRoom}`;
  try { await navigator.clipboard.writeText(link); toast('Link copiado! Mande para os amigos.'); }
  catch { prompt('Copie o link:', link); }
};
$('#btnMic').onclick = () => (voice.micOn ? voice.stopMic(true) : voice.startMic());
$('#btnSpeaker').onclick = () => voice.setDeaf(!voice.deaf);
$('#btnChatToggle').onclick = () => toggleChat(true);
$('#btnChatClose').onclick = () => toggleChat(false);
function toggleChat(open) {
  $('#chatPanel').classList.toggle('open', open);
  if (open) { unread = 0; updateUnread(); setTimeout(() => $('#chatInput').focus(), 200); }
}
function chatVisible() {
  return getComputedStyle($('#btnChatToggle')).display === 'none' || $('#chatPanel').classList.contains('open');
}
function updateUnread() {
  const b = $('#unread');
  b.textContent = unread;
  b.classList.toggle('hidden', unread === 0);
}

// ---------- chat ----------
function addMsg(m) {
  const box = $('#messages');
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  const d = el('div', 'msg' + (m.system ? ' system' : ''));
  if (m.system) d.textContent = m.text;
  else d.append(el('span', 'who pk', m.name + ':'), document.createTextNode(m.text));
  box.append(d);
  while (box.children.length > 150) box.firstChild.remove();
  if (atBottom || m.pub === room?.myPub) box.scrollTop = box.scrollHeight;
  if (!m.system && !chatVisible()) { unread++; updateUnread(); }
}
socket.on('chatHistory', (list) => { $('#messages').innerHTML = ''; list.forEach(addMsg); $('#messages').scrollTop = 1e9; unread = 0; updateUnread(); });
socket.on('chat', addMsg);
$('#chatForm').onsubmit = (e) => {
  e.preventDefault();
  const text = $('#chatInput').value.trim();
  if (!text) return;
  send('chat', { text });
  $('#chatInput').value = '';
};

socket.on('shout', ({ text, seat }) => {
  const s = $('#shout');
  s.innerHTML = '';
  s.append(document.createTextNode(text));
  if (seat !== null && seat !== undefined && room) s.append(el('small', '', nameAt(seat)));
  s.classList.remove('hidden');
  s.style.animation = 'none'; void s.offsetWidth; s.style.animation = '';
  clearTimeout(s.timer);
  s.timer = setTimeout(() => s.classList.add('hidden'), 1700);
  if (navigator.vibrate && /ALL-IN|CAMPE/.test(text)) navigator.vibrate(120);
});

// ---------- estado da sala ----------
socket.on('room', (r) => {
  room = r;
  clockOffset = r.now - Date.now();
  render();
  voice.sync();
});

function render() {
  if (!room) return;
  $('#roomCode').textContent = room.code;
  renderScore();
  $('#btnMic').classList.toggle('on', voice.micOn);
  $('#btnMic').classList.toggle('off', !voice.micOn);
  $('#btnMic').title = voice.micOn ? 'Microfone LIGADO (clique para desligar)' : 'Microfone desligado (clique para ligar)';
  $('#btnSpeaker').textContent = voice.deaf ? '🔇' : '🔊';
  const lobby = room.phase === 'lobby';
  $('#lobby').classList.toggle('hidden', !lobby);
  $('#table').classList.toggle('hidden', lobby);
  if (lobby) renderLobby(); else renderTable();
}

function renderScore() {
  const sb = $('#scoreboard');
  sb.innerHTML = '';
  const g = room.game;
  if (g && room.phase !== 'lobby') {
    const b = el('div', 'sb-team pk-blinds');
    b.append(el('span', '', 'Blinds'), el('span', 'pts', `${fmt(g.sb)}/${fmt(g.bb)}`));
    b.title = g.nextBlinds ? `Sobem para ${g.nextBlinds[0]}/${g.nextBlinds[1]} em ${g.nextLevelIn} mão(s)` : '';
    sb.append(b);
    const h = el('div', 'sb-games');
    h.append(el('div', '', 'mão'), el('div', '', String(g.handNumber)));
    sb.append(h);
    if (inGame()) {
      const m = el('div', 'sb-team pk-chips');
      m.append(el('span', '', 'Suas fichas'), el('span', 'pts', fmt(gp(room.mySeat).chips)));
      sb.append(m);
    }
  } else if (room.wins.length) {
    const w = room.wins[0];
    const b = el('div', 'sb-team pk-blinds');
    b.append(el('span', '', '🏆 ' + w.name), el('span', 'pts', String(w.wins)));
    b.title = 'Quem ganhou mais torneios nesta mesa';
    sb.append(b);
  }
}

function micIcon(p) { return p && p.mic ? ' 🎙️' : ''; }

function renderWins(box) {
  box.innerHTML = '';
  if (!room.wins.length) return;
  box.append(el('div', 'wins-title', '🏆 Torneios ganhos nesta mesa'));
  for (const w of room.wins) {
    const row = el('div', 'wins-row');
    row.append(el('span', '', w.name), el('b', '', String(w.wins)));
    box.append(row);
  }
}

function renderLobby() {
  const seats = $('#seats');
  seats.innerHTML = '';
  for (let s = 0; s < SEATS; s++) {
    const p = playerAtSeat(s);
    const box = el('div', 'seat' + (p ? ' filled' : ''));
    box.append(el('div', 'team-name', `Lugar ${s + 1}`));
    if (p) {
      box.append(el('div', 'pname', p.name + micIcon(p) + (p.connected ? '' : ' (offline)')));
      if (p.pub === room.myPub) {
        const b = el('button', 'btn', 'Levantar');
        b.onclick = () => send('stand');
        box.append(b);
      } else if (p.bot) {
        const row = el('div', 'seat-btns');
        const out = el('button', 'btn', 'Tirar robô');
        out.onclick = () => send('removeBot', { seat: s });
        const take = el('button', 'btn', room.mySeat === null ? 'Sentar aqui' : 'Trocar');
        take.onclick = () => send('sit', { seat: s });
        row.append(out, take);
        box.append(row);
      }
    } else {
      const row = el('div', 'seat-btns');
      const b = el('button', 'btn', room.mySeat === null ? 'Sentar aqui' : 'Trocar');
      b.onclick = () => send('sit', { seat: s });
      const r = el('button', 'btn', '🤖 Robô');
      r.onclick = () => send('addBot', { seat: s });
      row.append(b, r);
      box.append(row);
    }
    seats.append(box);
  }
  const seated = room.seats.filter(Boolean).length;
  $('#btnFillBots').classList.toggle('hidden', seated === SEATS);
  $('#btnFillBots').onclick = () => send('fillBots', { total: Math.max(seated + 1, 6) });
  $('#btnFillBots').textContent = seated >= 6 ? '🤖 Pôr mais um robô' : '🤖 Completar com robôs (até 6)';
  const watchers = room.players.filter((p) => p.seat === null && p.connected);
  $('#watchers').textContent = watchers.length ? 'Assistindo: ' + watchers.map((p) => p.name + micIcon(p)).join(', ') : '';
  $('#btnStart').disabled = seated < 2;
  $('#btnStart').onclick = () => send('start');
  $('#lobbyHint').textContent = seated < 2
    ? 'Precisa de pelo menos 2 jogadores. Clique em "🔗 convidar" lá em cima e mande o link no grupo, ou chame robôs.'
    : `${seated} jogadores na mesa. Pode começar! (cabem até 8)`;
  renderWins($('#winsBox'));
}

// ---------- mesa ----------
function seatPos(i, k) {
  // i = posição relativa (0 = eu, embaixo); sentido horário
  const ang = (90 + (i * 360) / k) * Math.PI / 180;
  return { cos: Math.cos(ang), sin: Math.sin(ang) };
}

function renderTable() {
  const g = room.game;
  if (!g) return;
  const me = inGame() ? room.mySeat : null;
  const order = g.order;
  const k = order.length;
  const baseIdx = me !== null ? order.indexOf(me) : 0;
  const ring = $('#ring');
  ring.innerHTML = '';
  const won = g.result?.won || {};
  const shown = g.result?.shown || {};

  const narrow = $('#felt').clientWidth < 520;
  order.forEach((s, idx) => {
    const i = (idx - baseIdx + k) % k;
    const { cos, sin } = seatPos(i, k);
    const p = gp(s);
    const pl = playerAtSeat(s);
    const box = el('div', 'pk-seat' + (g.turn === s && g.phase === 'betting' ? ' turn' : '') + (p.folded ? ' folded' : '') + (p.out ? ' out' : '') + (won[s] ? ' winner' : '') + (s === me ? ' me' : ''));
    box.style.left = `${50 + 41 * cos}%`;
    box.style.top = `${50 + 39 * sin}%`;
    const name = el('div', 'pk-name', (pl?.name || `Lugar ${s + 1}`) + (pl && !pl.connected ? ' (offline)' : ''));
    if (pl?.mic) name.append(el('span', 'mic-ico', ' 🎙️'));
    box.append(name);
    box.append(el('div', 'pk-chips-line', p.out ? 'Fora' : `${fmt(p.chips)} fichas`));
    // cartas
    if (p.cardCount && !p.out && (!p.folded || s === me)) {
      const cards = el('div', 'pk-cards' + (s === me ? ' mine' : '') + (p.folded ? ' folded' : ''));
      for (let c = 0; c < p.cardCount; c++) cards.append(cardEl(p.cards ? p.cards[c] : null, 'mini'));
      box.append(cards);
    }
    let label = null;
    if (won[s]) label = `+${fmt(won[s])}` + (shown[s] ? ` · ${shown[s].hand}` : '');
    else if (shown[s]) label = shown[s].hand;
    else if (p.last) label = p.last;
    if (label) box.append(el('div', 'pk-last' + (won[s] ? ' win' : ''), label));
    if (g.turn === s && g.phase === 'betting' && room.turnDeadline) {
      const bar = el('div', 'timer-bar');
      bar.append(el('div', 'timer-fill'));
      box.append(bar);
    }
    ring.append(box);
    // ficha do dealer e apostas
    if (g.dealer === s) {
      const d = el('div', 'pk-dealer', 'D');
      const a2 = Math.atan2(sin, cos) + 0.42;
      d.style.left = `${50 + 29 * Math.cos(a2)}%`;
      d.style.top = `${50 + (s === me ? 16 : 26) * Math.sin(a2)}%`;
      ring.append(d);
    }
    if (p.bet > 0) {
      const b = el('div', 'pk-bet', fmt(p.bet));
      b.style.left = `${50 + (narrow ? 19 : 25) * cos}%`;
      b.style.top = `${50 + (s === me ? 13 : 23) * sin}%`;
      ring.append(b);
    }
  });

  // centro
  const pot = $('#potInfo');
  const betsNow = g.players.reduce((a, p) => a + p.bet, 0);
  pot.textContent = g.pot ? `Pote: ${fmt(g.pot)}` + (betsNow && g.pot !== betsNow ? '' : '') : '';
  const board = $('#board');
  board.innerHTML = '';
  for (let i = 0; i < 5; i++) board.append(g.board[i] ? cardEl(g.board[i], 'small') : el('div', 'card small slot-empty'));
  $('#streetInfo').textContent = g.phase === 'done' ? '' : g.streetName;

  // status e ações
  const status = $('#status');
  const actions = $('#actions');
  actions.innerHTML = '';
  status.classList.remove('mine');
  const btn = (label, cls, fn) => { const b = el('button', 'btn ' + cls, label); b.onclick = fn; actions.append(b); return b; };
  const mine = g.me;
  $('#raiseBox').classList.add('hidden');

  if (room.phase === 'gameover' || g.over) {
    status.textContent = `🏆 ${nameAt(g.winner)} é o campeão!`;
    btn('Novo torneio', 'primary big', () => send('start'));
    btn('Voltar ao lobby', '', () => send('toLobby'));
  } else if (g.phase === 'done') {
    const r = g.result;
    if (!r.showdown) status.textContent = `${nameAt(r.pots[0].winners[0])} levou ${fmt(r.pots[0].amount)}. Próxima mão já vem...`;
    else {
      const main = r.pots.filter((p) => !p.single);
      status.textContent = main.map((p) => p.winners.length > 1
        ? `${p.winners.map(nameAt).join(' e ')} dividiram ${fmt(p.amount)} (${p.hand})`
        : `${nameAt(p.winners[0])} ganhou ${fmt(p.amount)} com ${p.hand}`).join(' · ') || 'Fim da mão.';
    }
  } else if (g.phase === 'runout') {
    status.textContent = 'Todo mundo all-in! Abrindo a mesa...';
  } else if (mine) {
    status.classList.add('mine');
    status.innerHTML = '';
    status.append(document.createTextNode(mine.canCheck ? 'Sua vez! ' : `Sua vez! Para continuar, pague ${fmt(mine.toCall)}. `), el('span', 'countdown', ''));
    if (!mine.canCheck) btn('Desistir', 'danger', () => send('act', { type: 'fold' }));
    if (mine.canCheck) btn('Mesa', '', () => send('act', { type: 'check' }));
    else btn(mine.toCall >= gp(me).chips ? `All-in ${fmt(mine.toCall)}` : `Pagar ${fmt(mine.toCall)}`, 'primary', () => send('act', { type: 'call' }));
    if (mine.canRaise) renderRaise(g, mine, btn);
  } else {
    status.innerHTML = '';
    const who = g.turn !== null ? `Vez de ${nameAt(g.turn)} ` : '';
    status.append(document.createTextNode(who), el('span', 'countdown', ''));
    if (me !== null && gp(me).out) status.prepend(document.createTextNode('Você ficou sem fichas, agora é só assistir. '));
  }
  const endRow = $('#endRow');
  endRow.innerHTML = '';
  if (room.phase === 'playing') {
    const e = el('button', 'btn small-end', 'Encerrar torneio');
    e.onclick = () => { if (confirm('Encerrar o torneio para todos e voltar ao lobby?')) send('toLobby'); };
    endRow.append(e);
  }

  // minha mão
  $('#myHandName').textContent = '';
  if (me === null) $('#myHandName').textContent = room.mySeat !== null ? 'Você entra no próximo torneio.' : 'Você está assistindo.';
  else {
    const p = gp(me);
    if (p.folded && !p.out) $('#myHandName').textContent = 'Você desistiu desta mão.';
    else if (p.handName) $('#myHandName').textContent = 'Você tem: ' + p.handName;
  }
  tick();
}

function renderRaise(g, mine, btn) {
  if (raiseSeq !== g.seq) { raiseSeq = g.seq; raiseTo = mine.minRaiseTo; }
  const min = mine.minRaiseTo, max = mine.maxRaiseTo;
  raiseTo = Math.max(min, Math.min(max, raiseTo));
  const verb = mine.isBet ? 'Apostar' : 'Aumentar para';
  const label = () => (raiseTo >= max ? `All-in ${fmt(max)}` : `${verb} ${fmt(raiseTo)}`);
  const rb = btn(label(), 'shout-btn', () => send('act', raiseTo >= max ? { type: 'allin' } : { type: 'raise', amount: raiseTo }));
  const box = $('#raiseBox');
  box.classList.remove('hidden');
  const range = $('#raiseRange'), num = $('#raiseNum');
  range.min = num.min = min; range.max = num.max = max;
  const step = Math.max(1, Math.round(g.bb / 2));
  range.step = step;
  const set = (v) => {
    raiseTo = Math.max(min, Math.min(max, Math.round(Number(v) || min)));
    range.value = raiseTo; num.value = raiseTo; rb.textContent = label();
  };
  set(raiseTo);
  range.oninput = () => set(range.value);
  num.onchange = () => set(num.value);
  const quick = $('#raiseQuick');
  quick.innerHTML = '';
  const potBase = g.pot + mine.toCall;
  const opts = [['Mínimo', min], ['½ pote', g.currentBet + potBase / 2], ['Pote', g.currentBet + potBase], ['All-in', max]];
  for (const [t, v] of opts) {
    const b = el('button', 'btn chip-btn', t);
    b.onclick = () => set(v);
    quick.append(b);
  }
}

// relógio da jogada
function tick() {
  if (!room || !room.turnDeadline || room.game?.phase !== 'betting') return;
  const left = Math.max(0, room.turnDeadline - (Date.now() + clockOffset));
  const sec = Math.ceil(left / 1000);
  document.querySelectorAll('.countdown').forEach((e) => { e.textContent = sec <= 20 ? `(${sec}s)` : ''; });
  document.querySelectorAll('.timer-fill').forEach((e) => { e.style.width = `${Math.min(100, (left / 45000) * 100)}%`; e.classList.toggle('low', sec <= 10); });
}
setInterval(tick, 500);

// ---------- Voz (WebRTC) ----------
let iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
fetch('/config').then((r) => r.json()).then((c) => { if (c.iceServers) iceServers = c.iceServers; }).catch(() => {});

function unlockAudio() {
  document.querySelectorAll('#audios audio').forEach((a) => a.play().catch(() => {}));
}
$('#btnUnlockAudio').onclick = () => { unlockAudio(); $('#btnUnlockAudio').classList.add('hidden'); };

const voice = {
  stream: null,
  micOn: false,
  wantMic: false,
  deaf: false,
  out: new Map(),
  in: new Map(),
  queue: Promise.resolve(),

  async startMic() {
    if (!navigator.mediaDevices?.getUserMedia) { toast('Este navegador não permite microfone (precisa de https).'); return; }
    try {
      if (!this.stream) {
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      }
      this.micOn = true;
      this.wantMic = true;
      send('mic', { on: true });
      this.sync();
      render();
    } catch (e) {
      toast('Não consegui acessar o microfone. Verifique a permissão do navegador.', 4000);
    }
  },
  stopMic(notify) {
    this.wantMic = false;
    this.micOn = false;
    if (this.stream) { this.stream.getTracks().forEach((t) => t.stop()); this.stream = null; }
    for (const [sid, pc] of this.out) { pc.close(); socket.emit('signal', { to: sid, data: { kind: 'bye' } }); }
    this.out.clear();
    if (notify) send('mic', { on: false });
    render();
  },
  setDeaf(v) {
    this.deaf = v;
    document.querySelectorAll('#audios audio').forEach((a) => { a.muted = v; });
    toast(v ? 'Vozes silenciadas.' : 'Vozes ativadas.');
    render();
  },
  closeAll() {
    for (const pc of this.out.values()) pc.close();
    for (const sid of [...this.in.keys()]) this.closeIn(sid);
    this.out.clear();
  },
  closeIn(sid) {
    this.in.get(sid)?.close();
    this.in.delete(sid);
    document.getElementById('a-' + sid)?.remove();
  },
  sync() {
    if (!room || !socket.connected) return;
    const others = new Set(room.players.filter((p) => p.connected && p.sid && p.sid !== socket.id).map((p) => p.sid));
    for (const sid of [...this.in.keys()]) if (!others.has(sid)) this.closeIn(sid);
    if (!this.micOn || !this.stream) return;
    for (const [sid, pc] of this.out) if (!others.has(sid)) { pc.close(); this.out.delete(sid); }
    for (const sid of others) if (!this.out.has(sid)) this.createOut(sid);
  },
  async createOut(sid) {
    const pc = new RTCPeerConnection({ iceServers });
    this.out.set(sid, pc);
    this.stream.getTracks().forEach((t) => pc.addTrack(t, this.stream));
    pc.onicecandidate = (e) => e.candidate && socket.emit('signal', { to: sid, data: { kind: 'cand', dir: 'toRecv', c: e.candidate } });
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' && this.out.get(sid) === pc) {
        pc.close(); this.out.delete(sid);
        setTimeout(() => this.sync(), 3000);
      }
    };
    try {
      await pc.setLocalDescription(await pc.createOffer());
      socket.emit('signal', { to: sid, data: { kind: 'offer', sdp: pc.localDescription } });
    } catch (e) { console.warn(e); }
  },
  async handle(from, data) {
    if (data.kind === 'offer') {
      this.closeIn(from);
      const pc = new RTCPeerConnection({ iceServers });
      this.in.set(from, pc);
      pc.onicecandidate = (e) => e.candidate && socket.emit('signal', { to: from, data: { kind: 'cand', dir: 'toSend', c: e.candidate } });
      pc.ontrack = (e) => {
        let a = document.getElementById('a-' + from);
        if (!a) { a = document.createElement('audio'); a.id = 'a-' + from; a.autoplay = true; a.setAttribute('playsinline', ''); $('#audios').append(a); }
        a.srcObject = e.streams[0];
        a.muted = this.deaf;
        a.play().catch(() => $('#btnUnlockAudio').classList.remove('hidden'));
      };
      await pc.setRemoteDescription(data.sdp);
      await pc.setLocalDescription(await pc.createAnswer());
      socket.emit('signal', { to: from, data: { kind: 'answer', sdp: pc.localDescription } });
    } else if (data.kind === 'answer') {
      const pc = this.out.get(from);
      if (pc && pc.signalingState === 'have-local-offer') await pc.setRemoteDescription(data.sdp);
    } else if (data.kind === 'cand') {
      const pc = data.dir === 'toRecv' ? this.in.get(from) : this.out.get(from);
      if (pc && pc.remoteDescription) await pc.addIceCandidate(data.c).catch(() => {});
    } else if (data.kind === 'bye') {
      this.closeIn(from);
    }
  },
};
socket.on('signal', ({ from, data }) => {
  voice.queue = voice.queue.then(() => voice.handle(from, data)).catch((e) => console.warn(e));
});
