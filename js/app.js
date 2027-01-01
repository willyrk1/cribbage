import * as E from './engine.js';
import { Room, createRoom, cleanCode, dbUrl, peekGame } from './net.js';
import * as motion from './motion.js';
import * as slack from './slack.js';
import { boardSvg } from './board.js';
import { newer, askSite, justTried, update } from './update.js';
import { VERSION } from './version.js';

/** A browser can have kept some older files. Old rules with a new version number once lost a card, so nobody plays like that. */
const mixed = [5, E.RULES].some((v) => v !== VERSION);

const $ = (s, el = document) => el.querySelector(s);
const app = $('#app');
const dialog = $('#dialog');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const capital = (s) => s[0].toUpperCase() + s.slice(1);

// ---------- what this device remembers ----------
const memory = {}; // fallback when storage is blocked (private browsing)
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('cribbage.' + k)) ?? memory[k] ?? d; } catch { return memory[k] ?? d; } },
  set(k, v) { memory[k] = v; try { localStorage.setItem('cribbage.' + k, JSON.stringify(v)); } catch { /* memory only */ } },
};
/** Rackety lives at the same web address, so what this device saved there can be offered here. */
const fromRackety = (k) => { try { return JSON.parse(localStorage.getItem('rackety.' + k)); } catch { return null; } };
const mySeat = (code) => store.get('games', {})[code]?.pid;
function rememberSeat(code, pid, name) {
  const games = store.get('games', {});
  if (pid) games[code] = { pid, name, at: Date.now() }; else delete games[code];
  const newest = Object.entries(games).sort((a, b) => b[1].at - a[1].at).slice(0, 5);
  store.set('games', Object.fromEntries(newest));
  if (name) store.set('name', name);
}

// ---------- screen state ----------
let room = null;
let pid = null;
let selected = new Set(); // cards in my hand that are lifted up
let selectedFor = null; // the moment they were chosen in; they are put down when it passes
let reveal = { key: null, step: 0 }; // how far through counting this hand this screen is
const LOOK = 1200; // the button under a count waits this many ms, so that tapping twice doesn't rush past it
let looking = { at: null, since: 0 }; // which count this is, and when it came up
let drag = null;
let busy = false;
let seen = null; // the last move announced: { key, waiting }
let idleSince = Date.now();
let resultTimer = 0;

function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.className = 'show';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.className = ''; }, 3500);
}

let audio;
function chime() {
  if (store.get('mute', false)) return;
  try {
    audio ||= new AudioContext();
    [523, 784].forEach((f, i) => {
      const o = audio.createOscillator(), g = audio.createGain(), at = audio.currentTime + i * 0.14;
      o.frequency.value = f;
      g.gain.setValueAtTime(0.12, at);
      g.gain.exponentialRampToValueAtTime(0.001, at + 0.35);
      o.connect(g).connect(audio.destination);
      o.start(at); o.stop(at + 0.4);
    });
  } catch { /* sound is optional */ }
  navigator.vibrate?.(120);
}
// Browsers only allow sound after a first tap.
addEventListener('pointerdown', () => { try { audio ||= new AudioContext(); audio.resume(); } catch { /* fine */ } }, { once: true });
addEventListener('pointerdown', () => { idleSince = Date.now(); });

// ---------- routing ----------
const codeInUrl = () => cleanCode(location.hash.slice(1));
const linkFor = (code) => `${location.origin}${location.pathname}#${code}`;

function route() {
  const code = codeInUrl();
  if (room?.code === code) return;
  room?.close();
  clearTimeout(resultTimer);
  room = null; pid = null; seen = null; drag = null;
  reveal = { key: null, step: 0 };
  selected.clear();
  if (dialog.open) dialog.close();
  if (code.length === 5 && dbUrl()) {
    pid = mySeat(code) || null;
    room = new Room(code, render);
    if (pid) room.identify(pid);
  }
  render();
  checkMyGames();
}
addEventListener('hashchange', route);

/** Finds out who is in each game on the start page, and which ones have been deactivated (or brought back). */
async function checkMyGames() {
  if (codeInUrl() || !dbUrl()) return;
  const found = await Promise.all(Object.keys(store.get('games', {})).map(async (code) => [code, await peekGame(code)]));
  const games = store.get('games', {});
  for (const [code, now] of found) {
    if (!games[code] || !now) continue;
    games[code].closed = now.closed;
    if (now.players.length) games[code].players = now.players;
  }
  store.set('games', games);
  render();
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { checkMyGames(); render(); } });

/** `tell` is false for changes that aren't moves. */
async function act(action, tell = true) {
  if (busy || mixed) return false;
  busy = true;
  render();
  const at = room;
  try {
    await at.commit(action);
    if (tell) tellOther(at);
    return true;
  } catch (e) {
    toast(e.message);
    return false;
  } finally {
    busy = false;
    render();
  }
}

let unsure = null; // a move the other player was there for, but may not have seen: { code, at }, in the server's time
const GLANCE = 90_000; // leaving within this long of a move counts as not having seen it. Longer than it takes to notice a lost connection

