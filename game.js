'use strict';
// Regras do Truco Mineiro (manilhas fixas, baralho de 28 cartas com coringa).
// Para mudar a pontuação, altere as constantes abaixo.

const crypto = require('crypto');

// Cartas comuns, do mais fraco ao mais forte (nos 4 naipes): Q, J, K, A, 2, 3.
const RANKS = ['Q', 'J', 'K', 'A', '2', '3'];
const SUITS = ['o', 'e', 'c', 'p']; // ouros, espadas, copas, paus

// Coringa ("três e meio")
const JOKER = 'JK';

// Manilhas, da mais forte para a mais fraca:
// Zap (4 de paus) > 7 de copas > Espadilha (A de espadas) > 7 de ouros > Três e meio (coringa)
const MANILHAS = { '4p': 15, '7c': 14, 'Ae': 13, '7o': 12, [JOKER]: 11 };

// Cartas que entram no baralho além das comuns (A de espadas já vem com os ases)
const EXTRA_CARDS = ['4p', '7c', '7o', JOKER];

// Valor da mão: normal, truco, seis, nove, doze
const LADDER = [1, 3, 6, 9, 12];
const LADDER_NAMES = ['Mão', 'Truco', 'Seis', 'Nove', 'Doze'];

const WIN_SCORE = 12;
// Mão de onze: o time com 11 pontos vê as cartas do parceiro e decide jogar ou correr.
// (o campo interno continua se chamando "maoDeDez")
const MAO_DE_DEZ_SCORE = 11;
const MAO_DE_DEZ_VALUE = 3;
const MAO_DE_DEZ_RUN_POINTS = 1;

// Tento de pomada e cheiro: quem ganha a 1ª mão da partida leva pontos a mais
const POMADA_BONUS = 1;

function strength(card) {
  if (MANILHAS[card]) return MANILHAS[card];
  return RANKS.indexOf(card[0]) + 1;
}

