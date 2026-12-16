'use strict';
const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

const SUIT = { o: '♦', e: '♠', c: '♥', p: '♣' };
const MANILHA = { '4p': 'Zap', '7c': 'Sete copas', 'Ae': 'Espadilha', '7o': 'Sete ouros', 'JK': 'Três e meio' };

function randomId() {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}
const store = {
  get: (k) => { try { return localStorage.getItem('truco.' + k); } catch { return null; } },
  set: (k, v) => { try { v === null ? localStorage.removeItem('truco.' + k) : localStorage.setItem('truco.' + k, v); } catch {} },
};
let playerId = store.get('pid');
if (!playerId) { playerId = randomId(); store.set('pid', playerId); }

const socket = io();
let room = null;
let wantRoom = null;     // sala em que queremos estar (para reconectar)
let createMode = 4;
let covering = false;
let unread = 0;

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
  if (id === 'JK') {
    c.classList.add('joker');
    const corner = el('div', 'corner');
    corner.append(document.createTextNode('3½'), el('span', '', '★'));
    const br = corner.cloneNode(true);
    br.classList.add('br');
    c.append(corner, br, el('div', 'pip', '★'), el('div', 'mtag', MANILHA[id]));
    c.title = 'Coringa — três e meio (manilha)';
    return c;
  }
  const r = id[0], s = id[1];
  if (s === 'o' || s === 'c') c.classList.add('redsuit');
  const corner = el('div', 'corner');
  corner.append(document.createTextNode(r), el('span', '', SUIT[s]));
  const br = corner.cloneNode(true);
  br.classList.add('br');
  c.append(corner, br, el('div', 'pip', SUIT[s]));
  if (MANILHA[id]) c.append(el('div', 'mtag', MANILHA[id]));
  c.title = MANILHA[id] ? `${r}${SUIT[s]} — manilha (${MANILHA[id]})` : `${r}${SUIT[s]}`;
  return c;
}
const playerByPub = (pub) => room?.players.find((p) => p.pub === pub);
const playerAtSeat = (seat) => playerByPub(room?.seats[seat]);
const nameAt = (seat) => playerAtSeat(seat)?.name || `Jogador ${seat + 1}`;
const myTeam = () => (room && room.mySeat !== null ? room.mySeat % 2 : null);
function teamName(t) {
  const mt = myTeam();
  if (mt === null) return `Time ${t + 1}`;
  return t === mt ? 'Nós' : 'Eles';
}
function teamMembers(t) {
  const n = [];
  for (let s = t; s < room.mode; s += 2) n.push(nameAt(s));
  return n.join(' & ');
}

// ---------- tela inicial ----------
const params = new URLSearchParams(location.search);
const inviteCode = (params.get('sala') || '').toUpperCase().slice(0, 4);
$('#nick').value = store.get('nick') || '';
if (inviteCode) {
  $('#inviteBox').classList.remove('hidden');
  $('#inviteCode').textContent = inviteCode;
  $('#joinCode').value = inviteCode;
}
const lastRoom = store.get('room');
if (lastRoom && store.get('nick') && (!inviteCode || inviteCode === lastRoom)) {
  wantRoom = lastRoom; // tenta voltar automaticamente
}

document.querySelectorAll('#createMode button').forEach((b) => {
  b.onclick = () => {
    createMode = Number(b.dataset.mode);
    document.querySelectorAll('#createMode button').forEach((x) => x.classList.toggle('on', x === b));
  };
});

