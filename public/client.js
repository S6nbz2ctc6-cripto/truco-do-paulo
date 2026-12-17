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
const signalFlash = {}; // seat -> até quando mostrar "deu sinal"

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
  sfx.init();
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
$('#btnSfx').onclick = () => {
  sfx.on = !sfx.on;
  store.set('sfx', sfx.on ? null : 'off');
  if (sfx.on) { sfx.init(); sfx.play('bean'); }
  else if (window.speechSynthesis) speechSynthesis.cancel();
  toast(sfx.on ? '🎵 Sons ligados' : '🔕 Sons desligados');
  render();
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
socket.on('chat', (m) => { addMsg(m); if (!m.system && m.pub !== room?.myPub) sfx.play('chat'); });
$('#chatForm').onsubmit = (e) => {
  e.preventDefault();
  const text = $('#chatInput').value.trim();
  if (!text) return;
  send('chat', { text });
  $('#chatInput').value = '';
};

socket.on('shout', ({ text, seat }) => {
  shoutEffects(text, seat);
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
let lastPartnerOrder = null;
socket.on('room', (r) => {
  const old = room;
  if (r.partnerOrder && r.partnerOrder !== lastPartnerOrder) toast('😉 Recado do parceiro: ' + ORDER_LABEL[r.partnerOrder], 3500);
  lastPartnerOrder = r.partnerOrder || null;
  room = r;
  render();
  voice.sync();
  effects(old, r);
});

function render() {
  if (!room) return;
  $('#roomCode').textContent = room.code;
  renderScore();
  $('#btnSfx').textContent = sfx.on ? '🎵' : '🔕';
  $('#btnSfx').title = sfx.on ? 'Sons ligados (clique para desligar)' : 'Sons desligados (clique para ligar)';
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
  $('#partnerSig').innerHTML = '';
  for (let s = 0; s < n; s++) {
    const pos = relPos(s);
    const pl = playerAtSeat(s);
    const tag = el('div', `tag t${s % 2}` + (isTurn(g, s) ? ' turn' : '') + (pl && !pl.connected ? ' offline' : ''));
    if (g.dealer === s) tag.append(el('span', 'dealer', 'D'));
    tag.append(document.createTextNode((pl?.name || `Jogador ${s + 1}`) + (pl && !pl.connected ? ' (offline)' : '')));
    if (pl?.mic) tag.append(el('span', 'mic-ico', '🎙️'));
    if (signalFlash[s] > Date.now()) tag.append(el('span', 'sig-flash', '😉 sinal'));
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
      // sinal que o parceiro me mostrou
      if (mySeat !== null && n === 4 && s === (mySeat + 2) % 4 && (room.partnerSignals?.length || room.partnerOrder)) {
        const sig = el('div', 'sig-recv');
        sig.append(el('div', 'sig-title', '😉 Sinal do parceiro'));
        if (room.partnerOrder) sig.append(el('div', 'order-recv ' + room.partnerOrder, ORDER_LABEL[room.partnerOrder]));
        if (room.partnerSignals?.length) {
          const row = el('div', 'partner-hand');
          room.partnerSignals.forEach((c) => row.append(cardEl(c)));
          sig.append(row);
        }
        $('#partnerSig').append(sig); // no canto da mesa, sem cobrir as cartas
      }
    }
  }

  $('#felt').classList.toggle('has-sig', !!$('#partnerSig').firstChild);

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
    const mt0 = myTeam();
    const winText = mt0 === null ? `${teamName(g.winner)} venceu` : g.winner === mt0 ? "Nós vencemos" : "Eles venceram";
    status.textContent = `🏆 ${winText}! (${teamMembers(g.winner)})`;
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
  renderSignalBox(g);
}

const ORDER_LABEL = { mata: '👉 MATA!', deixa: '✋ DEIXA COMIGO' };

// Quadrinho do recado: "mata" ou "deixa comigo" (só no 2x2)
function renderOrderBox(show) {
  const box = $('#orderBox');
  box.classList.toggle('hidden', !show);
  if (!show) return;
  box.innerHTML = '';
  box.append(el('div', 'sig-title', '👆 Recado pro parceiro'));
  const opts = [
    ['mata', '👉 Mata!', 'Pode matar: faz a primeira'],
    ['deixa', '✋ Deixa comigo', 'Eu tenho carta forte'],
  ];
  for (const [key, label, title] of opts) {
    const b = el('button', 'btn order-btn ' + key + (room.myOrder === key ? ' on' : ''), label);
    b.title = title;
    b.onclick = () => send('recado', { order: key });
    box.append(b);
  }
  box.append(el('div', 'sig-hint', room.myOrder ? 'Só o parceiro vê ✓' : 'Só o parceiro vê'));
}

// Quadrinho para mostrar as cartas ao parceiro (só no 2x2)
function renderSignalBox(g) {
  const box = $('#signalBox');
  const show = room.mode === 4 && room.mySeat !== null && !g.over && room.phase === 'playing' && g.phase !== 'done' && g.myHand.length > 0;
  box.classList.toggle('hidden', !show);
  renderOrderBox(show);
  if (!show) return;
  box.innerHTML = '';
  box.append(el('div', 'sig-title', '😉 Sinal pro parceiro'));
  const row = el('div', 'sig-cards');
  const sent = new Set(room.mySignals || []);
  for (const c of g.myHand) {
    const ce = cardEl(c, 'sig-card' + (sent.has(c) ? ' sent' : ''));
    if (sent.has(c)) ce.title = 'Seu parceiro já viu esta carta';
    else {
      ce.title = 'Mostrar esta carta só para o parceiro';
      ce.onclick = () => send('sinal', { card: c });
    }
    row.append(ce);
  }
  box.append(row);
  box.append(el('div', 'sig-hint', sent.size ? 'Só o parceiro vê ✓' : 'Toque na carta: só o parceiro vê'));
}

socket.on('sinalFeito', ({ seat, order }) => {
  signalFlash[seat] = Date.now() + 3500;
  if (room && room.mySeat !== null && room.mode === 4 && seat === (room.mySeat + 2) % 4) {
    if (!order) toast('😉 Seu parceiro te deu sinal! Olhe as cartas dele lá em cima.');
    if (navigator.vibrate) navigator.vibrate(80);
  }
  render();
  setTimeout(render, 3600);
});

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

// ---------- Sons do jogo (gerados na hora, sem arquivos) ----------
const sfx = {
  on: store.get('sfx') !== 'off',
  ctx: null,
  master: null,
  init() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.7;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  },
  noiseBuf() {
    if (this._nb) return this._nb;
    const c = this.ctx, b = c.createBuffer(1, c.sampleRate * 0.5, c.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return (this._nb = b);
  },
  noise(t, dur, type, freq, vol) {
    const c = this.ctx, src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    src.buffer = this.noiseBuf();
    f.type = type; f.frequency.value = freq;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t, Math.random() * 0.3); src.stop(t + dur + 0.02);
  },
  tone(t, f1, f2, dur, vol, type = 'sine') {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f1, t);
    if (f2 !== f1) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  },
  play(name, delay = 0) {
    if (!this.on) return;
    this.init();
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.01 + delay;
    const notes = (list, gap, dur, vol) => list.forEach((f, i) => this.tone(t + i * gap, f, f, dur, vol, 'triangle'));
    switch (name) {
      case 'card': // carta batendo na mesa
        this.noise(t, 0.07, 'highpass', 1800, 0.5);
        this.noise(t + 0.015, 0.06, 'lowpass', 500, 0.5);
        break;
      case 'shuffle': // embaralhando
        for (let i = 0; i < 12; i++) this.noise(t + i * 0.045 + Math.random() * 0.012, 0.05, 'bandpass', 2200 + Math.random() * 800, 0.3);
        for (let i = 0; i < 3; i++) this.noise(t + 0.62 + i * 0.09, 0.06, 'lowpass', 700, 0.4);
        break;
      case 'slap': // tapa na mesa
        this.noise(t, 0.14, 'lowpass', 1400, 1.0);
        this.noise(t, 0.05, 'highpass', 2500, 0.7);
        this.tone(t, 120, 45, 0.22, 1.0);
        break;
      case 'bean': // feijão caindo
        this.tone(t, 2100 + Math.random() * 500, 1300, 0.05, 0.22, 'triangle');
        this.noise(t, 0.025, 'highpass', 3500, 0.18);
        break;
      case 'accept': notes([523, 784], 0.12, 0.2, 0.25); break;
      case 'run': this.tone(t, 440, 160, 0.5, 0.25, 'triangle'); break;
      case 'turn': notes([880, 1175], 0.12, 0.16, 0.12); break;
      case 'chat': this.tone(t, 1200, 1700, 0.07, 0.1); break;
      case 'win': notes([523, 659, 784, 1047, 784, 1047], 0.13, 0.3, 0.25); break;
      case 'lose': notes([392, 349, 311, 262], 0.18, 0.35, 0.2); break;
    }
  },
  // grito falado (voz do próprio celular/computador)
  say(text) {
    if (!this.on || !window.speechSynthesis) return;
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'pt-BR';
      const v = speechSynthesis.getVoices().find((x) => /^pt/i.test(x.lang));
      if (v) u.voice = v;
      u.rate = 1.15; u.pitch = 0.9; u.volume = 1;
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    } catch {}
  },
};
document.addEventListener('pointerdown', () => sfx.init());