/** Tells the other player on Slack that they have something to do, unless they are looking at the game. Once for each time they are away. */
async function tellOther(at) {
  const { state: s, code, presence } = at;
  const other = s.players.find((p) => p.id !== pid);
  unsure = null;
  if (!s.slack || !other || !E.awaits(s, other.id)) return;
  if (at.isOnline(other.id)) { unsure = { code, at: Date.now() + at.clockSkew }; return; }
  const games = store.get('games', {}), seenAt = presence[other.id] || 0;
  if (!games[code] || games[code].told === seenAt) return;
  const remember = (told) => { const all = store.get('games', {}); if (all[code]) { all[code].told = told; store.set('games', all); } };
  remember(seenAt);
  const news = s.phase === 'over' ? `${nameOf(pid)} wants to play again` : moveText(s, null);
  const sent = await slack.post(s.slack.url, slack.turnText(s.slack, other.name, news, linkFor(code)));
  if (!sent) remember(null);
  if (!sent) toast(`Slack didn’t take the message, so ${other.name} may not know it’s their turn.`);
}

/** Somebody who was there for a move and left straight afterwards without making theirs is told after all. */
function checkUnsure() {
  const other = otherId();
  if (!unsure || room?.code !== unsure.code || !other || room.isOnline(other)) return;
  const left = Math.max(room.presence[other] || 0, room.presence[other + '-off'] || 0);
  if (left - unsure.at < GLANCE) tellOther(room); else unsure = null;
}

// ---------- the game as this screen shows it ----------
let view = {}; // the last answer, as this is asked for many times a redraw
/** The game as this person should see it. The other player may be a stage ahead or behind. */
function state() {
  const s = room?.state;
  if (!s || !pid || !isCribbage(s)) return s;
  const done = !!s.prev && store.get('games', {})[room.code]?.done === s.prev.t;
  if (view.of !== s || view.pid !== pid || view.done !== done) view = { of: s, pid, done, seen: E.seenBy(s, pid, done) };
  return view.seen;
}
/** This person has finished counting the hand on the screen. */
function doneCounting(s) {
  const games = store.get('games', {});
  if (!s.show || s.phase !== 'play' || !games[room.code]) return;
  games[room.code].done = s.t;
  store.set('games', games);
}
const isCribbage = (s) => s?.game === 'cribbage';
const player = (id) => state().players.find((p) => p.id === id);
const nameOf = (id) => player(id)?.name || 'Someone';
const otherId = () => (state() && pid ? E.otherPlayer(state(), pid) : null);
const isMyTurn = () => !!state() && !!pid && E.awaits(state(), pid);
const whose = (id) => (id === pid ? 'your' : `${nameOf(id)}’s`);

/** Counting is done one hand at a time, each person at their own pace: 0 is the end of the play, then one step for each hand. */
function step(s) {
  if (!s.show) return null;
  const key = `${room.code}:${s.t}`;
  if (reveal.key !== key) reveal = { key, step: s.ready[pid] ? s.show.steps.length : 0 };
  return reveal.step;
}
/** Has this count only just come up? */
function justShown(s) {
  const at = `${s.t}:${step(s)}`;
  if (looking.at !== at) { looking = { at, since: Date.now() }; setTimeout(render, LOOK + 20); }
  return Date.now() - looking.since < LOOK;
}
const counted = (s) => !s.show || step(s) >= s.show.steps.length;
/** The scores to show, which must not give away hands that haven't been counted on this screen. */
function scores(s) {
  const n = step(s);
  if (n === null) return { score: s.score, back: s.back };
  return n ? s.show.steps[n - 1].after : s.show.before;
}

// ---------- words ----------
const RANK = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const RANK_NAME = { 1: 'ace', 11: 'jack', 12: 'queen', 13: 'king' };
const SUIT = ['♣', '♦', '♥', '♠'].map((c) => c + '\uFE0E'); // drawn as text, never as emoji
const SUIT_NAME = ['clubs', 'diamonds', 'hearts', 'spades'];
const short = (c) => RANK[E.rankOf(c)] + SUIT[E.suitOf(c)];
const spoken = (c) => `${RANK_NAME[E.rankOf(c)] || E.rankOf(c)} of ${SUIT_NAME[E.suitOf(c)]}`;

/** One thing that happened, as `reader` would say it. */
function eventText(e, reader) {
  const you = e.pid === reader;
  const who = you ? 'You' : nameOf(e.pid);
  const verb = (one, many) => (you ? many : one);
  switch (e.k) {
    case 'cut': {
      const [a, b] = Object.entries(e.cards).sort(([x]) => (x === e.pid ? -1 : 1));
      return `${who} cut ${short(a[1])} against ${short(b[1])}, so ${who === 'You' ? 'you deal' : `${who} deals`} first`;
    }
    case 'deal': return `${who} dealt`;
    case 'toss': return `${who} chose cards for the crib`;
    case 'lead': return `${who} led the first card`;
    case 'starter': return `${short(e.c)} was turned up`;
    case 'heels': return `${who} ${verb('gets', 'get')} 2 for turning up a jack`;
    case 'play': return `${who} played ${short(e.c)}${e.points ? `: ${e.why.join(' and ')} for ${e.points}` : ` (${e.count})`}`;
    case 'go': return `${who} said “go”`;
    case 'last': return `1 to ${you ? 'you' : who} for ${e.why[0] === 'go' ? 'the go' : 'last card'}`;
    case 'show': return `${who} counted ${e.points} in the ${e.crib ? 'crib' : 'hand'}`;
    default: return '';
  }
}
const lastEvents = (s) => s.log.filter((e) => e.t === s.t && e.k !== 'show');
const moveText = (s, reader) => lastEvents(s).map((e) => eventText(e, reader)).join('. ');

