// Testes do poker: rode com `npm test`
const assert = require('assert');
const { PokerGame, evaluate, handName, newDeck } = require('../poker.js');
const { botAction } = require('../poker-bots.js');

const E = (s) => evaluate(s.split(' '));
// Ordem das mãos
const ladder = [
  'As Ks Qs Js Ts 2d 3c', // royal
  '9h 8h 7h 6h 5h Ad Ac', // straight flush
  'Ah 5h 4h 3h 2h Kd Kc', // straight flush (roda)
  'Qs Qh Qd Qc 2s 3d 4c', // quadra
  'Ks Kh Kd 2c 2s 3d 4c', // full house
  'Ah Jh 8h 5h 2h Kd Kc', // flush
  'Ts 9h 8d 7c 6s 2d 2c', // sequência
  'As 2h 3d 4c 5s 9d Kc', // sequência roda
  '7s 7h 7d Ac Ks 2d 3c', // trinca
  'Js Jh 4d 4c As 2d 3c', // dois pares
  'Js Jh 4d 5c As 2d 8c', // par
  'As Qh 9d 7c 5s 3d 2c', // carta alta
];
for (let i = 0; i < ladder.length - 1; i++) assert(E(ladder[i]) > E(ladder[i + 1]), `${ladder[i]} devia ganhar de ${ladder[i + 1]}`);
assert.equal(handName(E('Ks Kh Kd 2c 2s 3d 4c')), 'Full house');
assert.equal(handName(E('Ks Kh Kd 2c 2s 2d 4c')), 'Full house'); // duas trincas
assert.equal(handName(E('As 2h 3d 4c 5s 9d Kc')), 'Sequência');
// Desempate por kicker e empate real
assert(E('As Ah Kd 7c 5s 3d 2c') > E('As Ah Qd 7c 5s 3d 2c'));
assert.equal(E('As Kh Qd Jc 9s 3d 2c'), E('Ad Kc Qh Js 9d 3h 2s'));
// Flush com 6 cartas do naipe usa as 5 maiores
assert(E('Ah Kh 9h 5h 3h 2h 4c') > E('Ah Kh 9h 5h 2h 3c 4c'));

// Monta um jogo com cartas escolhidas: hands = {seat: 'Xx Yy'}, board = 5 cartas
function rigged(seats, hands, board, opts = {}) {
  const g = new PokerGame(seats, { dealer: opts.dealer ?? seats[seats.length - 1], stack: opts.stack });
  if (opts.stacks) for (const s in opts.stacks) g.players[s].chips = opts.stacks[s];
  const orig = g.startHand.bind(g);
  g.startHand = () => {
    orig();
    // troca as cartas sorteadas pelas escolhidas
    const used = new Set();
    for (const s in hands) { g.players[s].cards = hands[s].split(' '); hands[s].split(' ').forEach((c) => used.add(c)); }
    board.split(' ').forEach((c) => used.add(c));
    const rest = newDeck().filter((c) => !used.has(c));
    // deck.pop(): queima, flop(3), queima, turn, queima, river
    const b = board.split(' ');
    g.deck = [...rest.slice(0, 10), b[4], 'XX', b[3], 'XX', b[2], b[1], b[0], 'XX'];
  };
  g.startHand();
  return g;
}
const chips = (g) => g.order.map((s) => g.players[s].chips);

// Heads-up: dealer é o small blind e age primeiro no pré-flop
{
  const g = new PokerGame([0, 3], { dealer: 3 });
  g.startHand();
  assert.equal(g.dealer, 0);
  assert.equal(g.sbSeat, 0);
  assert.equal(g.bbSeat, 3);
  assert.equal(g.turn, 0);
  assert.deepEqual(chips(g), [990, 980]);
  assert.equal(g.act(3, 'check'), 'Não é sua vez.');
  assert.equal(g.act(0, 'call'), null);
  assert.equal(g.turn, 3); // big blind ainda pode falar
  assert.equal(g.act(3, 'check'), null);
  assert.equal(g.street, 1);
  assert.equal(g.board.length, 3);
  assert.equal(g.turn, 3); // depois do flop, quem não é dealer começa
}

// Todos desistem: o último leva o pote
{
  const g = new PokerGame([0, 1, 2], { dealer: 2 });
  g.startHand(); // dealer 0, sb 1, bb 2, primeiro a falar 0
  assert.equal(g.turn, 0);
  g.act(0, 'raise', 60);
  g.act(1, 'fold');
  g.act(2, 'fold');
  assert.equal(g.phase, 'done');
  assert.deepEqual(chips(g), [1030, 990, 980]);
}

