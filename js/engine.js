// Pure game rules for two-player, six-card cribbage. No DOM, no network. Every action takes a state
// and returns a new one, or throws RuleError with a message that is fit to show to a player.
//
// Phones retry when the signal is bad, so an action that has already happened returns the state unchanged.

export class RuleError extends Error {}

export const TARGET = 121;
export const MAX_PLAYERS = 2;
const LOG_SIZE = 40;

// A card is a number from 0 to 51.
export const suitOf = (id) => Math.floor(id / 13); // 0 clubs, 1 diamonds, 2 hearts, 3 spades
export const rankOf = (id) => (id % 13) + 1; // ace 1 ... king 13
export const valueOf = (id) => Math.min(10, rankOf(id));

const clone = (s) => JSON.parse(JSON.stringify(s));
const sum = (a) => a.reduce((x, y) => x + y, 0);
const total = (cards) => sum(cards.map(valueOf));
export const sortCards = (cards) => [...cards].sort((a, b) => rankOf(a) - rankOf(b) || a - b);

function shuffledDeck(rnd) {
  const a = Array.from({ length: 52 }, (_, i) => i);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------- counting ----------

const inARow = (cards) => {
  const r = cards.map(rankOf).sort((a, b) => a - b);
  return r.every((n, i) => !i || n === r[i - 1] + 1);
};

function subsets(cards) {
  const all = [];
  for (let bits = 1; bits < 1 << cards.length; bits++) all.push(cards.filter((_, i) => bits & (1 << i)));
  return all;
}

const PAIRS = { 2: ['pair', 2], 3: ['three of a kind', 6], 4: ['four of a kind', 12] };

/** Count a hand or crib. Returns { points, items: [{ what, cards, points }] } in the order people say it. */
export function countHand(four, starter, isCrib = false) {
  const cards = sortCards([...four, starter]);
  const sets = subsets(cards);
  const items = sets.filter((c) => total(c) === 15).map((c) => ({ what: 'fifteen', cards: c, points: 2 }));
  for (const n of [5, 4, 3]) {
    const runs = sets.filter((c) => c.length === n && inARow(c));
    if (!runs.length) continue;
    items.push(...runs.map((c) => ({ what: `run of ${n}`, cards: c, points: n })));
    break;
  }
  for (let r = 1; r <= 13; r++) {
    const same = cards.filter((c) => rankOf(c) === r);
    if (same.length > 1) items.push({ what: PAIRS[same.length][0], cards: same, points: PAIRS[same.length][1] });
  }
  if (four.every((c) => suitOf(c) === suitOf(four[0]))) {
    if (suitOf(starter) === suitOf(four[0])) items.push({ what: 'flush', cards, points: 5 });
    else if (!isCrib) items.push({ what: 'flush', cards: sortCards(four), points: 4 });
  }
  const jack = four.find((c) => rankOf(c) === 11 && suitOf(c) === suitOf(starter));
  if (jack !== undefined) items.push({ what: 'his nobs', cards: [jack], points: 1 });
  return { points: sum(items.map((i) => i.points)), items };
}

/** Points for the last card of `cards`, the cards played since the count was last 0. */
export function pegPoints(cards) {
  const why = [];
  let points = 0;
  const score = (what, n) => { why.push(what); points += n; };
  const count = total(cards);
  if (count === 15) score('fifteen', 2);
  if (count === 31) score('thirty-one', 2);
  let same = 1;
  while (same < cards.length && rankOf(cards.at(-1 - same)) === rankOf(cards.at(-1))) same++;
  if (same > 1) score(...PAIRS[same]);
  for (let n = cards.length; n >= 3; n--) {
    if (inARow(cards.slice(-n))) { score(`run of ${n}`, n); break; }
  }
  return { points, why };
}

// ---------- table and lobby ----------

export function newGame() {
  return {
    game: 'cribbage', phase: 'lobby', stage: null, players: [], dealer: null, hands: {}, left: {}, crib: [],
    starter: null, pile: [], from: 0, turn: null, said: null, score: {}, back: {}, ready: {}, wins: {},
    round: 0, match: 0, t: 0, log: [], show: null, result: null,
  };
}

const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function addPlayer(state, player) {
  const s = clone(state);
  const name = player.name.trim().slice(0, 14);
  if (!name) throw new RuleError('Please type your name.');
  if (s.players.some((p) => p.id === player.id)) return s;
  if (s.players.length >= MAX_PLAYERS) throw new RuleError('This game already has two players.');
  if (s.players.some((p) => sameName(p.name, name))) {
    throw new RuleError(`There is already a ${name} here. If that’s you, tap your name in the list instead.`);
  }
  s.players.push({ id: player.id, name });
  s.wins[player.id] = 0;
  return s;
}

/** Ends whatever was being played, because nobody can play alone. The other player keeps their seat. */
export function removePlayer(state, pid) {
  if (!state.players.some((p) => p.id === pid)) return state;
  const players = state.players.filter((p) => p.id !== pid);
  return {
    ...newGame(), t: state.t + 1, players, wins: Object.fromEntries(players.map((p) => [p.id, 0])),
    ...(state.slack && { slack: state.slack }),
  };
}

export const otherPlayer = (s, pid) => s.players.find((p) => p.id !== pid)?.id ?? null;

function note(s, k, more = {}) {
  s.log = [...s.log, { k, t: s.t, round: s.round, ...more }].slice(-LOG_SIZE);
}

/** Moves the back peg in front, as on a real board. True if that wins the game. */
function peg(s, pid, points) {
  if (points) {
    s.back[pid] = s.score[pid];
    s.score[pid] = Math.min(TARGET, s.score[pid] + points);
  }
  if (s.score[pid] < TARGET) return false;
  const loser = otherPlayer(s, pid);
  const behind = s.score[loser];
  s.phase = 'over';
  s.turn = null;
  s.ready = {};
  s.wins[pid]++;
  s.result = { winner: pid, skunk: behind <= 60 ? 2 : behind <= 90 ? 1 : 0 };
  return true;
}

export function startMatch(state, rnd = Math.random) {
  if (state.phase === 'play') return state;
  if (state.players.length < 2) throw new RuleError('You need two players.');
  const s = clone(state);
  const ids = s.players.map((p) => p.id);
  s.t++; s.match++; s.log = []; s.round = 0; s.phase = 'play';
  if (s.result) {
    s.dealer = otherPlayer(s, s.result.winner); // the loser deals first next time
  } else {
    let cut; // lowest card deals first
    do cut = shuffledDeck(rnd).slice(0, 2); while (rankOf(cut[0]) === rankOf(cut[1]));
    s.dealer = ids[rankOf(cut[0]) < rankOf(cut[1]) ? 0 : 1];
    note(s, 'cut', { pid: s.dealer, cards: { [ids[0]]: cut[0], [ids[1]]: cut[1] } });
  }
  for (const id of ids) { s.score[id] = 0; s.back[id] = 0; }
  s.result = null;
  deal(s, rnd);
  return s;
}

function deal(s, rnd) {
  const deck = shuffledDeck(rnd);
  s.round++;
  s.stage = 'discard';
  s.hands = {}; s.left = {}; s.crib = []; s.pile = []; s.from = 0;
  s.ready = {}; s.show = null; s.turn = null; s.said = null;
  for (const p of s.players) s.hands[p.id] = sortCards(deck.splice(0, 6));
  s.next = deck[0]; // what the cut will turn up
  s.starter = null;
  note(s, 'deal', { pid: s.dealer });
}

// ---------- a hand ----------

export const hasDiscarded = (s, pid) => s.hands[pid]?.length === 4;
export const currentCards = (s) => s.pile.slice(s.from).map((p) => p.c);
export const currentCount = (s) => total(currentCards(s));
export const fits = (s, card) => currentCount(s) + valueOf(card) <= 31;
const canPlay = (s, pid) => s.left[pid].some((c) => fits(s, c));

/** Is the game waiting for this person? */
export function awaits(s, pid) {
  if (s.phase === 'over') return !s.ready[pid] && !!s.ready[otherPlayer(s, pid)];
  if (s.phase !== 'play') return false;
  if (s.stage === 'discard') return !hasDiscarded(s, pid);
  if (s.stage === 'peg') return s.turn === pid;
  return !s.ready[pid];
}

export function discard(state, pid, cards) {
  if (state.phase !== 'play' || state.stage !== 'discard' || hasDiscarded(state, pid)) return state;
  const s = clone(state);
  if (new Set(cards).size !== 2 || cards.some((c) => !s.hands[pid].includes(c))) throw new RuleError('Choose two cards for the crib.');
  s.t++;
  s.hands[pid] = s.hands[pid].filter((c) => !cards.includes(c));
  s.crib.push(...cards);
  note(s, 'toss', { pid });
  if (s.crib.length < 4) return s;
  s.crib = sortCards(s.crib);
  s.starter = s.next;
  s.stage = 'peg';
  s.left = clone(s.hands);
  s.turn = otherPlayer(s, s.dealer);
  note(s, 'starter', { c: s.starter });
  if (rankOf(s.starter) === 11) {
    note(s, 'heels', { pid: s.dealer, points: 2 });
    peg(s, s.dealer, 2);
  }
  return s;
}

export function playCard(state, pid, card) {
  if (state.pile.some((p) => p.c === card)) return state;
  if (state.phase !== 'play' || state.stage !== 'peg') throw new RuleError('You can’t play a card right now.');
  if (state.turn !== pid) throw new RuleError('It’s not your turn.');
  if (!state.left[pid].includes(card)) throw new RuleError('That isn’t one of your cards.');
  if (!fits(state, card)) throw new RuleError('That would go past 31.');
  const s = clone(state);
  const other = otherPlayer(s, pid);
  s.t++;
  s.left[pid] = s.left[pid].filter((c) => c !== card);
  s.pile.push({ c: card, pid });
  const { points, why } = pegPoints(currentCards(s));
  const count = currentCount(s);
  note(s, 'play', { pid, c: card, count, points, why });
  if (peg(s, pid, points)) return s;

  // "Go" is said for people: there is never a choice about it.
  if (count < 31) {
    if (canPlay(s, other)) { s.turn = other; return s; }
    if (s.left[other].length && s.said !== other) { s.said = other; note(s, 'go', { pid: other, count }); }
    if (canPlay(s, pid)) return s;
    const last = !s.left[pid].length && !s.left[other].length;
    note(s, 'last', { pid, points: 1, why: [last ? 'last card' : 'go'] });
    if (peg(s, pid, 1)) return s;
  }
  s.from = s.pile.length;
  s.said = null;
  if (s.left[other].length) s.turn = other;
  else if (s.left[pid].length) s.turn = pid;
  else showHands(s);
  return s;
}

/** Counts everything at once, in the proper order. Screens then reveal it one step at a time. */
function showHands(s) {
  const now = () => ({ score: { ...s.score }, back: { ...s.back } });
  const first = otherPlayer(s, s.dealer);
  s.stage = 'show';
  s.turn = null;
  s.show = { before: now(), steps: [] };
  for (const [pid, crib] of [[first, false], [s.dealer, false], [s.dealer, true]]) {
    const cards = crib ? s.crib : s.hands[pid];
    const { points, items } = countHand(cards, s.starter, crib);
    note(s, 'show', { pid, crib, points });
    const won = peg(s, pid, points);
    s.show.steps.push({ pid, crib, cards, points, items, after: now() });
    if (won) return;
  }
}

/** Both people say when they have finished looking, then the next hand (or game) is dealt. */
export function ready(state, pid, rnd = Math.random) {
  const looking = state.phase === 'over' || (state.phase === 'play' && state.stage === 'show');
  if (!looking || state.ready[pid]) return state;
  const s = clone(state);
  s.ready[pid] = true;
  if (!s.players.every((p) => s.ready[p.id])) return s;
  if (s.phase === 'over') return startMatch(s, rnd);
  s.t++;
  s.dealer = otherPlayer(s, s.dealer);
  deal(s, rnd);
  return s;
}