function newDeck() {
  const deck = [];
  for (const r of RANKS) for (const s of SUITS) deck.push(r + s);
  deck.push(...EXTRA_CARDS);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

const teamOf = (seat) => seat % 2;

class TrucoGame {
  constructor(numPlayers, firstDealer = 0) {
    if (numPlayers !== 2 && numPlayers !== 4) throw new Error('numPlayers deve ser 2 ou 4');
    this.n = numPlayers;
    this.score = [0, 0];
    this.dealer = (firstDealer + numPlayers - 1) % numPlayers; // startHand avança 1
    this.over = false;
    this.winner = null;
    this.handNumber = 0;
    this.events = [];
    this.startHand();
  }

  emit(e) { this.events.push(e); }
  drainEvents() { const e = this.events; this.events = []; return e; }

  startHand(deck) {
    if (this.over) return;
    this.dealer = (this.dealer + 1) % this.n;
    this.handNumber++;
    deck = deck || newDeck();
    const hands = [];
    for (let s = 0; s < this.n; s++) hands.push(deck.splice(0, 3));
    const first = (this.dealer + 1) % this.n;
    this.hand = {
      hands,
      tricks: [],
      plays: [],
      turn: first,
      value: LADDER[0],
      level: 0,
      raiseLockTeam: null, // time que NÃO pode aumentar agora (quem pediu por último)
      pending: null,       // { byTeam, bySeat, level } enquanto espera resposta
      noRaise: false,
      maoDeDez: null,      // time que está na mão de onze
      phase: 'play',       // decision | play | raise | done
      result: null,
    };
    const at10 = [0, 1].filter((t) => this.score[t] >= MAO_DE_DEZ_SCORE);
    if (at10.length === 2) {
      this.hand.noRaise = true;
      this.emit({ kind: 'maoDeFerro' });
    } else if (at10.length === 1) {
      this.hand.noRaise = true;
      this.hand.maoDeDez = at10[0];
      this.hand.phase = 'decision';
      this.emit({ kind: 'maoDeDez', team: at10[0] });
    }
  }

  play(seat, card, covered = false) {
    const h = this.hand;
    if (h.phase !== 'play') return 'Agora não é hora de jogar carta.';
    if (h.turn !== seat) return 'Não é a sua vez.';
    const idx = h.hands[seat].indexOf(card);
    if (idx < 0) return 'Você não tem essa carta.';
    covered = !!covered;
    if (covered && h.tricks.length === 0) return 'Não pode jogar coberta na primeira rodada.';
    h.hands[seat].splice(idx, 1);
    h.plays.push({ seat, card, covered });

    if (h.plays.length < this.n) {
      h.turn = (h.turn + 1) % this.n;
      return null;
    }

    // Rodada completa
    let best = -1;
    for (const p of h.plays) best = Math.max(best, p.covered ? 0 : strength(p.card));
    const top = h.plays.filter((p) => (p.covered ? 0 : strength(p.card)) === best);
    const teams = new Set(top.map((p) => teamOf(p.seat)));
    const winnerTeam = teams.size === 1 ? teamOf(top[0].seat) : null;
    const winnerSeat = top[0].seat;
    h.tricks.push({ plays: h.plays, winnerTeam, winnerSeat });
    h.plays = [];

    const decided = this.handWinner();
    if (decided !== undefined) {
      this.finishHand(decided, h.value);
    } else {
      h.turn = winnerSeat;
    }
    return null;
  }

  // undefined = ainda não decidido; null = empate geral; 0/1 = time vencedor
  handWinner() {
    const r = this.hand.tricks.map((t) => t.winnerTeam);
    if (r.length === 2) {
      if (r[0] !== null && r[0] === r[1]) return r[0];
      if (r[0] === null && r[1] !== null) return r[1];
      if (r[0] !== null && r[1] === null) return r[0];
      return undefined;
    }
    if (r.length === 3) {
      if (r[2] !== null) return r[2];
      return r[0] !== null ? r[0] : r[1] !== null ? r[1] : null;
    }
    return undefined;
  }

  finishHand(team, points) {
    const h = this.hand;
    h.phase = 'done';
    h.pending = null;
    const pomada = team !== null && this.handNumber === 1 ? POMADA_BONUS : 0;
    if (team !== null) points += pomada;
    h.result = { team, points: team === null ? 0 : points, pomada };
    if (team !== null) this.score[team] += points;
    this.emit({ kind: 'handEnd', team, points: h.result.points, pomada });
    if (team !== null && this.score[team] >= WIN_SCORE) {
      this.over = true;
      this.winner = team;
      this.emit({ kind: 'gameOver', team });
    }
  }

  canRaise(seat) {
    const h = this.hand;
    return h.phase === 'play' && h.turn === seat && !h.noRaise &&
      h.level < LADDER.length - 1 && h.raiseLockTeam !== teamOf(seat);
  }

  raise(seat) {
    const h = this.hand;
    if (h.phase !== 'play') return 'Agora não dá para pedir.';
    if (h.turn !== seat) return 'Só pode pedir na sua vez.';
    if (h.noRaise) return 'Nesta mão não vale truco.';
    if (h.level >= LADDER.length - 1) return 'A mão já está valendo o máximo.';
    if (h.raiseLockTeam === teamOf(seat)) return 'Seu time já pediu; agora só o outro time pode aumentar.';
    h.pending = { byTeam: teamOf(seat), bySeat: seat, level: h.level + 1 };
    h.phase = 'raise';
    this.emit({ kind: 'raise', seat, level: h.level + 1, value: LADDER[h.level + 1] });
    return null;
  }

  respond(seat, answer) {
    const h = this.hand;
    if (h.phase !== 'raise' || !h.pending) return 'Não há pedido para responder.';
    if (teamOf(seat) === h.pending.byTeam) return 'Quem responde é o outro time.';
    const p = h.pending;
    if (answer === 'accept') {
      h.level = p.level;
      h.value = LADDER[h.level];
      h.raiseLockTeam = p.byTeam;
      h.pending = null;
      h.phase = 'play';
      this.emit({ kind: 'accept', seat, value: h.value });
      return null;
    }
    if (answer === 'run') {
      this.emit({ kind: 'run', seat });
      this.finishHand(p.byTeam, h.value);
      return null;
    }
    if (answer === 'raise') {
      if (p.level >= LADDER.length - 1) return 'Não dá para aumentar mais.';
      h.level = p.level;
      h.value = LADDER[h.level];
      h.pending = { byTeam: teamOf(seat), bySeat: seat, level: h.level + 1 };
      h.raiseLockTeam = p.byTeam;
      this.emit({ kind: 'raise', seat, level: h.level + 1, value: LADDER[h.level + 1] });
      return null;
    }
    return 'Resposta inválida.';
  }

  decide(seat, playIt) {
    const h = this.hand;
    if (h.phase !== 'decision') return 'Não há decisão pendente.';
    if (teamOf(seat) !== h.maoDeDez) return 'Quem decide é o time que está com 11.';
    this.emit({ kind: 'decide', seat, play: !!playIt });
    if (playIt) {
      h.value = MAO_DE_DEZ_VALUE;
      h.phase = 'play';
    } else {
      this.finishHand(1 - h.maoDeDez, MAO_DE_DEZ_RUN_POINTS);
    }
    return null;
  }

  view(seat) {
    const h = this.hand;
    const mask = (p) => ({ seat: p.seat, covered: p.covered, card: p.covered ? null : p.card });
    const mine = seat !== null && seat !== undefined && seat < this.n;
    const v = {
      n: this.n,
      score: [...this.score],
      dealer: this.dealer,
      handNumber: this.handNumber,
      phase: h.phase,
      turn: h.turn,
      value: h.value,
      level: h.level,
      pending: h.pending && {
        ...h.pending, name: LADDER_NAMES[h.pending.level], value: LADDER[h.pending.level],
        nextName: h.pending.level < LADDER.length - 1 ? LADDER_NAMES[h.pending.level + 1] : null,
      },
      nextRaise: h.level < LADDER.length - 1 ? { name: LADDER_NAMES[h.level + 1], value: LADDER[h.level + 1] } : null,
      canRaise: mine ? this.canRaise(seat) : false,
      noRaise: h.noRaise,
      maoDeDez: h.maoDeDez,
      handCounts: h.hands.map((x) => x.length),
      myHand: mine ? [...h.hands[seat]] : [],
      partnerHand: null,
      tricks: h.tricks.map((t) => ({ plays: t.plays.map(mask), winnerTeam: t.winnerTeam, winnerSeat: t.winnerSeat })),
      plays: h.plays.map(mask),
      result: h.result,
      over: this.over,
      winner: this.winner,
      winScore: WIN_SCORE,
      pomada: this.handNumber === 1 ? POMADA_BONUS : 0,
    };
    if (mine && this.n === 4 && h.maoDeDez === teamOf(seat) && h.phase !== 'done') {
      v.partnerHand = [...h.hands[(seat + 2) % 4]];
    }
    return v;
  }
}

module.exports = { TrucoGame, strength, newDeck, LADDER, LADDER_NAMES, MANILHAS, JOKER, teamOf };
