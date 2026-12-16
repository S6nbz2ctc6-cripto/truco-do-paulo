'use strict';
// Texas Hold'em No-Limit (torneio com fichas de mentira)

const RANKS = '23456789TJQKA';
const SUITS = 'shdc'; // espadas, copas, ouros, paus
const HAND_NAMES = ['Carta alta', 'Par', 'Dois pares', 'Trinca', 'Sequência', 'Flush', 'Full house', 'Quadra', 'Straight flush'];
const BLINDS = [[10, 20], [15, 30], [25, 50], [50, 100], [75, 150], [100, 200], [150, 300], [200, 400], [300, 600], [500, 1000], [750, 1500], [1000, 2000], [1500, 3000], [2500, 5000], [5000, 10000]];
const HANDS_PER_LEVEL = 10;
const START_STACK = 1000;
const STREET_NAMES = ['Pré-flop', 'Flop', 'Turn', 'River'];

function newDeck() {
  const d = [];
  for (const r of RANKS) for (const s of SUITS) d.push(r + s);
  return d;
}
function shuffle(a, rnd = Math.random) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const rankValue = (c) => RANKS.indexOf(c[0]) + 2;

// Maior sequência num conjunto de valores (bitmask); 0 se não houver. Ás vale 1 também.
function straightHigh(mask) {
  if (mask & (1 << 14)) mask |= 1 << 1;
  for (let h = 14; h >= 5; h--) {
    const need = 0b11111 << (h - 4);
    if ((mask & need) === need) return h;
  }
  return 0;
}
const score = (cat, ks) => {
  let v = cat;
  for (let i = 0; i < 5; i++) v = v * 16 + (ks[i] || 0);
  return v;
};

// Avalia de 5 a 7 cartas e devolve um número (maior = melhor)
function evaluate(cards) {
  const counts = new Array(15).fill(0);
  const bySuit = { s: [], h: [], d: [], c: [] };
  let mask = 0;
  for (const c of cards) {
    const v = rankValue(c);
    counts[v]++;
    bySuit[c[1]].push(v);
    mask |= 1 << v;
  }
  let flush = null;
  for (const s of SUITS) {
    const list = bySuit[s];
    if (list.length >= 5) {
      let m = 0;
      for (const v of list) m |= 1 << v;
      const sf = straightHigh(m);
      if (sf) return score(8, [sf]);
      list.sort((a, b) => b - a);
      flush = list.slice(0, 5);
    }
  }
  const quads = [], trips = [], pairs = [], singles = [];
  for (let v = 14; v >= 2; v--) {
    if (counts[v] === 4) quads.push(v);
    else if (counts[v] === 3) trips.push(v);
    else if (counts[v] === 2) pairs.push(v);
    else if (counts[v] === 1) singles.push(v);
  }
  const highest = (exclude, n) => {
    const out = [];
    for (let v = 14; v >= 2 && out.length < n; v--) if (counts[v] && !exclude.includes(v)) out.push(v);
    return out;
  };
  if (quads.length) return score(7, [quads[0], ...highest([quads[0]], 1)]);
  if (trips.length && (trips.length > 1 || pairs.length)) {
    const t = trips[0];
    const p = Math.max(trips[1] || 0, pairs[0] || 0);
    return score(6, [t, p]);
  }
  if (flush) return score(5, flush);
  const st = straightHigh(mask);
  if (st) return score(4, [st]);
  if (trips.length) return score(3, [trips[0], ...highest([trips[0]], 2)]);
  if (pairs.length >= 2) return score(2, [pairs[0], pairs[1], ...highest([pairs[0], pairs[1]], 1)]);
  if (pairs.length) return score(1, [pairs[0], ...highest([pairs[0]], 3)]);
  return score(0, highest([], 5));
}
const categoryOf = (sc) => Math.floor(sc / 16 ** 5);
const handName = (sc) => HAND_NAMES[categoryOf(sc)];

class PokerGame {
  // seats: lugares ocupados (números da mesa), opts: { stack, dealer, rnd }
  constructor(seats, opts = {}) {
    if (seats.length < 2) throw new Error('Precisa de pelo menos 2 jogadores');
    this.order = [...seats].sort((a, b) => a - b);
    this.rnd = opts.rnd || Math.random;
    this.players = {};
    for (const s of this.order) {
      this.players[s] = { seat: s, chips: opts.stack || START_STACK, cards: [], bet: 0, total: 0, folded: false, allIn: false, out: false, last: null };
    }
    this.handNumber = 0;
    this.level = 0;
    this.dealer = opts.dealer !== undefined && this.order.includes(opts.dealer) ? opts.dealer : null;
    this.phase = 'idle'; // betting | runout | done
    this.events = [];
    this.over = false;
    this.winner = null;
    this.seq = 0;
    this.board = [];
    this.result = null;
  }