// ---------- drawing ----------
const face = (c) => `<span class="idx">${RANK[E.rankOf(c)]}<i>${SUIT[E.suitOf(c)]}</i></span><span class="pip">${SUIT[E.suitOf(c)]}</span>`;
const red = (c) => (E.suitOf(c) === 1 || E.suitOf(c) === 2 ? 'red' : '');
const card = (c, cls = '', from = '') => `<span class="card ${red(c)} ${cls}" data-card="${c}" data-from="${from}" role="img" aria-label="${spoken(c)}">${face(c)}</span>`;
const handCard = (c, cls) => `<button class="card ${red(c)} ${cls} ${selected.has(c) ? 'sel' : ''}" data-card="${c}" data-id="${c}" aria-label="${spoken(c)}" aria-pressed="${selected.has(c)}">${face(c)}</button>`;
const down = (n) => '<span class="card down"></span>'.repeat(n);

const seatOf = (s, id) => s.players.findIndex((p) => p.id === id);
const dot = (id) => `<span class="dot ${room.isOnline(id) || id === pid ? 'on' : ''}"></span>`;
const page = (html) => `<main class="page"><div class="col">${html}</div></main>`;
const logo = `<div class="logo" role="img" aria-label="Cribbage"><span class="fan">${[17, 30, 43, 10].map((c) => `<span class="card ${red(c)}">${face(c)}</span>`).join('')}</span><b>Cribbage</b></div>`;
const homeLink = '<button class="link" data-do="home">Go to the start page</button>';

function homeScreen() {
  const games = Object.entries(store.get('games', {})).filter(([, g]) => !g.closed).sort((a, b) => b[1].at - a[1].at);
  const names = (g) => (g.players ? g.players.map((p) => (p.id === g.pid ? `${p.name} (you)` : p.name)).join(', ') : `${g.name} (you)`);
  return page(`${logo}
    <p class="lead">A game for two. Start one, then send the link to the other player.</p>
    ${dbUrl() ? '' : '<p class="lead"><b>Almost ready.</b> This copy still needs its database address. See the README.</p>'}
    <button class="btn main" data-do="create" ${busy || !dbUrl() ? 'disabled' : ''}>${busy ? 'Starting…' : 'Start a new game'}</button>
    ${games.map(([c, g]) => `<button class="btn" data-do="open" data-arg="${esc(c)}">Go back to game ${esc(c)}<small class="about">${esc(names(g))}</small></button>`).join('')}
    <div class="rule"></div>
    <form data-submit="code"><label>Got a game code?
      <input class="code" name="code" maxlength="7" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="5 letters"></label>
      <button class="btn" style="margin-top:10px">Join that game</button></form>
    <button class="link" data-do="help">How to play</button>`);
}

function joinScreen(s) {
  const seats = s.players.map((p) => `<li><button class="seat" data-do="claim" data-arg="${p.id}">I’m ${esc(p.name)}</button>
    <small>${room.isOnline(p.id) ? 'here now' : 'away'}</small></li>`).join('');
  if (s.players.length < E.MAX_PLAYERS) {
    return page(`${logo}<p class="lead">${s.players.length ? `${esc(s.players[0].name)} is waiting for you.` : 'You’re the first one here.'}</p>
      <form data-submit="name"><label>What’s your name?
      <input name="name" maxlength="14" autocomplete="given-name" value="${esc(store.get('name', fromRackety('name') || ''))}" enterkeyhint="go"></label>
      <button class="btn main" style="margin-top:12px" ${busy ? 'disabled' : ''}>${busy ? 'Joining…' : 'Join the game'}</button></form>
      ${seats ? `<div class="rule"></div><label>Already playing? Tap your name.</label><ul class="seats">${seats}</ul>` : ''}`);
  }
  return page(`${logo}<h1>Welcome back! Who are you?</h1><ul class="seats">${seats}</ul>
    <p class="lead">Neither of these? This game already has its two players, but you can start another.</p>${homeLink}`);
}

function qrSvg(text) {
  const qr = window.qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ scalable: true, margin: 2 });
}

function lobbyScreen(s) {
  const two = s.players.length === 2;
  const invite = `<button class="btn ${two ? '' : 'main'}" data-do="share">Send the link</button>
    <div class="qr" role="img" aria-label="QR code that opens this game">${qrSvg(linkFor(room.code))}</div>
    <p class="bigcode">Same room? Point a phone camera at the square.<br>Game code <b>${room.code}</b></p>`;
  return page(`<h1>${two ? 'Ready when you are' : 'Now invite the other player'}</h1>
    ${two ? '' : invite}
    <ul class="seats">${s.players.map((p) => `<li>${dot(p.id)}<span class="grow">${esc(p.name)}${p.id === pid ? ' <small>(you)</small>' : ''}</span>
      ${p.id === pid ? '' : `<button class="link" data-do="remove" data-arg="${p.id}" aria-label="Remove ${esc(p.name)}">Remove</button>`}</li>`).join('')}</ul>
    <button class="btn ${two ? 'main' : ''}" data-do="start" ${!two || busy ? 'disabled' : ''}>${two ? 'Cut for deal and start' : 'Waiting for someone to join…'}</button>
    <button class="link" data-do="slack">Slack notifications: ${s.slack ? 'on' : 'off'}</button>
    <button class="link" data-do="help">How to play</button>`);
}

