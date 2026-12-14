// 探偵遊戯 テレビ（進行役）
// テレビが真相を持ち、ゲームを進める。スマホには、その人が見てよいものだけを送る。
// 真相はネット上には置かない。読み込み直しに備えて、この端末の中（localStorage）にだけ控えを残す。
import { createNet, isLocal } from './net.js';
import { generateCase, findConflicts, searchRoom, inquire, judgeGame, hindsight, revealOrder, recordSheet, makeRng } from './engine/engine.js';
import { createMind, afterTestimony, chooseAction, resolveAction, readFinding, chooseVote } from './engine/cpu.js';
import { CHARACTERS, TIMES, SECRETS } from './engine/data.js';
import { NARRATION, LINES, ROLE_TEXT } from './engine/texts.js';
import { confession, will, gogai, midEvent, testimonyLine } from './engine/story.js';
import { esc, SHORT, FULL, ROLE, ROOM, portrait, mark, PLAN_BOX, SEARCH_ROOMS, DIFF_NAME, SIDE_NAME, fmtSec } from './common.js';
import { PLAN_SVG } from './plan-svg.js';
import { sound } from './sound.js';

const SOLO = window.TY_SOLO || null;
const LS = 'ty-tv-state';
const DUR = { testimony: 30000, investigate: 60000, discuss: 180000, vote: 60000 };
const PHASES = ['事件発生', '練習', '証言', '捜査Ⅰ', '捜査Ⅱ', '評決'];
const EVENT_IMG = { blackout: 'event-teiden', visitor: 'event-raikyaku', phone: 'event-denwa', noise: 'event-butsuon' };
const EVENT_SE = { blackout: null, visitor: 'tobira', phone: 'denwa', noise: 'butsuon' };
const KANJI_MIN = { 0: '零', 15: '十五', 30: '三十', 45: '四十五' };

const stage = document.getElementById('stage');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let net = null;
let S = null;           // ゲームの状態（すべて JSON にできる形）
let shown = '';         // いま描いている画面の鍵。変わったときだけ描き直す
let seq = 0;            // 演出の通し番号。画面が変わったら古い演出を止める

/* ================= 状態 ================= */
const fresh = (keep = {}) => ({
  v: 1, code: keep.code || null, phase: 'lobby', sub: '', diff: keep.diff || 'normal', total: keep.total || 6,
  players: keep.players || [], wins: keep.wins || {}, online: [],
  c: null, seat: {}, who: {}, order: [], T: {}, turn: 0, tStart: 0, got: {},
  round: 0, acts: {}, published: [], inquired: {}, searches: [],
  votes: {}, ballots: [], shownBallots: 0, judge: null, deadline: 0, gogaiV: null,
});
const save = () => { if (SOLO) return; try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) { } };
const humans = () => S.players.filter((p) => !p.cpu);
const hostUid = () => humans()[0]?.uid || null;
const nameOf = (ch) => S.players.find((p) => p.uid === S.who[ch])?.name || '';
const isCpu = (ch) => !!S.players.find((p) => p.uid === S.who[ch])?.cpu;
const cc = () => ({ ...S.c, testimony: S.T });          // 実際に出た証言で読む事件

/* ================= 起動 ================= */
async function boot() {
  stage.innerHTML = `<div class="bp center"><p class="lead">接続しています</p></div>`;
  fit(); addEventListener('resize', fit);
  net = await createNet();
  let saved = null;
  if (!SOLO) { try { saved = JSON.parse(localStorage.getItem(LS) || 'null'); } catch (e) { } }
  if (saved && saved.phase !== 'lobby' && saved.c) {
    stage.innerHTML = `<div class="bp center col">
      <p class="lead">前のゲームが途中で止まっています。</p>
      <div class="row"><button class="tvbtn" id="resume">続きから始める</button><button class="tvbtn ghost" id="anew">新しく始める</button></div></div>`;
    await new Promise((res) => {
      stage.querySelector('#resume').onclick = () => { S = saved; res(); };
      stage.querySelector('#anew').onclick = () => { S = fresh({ wins: saved.wins }); res(); };
    });
    sound.unlock();
  } else S = fresh();
  S.code = await net.createRoom(S.phase !== 'lobby' ? S.code : undefined);
  if (SOLO) SOLO.code = S.code;
  net.onPlayers(onPlayers);
  net.onActions(onAct);
  net.onOnline((u) => { S.online = u; });
  if (SOLO) sound.unlock();
  shown = ''; render(); pushAll();
  resumeSequences();
  setInterval(tick, 250);
  addEventListener('keydown', (e) => { if (e.key === 'n' || e.key === 'N') hostCmd('next'); });
}

function fit() {
  const box = stage.parentElement;
  const k = Math.min(box.clientWidth / 1920, box.clientHeight / 1080);
  stage.style.transform = `translate(-50%,-50%) scale(${k})`;
}

/* ================= 参加 ================= */
function onPlayers(list) {
  const entries = Object.entries(list).map(([uid, v]) => ({ uid, name: String(v.name || '').slice(0, 8), t: v.t || 0 }))
    .sort((a, b) => (a.t || 0) - (b.t || 0));
  if (S.phase === 'lobby') {
    const cpus = S.players.filter((p) => p.cpu);
    const people = [];
    for (const e of entries) {
      if (people.some((p) => p.name === e.name)) continue;   // 同じ名前は先に入った人を優先
      if (people.length >= 8) break;
      people.push({ uid: e.uid, name: e.name, cpu: false });
    }
    S.players = [...people, ...cpus];
    if (S.total < humans().length) S.total = Math.min(8, Math.max(5, humans().length));
    if (SOLO && humans().length >= 1) { S.diff = SOLO.diff || 'normal'; S.total = SOLO.total || 6; save(); startGame(); return; }
  } else {
    // ゲーム中：同じ名前で入り直した人は、同じ席に戻す
    for (const e of entries) {
      const p = S.players.find((x) => !x.cpu && x.name === e.name);
      if (p && p.uid !== e.uid) {
        const ch = S.seat[p.uid]; delete S.seat[p.uid];
        p.uid = e.uid; if (ch) { S.seat[e.uid] = ch; S.who[ch] = e.uid; }
      }
    }
  }
  save(); redraw(); pushAll();
}