  get live() { return this.order.filter((s) => !this.players[s].out); }
  inHand() { return this.order.filter((s) => !this.players[s].out && !this.players[s].folded); }
  canAct(s) { const p = this.players[s]; return !p.out && !p.folded && !p.allIn; }
  nextSeat(from, pred) {
    const n = this.order.length;
    let i = this.order.indexOf(from);
    for (let k = 0; k < n; k++) {
      i = (i + 1) % n;
      if (pred(this.order[i])) return this.order[i];
    }
    return null;
  }
  get blinds() { return BLINDS[this.level]; }
  get pot() { return this.order.reduce((a, s) => a + this.players[s].total, 0); }

  startHand() {
    if (this.over) return;
    this.handNumber++;
    this.seq++;
    const lvl = Math.min(Math.floor((this.handNumber - 1) / HANDS_PER_LEVEL), BLINDS.length - 1);
    if (lvl !== this.level) { this.level = lvl; this.events.push({ kind: 'blindsUp', sb: this.blinds[0], bb: this.blinds[1] }); }
    const [sb, bb] = this.blinds;
    for (const s of this.order) {
      const p = this.players[s];
      Object.assign(p, { cards: [], bet: 0, total: 0, folded: p.out, allIn: false, last: null });
    }
    const live = (s) => !this.players[s].out;
    this.dealer = this.dealer === null ? this.live[0] : this.nextSeat(this.dealer, live);
    if (this.live.length === 2) {
      this.sbSeat = this.dealer;
      this.bbSeat = this.nextSeat(this.dealer, live);
    } else {
      this.sbSeat = this.nextSeat(this.dealer, live);
      this.bbSeat = this.nextSeat(this.sbSeat, live);
    }
    this.deck = shuffle(newDeck(), this.rnd);
    this.board = [];
    this.street = 0;
    this.result = null;
    this.reveal = false;
    let s = this.sbSeat;
    for (let round = 0; round < 2; round++) {
      for (let k = 0; k < this.live.length; k++) {
        this.players[s].cards.push(this.deck.pop());
        s = this.nextSeat(s, live);
      }
    }
    this.currentBet = 0;
    this.minRaise = bb;
    this.put(this.sbSeat, Math.min(sb, this.players[this.sbSeat].chips));
    this.put(this.bbSeat, Math.min(bb, this.players[this.bbSeat].chips));
    this.players[this.sbSeat].last = `SB ${this.players[this.sbSeat].bet}`;
    this.players[this.bbSeat].last = `BB ${this.players[this.bbSeat].bet}`;
    this.currentBet = bb;
    this.pending = new Set(this.live.filter((x) => this.canAct(x)));
    this.phase = 'betting';
    this.events.push({ kind: 'handStart', hand: this.handNumber, sb, bb, dealer: this.dealer });
    this.turn = this.bbSeat;
    this.advance();
  }

  put(seat, amt) {
    const p = this.players[seat];
    amt = Math.max(0, Math.min(amt, p.chips));
    p.chips -= amt;
    p.bet += amt;
    p.total += amt;
    if (p.chips === 0) p.allIn = true;
  }
  toCall(seat) { return Math.max(0, this.currentBet - this.players[seat].bet); }
  minRaiseTo() { return this.currentBet + this.minRaise; }
  maxRaiseTo(seat) { const p = this.players[seat]; return p.bet + p.chips; }

