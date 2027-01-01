// Movement. Every redraw replaces the whole screen, so nothing here is needed for the game to work:
// it notes where the cards were, lets the redraw happen, then starts each card from its old place.
import { hole } from './board.js';

const $ = (s) => document.querySelector(s);
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const still = () => calm.matches || document.hidden;
const EASE = 'cubic-bezier(.3, .7, .2, 1)';

const spotOf = (el) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width };
};
const cards = () => document.querySelectorAll('#app [data-card]');

let last = null; // what was drawn last: { code, match, score, pile }

/** Call just before a redraw. */
export const snapshot = () => new Map(still() ? [] : [...cards()].map((el) => [+el.dataset.card, spotOf(el)]));

function fly(el, from, { delay = 0, duration = 380, flip = false } = {}) {
  const to = spotOf(el);
  const dx = from.x - to.x, dy = from.y - to.y, scale = from.w / to.w;
  if (!flip && Math.hypot(dx, dy) < 1 && Math.abs(scale - 1) < 0.02) return;
  el.classList.add('moving');
  const anim = el.animate([
    { transform: `translate(${dx}px, ${dy}px) scale(${scale})${flip ? ' rotateY(90deg)' : ''}` },
    { transform: 'none' },
  ], { duration, delay, easing: EASE, fill: 'backwards' });
  anim.onfinish = anim.oncancel = () => el.classList.remove('moving');
}

/** A face-down copy of a card, from one place to another. */
function flyBack(from, to, delay) {
  const copy = Object.assign(document.createElement('span'), { className: 'card down flying' });
  copy.style.cssText = `--w:${from.w}px; left:${from.x - from.w / 2}px; top:${from.y - from.w * 0.7}px`;
  document.body.append(copy);
  copy.animate([{ transform: 'none' }, { transform: `translate(${to.x - from.x}px, ${to.y - from.y}px) scale(${to.w / from.w})` }],
    { duration: 420, delay, easing: EASE, fill: 'both' }).onfinish = () => copy.remove();
}

function movePegs(players, was, now) {
  players.forEach((p, seat) => {
    const from = was[p.id], to = now.score[p.id];
    if (from === undefined || !(to > from)) return;
    // The back peg jumps over the front one and walks to the new score.
    const front = $(`[data-peg="${seat}front"]`);
    const end = hole(seat, to);
    const at = (n) => { const h = hole(seat, n); return { transform: `translate(${(h.x - end.x).toFixed(1)}px, ${(h.y - end.y).toFixed(1)}px)` }; };
    const steps = [];
    for (let n = from; n <= to; n++) steps.push(at(n));
    front?.animate(steps, { duration: Math.min(1400, 250 + 90 * (to - from)), delay: 200, easing: 'linear', fill: 'backwards' });
  });
}

/** Call just after a redraw, with what snapshot() returned and what the screen now shows. */
export function play(before, now) {
  const was = last?.code === now?.code ? last : null;
  last = now && { code: now.code, match: now.match, round: now.round, score: { ...now.view.score }, pile: new Set([...document.querySelectorAll('.pile [data-card]')].map((el) => +el.dataset.card)) };
  if (still() || !now || !was) return; // arriving at a game: just show it
  const deck = $('#deck') && spotOf($('#deck'));
  const crib = $('#crib') && spotOf($('#crib'));
  const theirs = $('#theirs') && spotOf($('#theirs'));
  const dealt = now.round !== was.round || now.match !== was.match;
  let n = 0, played = 0;
  const here = new Set();
  for (const el of cards()) {
    const id = +el.dataset.card;
    here.add(id);
    // Cards played without a choice play themselves, so several can arrive at once. They go down one after another.
    const delay = last.pile.has(id) && !was.pile.has(id) ? 450 * played++ : 0;
    if (dealt && deck) fly(el, deck, { delay: 90 * n++ });
    else if (before.has(id)) fly(el, before.get(id), { delay });
    else if (el.dataset.from === 'deck' && deck) fly(el, deck, { duration: 520, flip: true });
    else if (el.dataset.from === 'theirs' && theirs) fly(el, { ...theirs, w: 34 }, { delay });
    else fly(el, { ...spotOf(el), w: el.offsetWidth * 0.8 }, { duration: 260, delay: 60 * n++, flip: true });
  }
  if (!dealt && crib) now.tossed.filter((id) => before.has(id) && !here.has(id)).forEach((id, i) => flyBack(before.get(id), crib, i * 80));
  if (was.match === now.match) movePegs(now.players, was.score, now.view);
}

/** Draws the eye to the words that say who just scored. */
export function pop(el) {
  if (el && !still()) el.animate([{ transform: 'scale(.6)', opacity: 0 }, { transform: 'scale(1.18)', opacity: 1, offset: 0.5 }, { transform: 'none' }], { duration: 450, easing: 'ease-out' });
}

export function openDialog(dialog) {
  if (!still()) dialog.animate([{ transform: 'translateY(18px) scale(.96)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 200, easing: 'ease-out' });
}

/** Falling suits for the winner. They live in the dialog because nothing outside it can be drawn above it. */
export function celebrate(dialog) {
  if (still()) return;
  const bits = document.createElement('div');
  bits.className = 'confetti';
  bits.setAttribute('aria-hidden', 'true');
  dialog.append(bits);
  let left = 44;
  for (let i = left; i--;) {
    const bit = Object.assign(document.createElement('i'), { className: `c${i % 4}`, textContent: '♣♦♥♠'[i % 4] + '\uFE0E' });
    bit.style.left = `${Math.random() * 100}%`;
    bit.style.fontSize = `${18 + Math.random() * 16}px`;
    bits.append(bit);
    const drift = (Math.random() - 0.5) * 160;
    bit.animate([
      { transform: 'translate(0, -40px)' },
      { transform: `translate(${drift}px, ${innerHeight + 40}px) rotate(${(Math.random() - 0.5) * 1080}deg)` },
    ], { duration: 1900 + Math.random() * 1500, delay: Math.random() * 900, easing: 'cubic-bezier(.3, .2, .7, .9)', fill: 'both' })
      .onfinish = () => { if (!--left) bits.remove(); };
  }
}