/* ================= スマホからの操作 ================= */
function onAct(a) {
  if (!a || !a.u) return;
  if (a.k === 'host') { if (a.u === hostUid()) hostCmd(a.cmd, a); return; }
  const ch = S.seat[a.u]; if (!ch) return;
  if (a.k === 'testimony' && S.phase === 'testimony' && S.sub === 'input' && S.order[S.turn] === ch) {
    const rows = sanitizeRows(ch, a.rows); if (!rows) return;
    rows.forEach((r, i) => { S.T[ch][i + 1] = r; });
    S.got[ch] = true; save(); pushAll(); redraw();
  }
  if (a.k === 'act' && S.phase === 'investigate' && !S.acts[ch]?.chosen) doAction(ch, a);
  if (a.k === 'publish' && S.phase === 'investigate' && S.acts[ch]?.chosen && !S.acts[ch].done) {
    const ids = (a.ids || []).filter((id) => S.acts[ch].found.some((f) => f.id === id));
    finishAction(ch, ids);
  }
  if (a.k === 'vote' && S.phase === 'vote' && S.c.cast.includes(a.target) && a.target !== ch) {
    S.votes[ch] = a.target; save(); pushAll(); redraw();
    if (Object.keys(S.votes).length === S.c.cast.length) endVote();
  }
}

function sanitizeRows(ch, rows) {
  const n = S.c.nT - 1;
  if (!Array.isArray(rows) || rows.length !== n) return null;
  const others = S.c.cast.filter((x) => x !== ch);
  return rows.map((r) => ({ room: PLAN_BOX[r?.room] ? r.room : S.T[ch][1].room, saw: [...new Set((r?.saw || []).filter((x) => others.includes(x)))] }));
}

/* ================= ホストの操作 ================= */
function hostCmd(cmd, a = {}) {
  if (cmd === 'set' && S.phase === 'lobby') {
    if (a.diff && DIFF_NAME[a.diff]) S.diff = a.diff;
    if (a.total) S.total = Math.min(8, Math.max(5, Math.max(humans().length, +a.total)));
    save(); redraw(); pushAll(); return;
  }
  if (cmd === 'start' && S.phase === 'lobby') { startGame(); return; }
  if (cmd === 'extend' && S.deadline) { S.deadline += 30000; save(); pushAll(); return; }
  if (cmd === 'again' && S.phase === 'result') { S = fresh({ code: S.code, players: S.players.filter((p) => !p.cpu), wins: S.wins, diff: S.diff, total: S.total }); go('lobby'); return; }
  if (cmd === 'next' || cmd === 'skip') next();
}

/* ================= 進行 ================= */
function go(phase, sub = '') {
  S.phase = phase; S.sub = sub; S.deadline = 0; seq++;
  save(); render(); pushAll();
}

function next() {
  const p = S.phase;
  if (p === 'meet') return go('gogai');
  if (p === 'gogai') return go('practice');
  if (p === 'practice') return startClock();
  if (p === 'clock') return startTurn(0);
  if (p === 'testimony') { if (S.sub === 'input') return endInput(); return; }
  if (p === 'table') return startRound(1);
  if (p === 'investigate') return endRound();
  if (p === 'findings') return S.round === 1 ? startEvent() : startDiscuss();
  if (p === 'event') return startRound(2);
  if (p === 'discuss') return startVote();
  if (p === 'vote') return endVote();
  if (p === 'reveal') return startTruth();
  if (p === 'truth') return go('will');
  if (p === 'will') return showResult();
}

function startGame() {
  const hs = humans();
  if (hs.length < 1) return;
  const need = S.total - hs.length;
  const cpuNames = ['CPU 一', 'CPU 二', 'CPU 三', 'CPU 四', 'CPU 五', 'CPU 六', 'CPU 七'];
  S.players = [...hs, ...Array.from({ length: Math.max(0, need) }, (_, i) => ({ uid: `cpu${i + 1}`, name: cpuNames[i], cpu: true }))];
  const seed = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
  const c = generateCase({ players: S.players.length, difficulty: S.diff, seed });
  delete c.verification; delete c.seed;
  S.c = c;
  // 席：人が2人以上いるときは、犯人と共犯を人に割り当てる（CPU が犯人だと推理の相手がいない）
  const rng = makeRng(seed ^ 0x5bd1e995);
  const hu = rng.shuffle(hs.map((p) => p.uid));
  const cpus = S.players.filter((p) => p.cpu).map((p) => p.uid);
  let chars = rng.shuffle(c.cast);
  if (hu.length >= 2) {
    const key = [c.culprit, ...(c.accomplice && hu.length >= 3 ? [c.accomplice] : [])];
    chars = [...key, ...chars.filter((x) => !key.includes(x))];
  }
  const uids = [...hu, ...cpus];
  S.seat = {}; S.who = {};
  uids.forEach((u, i) => { S.seat[u] = chars[i]; S.who[chars[i]] = u; });
  S.order = rng.shuffle(c.cast);
  S.T = JSON.parse(JSON.stringify(c.testimony));      // 21:00 は既定の証言で固定。それ以降は申告で上書き
  const finder = rng.pick(c.cast), whisper = rng.pick(c.cast.filter((x) => x !== finder));
  const m0 = 15 * c.crime.time;
  S.gogaiV = { finder: `${ROLE(finder)}の${SHORT(finder)}`, whispered: SHORT(whisper), from: KANJI_MIN[m0], to: KANJI_MIN[m0 + 15] };
  S.round = 0; S.acts = {}; S.published = []; S.inquired = {}; S.searches = []; S.votes = {}; S.judge = null;
  go('meet');
}

