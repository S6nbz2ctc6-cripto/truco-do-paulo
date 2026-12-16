// Testes das regras: rode com `npm test`
const assert = require('assert');
const { TrucoGame, strength, newDeck } = require('../game.js');

// Baralho: A, 2, 3, J, Q, K nos 4 naipes + 4♣, 7♥, 7♦ e o coringa = 28 cartas
const deck = newDeck();
assert.equal(deck.length, 28);
assert.equal(new Set(deck).size, 28);
for (const c of deck) assert(strength(c) > 0, 'carta sem força: ' + c);
for (const c of ['4o', '4e', '4c', '7e', '7p', '5o', '6o']) assert(!deck.includes(c), 'não devia ter ' + c);

// Ordem das manilhas: Zap > 7 copas > Espadilha > 7 ouros > Três e meio (coringa) > 3
const order = ['4p', '7c', 'Ae', '7o', 'JK', '3o', '2o', 'Ao', 'Ko', 'Jo', 'Qo'];
for (let i = 0; i < order.length - 1; i++) {
  assert(strength(order[i]) > strength(order[i + 1]), `${order[i]} devia ganhar de ${order[i + 1]}`);
}
assert.equal(strength('3o'), strength('3e')); // naipe não desempata as comuns

// Monta um jogo com as cartas escolhidas (seat 0 começa).
// Por padrão simula uma mão do meio da partida (sem pomada e cheiro).
function game(n, hands, firstHand = false) {
  const g = new TrucoGame(n, 0);
  g.events = [];
  g.dealer = n - 2;
  g.handNumber = firstHand ? 0 : 1;
  g.startHand([].concat(...hands));
  return g;
}

// 1x1: seat0 ganha duas
let g = game(2, [['3o', '2o', 'Ao'], ['Qo', 'Jo', 'Ko']]);
assert.equal(g.hand.turn, 0);
g.play(0, '3o'); g.play(1, 'Qo'); assert.equal(g.hand.tricks[0].winnerTeam, 0);
g.play(0, '2o'); g.play(1, 'Jo'); assert.deepEqual(g.score, [1, 0]); assert.equal(g.hand.phase, 'done');

// coringa ganha do 3 e perde do 7 de ouros
g = game(2, [['3o', 'JK', 'Qe'], ['3e', '7o', 'Ke']]);
g.play(0, '3o'); g.play(1, '3e'); assert.equal(g.hand.tricks[0].winnerTeam, null); // empate
g.play(0, 'JK'); g.play(1, '7o'); assert.deepEqual(g.score, [0, 1]);

// empate na primeira, segunda decide
g = game(2, [['3o', 'Qo', 'Jo'], ['3e', 'Ae', 'Ko']]);
g.play(0, '3o'); g.play(1, '3e'); assert.equal(g.hand.tricks[0].winnerTeam, null);
g.play(0, 'Qo'); g.play(1, 'Ae'); assert.deepEqual(g.score, [0, 1]);

// truco, seis, correr
g = game(2, [['3o', 'Qo', 'Jo'], ['3e', 'Ko', 'Je']]);
assert.equal(g.raise(0), null); assert.equal(g.respond(1, 'raise'), null); // seis
assert.equal(g.hand.value, 3); assert.notEqual(g.respond(1, 'accept'), null);
assert.equal(g.respond(0, 'run'), null); assert.deepEqual(g.score, [0, 3]);

// truco aceito vale 3, seis vale 6; o mesmo time não aumenta de novo
g = game(2, [['3o', 'Qo', 'Jo'], ['3e', 'Ko', 'Je']]);
g.raise(0); g.respond(1, 'accept'); assert.equal(g.hand.value, 3); assert.notEqual(g.raise(0), null);
g.play(0, '3o'); assert.equal(g.raise(1), null); g.respond(0, 'accept'); assert.equal(g.hand.value, 6);

// correr do truco: quem pediu ganha 1
g = game(2, [['3o', 'Qo', 'Jo'], ['3e', 'Ko', 'Je']]);
g.raise(0); g.respond(1, 'run'); assert.deepEqual(g.score, [1, 0]);