  act(seat, type, amount) {
    if (this.phase !== 'betting') return 'Agora não dá para apostar.';
    if (this.turn !== seat) return 'Não é sua vez.';
    const p = this.players[seat];
    const toCall = this.toCall(seat);
    if (type === 'check' && toCall > 0) return `Precisa pagar ${toCall} ou desistir.`;
    if (type === 'call' && toCall === 0) type = 'check';
    if (type === 'fold') {
      p.folded = true;
      p.last = 'Desistiu';
    } else if (type === 'check') {
      p.last = 'Mesa';
    } else if (type === 'call') {
      this.put(seat, toCall);
      p.last = p.allIn ? `All-in ${p.bet}` : `Pagou ${p.bet}`;
    } else if (type === 'raise' || type === 'allin') {
      const maxTo = this.maxRaiseTo(seat);
      let to = type === 'allin' ? maxTo : Math.floor(Number(amount));
      if (!Number.isFinite(to)) return 'Valor inválido.';
      to = Math.min(to, maxTo);
      if (to <= this.currentBet) {
        if (to === maxTo) return this.act(seat, 'call'); // all-in que só paga
        return `Para aumentar, aposte mais que ${this.currentBet}.`;
      }
      if (to < this.minRaiseTo() && to < maxTo) return `A aposta mínima é ${this.minRaiseTo()}.`;
      const wasBet = this.currentBet;
      const inc = to - this.currentBet;
      if (inc >= this.minRaise) this.minRaise = inc;
      this.put(seat, to - p.bet);
      this.currentBet = to;
      this.pending = new Set(this.order.filter((x) => x !== seat && this.canAct(x)));
      p.last = p.allIn ? `All-in ${to}` : wasBet === 0 ? `Apostou ${to}` : `Aumentou ${to}`;
      this.events.push({ kind: 'raise', seat, to, allIn: p.allIn });
    } else return 'Ação inválida.';
    this.seq++;
    this.pending.delete(seat);
    this.advance();
    return null;
  }

  advance() {
    const inHand = this.inHand();
    if (inHand.length === 1) return this.winByFold(inHand[0]);
    for (const s of [...this.pending]) if (!this.canAct(s)) this.pending.delete(s);
    // Se só um pode agir e já cobriu a aposta, não precisa agir
    if (this.pending.size > 0) {
      const next = this.nextSeat(this.turn, (s) => this.pending.has(s));
      const actors = inHand.filter((s) => this.canAct(s));
      if (actors.length === 1 && this.toCall(actors[0]) === 0) this.pending.clear();
      else { this.turn = next; return; }
    }
    this.endStreet();
  }

  endStreet() {
    for (const s of this.order) {
      const p = this.players[s];
      p.bet = 0;
      if (!p.folded && !p.allIn) p.last = null;
    }
    this.currentBet = 0;
    this.minRaise = this.blinds[1];
    this.turn = null;
    if (this.street === 3) return this.showdown();
    const actors = this.inHand().filter((s) => this.canAct(s));
    if (actors.length <= 1) {
      this.phase = 'runout';
      this.reveal = true;
      this.events.push({ kind: 'runout' });
      return;
    }
    this.dealStreet();
    this.pending = new Set(actors);
    this.turn = this.nextSeat(this.dealer, (s) => this.pending.has(s));
  }

  dealStreet() {
    this.street++;
    this.deck.pop(); // queima
    const n = this.street === 1 ? 3 : 1;
    for (let i = 0; i < n; i++) this.board.push(this.deck.pop());
  }

  // Chamado pelo servidor (com pausa) quando todos estão all-in
  stepRunout() {
    if (this.phase !== 'runout') return;
    this.seq++;
    if (this.street < 3) this.dealStreet();
    if (this.street === 3) this.showdown();
  }

  pots() {
    const contrib = this.order.map((s) => ({ s, t: this.players[s].total, folded: this.players[s].folded }));
    const levels = [...new Set(contrib.filter((c) => !c.folded && c.t > 0).map((c) => c.t))].sort((a, b) => a - b);
    const pots = [];
    let prev = 0;
    for (const L of levels) {
      let amount = 0;
      for (const c of contrib) amount += Math.min(c.t, L) - Math.min(c.t, prev);
      const eligible = contrib.filter((c) => !c.folded && c.t >= L).map((c) => c.s);
      if (amount > 0) pots.push({ amount, eligible });
      prev = L;
    }
    // sobra (não deveria acontecer) vai para o último pote
    let leftover = 0;
    for (const c of contrib) leftover += Math.max(0, c.t - prev);
    if (leftover && pots.length) pots[pots.length - 1].amount += leftover;
    // potes com o mesmo grupo de jogadores são juntados
    const merged = [];
    for (const p of pots) {
      const last = merged[merged.length - 1];
      if (last && last.eligible.join() === p.eligible.join()) last.amount += p.amount;
      else merged.push({ ...p });
    }
    return merged;
  }