function startClock() { go('clock'); const my = seq; wait(3800).then(() => { if (my === seq) startTurn(0); }); }

function startTurn(i) {
  if (i >= S.order.length) { go('table'); return; }
  S.turn = i; S.got = {}; S.tStart = Date.now();
  go('testimony', 'input');
  const ch = S.order[i];
  S.deadline = S.tStart + (SOLO && isCpu(ch) ? 5000 : DUR.testimony); save(); pushAll();
  if (isCpu(ch)) S.got[ch] = true;                 // CPU は既定の証言。見せるのは30秒後で同じ
}
function endInput() {
  // 確定が早くても遅くても、テレビに出すのは30秒が過ぎてから（入力の早さで嘘を見抜かれないように）
  if (S.sub !== 'input') return;
  const ch = S.order[S.turn];
  if (!S.got[ch]) for (let t = 1; t < S.c.nT; t++) S.T[ch][t] = JSON.parse(JSON.stringify(S.c.testimony[ch][t]));
  S.sub = 'speak'; S.deadline = 0; seq++; save(); render(); pushAll();
  speak(seq);
}

async function speak(my) {
  const ch = S.order[S.turn];
  const box = stage.querySelector('#dlgText');
  for (let t = 1; t < S.c.nT; t++) {
    if (my !== seq) return;
    const line = testimonyLine(S.c, ch, t, S.T);
    const span = document.createElement('span'); box.appendChild(span);
    await sound.say(span, line, SHORT(ch));
    const cell = stage.querySelector(`[data-cell="${ch}-${t}"]`);
    if (cell) { cell.textContent = ROOM(S.T[ch][t].room); cell.classList.add('in'); }
    await wait(500);
  }
  await wait(1300);
  if (my === seq) startTurn(S.turn + 1);
}

/* ---------- 捜査 ---------- */
function startRound(r) {
  S.round = r; S.acts = {};
  go('investigate');
  S.deadline = Date.now() + DUR.investigate; save(); pushAll();
  const my = seq;
  S.c.cast.filter(isCpu).forEach((ch) => {
    wait(4000 + Math.random() * 14000).then(() => { if (my === seq && S.phase === 'investigate') cpuAct(ch); });
  });
}

function minds() {
  const c = cc(); const M = {};
  for (const p of c.cast) { M[p] = createMind(c, p); afterTestimony(c, M[p]); }
  for (const p of c.cast) S.published.forEach((x) => readFinding(c, M[p], { id: x.id }));
  return M;
}

function cpuAct(ch) {
  if (S.acts[ch]?.chosen) return;
  const c = cc(); const M = minds(); const m = M[ch];
  m.inquired = !!S.inquired[ch];
  const rng = makeRng(Date.now() & 0xffffff);
  const a = chooseAction(c, m, rng);
  if (a.kind === 'inquire') { doAction(ch, { kind: 'inquire', person: a.person, time: a.time }, true); finishAction(ch, []); return; }
  doAction(ch, { kind: 'search', room: a.room }, true);
  const res = resolveAction(c, m, a, rng);
  const keep = (id) => { const cl = clueOf(id); if (cl.kind !== 'secret') return true; if (cl.owner === ch || cl.partner === ch) return false; return rng.next() < 0.5; };
  finishAction(ch, (res.public || []).map((f) => f.id).filter((id) => S.acts[ch].found.some((f) => f.id === id) && keep(id)));
}

function doAction(ch, a, cpu = false) {
  const act = { kind: null, chosen: true, done: false, found: [] };
  if (a.kind === 'inquire' && !S.inquired[ch] && S.c.cast.includes(a.person) && a.person !== ch && +a.time >= 0 && +a.time < S.c.nT) {
    const r = inquire(S.c, a.person, +a.time);
    Object.assign(act, { kind: 'inquire', person: a.person, time: +a.time, room: r.room });
    S.inquired[ch] = true;
  } else {
    const room = SEARCH_ROOMS.includes(a.room) || a.room === 'hall' ? a.room : 'hall';
    act.kind = 'search'; act.room = room;
    act.found = searchRoom(S.c, room, { afterBlackout: !!S.c.blackoutDone });
    S.searches.push({ by: ch, room });
  }
  S.acts[ch] = act; save(); pushAll(); redraw();
  if (act.kind === 'inquire' && !cpu) finishAction(ch, []);
}

function finishAction(ch, ids) {
  const act = S.acts[ch]; if (!act || act.done) return;
  act.done = true; act.pub = ids;
  ids.forEach((id) => { if (!S.published.some((x) => x.id === id)) S.published.push({ id, by: ch, round: S.round }); });
  save(); pushAll(); redraw();
  if (S.c.cast.every((p) => S.acts[p]?.done)) endRound();
}

function endRound() {
  if (S.phase !== 'investigate') return;
  for (const p of S.c.cast) {
    if (!S.acts[p]?.chosen) { if (isCpu(p)) cpuAct(p); else S.acts[p] = { kind: 'none', chosen: true, done: true, found: [], pub: [] }; }
    else if (!S.acts[p].done) { S.acts[p].done = true; S.acts[p].pub = []; }
  }
  go('findings');
  if (S.published.some((x) => x.round === S.round && clueOf(x.id)?.kind === 'secret')) sound.se('hanko');
}
const clueOf = (id) => S.c.clues.find((x) => x.id === id);