// ---------- Mão batendo na mesa ----------
const SLAP_POS = { bottom: [50, 78], top: [50, 22], left: [20, 50], right: [80, 50] };
function shoutEffects(text, seat) {
  if (/^(TRUCO|SEIS|NOVE|DOZE)/.test(text)) {
    const felt = $('#felt');
    const s = $('#slap');
    let pos = 'bottom';
    if (room?.game && seat !== null && seat !== undefined) {
      const n = room.game.n, base = room.mySeat ?? 0;
      pos = positionsFor(n)[(seat - base + n) % n];
    }
    const [x, y] = SLAP_POS[pos];
    s.style.left = x + '%';
    s.style.top = y + '%';
    s.classList.remove('hidden', 'go');
    void s.offsetWidth;
    s.classList.add('go');
    felt.classList.remove('shake');
    setTimeout(() => { felt.classList.add('shake'); sfx.play('slap'); }, 260);
    setTimeout(() => sfx.say(text.replace('!', '').toLowerCase() + '!'), 420);
    clearTimeout(s.timer);
    s.timer = setTimeout(() => { s.classList.add('hidden'); felt.classList.remove('shake'); }, 1500);
  } else if (/DESCE/.test(text)) { sfx.play('accept'); sfx.say('Desce!'); }
  else if (/CORREU/.test(text)) { sfx.play('run'); sfx.say('Correu!'); }
}