function statusLine(s) {
  const them = otherId();
  const name = esc(nameOf(them));
  const away = !room.isOnline(them);
  if (!room.connected) return '<b>Reconnecting…</b><span>Your game is safe.</span>';
  let head;
  if (s.phase === 'over' && counted(s)) head = s.result.winner === pid ? 'You won!' : `${name} won!`;
  else if (s.show) head = ['The play is over', ...s.show.steps.map((x) => `${capital(esc(whose(x.pid)))} ${x.crib ? 'crib' : 'hand'}`)][step(s)];
  else if (isMyTurn()) head = 'Your turn';
  else head = away ? `${name} seems to be away` : `Waiting for ${name}`;
  let text = '';
  if (!s.show || step(s) === 0) text = esc(moveText(s, pid));
  const points = text && lastEvents(s).some((e) => e.points);
  return `<b>${head}</b><button class="said ${points ? 'points' : ''}" data-do="moves" aria-label="See the moves in this hand">${text || 'See the moves'}</button>`;
}

/** A hand or crib with everything that counts in it. */
function countHtml(x, starter) {
  const rows = x.items.map(((sofar) => (i) => `<li><span>${capital(i.what)}</span><span class="with">${i.cards.map((c) => `<i class="${red(c)}">${short(c)}</i>`).join(' ')}</span><b>${sofar += i.points}</b></li>`)(0)).join('');
  return `<div class="count"><div class="shown">${x.cards.map((c) => card(c)).join('')}<span class="plus">+</span>${card(starter, '', 'deck')}</div>
    ${rows ? `<ul class="items">${rows}</ul>` : ''}<p class="sum">${x.points ? plural(x.points, 'point') : 'Nothing at all: “nineteen”!'}</p></div>`;
}

function tableHtml(s) {
  const n = step(s);
  if (n) return countHtml(s.show.steps[n - 1], s.starter);
  const them = otherId();
  const theirs = s.stage === 'discard' ? s.hands[them].length : s.left[them].length;
  const crib = `<div class="spot"><div id="crib" class="slot">${s.crib.length ? down(1) : ''}</div><small>${capital(esc(whose(s.dealer)))} crib${s.crib.length ? ` (${s.crib.length})` : ''}</small></div>`;
  const deck = `<div class="spot"><div id="deck" class="slot">${s.starter === null ? down(1) : card(s.starter, '', 'deck')}</div><small>${s.starter === null ? 'Deck' : 'Turned up'}</small></div>`;
  const pile = s.pile.map((p, i) => `<span class="lap ${p.pid === pid ? 'mine' : ''}">${card(p.c, i < s.from ? 'past' : '', p.pid === pid ? '' : 'theirs')}</span>`).join('');
  const count = s.stage === 'peg' ? `<div class="tally" aria-label="Count ${E.currentCount(s)}"><b>${E.currentCount(s)}</b><small>count</small></div>` : '';
  return `<div class="theirs"><div id="theirs">${down(theirs)}</div></div>
    <div class="middle">${deck}${crib}${count}</div>
    <div class="pile">${pile || (s.stage === 'discard' && s.prev ? '<button class="link" data-do="lastCount">See the last count</button>' : `<p class="empty">${s.stage === 'discard' ? 'Each of you puts two cards in the crib.' : ''}</p>`)}</div>`;
}

function trayHtml(s) {
  const them = esc(nameOf(otherId()));
  const button = (text, act, off) => `<button class="btn main" data-do="${act}" ${off || busy ? 'disabled' : ''}>${busy ? 'One moment…' : text}</button>`;
  const n = step(s);
  if (n !== null && !counted(s)) {
    const next = s.show.steps[n];
    return `<div class="actions">${button(`Count ${esc(whose(next.pid))} ${next.crib ? 'crib' : 'hand'}`, 'next', justShown(s))}</div>`;
  }
  const waiting = `<p class="hint">Waiting for ${them}…</p>`;
  if (s.phase === 'over') {
    const asked = s.ready[otherId()] ? `<p class="hint">${them} wants to play again.</p>` : '';
    return `${s.ready[pid] ? waiting : asked}<div class="actions"><button class="btn" data-do="results">See the result</button>${s.ready[pid] ? '' : button('Play again', 'ready')}</div>`;
  }
  if (n !== null) return s.ready[pid] ? `${waiting}<div class="actions"></div>` : `<div class="actions">${button('Next hand', 'ready', justShown(s))}</div>`;

  let hint, action = '', hand;
  if (s.stage === 'discard') {
    hand = s.hands[pid];
    if (E.hasDiscarded(s, pid)) hint = `Waiting for ${them} to choose…`;
    else {
      hint = `Tap two cards to put in <b>${esc(whose(s.dealer))}</b> crib.`;
      action = button(selected.size < 2 ? `Choose ${selected.size ? 'one more' : 'two cards'}` : `Put them in ${esc(whose(s.dealer))} crib`, 'discard', selected.size !== 2);
    }
  } else {
    hand = s.left[pid];
    const [c] = selected;
    if (s.turn !== pid) hint = s.crib.length < 4 ? `Waiting for ${them} to choose for the crib…` : `Waiting for ${them} to play…`;
    else {
      hint = s.said === otherId() ? `${them} can’t go. Play another card.` : 'Tap a card, or drag it to the table.';
      if (c === undefined) action = button('Choose a card', 'play', true);
      else {
        const { points } = E.pegPoints([...E.currentCards(s), c]);
        action = button(`Play ${short(c)} to make ${E.currentCount(s) + E.valueOf(c)}${points ? ` (${plural(points, 'point')})` : ''}`, 'play');
      }
    }
  }
  const live = isMyTurn();
  return `<p class="hint">${hint}</p>
    <div class="hand" aria-label="Your cards">${E.sortCards(hand).map((c) => handCard(c, live && s.stage === 'peg' && !E.fits(s, c) ? 'no' : '')).join('')}</div>
    <div class="actions">${action}</div>`;
}

