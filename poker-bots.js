'use strict';
const { evaluate, newDeck } = require('./poker');

const POKER_BOT_NAMES = ['Zé', 'Tião', 'Chico', 'Lurdinha', 'Dito', 'Nhá Rita', 'Juca', 'Bené', 'Cida', 'Tonho'];
const POKER_TAUNTS = ['All-in, sô!', 'Vai pagar pra ver?', 'Tô com a boa...', 'Hoje é meu dia!', 'Paga ou corre?', 'Essa mesa é minha!'];

// Chance de ganhar (Monte Carlo) contra nOpp mãos aleatórias
function equity(hole, board, nOpp, iters = 300, rnd = Math.random) {
  const used = new Set([...hole, ...board]);
  const rest = newDeck().filter((c) => !used.has(c));
  let wins = 0;
  const need = 5 - board.length;
  for (let it = 0; it < iters; it++) {
    // embaralha só o necessário
    const take = need + nOpp * 2;
    for (let i = 0; i < take; i++) {
      const j = i + Math.floor(rnd() * (rest.length - i));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    const full = board.concat(rest.slice(0, need));
    const mine = evaluate(hole.concat(full));
    let best = true, ties = 0;
    for (let o = 0; o < nOpp; o++) {
      const k = need + o * 2;
      const sc = evaluate([rest[k], rest[k + 1], ...full]);
      if (sc > mine) { best = false; break; }
      if (sc === mine) ties++;
    }
    if (best) wins += ties ? 1 / (ties + 1) : 1;
  }
  return wins / iters;
}

function clampTo(v, me) {
  return Math.max(me.minRaiseTo, Math.min(me.maxRaiseTo, Math.round(v)));
}

// Decide a jogada do robô: { type: 'fold'|'check'|'call'|'raise'|'allin', amount }
function botAction(game, seat, rnd = Math.random) {
  const v = game.view(seat);
  const me = v.me;
  if (!me) return null;
  const p = game.players[seat];
  const opp = game.inHand().filter((s) => s !== seat).length;
  const eq = equity(p.cards, game.board, Math.max(1, opp), game.board.length ? 300 : 200, rnd);
  const pot = v.pot;
  const toCall = me.toCall;
  const potOdds = toCall / (pot + toCall);
  const bb = v.bb;
  const r = rnd();
  const stackBbs = p.chips / bb;
  // força relativa: com mais adversários a chance natural é menor
  const fair = 1 / (opp + 1);
  const strength = eq / fair; // 1 = média

  const raiseTo = (frac) => clampTo(v.currentBet + Math.max(me.minRaiseTo - v.currentBet, (pot + toCall) * frac), me);

  if (me.canRaise) {
    if (strength > 2.2 || eq > 0.85) {
      if (r < 0.3 || stackBbs < 12) return { type: 'allin' };
      return { type: 'raise', amount: raiseTo(0.8 + r * 0.4) };
    }
    if ((strength > 1.6 || eq > 0.65) && r < 0.65) return { type: 'raise', amount: raiseTo(0.5 + r * 0.3) };
    if (me.canCheck && r < 0.08) return { type: 'raise', amount: raiseTo(0.5) }; // blefe
  }
  if (me.canCheck) return { type: 'check' };
  // pagar: chance suficiente pelo preço, ou aposta pequena
  const cheap = toCall <= bb && strength > 0.7;
  if (eq >= potOdds + 0.04 || cheap) {
    if (toCall >= p.chips * 0.6 && eq < 0.5 && strength < 1.5) return { type: 'fold' };
    return { type: 'call' };
  }
  if (r < 0.04 && toCall < p.chips * 0.2) return { type: 'call' };
  return { type: 'fold' };
}

module.exports = { botAction, equity, POKER_BOT_NAMES, POKER_TAUNTS };