function getNick() {
  const n = $('#nick').value.trim();
  if (!n) { $('#homeErr').textContent = 'Digite seu apelido primeiro.'; $('#nick').focus(); return null; }
  store.set('nick', n);
  $('#homeErr').textContent = '';
  return n;
}
$('#btnCreate').onclick = () => {
  const name = getNick(); if (!name) return;
  socket.emit('create', { name, playerId, mode: createMode }, (res) => {
    if (!res.ok) { $('#homeErr').textContent = res.error; return; }
    enterRoom(res.code);
  });
};
// Jogar sozinho: cria a sala, completa com robôs e já começa
$('#btnSolo').onclick = () => {
  const name = getNick(); if (!name) return;
  socket.emit('create', { name, playerId, mode: createMode }, async (res) => {
    if (!res.ok) { $('#homeErr').textContent = res.error; return; }
    enterRoom(res.code);
    await send('fillBots');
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
  store.set('room', code);
  history.replaceState(null, '', '?sala=' + code);
  $('#home').classList.add('hidden');
  $('#room').classList.remove('hidden');
  unlockAudio();
}
function goHome(msg) {
  wantRoom = null;
  room = null;
  store.set('room', null);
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
  const name = store.get('nick') || $('#nick').value.trim();
  socket.emit('join', { name, playerId, code: wantRoom }, (res) => {
    if (res.ok) {
      enterRoom(res.code);
      if (voice.wantMic) voice.startMic(); // religa o microfone após reconectar
    } else goHome(res.error);
  });
});
socket.on('disconnect', () => { if (wantRoom) toast('Conexão perdida. Reconectando...', 4000); voice.closeAll(); });
socket.on('kicked', (msg) => goHome(msg));

// ---------- barra superior ----------
$('#btnLeave').onclick = () => {
  if (room?.phase === 'playing' && room.mySeat !== null && !confirm('Sair no meio da partida? Seu lugar fica guardado se você voltar.')) return;
  socket.emit('leave', {}, () => {});
  goHome();
};
$('#btnCopy').onclick = async () => {
  const link = `${location.origin}/?sala=${room?.code || wantRoom}`;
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
  else {
    const who = el('span', 'who' + (m.seat !== null && m.seat !== undefined ? ' t' + (m.seat % 2) : ''), m.name + ':');
    d.append(who, document.createTextNode(m.text));
  }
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
  if (navigator.vibrate && /TRUCO|SEIS|NOVE|DOZE/.test(text)) navigator.vibrate(120);
});

// ---------- estado da sala ----------
socket.on('room', (r) => {
  room = r;
  render();
  voice.sync();
});

function render() {
  if (!room) return;
  $('#roomCode').textContent = room.code;
  renderScore();
  $('#btnMic').classList.toggle('on', voice.micOn);
  $('#btnMic').textContent = voice.micOn ? '🎙️' : '🎙️';
  $('#btnMic').title = voice.micOn ? 'Microfone LIGADO (clique para desligar)' : 'Microfone desligado (clique para ligar)';
  $('#btnMic').classList.toggle('off', !voice.micOn);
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
  for (const t of [0, 1]) {
    const box = el('div', 'sb-team t' + t);
    box.title = teamMembers(t);
    box.append(el('span', '', teamName(t)), el('span', 'pts', g ? Math.min(g.score[t], 12) : '–'));
    sb.append(box);
    if (t === 0) {
      const mid = el('div', 'sb-games');
      mid.innerHTML = '';
      mid.append(el('div', '', 'partidas'), el('div', '', `${room.games[0]} × ${room.games[1]}`));
      sb.append(mid);
    }
  }
}

function micIcon(p) { return p && p.mic ? ' 🎙️' : ''; }

function renderLobby() {
  document.querySelectorAll('#lobbyMode button').forEach((b) => {
    b.classList.toggle('on', Number(b.dataset.mode) === room.mode);
    b.onclick = () => send('setMode', { mode: Number(b.dataset.mode) });
  });
  const seats = $('#seats');
  seats.innerHTML = '';
  // Ordem visual: Time 1 numa coluna, Time 2 na outra
  const order = room.mode === 4 ? [0, 1, 2, 3] : [0, 1];
  for (const s of order) {
    const t = s % 2;
    const p = playerAtSeat(s);
    const box = el('div', `seat t${t}` + (p ? ' filled' : ''));
    box.append(el('div', 'team-name', `Time ${t + 1}`));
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
        row.append(out);
        const take = el('button', 'btn', room.mySeat === null ? 'Sentar aqui' : 'Trocar para cá');
        take.title = 'Você senta no lugar do robô';
        take.onclick = () => send('sit', { seat: s });
        row.append(take);
        box.append(row);
      }
    } else {
      const row = el('div', 'seat-btns');
      const b = el('button', 'btn', room.mySeat === null ? 'Sentar aqui' : 'Trocar para cá');
      b.onclick = () => send('sit', { seat: s });
      const r = el('button', 'btn', '🤖 Robô');
      r.title = 'Coloca um jogador-robô neste lugar';
      r.onclick = () => send('addBot', { seat: s });
      row.append(b, r);
      box.append(row);
    }
    seats.append(box);
  }
  const missingSeats = room.seats.filter((x) => !x).length;
  $('#btnFillBots').classList.toggle('hidden', missingSeats === 0);
  $('#btnFillBots').onclick = () => send('fillBots');
  const watchers = room.players.filter((p) => p.seat === null && p.connected);
  $('#watchers').textContent = watchers.length ? 'Assistindo: ' + watchers.map((p) => p.name + micIcon(p)).join(', ') : '';
  const missing = room.seats.filter((x) => !x).length;
  $('#btnStart').disabled = missing > 0;
  $('#btnStart').onclick = () => send('start');
  $('#lobbyHint').textContent = missing > 0
    ? `${missing > 1 ? 'Faltam' : 'Falta'} ${missing} jogador${missing > 1 ? 'es' : ''}. Clique em "🔗 convidar" lá em cima e mande o link no grupo, ou complete com robôs.`
    : (room.mode === 4 ? 'Parceiros ficam um de frente pro outro. ' : '') + 'Tudo pronto!';
}