// ---------- Feijões (tentos) ----------
const BEANS = 30;
const beans = {
  els: [],
  owner: [],   // 'pot' | 0 | 1
  idx: [],     // posição dentro do monte
  ensure() {
    if (this.els.length) return;
    const layer = $('#beans');
    for (let i = 0; i < BEANS; i++) {
      const b = el('span', 'bean');
      b.style.setProperty('--rot', Math.floor(Math.random() * 180) + 'deg');
      layer.append(b);
      this.els.push(b);
      this.owner.push('pot');
      this.idx.push(i);
    }
    for (const t of ['mine', 'theirs']) layer.append(el('span', 'bean-label ' + t));
  },
  // centro de cada monte (em % da mesa)
  anchor(owner) {
    if (owner === 'pot') return this.potAnchor();
    const mine = (room?.mySeat ?? 0) % 2;
    return owner === mine ? [10, 89] : [90, 89];
  },
  // centro do monte = meio da área onde as cartas são jogadas
  potAnchor() {
    const f = $('#felt').getBoundingClientRect(), p = $('#pile').getBoundingClientRect();
    if (!f.width || !p.width) return [50, 55];
    return [((p.left + p.width / 2 - f.left) / f.width) * 100, ((p.top + p.height / 2 - f.top) / f.height) * 100];
  },
  // mãozinha que puxa os feijões do monte para o time
  pull(team, wait) {
    const h = $('#pullHand');
    const f = $('#felt').getBoundingClientRect();
    const [px, py] = this.anchor('pot'), [tx, ty] = this.anchor(team);
    const ang = (Math.atan2(((py - ty) * f.height) / 100, ((px - tx) * f.width) / 100) * 180) / Math.PI + 90;
    clearTimeout(this.ht1); clearTimeout(this.ht2); clearTimeout(this.ht3);
    h.className = 'pull-hand instant';
    h.style.left = px + '%';
    h.style.top = py + '%';
    h.style.transform = `translate(-50%, -50%) rotate(${ang.toFixed(0)}deg)`;
    void h.offsetWidth;
    h.className = 'pull-hand appear';
    this.ht1 = setTimeout(() => { h.style.left = tx + '%'; h.style.top = ty + '%'; }, wait);
    this.ht2 = setTimeout(() => h.classList.add('fade'), wait + 950);
    this.ht3 = setTimeout(() => h.classList.add('hidden'), wait + 1350);
  },
  place(i) {
    const [x, y] = this.anchor(this.owner[i]);
    const k = this.idx[i];
    const ang = k * 2.39996, r = 4.6 * Math.sqrt(k + 0.3);
    this.els[i].style.left = `calc(${x}% + ${(Math.cos(ang) * r * 1.5).toFixed(1)}px)`;
    this.els[i].style.top = `calc(${y}% + ${(Math.sin(ang) * r * 0.75).toFixed(1)}px)`;
  },
  set(score, animate) {
    this.ensure();
    let moved = [];
    for (const t of [0, 1]) {
      const want = Math.max(0, Math.min(score[t] || 0, 14));
      const have = this.els.map((_, i) => i).filter((i) => this.owner[i] === t).sort((a, b) => this.idx[a] - this.idx[b]);
      if (have.length > want) {
        for (const i of have.slice(want)) { this.owner[i] = 'pot'; moved.push(i); }
      } else if (have.length < want) {
        const pot = this.els.map((_, i) => i).filter((i) => this.owner[i] === 'pot').sort((a, b) => this.idx[b] - this.idx[a]);
        pot.slice(0, want - have.length).forEach((i, k) => { this.owner[i] = t; this.idx[i] = have.length + k; moved.push(i); });
      }
    }
    // reorganiza o monte do meio
    const pot = this.els.map((_, i) => i).filter((i) => this.owner[i] === 'pot');
    pot.sort((a, b) => this.idx[a] - this.idx[b]).forEach((i, k) => { if (!moved.includes(i)) this.idx[i] = k; });
    let k = pot.filter((i) => !moved.includes(i)).length;
    for (const i of moved) if (this.owner[i] === 'pot') this.idx[i] = k++;
    // feijões que vão para um time: a mãozinha pega no monte e puxa
    const pulled = {};
    for (const i of moved) if (this.owner[i] !== 'pot') (pulled[this.owner[i]] = pulled[this.owner[i]] || []).push(i);
    const WAIT = 500;
    this.els.forEach((b, i) => {
      const m = moved.indexOf(i);
      b.classList.toggle('instant', !animate);
      if (animate && m >= 0 && this.owner[i] !== 'pot') {
        const k = pulled[this.owner[i]].indexOf(i);
        b.style.transitionDelay = k * 0.04 + 's';
        setTimeout(() => this.place(i), WAIT);
        setTimeout(() => sfx.play('bean'), WAIT + 350 + k * 110);
      } else {
        b.style.transitionDelay = animate && m >= 0 ? m * 0.05 + 's' : '0s';
        this.place(i);
      }
    });
    if (animate) for (const t in pulled) this.pull(Number(t), WAIT);
    const mine = (room?.mySeat ?? 0) % 2;
    const lbl = (t) => (room?.mySeat === null ? 'Time ' + (t + 1) : t === mine ? 'Nós' : 'Eles') + ' ' + (score[t] || 0);
    const lm = $('#beans .bean-label.mine'), lt = $('#beans .bean-label.theirs');
    lm.textContent = lbl(mine); lt.textContent = lbl(1 - mine);
    lm.style.left = '10%'; lt.style.left = '90%';
  },
};

// a mesa mudou de tamanho: reposiciona sem animar
window.addEventListener('resize', () => beans.els.forEach((b, i) => { b.classList.add('instant'); beans.place(i); }));

// ---------- Efeitos a cada atualização da mesa ----------
const cardsPlayed = (g) => g.tricks.reduce((a, t) => a + t.plays.length, 0) + g.plays.length;
function effects(old, r) {
  const g = r.game;
  if (!g || r.phase === 'lobby') return;
  const og = old && old.code === r.code ? old.game : null;
  beans.set(g.score, !!og);
  if (!og) return;
  if (g.handNumber !== og.handNumber) sfx.play('shuffle', 0.2);
  else if (cardsPlayed(g) > cardsPlayed(og)) sfx.play('card');
  const myTurn = (x) => x.phase === 'play' && !x.over && x.turn === r.mySeat;
  if (r.mySeat !== null && myTurn(g) && !myTurn(og)) sfx.play('turn', 0.35);
  if (g.over && !og.over) {
    const mt = r.mySeat === null ? null : r.mySeat % 2;
    setTimeout(() => sfx.play(mt === null || g.winner === mt ? 'win' : 'lose'), 900);
  }
}