function gameScreen(s) {
  const view = scores(s);
  const chips = [otherId(), pid].map((id) => `<button class="chip ${E.awaits(s, id) && !(s.show && !counted(s)) ? 'turn' : ''}" data-do="player" data-arg="${id}">
    <span class="peg-dot s${seatOf(s, id)}"></span><span class="who"><span>${id === pid ? 'You' : `${dot(id)}<span>${esc(nameOf(id))}</span>`}</span><small>${s.dealer === id ? 'Dealer' : ''}</small></span><b>${view.score[id]}</b></button>`).join('');
  return `<main class="game ${s.show ? 'showing' : ''}">
    <nav class="players">${chips}<button class="chip menu" data-do="menu" aria-label="Menu">☰</button></nav>
    <div class="boardbox">${boardSvg(s.players, view)}</div>
    <div class="status ${room.connected ? '' : 'offline'}">${statusLine(s)}</div>
    <section class="table" aria-label="Table">${tableHtml(s)}</section>
    <section class="tray">${trayHtml(s)}</section></main>`;
}

let lastHtml = '';
function render() {
  if (drag) return; // letting go redraws; replacing a card under a finger can lose the touch
  const s = state();
  const playing = s && isCribbage(s) && !room.ended && pid && player(pid) && s.phase !== 'lobby';
  const moment = playing ? `${room.code}:${s.match}:${s.round}:${s.stage}:${s.stage === 'peg' ? `${s.pile.length}${s.turn}` : ''}` : null;
  if (moment !== selectedFor) { selectedFor = moment; selected.clear(); }
  let html;
  if (!room) html = homeScreen();
  else if (!room.loaded) html = page(`${logo}<p class="lead">Finding game ${room.code}…</p>${homeLink}`);
  else if (!s) html = page(`${logo}<h1>We can’t find game ${room.code}</h1><p class="lead">Check the code, or ask for the link again.</p><button class="btn main" data-do="home">Go to the start page</button>`);
  else if (!isCribbage(s)) html = page(`${logo}<h1>${room.code} isn’t a Cribbage game</h1><p class="lead">That code is for Rackety. Open it from there, or ask for the link again.</p><button class="btn main" data-do="home">Go to the start page</button>`);
  else if (room.ended) html = page(`${logo}<h1>This game has ended</h1><p class="lead">Game ${room.code} was closed. You can start a new one from the start page.</p><button class="btn main" data-do="home">Go to the start page</button>`);
  else if (!pid || !player(pid)) html = joinScreen(s);
  else if (s.phase === 'lobby') html = lobbyScreen(s);
  else html = gameScreen(s);

  if (html !== lastHtml) {
    // Background updates must not eat what somebody is typing.
    const field = app.contains(document.activeElement) && document.activeElement.name;
    const typed = Object.fromEntries([...app.querySelectorAll('input')].map((i) => [i.name, i.value]));
    const places = motion.snapshot(), scrolled = $('.table')?.scrollTop;
    app.innerHTML = lastHtml = html;
    for (const i of app.querySelectorAll('input')) if (typed[i.name] !== undefined) i.value = typed[i.name];
    if (field) $(`[name="${field}"]`, app)?.focus();
    if (scrolled && $('.table')) $('.table').scrollTop = scrolled;
    motion.play(places, playing ? { code: room.code, match: s.match, round: s.round, players: s.players, view: scores(s), tossed: s.crib } : null);
  }
  // First in the title, so it still shows when the tab or taskbar button cuts it short.
  document.title = playing && isMyTurn() ? '(YOUR TURN) Cribbage' : 'Cribbage';
  offerUpdate();
  if (playing) checkUnsure();
  if (!playing) { if (dialog.open && ['results', 'moves'].includes(dialog.dataset.kind)) dialog.close(); }
  else announce(s);
}

/** Says what has just happened, once. */
function announce(s) {
  const key = `${room.code}:${s.match}:${s.t}`;
  const waiting = isMyTurn();
  if (!seen) { // arriving: no need to announce old news
    seen = { key, waiting };
    if (s.phase === 'over' && counted(s)) showResults();
    return;
  }
  if (key !== seen.key) {
    if (dialog.open && dialog.dataset.kind === 'results' && s.phase !== 'over') dialog.close();
    if (lastEvents(s).some((e) => e.points)) motion.pop($('.said'));
    if (s.phase === 'over' && !s.show) finale(s);
  }
  // Quick back-and-forth needs no bell; it is for somebody who has stopped looking.
  if (waiting && (!seen.waiting || key !== seen.key) && (document.hidden || Date.now() - idleSince > 8000)) chime();
  seen = { key, waiting };
}

/** The result, once the pegs have had time to get there. */
function finale(s) {
  clearTimeout(resultTimer);
  resultTimer = setTimeout(() => {
    if (state()?.match !== s.match || state().phase !== 'over' || updating()) return;
    showResults();
    if (s.result.winner === pid) motion.celebrate(dialog);
  }, 1700);
}

// ---------- dialogs ----------
function show(html, kind = '') {
  dialog.innerHTML = html;
  dialog.dataset.kind = kind;
  if (dialog.open) return;
  dialog.showModal();
  motion.openDialog(dialog);
}
dialog.addEventListener('click', (e) => { if (e.target === dialog && !updating()) dialog.close(); });
dialog.addEventListener('cancel', (e) => { if (updating()) e.preventDefault(); });

