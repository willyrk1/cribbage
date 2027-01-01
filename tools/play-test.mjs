// Two phones in headless Chrome play each other on a private local server, with real touch input.
// Usage: npm run play-test [layout|dropouts|game|updates|ahead]      The parts run side by side, each with its own server and browser.
// Needs Node 22+ and Chrome or Edge (set CHROME if it isn't found).
// Never touches the live database or Slack. Prints a folder of screenshots: look at them.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const { CHROME, ProgramFiles, LOCALAPPDATA } = process.env;
const chromePath = [
  CHROME, `${ProgramFiles}/Google/Chrome/Application/chrome.exe`, `${LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`,
  `${process.env['ProgramFiles(x86)']}/Microsoft/Edge/Application/msedge.exe`,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
].find((p) => p && fs.existsSync(p));
if (!chromePath) throw Error('Chrome not found. Set CHROME to the program.');

const PARTS = ['layout', 'dropouts', 'game', 'updates', 'ahead'];
const part = process.argv[2];
const shots = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'cribbage-shots-'));
if (!part) {
  const codes = await Promise.all(PARTS.map((name) => new Promise((r) => {
    let out = '';
    const p = spawn(process.execPath, [fileURLToPath(import.meta.url), name], { env: { ...process.env, SHOTS: shots } });
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    p.on('exit', (code) => { console.log(out); r(code); });
  })));
  console.log(`${codes.some(Boolean) ? 'FAILED' : 'All parts passed'}. Screenshots: ${shots}`);
  process.exit(codes.some(Boolean) ? 1 : 0);
}
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cribbage-chrome-'));
const port = await new Promise((r) => { const s = net.createServer().listen(0, () => { const { port: p } = s.address(); s.close(() => r(p)); }); });
const env = { ...process.env, PORT: String(port) };
delete env.LIVE; // never the real database
const server = spawn(process.execPath, [path.join(repo, 'tools/dev-server.mjs')], { env, stdio: 'ignore' });
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', 'about:blank'], { stdio: 'ignore' });

let passed = 0, failed = 0;
const ok = (what, good, detail = '') => { if (good) passed++; else failed++; console.log(`${good ? '  ok  ' : '  FAIL'} ${what}${good || detail === '' ? '' : ` (${detail})`}`); };
async function until(what, fn, ms = 10000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(25)) { const v = await fn(); if (v) return v; }
  throw Error(`Timed out waiting for ${what}`);
}

