// The scoreboard: one winding double track of 120 holes and a shared last hole, drawn as SVG.
import { TARGET } from './engine.js';

const LEFT = 34, STEP = 9.9, GAP = 4, TOP = 16, ROW = 25, LANE = 9;
const RIGHT = LEFT + 29 * STEP + 5 * GAP;
export const WIDTH = RIGHT + 32, HEIGHT = TOP + 3 * ROW + LANE + 14;

/** Where hole `n` is for the player in seat 0 or 1. The lanes swap on each row so that each player's track is one line. */
export function hole(seat, n) {
  if (n >= TARGET) return { x: LEFT - 16, y: TOP + 3 * ROW + LANE / 2 };
  const lane = (row) => TOP + row * ROW + ((seat + row) % 2) * LANE;
  if (n < 1) return { x: LEFT - 13 + n * 10, y: lane(0) }; // 0 and -1 are the starting holes
  const row = Math.floor((n - 1) / 30), i = (n - 1) % 30;
  const along = i * STEP + Math.floor(i / 5) * GAP;
  return { x: row % 2 ? RIGHT - along : LEFT + along, y: lane(row) };
}

function track(seat) {
  let d = '';
  for (let row = 0; row < 4; row++) {
    const a = hole(seat, row * 30 + 1), b = hole(seat, row * 30 + 30);
    if (row) { const r = Math.abs(a.y - hole(seat, row * 30).y) / 2; d += `A${r} ${r} 0 0 ${row % 2} ${a.x} ${a.y}`; } else d += `M${a.x} ${a.y}`;
    d += `L${b.x} ${b.y}`;
  }
  return d;
}

const xy = ({ x, y }) => `cx="${x.toFixed(1)}" cy="${y.toFixed(1)}"`;
const seats = [0, 1];
const BOARD = `<rect width="${WIDTH}" height="${HEIGHT}" rx="12" class="wood"/>
  ${seats.map((s) => `<path d="${track(s)}" class="track s${s}"/>`).join('')}
  <g class="holes">${seats.map((s) => [-1, ...Array(TARGET).keys()].map((n) => `<circle ${xy(hole(s, n))} r="2"/>`).join('')).join('')}
  <circle ${xy(hole(0, TARGET))} r="4"/></g>
  <text x="${RIGHT + 21}" y="${TOP + 4.5 + ROW / 2 + 3}">30</text><text x="${LEFT - 21}" y="${TOP + 4.5 + 1.5 * ROW + 3}">60</text>
  <text x="${RIGHT + 21}" y="${TOP + 4.5 + 2.5 * ROW + 3}">90</text>`;

const pegAt = (seat, n, which) => { const { x, y } = hole(seat, n); return `<circle ${xy({ x, y })} r="4" class="peg s${seat}" data-peg="${seat}${which}"/>`; };

export function boardSvg(players, { score, back }) {
  const label = players.map((p) => `${p.name} ${score[p.id]}`).join(', ');
  return `<svg class="board" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="Score: ${label.replace(/[&<>"]/g, '')}">${BOARD}
    ${players.map((p, i) => pegAt(i, score[p.id] ? back[p.id] : -1, 'back') + pegAt(i, score[p.id], 'front')).join('')}</svg>`;
}