// ---------- a newer version of the site ----------
const updating = () => dialog.open && dialog.dataset.kind === 'update';

let refetching = false;
const canRemember = () => { try { sessionStorage.setItem('cribbage.test', '1'); return true; } catch { return false; } };

/** Asks somebody with an old copy of the game to update. The game is on the server, so nothing is lost. */
function offerUpdate() {
  if (mixed && !updating() && !refetching) {
    // Nothing to ask: this only fetches the files again. Without storage there is no telling whether that was just tried.
    if (canRemember() && !justTried()) { refetching = true; return void update(); }
    return show('<h2>Almost there</h2><p>Part of the new version is still on its way. Wait a minute, then tap the button. Your game is safe.</p><div class="stack"><button class="btn main" data-do="update">Try again</button></div>', 'update');
  }
  const played = isCribbage(state()) ? room.app : 0; // a Rackety game counts Rackety's versions, not ours
  if (!newer(played) || updating() || room?.ended || busy) return;
  // Once somebody has moved with the newer version, this one can't. Until then it can wait for a quiet moment.
  const must = newer(played) === played;
  const settled = !dialog.open && !selected.size && document.activeElement?.tagName !== 'INPUT' && !justTried();
  if (!must && !settled) return;
  show(`<h2>Time to update</h2><p>There’s a new version of Cribbage. Tap the button to get it. It only takes a moment, and your game will be just as you left it.</p>
    ${justTried() ? '<p class="note">The new version is still on its way. Wait a minute, then tap again.</p>' : ''}
    <div class="stack"><button class="btn main" data-do="update">Update now</button></div>`, 'update');
}
const checkForUpdate = async () => { if (document.visibilityState === 'visible') { await askSite(); render(); } };
document.addEventListener('visibilitychange', checkForUpdate);
setInterval(checkForUpdate, 5 * 60_000);

function confirmBox(title, text, yes, onYes) {
  show(`<h2>${title}</h2><p>${text}</p><div class="stack"><button class="btn main" id="yes">${yes}</button><button class="btn" data-do="close">Cancel</button></div>`);
  $('#yes').onclick = () => { dialog.close(); onYes(); };
}

function showResults() {
  const s = state();
  const { winner, skunk } = s.result;
  const loser = E.otherPlayer(s, winner);
  const rows = [winner, loser].map((id) => `<tr class="${id === winner ? 'win' : ''}"><td>${esc(nameOf(id))}</td><td>${s.score[id]}</td><td>${s.wins[id]}</td></tr>`).join('');
  show(`<h2>${winner === pid ? 'You won!' : `${esc(nameOf(winner))} won`}</h2>
    ${skunk ? `<p>${skunk === 2 ? 'A double skunk' : 'A skunk'}: ${loser === pid ? 'you' : esc(nameOf(loser))} didn’t get past ${skunk === 2 ? 60 : 90}.</p>` : ''}
    <table class="scores"><tr><th>Player</th><th>Points</th><th>Games won</th></tr>${rows}</table>
    <div class="stack">${s.ready[pid] ? '' : '<button class="btn main" data-do="ready">Play again</button>'}<button class="btn" data-do="close">Look at the table</button></div>`, 'results');
}

const HELP = `<h2>How to play</h2><p>Be the first to 121 points. The game counts everything for you.</p><ul>
  <li><b>The crib.</b> You each get six cards and put two in the crib, a spare hand that belongs to the dealer. You take turns to deal.</li>
  <li><b>The turned-up card</b> counts as part of both hands and the crib. If it’s a jack, the dealer gets 2.</li>
  <li><b>The play.</b> Take turns to put a card down, adding up as you go. Picture cards are 10 and aces are 1. The total can’t go past 31.</li>
  <li><b>Points as you play:</b> 2 for making 15 or 31, 2 for a pair, 6 for three of a kind, 12 for four, and a point a card for a run of three or more, in any order.</li>
  <li><b>Go.</b> If you can’t play without passing 31, the game says “go” for you. The last one to play gets 1, and the count starts again. When only one of your cards can be played, it’s played for you.</li>
  <li><b>No waiting.</b> If it’s not your crib, you can play your first card while the dealer is still choosing. After counting, you can start the next hand while the other player is still looking.</li>
  <li><b>Counting the hands.</b> 2 for every way to make 15, 2 for each pair, a point a card for each run, 4 or 5 for a flush, and 1 for the jack of the turned-up suit.</li>
  <li><b>The order matters.</b> The dealer counts last, crib and all, and the first to 121 wins on the spot.</li>
  <li><b>Missed something?</b> Tap the words above the table to see every move in this hand, and the last count.</li>
  <li><b>Lost your connection?</b> Just open the link again. Nothing is lost.</li></ul>
  <div class="stack"><button class="btn main" data-do="close">Got it</button></div>`;