  showdown() {
    this.phase = 'done';
    this.reveal = true;
    this.turn = null;
    const scores = {};
    for (const s of this.inHand()) scores[s] = evaluate([...this.players[s].cards, ...this.board]);
    const potsOut = [];
    const won = {};
    for (const pot of this.pots()) {
      let best = -1;
      for (const s of pot.eligible) best = Math.max(best, scores[s]);
      const winners = pot.eligible.filter((s) => scores[s] === best);
      const share = Math.floor(pot.amount / winners.length);
      let rest = pot.amount - share * winners.length;
      // fichas que sobram na divisão vão para o primeiro depois do dealer
      const ordered = [];
      let s = this.dealer;
      for (let k = 0; k < this.order.length; k++) { s = this.nextSeat(s, () => true); if (winners.includes(s)) ordered.push(s); }
      for (const w of ordered) {
        const amt = share + (rest > 0 ? 1 : 0);
        if (rest > 0) rest--;
        this.players[w].chips += amt;
        won[w] = (won[w] || 0) + amt;
      }
      potsOut.push({ amount: pot.amount, winners: ordered, hand: handName(best), single: pot.eligible.length === 1 });
    }
    const shown = {};
    for (const s of this.inHand()) shown[s] = { cards: this.players[s].cards, hand: handName(scores[s]) };
    this.result = { showdown: true, pots: potsOut, won, shown };
    this.events.push({ kind: 'showdown', pots: potsOut, won });
    this.finishHand();
  }

  winByFold(seat) {
    const amount = this.pot;
    this.players[seat].chips += amount;
    for (const s of this.order) this.players[s].bet = 0;
    this.phase = 'done';
    this.turn = null;
    this.result = { showdown: false, pots: [{ amount, winners: [seat], hand: null }], won: { [seat]: amount }, shown: {} };
    this.events.push({ kind: 'foldWin', seat, amount });
    this.finishHand();
  }

  finishHand() {
    this.seq++;
    for (const s of this.order) {
      const p = this.players[s];
      p.bet = 0;
      if (!p.out && p.chips === 0) { p.out = true; this.events.push({ kind: 'busted', seat: s, place: this.live.length + 1 }); }
    }
    const live = this.live;
    if (live.length === 1) {
      this.over = true;
      this.winner = live[0];
      this.events.push({ kind: 'gameOver', seat: live[0] });
    }
  }

  drainEvents() { const e = this.events; this.events = []; return e; }

  view(seat) {
    const inGame = seat !== null && seat !== undefined && this.players[seat];
    const [sb, bb] = this.blinds;
    const v = {
      handNumber: this.handNumber,
      sb, bb,
      nextLevelIn: this.level < BLINDS.length - 1 ? HANDS_PER_LEVEL - ((this.handNumber - 1) % HANDS_PER_LEVEL) : null,
      nextBlinds: BLINDS[this.level + 1] || null,
      dealer: this.dealer, sbSeat: this.sbSeat, bbSeat: this.bbSeat,
      street: this.street, streetName: STREET_NAMES[this.street] || '',
      board: this.board,
      pot: this.pot,
      phase: this.phase,
      turn: this.turn,
      currentBet: this.currentBet,
      over: this.over, winner: this.winner,
      result: this.result,
      seq: this.seq,
      order: this.order,
      players: this.order.map((s) => {
        const p = this.players[s];
        const showCards = s === seat || (this.reveal && !p.folded && !p.out);
        return {
          seat: s, chips: p.chips, bet: p.bet, folded: p.folded, allIn: p.allIn, out: p.out, last: p.last,
          cardCount: p.cards.length, cards: showCards ? p.cards : null,
          handName: showCards && p.cards.length && this.board.length >= 3 ? handName(evaluate([...p.cards, ...this.board])) : null,
        };
      }),
      me: null,
    };
    if (inGame && this.phase === 'betting' && this.turn === seat) {
      const p = this.players[seat];
      const toCall = Math.min(this.toCall(seat), p.chips);
      const maxTo = this.maxRaiseTo(seat);
      v.me = {
        toCall,
        canCheck: this.toCall(seat) === 0,
        canRaise: maxTo > this.currentBet,
        minRaiseTo: Math.min(this.minRaiseTo(), maxTo),
        maxRaiseTo: maxTo,
        isBet: this.currentBet === 0,
      };
    }
    return v;
  }
}

module.exports = { PokerGame, evaluate, handName, categoryOf, newDeck, shuffle, HAND_NAMES, BLINDS, HANDS_PER_LEVEL, START_STACK };
