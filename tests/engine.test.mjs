import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as E from '../js/engine.js';

const RANKS = 'A23456789TJQK', SUITS = 'cdhs';
const C = (t) => SUITS.indexOf(t[1]) * 13 + RANKS.indexOf(t[0]);
const cards = (text) => text.split(' ').map(C);
const count = (four, starter, crib) => E.countHand(cards(four), C(starter), crib).points;
const pegs = (text) => E.pegPoints(cards(text)).points;

const lobby = () => ['a', 'b'].reduce((s, id) => E.addPlayer(s, { id, name: id.toUpperCase() }), E.newGame());
/** A hand ready for pegging: b deals, so a leads. */
const pegging = (a, b, { starter = 'Kd', score = [0, 0] } = {}) => {
  const s = E.startMatch(lobby());
  Object.assign(s, { stage: 'peg', dealer: 'b', turn: 'a', starter: C(starter), hands: { a: cards(a), b: cards(b) }, left: { a: cards(a), b: cards(b) }, crib: cards('2c 4d 6h 8s'), score: { a: score[0], b: score[1] } });
  return s;
};
const run = (s, moves) => moves.split(' ').reduce((x, m) => E.playCard(x, m[0], C(m.slice(1))), s);

test('the three version numbers agree', () => {
  const number = (file, re) => Number(re.exec(fs.readFileSync(new URL(`../js/${file}`, import.meta.url), 'utf8'))[1]);
  const version = number('version.js', /VERSION = (\d+)/);
  assert.deepEqual([E.RULES, number('app.js', /mixed = \[(\d+),/)], [version, version]);
});
test('a card led early and then lost by old rules can be led again', () => {
  const s = { ...pegging('Tc 9c 2c 5c', 'Td Qd 8d 7d'), early: C('Tc') };
  assert.equal(E.playCard(s, 'a', C('Tc')).pile.length, 1);
});
test('well-known hands', () => {
  assert.equal(count('5c 5d 5h Js', '5s'), 29);
  assert.equal(count('5c 5d 5h 5s', 'Jc'), 28);
  assert.equal(count('7c 7d 8h 8s', '9c'), 24);
  assert.equal(count('4c 5d 5h 6s', '6c'), 24);
  assert.equal(count('7c 8d 8h 9s', 'Kc'), 12);
  assert.equal(count('2c 4d 6h 8s', 'Kc'), 0);
  assert.equal(count('Ac 2d 3h 4s', '5c'), 7);
  assert.equal(count('3c 3d 3h 4s', '5c'), 21);
});
test('no hand counts 19, 25, 26 or 27, and the best is 29', () => {
  const seen = new Set();
  let seed = 1;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < 60000; i++) {
    const five = new Set();
    while (five.size < 5) five.add(Math.floor(rnd() * 52));
    const [s, ...four] = five;
    seen.add(E.countHand(four, s).points);
  }
  for (const n of [19, 25, 26, 27]) assert.ok(!seen.has(n), `${n}`);
  assert.ok(Math.max(...seen) <= 29);
});
test('flushes and his nobs', () => {
  assert.equal(count('2h 4h 6h 8h', 'Kc'), 4);
  assert.equal(count('2h 4h 6h 8h', 'Kh'), 5);
  assert.equal(count('2h 4h 6h 8h', 'Kc', true), 0);
  assert.equal(count('2h 4h 6h 8h', 'Kh', true), 5);
  assert.equal(count('2c 4h 6s Jd', '8d'), 1);
  assert.equal(count('2c 4h 6s 8d', 'Jd'), 0);
});
test('ace is low only', () => assert.equal(count('Ac Qd Kh 7s', '9c'), 0));
test('pegging points', () => {
  assert.equal(pegs('7c 8d'), 2);
  assert.equal(pegs('7c 7d'), 2);
  assert.equal(pegs('7c 7d 7h'), 6);
  assert.equal(pegs('7c 7d 7h 7s'), 12);
  assert.equal(pegs('Kc Qd'), 0);
  assert.equal(pegs('4c 6d 5h'), 5); // fifteen and a run
  assert.equal(pegs('3c 5d 4h 2s'), 4);
  assert.equal(pegs('3c 4d 4h 5s'), 0); // the pair breaks the run
  assert.equal(pegs('4c 5d 6h 4s'), 3);
  assert.equal(pegs('2c 3d 3h 4s 5c'), 3);
  assert.equal(pegs('Kc Qd Jh As'), 2);
});
test('only two can play', () => {
  assert.throws(() => E.addPlayer(lobby(), { id: 'c', name: 'C' }), /two players/);
  assert.throws(() => E.startMatch(E.addPlayer(E.newGame(), { id: 'a', name: 'A' })), /two players/);
  assert.throws(() => E.addPlayer(E.addPlayer(E.newGame(), { id: 'a', name: 'Al' }), { id: 'b', name: ' al ' }), /already/);
});
test('the lowest cut deals first', () => {
  for (let i = 0; i < 50; i++) {
    const s = E.startMatch(lobby());
    const { cards: cut } = s.log.find((e) => e.k === 'cut');
    assert.ok(E.rankOf(cut[s.dealer]) < E.rankOf(cut[E.otherPlayer(s, s.dealer)]));
  }
});
test('discarding, in either order, then the starter', () => {
  let s = E.startMatch(lobby());
  s.next = C('5h');
  s.hands = { a: cards('2c 3c 4c 6c 7c 8c'), b: cards('2d 3d 4d 6d 7d 8d') };
  s.dealer = 'b';
  assert.throws(() => E.discard(s, 'a', cards('2c 2d')), /two cards/);
  assert.throws(() => E.discard(s, 'a', cards('2c 2c')), /two cards/);
  s = E.discard(s, 'a', cards('2c 3c'));
  assert.ok(E.hasDiscarded(s, 'a') && E.awaits(s, 'b') && s.starter === null);
  assert.equal(E.discard(s, 'a', cards('4c 6c')), s); // a retry changes nothing
  s = E.discard(s, 'b', cards('2d 3d'));
  assert.equal(s.stage, 'peg');
  assert.equal(s.turn, 'a');
  assert.equal(s.crib.length, 4);
});
test('his heels: a jack starter gives the dealer 2, and can win', () => {
  let s = E.startMatch(lobby());
  s.next = C('Jh'); s.hands = { a: cards('2c 3c 4c 6c 7c 8c'), b: cards('2d 3d 4d 6d 7d 8d') }; s.dealer = 'b';
  s = E.discard(s, 'a', cards('2c 3c'));
  assert.equal(E.discard(s, 'b', cards('2d 3d')).score.b, 2);
  s.score.b = 119;
  const won = E.discard(s, 'b', cards('2d 3d'));
  assert.equal(won.phase, 'over');
  assert.equal(won.result.winner, 'b');
});
test('go: the other player carries on, takes 1, and the go-er leads', () => {
  let s = run(pegging('Tc 9c 2c Ac', 'Td 9d 8d 7d'), 'aTc bTd a9c'); // 29: b can't go
  assert.equal(s.turn, 'a');
  assert.equal(s.log.at(-1).k, 'go');
  assert.throws(() => E.playCard(s, 'b', C('9d')), /not your turn/);
  s = E.playCard(s, 'a', C('Ac')); // 30: neither can play
  assert.equal(s.score.a, 1);
  assert.equal(s.turn, 'b');
  assert.equal(E.currentCount(s), 0);
  assert.equal(s.log.filter((e) => e.k === 'go').length, 1);
});
test('31 is 2 points, not 3, and starts again', () => {
  const s = run(pegging('Tc 9c Ac 2c', 'Td 9d 8d 7d'), 'aTc bTd a9c a2c');
  assert.equal(s.score.a, 2);
  assert.equal(E.currentCount(s), 0);
  assert.equal(s.turn, 'b');
});
test('can’t go past 31; a repeated card changes nothing', () => {
  const s = run(pegging('Tc 9c 2c 5c', 'Td Ad 2d 7d'), 'aTc bTd');
  const t = E.playCard(s, 'a', C('9c'));
  assert.throws(() => E.playCard(t, 'b', C('7d')), /past 31/);
  assert.equal(E.playCard(t, 'a', C('9c')), t);
});
test('a whole hand: last card, then hands counted in order', () => {
  // T T(20,pair b2) 6(26) 5(31,b2) | 6? a: 9 b: 4 a: 3 b: K
  let s = run(pegging('Tc 6c 9c 3c', 'Td 5d 4d Kh'), 'aTc bTd a6c b5d a9c b4d'); // with one card each, those play themselves
  assert.equal(s.stage, 'show');
  assert.equal(s.pile.length, 8);
  assert.equal(s.log.filter((e) => e.k === 'last').at(-1).why[0], 'last card');
  assert.equal(s.show.before.score.b, 2 + 2 + 1);
  assert.deepEqual(s.show.steps.map((x) => [x.pid, x.crib]), [['a', false], ['b', false], ['b', true]]);
  assert.deepEqual(s.show.steps.at(-1).after.score, s.score);
  const counting = s;
  s = E.ready(s, 'a'); // a goes on without waiting for b
  assert.equal(s.stage, 'discard');
  assert.equal(s.dealer, 'a');
  assert.equal(E.ready(s, 'b'), s);
  for (const k of ['stage', 'show', 'starter', 'pile', 'dealer', 'crib', 'round', 't', 'log', 'score', 'left', 'turn']) assert.deepEqual(E.seenBy(s, 'b')[k], counting[k], k);
  assert.equal(E.seenBy(s, 'b', true), s);
  assert.equal(E.seenBy(E.discard(s, 'a', s.hands.a.slice(0, 2)), 'b').round, 1);
});
test('a last card plays itself, but a choice of two does not', () => {
  const s = run(pegging('Tc 6c 9c 3c', 'Td 5d 4d Kh'), 'aTc bTd a6c b5d a9c');
  assert.deepEqual([s.left.a.length, s.left.b.length, s.turn], [1, 2, 'b']);
});
test('the only card that fits plays itself', () => {
  // At 30 only the ace fits, and the other player leads next.
  let s = run(pegging('Td Qd 5h 6h', 'Ks As Kc Kh'), 'aTd bKs aQd');
  assert.deepEqual([s.pile.at(-1), s.turn, s.score.b, E.currentCount(s)], [{ c: C('As'), pid: 'b' }, 'a', 2, 0]);
  assert.equal(E.playCard(s, 'a', C('Qd')), s); // a retry changes nothing
  // After a go, the same goes for whoever carries on.
  s = run(pegging('Tc 9c 2c 5c', 'Td 9d 8d 7d'), 'aTc bTd a9c');
  assert.deepEqual([s.pile.at(-1).c, s.score.a, s.turn], [C('2c'), 2, 'b']);
  // With two that fit there is a choice.
  s = run(pegging('Td 9d 5h 6h', 'Ks As 2c Kh'), 'aTd bKs a9d');
  assert.deepEqual([s.pile.length, s.turn], [3, 'b']);
});
const choosing = (next, score = 0) => {
  const s = E.startMatch(lobby());
  return Object.assign(s, { next: C(next), dealer: 'b', hands: { a: cards('2c 3c 4c 6c 7c 8c'), b: cards('2d 3d 4d 6d 7d 8d') }, score: { a: 0, b: score } });
};
test('leading while the dealer is still choosing', () => {
  let s = E.discard(choosing('Jh'), 'a', cards('2c 3c'));
  assert.ok(E.awaits(s, 'a') && E.awaits(s, 'b'));
  const ahead = E.seenBy(s, 'a');
  assert.deepEqual([ahead.stage, ahead.turn, ahead.starter, ahead.score.b], ['peg', 'a', C('Jh'), 2]);
  assert.equal(E.seenBy(s, 'b'), s);
  assert.throws(() => E.playCard(s, 'a', C('2c')), /your cards/);
  assert.throws(() => E.playCard(s, 'b', C('2d')), /right now/);
  s = E.playCard(s, 'a', C('7c'));
  assert.equal(E.playCard(s, 'a', C('7c')), s);
  assert.throws(() => E.playCard(s, 'a', C('8c')), /right now/);
  assert.ok(!E.awaits(s, 'a') && E.awaits(s, 'b'));
  // Nothing the dealer is shown says what was led or turned up.
  assert.deepEqual([s.starter, s.pile, s.score.b, s.log.at(-1).k, s.log.at(-1).c], [null, [], 0, 'lead', undefined]);
  const led = E.seenBy(s, 'a');
  assert.deepEqual([led.pile, led.turn, led.left.a.length], [[{ c: C('7c'), pid: 'a' }], 'b', 3]);
  s = E.discard(s, 'b', cards('2d 3d'));
  assert.deepEqual([s.stage, s.turn, s.pile, s.score.b, s.early], ['peg', 'b', led.pile, 2, null]);
  assert.deepEqual(s.log.slice(-3).map((e) => e.k), ['starter', 'heels', 'play']);
});
test('no lead when a jack is about to win it for the dealer', () => {
  const s = E.discard(choosing('Jh', 119), 'a', cards('2c 3c'));
  assert.ok(!E.awaits(s, 'a') && E.seenBy(s, 'a') === s);
  assert.equal(E.discard(s, 'b', cards('2d 3d')).result.winner, 'b');
});
test('the dealer choosing first changes nothing', () => {
  const s = E.discard(choosing('5h'), 'b', cards('2d 3d'));
  assert.ok(E.awaits(s, 'a') && !E.awaits(s, 'b') && E.seenBy(s, 'b') === s);
});
test('the first to count wins, even if the dealer has more', () => {
  const s = run(pegging('Tc 6c 9c 5c', 'Td 5d 4d Kh', { score: [119, 110] }), 'aTc bTd a6c b5d a9c b4d a5c bKh');
  assert.equal(s.phase, 'over');
  assert.equal(s.result.winner, 'a');
  assert.equal(s.show.steps.length, 1);
  assert.equal(s.score.a, 121);
});
test('winning while pegging ends the game at once; skunks', () => {
  const s = run(pegging('Tc 6c 9c 5c', 'Td 5d 4d Kh', { score: [90, 119] }), 'aTc bTd');
  assert.deepEqual([s.phase, s.result.winner, s.result.skunk, s.show, s.wins.b], ['over', 'b', 1, null, 1]);
  assert.equal(run(pegging('Tc 6c 9c 5c', 'Td 5d 4d Kh', { score: [91, 119] }), 'aTc bTd').result.skunk, 0);
  assert.equal(run(pegging('Tc 6c 9c 5c', 'Td 5d 4d Kh', { score: [60, 119] }), 'aTc bTd').result.skunk, 2);
  const again = E.ready(E.ready(s, 'a'), 'b');
  assert.deepEqual([again.phase, again.dealer, again.score.b, again.match, again.wins.b], ['play', 'a', 0, 2, 1]);
});
test('removing a player goes back to the lobby and keeps Slack', () => {
  const s = E.removePlayer({ ...E.startMatch(lobby()), slack: { url: 'x' } }, 'b');
  assert.deepEqual([s.phase, s.players.length, s.slack.url], ['lobby', 1, 'x']);
});
test('hundreds of random games all finish properly', () => {
  for (let g = 0; g < 300; g++) {
    let s = E.startMatch(lobby());
    for (let i = 0; s.phase === 'play'; i++) {
      assert.ok(i < 2000, 'never ended');
      const who = s.players.map((p) => p.id).filter((id) => E.awaits(s, id));
      assert.ok(who.length, 'nobody can move');
      const pid = who[Math.floor(Math.random() * who.length)];
      if (s.stage === 'discard' && E.hasDiscarded(s, pid)) s = E.playCard(s, pid, s.hands[pid][0]);
      else if (s.stage === 'discard') s = E.discard(s, pid, s.hands[pid].slice(0, 2));
      else if (s.stage === 'show') s = E.ready(s, pid);
      else {
        const ok = s.left[pid].filter((c) => E.fits(s, c));
        assert.ok(ok.length, 'has a turn but no card');
        assert.ok(ok.length > 1, 'was asked to play the only card that fits');
        s = E.playCard(s, pid, ok[Math.floor(Math.random() * ok.length)]);
      }
      if (s.stage !== 'discard') assert.equal(new Set([...s.hands.a, ...s.hands.b, ...s.crib, s.starter]).size, 13);
      assert.ok(JSON.stringify(s).length < 20000 - 1500, 'too big for the database');
    }
    assert.equal(s.score[s.result.winner], E.TARGET);
    assert.ok(s.score[E.otherPlayer(s, s.result.winner)] < E.TARGET);
  }
});