function slackBox() {
  const s = state();
  // What this device used last time saves typing. Rackety posts in a channel of its own, so only its member IDs are any use here.
  const now = s.slack || store.get('slack', null) || { ...fromRackety('slack'), url: '' };
  show(`<h2>Slack notifications</h2><p>${s.slack ? 'On. ' : ''}Posts in a Slack channel when the game is waiting for somebody who isn’t looking at it. One person sets this up for both.</p>
    <form data-submit="slack"><label>Webhook address
      <input name="url" autocomplete="off" spellcheck="false" placeholder="https://hooks.slack.com/services/…" value="${esc(now?.url || '')}"></label>
      <p class="small">Slack member IDs, so each person’s phone buzzes. In Slack: open their profile, ⋮, Copy member ID.</p>
      ${s.players.map((p) => `<label>${esc(p.name)}<input name="who" data-name="${esc(p.name)}" autocomplete="off" spellcheck="false" placeholder="U… (optional)" value="${esc(slack.memberOf(now, p.name))}"></label>`).join('')}
      <p class="note" role="status"></p>
      <div class="stack"><button class="btn main">Save</button><button type="button" class="btn" data-do="testSlack">Send a test message</button>
      ${s.slack ? '<button type="button" class="btn" data-do="slackOff">Turn off</button>' : ''}<button type="button" class="link" data-do="close">Cancel</button></div></form>`, 'slack');
}
const slackNote = (text) => { const n = $('.note', dialog); if (n) n.textContent = text; }; // a toast would be behind the dialog
/** The settings as typed, or null after saying what is wrong with them. */
function slackForm() {
  const url = slack.cleanUrl($('[name=url]', dialog).value);
  if (!url) return slackNote('That isn’t a webhook address. It starts with https://hooks.slack.com/services/'), null;
  const members = [];
  for (const el of dialog.querySelectorAll('[name=who]')) {
    const id = slack.cleanMember(el.value);
    if (id === null) return slackNote(`${el.dataset.name}’s member ID doesn’t look right. It starts with U, like U012AB3CD.`), null;
    members.push([el.dataset.name, id]);
  }
  return slack.withMembers(state().slack || store.get('slack', null), url, members);
}

async function share() {
  const url = linkFor(room.code);
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ title: 'Cribbage', text: 'Come and play cribbage! Tap to join:', url }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); if (dialog.open) dialog.close(); toast('Link copied. Paste it in a message.'); }
  catch { show(`<h2>Send this link</h2><p style="overflow-wrap:anywhere;user-select:all"><b>${esc(url)}</b></p><div class="stack"><button class="btn main" data-do="close">OK</button></div>`); }
}

function takeSeat(id) {
  pid = id;
  rememberSeat(room.code, id, nameOf(id));
  room.identify(id);
  render();
}

// ---------- buttons ----------
const actions = {
  update() { const b = $('[data-do=update]', dialog); b.disabled = true; b.textContent = 'Updating…'; update(); },
  home() { location.hash = ''; },
  open(code) { location.hash = code; },
  help() { show(HELP); },
  close() { dialog.close(); },
  share,
  slack: slackBox,
  async testSlack() {
    const set = slackForm();
    if (!set) return;
    slackNote('Sending…');
    slackNote(await slack.post(set.url, slack.testText(set, state().players.map((p) => p.name)))
      ? 'Sent. Look in the Slack channel, then press Save.' : 'Slack didn’t take it. Check the webhook address and your connection.');
  },
  async slackOff() {
    dialog.close();
    if (await act(({ slack: _, ...s }) => s, false)) { store.set('slack', null); toast('Slack notifications are off.'); }
  },
  async create() {
    if (busy) return;
    busy = true; render();
    try { const set = store.get('slack', null); location.hash = await createRoom({ ...E.newGame(), ...(set && { slack: set }) }); }
    catch (e) { toast(e.message.startsWith('The game server') ? e.message : 'Couldn’t reach the game server. Check your internet and try again.'); }
    finally { busy = false; render(); }
  },
  claim(id) {
    if (!room.isOnline(id)) return takeSeat(id);
    confirmBox(`Are you ${esc(nameOf(id))}?`, `${esc(nameOf(id))} is connected on another device or browser right now.`, 'Yes, that’s me', () => takeSeat(id));
  },
  remove(id) {
    const name = esc(nameOf(id));
    confirmBox(`Remove ${name}?`, state().phase === 'lobby' ? 'They can join again with the link.' : 'This game stops and somebody else can take their place. The scores are lost.',
      `Remove ${name}`, () => act((s) => E.removePlayer(s, id)));
  },
  start() { act((s) => E.startMatch(s)); },
  discard() { const two = [...selected]; if (two.length === 2) act((s) => E.discard(s, pid, two)); },
  play() { const [c] = selected; if (c !== undefined) act((s) => E.playCard(s, pid, c)); },
  next() {
    const s = state();
    reveal.step = step(s) + 1;
    render();
    $('.table').scrollTop = 0;
    if (s.phase === 'over' && counted(s)) finale(s);
  },
  ready() {
    if (dialog.open) dialog.close();
    const now = state(), { match, round } = now;
    doneCounting(now);
    if (now !== room.state && now.show) return render(); // the other player has already moved on, so the next hand is waiting
    act((s) => (s.match === match && s.round === round ? E.ready(s, pid) : s)); // never skips a hand that was dealt meanwhile
  },
  results: showResults,
  moves() {
    const s = state();
    const rows = s.log.filter((e) => e.round === s.round || (e.k === 'cut' && s.round === 1)).filter((e) => e.k !== 'show' || counted(s));
    show(`<h2>This hand</h2><ol class="moves">${rows.map((e) => `<li class="${e.points ? 'scored' : ''}">${esc(eventText(e, pid))}</li>`).join('')}</ol>
      <div class="stack"><button class="btn main" data-do="close">Close</button>${s.prev && !s.show ? '<button class="btn" data-do="lastCount">See the last count</button>' : ''}</div>`, 'moves');
  },
  lastCount() {
    const { show: { steps }, starter } = state().prev;
    show(`<h2>The last count</h2>${steps.map((x) => `<h3>${capital(esc(whose(x.pid)))} ${x.crib ? 'crib' : 'hand'}: ${x.points}</h3>${countHtml(x, starter)}`).join('')}
      <div class="stack"><button class="btn main" data-do="close">Close</button></div>`, 'moves');
    dialog.scrollTop = 0;
  },
  player(id) {
    if (id === pid) return actions.menu();
    const s = state();
    show(`<h2>${esc(nameOf(id))}</h2><p>${room.isOnline(id) ? 'Here now.' : 'Away right now. They can open the link again to carry on.'} Games won: ${s.wins[id]}, and you have won ${s.wins[pid]}.</p>
      <div class="stack"><button class="btn main" data-do="close">Close</button><button class="btn" data-do="share">Send the link again</button>
      <button class="btn" data-do="remove" data-arg="${id}">Remove from the game</button></div>`);
  },
  menu() {
    show(`<h2>Game ${room.code}</h2><div class="stack"><button class="btn main" data-do="share">Send the link again</button>
      <button class="btn" data-do="help">How to play</button>
      <button class="btn" data-do="slack">Slack notifications: ${state().slack ? 'on' : 'off'}</button>
      <button class="btn" data-do="mute">Turn sound ${store.get('mute', false) ? 'on' : 'off'}</button>
      <button class="btn" data-do="switchPlayer">I’m not ${esc(nameOf(pid))}</button>
      <button class="btn" data-do="home">Go to the start page</button><button class="link" data-do="close">Close</button></div>`);
  },
  mute() { store.set('mute', !store.get('mute', false)); actions.menu(); },
  switchPlayer() { dialog.close(); rememberSeat(room.code, null); pid = null; room.pid = null; render(); },
};

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-do]');
  if (b && !b.disabled) return void actions[b.dataset.do](b.dataset.arg);
  const c = e.target.closest('.card[data-id]');
  if (c && e.detail === 0) toggle(+c.dataset.id); // keyboard; pointers are handled below
});