function positionsFor(n) {
  return n === 2 ? ['bottom', 'top'] : ['bottom', 'right', 'top', 'left'];
}

function renderTable() {
  const g = room.game;
  if (!g) return;
  const n = g.n;
  const base = room.mySeat ?? 0;
  const posNames = positionsFor(n);
  const relPos = (seat) => posNames[(seat - base + n) % n];
  const mt = myTeam();
  const mySeat = room.mySeat;

  // Jogadores ao redor
  for (const p of ['top', 'left', 'right']) $('#pos-' + p).innerHTML = '';
  for (let s = 0; s < n; s++) {
    const pos = relPos(s);
    const pl = playerAtSeat(s);
    const tag = el('div', `tag t${s % 2}` + (isTurn(g, s) ? ' turn' : '') + (pl && !pl.connected ? ' offline' : ''));
    if (g.dealer === s) tag.append(el('span', 'dealer', 'D'));
    tag.append(document.createTextNode((pl?.name || `Jogador ${s + 1}`) + (pl && !pl.connected ? ' (offline)' : '')));
    if (pl?.mic) tag.append(el('span', 'mic-ico', '🎙️'));
    tag.title = (g.dealer === s ? 'Embaralhou esta mão. ' : '') + (s % 2 === mt ? 'Seu time' : 'Time adversário');
    if (pos === 'bottom') {
      const mine = $('#myTag');
      mine.innerHTML = '';
      mine.append(tag);
      continue;
    }
    const box = $('#pos-' + pos);
    // mão de onze: mostra as cartas do parceiro
    if (g.partnerHand && mySeat !== null && s === (mySeat + 2) % 4) {
      const ph = el('div', 'partner-hand');
      g.partnerHand.forEach((c) => ph.append(cardEl(c)));
      box.append(tag, ph);
    } else {
      const backs = el('div', 'backs');
      for (let i = 0; i < g.handCounts[s]; i++) backs.append(cardEl(null, 'mini'));
      box.append(tag, backs);
    }
  }

  // Centro: cartas da rodada atual (ou a última rodada fechada)
  const pile = $('#pile');
  pile.innerHTML = '';
  let plays = g.plays;
  let past = null;
  if (!plays.length && g.tricks.length) { past = g.tricks[g.tricks.length - 1]; plays = past.plays; }
  pile.classList.toggle('past', !!past);
  for (const pl of plays) {
    const slot = el('div', 'slot ' + relPos(pl.seat));
    if (past && past.winnerTeam !== null && pl.seat % 2 === past.winnerTeam && pl.seat === past.winnerSeat) slot.classList.add('win');
    slot.append(cardEl(pl.covered ? null : pl.card, 'small'));
    pile.append(slot);
  }

  // Info: valor e rodadas
  const info = $('#trickInfo');
  info.innerHTML = '';
  const chip = el('span', 'value-chip' + (g.value > 1 ? ' hot' : ''), `Vale ${g.value}${g.pomada ? ` +${g.pomada}` : ''}`);
  if (g.pomada) chip.title = `Primeira mão: quem ganhar leva +${g.pomada} de pomada e cheiro`;
  const dots = el('div', 'dots');
  for (let i = 0; i < 3; i++) {
    const t = g.tricks[i];
    const d = el('span', 'dot' + (t ? (t.winnerTeam === null ? ' tie' : ' t' + t.winnerTeam) : ''));
    d.title = t ? (t.winnerTeam === null ? `${i + 1}ª rodada: empate` : `${i + 1}ª rodada: ${teamName(t.winnerTeam)}`) : `${i + 1}ª rodada`;
    dots.append(d);
  }
  info.append(chip, dots);
  if (g.pomada) info.append(el('span', 'value-chip pomada', '🌿 Pomada e cheiro'));

  // Status + ações
  const status = $('#status');
  const actions = $('#actions');
  actions.innerHTML = '';
  status.classList.remove('mine');
  const btn = (label, cls, fn) => { const b = el('button', 'btn ' + cls, label); b.onclick = fn; actions.append(b); return b; };
  const seated = mySeat !== null;

  if (room.phase === 'gameover' || g.over) {
    status.textContent = `🏆 ${teamName(g.winner)} venceu! (${teamMembers(g.winner)})`;
    btn('Nova partida', 'primary big', () => send('start'));
    btn('Voltar ao lobby', '', () => send('toLobby'));
  } else if (g.phase === 'decision') {
    if (seated && mt === g.maoDeDez) {
      status.textContent = 'Mão de onze! ' + (n === 4 ? 'Veja as cartas do parceiro e decidam: ' : 'Decida: ');
      status.classList.add('mine');
      btn('Jogar (vale 3)', 'primary', () => send('decide', { play: true }));
      btn('Correr (eles ganham 1)', 'danger', () => send('decide', { play: false }));
    } else {
      status.textContent = `Mão de onze: esperando ${teamName(g.maoDeDez)} decidir se joga...`;
    }
  } else if (g.phase === 'raise') {
    const p = g.pending;
    const responding = seated && mt !== p.byTeam;
    status.textContent = `${nameAt(p.bySeat)} pediu ${p.name.toUpperCase()}! (vale ${p.value})` + (responding ? ' Responda:' : ' Esperando a resposta...');
    if (responding) {
      status.classList.add('mine');
      btn('Aceitar', 'primary', () => send('respond', { answer: 'accept' }));
      if (p.nextName) btn(`${p.nextName}!`, 'shout-btn', () => send('respond', { answer: 'raise' }));
      btn(`Correr (eles ganham ${g.value})`, 'danger', () => send('respond', { answer: 'run' }));
    }
  } else if (g.phase === 'done') {
    const r = g.result;
    status.textContent = r.team === null ? 'Mão empatada: ninguém pontua.' : `${teamName(r.team)} ganhou ${r.points} ponto${r.points > 1 ? 's' : ''}${r.pomada ? ' (com pomada e cheiro)' : ''}. Próxima mão já vem...`;
  } else {
    if (seated && g.turn === mySeat) {
      status.textContent = 'Sua vez! Escolha uma carta.';
      status.classList.add('mine');
      if (g.canRaise && g.nextRaise) btn(`${g.nextRaise.name}! (vale ${g.nextRaise.value})`, 'shout-btn', () => send('raise'));
      if (g.tricks.length > 0) {
        const b = btn(covering ? 'Coberta: LIGADA' : 'Jogar coberta', 'toggle-cover' + (covering ? ' on' : ''), () => { covering = !covering; renderTable(); });
        b.title = 'A próxima carta vai virada para baixo e não vale nada.';
      }
    } else {
      status.textContent = `Vez de ${nameAt(g.turn)}`;
    }
  }
  if (g.phase !== 'play' || g.turn !== mySeat || g.tricks.length === 0) covering = false;
  if (room.phase === 'playing') btn('Encerrar partida', 'small-end', () => {
    if (confirm('Encerrar a partida para todos e voltar ao lobby?')) send('toLobby');
  }).style.cssText = 'background:transparent;border-color:#2f6a4e;font-weight:400;font-size:.85rem;opacity:.7';

  // Minha mão
  const hand = $('#myHand');
  hand.innerHTML = '';
  hand.classList.toggle('covering', covering);
  const canPlay = seated && g.phase === 'play' && g.turn === mySeat && !g.over;
  if (!seated) hand.append(el('div', 'hint', 'Você está assistindo.'));
  for (const c of g.myHand) {
    const ce = cardEl(c, canPlay ? 'playable' : '');
    if (canPlay) ce.onclick = () => { send('play', { card: c, covered: covering }); covering = false; };
    hand.append(ce);
  }
}

function isTurn(g, s) {
  if (g.over) return false;
  if (g.phase === 'play') return g.turn === s;
  if (g.phase === 'raise') return s % 2 !== g.pending.byTeam;
  if (g.phase === 'decision') return s % 2 === g.maoDeDez;
  return false;
}

// ---------- Voz (WebRTC) ----------
// Cada jogador com microfone ligado abre uma conexão "de envio" para cada outro jogador.
let iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
fetch('/config').then((r) => r.json()).then((c) => { if (c.iceServers) iceServers = c.iceServers; }).catch(() => {});

let audioUnlocked = false;
function unlockAudio() {
  audioUnlocked = true;
  document.querySelectorAll('#audios audio').forEach((a) => a.play().catch(() => {}));
}
$('#btnUnlockAudio').onclick = () => { unlockAudio(); $('#btnUnlockAudio').classList.add('hidden'); };

const voice = {
  stream: null,
  micOn: false,
  wantMic: false,
  deaf: false,
  out: new Map(), // sid -> RTCPeerConnection (eu envio)
  in: new Map(),  // sid -> RTCPeerConnection (eu recebo)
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
    // conexões que recebo de quem saiu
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
        setTimeout(() => this.sync(), 3000); // tenta de novo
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