async function phone(debug, host, name, width, height) {
  // A window each: Chrome slows down tabs that are behind another one.
  const browser = new WebSocket((await (await fetch(`http://127.0.0.1:${debug}/json/version`)).json()).webSocketDebuggerUrl);
  const targetId = await new Promise((r) => {
    browser.onopen = () => browser.send(JSON.stringify({ id: 1, method: 'Target.createTarget', params: { url: 'about:blank', newWindow: true } }));
    browser.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.id === 1) r(m.result.targetId); };
  });
  browser.close();
  const ws = new WebSocket(`ws://127.0.0.1:${debug}/devtools/page/${targetId}`);
  await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  const pending = new Map(), errors = [];
  let n = 0;
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Fetch.requestPaused') return void stale(m.params);
    pending.get(m.id)?.(m); pending.delete(m.id);
  };
  const cmd = async (method, params = {}) => {
    const m = await new Promise((r, no) => {
      const timer = setTimeout(() => no(Error(`${name}: ${method} never answered`)), 15000);
      pending.set(++n, (x) => { clearTimeout(timer); r(x); }); ws.send(JSON.stringify({ id: n, method, params }));
    });
    if (m.error) throw Error(`${method}: ${m.error.message}`);
    return m.result;
  };
  const js = async (code) => {
    const r = await cmd('Runtime.evaluate', { expression: `(async()=>{${code}})()`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  /** From now on this phone has an older engine.js, `times` times over: as when the browser kept it. */
  let oldCopies = 0;
  const keepOldRules = async (times) => { oldCopies = times; await cmd('Fetch.enable', { patterns: [{ urlPattern: '*/js/engine.js' }] }); };
  const stale = async ({ requestId, request }) => {
    if (oldCopies-- <= 0) return cmd('Fetch.continueRequest', { requestId });
    const body = (await (await fetch(request.url)).text()).replace(/RULES = \d+/, 'RULES = 1');
    await cmd('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'text/javascript' }], body: Buffer.from(body).toString('base64') });
  };
  const size = (w, h) => cmd('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
  const calm = (on) => cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: on ? 'reduce' : 'no-preference' }] });
  await cmd('Runtime.enable'); await cmd('Page.enable');
  await size(width, height);
  await cmd('Emulation.setTouchEmulationEnabled', { enabled: true });
  await cmd('Emulation.setFocusEmulationEnabled', { enabled: true }); // both count as being looked at
  // Slack is faked inside the page, so nothing is ever posted.
  await cmd('Page.addScriptToEvaluateOnNewDocument', { source: `window.posts=[];const real=fetch;window.fetch=(u,o)=>String(u).includes('slack.com')?(posts.push(JSON.parse(o.body.get('payload')).text),Promise.resolve(new Response('ok'))):real(u,o);` });
  const finger = (type, p) => cmd('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p[0], y: p[1] }] : [] });
  const at = (sel) => js(`const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return null; const b=e.getBoundingClientRect(); return [b.left+b.width/2,b.top+b.height/2]`);
  const tap = async (sel) => {
    const p = await until(sel, () => at(`${sel}:not(:disabled)`), 4000).catch((e) => { throw Error(`${name}: ${e.message}`); });
    await finger('touchStart', p); await finger('touchEnd'); await wait(15);
  };
  const poke = async (p) => { await finger('touchStart', p); await finger('touchEnd'); };
  const drag = async (sel, to, during) => {
    const a = await at(sel);
    await finger('touchStart', a);
    for (let i = 1; i <= 8; i++) { await finger('touchMove', [a[0] + (to[0] - a[0]) * i / 8, a[1] + (to[1] - a[1]) * i / 8]); await wait(16); }
    await during?.();
    await finger('touchEnd'); await wait(30);
  };
  const state = () => js(`const r=await (await fetch('/db/rooms/'+location.hash.slice(1)+'/game.json')).json(); return r && JSON.parse(r.s)`);
  const shot = async (file) => { fs.writeFileSync(path.join(shots, `${file}.png`), Buffer.from((await cmd('Page.captureScreenshot')).data, 'base64')); };
  /** What is cut off, too small to tap or covering something else on this screen. */
  const layout = () => js(`const bad=[], W=innerWidth, H=innerHeight, box=e=>e.getBoundingClientRect();
    document.getAnimations().forEach(a=>{try{a.finish()}catch{}});
    if(document.documentElement.scrollWidth>W) bad.push('page too wide');
    for(const e of document.querySelectorAll('.game .chip,.board,.tray .btn,.hand .card,.pile .card,.middle .slot,.tally,.shown .card,.status b')){const b=box(e); if(b.width&&(b.left<-1||b.right>W+1||b.top<-1||b.bottom>H+1)) bad.push((e.className.baseVal??e.className)+' off screen')}
    const t=document.querySelector('.table'); if(t&&!document.querySelector('.showing')){const r=box(t); for(const e of t.querySelectorAll('.card,.spot,.tally')){const b=box(e); if(b.width&&(b.top<r.top-1||b.bottom>r.bottom+1)) bad.push(e.className+' outside the table')}
      const p=t.querySelector('.pile .card'), m=t.querySelector('.middle'); if(p&&box(p).top<box(m).bottom-1&&box(p).left<box(m).right) bad.push('pile over the middle')}
    for(const e of document.querySelectorAll('.game .btn,.game .chip')) if(box(e).height<39) bad.push(e.textContent.trim()+' is too small');
    return [...new Set(bad)].join('; ')`);
  const go = (url) => cmd('Page.navigate', { url });
  const key = async (k, code) => { for (const type of ['keyDown', 'keyUp']) await cmd('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: code }); };
  return { name, key, js, tap, poke, keepOldRules, drag, at, state, shot, layout, size, calm, errors, go, url: `http://${host}:${port}/`, close: () => ws.close() };
}

const E = await import('../js/engine.js');
const shown = (p) => p.js(`return document.querySelector('.actions .btn.main:not(:disabled)')?.dataset.do||''`);
const lifted = (p) => p.js(`return document.querySelectorAll('.hand .sel').length`);

/** Counts every hand. The button rests for a moment each time. */
const countAll = async (p) => { while (await until(`${p.name}’s count button`, () => shown(p)) === 'next') await p.tap('[data-do=next]'); };

/** One tap-driven move by whoever the game is waiting for. Returns what it was. */
async function move(phones, game) {
  for (const p of phones) {
    const s = E.seenBy(game, p.pid, !!game.prev && p.done === game.prev.t); // the two can be at different stages
    if (s.show && await until(`${p.name}’s count button`, () => shown(p)) === 'next') { await p.tap('[data-do=next]'); return 'count'; }
    if (!E.awaits(s, p.pid) && !(s.phase === 'over')) continue;
    if (s.show) { await until(`${p.name} next hand`, async () => await shown(p) === 'ready'); p.done = s.t; await p.tap('.actions [data-do=ready]'); await until('the next hand', () => p.js(`return document.querySelectorAll('.hand .card').length===6`)); return 'ready'; }
    if (s.stage === 'discard') {
      await until(`${p.name}’s six cards`, () => p.js(`return document.querySelectorAll('.hand .card').length===6 && !document.querySelector('.hand .sel') && !document.querySelector('.hand .moving')`)); // dealt cards are still flying in, and a tap would miss them
      for (const c of s.hands[p.pid].slice(-2)) await p.tap(`.hand [data-id="${c}"]`);
      await until('two lifted cards', async () => await lifted(p) === 2);
      await p.tap('.actions [data-do=discard]');
    } else {
      const c = s.left[p.pid].filter((x) => E.fits(s, x)).sort((a, b) => E.pegPoints([...E.currentCards(s), b]).points - E.pegPoints([...E.currentCards(s), a]).points)[0];
      await until(`${p.name}’s turn on screen`, () => p.js(`return document.title.startsWith('(YOUR TURN)') && document.querySelector('.tally b')?.textContent==='${E.currentCount(s)}'`));
      await p.tap(`.hand [data-id="${c}"]`);
      await until('a card lifted', async () => await lifted(p) === 1);
      await p.tap('.actions [data-do=play]');
    }
    await until('the move to arrive', async () => (await p.state()).t !== game.t);
    return s.stage;
  }
  throw Error(`Nobody can move: ${game.phase} ${game.stage}`);
}

const close = () => { server.kill(); chrome.kill(); };
const began = Date.now();
setTimeout(() => { console.log(`  FAIL ${part} took too long`); close(); process.exit(1); }, 110000).unref();
try {
  const debug = await until('Chrome', () => { try { return fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { return null; } });
  // Different addresses for the same server, so each phone has its own memory.
  const ann = await phone(debug, 'localhost', 'Ann', 390, 664);
  const bob = await phone(debug, '127.0.0.1', 'Bob', 360, 560);
  const both = [ann, bob];
  const everywhere = async (what) => {
    for (const [w, h] of [[390, 664], [360, 560], [740, 360], [1280, 800]]) {
      await ann.size(w, h); await wait(60);
      const bad = await ann.layout();
      ok(`${what} fits ${w}x${h}`, !bad, bad);
      await ann.shot(`${what.replace(/\W+/g, '-')}-${w}x${h}`);
    }
    await ann.size(390, 664);
  };

  console.log(`${part}\nJoining`);
  await until('the server', () => fetch(ann.url).then(() => true, () => false));
  await ann.go(ann.url); await until('home', () => ann.at('[data-do=create]')); await ann.shot('home');
  await ann.tap('[data-do=create]');
  for (const p of both) {
    if (p === bob) await bob.go(bob.url + '#' + await ann.js('return location.hash.slice(1)'));
    await until('the name box', () => p.at('[name=name]'));
    await p.js(`document.querySelector('[name=name]').value='${p.name}'`);
    await p.tap('[data-submit=name] .btn');
    await until('a seat', () => p.at('.seats .dot'));
    p.pid = (await p.state()).players.find((x) => x.name === p.name).id;
  }
  await until('Bob on Ann’s screen', () => ann.at('[data-do=start]:not(:disabled)'));
  await ann.shot('lobby');
  await ann.tap('[data-do=start]');
  await until('the deal', () => bob.at('.hand .card'));
  ok('both see the first deal', await ann.at('.hand .card') && await bob.at('.hand .card'));

  let s;
  if (part === 'layout') {
  console.log('One hand, with animations');
  await wait(1200);
  await everywhere('choosing for the crib');
  s = await ann.state();
  let pileShots = 0;
  while (s.phase === 'play' && s.stage !== 'show') {
    const did = await move(both, s);
    await wait(700);
    for (const p of both) { const bad = await p.layout(); if (bad) ok(`${p.name} after ${did}`, false, bad); }
    s = await ann.state();
    if (s.stage === 'peg' && s.pile.length >= 4 && !pileShots++) await everywhere('the play');
  }
  await until('the end of the play', async () => await shown(ann) === 'next');
  await ann.shot('end-of-play');
  ok('the hands are not given away before they are counted', !(await ann.js(`return document.querySelector('.items')`)));
  for (let i = 1; i <= s.show.steps.length; i++) { await ann.tap('[data-do=next]'); await wait(700); if (i === 1) await everywhere('counting'); else await ann.shot(`counting-${i}`); }
  const want = s.score[ann.pid];
  ok('the score on screen is right after counting', +(await ann.js(`return document.querySelectorAll('.chip b')[1].textContent`)) === want);
  for (const p of both) while (p.done !== s.t) await move([p], await ann.state());
  await until('the second deal', () => bob.js(`return document.querySelectorAll('.hand .card').length===6`));

  }
  if (part === 'dropouts') {
  console.log('Dragging, reloading and dropping out');
  for (const p of both) { s = await ann.state(); while (!E.hasDiscarded(s, p.pid)) { await wait(1000); await move([p], s); s = await ann.state(); } }
  await wait(900);
  s = await ann.state();
  const [turn, idle] = s.turn === ann.pid ? both : [bob, ann];
  const first = s.left[turn.pid][0], theirs = s.left[idle.pid][0];
  const tableAt = await turn.at('.table'), idleTable = await idle.at('.table');
  await idle.drag(`.hand [data-id="${theirs}"]`, idleTable);
  ok('dragging out of turn puts the card back', (await idle.state()).pile.length === 0 && await idle.at(`.hand [data-id="${theirs}"]`));
  const [hx, hy] = await turn.at(`.hand [data-id="${first}"]`);
  await turn.drag(`.hand [data-id="${first}"]`, [hx + 30, hy + 12]);
  ok('a small drag plays nothing', (await turn.state()).pile.length === 0);
  await turn.drag(`.hand [data-id="${first}"]`, tableAt, () => turn.shot('dragging'));
  await until('the dragged card', async () => (await turn.state()).pile.length === 1).catch(() => {});
  ok('dragging a card to the table plays it', (await turn.state()).pile[0]?.c === first);
  await turn.js('location.reload()'); await wait(300);
  await until('the game after a reload', () => turn.at('.hand .card'));
  ok('a reload comes straight back to the same hand', (await turn.js(`return document.querySelectorAll('.hand .card').length`)) === 3);

  await fetch(ann.url + 'dev/down');
  await until('Reconnecting', () => idle.js(`return document.querySelector('.offline')`));
  ok('says so when the connection drops', true); await idle.shot('offline');
  s = null;
  const card = await idle.js(`return +document.querySelector('.hand .card:not(.no)').dataset.id`);
  await idle.tap(`.hand [data-id="${card}"]`); await idle.tap('.actions [data-do=play]'); // played with no signal
  await wait(600);
  await fetch(ann.url + 'dev/up');
  await until('the late card', () => turn.js(`return !!document.querySelector('.pile [data-card="${card}"]')`), 20000);
  ok('a card played with no signal arrives when it returns', (await idle.state()).pile.length === 2);

  console.log('Slack');
  await until('Ann back online', () => ann.js(`return !document.querySelector('.offline')`), 20000);
  await ann.js(`localStorage.setItem('rackety.slack', JSON.stringify({url:'https://hooks.slack.com/services/T0/B0/rackety',who:{bob:'U099ZZZZZ'}}))`);
  await ann.tap('[data-do=menu]'); await ann.tap('dialog [data-do=slack]');
  ok('Rackety’s channel is not offered here', (await ann.js(`return document.querySelector('[name=url]').value`)) === '');
  ok('but its member IDs are', (await ann.js(`return document.querySelector('[data-name=Bob]').value`)) === 'U099ZZZZZ');
  await ann.js(`document.querySelector('[name=url]').value='https://hooks.slack.com/services/T0/B0/xyz'; document.querySelector('[data-name=Bob]').value='U012AB3CD'`);
  await ann.shot('slack');
  await ann.tap('dialog [data-submit] .btn.main');
  await until('Slack settings', async () => (await ann.state()).slack);
  await wait(300);
  const toBob = async () => { // play until Ann has just handed over to Bob
    for (;;) { s = await ann.state(); const mine = !s.show && E.awaits(s, ann.pid); await move(both, s); const now = await ann.state(); if (mine && !now.show && E.awaits(now, bob.pid) && !E.awaits(now, ann.pid)) return; }
  };
  await toBob(); await wait(300);
  ok('no message while Bob is looking', (await ann.js('return posts.length')) === 0);
  const hide = (v) => bob.js(`Object.defineProperty(document,'visibilityState',{value:'${v}',configurable:true}); document.dispatchEvent(new Event('visibilitychange'))`);
  await until('Ann’s turn', async () => { s = await ann.state(); if (!s.show && E.awaits(s, ann.pid) && !E.awaits(s, bob.pid)) return true; await move(both, s); return false; }, 20000);
  await hide('hidden'); await wait(400);
  while (E.awaits(await ann.state(), ann.pid) && (await ann.state()).stage === 'peg') await move([ann], await ann.state());
  await wait(500);
  s = await ann.state();
  const posts = await ann.js('return posts');
  ok('one message when Bob has put his phone down', posts.length === 1 && posts[0].startsWith('<@U012AB3CD>, it’s your turn in Cribbage!'), JSON.stringify(posts));
  console.log(`       ${posts[0]}`);
  await hide('visible'); await wait(300); await hide('hidden'); await wait(500);
  ok('a later glance at it does not bring another', (await ann.js('return posts.length')) === 1);
  await hide('visible'); await wait(300);
  await until('Ann to move while Bob looks', async () => {
    s = await ann.state();
    if (s.stage === 'peg' && s.turn === ann.pid && s.left[ann.pid].length > 2) { await move([ann], s); s = await ann.state(); return s.turn === bob.pid; }
    await move(both, s); return false;
  }, 40000);
  await wait(300); await ann.js('posts.length=0');
  await hide('hidden'); await wait(500);
  ok('Bob is told if he leaves straight after Ann’s move', (await ann.js('return posts.length')) === 1, JSON.stringify(await ann.js('return posts')));
  await hide('visible'); await wait(300);
  while (!(await ann.state()).show) await move(both, await ann.state());
  await wait(300); await hide('hidden'); await wait(500); await ann.js('posts.length=0');
  const before = (await ann.state()).round;
  // Forget that he was told, as if he had looked in and left again long after the last move.
  await ann.js(`const g=JSON.parse(localStorage.getItem('cribbage.games')); for (const k in g) delete g[k].told; localStorage.setItem('cribbage.games',JSON.stringify(g))`);
  while ((await ann.state()).round === before) await move([ann], await ann.state());
  await wait(500);
  ok('and when Ann goes on to the next hand without him', (await ann.js('return posts.length')) === 1, JSON.stringify(await ann.js('return posts')));
  await hide('visible'); await wait(300);

  }
  if (part === 'updates') {
  const open = 'dialog[open][data-kind=update]';
  const asked = (p) => p.js(`return document.querySelector('${open}')?.innerText||''`);
  const VERSION = await ann.js(`return (await import('/js/version.js')).VERSION`);
  const saved = async () => (await fetch(`${ann.url}db/rooms/${code}/game.json`)).json();
  const code = await ann.js('return location.hash.slice(1)');
  /** Saves the game again as if this version of the site had moved. */
  const write = async (app) => { const g = await saved(); const r = await fetch(`${ann.url}db/rooms/${code}/game.json`, { method: 'PUT', body: JSON.stringify({ v: g.v + 1, app, s: g.s }) }); await wait(400); return r.ok; };
  /** Makes the site seem to have this version, and has the phone look. */
  const site = (p, v) => p.js(`window.site=${v}; const real=window.real||=window.fetch; window.fetch=(u,o)=>/version\\.js\\?/.test(u)?Promise.resolve(new Response('export const VERSION = '+window.site+';')):real(u,o); document.dispatchEvent(new Event('visibilitychange')); await new Promise(r=>setTimeout(r,400))`);
  const reloaded = async (p) => { await p.js('window.old=true'); await p.tap(`${open} [data-do=update]`); await until('the page to reload', () => p.js(`return !window.old&&!!document.querySelector('.hand .card')`).catch(() => false)); await wait(500); };

  console.log('Updating');
  ok('says nothing when up to date', !await asked(ann));
  ok('moves carry the version', (await saved()).app === VERSION);
  ok('a copy without a version is refused', !await write(undefined));
  ok('so is an older one', !await write(VERSION - 1));
  ok('the same version is not', await write(VERSION) && !await asked(ann));
  await wait(1000);
  const first = await ann.js(`return document.querySelector('.hand .card').dataset.id`);
  await ann.tap(`.hand [data-id="${first}"]`);
  await site(ann, VERSION + 1);
  ok('waits while a card is lifted', await lifted(ann) === 1 && !await asked(ann));
  await ann.tap(`.hand [data-id="${first}"]`); await wait(400);
  ok('then asks', /Time to update/.test(await asked(ann)));
  await ann.shot('update');
  await ann.js(`document.querySelector('#dialog').click()`);
  await ann.key('Escape', 27); await wait(200);
  ok('cannot be brushed aside', !!await asked(ann));
  await reloaded(ann);
  ok('the button reloads into the same hand', await ann.js(`return document.querySelectorAll('.hand .card').length`) === 6 && !await asked(ann));
  await site(ann, VERSION + 1);
  ok('does not nag straight after updating', !await asked(ann));

  ok('a newer version can play', await write(VERSION + 1));
  await until('everybody to be asked', async () => await asked(ann) && await asked(bob)).catch(() => {});
  ok('and then everybody is asked at once', !!await asked(ann) && !!await asked(bob));
  ok('says so if the new version has not arrived', /still on its way/.test(await asked(ann)));
  const { v } = await saved();
  await bob.js(`document.querySelector('#dialog').close()`);
  for (const c of (await bob.state()).hands[bob.pid].slice(-2)) await bob.tap(`.hand [data-id="${c}"]`);
  await bob.poke(await bob.at('.actions [data-do=discard]')); await wait(500); // the question may be in the way, which is the point
  ok('an old copy cannot move', (await saved()).v === v && !!await asked(bob));

  // The browser kept an older file: it is fetched again without asking, and nobody can play until it arrives.
  await ann.js(`sessionStorage.clear(); document.querySelector('#dialog').close()`);
  await ann.keepOldRules(1); await ann.js('window.old=true').catch(() => {}); await ann.go(ann.url + '?again#' + code);
  await until('the right files', () => ann.js(`return (await import('/js/engine.js')).RULES===${VERSION} && !!document.querySelector('.hand .card')`).catch(() => false), 15000).catch(() => {});
  ok('an old file left in the browser is replaced', await ann.js(`return (await import('/js/engine.js')).RULES===${VERSION} && performance.getEntriesByType('navigation')[0].type==='reload'`));
  await ann.js('sessionStorage.clear()'); await ann.keepOldRules(99); await ann.go(ann.url + '?more#' + code);
  await until('the explanation', () => ann.js(`return /Almost there/.test(document.querySelector('${open}')?.innerText||'')`).catch(() => false), 15000).catch(() => {});
  ok('or says so if it cannot be yet', /Almost there/.test(await asked(ann)));
  await ann.keepOldRules(0);

  // A Rackety game has Rackety's version number, which means nothing here.
  await fetch(`${ann.url}db/rooms/RCKTY/game.json`, { method: 'PUT', body: JSON.stringify({ v: 1, app: VERSION + 50, s: JSON.stringify({ players: [], phase: 'lobby' }) }) });
  await bob.js(`sessionStorage.clear(); location.hash='RCKTY'`);
  await until('the refusal', () => bob.js(`return /isn’t a Cribbage game/.test(document.body.innerText)`));
  ok('a Rackety code does not ask for an update', !await asked(bob));

  // Database rules from before versions existed refuse the extra field.
  await bob.js(`location.hash=''`); await until('home', () => bob.at('[data-do=create]'));
  await bob.js(`const real=window.fetch; window.fetch=(u,o)=>o?.method==='PUT'&&/"app":/.test(o.body)?Promise.resolve(new Response('{}',{status:401})):real(u,o)`);
  await bob.tap('[data-do=create]'); await until('the name box', () => bob.at('[name=name]'));
  await bob.js(`document.querySelector('[name=name]').value='Bob'`); await bob.tap('[data-submit=name] .btn');
  await until('a seat', () => bob.at('.seats .dot'));
  ok('still starts and plays games with the old rules', (await bob.state()).players.length === 1);
  }
  if (part === 'ahead') {
  console.log('One player ahead of the other');
  const count = (p, sel) => p.js(`return document.querySelectorAll('${sel}').length`);
  const text = (p) => p.js('return document.body.innerText');
  s = await ann.state();
  const [dealer, first] = s.dealer === ann.pid ? both : [bob, ann];
  await move([first], s);
  await until('the turned-up card', () => first.at('#deck .card:not(.down)'));
  ok('whoever leads sees the turned-up card at once', /Your turn/.test(await text(first)));
  ok('the dealer does not', !await count(dealer, '#deck .card:not(.down)'));
  s = await ann.state();
  const lead = s.hands[first.pid][0];
  // The dealer finishing must not put down a card that is being considered, so lift one on each side.
  await dealer.tap(`.hand [data-id="${s.hands[dealer.pid][0]}"]`);
  await first.tap(`.hand [data-id="${lead}"]`);
  await first.js(`const c=location.hash.slice(1), at='/db/rooms/'+c+'/game.json', g=await (await fetch(at)).json(); await fetch(at,{method:'PUT',body:JSON.stringify({...g,v:g.v+1,s:JSON.stringify({...JSON.parse(g.s),slack:{url:'https://hooks.slack.com/services/T0/B0/xyz',who:{}}})})})`);
  const look = (v) => dealer.js(`Object.defineProperty(document,'visibilityState',{value:'${v}',configurable:true}); document.dispatchEvent(new Event('visibilitychange'))`);
  await look('hidden'); await wait(400);
  await first.tap('.actions [data-do=play]');
  await until('the Slack message', () => first.js('return posts.length'));
  const [post] = await first.js('return posts');
  ok('Slack tells the dealer, but not which card', /led the first card/.test(post) && !/[♣♦♥♠]/.test(post), post);
  await look('visible');
  await until('the early card', () => first.at(`.pile [data-card="${lead}"]`)); await wait(500);
  ok('the card led early is on the table', (await count(first, '.hand .card')) === 3 && /to choose for the crib/.test(await text(first)));
  ok('the dealer sees that, but not which card', /led the first card/.test(await text(dealer)) && !await count(dealer, '.pile .card'));
  ok('and keeps the card they had lifted', await lifted(dealer) === 1);
  await first.shot('led-early'); await dealer.shot('dealer-still-choosing');
  await first.js('location.reload()'); await wait(300);
  await until('the early card after a reload', () => first.at(`.pile [data-card="${lead}"]`));
  await dealer.tap(`.hand [data-id="${s.hands[dealer.pid][1]}"]`);
  await dealer.tap('.actions [data-do=discard]');
  await until('the lead', () => dealer.at(`.pile [data-card="${lead}"]`));
  ok('the dealer then sees it and plays', /Your turn/.test(await text(dealer)));

  let before;
  for (s = await ann.state(); s.stage === 'peg'; s = await ann.state()) { before = s; await move(both, s); }
  ok('last cards played themselves', s.pile.length === 8 && s.pile.length - before.pile.length > 1, `${before.pile.length} then ${s.pile.length}`);
  await wait(1800); await ann.shot('last-cards-ann'); await bob.shot('last-cards-bob');
  for (const p of both) { const bad = await p.layout(); ok(`${p.name}’s screen fits all that`, !bad, bad); }

  // Tapping on and on, as people do when the signal is slow, must not rush past what there is to see.
  await bob.js(`window.saw=[]; new MutationObserver(()=>{const h=document.querySelector('.status b')?.textContent; if(saw.at(-1)?.[0]!==h) saw.push([h,Date.now()])}).observe(document.body,{childList:true,subtree:true})`);
  const button = await bob.at('.actions .btn.main');
  for (let i = 0; i < 12; i++) { await bob.poke(button); await wait(120); }
  const saw = await bob.js('return saw.map(([h,at],i)=>h+" "+((saw[i+1]?.[1]??Date.now())-at)+"ms")');
  ok('tapping on and on does not rush the count', (await bob.js('return saw.every(([,at],i)=>!saw[i+1]||saw[i+1][1]-at>=1000)')) && !/Your turn/.test(saw.join()), saw.join(', '));

  await until('a button to press', () => shown(bob));
  const bobSaw = await text(bob);
  while ((await ann.state()).round === 1) await move([ann], await ann.state());
  await until('Ann’s next hand', async () => (await count(ann, '.hand .card')) === 6);
  await move([ann], await ann.state()); await wait(400);
  ok('Ann is choosing in the next hand', (await ann.state()).hands[ann.pid].length === 4);
  ok('Bob is still counting, undisturbed', await text(bob) === bobSaw, await text(bob));
  await bob.js('location.reload()'); await wait(300);
  await until('the count after a reload', () => bob.at('[data-do=next]'));
  await countAll(bob);
  await bob.tap('.actions [data-do=ready]');
  await until('Bob’s next hand', async () => (await count(bob, '.hand .card')) === 6);
  ok('then Bob catches up', (await ann.state()).round === 2);
  bob.done = (await ann.state()).prev.t;
  await bob.js('location.reload()'); await wait(300);
  await until('the hand after a reload', async () => (await count(bob, '.hand .card')) === 6);
  ok('and does not count it twice', true);
  await wait(900); await bob.shot('next-hand');
  await bob.tap('[data-do=lastCount]');
  ok('but can look back at it', await count(bob, 'dialog[open] .count') === 3 && await bob.js(`const d=document.querySelector('dialog'); return d.scrollWidth<=d.clientWidth`));
  await wait(300); await bob.shot('last-count');
  await bob.js(`document.querySelector('dialog [data-do=close]').scrollIntoView()`); await bob.tap('dialog [data-do=close]');
  await move([bob], await ann.state());
  ok('and plays on', (await ann.state()).hands[bob.pid].length === 4);
  }
  if (part === 'game') {
  console.log('To the end of the game');
  for (const p of both) await p.calm(true);
  // Most of the way there, as every count takes its time.
  await ann.js(`const at='/db/rooms/'+location.hash.slice(1)+'/game.json', g=await (await fetch(at)).json(), s=JSON.parse(g.s); for (const p of s.players) s.score[p.id]=s.back[p.id]=75; const r=await fetch(at,{method:'PUT',body:JSON.stringify({...g,v:g.v+1,s:JSON.stringify(s)})}); if(!r.ok) throw Error('refused')`);
  const stop = Date.now() + 80000;
  for (s = await ann.state(); s.phase === 'play' && Date.now() < stop; s = await ann.state()) { await move(both, s); }
  ok('the game finishes', s.phase === 'over', `${JSON.stringify(s.score)}`);
  for (const p of both) await countAll(p);
  await until('the result', () => ann.at('dialog[open] .scores')); await until('the result', () => bob.at('dialog[open] .scores'));
  const winner = s.result.winner === ann.pid ? ann : bob;
  ok('the winner is told', (await winner.js(`return document.querySelector('dialog h2').textContent`)) === 'You won!');
  await ann.shot('result');
  await ann.tap('dialog [data-do=ready]'); await wait(400);
  await bob.tap('dialog [data-do=ready]');
  await until('a new game', async () => (await ann.state()).match === 2);
  s = await ann.state();
  ok('the loser deals the next game', s.dealer !== winner.pid && s.phase === 'play' && s.wins[winner.pid] === 1);
  await ann.tap('[data-do=menu]'); await ann.tap('dialog [data-do=home]');
  await until('both names on the start page', () => ann.js(`return /Ann \\(you\\), Bob|Bob, Ann \\(you\\)/.test(document.querySelector('.btn .about')?.textContent)`));
  ok('the start page lists both players', true);
  await ann.shot('home-again');
  }
  for (const p of both) { ok(`${p.name}’s phone had no errors`, !p.errors.length, p.errors[0]); p.close(); }
} catch (e) { ok('ran to the end', false, e.stack); }
console.log(`${part}: ${passed} passed, ${failed} failed in ${Math.round((Date.now() - began) / 1000)}s`);
close();
await wait(500);
try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left in the temp folder */ }
process.exit(failed ? 1 : 0);
