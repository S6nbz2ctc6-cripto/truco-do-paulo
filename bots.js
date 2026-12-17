'use strict';
// Robôs: decidem a jogada olhando só as próprias cartas e o que está na mesa.
const { strength, LADDER } = require('./game');

const teamOf = (s) => s % 2;

// Quanto vale ter essas cartas na mão
function power(cards) {
  let p = 0;
  for (const c of cards) {
    const s = strength(c);
    p += s >= 13 ? 4 : s >= 11 ? 3 : s >= 5 ? 1.2 : s >= 4 ? 0.5 : 0;
  }
  return p;
}

// Rodadas ganhas menos perdidas pelo time
function trickBalance(game, team) {
  let b = 0;
  for (const t of game.hand.tricks) {
    if (t.winnerTeam === team) b++;
    else if (t.winnerTeam !== null) b--;
  }
  return b;
}

// Carta que está ganhando a rodada atual
function currentBest(plays) {
  let best = null;
  for (const p of plays) {
    const s = p.covered ? 0 : strength(p.card);
    if (!best || s > best.s) best = { s, seat: p.seat, team: teamOf(p.seat), tie: false };
    else if (s === best.s && teamOf(p.seat) !== best.team) best.tie = true;
  }
  return best;
}

// Força da situação: ~0 muito fraca, 6+ muito forte
function handScore(game, seat) {
  const h = game.hand;
  const team = teamOf(seat);
  let score = power(h.hands[seat]) + 2.2 * trickBalance(game, team);
  const best = currentBest(h.plays);
  if (best && best.team === team && !best.tie) score += 1;
  return score;
}

// order: recado do parceiro ('mata' = pode matar, 'deixa' = deixa comigo)
function choosePlay(game, seat, order) {
  const h = game.hand;
  const team = teamOf(seat);
  const cards = [...h.hands[seat]].sort((a, b) => strength(a) - strength(b)); // fraca → forte
  const lowest = cards[0];
  const highest = cards[cards.length - 1];
  const best = currentBest(h.plays);
  const lastToPlay = h.plays.length === game.n - 1;
  const canCover = h.tricks.length > 0;

  const partner = (seat + 2) % 4;
  const partnerStillToPlay = game.n === 4 && !h.plays.some((p) => p.seat === partner);
  // Parceiro pediu para deixar com ele: joga a menor e guarda as boas
  if (order === 'deixa' && partnerStillToPlay) return { card: lowest, covered: canCover && strength(lowest) < 5 && Math.random() < 0.3 };
  // Parceiro pediu para matar: abre com a mais forte
  if (order === 'mata' && !best) return { card: highest };

  // Abrindo a rodada
  if (!best) {
    if (h.tricks.length === 0 && cards.length === 3 && strength(highest) >= 11) return { card: cards[1] };
    return { card: highest };
  }

  // Parceiro ganhando
  if (best.team === team && !best.tie) {
    if (lastToPlay || best.s >= 6) return { card: lowest, covered: canCover && strength(lowest) < 5 && Math.random() < 0.3 };
    const better = cards.find((c) => strength(c) > best.s);
    return { card: better && strength(better) < 11 ? better : lowest };
  }

  // Adversário ganhando (ou empatado): mata com a menor carta que dá
  const winner = cards.find((c) => strength(c) > best.s);
  if (winner) return { card: winner };
  const tie = cards.find((c) => strength(c) === best.s);
  if (tie && (h.tricks.length === 0 || h.tricks[0].winnerTeam === team)) return { card: tie };
  return { card: lowest, covered: canCover && Math.random() < 0.5 };
}

// Retorna a ação do robô sentado em `seat`
function botAction(game, seat, order = null) {
  const h = game.hand;
  if (h.phase === 'decision') {
    let sc = handScore(game, seat);
    if (game.n === 4) sc += power(h.hands[(seat + 2) % 4]);
    return { type: 'decide', play: sc >= (game.n === 4 ? 4 : 2.5) };
  }
  if (h.phase === 'raise') {
    const sc = handScore(game, seat) + (Math.random() - 0.5);
    if (sc >= 6 && h.pending.level < LADDER.length - 1) return { type: 'respond', answer: 'raise' };
    if (sc >= 2.4) return { type: 'respond', answer: 'accept' };
    return { type: 'respond', answer: 'run' };
  }
  if (h.phase === 'play') {
    if (game.canRaise(seat)) {
      const sc = handScore(game, seat);
      const bluff = Math.random() < 0.07;
      if ((sc >= 4.5 && h.level === 0) || (sc >= 6 && Math.random() < 0.5) || bluff) return { type: 'raise' };
    }
    return { type: 'play', ...choosePlay(game, seat, order) };
  }
  return null;
}

const BOT_NAMES = ['Zé', 'Tião', 'Chico', 'Lurdinha', 'Dito', 'Nhá Rita'];
const BOT_TAUNTS = ['Truco, marreco!', 'Vai encarar?', 'Desce, que eu tô com a boa!', 'Corre não, sô!', 'Agora o trem vai ficar bão!'];

module.exports = { botAction, power, BOT_NAMES, BOT_TAUNTS };