function startEvent() {
  S.c.blackoutDone = true;
  go('event');
  const my = seq; const ev = S.c.midEvent;
  sound.stopBgm(400);
  if (EVENT_SE[ev]) sound.se(EVENT_SE[ev]);
  (async () => {
    await wait(4200); if (my !== seq) return;
    const el = stage.querySelector('#evBack'); if (el) { el.hidden = false; }
    await wait(4500); if (my === seq) startRound(2);
  })();
}

function startDiscuss() { go('discuss'); S.deadline = Date.now() + DUR.discuss; save(); pushAll(); }

/* ---------- 評決 ---------- */
function startVote() {
  S.votes = {};
  go('vote');
  S.deadline = Date.now() + DUR.vote; save(); pushAll();
  const M = minds();
  S.c.cast.filter(isCpu).forEach((ch) => { S.votes[ch] = chooseVote(cc(), M[ch]) || S.c.cast.find((x) => x !== ch); });
  save(); pushAll(); redraw();
}
function endVote() {
  if (S.phase !== 'vote') return;
  const M = minds();
  for (const p of S.c.cast) if (!S.votes[p]) S.votes[p] = chooseVote(cc(), M[p]) || S.c.cast.find((x) => x !== p);
  const ro = revealOrder(S.votes, makeRng(Date.now() & 0xffff));
  S.ballots = ro.ballots; S.shownBallots = 0;
  S.judge = judgeGame(S.c, S.votes, { published: S.published.map((x) => x.id), T: S.T });
  go('reveal');
  runReveal(seq);
}
async function runReveal(my) {
  await wait(1500);
  for (let i = S.shownBallots; i < S.ballots.length; i++) {
    if (my !== seq) return;
    S.shownBallots = i + 1; save();
    sound.se('kami-mekuru', 0.8);
    redraw(true);
    await wait(i >= S.ballots.length - 3 ? 2000 : 1200);
  }
  if (my !== seq) return;
  await wait(800);
  S.sub = 'done'; save(); sound.se('hanko'); redraw(true); pushAll();
}

/* ---------- 真相・結果 ---------- */
function startTruth() { go('truth'); runTruth(seq); }

// 読み込み直したとき、途中だった演出をやり直す
function resumeSequences() {
  const p = S.phase;
  if (p === 'clock') startClock();
  else if (p === 'testimony' && S.sub === 'speak') { speak(seq); }
  else if (p === 'event') startEvent();
  else if (p === 'reveal' && S.sub !== 'done') runReveal(seq);
  else if (p === 'truth') runTruth(seq);
  else if (p === 'investigate') { const my = seq; S.c.cast.filter(isCpu).forEach((ch) => wait(3000).then(() => { if (my === seq) cpuAct(ch); })); }
}
async function runTruth(my) {
  const solved = S.judge.solved;
  sound.stopBgm(800);
  if (!solved) { await wait(5200); if (my !== seq) return; }
  const furi = sound.loop('furiko-loop', 0.6);
  const sh = (sel, on = true) => { const el = stage.querySelector(sel); if (el) el.classList.toggle('show', on); };
  sh('#unsolved', false);
  await wait(2200); if (my !== seq) { furi && furi.pause(); return; }
  sh('#tName');
  await wait(2600); if (furi) furi.pause();
  if (my !== seq) return;
  sound.bgm('shinsou');
  sh('#tConf');
  const el = stage.querySelector('#confText');
  if (el) await sound.say(el, confession(S.c), SHORT(S.c.culprit), { speed: 40 });
}

function showResult() {
  const j = S.judge;
  for (const p of S.c.cast) { const nm = nameOf(p); if (j.result[p].win && !isCpu(p)) S.wins[nm] = (S.wins[nm] || 0) + 1; }
  go('result');
}

/* ================= 時計 ================= */
function tick() {
  if (!S) return;
  const left = S.deadline ? S.deadline - Date.now() : null;
  const t = stage.querySelector('#timer'); if (t) t.textContent = left != null ? fmtSec(left) : '';
  if (S.deadline && left <= 0) {
    S.deadline = 0;
    if (S.phase === 'testimony' && S.sub === 'input') endInput();
    else if (S.phase === 'investigate') endRound();
    else if (S.phase === 'discuss') startVote();
    else if (S.phase === 'vote') endVote();
  }
}

/* ================= スマホへ送る ================= */
function pushAll() {
  if (!net || !S) return;
  const host = hostUid();
  const pub = {
    phase: S.phase, sub: S.sub, code: S.code, host, deadline: S.deadline || 0, now: Date.now(), round: S.round,
    diff: S.diff, total: S.total, names: S.players.filter((p) => !p.cpu).map((p) => p.name),
    nT: S.c ? S.c.nT : 0,
    cast: S.c ? S.c.cast.map((ch) => ({ id: ch, player: nameOf(ch), cpu: isCpu(ch) })) : [],
    turn: S.phase === 'testimony' ? S.order[S.turn] : null,
    votedN: Object.keys(S.votes || {}).length,
    published: S.c ? S.published.map((x) => ({ ...publicClue(x.id), by: x.by })) : [],
  };
  net.setPub(pub);
  for (const p of S.players) if (!p.cpu) net.setPriv(p.uid, privFor(p.uid));
}

function publicClue(id) {
  const cl = clueOf(id);
  return { id, room: cl.room, kind: cl.kind, text: cl.text };
}

