'use strict';
// Salas de poker (Texas Hold'em) no espaço /poker do Socket.io
const crypto = require('crypto');
const { PokerGame } = require('./poker');
const { botAction, POKER_BOT_NAMES, POKER_TAUNTS } = require('./poker-bots');

const SEATS = 8;
const MAX_PEOPLE = 16;
const HAND_PAUSE_MS = 4500;
const RUNOUT_MS = 1400;
const TURN_MS = 45000;
const OFFLINE_TURN_MS = 8000;
const EMPTY_ROOM_TTL_MS = 30 * 60 * 1000;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

const randomId = () => crypto.randomBytes(8).toString('hex');
const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 20);
const validId = (s) => typeof s === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(s);

module.exports = function attachPoker(io) {
  const nsp = io.of('/poker');
  const rooms = new Map();

  function newCode() {
    let c;
    do c = Array.from({ length: 4 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join('');
    while (rooms.has(c));
    return c;
  }
  function createRoom() {
    const room = {
      code: newCode(), players: new Map(), seats: new Array(SEATS).fill(null),
      phase: 'lobby', game: null, wins: new Map(), chat: [], nextDealer: null,
      handTimer: null, botTimer: null, runoutTimer: null, turnTimer: null, turnSeq: null, turnDeadline: null, deleteTimer: null,
    };
    rooms.set(room.code, room);
    return room;
  }

  const playerAt = (room, seat) => { const id = room.seats[seat]; return id ? room.players.get(id) : null; };
  const nameAt = (room, seat) => playerAt(room, seat)?.name || `Lugar ${seat + 1}`;
  const names = (room, seats) => seats.map((s) => nameAt(room, s)).join(', ');

  function addChat(room, msg) {
    msg.id = randomId();
    msg.at = Date.now();
    room.chat.push(msg);
    if (room.chat.length > 100) room.chat.shift();
    nsp.to(room.code).emit('chat', msg);
  }
  const system = (room, text) => addChat(room, { system: true, text });
  const shout = (room, text, seat = null) => nsp.to(room.code).emit('shout', { text, seat });

  function view(room, pid) {
    const me = room.players.get(pid);
    const mySeat = me && me.seat !== null ? me.seat : null;
    const inGame = room.game && mySeat !== null && room.game.players[mySeat] ? mySeat : null;
    return {
      code: room.code,
      phase: room.phase,
      mySeat,
      myPub: me?.pub,
      players: [...room.players.values()].map((p) => ({
        pub: p.pub, name: p.name, seat: p.seat, connected: !!p.socketId || !!p.bot, sid: p.socketId, mic: p.mic, bot: !!p.bot,
      })),
      seats: room.seats.map((id) => (id ? room.players.get(id)?.pub : null)),
      wins: [...room.wins.values()].sort((a, b) => b.wins - a.wins),
      turnDeadline: room.turnDeadline,
      now: Date.now(),
      game: room.game ? room.game.view(inGame) : null,
    };
  }
  function broadcast(room) {
    for (const p of room.players.values()) if (p.socketId) nsp.to(p.socketId).emit('room', view(room, p.id));
  }

  function handleEvent(room, e) {
    const n = (s) => nameAt(room, s);
    switch (e.kind) {
      case 'handStart':
        system(room, `Mão ${e.hand} · blinds ${e.sb}/${e.bb} · dealer: ${n(e.dealer)}`);
        break;
      case 'blindsUp':
        shout(room, `BLINDS ${e.sb}/${e.bb}`);
        system(room, `Os blinds subiram para ${e.sb}/${e.bb}.`);
        break;
      case 'raise':
        if (e.allIn) shout(room, 'ALL-IN!', e.seat);
        if (playerAt(room, e.seat)?.bot && e.allIn && Math.random() < 0.5) {
          const b = playerAt(room, e.seat);
          addChat(room, { name: b.name, pub: b.pub, seat: e.seat, text: POKER_TAUNTS[Math.floor(Math.random() * POKER_TAUNTS.length)] });
        }
        break;
      case 'foldWin':
        system(room, `${n(e.seat)} levou ${e.amount} (os outros desistiram).`);
        break;
      case 'showdown':
        for (const p of e.pots) {
          if (p.single) system(room, `${n(p.winners[0])} recebeu de volta ${p.amount}.`);
          else if (p.winners.length > 1) system(room, `${names(room, p.winners)} dividiram ${p.amount} com ${p.hand}.`);
          else system(room, `${n(p.winners[0])} ganhou ${p.amount} com ${p.hand}.`);
        }
        break;
      case 'busted':
        system(room, `${n(e.seat)} ficou sem fichas (${e.place}º lugar).`);
        break;
      case 'gameOver': {
        const p = playerAt(room, e.seat);
        if (p) {
          const key = p.bot ? 'bot:' + p.name : p.pub;
          const w = room.wins.get(key) || { name: p.name, wins: 0 };
          w.name = p.name;
          w.wins++;
          room.wins.set(key, w);
        }
        room.phase = 'gameover';
        shout(room, 'CAMPEÃO!', e.seat);
        system(room, `🏆 ${n(e.seat)} ganhou o torneio!`);
        break;
      }
    }
  }

  function afterGameAction(room) {
    const g = room.game;
    if (g) for (const e of g.drainEvents()) handleEvent(room, e);
    if (g && g.phase === 'done' && !g.over && !room.handTimer) {
      room.handTimer = setTimeout(() => {
        room.handTimer = null;
        if (room.game !== g || room.phase !== 'playing') return;
        g.startHand();
        afterGameAction(room);
      }, HAND_PAUSE_MS);
    }
    if (g && g.phase === 'runout' && !room.runoutTimer) {
      room.runoutTimer = setTimeout(() => {
        room.runoutTimer = null;
        if (room.game !== g) return;
        g.stepRunout();
        afterGameAction(room);
      }, RUNOUT_MS);
    }
    scheduleBots(room);
    scheduleTurnTimer(room);
    broadcast(room);
  }

  // ---------- Tempo de jogada (para ninguém travar a mesa) ----------
  function scheduleTurnTimer(room, force = false) {
    const g = room.game;
    const seat = g && room.phase === 'playing' && g.phase === 'betting' ? g.turn : null;
    const p = seat !== null ? playerAt(room, seat) : null;
    if (!p || p.bot) {
      clearTimeout(room.turnTimer);
      room.turnTimer = null; room.turnSeq = null; room.turnDeadline = null;
      return;
    }
    if (room.turnSeq === g.seq && !force) return;
    clearTimeout(room.turnTimer);
    const ms = p.socketId ? TURN_MS : OFFLINE_TURN_MS;
    room.turnSeq = g.seq;
    room.turnDeadline = Date.now() + ms;
    const seq = g.seq;
    room.turnTimer = setTimeout(() => {
      room.turnTimer = null;
      if (room.game !== g || g.seq !== seq || g.turn !== seat) return;
      const canCheck = g.toCall(seat) === 0;
      g.act(seat, canCheck ? 'check' : 'fold');
      system(room, `${p.name} demorou demais e ${canCheck ? 'deu mesa' : 'desistiu da mão'}.`);
      afterGameAction(room);
    }, ms);
  }

  // ---------- Robôs ----------
  function scheduleBots(room) {
    clearTimeout(room.botTimer);
    room.botTimer = null;
    const g = room.game;
    if (!g || room.phase !== 'playing' || g.phase !== 'betting') return;
    const seat = g.turn;
    if (!playerAt(room, seat)?.bot) return;
    if (![...room.players.values()].some((p) => p.socketId)) return; // ninguém na sala: pausa
    const seq = g.seq;
    room.botTimer = setTimeout(() => {
      room.botTimer = null;
      if (room.game !== g || g.seq !== seq || g.turn !== seat) return;
      const a = botAction(g, seat);
      let err = a ? g.act(seat, a.type, a.amount) : 'sem ação';
      if (err) {
        console.warn('robô poker:', err, a);
        g.act(seat, g.toCall(seat) === 0 ? 'check' : 'fold');
      }
      afterGameAction(room);
    }, 700 + Math.random() * 900);
  }

  function addBot(room, seat) {
    const used = new Set([...room.players.values()].map((p) => p.name));
    const free = POKER_BOT_NAMES.filter((n) => !used.has('🤖 ' + n));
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
  function sit(room, p, seat) {
    if (p.seat !== null) room.seats[p.seat] = null;
    room.seats[seat] = p.id;
    p.seat = seat;
  }
  function clearTimers(room) {
    for (const k of ['handTimer', 'botTimer', 'runoutTimer', 'turnTimer']) { clearTimeout(room[k]); room[k] = null; }
    room.turnSeq = null;
    room.turnDeadline = null;
  }
  function stopGame(room) {
    clearTimers(room);
    room.game = null;
    room.phase = 'lobby';
    for (const p of room.players.values()) {
      if (!p.socketId && !p.bot && p.seat !== null) { room.seats[p.seat] = null; p.seat = null; }
    }
  }
  function scheduleDeleteIfEmpty(room) {
    if ([...room.players.values()].some((p) => p.socketId)) return;
    clearTimeout(room.deleteTimer);
    room.deleteTimer = setTimeout(() => {
      if (![...room.players.values()].some((p) => p.socketId)) { clearTimers(room); rooms.delete(room.code); }
    }, EMPTY_ROOM_TTL_MS);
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
    if (room.game && room.game.turn === p.seat) scheduleTurnTimer(room, true); // offline: tempo curto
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
        const old = nsp.sockets.get(p.socketId);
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
      const free = room.seats.indexOf(null);
      if (free >= 0) sit(room, p, free);
    }
    socket.emit('chatHistory', room.chat);
    if (room.game && room.game.turn === p.seat) scheduleTurnTimer(room, true); // voltou: tempo normal
    broadcast(room);
    scheduleBots(room);
    return null;
  }

  nsp.on('connection', (socket) => {
    socket.data = {};

    socket.on('create', (d = {}, cb = () => {}) => {
      if (typeof cb !== 'function') cb = () => {};
      if (!cleanName(d.name)) return cb({ ok: false, error: 'Digite um apelido.' });
      const room = createRoom();
      const err = joinRoom(socket, room, d);
      if (err) { rooms.delete(room.code); return cb({ ok: false, error: err }); }
      cb({ ok: true, code: room.code });
    });

    socket.on('join', (d = {}, cb = () => {}) => {
      if (typeof cb !== 'function') cb = () => {};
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

    const seatArg = (d) => { const s = Number(d.seat); return Number.isInteger(s) && s >= 0 && s < SEATS ? s : null; };
    const inLobby = (room) => room.phase !== 'playing';

    on('sit', (room, p, d) => {
      if (!inLobby(room)) return 'Espere o torneio acabar para trocar de lugar.';
      const seat = seatArg(d);
      if (seat === null) return 'Lugar inválido.';
      if (room.seats[seat] && !removeBotAt(room, seat)) return 'Lugar ocupado.';
      sit(room, p, seat);
      broadcast(room);
    });

    on('stand', (room, p) => {
      if (!inLobby(room)) return 'Espere o torneio acabar.';
      if (p.seat !== null) { room.seats[p.seat] = null; p.seat = null; }
      broadcast(room);
    });

    on('addBot', (room, p, d) => {
      if (!inLobby(room)) return 'Espere o torneio acabar.';
      const seat = seatArg(d);
      if (seat === null) return 'Lugar inválido.';
      if (room.seats[seat]) return 'Lugar ocupado.';
      if (room.players.size >= MAX_PEOPLE) return 'Sala cheia.';
      const b = addBot(room, seat);
      system(room, `${p.name} chamou ${b.name} para a mesa.`);
      broadcast(room);
    });

    // Coloca robôs até a mesa ter "total" jogadores (padrão: todos os lugares)
    on('fillBots', (room, p, d) => {
      if (!inLobby(room)) return 'Espere o torneio acabar.';
      const total = Math.max(2, Math.min(SEATS, Number(d.total) || SEATS));
      let seated = room.seats.filter(Boolean).length;
      let added = 0;
      for (let s = 0; s < SEATS && seated < total; s++) {
        if (!room.seats[s] && room.players.size < MAX_PEOPLE) { addBot(room, s); seated++; added++; }
      }
      if (added) system(room, `${p.name} completou a mesa com ${added} robô${added > 1 ? 's' : ''}.`);
      broadcast(room);
    });

    on('removeBot', (room, p, d) => {
      if (!inLobby(room)) return 'Espere o torneio acabar.';
      const seat = seatArg(d);
      const b = seat !== null && playerAt(room, seat);
      if (!b || !b.bot) return 'Não tem robô nesse lugar.';
      removeBotAt(room, seat);
      system(room, `${b.name} saiu da mesa.`);
      broadcast(room);
    });

    on('start', (room, p) => {
      if (room.phase === 'playing') return 'O torneio já está em andamento.';
      const seats = [];
      for (let s = 0; s < SEATS; s++) {
        const pl = playerAt(room, s);
        if (!pl) continue;
        if (!pl.socketId && !pl.bot) return `${pl.name} está offline. Tire do lugar antes de começar.`;
        seats.push(s);
      }
      if (seats.length < 2) return 'Precisa de pelo menos 2 jogadores na mesa.';
      clearTimers(room);
      const dealer = room.nextDealer !== null && seats.includes(room.nextDealer) ? room.nextDealer : seats[crypto.randomInt(seats.length)];
      room.game = new PokerGame(seats, { dealer });
      room.nextDealer = seats[(seats.indexOf(dealer) + 1) % seats.length];
      room.phase = 'playing';
      system(room, `${p.name} começou um torneio com ${seats.length} jogadores. Cada um tem 1000 fichas. Boa sorte!`);
      room.game.startHand();
      afterGameAction(room);
    });

    on('toLobby', (room, p) => {
      if (room.phase === 'lobby') return;
      stopGame(room);
      system(room, `${p.name} encerrou o torneio e voltou para o lobby.`);
      broadcast(room);
    });

    on('act', (room, p, d) => {
      if (room.phase !== 'playing' || !room.game) return 'Nenhum torneio em andamento.';
      if (p.seat === null || !room.game.players[p.seat]) return 'Você está só assistindo.';
      const type = String(d.type || '');
      if (!['fold', 'check', 'call', 'raise', 'allin'].includes(type)) return 'Ação inválida.';
      const err = room.game.act(p.seat, type, d.amount);
      if (err) return err;
      afterGameAction(room);
    });

    on('chat', (room, p, d) => {
      const text = String(d.text || '').trim().slice(0, 300);
      if (!text) return;
      addChat(room, { name: p.name, pub: p.pub, seat: p.seat, text });
    });

    on('mic', (room, p, d) => { p.mic = !!d.on; broadcast(room); });

    on('signal', (room, p, d) => {
      const to = String(d.to || '');
      const target = [...room.players.values()].find((x) => x.socketId === to);
      if (!target) return 'Destino não encontrado.';
      nsp.to(to).emit('signal', { from: socket.id, data: d.data });
    });

    on('leave', (room, p) => {
      const inGame = room.phase === 'playing' && p.seat !== null && room.game?.players[p.seat];
      detach(socket);
      if (!inGame) {
        if (p.seat !== null) room.seats[p.seat] = null;
        room.players.delete(p.id);
        system(room, `${p.name} saiu da sala.`);
        broadcast(room);
      } else {
        system(room, `${p.name} saiu (vai dar mesa ou desistir sozinho até voltar).`);
      }
    });

    socket.on('disconnect', () => detach(socket));
  });
};