document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const value = new FormData(form);
  if (form.dataset.submit === 'code') {
    const code = cleanCode(value.get('code'));
    if (code.length !== 5) return toast('Game codes have 5 letters.');
    location.hash = code;
  } else if (form.dataset.submit === 'slack') {
    const set = slackForm();
    if (!set) return;
    dialog.close();
    if (await act((s) => ({ ...s, slack: set }), false)) { store.set('slack', set); toast('Slack notifications are on.'); }
  } else if (form.dataset.submit === 'name') {
    const name = value.get('name').trim();
    const id = 'p' + Array.from(crypto.getRandomValues(new Uint32Array(2)), (x) => x.toString(36)).join(''); // with "-off" the rules allow under 20 characters
    if (await act((s) => E.addPlayer(s, { id, name }))) takeSeat(id);
  }
});

// ---------- tapping and dragging cards ----------
/** Lifts a card up or puts it back. Returns false if it can't be chosen now. */
function toggle(id, on = !selected.has(id)) {
  const s = state();
  if (!isMyTurn() || busy || s.show) return false;
  if (!on) selected.delete(id);
  else if (s.stage === 'peg') {
    if (!E.fits(s, id)) { toast('That would go past 31.'); return false; }
    selected = new Set([id]);
  } else {
    if (selected.size === 2 && !selected.has(id)) selected.delete([...selected][0]);
    selected.add(id);
  }
  render();
  return true;
}

document.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.card[data-id]');
  if (drag && e.isPrimary) endDrag({ pointerId: drag.pointer }, true); // a touch that never reported its end
  if (!el || drag || busy || e.button) return;
  drag = { el, id: +el.dataset.id, x: e.clientX, y: e.clientY, dx: 0, dy: 0, pointer: e.pointerId };
});
// Stops the browser from scrolling, refreshing or going back in the middle of a drag.
document.addEventListener('touchmove', (e) => { if (drag && e.cancelable) e.preventDefault(); }, { passive: false });

addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.pointer) return;
  drag.dx = e.clientX - drag.x; drag.dy = e.clientY - drag.y;
  if (!drag.active && Math.hypot(drag.dx, drag.dy) < 8) return;
  if (!drag.active) { drag.active = true; drag.el.getAnimations().forEach((a) => a.cancel()); drag.el.classList.add('held'); }
  drag.el.style.transform = `translate(${drag.dx}px, ${drag.dy}px)`;
  $('.table')?.classList.toggle('over', isMyTurn() && offHand(drag));
});

/** Has the card visibly left the hand? Judged by the card, not the finger, and anywhere above will do. */
function offHand({ el }) {
  const r = el.getBoundingClientRect();
  return r.top + r.height / 2 < $('.hand').getBoundingClientRect().top;
}

function endDrag(e, cancelled) {
  if (!drag || e.pointerId !== drag.pointer) return;
  const d = drag;
  const out = d.active && !cancelled && offHand(d);
  drag = null;
  $('.table')?.classList.remove('over');
  lastHtml = ''; // redraw from where the card was let go, whatever arrived meanwhile
  if (!d.active) { if (cancelled || !toggle(d.id)) render(); return; }
  if (out && !isMyTurn()) toast('It’s not your turn yet.');
  // Render first with the card still where the finger left it, so that it travels from there.
  if (out && toggle(d.id, true) && state().stage === 'peg') actions.play();
  else render();
}
addEventListener('pointerup', (e) => endDrag(e, false));
addEventListener('pointercancel', (e) => endDrag(e, true));

route();
checkForUpdate();