function privFor(uid) {
  if (!S.c || !S.seat[uid]) return { seated: false };
  const ch = S.seat[uid], c = S.c;
  const side = ch === c.culprit ? 'culprit' : ch === c.accomplice ? 'accomplice' : 'innocent';
  const sec = c.secrets[ch];
  const o = {
    seated: true, ch, side,
    roleText: ROLE_TEXT[side].replace('{culprit}', side === 'accomplice' ? FULL(c.culprit) : ''),
    secret: sec ? { name: SECRETS.find((x) => x.id === sec.id).name, time: TIMES[sec.time], room: ROOM(sec.room), partner: sec.partner ? SHORT(sec.partner) : null } : null,
    sheet: recordSheet(c, ch),
    path: c.paths[ch],
    practice: testimonyLine(c, ch, 0, S.T),
    myTurn: S.phase === 'testimony' && S.sub === 'input' && S.order[S.turn] === ch,
    sent: !!S.got?.[ch],
    defaultRows: c.records[ch].slice(1).map((r) => ({ room: r.room, saw: r.saw })),
    act: S.phase === 'investigate' || S.phase === 'findings' ? (S.acts[ch] || null) : null,
    canInquire: !S.inquired[ch],
    vote: S.votes?.[ch] || null,
  };
  if (o.act && o.act.kind === 'inquire') o.act = { ...o.act, roomName: ROOM(o.act.room) };
  if (S.phase === 'result' && S.judge) {
    o.result = S.judge.result[ch];
    o.hind = hindsight(c, S.T, { searches: S.searches, votes: S.votes })[ch]?.text || '';
    o.culprit = c.culprit;
  }
  return o;
}

/* ================= 描画 ================= */
function redraw(force = false) { if (force) shown = ''; render(); }

function render() {
  const key = `${S.phase}|${S.sub}|${S.turn}|${S.round}|${S.shownBallots}|${S.phase === 'lobby' ? JSON.stringify([S.players, S.diff, S.total]) : ''}|${S.phase === 'investigate' ? Object.keys(S.acts).filter((k) => S.acts[k].done).length : ''}|${S.phase === 'vote' ? Object.keys(S.votes).length : ''}|${S.phase === 'testimony' && S.sub === 'input' ? JSON.stringify(S.got) : ''}`;
  if (key === shown) return;
  shown = key;
  const f = VIEWS[S.phase]; if (!f) return;
  stage.innerHTML = f();
  const after = AFTER[S.phase]; if (after) after();
  tick();
}

const phasebar = (active, right = '') => `<div class="pbar"><div class="phs">${PHASES.map((p) => p === active ? `<b>${p}</b>` : `<span>${p}</span>`).join('<i>―</i>')}</div>${right}</div>`;
const timerBox = (label = '残り時間') => `<div class="tbox"><small>${label}</small><b id="timer"></b></div>`;
const header = (label, title) => `<div class="hd"><span>${esc(label)}</span><h1>${esc(title)}</h1></div>`;
const tok = (ch) => `<i class="tki">${mark(ch)}</i>`;