// Aposta mínima
{
  const g = new PokerGame([0, 1, 2], { dealer: 2 });
  g.startHand();
  assert.match(g.act(0, 'raise', 30), /mínima é 40/);
  assert.equal(g.act(0, 'raise', 40), null);
  assert.match(g.act(1, 'raise', 50), /mínima é 60/);
}

// Showdown: melhor mão ganha
{
  const g = rigged([0, 1], { 0: 'As Ah', 1: 'Ks Kh' }, '2c 7d 9s Jc 3h', { dealer: 1 });
  // dealer 0 (sb), bb 1
  g.act(0, 'call'); g.act(1, 'check');
  for (let i = 0; i < 3; i++) { g.act(1, 'check'); g.act(0, 'check'); }
  assert.equal(g.phase, 'done');
  assert.deepEqual(chips(g), [1020, 980]);
  assert.equal(g.result.pots[0].hand, 'Par');
  assert.equal(g.result.shown[1].hand, 'Par');
}

// Empate divide o pote
{
  const g = rigged([0, 1], { 0: 'As 2d', 1: 'Ad 2h' }, 'Kc Kd Qs Qh Jc', { dealer: 1 });
  g.act(0, 'call'); g.act(1, 'check');
  for (let i = 0; i < 3; i++) { g.act(1, 'check'); g.act(0, 'check'); }
  assert.deepEqual(chips(g), [1000, 1000]);
}

// Pote lateral: o all-in curto só ganha o que pode cobrir
{
  // seat 0 tem 100 e a melhor mão; 1 e 2 têm 1000
  const g = rigged([0, 1, 2], { 0: 'As Ah', 1: 'Ks Kh', 2: 'Qs Qh' }, '2c 7d 9s Jc 3h', { dealer: 2, stacks: { 0: 100 } });
  // dealer 0, sb 1, bb 2, primeiro 0
  g.act(0, 'allin');
  g.act(1, 'raise', 400);
  g.act(2, 'call');
  assert.equal(g.street, 1);
  g.act(1, 'check'); g.act(2, 'check');
  g.act(1, 'check'); g.act(2, 'check');
  g.act(1, 'check'); g.act(2, 'check');
  assert.equal(g.phase, 'done');
  // pote principal 300 para seat 0, lateral 600 para seat 1 (KK > QQ)
  assert.deepEqual(chips(g), [300, 600 + 600, 600]);
  assert.equal(g.result.pots.length, 2);
}

// Todos all-in: a mesa abre sozinha (runout) e as cartas aparecem
{
  const g = rigged([0, 1], { 0: 'As Ah', 1: 'Ks Kh' }, '2c 7d 9s Jc 3h', { dealer: 1 });
  g.act(0, 'allin');
  g.act(1, 'call');
  assert.equal(g.phase, 'runout');
  assert(g.view(0).players.find((p) => p.seat === 1).cards, 'cartas do adversário deviam aparecer');
  while (g.phase === 'runout') g.stepRunout();
  assert.equal(g.board.length, 5);
  assert.equal(g.over, true);
  assert.equal(g.winner, 0);
  assert.deepEqual(chips(g), [2000, 0]);
}

// Cartas dos outros ficam escondidas
{
  const g = new PokerGame([0, 1, 2]);
  g.startHand();
  const v = g.view(0);
  assert(v.players.find((p) => p.seat === 0).cards);
  assert.equal(v.players.find((p) => p.seat === 1).cards, null);
  assert.equal(g.view(null).players.every((p) => p.cards === null), true);
}

// Fichas nunca somem: torneios inteiros entre robôs
let hands = 0;
for (let t = 0; t < 40; t++) {
  const n = 2 + (t % 7);
  const seats = [...Array(8).keys()].sort(() => Math.random() - 0.5).slice(0, n);
  const g = new PokerGame(seats);
  const total = n * 1000;
  let guard = 0;
  while (!g.over && guard++ < 3000) {
    g.startHand();
    hands++;
    let steps = 0;
    while (g.phase !== 'done' && steps++ < 500) {
      if (g.phase === 'runout') { g.stepRunout(); continue; }
      const a = botAction(g, g.turn);
      const err = g.act(g.turn, a.type, a.amount);
      assert.equal(err, null, `robô fez jogada inválida: ${JSON.stringify(a)} ${err}`);
    }
    assert.equal(g.phase, 'done');
    const sum = g.order.reduce((a, s) => a + g.players[s].chips, 0);
    assert.equal(sum, total, 'fichas sumiram ou apareceram');
  }
  assert(g.over, 'torneio não terminou');
}

console.log(`Poker: todos os testes passaram (${hands} mãos de robôs).`);
