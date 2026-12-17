'use strict';
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const { TrucoGame, LADDER_NAMES, strength } = require('./game');
const { botAction, BOT_NAMES, BOT_TAUNTS } = require('./bots');
const attachPoker = require('./poker-server');

const PORT = process.env.PORT || 3000;
const app = express();
const server = http.createServer(app);
const io = new Server(server, { pingInterval: 10000, pingTimeout: 20000, maxHttpBufferSize: 1e5 });

app.use(express.static(path.join(__dirname, 'public')));
app.get('/poker', (req, res) => res.sendFile(path.join(__dirname, 'public', 'poker.html')));
app.get('/health', (req, res) => res.send('ok'));
app.get('/config', (req, res) => {
  const iceServers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (process.env.TURN_URL) {
    iceServers.push({
      urls: process.env.TURN_URL.split(',').map((s) => s.trim()),
      username: process.env.TURN_USER,
      credential: process.env.TURN_PASS,
    });
  }
  res.json({ iceServers });
});

// ---------- Salas ----------
const rooms = new Map();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const MAX_PEOPLE = 12;
const HAND_PAUSE_MS = 3500;
const EMPTY_ROOM_TTL_MS = 30 * 60 * 1000;

const randomId = () => crypto.randomBytes(8).toString('hex');
const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 20);
const validId = (s) => typeof s === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(s);