function table(focus, { upto = 99, conflicts = [], speaking = null } = {}) {
  const c = S.c, T = S.T;
  const bad = new Set(); conflicts.forEach((k) => k.people.forEach((p) => bad.add(`${p}-${k.time}`)));
  const rows = S.order.map((ch, i) => {
    const cells = [];
    for (let t = 0; t < c.nT; t++) {
      const filled = t === 0 || i < upto;
      const txt = filled ? ROOM(T[ch][t].room) : '';
      const ng = bad.has(`${ch}-${t}`);
      cells.push(`<td class="${t === focus ? 'fc' : ''}" data-cell="${ch}-${t}">${ng ? `<span class="ng">${esc(txt)}</span>` : esc(txt)}</td>`);
    }
    return `<tr class="${speaking === ch ? 'now' : ''}"><th>${mark(ch, 18)} ${esc(SHORT(ch))}<small class="pn">${esc(nameOf(ch))}</small></th>${cells.join('')}</tr>`;
  }).join('');
  return `<table class="t"><thead><tr><th>人物</th>${TIMES.slice(0, c.nT).map((t, i) => `<th class="${i === focus ? 'fc' : ''}">${t}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`;
}

function plan(time, { tokens = true, only = null } = {}) {
  const c = S.c;
  let html = `<div class="plan">${PLAN_SVG}<div class="scene" style="${sceneStyle()}">現場</div>`;
  if (tokens && time != null) {
    const byRoom = {};
    for (const ch of (only || S.order)) { const r = S.T[ch][time]?.room; if (r) (byRoom[r] = byRoom[r] || []).push(ch); }
    for (const [r, list] of Object.entries(byRoom)) {
      const [x, y, w, h] = PLAN_BOX[r];
      list.forEach((ch, i) => {
        const perRow = Math.max(1, Math.floor((w - 40) / 86));
        const col = i % perRow, row = Math.floor(i / perRow);
        const left = r === 'hall' ? x + 120 + i * 120 : x + 30 + col * 86;
        const top = r === 'hall' ? y + 8 : y + (r === 'bedroom' ? 130 : 96) + row * 86;
        html += `<div class="tk" style="left:${left}px;top:${top}px">${tok(ch)}<b>${esc(SHORT(ch))}</b></div>`;
      });
    }
  }
  return html + '</div>';
}
const sceneStyle = () => S.c.crime.room === 'bedroom' ? 'left:556px;top:226px' : 'left:150px;top:226px';

function sheet(inner, cls = '') { return `<div class="sheet ${cls}">${inner}</div>`; }

function evidenceList(limit = 8) {
  const items = S.published.slice(-limit).map((x) => {
    const cl = clueOf(x.id);
    const stamp = cl.kind === 'secret' ? '<span class="stamp">醜聞</span>' : '';
    return `<li><b>${esc(ROOM(cl.room))}</b><span>${esc(cl.text)}${stamp}</span></li>`;
  }).join('');
  const more = S.published.length > limit ? `<li class="none">ほか、前に公開された手がかりが ${S.published.length - limit} 件</li>` : '';
  return `<ul class="ev ${S.published.length > 6 ? 'many' : ''}">${items || '<li class="none">まだ公開された手がかりはありません</li>'}${more}</ul>`;
}

const VIEWS = {
  lobby() {
    const url = phoneUrl();
    const hs = humans();
    const list = Array.from({ length: 8 }, (_, i) => {
      const p = hs[i];
      return p ? `<li><b>${esc(p.name)}</b>${i === 0 ? '<small>進行役</small>' : ''}</li>` : `<li class="empty">${i < S.total ? 'CPU' : '―'}</li>`;
    }).join('');
    return `<div class="bp">
      <div class="lobby-title"><span>探偵遊戯　其ノ一</span><h1>白鷺館事件</h1></div>
      <div class="lobby-join">
        <div class="qr" id="qr"></div>
        <div class="col">
          <small>スマホで読み取るか、下の番号を入れて参加</small>
          <div class="code">${esc(S.code || '')}</div>
          <small class="url">${esc(url)}</small>
        </div>
      </div>
      ${sheet(`<h2>参加者</h2><ol class="plist">${list}</ol>
        <p class="note">難しさ：<b>${DIFF_NAME[S.diff]}</b>　人数：<b>${S.total}人</b>（足りない分はCPU）</p>
        <p class="note">最初に参加した人が進行役です。進行役のスマホで始めます。</p>`, 'lobby-sheet')}
      ${sound.on ? '' : '<button class="tvbtn sound" id="snd">音を出す</button>'}
      ${phasebar('', '<span class="hint">テレビの N キーでも次へ進めます</span>')}
    </div>`;
  },
  meet() {
    const cards = S.c.cast.map((ch) => `<figure class="card">
      <img src="${portrait(ch)}" alt="${esc(FULL(ch))}の肖像">
      <figcaption><b>${mark(ch, 20)} ${esc(FULL(ch))}</b><small>${esc(ROLE(ch))}</small><span class="pl">${isCpu(ch) ? 'CPU' : esc(nameOf(ch))}</span></figcaption></figure>`).join('');
    return `<div class="bp">${header('今夜の顔ぶれ', '顔合わせ')}
      <div class="cards n${S.c.cast.length}">${cards}</div>
      ${phasebar('事件発生', '<span class="hint">スマホで自分の役と秘密を確かめてください</span>')}</div>`;
  },
  gogai() {
    const g = gogai(S.c, S.gogaiV);
    const sus = S.c.cast.map((ch) => `<li>${mark(ch, 22)}<b>${esc(SHORT(ch))}</b><small>${esc(ROLE(ch))}</small></li>`).join('');
    return `<div class="news">
      <div class="nhead"><div class="v brand">白鷺日報</div><div class="v date">十一月三日　夜</div></div>
      <div class="nhl"><div class="v big">${esc(g.headline[0])}</div><div class="v big inv">${esc(g.headline[1])}</div></div>
      <div class="nsub"><div class="v">${esc(g.sub[0])}</div><div class="v lo">${esc(g.sub[1])}</div></div>
      <div class="v nbody">${g.body.map((b) => `<p>　${esc(b)}</p>`).join('')}</div>
      <figure class="nfig"><img src="img/mansion.jpg" alt="嵐の夜の白鷺館"><figcaption>${esc(g.caption)}</figcaption></figure>
      <div class="nfoot"><div class="v vlab">容疑者</div><ul>${sus}</ul></div>
    </div>`;
  },
  practice() {
    const k = S.c.practice;
    return `<div class="bp">${header('練習の回', '21:00 の証言')}
      ${plan(0)}
      ${sheet(`<h2>行動表</h2>${table(0, { upto: 0, conflicts: [{ time: 0, people: k.people }] })}`, 'side')}
      <div class="dlg narr"><p id="narr"></p></div>
      ${phasebar('練習', '<span class="hint">進行役のスマホで次へ</span>')}</div>`;
  },
  clock() {
    return `<div class="bp">${header('証言', '時計')}
      <div class="clockL"><small>時刻が進みました</small><b>21:15</b><p>この時刻に、どこにいたか。<br>誰を見たか。</p></div>
      ${clockSvg()}
      ${phasebar('証言', `<span class="hint">次は ${TIMES.slice(1, S.c.nT).join('・')} の申告です</span>`)}</div>`;
  },
  testimony() {
    const ch = S.order[S.turn];
    const speaking = S.sub === 'speak';
    const focus = S.c.nT - 1;
    return `<div class="bp">${header('事件記録', '白鷺館　当主殺害事件')}
      <div class="turn"><small>証言中</small><b>${mark(ch, 30)} ${esc(SHORT(ch))}<span>${esc(nameOf(ch))}</span></b></div>
      ${plan(focus, { only: S.order.slice(0, S.turn) })}
      ${sheet(`<h2>行動表</h2>${table(focus, { upto: S.turn, speaking: ch })}`, 'side')}
      ${speaking ? `<div class="dlg"><img src="${portrait(ch)}" alt="${esc(FULL(ch))}の肖像"><div><b>${mark(ch, 24)} ${esc(FULL(ch))}<small>${esc(nameOf(ch))}</small></b><p id="dlgText"></p></div></div>`
        : `<div class="dlg wait"><p>${esc(SHORT(ch))}が、スマホで証言を書いています。</p></div>`}
      ${phasebar('証言', speaking ? '' : timerBox('申告まで'))}</div>`;
  },
  table() {
    const ks = findConflicts(cc());
    return `<div class="bp">${header('証言が出そろいました', '行動表')}
      ${plan(S.c.crime.time)}
      ${sheet(`<h2>行動表</h2>${table(S.c.crime.time, { upto: 99, conflicts: ks })}<p class="foot">赤い丸は、食い違っている証言です（${ks.length}件）。</p>`, 'side')}
      ${phasebar('証言', '<span class="hint">次は捜査です</span>')}</div>`;
  },
  investigate() {
    const done = S.c.cast.map((ch) => `<li class="${S.acts[ch]?.done ? 'ok' : ''}">${mark(ch, 20)} ${esc(SHORT(ch))}<small>${S.acts[ch]?.done ? '済' : '捜査中'}</small></li>`).join('');
    return `<div class="bp">${header(`捜査　第${S.round === 1 ? '一' : '二'}回`, '部屋を調べる・記録を照会する')}
      ${plan(null, { tokens: false })}
      ${sheet(`<h2>公開された手がかり</h2>${evidenceList()}<h2 class="mt">捜査の進み</h2><ul class="done">${done}</ul>`, 'side')}
      ${phasebar(S.round === 1 ? '捜査Ⅰ' : '捜査Ⅱ', timerBox())}</div>`;
  },
  findings() {
    const rows = S.c.cast.map((ch) => {
      const a = S.acts[ch] || {};
      const what = a.kind === 'search' ? `${ROOM(a.room)}を調べた` : a.kind === 'inquire' ? '記録を照会した' : '何もしなかった';
      const pl = a.pub || [];
      const pubs = pl.slice(0, 3).map((id) => { const cl = clueOf(id); return `<li>${esc(cl.text)}${cl.kind === 'secret' ? '<span class="stamp">醜聞</span>' : ''}</li>`; }).join('') + (pl.length > 3 ? `<li>ほか ${pl.length - 3} 件</li>` : '');
      let say = '';
      if (isCpu(ch)) {
        const L = LINES[ch];
        say = a.pub?.length ? L.share.replace('{room}', ROOM(a.room)).replace('{finding}', clueOf(a.pub[0]).text) : L.hide;
      }
      return `<div class="fr"><img src="${portrait(ch)}" alt=""><div><b>${mark(ch, 20)} ${esc(SHORT(ch))}<small>${esc(nameOf(ch))}</small><em>${esc(what)}</em></b>
        ${pubs ? `<ul>${pubs}</ul>` : '<p class="none">公開した手がかりはない</p>'}${say ? `<q>${esc(say)}</q>` : ''}</div></div>`;
    }).join('');
    return `<div class="bp">${header(`捜査　第${S.round === 1 ? '一' : '二'}回の結果`, '捜査の報告')}
      <div class="finds">${rows}</div>
      ${phasebar(S.round === 1 ? '捜査Ⅰ' : '捜査Ⅱ', '<span class="hint">進行役のスマホで次へ</span>')}</div>`;
  },
  event() {
    const e = midEvent(S.c);
    return `<div class="full"><img src="img/${EVENT_IMG[e.id]}.jpg" alt="${esc(e.name)}">
      <div class="vt"><p class="vlab">途中の出来事</p><h1>${esc(e.out.replace(/^──/, ''))}</h1><p id="evBack" hidden>${esc(e.back)}</p></div></div>`;
  },
  discuss() {
    const ks = findConflicts(cc());
    return `<div class="bp">${header('評決の前に', '話し合い')}
      ${sheet(`<h2>行動表</h2>${table(S.c.crime.time, { upto: 99, conflicts: ks })}`, 'left')}
      ${sheet(`<h2>公開された手がかり</h2>${evidenceList(12)}`, 'side')}
      ${phasebar('評決', timerBox())}</div>`;
  },
  vote() {
    return `<div class="full"><img src="img/scene-verdict.jpg" alt="扉へ向かう足跡">
      <div class="vt"><h1>犯人は、この中に</h1><p>手元のスマホで、犯人だと思う一人を選んでください。</p><p class="cnt">投票 ${Object.keys(S.votes).length} / ${S.c.cast.length}</p></div>
      ${phasebar('評決', timerBox())}</div>`;
  },
  reveal() {
    const shownB = S.ballots.slice(0, S.shownBallots);
    const tally = {}; shownB.forEach((b) => { tally[b] = (tally[b] || 0) + 1; });
    const cols = S.c.cast.map((ch) => `<div class="vc ${S.sub === 'done' && S.judge.arrested === ch ? 'arr' : ''}">
      <img src="${portrait(ch)}" alt=""><b>${mark(ch, 20)} ${esc(SHORT(ch))}</b><small>${esc(nameOf(ch))}</small>
      <div class="slips">${Array.from({ length: tally[ch] || 0 }, () => '<i></i>').join('')}</div><span class="n">${tally[ch] || 0}</span></div>`).join('');
    const res = S.sub === 'done' ? (S.judge.arrested ? `<p class="verdict">${esc(FULL(S.judge.arrested))}を、逮捕する。</p>` : '<p class="verdict">票が並んだ。逮捕なし。</p>') : '';
    return `<div class="bp">${header('評決', '開票')}
      <div class="votes n${S.c.cast.length}">${cols}</div>${res}
      ${phasebar('評決', '<span class="hint">票の少ない人から開けます。最多票の一人が逮捕。同数なら逮捕なし</span>')}</div>`;
  },
  truth() {
    const ch = S.c.culprit;
    return `<div class="dark">
      ${S.judge.solved ? '' : `<div class="full show" id="unsolved"><img src="img/scene-unsolved.jpg" alt="嵐の明けた白鷺館"><div class="vt ink"><h1>迷宮入り</h1><p>嵐は明けた。真相を知る者は、<br>まだ、この中にいる。</p></div></div>`}
      <div class="tname" id="tName"><small>犯人は</small><b>${mark(ch, 56)} ${esc(FULL(ch))}</b><span>${esc(nameOf(ch))}</span></div>
      <div class="full conf" id="tConf"><img src="img/confess-${ch}.jpg" alt="${esc(FULL(ch))}の告白">
        <div class="ctext"><small>真相</small><h2>${mark(ch, 34)} ${esc(FULL(ch))}</h2><p id="confText"></p></div></div>
    </div>`;
  },
  will() {
    const w = will(S.c);
    const items = w.items.filter((it) => S.c.cast.includes(it.who)).map((it) => `<li class="${it.culprit ? 'cul' : ''}"><b>${mark(it.who, 18)} ${esc(SHORT(it.who))}</b><span>${esc(it.text)}</span></li>`).join('');
    return `<div class="full"><img src="img/scene-will.jpg" alt="封を切る手元">
      <div class="will"><small>隠された遺言書</small><h1>${esc(w.heading)}</h1><p class="intro">${esc(w.intro)}</p><ul>${items}</ul><p class="epi">${esc(w.epilogue)}</p></div></div>`;
  },
  result() {
    const j = S.judge;
    const rows = S.c.cast.map((ch) => {
      const r = j.result[ch];
      const stamp = r.secret === 'kept' ? '<span class="st keep">秘密を守った</span>' : r.secret === 'exposed' ? '<span class="st exp">醜聞</span>' : '';
      const nm = nameOf(ch);
      return `<tr class="${r.win ? 'win' : ''}"><th><span class="who"><img src="${portrait(ch)}" alt="">${mark(ch, 20)} ${esc(SHORT(ch))}<small class="pn">${isCpu(ch) ? 'CPU' : esc(nm)}</small></span></th>
        <td>${SIDE_NAME[r.side]}</td><td class="wl">${r.win ? '勝ち' : '負け'}</td><td>${stamp}</td><td class="wins">${isCpu(ch) ? '' : `${S.wins[nm] || 0}勝`}</td></tr>`;
    }).join('');
    const head = j.solved ? `${esc(FULL(S.c.culprit))}は逮捕された。探偵側の勝ち。` : j.arrested ? `逮捕されたのは無実の${esc(SHORT(j.arrested))}。犯人の逃げ切り。` : '票が並び、逮捕なし。犯人の逃げ切り。';
    return `<div class="bp">${header('最終結果', head)}
      ${sheet(`<table class="t resT"><thead><tr><th>人物</th><th>役</th><th>結果</th><th>秘密</th><th>通算</th></tr></thead><tbody>${rows}</tbody></table>`, 'result')}
      ${phasebar('評決', '<span class="hint">進行役のスマホで「もう一度」</span>')}</div>`;
  },
};

const AFTER = {
  lobby() {
    const q = stage.querySelector('#qr');
    if (q && window.QRCode) new window.QRCode(q, { text: phoneUrl(), width: 260, height: 260, colorDark: '#17324d', colorLight: '#ece7dc' });
    const b = stage.querySelector('#snd'); if (b) b.onclick = () => { sound.unlock(); sound.bgm('kaimaku'); sound.setRain(true); redraw(true); };
    sound.bgm('kaimaku');
  },
  meet() { sound.bgm('kaimaku'); },
  gogai() { sound.se('kaminari', 0.7); },
  async practice() {
    sound.bgm('shougen');
    const my = seq, k = S.c.practice, el = stage.querySelector('#narr');
    const lines = [NARRATION.practice.intro,
      NARRATION.practice.point.replace('{a}', SHORT(k.people[0])).replace('{b}', SHORT(k.people[1])).replace('{room}', ROOM(S.T[k.people[0]][0].room)),
      NARRATION.practice.lesson, NARRATION.practice.go];
    for (const l of lines) { if (my !== seq || !el) return; await sound.say(el, l); await wait(1800); }
  },
  clock() { sound.se('furiko-loop', 0.7); setTimeout(() => sound.se('hari'), 1200); },
  testimony() { sound.bgm('shougen'); },
  investigate() { sound.bgm('shougen'); },
  discuss() { sound.bgm('hyouketsu'); },
  vote() { sound.bgm('hyouketsu'); },
  will() { sound.se('fuutou'); },
  result() { sound.bgm('shinsou'); },
};

function clockSvg() {
  const cx = 1260, cy = 500, R = 330; let s = '';
  for (let i = 0; i < 60; i++) {
    const a = (i * 6 - 90) * Math.PI / 180, r1 = R - (i % 5 === 0 ? 26 : 12);
    s += `<line x1="${cx + R * Math.cos(a)}" y1="${cy + R * Math.sin(a)}" x2="${cx + r1 * Math.cos(a)}" y2="${cy + r1 * Math.sin(a)}" stroke="#eef2f5" stroke-width="${i % 5 === 0 ? 3 : 1.2}"/>`;
  }
  ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'].forEach((n, i) => {
    const a = (i * 30 - 90) * Math.PI / 180, r = R - 72;
    s += `<text x="${cx + r * Math.cos(a)}" y="${cy + r * Math.sin(a) + 14}" text-anchor="middle" class="num">${n}</text>`;
  });
  return `<svg class="clock" width="1920" height="962" viewBox="0 0 1920 962" aria-hidden="true">
    <circle cx="${cx}" cy="${cy}" r="${R + 18}" fill="#0f2438" stroke="#eef2f5" stroke-width="2"/>${s}
    <line class="hourH" x1="${cx}" y1="${cy}" x2="${cx}" y2="${cy - 180}" stroke="#eef2f5" stroke-width="10" stroke-linecap="round" style="transform-origin:${cx}px ${cy}px"/>
    <line class="minH" x1="${cx}" y1="${cy}" x2="${cx}" y2="${cy - 220}" stroke="#eef2f5" stroke-width="5" stroke-linecap="round" style="transform-origin:${cx}px ${cy}px"/>
    <circle cx="${cx}" cy="${cy}" r="12" fill="#eef2f5"/></svg>`;
}

function phoneUrl() {
  const u = new URL('phone.html', location.href);
  u.search = ''; u.searchParams.set('c', S.code || '');
  if (isLocal()) u.searchParams.set('local', '1');
  return u.href;
}

boot();