// tento de pomada e cheiro: a 1ª mão da partida vale +1 para quem ganhar
g = game(2, [['3o', '2o', 'Ao'], ['Qo', 'Jo', 'Ko']], true);
assert.equal(g.handNumber, 1); assert.equal(g.view(0).pomada, 1);
g.play(0, '3o'); g.play(1, 'Qo'); g.play(0, '2o'); g.play(1, 'Jo');
assert.deepEqual(g.score, [2, 0]); assert.equal(g.hand.result.pomada, 1);
g.startHand(); assert.equal(g.view(0).pomada, 0);
// pomada também conta com truco e quando o outro corre
g = game(2, [['3o', 'Qo', 'Jo'], ['3e', 'Ko', 'Je']], true);
g.raise(0); g.respond(1, 'run'); assert.deepEqual(g.score, [2, 0]);
g = game(2, [['3o', 'Qo', 'Jo'], ['3e', 'Ko', 'Je']], true);
g.raise(0); g.respond(1, 'accept'); g.play(0, '3o'); g.play(1, '3e'); g.play(0, 'Qo'); g.play(1, 'Ko');
assert.deepEqual(g.score, [0, 4]);

// coberta na primeira rodada é proibida
assert.notEqual(game(2, [['3o', 'Qo', 'Jo'], ['3e', 'Ko', 'Je']]).play(0, '3o', true), null);

// 2x2: parceiros e mão de onze
const h4 = [['3o', 'Qo', 'Jo'], ['Ke', 'Ko', 'Je'], ['Ac', 'Jc', 'Qc'], ['Qe', '2e', '2c']];
g = game(4, h4);
g.play(0, '3o'); g.play(1, 'Ke'); g.play(2, 'Ac'); g.play(3, 'Qe');
assert.equal(g.hand.tricks[0].winnerTeam, 0); assert.equal(g.hand.turn, 0);
g.score = [11, 3]; g.startHand([].concat(...h4));
assert.equal(g.hand.phase, 'decision'); assert.deepEqual(g.view(0).partnerHand, ['Ac', 'Jc', 'Qc']); assert.equal(g.view(1).partnerHand, null);
assert.notEqual(g.decide(1, true), null); g.decide(2, false); assert.deepEqual(g.score, [11, 4]);
g.startHand(); g.decide(0, true); assert.equal(g.hand.value, 3); assert.equal(g.canRaise(g.hand.turn), false);

// com 10 pontos ainda não é mão de onze
g.score = [10, 3]; g.startHand(); assert.equal(g.hand.phase, 'play');
// os dois com 11: mão de ferro, sem truco
g.score = [11, 11]; g.startHand(); assert.equal(g.hand.phase, 'play'); assert.equal(g.canRaise(g.hand.turn), false);

// fim de jogo
g = game(2, [['3o', '2o', 'Ao'], ['Qo', 'Jo', 'Ko']]);
g.hand.value = 12; g.play(0, '3o'); g.play(1, 'Qo'); g.play(0, '2o'); g.play(1, 'Jo');
assert(g.over && g.winner === 0);

// 200 partidas aleatórias até o fim, sem travar
for (let k = 0; k < 200; k++) {
  const n = k % 2 ? 2 : 4;
  const r = new TrucoGame(n, k % n);
  let guard = 0;
  while (!r.over && guard++ < 5000) {
    const h = r.hand;
    if (h.phase === 'done') { r.startHand(); continue; }
    if (h.phase === 'decision') { r.decide(h.maoDeDez, Math.random() < 0.7); continue; }
    if (h.phase === 'raise') {
      const s = (h.pending.bySeat + 1) % n;
      const a = ['accept', 'run', 'raise'][Math.floor(Math.random() * 3)];
      if (r.respond(s, a)) r.respond(s, 'accept');
      continue;
    }
    if (Math.random() < 0.1 && r.canRaise(h.turn)) { r.raise(h.turn); continue; }
    const c = h.hands[h.turn][0];
    assert.equal(r.play(h.turn, c, h.tricks.length > 0 && Math.random() < 0.1), null);
  }
  assert(r.over, 'jogo não terminou');
}
console.log('Todos os testes passaram');