function newCode() {
  let c;
  do {
    c = Array.from({ length: 4 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join('');
  } while (rooms.has(c));
  return c;
}

function createRoom(mode) {
  const room = {
    code: newCode(), mode, players: new Map(), seats: [null, null, null, null],
    phase: 'lobby', game: null, games: [0, 0], chat: [], nextDealer: 0,
    handTimer: null, deleteTimer: null, botTimer: null,
    sigHand: null, signals: {}, orders: {}, sigTimers: [],
  };
  rooms.set(room.code, room);
  return room;
}

function playerAt(room, seat) {
  const id = room.seats[seat];
  return id ? room.players.get(id) : null;
}
const nameAt = (room, seat) => playerAt(room, seat)?.name || `Jogador ${seat + 1}`;
function teamLabel(room, t) {
  const names = [];
  for (let s = t; s < room.mode; s += 2) names.push(nameAt(room, s));
  return names.join(' & ');
}

function addChat(room, msg) {
  msg.id = randomId();
  msg.at = Date.now();
  room.chat.push(msg);
  if (room.chat.length > 100) room.chat.shift();
  io.to(room.code).emit('chat', msg);
}
const system = (room, text) => addChat(room, { system: true, text });
const shout = (room, text, seat = null) => io.to(room.code).emit('shout', { text, seat });

function view(room, pid) {
  const me = room.players.get(pid);
  const mySeat = me && me.seat !== null && me.seat < room.mode ? me.seat : null;
  return {
    code: room.code,
    mode: room.mode,
    phase: room.phase,
    games: room.games,
    mySeat,
    myPub: me?.pub,
    players: [...room.players.values()].map((p) => ({
      pub: p.pub, name: p.name, seat: p.seat, connected: !!p.socketId || !!p.bot, sid: p.socketId, mic: p.mic, bot: !!p.bot,
    })),
    seats: room.seats.slice(0, room.mode).map((id) => (id ? room.players.get(id)?.pub : null)),
    game: room.game ? room.game.view(mySeat) : null,
    partnerSignals: signalsOf(room, mySeat === null ? null : (mySeat + 2) % 4),
    mySignals: signalsOf(room, mySeat),
    partnerOrder: orderOf(room, mySeat === null ? null : (mySeat + 2) % 4),
    myOrder: orderOf(room, mySeat),
  };
}

// ---------- Sinais pro parceiro (só no 2x2) ----------
// Cartas que o jogador mostrou ao parceiro e que ainda estão na mão dele
function signalsOf(room, seat) {
  const g = room.game;
  if (seat === null || room.mode !== 4 || !g || room.sigHand !== g.handNumber) return [];
  const hand = g.hand.hands[seat] || [];
  return (room.signals[seat] || []).filter((c) => hand.includes(c));
}

function orderOf(room, seat) {
  const g = room.game;
  if (seat === null || room.mode !== 4 || !g || room.sigHand !== g.handNumber) return null;
  return room.orders[seat] || null;
}

const ORDER_NAMES = { mata: 'Mata!', deixa: 'Deixa comigo' };
// Recado pro parceiro: 'mata' (pode matar) ou 'deixa' (deixa comigo, tenho carta forte)
function giveOrder(room, seat, order) {
  const g = room.game;
  if (room.mode !== 4) return 'Recado só existe no 2 contra 2.';
  if (!g || room.phase !== 'playing' || g.over || g.hand.phase === 'done') return 'Agora não dá para dar recado.';
  if (!ORDER_NAMES[order]) return 'Recado inválido.';
  if (room.orders[seat] === order) return null;
  room.orders[seat] = order;
  io.to(room.code).emit('sinalFeito', { seat, order: true });
  system(room, `😉 ${nameAt(room, seat)} deu sinal pro parceiro.`);
  return null;
}

function giveSignal(room, seat, card) {
  const g = room.game;
  if (room.mode !== 4) return 'Sinal só existe no 2 contra 2.';
  if (!g || room.phase !== 'playing' || g.over || g.hand.phase === 'done') return 'Agora não dá para dar sinal.';
  if (!g.hand.hands[seat].includes(card)) return 'Essa carta não está na sua mão.';
  const list = room.signals[seat] || (room.signals[seat] = []);
  if (list.includes(card)) return null;
  list.push(card);
  io.to(room.code).emit('sinalFeito', { seat });
  system(room, `😉 ${nameAt(room, seat)} deu sinal pro parceiro.`);
  return null;
}

// Começo de cada mão: zera os sinais; robô com parceiro humano mostra as cartas boas
function newHandSignals(room) {
  const g = room.game;
  if (!g || room.sigHand === g.handNumber) return;
  room.sigHand = g.handNumber;
  room.signals = {};
  room.orders = {};
  room.sigTimers.forEach(clearTimeout);
  room.sigTimers = [];
  if (room.mode !== 4) return;
  for (let s = 0; s < 4; s++) {
    const partner = playerAt(room, (s + 2) % 4);
    if (!playerAt(room, s)?.bot || !partner || partner.bot) continue;
    const good = g.hand.hands[s].filter((c) => strength(c) >= 6); // 3 e manilhas
    // recado: tem Zap ou 7 copas → "deixa comigo"; sem 3 nem manilha → "mata"
    const order = g.hand.hands[s].some((c) => strength(c) >= 14) ? 'deixa' : good.length === 0 ? 'mata' : null;
    if (order) room.sigTimers.push(setTimeout(() => {
      if (room.game !== g || room.sigHand !== g.handNumber) return;
      if (!giveOrder(room, s, order)) broadcast(room);
    }, 900 + Math.random() * 600));
    good.forEach((card, i) => {
      room.sigTimers.push(setTimeout(() => {
        if (room.game !== g || room.sigHand !== g.handNumber || !g.hand.hands[s].includes(card)) return;
        if (!giveSignal(room, s, card)) broadcast(room);
      }, 1200 + i * 900 + Math.random() * 800));
    });
  }
}

function broadcast(room) {
  for (const p of room.players.values()) {
    if (p.socketId) io.to(p.socketId).emit('room', view(room, p.id));
  }
}

function handleEvent(room, e) {
  const n = (s) => nameAt(room, s);
  switch (e.kind) {
    case 'raise':
      shout(room, `${LADDER_NAMES[e.level].toUpperCase()}!`, e.seat);
      if (playerAt(room, e.seat)?.bot && Math.random() < 0.45) {
        const b = playerAt(room, e.seat);
        addChat(room, { name: b.name, pub: b.pub, seat: e.seat, text: BOT_TAUNTS[Math.floor(Math.random() * BOT_TAUNTS.length)] });
      }
      system(room, `${n(e.seat)} pediu ${LADDER_NAMES[e.level]}! (vale ${e.value})`);
      break;
    case 'accept':
      shout(room, 'DESCE!', e.seat);
      system(room, `${n(e.seat)} aceitou. A mão vale ${e.value}.`);
      break;
    case 'run':
      shout(room, 'CORREU!', e.seat);
      system(room, `${n(e.seat)} correu.`);
      break;
    case 'handEnd':
      if (e.team === null) system(room, 'Mão empatada: ninguém pontua.');
      else system(room, `${teamLabel(room, e.team)} ganhou ${e.points} ponto${e.points > 1 ? 's' : ''}${e.pomada ? ` (com +${e.pomada} de pomada e cheiro)` : ''}.`);
      break;
    case 'maoDeDez':
      system(room, `Mão de onze para ${teamLabel(room, e.team)}: ${room.mode === 4 ? 'vejam as cartas do parceiro e ' : ''}decidam se jogam (vale 3) ou correm (adversário ganha 1).`);
      break;
    case 'decide':
      system(room, `${n(e.seat)} decidiu ${e.play ? 'JOGAR a mão de onze' : 'CORRER da mão de onze'}.`);
      break;
    case 'maoDeFerro':
      system(room, 'Mão de ferro: os dois times estão com 11. Não vale truco.');
      break;
    case 'gameOver':
      room.games[e.team]++;
      room.phase = 'gameover';
      shout(room, 'FIM DE JOGO!');
      system(room, `🏆 ${teamLabel(room, e.team)} venceu a partida!`);
      break;
  }
}

function afterGameAction(room) {
  const g = room.game;
  if (g) for (const e of g.drainEvents()) handleEvent(room, e);
  newHandSignals(room);
  if (g && g.hand.phase === 'done' && !g.over && !room.handTimer) {
    room.handTimer = setTimeout(() => {
      room.handTimer = null;
      if (room.game !== g || room.phase !== 'playing') return;
      g.startHand();
      afterGameAction(room);
    }, HAND_PAUSE_MS);
  }
  scheduleBots(room);
  broadcast(room);
}

// ---------- Robôs ----------
function botToAct(room) {
  const g = room.game;
  if (!g || room.phase !== 'playing' || g.over) return null;
  const h = g.hand;
  const isBot = (s) => !!playerAt(room, s)?.bot;
  const seatsOf = (t) => [...Array(room.mode).keys()].filter((s) => s % 2 === t);
  // Se o time tem uma pessoa, ela responde/decide; o robô parceiro espera
  const humanOn = (t) => seatsOf(t).some((s) => !isBot(s));
  if (h.phase === 'play') return isBot(h.turn) ? h.turn : null;
  if (h.phase === 'raise') { const t = 1 - h.pending.byTeam; return humanOn(t) ? null : seatsOf(t).find(isBot); }
  if (h.phase === 'decision') { const t = h.maoDeDez; return humanOn(t) ? null : seatsOf(t).find(isBot); }
  return null;
}

function scheduleBots(room) {
  clearTimeout(room.botTimer);
  room.botTimer = null;
  const seat = botToAct(room);
  if (seat === null || seat === undefined) return;
  if (![...room.players.values()].some((p) => p.socketId)) return; // ninguém na sala: pausa
  const g = room.game;
  const delay = g.hand.phase === 'play' ? 900 + Math.random() * 700 : 1300 + Math.random() * 700;
  room.botTimer = setTimeout(() => {
    room.botTimer = null;
    if (room.game !== g || botToAct(room) !== seat) return;
    const a = botAction(g, seat, room.mode === 4 ? orderOf(room, (seat + 2) % 4) : null);
    let err = 'sem ação';
    if (a?.type === 'play') err = g.play(seat, a.card, a.covered);
    else if (a?.type === 'raise') err = g.raise(seat);
    else if (a?.type === 'respond') err = g.respond(seat, a.answer);
    else if (a?.type === 'decide') err = g.decide(seat, a.play);
    if (err) {
      console.warn('robô:', err, a);
      if (g.hand.phase === 'play' && g.hand.turn === seat) g.play(seat, g.hand.hands[seat][0]);
      else if (g.hand.phase === 'raise') g.respond(seat, 'accept');
      else if (g.hand.phase === 'decision') g.decide(seat, true);
    }
    afterGameAction(room);
  }, delay);
}

function addBot(room, seat) {
  const used = new Set([...room.players.values()].map((p) => p.name));
  const free = BOT_NAMES.filter((n) => !used.has('🤖 ' + n));
  const name = '🤖 ' + (free.length ? free[Math.floor(Math.random() * free.length)] : 'Robô ' + (seat + 1));
  const p = { id: 'bot-' + randomId(), pub: randomId(), name, socketId: null, seat: null, mic: false, bot: true };
  room.players.set(p.id, p);
  sit(room, p, seat);
  return p;
}

function removeBotAt(room, seat) {
  const p = playerAt(room, seat);
  if (!p || !p.bot) return false;
  room.seats[seat] = null;
  room.players.delete(p.id);
  return true;
}

function stopGame(room) {
  clearTimeout(room.handTimer);
  room.handTimer = null;
  clearTimeout(room.botTimer);
  room.botTimer = null;
  room.game = null;
  room.phase = 'lobby';
  // Quem está offline perde o lugar ao voltar para o lobby
  for (const p of room.players.values()) {
    if (!p.socketId && !p.bot && p.seat !== null) { room.seats[p.seat] = null; p.seat = null; }
  }
}

function scheduleDeleteIfEmpty(room) {
  const anyone = [...room.players.values()].some((p) => p.socketId);
  if (anyone) return;
  clearTimeout(room.deleteTimer);
  room.deleteTimer = setTimeout(() => {
    if (![...room.players.values()].some((p) => p.socketId)) {
      clearTimeout(room.handTimer);
      clearTimeout(room.botTimer);
      rooms.delete(room.code);
    }
  }, EMPTY_ROOM_TTL_MS);
}

function sit(room, p, seat) {
  if (p.seat !== null) room.seats[p.seat] = null;
  room.seats[seat] = p.id;
  p.seat = seat;
}

function detach(socket) {
  const { code, pid } = socket.data || {};
  socket.data = {};
  const room = code && rooms.get(code);
  if (!room) return;
  socket.leave(code);
  const p = room.players.get(pid);
  if (!p || p.socketId !== socket.id) return;
  p.socketId = null;
  p.mic = false;
  if (room.phase === 'lobby' && p.seat !== null) { room.seats[p.seat] = null; p.seat = null; }
  broadcast(room);
  scheduleDeleteIfEmpty(room);
}

function joinRoom(socket, room, d) {
  const name = cleanName(d.name);
  if (!name) return 'Digite um apelido.';
  if (!validId(d.playerId)) return 'Identificação inválida. Recarregue a página.';
  let p = room.players.get(d.playerId);
  if (!p && room.players.size >= MAX_PEOPLE) return 'Sala cheia.';
  detach(socket);
  if (p) {
    if (p.socketId && p.socketId !== socket.id) {
      const old = io.sockets.sockets.get(p.socketId);
      if (old) { old.leave(room.code); old.data = {}; old.emit('kicked', 'Você abriu a sala em outra aba.'); }
    }
    const wasOffline = !p.socketId;
    p.socketId = socket.id;
    p.mic = false;
    if (p.name !== name) { system(room, `${p.name} agora se chama ${name}.`); p.name = name; }
    else if (wasOffline) system(room, `${name} voltou.`);
  } else {
    p = { id: d.playerId, pub: randomId(), name, socketId: socket.id, seat: null, mic: false };
    room.players.set(p.id, p);
    system(room, `${name} entrou na sala.`);
  }
  socket.join(room.code);
  socket.data = { code: room.code, pid: p.id };
  clearTimeout(room.deleteTimer);
  if (room.phase === 'lobby' && p.seat === null) {
    const free = room.seats.slice(0, room.mode).indexOf(null);
    if (free >= 0) sit(room, p, free);
  }
  socket.emit('chatHistory', room.chat);
  broadcast(room);
  scheduleBots(room); // retoma os robôs se a sala estava vazia
  return null;
}

// ---------- Socket ----------
io.on('connection', (socket) => {
  socket.data = {};

  socket.on('create', (d = {}, cb = () => {}) => {
    if (!cleanName(d.name)) return cb({ ok: false, error: 'Digite um apelido.' });
    const room = createRoom(d.mode === 2 ? 2 : 4);
    const err = joinRoom(socket, room, d);
    if (err) { rooms.delete(room.code); return cb({ ok: false, error: err }); }
    cb({ ok: true, code: room.code });
  });

  socket.on('join', (d = {}, cb = () => {}) => {
    const room = rooms.get(String(d.code || '').toUpperCase().trim());
    if (!room) return cb({ ok: false, error: 'Sala não encontrada. Confira o código.' });
    const err = joinRoom(socket, room, d);
    cb(err ? { ok: false, error: err } : { ok: true, code: room.code });
  });

  const on = (event, fn) => socket.on(event, (d, cb) => {
    if (typeof cb !== 'function') cb = () => {};
    const { code, pid } = socket.data || {};
    const room = code && rooms.get(code);
    const p = room && room.players.get(pid);
    if (!p || p.socketId !== socket.id) return cb({ ok: false, error: 'Você não está numa sala.' });
    try {
      const err = fn(room, p, d && typeof d === 'object' ? d : {});
      cb(err ? { ok: false, error: err } : { ok: true });
    } catch (e) {
      console.error(e);
      cb({ ok: false, error: 'Erro interno.' });
    }
  });

  on('sit', (room, p, d) => {
    if (room.phase !== 'lobby') return 'A partida já começou.';
    const seat = Number(d.seat);
    if (!Number.isInteger(seat) || seat < 0 || seat >= room.mode) return 'Lugar inválido.';
    if (room.seats[seat] && !removeBotAt(room, seat)) return 'Lugar ocupado.';
    sit(room, p, seat);
    broadcast(room);
  });

  on('stand', (room, p) => {
    if (room.phase !== 'lobby') return 'A partida já começou.';
    if (p.seat !== null) { room.seats[p.seat] = null; p.seat = null; }
    broadcast(room);
  });

  on('setMode', (room, p, d) => {
    if (room.phase !== 'lobby') return 'A partida já começou.';
    const mode = d.mode === 2 ? 2 : 4;
    if (mode === room.mode) return;
    room.mode = mode;
    room.games = [0, 0];
    room.nextDealer = 0;
    for (const pl of [...room.players.values()]) {
      if (pl.seat !== null && pl.seat >= mode) {
        room.seats[pl.seat] = null;
        pl.seat = null;
        if (pl.bot) room.players.delete(pl.id);
      }
    }
    // Preenche lugares vazios com quem está assistindo
    for (const pl of room.players.values()) {
      if (pl.seat === null && pl.socketId) {
        const free = room.seats.slice(0, mode).indexOf(null);
        if (free >= 0) sit(room, pl, free);
      }
    }
    system(room, `${p.name} mudou para ${mode === 2 ? '1 contra 1' : '2 contra 2'}.`);
    broadcast(room);
  });

  on('start', (room, p) => {
    if (room.phase === 'playing') return 'A partida já está em andamento.';
    for (let s = 0; s < room.mode; s++) {
      const pl = playerAt(room, s);
      if (!pl) return 'Todos os lugares precisam estar ocupados.';
      if (!pl.socketId && !pl.bot) return `${pl.name} está offline.`;
    }
    clearTimeout(room.handTimer);
    room.handTimer = null;
    room.game = new TrucoGame(room.mode, room.nextDealer);
    room.nextDealer = (room.nextDealer + 1) % room.mode;
    room.phase = 'playing';
    system(room, `${p.name} começou uma nova partida. Boa sorte!`);
    afterGameAction(room);
  });

  on('addBot', (room, p, d) => {
    if (room.phase !== 'lobby') return 'Só dá para mexer nos lugares no lobby.';
    const seat = Number(d.seat);
    if (!Number.isInteger(seat) || seat < 0 || seat >= room.mode) return 'Lugar inválido.';
    if (room.seats[seat]) return 'Lugar ocupado.';
    if (room.players.size >= MAX_PEOPLE) return 'Sala cheia.';
    const b = addBot(room, seat);
    system(room, `${p.name} chamou ${b.name} para a mesa.`);
    broadcast(room);
  });

  on('fillBots', (room, p) => {
    if (room.phase !== 'lobby') return 'Só dá para mexer nos lugares no lobby.';
    let added = 0;
    for (let s = 0; s < room.mode; s++) {
      if (!room.seats[s] && room.players.size < MAX_PEOPLE) { addBot(room, s); added++; }
    }
    if (added) system(room, `${p.name} completou a mesa com robôs.`);
    broadcast(room);
  });

  on('removeBot', (room, p, d) => {
    if (room.phase !== 'lobby') return 'Só dá para mexer nos lugares no lobby.';
    const seat = Number(d.seat);
    const b = playerAt(room, seat);
    if (!b || !b.bot) return 'Não tem robô nesse lugar.';
    removeBotAt(room, seat);
    system(room, `${b.name} saiu da mesa.`);
    broadcast(room);
  });

  on('toLobby', (room, p) => {
    if (room.phase === 'lobby') return;
    stopGame(room);
    system(room, `${p.name} encerrou a partida e voltou para o lobby.`);
    broadcast(room);
  });

  const gameAction = (fn) => (room, p, d) => {
    if (room.phase !== 'playing' || !room.game) return 'Nenhuma partida em andamento.';
    if (p.seat === null || p.seat >= room.mode) return 'Você está só assistindo.';
    const err = fn(room.game, p.seat, d);
    if (err) return err;
    afterGameAction(room);
  };

  on('play', gameAction((g, seat, d) => g.play(seat, String(d.card || ''), !!d.covered)));
  on('raise', gameAction((g, seat) => g.raise(seat)));
  on('respond', gameAction((g, seat, d) => g.respond(seat, d.answer)));
  on('decide', gameAction((g, seat, d) => g.decide(seat, !!d.play)));

  on('sinal', (room, p, d) => {
    if (p.seat === null || p.seat >= room.mode) return 'Você está só assistindo.';
    const err = giveSignal(room, p.seat, String(d.card || ''));
    if (err) return err;
    broadcast(room);
  });

  on('recado', (room, p, d) => {
    if (p.seat === null || p.seat >= room.mode) return 'Você está só assistindo.';
    const err = giveOrder(room, p.seat, String(d.order || ''));
    if (err) return err;
    broadcast(room);
  });

  on('chat', (room, p, d) => {
    const text = String(d.text || '').trim().slice(0, 300);
    if (!text) return;
    addChat(room, { name: p.name, pub: p.pub, seat: p.seat, text });
  });

  on('mic', (room, p, d) => {
    p.mic = !!d.on;
    broadcast(room);
  });

  // Repasse de sinalização WebRTC (voz) entre jogadores da mesma sala
  on('signal', (room, p, d) => {
    const to = String(d.to || '');
    const target = [...room.players.values()].find((x) => x.socketId === to);
    if (!target) return 'Destino não encontrado.';
    io.to(to).emit('signal', { from: socket.id, data: d.data });
  });

  on('leave', (room, p) => {
    const wasPlaying = room.phase !== 'lobby' && p.seat !== null;
    detach(socket);
    if (!wasPlaying) {
      if (p.seat !== null) room.seats[p.seat] = null;
      room.players.delete(p.id);
      system(room, `${p.name} saiu da sala.`);
      broadcast(room);
    } else {
      system(room, `${p.name} saiu (o lugar fica reservado; usem "Encerrar partida" se não for voltar).`);
    }
  });

  socket.on('disconnect', () => detach(socket));
});

attachPoker(io);

server.listen(PORT, () => console.log(`Truco do Paulo rodando em http://localhost:${PORT}`));
