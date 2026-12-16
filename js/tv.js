// 探偵遊戯 テレビ（進行役）
// テレビが真相を持ち、ゲームを進める。スマホには、その人が見てよいものだけを送る。
// 真相はネット上には置かない。読み込み直しに備えて、この端末の中（localStorage）にだけ控えを残す。
//
// 流れ（2回目の実装）：顔合わせ → 遊び方 → 号外 → 練習（21:00）
//   → 時刻ごとに［時計 → 全員同時に証言を書き、順に読み上げ → 赤丸 → その時刻までの捜査 → 報告 →（出来事）→ 追及（論点・突き付け）］
//   → 最後の話し合い → 評決 → 開票 → 真相 → 遺言書 → 守り切った秘密 → 結果
import { createNet, isLocal } from './net.js';
import { generateCase, findConflicts, searchRoom, inquire, judgeGame, hindsight, revealOrder, recordSheet, makeRng,
  confront, claimOf, conceal, showSheet, forgeTrace } from './engine/engine.js';
import { createMind, afterTestimony, chooseAction, resolveAction, readFinding, chooseVote } from './engine/cpu.js';
import { isLie } from './engine/engine.js';
import { DIFFICULTY, TIMES, SECRETS, CHARACTERS } from './engine/data.js';
import { NARRATION, LINES, ROLE_TEXT, TIES, WILL_RUMOR, SECRET_STORY, SECRET_REVEALS, WILL, HOUSE_LINES, POINTS, ASK,
  CONFRONT, EXPOSE_LINES, QUESTION, DISCOVER, INTRO, REPORT_INQ, REPORT_NONE, REPORT_MORE, PUBLIC } from './engine/texts.js';
import { confession, will, gogai, midEvent, testimonyLine, trickInfo, sequel, reasoning } from './engine/story.js';
import { esc, SHORT, FULL, ROLE, ROOM, RS, portrait, mark, PLAN_BOX, SEARCH_ROOMS, DIFF_NAME, SIDE_NAME, fmtSec, DET } from './common.js';
import { PLAN_SVG } from './plan-svg.js';
import { sound } from './sound.js';

const SOLO = window.TY_SOLO || null;
const LS = 'ty-tv-state';
// テンポ：じっくり／さくさく。証言の入力は一人60秒／20秒まで。早く送ったら、2〜6秒おいて次へ進む
const TEMPO = {
  // 追及・話し合い・決選の前は上限。全員が「終えてよい」を押せば先へ進む
  // duel: 対決一つの上限 / free: 対決のあとのまとめ（対決がないときは tsui）
  jikkuri: { input: 90000, inv: 90000, tsui: 180000, duel: 60000, free: 60000, discuss: 300000, vote: 90000, runoff: 120000 },
  sakusaku: { input: 45000, inv: 60000, tsui: 90000, duel: 40000, free: 30000, discuss: 120000, vote: 60000, runoff: 60000 },
};
let lastK = { t: -1, n: 0 };   // 証言の画面で、食い違いの線が増えたときだけ音を出す
const TEMPO_NAME = { jikkuri: 'じっくり', sakusaku: 'さくさく' };
const vnum = (t) => esc(t).replace(/\d{1,2}/g, (d) => `<span class="tcy">${d}</span>`);
const EVENT_IMG = { blackout: 'event-teiden', visitor: 'event-raikyaku', phone: 'event-denwa', noise: 'event-butsuon' };
const EVENT_SE = { blackout: null, visitor: 'tobira', phone: 'denwa', noise: 'butsuon' };
const KANJI_MIN = { 0: '零', 15: '十五', 30: '三十', 45: '四十五' };
// 証拠品カードの絵（作成済みの持ち物・凶器の絵）
const ITEM_IMG = { okita: 'item-keys', sanjo: 'item-pen', kurokawa: 'item-stethoscope', mitsuko: 'item-pearl', hayama: 'item-notebook', makoto: 'item-handkerchief', kashiwagi: 'item-watch', shiraishi: 'item-glasses' };
const WEAPON_IMG = { '燭台': 'weapon-candlestick', '置き時計': 'weapon-clock', '文鎮': 'weapon-paperweight', '灰皿': 'weapon-ashtray' };
const cardImg = (cl) => cl.kind === 'weapon' ? WEAPON_IMG[S.c.crime.weaponShort] : cl.kind === 'item' ? ITEM_IMG[cl.owner] : null;

const stage = document.getElementById('stage');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let net = null;
let S = null;           // ゲームの状態（すべて JSON にできる形）
let shown = '';         // いま描いている画面の鍵。変わったときだけ描き直す
let seq = 0;            // 演出の通し番号。画面が変わったら古い演出を止める

/* ================= 状態 ================= */
const fresh = (keep = {}) => ({
  v: 2, gameNo: keep.gameNo || 1, code: keep.code || null, phase: 'lobby', sub: '', diff: 'normal', total: keep.total || 6, tempo: keep.tempo || 'jikkuri',
  players: keep.players || [], wins: keep.wins || {}, perfect: keep.perfect || {}, tipsSeen: keep.tipsSeen || {}, online: [],
  c: null, seat: {}, who: {}, base: [], T: {}, said: {}, cur: 0, turn: 0, tStart: 0, got: {}, house: {},
  acts: {}, published: [], seen: {}, inquired: {}, concealed: false, searches: [],
  exposed: [], exposedAt: {}, lieMarks: {}, missed: [], usedConf: {}, usedAsk: {}, conf: null, ask: null, paused: 0, points: [], cpuLine: null,
  votes: {}, ballots: [], shownBallots: 0, judge: null, deadline: 0, gogaiV: null,
  det: null, detDeclined: false, dsearch: {}, picked: null, detConf: {}, detHitCulprit: false, deduce: null,
  draft: {}, ready: {}, runoff: null, firstTally: null, runoffDone: false, trickChosen: false, stakeShown: {}, stakeAt: {}, concealPlan: null, concealDone: null,
});
const save = () => { if (SOLO) return; try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) { } };
const humans = () => S.players.filter((p) => !p.cpu);
const hostUid = () => humans()[0]?.uid || null;
const nameOf = (ch) => S.players.find((p) => p.uid === S.who[ch])?.name || '';
const isCpu = (ch) => !!S.players.find((p) => p.uid === S.who[ch])?.cpu;
// 探偵（容疑者の外の一人）。席は DET、事件の顔ぶれ（S.c.cast）には入らない
const detCpu = () => isCpu(DET);
const members = () => [...S.c.cast, DET];   // 票・「終えてよい」は探偵も含めた全員
const cc = () => ({ ...S.c, testimony: S.T, upto: S.cur });   // 実際に出た証言と、いまの時刻で読む事件
const D = () => TEMPO[S.tempo] || TEMPO.jikkuri;
const cycles = () => S.c.nT - 1;
const eventAfter = () => (cycles() >= 3 ? 2 : 1);           // 途中の出来事は2周目のあと（やさしいは1周目のあと）
const orderAt = (t) => { const n = S.base.length, k = ((t - 1) % n + n) % n; return [...S.base.slice(n - k), ...S.base.slice(0, n - k)]; };
const order = () => orderAt(S.cur || 1);
const saidAt = (ch, t) => t === 0 || !!S.said[`${ch}-${t}`];
const hasSecrets = () => !!S.c && Object.keys(S.c.secrets).length > 0;
const clueOf = (id) => S.c.clues.find((x) => x.id === id);
const phases = () => ['事件発生', '練習', ...(S.c ? TIMES.slice(1, S.c.nT) : ['21:15', '21:30', '21:45']), '評決'];
const curLabel = () => (S.cur >= 1 ? TIMES[S.cur] : '練習');

/* ================= 起動 ================= */
async function boot() {
  stage.innerHTML = `<div class="bp center"><p class="lead">接続しています</p></div>`;
  fit(); addEventListener('resize', fit);
  net = await createNet();
  let saved = null;
  if (!SOLO) { try { saved = JSON.parse(localStorage.getItem(LS) || 'null'); } catch (e) { } }
  if (saved && saved.v === 2 && saved.phase !== 'lobby' && saved.c) {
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
  if (SOLO) { SOLO.code = S.code; sound.unlock(); }
  net.onPlayers(onPlayers);
  net.onActions(onAct);
  net.onOnline((u) => { S.online = u; });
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
    const people = [];
    // 同じ名前の人が後から入ったときは「２」「３」を付けて受け付ける（黙って外さない）
    const ZEN = '０１２３４５６７８９';
    for (const e of entries) {
      if (people.length >= 8) break;
      let name = e.name || '名無し', k = 2;
      const base = name.slice(0, 7);
      while (people.some((p) => p.name === name)) name = base + ZEN[k++];
      people.push({ uid: e.uid, name, cpu: false });
    }
    S.players = people;
    if (S.total < humans().length) S.total = Math.min(8, Math.max(5, humans().length));
    if (SOLO && humans().length >= 1) { S.diff = 'normal'; S.total = SOLO.total || 6; S.tempo = SOLO.tempo || 'sakusaku'; save(); startGame(); return; }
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
  if (ch === DET) { if (detAct(a)) return; if (!['ready', 'vote', 'pq', 'confront'].includes(a.k)) return; }
  if (a.k === 'testimony' && S.phase === 'testimony' && S.sub === 'input' && !S.got[ch]) {
    const row = sanitizeRow(ch, a.row); if (!row) return;
    S.T[ch][S.cur] = row; S.got[ch] = true;
    // 全員がそろったら、少しおいて読み上げへ
    if (S.c.cast.every((x) => S.got[x])) S.deadline = Math.min(S.deadline || Infinity, Date.now() + 1500);
    save(); pushAll(); redraw(true);
  }
  if (a.k === 'draft' && S.phase === 'testimony' && S.sub === 'input' && !S.got[ch]) {
    const row = sanitizeRow(ch, a.row); if (row) { S.draft = { ...(S.draft || {}), [ch]: row }; save(); }
  }
  // 話し合いを終えてよい（全員がそろえば次へ。進行役が一人で打ち切らないように）
  if (a.k === 'ready' && ((S.phase === 'tsuikyu' && !S.sub) || S.phase === 'discuss' || S.phase === 'runoff')) {
    S.ready = { ...(S.ready || {}), [ch]: true }; save(); pushAll(); redraw(true);
    const hs = members().filter((x) => !isCpu(x));
    if (hs.every((x) => S.ready[x])) {
      if (S.phase === 'tsuikyu' && (S.duels || []).length && S.duelIdx < S.duels.length) nextDuel();
      else if (S.phase === 'discuss') startDeduce();
      else next();
    }
  }
  if (a.k === 'pq') pqAnswer(ch, a.who);
  if (a.k === 'trick' && ch === S.c.culprit && !S.trickChosen && DIF().chooseTrick) chooseTrick(a.key);
  if (a.k === 'introDone' && S.phase === 'meet' && S.introNow === ch) { S.introAck = ch; }
  // 隠蔽工作の予約（証言から赤丸のあいだ）。捜査が始まる瞬間、誰かが調べるより先に行う
  if (a.k === 'concealPlan' && DIF().conceal && ch === S.c.culprit && !S.concealed && ['testimony', 'check'].includes(S.phase)) {
    if (!a.clueId) { S.concealPlan = null; save(); pushAll(); return; }
    const cl = clueOf(a.clueId);
    if (cl && cl.owner === ch && ['item', 'weapon'].includes(cl.kind) && (cl.time ?? 0) <= S.cur && PLAN_BOX[a.room] && a.room !== cl.room) {
      S.concealPlan = { clueId: cl.id, room: a.room }; save(); pushAll();
    }
  }
  // 犯人の偽装（一度だけ・2周目から）：誰かの痕跡を現場に置く
  if (a.k === 'forge' && canForge(ch) && S.c.cast.includes(a.victim) && a.victim !== ch) { forgeTrace(S.c, a.victim, S.cur); save(); pushAll(); }
  if (a.k === 'act' && S.phase === 'investigate' && !S.acts[ch]?.chosen) doAction(ch, a);
  if (a.k === 'publish' && S.phase === 'investigate' && S.acts[ch]?.chosen && !S.acts[ch].done) {
    finishAction(ch, (a.ids || []).filter((id) => S.acts[ch].found.some((f) => f.id === id)), a.claim);
  }
  if (a.k === 'confront' && S.phase === 'tsuikyu' && !S.sub) startConfront(ch, a);
  if (a.k === 'answer' && S.phase === 'tsuikyu' && S.sub === 'interro' && S.ask && S.ask.person === ch && S.ask.answer == null) answerAsk(!!a.yes);
  if (a.k === 'vote' && S.phase === 'vote' && voteOptions(ch).includes(a.target)) {
    S.votes[ch] = a.target; save(); pushAll(); redraw();
    if (Object.keys(S.votes).length === members().length) endVote();
  }
}

// 嘘は一人一回：犯人は犯行の時刻、ほかの人は秘密の時刻
const lieT = (ch) => (ch === S.c.culprit ? S.c.crime.time : S.c.secrets[ch]?.time);
const truthRow = (ch, t = S.cur) => ({ room: S.c.paths[ch][t], saw: S.c.records[ch][t].saw.slice() });
function sanitizeRow(ch, r) {
  if (!r) return null;
  const others = S.c.cast.filter((x) => x !== ch);
  if (DIF().oneLie) {
    // 嘘の時刻でなければ、本当の行動に固定。嘘の時刻は、本当と同じ内容（部屋も見た人も同じ）を受け付けない
    if (S.cur !== lieT(ch)) return truthRow(ch);
    if (!PLAN_BOX[r.room]) return null;
    const row = { room: r.room, saw: [...new Set((r.saw || []).filter((x) => others.includes(x)))] }, tr = truthRow(ch);
    if (row.room === tr.room && JSON.stringify([...row.saw].sort()) === JSON.stringify([...tr.saw].sort())) return null;
    return row;
  }
  return { room: PLAN_BOX[r.room] ? r.room : S.c.records[ch][S.cur].room, saw: [...new Set((r.saw || []).filter((x) => others.includes(x)))] };
}

/* ================= ホストの操作 ================= */
function hostCmd(cmd, a = {}) {
  if (cmd === 'set' && S.phase === 'lobby') {
    S.diff = 'normal';   // 難しさは標準だけ（上級はなくした）
    if (a.tempo && TEMPO[a.tempo]) S.tempo = a.tempo;
    if (a.total) S.total = Math.min(8, Math.max(5, Math.max(humans().length, +a.total)));
    save(); redraw(); pushAll(); return;
  }
  if (cmd === 'start' && S.phase === 'lobby') { startGame(); return; }
  if (cmd === 'time' && S.phase === 'discuss') { const t = +a.t; if (t >= 0 && t < S.c.nT) { S.dt = t; sound.se('hari'); save(); pushAll(); redraw(); } return; }
  if (cmd === 'extend' && S.deadline) { S.deadline += 30000; save(); pushAll(); return; }
  if (cmd === 'again' && S.phase === 'result') {
    S = fresh({ code: S.code, players: S.players.filter((p) => !p.cpu), wins: S.wins, perfect: S.perfect, tipsSeen: S.tipsSeen, diff: S.diff, total: S.total, tempo: S.tempo, gameNo: (S.gameNo || 1) + 1 });
    go('lobby'); return;
  }
  if (cmd === 'skip' && ((S.phase === 'tsuikyu' && !S.sub) || ['discuss', 'runoff', 'vote'].includes(S.phase))) return;
  if (cmd === 'next' || cmd === 'skip') next();
}

/* ================= 進行 ================= */
const TIPS = {
  check: ['赤い線と番号', '同じ時刻の証言どうしの食い違い。点線の丸は、誰かが「見た」と言った位置。誰かが嘘をついている。ただし、犯人とは限らない。'],
  investigate: ['捜査', '部屋を一つ選んで調べる。一度に見つかるのは2つまで。見つけた物は、公開しても伏せてもよい。一度だけ、誰かが前の時刻に誰と一緒だったかを照会できる（結果は自分だけ）。'],
  findings: ['報告', '何も公開しなかった人は、「何も見つからなかった」か「見つけたが言えない」のどちらかを名乗る。はったりかもしれない。'],
  tsuikyu: ['追及と突き付け', '探偵が容疑者に話を聞く。2周目からは、探偵が「この人は、この時刻に嘘をついた」と突き付ける（各周1回）。当たれば嘘の印が付く。'],
  discuss: ['最後の話し合い', 'このあと探偵が推理を披露し、名指しされた人が反論する。最後に全員一票で投票し、最多票の一人が逮捕される。'],
  runoff: ['決選投票', '票が並んだ人の弁明を聞き、その中から一人を選び直す。もう一度並べば、逮捕はない。'],
};
function go(phase, sub = '') {
  S.phase = phase; S.sub = sub; S.deadline = 0; seq++; S.ready = {};
  if (TIPS[phase] && !(S.tipsSeen || {})[phase]) {
    S.tipsSeen = { ...(S.tipsSeen || {}), [phase]: true }; S.tip = { phase, until: Date.now() + 18000 };
    setTimeout(() => { const el = stage.querySelector('.tipcard'); if (el) el.classList.add('gone'); }, 18000);
  }
  save(); render(); pushAll();
}
const tipCard = () => {
  const t = S.tip; if (!t || t.phase !== S.phase || Date.now() > t.until) return '';
  const [h, b] = TIPS[t.phase];
  return `<aside class="tipcard"><small>はじめての場面</small><b>${esc(h)}</b><p>${esc(b)}</p></aside>`;
};

function next() {
  const p = S.phase;
  if (p === 'meet') return (S.gameNo || 1) > 1 ? startDiscover() : go('rules');
  if (p === 'rules') return startDiscover();
  if (p === 'discover') return go('gogai');
  if (p === 'gogai') return startPractice();
  if (p === 'practice') return startCycle(1);
  if (p === 'clock') return startInput();
  if (p === 'testimony') { if (S.sub === 'input') return endInput(); return; }
  if (p === 'check') return startInvestigate();
  if (p === 'pick') return pickPairs(S.picked || []);
  if (p === 'deduce') { if (S.sub === 'name') return startDeduceTalk(); if (S.sub === 'talk') return startRebut(); return startVote(); }
  if (p === 'investigate') return endRound();
  if (p === 'findings') return S.cur === eventAfter() && !S.c.blackoutDone ? startEvent() : startTsuikyu();
  if (p === 'event') return startTsuikyu();
  if (p === 'tsuikyu') { if (S.sub === 'confront-done') return resumeTsuikyu(); if (S.sub) return; return endTsuikyu(); }
  if (p === 'discuss') return startDeduce();
  if (p === 'runoff') return startVote();
  if (p === 'vote') return endVote();
  if (p === 'reveal') return startTruth();
  if (p === 'truth') return go('answer');
  if (p === 'answer') return go('will');
  if (p === 'will') return keptSecrets().length ? go('secrets') : go('sequel');
  if (p === 'secrets') return go('sequel');
  if (p === 'sequel') return showResult();
}

function startGame() {
  const hs = humans();
  if (hs.length < 1) return;
  const need = S.total - hs.length;
  const cpuNames = ['CPU 一', 'CPU 二', 'CPU 三', 'CPU 四', 'CPU 五', 'CPU 六', 'CPU 七'];
  S.players = [...hs, ...Array.from({ length: Math.max(0, need) }, (_, i) => ({ uid: `cpu${i + 1}`, name: cpuNames[i], cpu: true }))];
  const seed = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
  // 練習の嘘（21:00 の小さな嘘）は1回目だけ。2回目からは 21:00 を本当の証言にして、練習の語りを短くする
  // 探偵はくじで一人（人もCPUも同じ確率）。事件は残りの人数で作る
  const lot = makeRng(seed ^ 0x2c1b3c6d);
  S.det = lot.pick(S.players).uid; S.detDeclined = false;
  // 1台で試すとき（テスト用）：?det=me で自分が探偵、?det=cpu で CPU が探偵
  if (SOLO && SOLO.det === 'me') S.det = hs[0].uid;
  else if (SOLO && SOLO.det === 'cpu') S.det = (S.players.find((p) => p.cpu) || S.players[0]).uid;
  const c = generateCase({ players: S.players.length - 1, difficulty: S.diff, seed, practice: (S.gameNo || 1) === 1 });
  delete c.verification; delete c.seed;
  S.c = c;
  // 席：人が2人以上いるときは、犯人と共犯を人に割り当てる（CPU が犯人だと推理の相手がいない）
  const rng = makeRng(seed ^ 0x5bd1e995);
  const hu = rng.shuffle(hs.map((p) => p.uid).filter((u) => u !== S.det));
  const cpus = S.players.filter((p) => p.cpu && p.uid !== S.det).map((p) => p.uid);
  let chars = rng.shuffle(c.cast);
  if (hu.length >= 2) {
    const key = [c.culprit, ...(c.accomplice && hu.length >= 3 ? [c.accomplice] : [])];
    chars = [...key, ...chars.filter((x) => !key.includes(x))];
  }
  S.seat = {}; S.who = {};
  [...hu, ...cpus].forEach((u, i) => { S.seat[u] = chars[i]; S.who[chars[i]] = u; });
  S.seat[S.det] = DET; S.who[DET] = S.det;
  S.base = rng.shuffle(c.cast);
  S.T = JSON.parse(JSON.stringify(c.testimony));      // 21:00 は既定の証言で固定。それ以降は申告で上書き
  S.said = {};
  for (let t = 0; t < c.nT; t++) S.house[t] = rng.int(2);
  const finder = rng.pick(c.cast), whisper = rng.pick(c.cast.filter((x) => x !== finder));
  const m0 = 15 * c.crime.time;
  // 時計の工作がありうる回は、警察医の見立てに幅を持たせる（大時計の止まった時刻が見立ての外に出て、工作が一目で分かってしまわないように）
  const clockable = (c.trick && c.trick.id === 'clock') || (DIF().chooseTrick && (c.trickOptions || []).some((o) => o.trick.id === 'clock'));
  const w0 = clockable ? 15 : m0, w1 = clockable ? 45 : m0 + 15;
  S.stormT = clockable ? 1 : c.crime.time; S.wideWin = clockable;   // 雷と雨の周。時計の工作がありうる回は、犯行の時刻と結びつけない
  S.gogaiV = { finder: `${ROLE(finder)}の${SHORT(finder)}`, finderId: finder, whispered: SHORT(whisper), from: KANJI_MIN[w0], to: KANJI_MIN[w1] };
  go('meet');
}

/* ---------- 第一発見者の叫び ---------- */
function startDiscover() { go('discover'); runDiscover(seq); }
async function runDiscover(my) {
  const f = S.gogaiV.finderId;
  sound.stopBgm(600);
  await wait(2500); if (my !== seq) return;
  stage.querySelector('.disc')?.classList.add('show');
  const el = stage.querySelector('#discText');
  if (el) await sound.say(el, DISCOVER[f].replace('{room}', ROOM(S.c.crime.room)), SHORT(f), { speed: 52 });
  if (my !== seq) return;
  await wait(900); sound.se('kaminari', 1);
  stage.querySelector('.disc')?.classList.add('flash');
  await wait(2200); if (my === seq) go('gogai');
}

/* ---------- 練習の回（21:00） ---------- */
function startPractice() { S.cur = 0; go('practice'); runPractice(seq); }
async function runPractice(my) {
  await wait(600);
  const box = stage.querySelector('#narr');
  const say = async (t) => { if (my !== seq || !box) return; await sound.say(box, t); await wait(2500); };
  if (!S.c.practice) {
    // 2回目以降：21:00 の証言を一度に並べ、一行だけ語る
    await say(NARRATION.practice.short);
    if (my !== seq) return;
    S.sub = 'done'; save(); pushAll(); return;
  }
  await say(HOUSE_LINES[0][S.house[0] || 0]);
  if (DIF().oneLie && S.c.practiceLie) return runPracticeOne(my, say);
  await say(NARRATION.practice.intro);
  // 21:00 の証言を、一人ずつ読み上げる
  for (const ch of S.base) {
    if (my !== seq) return;
    const d = stage.querySelector('#pdlg');
    if (d) d.hidden = false;
    stage.querySelector(`.tk[data-ch="${ch}"]`)?.classList.remove('pend');
    if (d) d.innerHTML = `<img src="${portrait(ch)}" alt=""><div><b>${mark(ch, 24)} ${esc(FULL(ch))}<small>${esc(nameOf(ch))}</small></b><p id="pline"></p></div>`;
    const el = stage.querySelector('#pline');
    if (el) await sound.say(el, testimonyLine(S.c, ch, 0, S.T), SHORT(ch));
    await wait(500);
  }
  if (my !== seq) return;
  stage.querySelector('#pdlg')?.setAttribute('hidden', '');
  // 赤丸と教え
  const k = S.c.practice;
  // 食い違いの線と番号を、ここで初めて見せる
  stage.querySelector('.plan')?.classList.remove('hold');
  stage.querySelectorAll('.plan .pend').forEach((e) => e.classList.remove('pend'));
  sound.se('akaenpitsu');
  await say(NARRATION.practice.point.replace('{a}', SHORT(k.people[0])).replace('{b}', SHORT(k.people[1])).replace('{room}', ROOM(S.T[k.people[0]][0].room)));
  await say(NARRATION.practice.lesson);
  const pl = S.c.practiceLie;
  if (pl && my === seq) {
    await say(NARRATION.practice.confess.replace(/\{a\}/g, SHORT(pl.person)).replace('{b}', SHORT(pl.partner)).replace('{reason}', pl.reason.replace(/のを知られたくない$/, 'のを、知られたくなかったんです')));
    solvePractice();
    // 本当の証言に直すと、線が消え、駒が本当の位置へ動く
    morphPlan(plan(0, { conflicts: findConflicts(cc()) }));
    save();
  }
  await say(DIF().oneLie ? '本番では、時刻ごとに「証言 → 捜査 → 追及」をくり返します。探偵は対決させる組を選び、容疑者に話を聞きます。犯行の時刻に嘘をついた者を探してください。'
    : hasSecrets() ? '本番では、時刻ごとに「証言 → その時刻の捜査 → 追及」をくり返します。追及の時間に、秘密の痕跡を証言に突き付けると、その人の秘密が暴かれます。'
    : '本番では、時刻ごとに「証言 → その時刻の捜査 → 追及」をくり返します。');
  await say(NARRATION.practice.go);
  S.sub = 'done'; save(); pushAll();
}

// 一人一回の嘘の練習（体験型）：証言を一度に並べる → 食い違い → 痕跡 → 全員で練習の突き付け → 判子 → 打ち明け
async function runPracticeOne(my, say) {
  const P1 = NARRATION.practiceOne, pl = S.c.practiceLie, k = S.c.practice;
  const room = ROOM(S.c.paths[pl.person][0]);
  // A：駒を一度に置く（一人ずつ読み上げない）
  await say(P1.intro);
  if (my !== seq) return;
  stage.querySelectorAll('.plan .tk.pend').forEach((e) => e.classList.remove('pend'));
  sound.se('kami-mekuru');
  await wait(1200);
  stage.querySelector('.plan')?.classList.remove('hold');
  stage.querySelectorAll('.plan .pend').forEach((e) => e.classList.remove('pend'));
  sound.se('akaenpitsu');
  await say(NARRATION.practice.point.replace('{a}', SHORT(k.people[0])).replace('{b}', SHORT(k.people[1])).replace('{room}', ROOM(S.T[k.people[0]][0].room)));
  await say(P1.lesson);
  if (my !== seq) return;
  // 痕跡を一枚見せる（本当の居場所を示す）
  S.pq = { a: k.people[0], b: k.people[1], liar: pl.person, trace: P1.trace.replace('{room}', room).replace('{a}', SHORT(pl.person)).replace('{b}', SHORT(pl.partner)), ans: {} };
  S.sub = 'trace'; save(); render(); pushAll();
  await say(P1.traceSay);
  if (my !== seq) return;
  // B＋C：全員で練習の突き付け（スマホで二人のどちらかを選ぶ）
  S.sub = 'pquiz'; S.deadline = Date.now() + 25000; save(); render(); pushAll();
  S.c.cast.filter(isCpu).forEach((ch) => wait(1500 + Math.random() * 4000).then(() => { if (my === seq && S.sub === 'pquiz') pqAnswer(ch, Math.random() < 0.7 ? pl.person : pl.partner); }));
  await say(P1.ask.replace('{a}', SHORT(S.pq.a)).replace('{b}', SHORT(S.pq.b)));
  while (my === seq && S.sub === 'pquiz' && Date.now() < S.deadline && !S.c.cast.every((x) => S.pq.ans[x])) await wait(400);
  if (my !== seq) return;
  S.deadline = 0; S.sub = 'pqdone'; save(); render(); pushAll();
  await wait(900); sound.se('hanko');
  await wait(1200);
  const n = S.c.cast.filter((x) => S.pq.ans[x] === pl.person).length;
  await say(P1.result.replace('{who}', SHORT(pl.person)).replace('{n}', n).replace('{m}', S.c.cast.length));
  await say(P1.rule);
  if (my !== seq) return;
  await say(NARRATION.practice.confess.replace(/\{a\}/g, SHORT(pl.person)).replace('{b}', SHORT(pl.partner)).replace('{reason}', pl.reason.replace(/のを知られたくない$/, 'のを、知られたくなかったんです')));
  solvePractice();
  S.sub = 'solved'; save(); render();
  morphPlan(plan(0, { conflicts: findConflicts(cc()) }));
  await say(P1.close);
  if (my !== seq) return;
  S.sub = 'done'; save(); pushAll();
}
function pqAnswer(ch, who) {
  if (S.phase !== 'practice' || S.sub !== 'pquiz' || !S.pq || S.pq.ans[ch] || ![S.pq.a, S.pq.b].includes(who)) return;
  S.pq.ans = { ...S.pq.ans, [ch]: who }; save(); pushAll(); redraw(true);
}

// 練習の嘘を本当の証言に直す（進行役が語りを飛ばしても、本番の前に必ず直す）
function solvePractice() {
  const pl = S.c.practiceLie; if (!pl || S.practiceSolved) return;
  const r = S.c.records[pl.person][0];
  S.T[pl.person][0] = { room: r.room, saw: r.saw.slice() }; S.practiceSolved = true; save();
}
/* ---------- 時刻の一周 ---------- */
// 今の難しさの設定（標準だけ）
const DIF = () => DIFFICULTY[S.diff] || DIFFICULTY.normal;
// 一度に見つかる数：最後の周だけ3つ（終盤に決め手が出るように）
const findN = () => (DIF().oneLie && S.cur >= S.c.nT - 1 ? 3 : 2);
const canConfront = (ch) => ch === DET && S.cur >= 2 && !S.detConf?.[S.cur];
const canForge = (ch) => DIF().oneLie && ch === S.c.culprit && !S.c.forged && S.cur >= 2 && ['testimony', 'check', 'investigate'].includes(S.phase);
// 犯人の工作：顔合わせから練習のあいだに選ぶ。選ばなければ最初の候補（21:15 の証言の前に締め切る）
const TRICK_OPEN = ['meet', 'rules', 'discover', 'gogai', 'practice'];
function chooseTrick(key) {
  if (S.trickChosen || !TRICK_OPEN.includes(S.phase)) return;
  const o = (S.c.trickOptions || []).find((x) => x.key === key); if (!o) return;
  S.c.clues = o.clues; S.c.trick = o.trick; S.trickChosen = true;
  save(); pushAll();
}
function startCycle(t) {
  if (t === 1) { solvePractice(); if (!S.trickChosen) { S.trickChosen = true; save(); } }
  S.cur = t; S.acts = {}; S.ask = null; S.conf = null; S.cpuLine = null;
  go('clock');
  const my = seq; wait(9000).then(() => { if (my === seq) startInput(); });
}

// 証言：全員が同時にスマホで入力し、そろったら（または時間切れで）、順番に一人ずつ読み上げる
function startInput() {
  S.turn = 0; S.got = {}; S.tStart = Date.now(); S.draft = {};
  S.c.cast.filter(isCpu).forEach((ch) => { S.got[ch] = true; S.T[ch][S.cur] = JSON.parse(JSON.stringify(S.c.testimony[ch][S.cur])); });
  go('testimony', 'input');
  S.deadline = S.tStart + (SOLO ? Math.min(D().input, 20000) : D().input); save(); pushAll();
  if (detCpu()) { const my = seq; wait(2500).then(() => { if (my === seq) cpuDetSearch(); }); }
}
function endInput() {
  if (S.sub !== 'input') return;
  // 送らなかった人：スマホに入っていた内容（送っていなくても）。何も触っていなければ本当の行動。秘密の時刻で空欄なら本当の行動
  for (const ch of S.c.cast) {
    if (S.got[ch]) continue;
    const r = S.c.records[ch][S.cur];
    const d = S.draft?.[ch];
    // 一人一回の嘘：下書きがなければ、用意してある証言（嘘の時刻なら嘘の一例、ほかは本当の行動）
    if (DIF().oneLie) { S.T[ch][S.cur] = JSON.parse(JSON.stringify(d && d.room ? d : S.c.testimony[ch][S.cur])); continue; }
    S.T[ch][S.cur] = JSON.parse(JSON.stringify(d && d.room ? d : { room: r.room, saw: r.saw }));
  }
  S.draft = {};
  S.turn = 0; S.sub = 'speak'; S.deadline = 0; seq++; save(); render(); pushAll();
  speak(seq);
}
async function speak(my) {
  const ord = order(), t = S.cur;
  for (let i = S.turn; i < ord.length; i++) {
    if (my !== seq) return;
    S.turn = i; save(); redraw(); pushAll();
    const ch = ord[i];
    const el = stage.querySelector('#dlgText');
    if (el) await sound.say(el, testimonyLine(S.c, ch, t, S.T), SHORT(ch));
    if (my !== seq) return;
    S.said[`${ch}-${t}`] = true; save();
    const cell = stage.querySelector(`[data-cell="${ch}-${t}"]`);
    if (cell) { cell.textContent = RS(S.T[ch][t].room); cell.classList.add('in'); }
    await wait(2300);
  }
  if (my !== seq) return;
  // 一人一回の嘘：赤丸の確認画面は挟まない（線は証言の画面ですでに出ている）。そのまま捜査へ
  if (DIF().oneLie) {
    const ks = findConflicts(cc()).filter((k) => k.time === S.cur);
    if (ks.length) { sound.se('akaenpitsu'); return startPick(); }
    S.picked = []; return startInvestigate();
  }
  startCheck();
}

// その時刻の食い違いに赤丸をつける
function startCheck() {
  go('check');
  const my = seq;
  const n = findConflicts(cc()).filter((k) => k.time === S.cur).length;
  if (n) setTimeout(() => sound.se('akaenpitsu'), 900);
  wait(8000).then(() => { if (my === seq) startInvestigate(); });
}

/* ---------- 捜査（その時刻まで） ---------- */
// 手がかりの文から物の名前だけを取り出す（「柏木の銀の懐中時計が落ちていた」→「柏木の銀の懐中時計」）
const thingOf = (t) => t.split('。')[0].replace(/が(落ちていた|隠されていた)$/, '');
// 対決の組を探偵が選ぶ（最大2つ）。時間内に選ばなければ自動で選ぶ
function startPick() {
  S.picked = null;
  go('pick');
  S.deadline = Date.now() + (SOLO ? 12000 : 20000); save(); pushAll();
  if (detCpu()) { const my = seq; wait(3000).then(() => { if (my === seq && S.phase === 'pick') { cpuDetSearch(); pickPairs([0, 1]); } }); }
}
function pickPairs(ids) {
  if (S.phase !== 'pick') return;
  const n = findConflicts(cc()).filter((k) => k.time === S.cur).length;
  S.picked = [...new Set((ids || []).map(Number).filter((i) => i >= 0 && i < n))].slice(0, 2);
  if (!S.picked.length) S.picked = null;   // 選ばなかったときは自動
  startInvestigate();
}
function startInvestigate() {
  S.acts = {};
  if (S.concealPlan && !S.concealed) {
    const p = S.concealPlan, cl = clueOf(p.clueId), text = cl.text;
    if (conceal(S.c, p.clueId, p.room).ok) { S.concealed = true; S.concealDone = { item: thingOf(text), from: S.c.concealed.from, to: p.room, cur: S.cur }; }
    S.concealPlan = null;
  }
  go('investigate');
  S.deadline = Date.now() + D().inv; save(); pushAll();
  const my = seq;
  if (detCpu()) wait(2000).then(() => { if (my === seq && S.phase === 'investigate') { cpuDetSearch(); cpuDetSearch(); } });
  S.c.cast.filter(isCpu).forEach((ch) => {
    wait(3000 + Math.random() * 10000).then(() => { if (my === seq && S.phase === 'investigate') cpuAct(ch); });
  });
}

function minds() {
  const c = cc(); const M = {};
  for (const p of c.cast) { M[p] = createMind(c, p); afterTestimony(c, M[p]); }
  for (const p of c.cast) S.published.forEach((x) => readFinding(c, M[p], { id: x.id }));
  for (const p of S.exposed) for (const q of c.cast) if (M[q].sus[p] != null) M[q].sus[p] -= 4;   // 秘密が暴かれた人の嘘は説明がつく
  return M;
}

function cpuAct(ch) {
  if (S.acts[ch]?.chosen) return;
  const c = cc(); const M = minds(); const m = M[ch];
  m.inquired = !!S.inquired[ch];
  const rng = makeRng(Date.now() & 0xffffff);
  // CPU が犯人なら、一度だけ自分の落とし物を動かすことがある
  if (ch === S.c.culprit && !S.concealed && rng.next() < 0.5) {
    const mine = S.c.clues.find((x) => x.kind === 'item' && x.owner === ch && x.room === S.c.crime.room && (x.time ?? 0) <= S.cur);
    if (mine) {
      const to = rng.pick(SEARCH_ROOMS.filter((r) => r !== mine.room && !S.c.paths[ch].includes(r)).concat(['hall']));
      doAction(ch, { kind: 'conceal', clueId: mine.id, room: to }, true); finishAction(ch, [], Math.random() < 0.5 ? 'keep' : 'none'); return;
    }
  }
  if (canForge(ch) && rng.next() < 0.5) forgeTrace(S.c, rng.pick(S.c.cast.filter((x) => x !== ch)), S.cur);
  const a = chooseAction(c, m, rng);
  if (a.kind === 'inquire') { doAction(ch, { kind: 'inquire', person: a.person, time: a.time }, true); finishAction(ch, []); return; }
  doAction(ch, { kind: 'search', room: a.room }, true);
  const res = resolveAction(c, m, a, rng);
  const keep = (id) => { const cl = clueOf(id); if (cl.kind !== 'secret') return true; if (cl.owner === ch || cl.partner === ch) return false; return rng.next() < 0.5; };
  finishAction(ch, (res.public || []).map((f) => f.id).filter((id) => S.acts[ch].found.some((f) => f.id === id) && keep(id)), Math.random() < 0.5 ? 'keep' : 'none');
}

function doAction(ch, a, cpu = false) {
  const act = { kind: null, chosen: true, done: false, found: [] };
  const t = +a.time;
  if (a.kind === 'inquire' && !S.inquired[ch] && S.c.cast.includes(a.person) && a.person !== ch && t >= 0 && t < S.cur) {
    const r = inquire(S.c, a.person, t);
    Object.assign(act, { kind: 'inquire', person: a.person, time: t, saw: r.saw });
    S.inquired[ch] = true;
  } else if (a.kind === 'conceal' && DIF().conceal && ch === S.c.culprit && !S.concealed) {
    const cl = clueOf(a.clueId);
    const ok = cl && cl.owner === ch && ['item', 'weapon'].includes(cl.kind) && PLAN_BOX[a.room] && a.room !== cl.room && conceal(S.c, cl.id, a.room).ok;
    if (ok) { S.concealed = true; Object.assign(act, { kind: 'conceal', room: S.c.concealed.from, to: a.room, item: cl.text }); }
    else { act.kind = 'search'; act.room = 'hall'; act.found = searchRoom(S.c, 'hall', { afterBlackout: !!S.c.blackoutDone, upto: S.cur }); }
  } else {
    const room = SEARCH_ROOMS.includes(a.room) || a.room === 'hall' ? a.room : 'hall';
    act.kind = 'search'; act.room = room;
    Object.assign(act, searchFor(ch, room));
  }
  S.acts[ch] = act; save(); pushAll(); redraw();
  if ((act.kind === 'inquire' || act.kind === 'conceal') && !cpu) finishAction(ch, [], a.claim);
}

// 部屋を調べる：一度に見つかるのは2つまで（最後の周は3つ）。順番は ①まだ誰も見ていないもの ②誰かが見つけて伏せたもの
// 公開済みのものは枠に数えず、件数だけ知らせる。自分が前に見て伏せたものは出さない
function searchFor(ch, room) {
  const all = searchRoom(S.c, room, { afterBlackout: !!S.c.blackoutDone, upto: S.cur });
  const mine = new Set(S.seen[ch] || []);
  const pub = new Set(S.published.map((x) => x.id));
  const others = new Set(Object.entries(S.seen).filter(([p]) => p !== ch).flatMap(([, ids]) => ids));
  const mix = (a) => a.map((x) => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map((x) => x[1]);
  const fresh = all.filter((f) => !pub.has(f.id) && !mine.has(f.id) && !others.has(f.id));
  const hidden = all.filter((f) => !pub.has(f.id) && !mine.has(f.id) && others.has(f.id));
  const cand = [...mix(fresh), ...mix(hidden)];
  const found = cand.slice(0, findN());
  S.searches.push({ by: ch, room, t: S.cur });
  S.seen[ch] = [...new Set([...(S.seen[ch] || []), ...found.map((f) => f.id)])];
  return { found, known: all.filter((f) => pub.has(f.id)).length, more: cand.length > found.length };
}

/* ---------- 探偵の手番 ---------- */
// 毎周2回まで調べられる（証言のあいだから捜査の終わりまで）。見つけた物はすべて公開する（探偵に伏せる理由はない）
// 2回目は、部屋の代わりに記録の照会にしてもよい
const detSlots = () => S.dsearch?.[S.cur] || [];
const detCanSearch = () => S.cur >= 1 && detSlots().length < 2 && (['testimony', 'pick', 'investigate'].includes(S.phase));
const detDone = () => detCpu() || detSlots().length >= 2 || !S.who[DET];
function detAct(a) {
  if (a.k === 'decline' && S.phase === 'meet' && !S.detDeclined) { declineDet(); return true; }
  if (a.k === 'dsearch' && detCanSearch()) { detSearch(a); return true; }
  if (a.k === 'pick' && S.phase === 'pick') { pickPairs(a.ids); return true; }
  if (a.k === 'name' && S.phase === 'deduce' && S.sub === 'name' && S.c.cast.includes(a.target)) { S.deduce = { named: a.target }; startDeduceTalk(); return true; }
  if (a.k === 'deduced' && S.phase === 'deduce' && S.sub === 'talk') { startRebut(); return true; }
  return ['decline', 'dsearch', 'pick', 'name', 'deduced'].includes(a.k);
}
function detSearch(a) {
  const rec = { kind: 'search', found: [] };
  const t = +a.time;
  if (a.kind === 'inquire' && S.c.cast.includes(a.person) && t >= 0 && t < S.cur) {
    Object.assign(rec, { kind: 'inquire', person: a.person, time: t, saw: inquire(S.c, a.person, t).saw });
  } else {
    const room = SEARCH_ROOMS.includes(a.room) || a.room === 'hall' ? a.room : 'hall';
    Object.assign(rec, { room }, searchFor(DET, room));
    rec.found.forEach((f) => { if (!S.published.some((x) => x.id === f.id)) S.published.push({ id: f.id, by: DET, round: S.cur }); });
  }
  S.dsearch = { ...(S.dsearch || {}), [S.cur]: [...detSlots(), rec] };
  save(); pushAll(); redraw(true);
  if (S.phase === 'investigate' && S.c.cast.every((p) => S.acts[p]?.done) && detDone()) endRound();
}
// CPU の探偵：まだ調べていない部屋を選ぶ（現場を優先）
function cpuDetSearch() {
  if (!detCpu() || !detCanSearch()) return;
  const done = new Set((S.searches || []).filter((x) => x.by === DET).map((x) => x.room));
  const rooms = [S.c.crime.room, ...SEARCH_ROOMS].filter((r) => !done.has(r));
  detSearch({ kind: 'search', room: rooms[0] || SEARCH_ROOMS[Math.floor(Math.random() * SEARCH_ROOMS.length)] });
}
// くじの引き直し（一度だけ）：別の一人が探偵になり、その人の役を元の探偵が受け継ぐ
function declineDet() {
  const old = S.det, pool = S.players.filter((p) => p.uid !== old);
  if (!pool.length) return;
  const nu = pool[Math.floor(Math.random() * pool.length)].uid, ch = S.seat[nu];
  S.seat[old] = ch; S.who[ch] = old; S.seat[nu] = DET; S.who[DET] = nu; S.det = nu; S.detDeclined = true;
  save(); pushAll(); shown = ''; render();
}

function finishAction(ch, ids, claim = null) {
  const act = S.acts[ch]; if (!act || act.done) return;
  act.done = true; act.pub = ids;
  // 何も公開しなかったときの名乗り：「何も見つからなかった」か「見つけたが言えない」（実際とは関係なく選べる）
  if (!ids.length && (act.kind === 'search' || act.kind === 'conceal')) act.claim = claim === 'keep' ? 'keep' : 'none';
  ids.forEach((id) => { if (!S.published.some((x) => x.id === id)) S.published.push({ id, by: ch, round: S.cur }); });
  save(); pushAll(); redraw();
  if (S.c.cast.every((p) => S.acts[p]?.done) && detDone()) endRound();
}

function endRound() {
  if (S.phase !== 'investigate') return;
  for (const p of S.c.cast) {
    if (!S.acts[p]?.chosen) { if (isCpu(p)) cpuAct(p); else S.acts[p] = { kind: 'none', chosen: true, done: true, found: [], pub: [] }; }
    else if (!S.acts[p].done) { S.acts[p].done = true; S.acts[p].pub = []; if (['search', 'conceal'].includes(S.acts[p].kind)) S.acts[p].claim = 'none'; }
  }
  if (S.phase !== 'investigate') return;
  // 一人一回の嘘：報告の読み上げは挟まない（公開した手がかりは図面に出ている）
  if (DIF().oneLie) return S.cur === eventAfter() && !S.c.blackoutDone ? startEvent() : startTsuikyu();
  go('findings');
}

function reportLine(ch) {
  const a = S.acts[ch] || {};
  const L = LINES[ch];
  if (a.kind === 'inquire') return REPORT_INQ[ch];
  if ((a.kind === 'search' || a.kind === 'conceal') && a.pub && a.pub.length) {
    const first = clueOf(a.pub[0]).text;
    return L.share.replace('{room}', ROOM(a.room)).replace('{finding}', first) + (a.pub.length > 1 ? REPORT_MORE.replace('{n}', a.pub.length - 1) : '');
  }
  if (a.kind === 'search' || a.kind === 'conceal') return a.claim === 'keep' ? (L.keep || L.hide) : (L.nofind || L.hide);
  return REPORT_NONE.replace('{name}', SHORT(ch));
}
async function runFindings(my) {
  await wait(800);
  for (const ch of S.base) {
    if (my !== seq) return;
    const row = stage.querySelector(`.fr[data-ch="${ch}"]`);
    stage.querySelectorAll('.fr.now').forEach((x) => { x.classList.remove('now'); x.classList.add('done'); });
    if (row) { row.classList.remove('pending'); row.classList.add('now'); }
    const box = stage.querySelector('#repDlg');
    if (box) box.innerHTML = `<img src="${portrait(ch)}" alt=""><div><b>${mark(ch, 24)} ${esc(FULL(ch))}<small>${esc(nameOf(ch))}</small></b><p id="repText"></p></div>`;
    const el = stage.querySelector('#repText');
    if (el) await sound.say(el, reportLine(ch), SHORT(ch));
    // 凶器や落とし物を公開した人のあとに、証拠品カードを大きく出す
    for (const id of (S.acts[ch]?.pub || [])) {
      const cl = clueOf(id), img = cardImg(cl);
      if (!img || my !== seq) continue;
      const card = stage.querySelector('#evCard');
      if (!card) continue;
      card.innerHTML = `<div class="ecard"><small>証拠品　${esc(ROOM(cl.room))}</small><img src="img/${img}.jpg" alt=""><p>${esc(cl.text)}</p></div>`;
      card.classList.add('show'); sound.se('kami-mekuru'); setTimeout(() => sound.se('hanko', 0.6), 350);
      await wait(3600);
      card.classList.remove('show');
      await wait(500);
    }
    await wait(700);
  }
  if (my !== seq) return;
  stage.querySelectorAll('.fr.now').forEach((x) => { x.classList.remove('now'); x.classList.add('done'); });
  const box = stage.querySelector('#repDlg');
  if (box) { box.innerHTML = '<div><p id="repText"></p></div>'; await sound.say(box.querySelector('#repText'), '報告は以上。', '語り'); }
}

function startEvent() {
  S.c.blackoutDone = true;
  go('event');
  const my = seq; const ev = S.c.midEvent;
  sound.stopBgm(400);
  if (EVENT_SE[ev]) sound.se(EVENT_SE[ev]);
  (async () => {
    const e = midEvent(S.c);
    await wait(1200); if (my !== seq) return;
    const o = stage.querySelector('#evOut'); if (o) await sound.say(o, e.out.replace(/^──/, ''), '語り', { speed: 70 });
    await wait(1600); if (my !== seq) return;
    const el = stage.querySelector('#evBack'); if (el) { el.hidden = false; await sound.say(el, e.back, '語り', { speed: 55 }); }
    await wait(3000); if (my === seq) startTsuikyu();
  })();
}

/* ---------- 追及（論点・CPU の問いかけ・突き付け・尋問） ---------- */
// 号外の死亡推定から、皆が知っている犯行の時刻の最後（時計の工作がありうる回は幅が広い）
const knownCrimeEnd = () => (S.wideWin ? 2 : S.c.crime.time);
function makePoints(t) {
  const c = cc(), T = S.T, out = [];
  const N = (p) => SHORT(p);
  for (const k of findConflicts(c).filter((x) => x.time === t)) {
    const [a, b] = k.people;
    if (T[a][t].room === T[b][t].room) out.push({ k: true, text: POINTS.sameRoom.replace('{time}', TIMES[t]).replace('{room}', ROOM(T[a][t].room)).replace('{a}', N(a)).replace('{b}', N(b)), who: [a, b] });
    else {
      const [x, y] = T[a][t].saw.includes(b) ? [a, b] : [b, a];
      out.push({ k: true, text: POINTS.sawElse.replace('{time}', TIMES[t]).replace('{a}', N(x)).replaceAll('{b}', N(y)).replace('{room}', ROOM(T[y][t].room)), who: [y, x] });
    }
  }
  const alone = S.c.cast.filter((p) => T[p][t].saw.length === 0 && T[p][t].room !== 'hall');
  if (alone.length) out.push({ text: POINTS.alone.replace('{time}', TIMES[t]).replace('{names}', alone.map(N).join('・')), who: alone });
  const scene = S.c.cast.filter((p) => T[p][t].room === S.c.crime.room);
  // 犯行のあと（皆に知られている犯行の時刻より後）に現場にいたと言う人は、遺体に気づいたはず
  if (scene.length && t > knownCrimeEnd()) out.splice(out.filter((x) => x.k).length, 0, { text: POINTS.sceneAfter.replace('{room}', ROOM(S.c.crime.room)).replace('{time}', TIMES[t]).replace('{names}', scene.map(N).join('・')), who: scene });
  else if (scene.length) out.push({ text: POINTS.scene.replace('{room}', ROOM(S.c.crime.room)).replace('{time}', TIMES[t]).replace('{names}', scene.map(N).join('・')), who: scene });
  return out.slice(0, 4);
}

function startTsuikyu() {
  S.points = makePoints(S.cur); S.cpuLine = null;
  S.duels = makeDuels(S.cur); S.duelIdx = 0; S.duelSaid = -1;
  go('tsuikyu');
  S.deadline = Date.now() + (S.duels.length ? D().duel : D().tsui); save(); pushAll();
  cpuChatter(seq);
}
// 対決：一度に一つの食い違いを大きく見せ、当事者に説明を求め、関わっていない一人を判定役に指名する
// 食い違いの二人（最大2件）＋「誰にも見られていない者たち」か「現場にいたと言う者たち」の並び（1件）
function makeDuels(t) {
  const c = cc(), T = S.T, out = [];
  const humans = S.c.cast.filter((x) => !isCpu(x));
  const judgeOf = (who) => DET; const judgeOf0 = (who) => { const pool = (humans.length ? humans : S.c.cast).filter((x) => !who.includes(x)); return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null; };
  const ks = findConflicts(c).filter((x) => x.time === t);
  const chosen = S.picked && S.picked.length ? S.picked.map((i) => ks[i]).filter(Boolean) : ks.slice(0, 2);
  for (const k of chosen) {
    const [a, b] = k.people;
    if (T[a][t].room === T[b][t].room) out.push({ kind: 'same', who: [a, b], room: T[a][t].room, judge: judgeOf([a, b]) });
    else { const [x, y] = T[a][t].saw.includes(b) ? [a, b] : [b, a]; out.push({ kind: 'saw', who: [x, y], room: T[y][t].room, judge: judgeOf([x, y]) }); }
  }
  const scene = S.c.cast.filter((p) => T[p][t].room === S.c.crime.room);
  const alone = S.c.cast.filter((p) => T[p][t].saw.length === 0 && T[p][t].room !== 'hall');
  if (scene.length) out.push({ kind: 'scene', who: scene.slice(0, 5), room: S.c.crime.room });
  else if (alone.length >= 2 && alone.length <= 5) out.push({ kind: 'alone', who: alone });
  return out.slice(0, DIF().oneLie ? 2 : 3);
}
const pname = (ch) => isCpu(ch) ? SHORT(ch) : nameOf(ch);
function duelAsk(d, t) {
  const N = SHORT;
  if (d.kind === 'same') return [`同じ${ROOM(d.room)}にいたはずの${N(d.who[0])}と${N(d.who[1])}が、互いを見ていない。`, `${pname(d.who[0])}さん、${pname(d.who[1])}さん、説明を。`];
  if (d.kind === 'saw') return [`${N(d.who[0])}は${N(d.who[1])}を見たと言い、${N(d.who[1])}は${ROOM(d.room)}にいたと言う。`, `${pname(d.who[0])}さん、${pname(d.who[1])}さん、説明を。`];
  if (d.kind === 'scene') return [`${TIMES[t]}、現場の${ROOM(d.room)}にいたと言うのは、この者たち。`, '何をしていたのか、聞かせてもらおう。'];
  return [`${TIMES[t]}、誰にも見られていない者たち。この中に、居場所を偽っている者がいる。`, '見かけた人はいないか。'];
}
// 対決の食い違いが、突き付けなどで解けたか
function duelSolved(d, t) {
  if (d.kind !== 'same' && d.kind !== 'saw') return false;
  return !findConflicts(cc()).some((k) => k.time === t && d.who.every((p) => k.people.includes(p)));
}
function nextDuel() {
  S.duelIdx++; S.ready = {};
  S.deadline = Date.now() + (S.duelIdx < S.duels.length ? D().duel : D().free);
  if (S.duelIdx < S.duels.length) sound.se('hanko', 0.7);
  save(); shown = ''; render(); pushAll();
}
// CPU が役の口調で問いかけ、話のきっかけを作る。ときどき CPU も突き付ける
async function cpuChatter(my) {
  const cpus = S.c.cast.filter(isCpu);
  if (!cpus.length && !detCpu()) return;
  for (let k = 0; ; k++) {
    await wait(k === 0 ? 6000 : 17000);
    if (my !== seq || S.phase !== 'tsuikyu' || S.sub) return;
    if ((S.duels || []).length && S.duelIdx < S.duels.length) continue;   // 対決の最中は、テレビが場を回すので黙る
    const by = cpus[k % cpus.length];
    const pt = S.points[k % Math.max(1, S.points.length)];
    const target = pt ? pt.who.find((p) => p !== by) : S.c.cast.find((p) => p !== by);
    if (target) {
      const room = ROOM(S.T[target][S.cur].room);
      S.cpuLine = { by, text: ASK[by].replace('{who}', SHORT(target)).replace('{time}', TIMES[S.cur]).replace('{room}', room) };
      save(); showCpuLine();
    }
    // CPU の突き付け：公開された秘密の痕跡があれば、ときどき持ち主を推して突き付ける
    // 一人一回の嘘：食い違いに名前が出た人を、その時刻で突き付ける
    // CPU の探偵：食い違いに名前が出た人を、その時刻で突き付ける（各周1回）
    if (k === 1 && DIF().oneLie && S.cur >= 2 && detCpu() && canConfront(DET)) {
      const ks = findConflicts(cc()).filter((x) => x.time >= 1 && x.time <= S.cur);
      if (ks.length) {
        const kk = ks[Math.floor(Math.random() * ks.length)];
        const guess = kk.people.find((p) => S.lieMarks[p] == null);
        if (guess) { await wait(2500); if (my === seq && !S.sub) startConfront(DET, { person: guess, time: kk.time }); return; }
      }
    }
    if (!cpus.length) continue;
    if (k === 1 && DIF().oneLie && S.cur >= 2) continue;
    if (k === 1 && hasSecrets()) {
      const pubSec = S.published.map((x) => clueOf(x.id)).filter((cl) => cl.kind === 'secret');
      const free = cpus.filter((p) => !S.usedConf[p]);
      if (pubSec.length && free.length && Math.random() < 0.6) {
        const cl = pubSec[Math.floor(Math.random() * pubSec.length)];
        const guess = Math.random() < 0.55 ? cl.owner : S.c.cast[Math.floor(Math.random() * S.c.cast.length)];
        const by2 = free.find((p) => p !== guess);
        if (by2 && guess && !S.exposed.includes(guess)) {
          const st = S.c.secrets[guess]?.time;
          const tt = st != null && st <= S.cur && Math.random() < 0.7 ? st : S.cur;
          await wait(2500);
          if (my === seq && !S.sub) startConfront(by2, { clueId: cl.id, person: guess, time: tt });
          return;
        }
      }
    }
  }
}
function showCpuLine() {
  const el = stage.querySelector('#cpuLine'); if (!el || !S.cpuLine) return;
  const ch = S.cpuLine.by;
  el.innerHTML = `<img src="${portrait(ch)}" alt=""><div><b>${mark(ch, 22)} ${esc(SHORT(ch))}<small>CPU</small></b><p id="cpuText"></p></div>`;
  el.hidden = false;
  const p = el.querySelector('#cpuText'); if (p) sound.say(p, S.cpuLine.text, SHORT(ch));
}

function pauseTimer() { if (S.deadline) { S.paused = Math.max(5000, S.deadline - Date.now()); S.deadline = 0; } }
function resumeTsuikyu() {
  const left = S.paused || 20000;
  S.conf = null; S.ask = null; S.paused = 0;
  go('tsuikyu');
  S.deadline = Date.now() + left; save(); pushAll();
  cpuChatter(seq);
}
function endTsuikyu() {
  if (S.cur + 1 < S.c.nT) startCycle(S.cur + 1);
  else startDiscuss();
}

// 突き付け：痕跡・人・時刻。痕跡は、公開されたものか、自分が見つけたもの
function knownTraces(ch) {
  const ids = new Set([...S.published.map((x) => x.id), ...(S.seen[ch] || [])]);
  return S.c.clues.filter((cl) => cl.kind === 'secret' && ids.has(cl.id));
}
// 一人一回の嘘の突き付け：「○○は △ に嘘をついた」。当たれば嘘の印（本当の居場所は答え合わせまで伏せる）、
// 外れたら突き付けた人の嘘の時刻が明かされる
function startLieConfront(ch, a) {
  const t = +a.time;
  if (!canConfront(ch) || !S.c.cast.includes(a.person) || a.person === ch || S.lieMarks[a.person] != null) return;
  if (!(t >= 1 && t <= S.cur)) return;
  S.detConf = { ...(S.detConf || {}), [S.cur]: true };
  const hit = isLie(S.c, S.T, a.person, t);
  // 探偵の完勝：犯人の、犯行の時刻の嘘を突き付けで当てる
  if (hit && a.person === S.c.culprit && t === S.c.crime.time) S.detHitCulprit = true;
  S.conf = { by: ch, person: a.person, time: t, hit, who: hit ? [a.person] : [], quote: testimonyLine(S.c, a.person, t, S.T) };
  if (hit) {
    S.lieMarks = { ...S.lieMarks, [a.person]: t };
    // 秘密の時刻の嘘が見破られた：秘密は崩れたことになる（中身は答え合わせまで伏せる）
    if (S.c.secrets[a.person] && !S.exposed.includes(a.person)) { S.exposed.push(a.person); S.exposedAt = { ...(S.exposedAt || {}), [a.person]: S.cur }; }
  } else {
    // 外れ：嘘の時刻は明かさない（わざと外して潔白を示せないように）。完勝の権利だけを失う
    S.missed = [...new Set([...(S.missed || []), ch])];
    S.missedAt = { ...(S.missedAt || {}), [ch]: S.cur };
  }
  pauseTimer();
  S.sub = 'confront'; seq++; save(); render(); pushAll();
  runConfront(seq);
}
function startConfront(ch, a) {
  if (DIF().oneLie) return startLieConfront(ch, a);
  if (!hasSecrets() || S.usedConf[ch]) return;
  if (!knownTraces(ch).some((cl) => cl.id === a.clueId)) return;
  if (!S.c.cast.includes(a.person) || a.person === ch || S.exposed.includes(a.person)) return;
  // 時刻は選ばせない。痕跡の残った時刻の証言に突き付ける（持ち主なら、それが秘密の時刻）
  const t = clueOf(a.clueId)?.time; if (!(t >= 1 && t <= S.cur)) return;
  S.usedConf[ch] = true;
  const res = confront(S.c, S.T, { clueId: a.clueId, person: a.person, time: t });
  S.conf = { by: ch, person: a.person, time: t, clueId: a.clueId, hit: res.hit, honest: !!res.honest, who: res.who, secret: res.secret,
    quote: testimonyLine(S.c, a.person, t, S.T) };
  if (res.hit) res.who.forEach((p) => {
    if (!S.exposed.includes(p)) { S.exposed.push(p); S.exposedAt = { ...(S.exposedAt || {}), [p]: S.cur }; }
    // 暴かれた嘘は、本当の行動に置き換える（行動表の赤丸が残らないように）
    const r = S.c.records[p][t]; if (S.said[`${p}-${t}`] || t <= S.cur) S.T[p][t] = { room: r.room, saw: r.saw.slice() };
  });
  // 外れたら、突き付けた人の秘密の時刻を明かす（持ち主と時刻が合っていて、本当のことを言っていただけなら外れではない）
  if (!res.hit && !res.honest && S.c.secrets[ch]) {
    S.conf.stake = S.c.secrets[ch].time;
    S.stakeShown = { ...(S.stakeShown || {}), [ch]: S.c.secrets[ch].time };
    S.stakeAt = { ...(S.stakeAt || {}), [ch]: S.cur };
  }
  pauseTimer();
  S.sub = 'confront'; seq++; save(); render(); pushAll();
  runConfront(seq);
}
// 見せ場：突き付けた人の声 → 痕跡 → 崩す証言 → 溜め（振り子だけ）→ 判子 → 暴かれた本人の告白
async function runConfront(my) {
  const f = S.conf; if (!f) return;
  const sh = (sel) => stage.querySelector(sel)?.classList.add('show');
  sound.stopBgm(500);
  await wait(500);
  const call = stage.querySelector('#cfCall'); if (call) await sound.say(call, CONFRONT.call, SHORT(f.by));
  if (my !== seq) return;
  await wait(500); sh('#cfTrace'); sound.se('kami-mekuru');
  await wait(1500); sh('#cfLine');
  const ql = stage.querySelector('#cfQuote'); if (ql) await sound.say(ql, `「${testimonyLine(S.c, f.person, f.time, S.T)}」`, SHORT(f.person), { speed: 38 });
  if (my !== seq) return;
  const furi = sound.loop('furiko-loop', 0.5);
  await wait(2600); if (furi) furi.pause();
  if (my !== seq) return;
  if (f.hit && DIF().oneLie) {
    sh('#cfStamp'); sound.se('hanko');
    await wait(1800); sh('#cfExpose');
  } else if (f.hit) {
    sh('#cfStamp'); sound.se('hanko');
    await wait(2500); sh('#cfExpose');
    sound.bgm('shinsou');
    for (const p of f.who) {
      if (my !== seq) return;
      const el = stage.querySelector(`#ex-${p}`); if (!el) continue;
      el.closest('.exl')?.classList.add('show');
      await sound.say(el, EXPOSE_LINES[f.secret]?.[p] || '', SHORT(p), { speed: 48 });
      await wait(1000);
    }
  } else {
    sh('#cfReject'); sound.se('kami-mekuru');
  }
  if (my !== seq) return;
  S.sub = 'confront-done'; save(); pushAll();
  await wait(f.hit ? 6000 : 3500);
  if (my === seq && S.sub === 'confront-done') resumeTsuikyu();
}

// 尋問：問いは二通り。答えるのは本人（CPU は自分の証言に合わせる）
function startAsk(ch, a) {
  if (S.usedAsk[ch] || !a.q) return;
  const q = { kind: a.q.kind === 'saw' ? 'saw' : 'room', person: a.person, time: +a.q.time, room: a.q.room || null, who: a.q.who || null };
  if (!S.c.cast.includes(q.person) || q.person === ch || !(q.time >= 0 && q.time <= S.cur)) return;
  if (q.kind === 'room' && !PLAN_BOX[q.room]) return;
  if (q.kind === 'saw' && (!S.c.cast.includes(q.who) || q.who === q.person)) return;
  S.usedAsk[ch] = true;
  const text = (q.kind === 'room' ? QUESTION.room.replace('{room}', ROOM(q.room)) : QUESTION.saw.replace('{who}', SHORT(q.who))).replace('{time}', TIMES[q.time]);
  S.ask = { by: ch, person: q.person, q, text, answer: null };
  pauseTimer();
  S.sub = 'interro'; seq++; save(); render(); pushAll();
  runAsk(seq);
}
async function runAsk(my) {
  sound.stopBgm(400);
  const el = stage.querySelector('#askText');
  if (el) await sound.say(el, S.ask.text, SHORT(S.ask.by));
  if (my !== seq) return;
  if (isCpu(S.ask.person)) { await wait(2200); if (my === seq) answerAsk(claimOf(S.T, S.ask.q)); return; }
  await wait(20000);
  if (my === seq && S.ask && S.ask.answer == null) { S.ask.answer = 'none'; finishAsk(); }
}
function answerAsk(yes) { if (!S.ask || S.ask.answer != null) return; S.ask.answer = yes ? 'yes' : 'no'; finishAsk(); }
async function finishAsk() {
  seq++; const my = seq;
  save(); pushAll();
  const st = stage.querySelector('#askStamp');
  if (st) { st.querySelector('span').textContent = S.ask.answer === 'yes' ? 'はい' : S.ask.answer === 'no' ? 'いいえ' : '無言'; st.classList.add('show'); }
  sound.se('hanko');
  const p = S.ask.person; const L = LINES[p];
  const line = stage.querySelector('#askAns'); if (line && S.ask.answer !== 'none') sound.say(line, S.ask.answer === 'yes' ? L.yes : L.no, SHORT(p));
  await wait(4500);
  if (my === seq) resumeTsuikyu();
}

/* ---------- 対決の画面 ---------- */
function duelView() {
  const d = S.duels[S.duelIdx], t = S.cur, n = S.duels.length;
  const pair = d.kind === 'same' || d.kind === 'saw';
  const card = (ch, side) => `<figure class="dcard ${side}">
      <img src="${portrait(ch)}" alt="${esc(FULL(ch))}の肖像">
      <figcaption><b>${mark(ch, 26)} ${esc(SHORT(ch))}</b><small>${isCpu(ch) ? 'CPU' : esc(nameOf(ch))}</small>
        <q>${esc(testimonyLine(S.c, ch, t, S.T))}</q></figcaption></figure>`;
  const solved = duelSolved(d, t);
  const body = pair
    ? `<div class="duel pair">${card(d.who[0], 'l')}<div class="dvs"><span>${d.kind === 'same' ? '互いを<br>見ていない' : '見た<br>見ていない'}</span></div>${card(d.who[1], 'r')}</div>`
    : `<div class="duel line n${d.who.length}">${d.who.map((ch) => card(ch, 'm')).join('')}</div>`;
  const judge = pair && d.judge ? `<p class="djudge">探偵　<b>${mark(d.judge, 20)} ${esc(pname(d.judge))}さん</b>　どちらの話を信じますか？</p>` : '';
  return `<div class="bp duelbp">${header(`${TIMES[t]} の追及`, `対決　${n > 1 ? `${S.duelIdx + 1}／${n}` : ''}`)}
    ${body}
    ${solved ? '<div class="dsolved">この食い違いは、解けた</div>' : ''}
    <div class="dask"><p id="duelAsk"></p>${judge}</div>
    <div class="dlg cpu" id="cpuLine" hidden></div>
    ${phasebar(TIMES[t], readyHint('次の論点へ') + timerBox('この論点の残り'))}</div>`;
}
/* ---------- 嘘の表：人×時刻。嘘は一人一回なので、各行に「嘘」はちょうど一つ ---------- */
// 印は三つ。嘘＝突き付けで確定（外した人は自分の嘘の時刻）。本当＝嘘が確定した人のほかの時刻。
// 痕＝公開された痕跡と証言の部屋が食い違う（偽物かもしれないので、確定にはしない）。合＝痕跡と一致
function lieTable(upto) {
  const c = S.c, n = Math.min(upto, c.nT - 1);
  const pubTr = S.published.map((x) => clueOf(x.id)).filter((cl) => cl && cl.kind === 'secret');
  const ks = findConflicts(cc());
  const rows = S.base.map((ch) => {
    const lm = S.lieMarks?.[ch];
    const cells = [];
    for (let t = 1; t < c.nT; t++) {
      if (t > n || !saidAt(ch, t)) { cells.push('<td class="nx"></td>'); continue; }
      const room = S.T[ch][t].room;
      const tr = pubTr.filter((cl) => cl.time === t && (cl.owner === ch || cl.partner === ch));
      let mk = '', cls = '';
      if (lm === t) { mk = '<i class="lm l">嘘</i>'; cls = 'lie'; }
      else if (lm != null) { mk = '<i class="lm t">本当</i>'; cls = 'tru'; }
      else if (tr.some((cl) => cl.room !== room)) { mk = '<i class="lm x">痕</i>'; cls = 'trx'; }
      else if (tr.length) { mk = '<i class="lm o">合</i>'; cls = 'tro'; }
      const ng = ks.some((k) => k.time === t && k.people.includes(ch)) ? ' kc' : '';
      cells.push(`<td class="${cls}${ng}">${esc(RS(room))}${mk}</td>`);
    }
    return `<tr><th>${mark(ch, 18)} ${esc(SHORT(ch))}${(S.missed || []).includes(ch) ? '<small class="ms">外れ</small>' : ''}</th>${cells.join('')}</tr>`;
  }).join('');
  return `<h2>嘘の表<small>嘘は一人一回</small></h2>
    <table class="lt"><thead><tr><th></th>${TIMES.slice(1, c.nT).map((t, i) => `<th class="${i + 1 > n ? 'nx' : ''}">${t}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>
    <p class="ltk"><span><i class="lm l">嘘</i>突き付けで確定</span><span><i class="lm t">本当</i>嘘が確定した人のほかの時刻</span><span><i class="lm x">痕</i>痕跡と食い違う</span><span><i class="lm o">合</i>痕跡と一致</span><span><u>赤字</u>証言の食い違い</span></p>
    <p class="ltq">各行に「嘘」はちょうど一つ。犯行の時刻に嘘をついたのは誰か。現場の痕跡は、ほかの痕跡や嘘の数と食い違っていないか。</p>`;
}
// 周ごとに増える行動（時計の画面で知らせる）
function unlockNote(t) {
  if (!DIF().oneLie) return '';
  if (t === 2) return '<p class="unlock">この周から、探偵の<em>突き付け</em>（各周1回）が使える</p>';
  if (t === c_last()) return '<p class="unlock">最後の周。捜査で一度に<em>3つ</em>まで見つかる</p>';
  return '';
}
const c_last = () => S.c.nT - 1;

/* ---------- 推理ボード：この事件で解くべき問い（答えは出さない。標準では手がかりが公開されたら印） ---------- */
function board() {
  const c = S.c, pub = new Set(S.published.map((x) => x.id));
  const scene = c.clues.filter((x) => x.kind === 'item' && x.room === c.crime.room).map((x) => x.id);
  const decoyTr = c.clues.filter((x) => x.kind === 'secret' && (c.decoys || [c.decoy]).some((d) => x.owner === d || x.partner === d)).map((x) => x.id);
  const w = c.clues.filter((x) => x.kind === 'weapon').map((x) => x.id);
  // 一人一回の嘘：問いは「誰が、いつ嘘をついたか」に集約する
  const traces = c.clues.filter((x) => x.kind === 'secret' && !x.fake).map((x) => x.id);
  const sceneTr = c.clues.filter((x) => x.kind === 'secret' && x.room === c.crime.room).map((x) => x.id);
  const qs = DIF().oneLie ? [
    ['誰が、いつ嘘をついたか（嘘は一人一回）', traces],
    ['犯行の時刻に嘘をついているのは誰か', decoyTr],
    ['現場の痕跡は、ほかの痕跡や嘘の数と食い違っていないか', sceneTr],
  ] : [
    ['現場の落とし物は、誰が、いつ落とした物か', scene],
    ['犯行の時刻に、居場所を偽っているのは誰か', decoyTr],
    ['凶器が隠された時刻に、その部屋にいたのは誰か', w],
  ];
  const mk = (ids) => DIF().assist && ids.some((id) => pub.has(id)) ? '<em>手がかりあり</em>' : '';
  return `<ol class="board">${qs.map(([q, ids]) => `<li>${esc(q)}${mk(ids)}</li>`).join('')}</ol>`;
}
/* ---------- 最後の話し合い・評決 ---------- */
// 「話し合いを終えてよい」と押した人の数（人の席だけ）
function readyHint(label = '終えてよい') {
  const hs = S.c ? S.c.cast.filter((x) => !isCpu(x)) : [];
  const n = hs.filter((x) => S.ready?.[x]).length;
  return n ? `<span class="hint">${label}　${n}／${hs.length}人</span>` : '';
}
function startDiscuss() {
  S.hint = null; S.dt = 1;
  go('discuss'); S.deadline = Date.now() + D().discuss;
  // 巡査の気づき：話し合いが始まってすぐ、探偵のスマホにだけ届く（テレビには出さない）
  if (DIF().assist) S.hintAt = Date.now() + 5000;
  save(); pushAll();
}

function hintText() {
  const c = S.c, R = (r) => ROOM(r), pub = new Set(S.published.map((x) => x.id));
  const w = c.clues.find((x) => x.kind === 'weapon');
  if (DIF().oneLie) {
    // 偽の痕跡が公開されているときだけ、食い違いに目を向けさせる（どれが偽物かは言わない）
    if (c.forged && pub.has(c.forged.clue)) return '嘘は一人一回だ。痕跡どうし、あるいは痕跡と嘘の数が食い違うなら、どちらかは置かれたものだ。';
    return `犯行の時刻のほかに嘘が分かった者は、犯人ではない。嘘は一人一回だ。${TIMES[c.crime.time]} に嘘をついている者を数えることだ。`;
  }
  if (w && !pub.has(w.id)) return `凶器の${c.crime.weaponShort}は、${R(w.room)}に ${TIMES[w.time]} ごろ隠されていた。その時刻の証言を、見直してみることだ。`;
  const d = (c.decoys || [c.decoy]).find((x) => c.clues.some((y) => y.kind === 'item' && y.owner === x && String(y.points).startsWith('visit:')));
  const it = d && c.clues.find((y) => y.kind === 'item' && y.owner === d && String(y.points).startsWith('visit:'));
  if (it) return `現場にあった${SHORT(d)}の落とし物は、${TIMES[it.time]} に立ち寄ったときのものらしい。では、もう一つは？`;
  return `犯行の時刻に「一人だった」と言う者を、もう一度確かめることだ。`;
}
// 推理披露：探偵が犯人だと思う一人を名指しし（30秒）、理由を語る（60秒）。名指しされた人が反論する（30秒）
function startDeduce() {
  S.deduce = null;
  go('deduce', 'name');
  S.deadline = Date.now() + (SOLO ? 10000 : 30000); save(); pushAll();
  if (detCpu()) {
    const my = seq;
    wait(3000).then(() => {
      if (my !== seq || S.sub !== 'name') return;
      const M = minds(), tally = {};
      S.c.cast.filter(isCpu).forEach((p) => { const v = cpuVote(p, M[p]); tally[v] = (tally[v] || 0) + 1; });
      const top = Object.keys(tally).sort((a, b) => tally[b] - tally[a])[0] || S.c.cast[0];
      S.deduce = { named: top }; startDeduceTalk();
    });
  }
}
function startDeduceTalk() {
  if (S.phase !== 'deduce') return;
  S.sub = 'talk'; seq++; S.deadline = Date.now() + (SOLO ? 8000 : 60000); save(); shown = ''; render(); pushAll();
  sound.se('hanko', 0.7);
  if (detCpu()) { const my = seq; wait(4000).then(() => { if (my === seq) startRebut(); }); }
}
function startRebut() {
  if (S.phase !== 'deduce') return;
  if (!S.deduce?.named) return startVote();
  S.sub = 'rebut'; seq++; S.deadline = Date.now() + (SOLO ? 8000 : 30000); save(); shown = ''; render(); pushAll();
}
function startVote() {
  S.votes = {};
  go('vote');
  S.deadline = Date.now() + D().vote; save(); pushAll();
  const M = minds();
  S.c.cast.filter(isCpu).forEach((ch) => { S.votes[ch] = cpuVote(ch, M[ch]); });
  if (detCpu()) S.votes[DET] = detVote();
  save(); pushAll(); redraw();
}
// CPU の探偵の票：名指しした人（決選投票なら、その中で CPU の票が多い人）
function detVote() {
  const opts = voteOptions(DET);
  if (S.deduce?.named && opts.includes(S.deduce.named)) return S.deduce.named;
  const tally = {}; Object.entries(S.votes).forEach(([k, v]) => { if (k !== DET && opts.includes(v)) tally[v] = (tally[v] || 0) + 1; });
  return Object.keys(tally).sort((a, b) => tally[b] - tally[a])[0] || opts[0];
}
// 選べる相手：決選投票なら同数の人だけ
const voteOptions = (ch) => (S.runoff && !S.runoffDone ? S.runoff : S.c.cast).filter((x) => x !== ch);
function cpuVote(ch, mind) {
  const opts = voteOptions(ch), v = chooseVote(cc(), mind);
  return opts.includes(v) ? v : opts[0];
}
function endVote() {
  if (S.phase !== 'vote') return;
  const M = minds();
  // 投票しなかった人は棄権（CPU だけ自動で選ぶ）
  for (const p of S.c.cast) if (!S.votes[p] && isCpu(p)) S.votes[p] = cpuVote(p, M[p]);
  if (!S.votes[DET] && detCpu()) S.votes[DET] = detVote();
  // 最多票が並んだら、一度だけ決選投票
  if (!S.runoff) {
    const tally = {}; Object.values(S.votes).forEach((v) => { tally[v] = (tally[v] || 0) + 1; });
    const max = Math.max(0, ...Object.values(tally));
    const top = Object.keys(tally).filter((k) => tally[k] === max);
    if (top.length >= 2) {
      S.runoff = top; S.firstTally = tally; go('runoff');
      S.deadline = Date.now() + D().runoff; save(); pushAll(); sound.se('hanko'); return;
    }
  } else S.runoffDone = true;
  const ro = revealOrder(S.votes, makeRng(Date.now() & 0xffff));
  S.ballots = ro.ballots; S.shownBallots = 0;
  S.judge = judgeGame(S.c, S.votes, { exposed: S.exposed, T: S.T });
  // 突き付けを外した人は、勝っても完勝にならない
  for (const ch of S.missed || []) { const r = S.judge.result[ch]; if (r) { r.missed = true; if (r.tier === 'perfect') r.tier = 'win'; } }
  // 探偵：犯人が逮捕されれば勝ち。犯人の、犯行の時刻の嘘を突き付けで当てていれば完勝
  const dw = S.judge.arrested === S.c.culprit;
  const cr = S.judge.result[S.c.culprit];
  if (cr) cr.tier = cr.win ? (S.judge.arrested && S.judge.arrested !== S.c.culprit ? 'perfect' : 'win') : 'lose';
  S.judge.result[DET] = { side: 'detective', win: dw, tier: dw && S.detHitCulprit ? 'perfect' : dw ? 'win' : 'lose', hitCulprit: !!S.detHitCulprit };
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
    await wait(i >= S.ballots.length - 3 ? 3500 : 2000);
  }
  if (my !== seq) return;
  await wait(800);
  S.sub = 'done'; save(); sound.se('hanko'); redraw(true); pushAll();
}

/* ---------- 真相・結果 ---------- */
function startTruth() { go('truth'); runTruth(seq); }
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
  const ti = trickInfo(S.c), te = stage.querySelector('#trickText');
  if (ti && te && my === seq) { await wait(900); await sound.say(te, `工作──${ti.truth}`, '語り'); }
}
const keptSecrets = () => S.c.cast.filter((ch) => S.c.secrets[ch] && !S.exposed.includes(ch));
// 判子は二種：守った／崩れた（崩れた理由は小さく添える）
const stampOf = (ch) => (S.judge?.result?.[ch]?.missed ? '<small class="why">突き付けを外した</small>' : '') + stampOf0(ch);
const stampOf0 = (ch) => { const k = S.judge?.result?.[ch]?.secret; return k === 'kept' ? '<span class="st keep">秘密を守った</span>' : k === 'exposed' ? '<span class="st exp">秘密が崩れた</span><small class="why">暴かれた</small>' : k === 'told' ? '<span class="st exp">秘密が崩れた</span><small class="why">自分で話した</small>' : ''; };
function revealText(ch) {
  const sec = S.c.secrets[ch]; if (!sec) return '';
  const R = SECRET_REVEALS[sec.id] || {};
  if (sec.partner) return R[`${ch}+${sec.partner}`] || R[`${sec.partner}+${ch}`] || '';
  return R[ch] || '';
}
function showResult() {
  const j = S.judge;
  for (const p of members()) {
    const nm = nameOf(p); if (isCpu(p) || !j.result[p]) continue;
    if (j.result[p].win) S.wins[nm] = (S.wins[nm] || 0) + 1;
    if (j.result[p].tier === 'perfect') { S.perfect = S.perfect || {}; S.perfect[nm] = (S.perfect[nm] || 0) + 1; }
  }
  go('result');
}

// 読み込み直したとき、途中だった演出をやり直す
function resumeSequences() {
  const p = S.phase;
  if (p === 'discover') runDiscover(seq);
  else if (p === 'practice' && S.sub !== 'done') { if (S.practiceSolved) { S.sub = 'done'; save(); pushAll(); } else runPractice(seq); }
  else if (p === 'clock') startCycle(S.cur);
  else if (p === 'testimony' && S.sub === 'speak') speak(seq);
  else if (p === 'testimony' && S.sub === 'input' && !S.deadline) endInput();
  else if (p === 'check') startCheck();
  else if (p === 'event') startEvent();
  else if (p === 'tsuikyu') {
    if (S.sub === 'confront' || S.sub === 'confront-done') runConfront(seq);
    else if (S.sub === 'interro') { if (S.ask && S.ask.answer != null) finishAsk(); else runAsk(seq); }
    else cpuChatter(seq);
  }
  else if (p === 'reveal' && S.sub !== 'done') runReveal(seq);
  else if (p === 'truth') runTruth(seq);
  else if (p === 'investigate') { const my = seq; S.c.cast.filter(isCpu).forEach((ch) => wait(3000).then(() => { if (my === seq) cpuAct(ch); })); }
}

/* ================= 時計 ================= */
function tick() {
  if (!S) return;
  const left = S.deadline ? S.deadline - Date.now() : null;
  const t = stage.querySelector('#timer'); if (t) t.textContent = left != null ? fmtSec(left) : '';
  // 残り10秒：数字を大きくし、一秒ごとに針の音
  const hurry = left != null && left > 0 && left <= 10000;
  const tb = stage.querySelector('.tbox'); if (tb) tb.classList.toggle('hurry', hurry);
  if (hurry) { const sec = Math.ceil(left / 1000); if (sec !== tick.last) { tick.last = sec; sound.se('hari', 0.45); } } else tick.last = null;
  if (S.deadline && left <= 0) {
    S.deadline = 0;
    if (S.phase === 'testimony' && S.sub === 'input') endInput();
    else if (S.phase === 'pick') pickPairs([]);
    else if (S.phase === 'deduce') { if (S.sub === 'name') startDeduceTalk(); else if (S.sub === 'talk') startRebut(); else startVote(); }
    else if (S.phase === 'investigate') endRound();
    else if (S.phase === 'tsuikyu' && !S.sub) { if ((S.duels || []).length && S.duelIdx < S.duels.length) nextDuel(); else endTsuikyu(); }
    else if (S.phase === 'discuss') startDeduce();
    else if (S.phase === 'runoff') startVote();
    else if (S.phase === 'vote') endVote();
  }
  if (S.phase === 'discuss' && S.hintAt && !S.hint && Date.now() > S.hintAt) {
    S.hint = hintText(); S.hintAt = 0; save(); pushAll();
  }
}

/* ================= スマホへ送る ================= */
function pushAll() {
  if (!net || !S) return;
  const c = S.c;
  const pub = {
    phase: S.phase, sub: S.sub, code: S.code, host: hostUid(), deadline: S.deadline || 0, now: Date.now(),
    diff: S.diff, total: S.total, tempo: S.tempo, names: S.players.filter((p) => !p.cpu).map((p) => p.name),
    nT: c ? c.nT : 0, cur: S.cur, secrets: hasSecrets(),
    cast: c ? c.cast.map((ch) => ({ id: ch, player: nameOf(ch), cpu: isCpu(ch) })) : [],
    turn: S.phase === 'testimony' ? order()[S.turn] : null,
    order: c && S.cur >= 1 ? order() : [],
    votedN: Object.keys(S.votes || {}).length,
    introNow: S.phase === 'meet' ? (S.introNow || null) : null,
    hint: null,   // 巡査の気づきは探偵のスマホにだけ届ける
    det: c && S.who[DET] ? { name: nameOf(DET), cpu: isCpu(DET) } : null,
    pickList: S.phase === 'pick' ? findConflicts(cc()).filter((k) => k.time === S.cur).map((k, i) => ({ i, a: k.people[0], b: k.people[1], ra: RS(S.T[k.people[0]][S.cur].room), rb: RS(S.T[k.people[1]][S.cur].room) })) : [],
    deduce: S.phase === 'deduce' ? { named: S.deduce?.named || null } : null,
    detSearchN: c ? Object.values(S.dsearch || {}).flat().length : 0,
    dt: S.phase === 'discuss' ? (S.dt ?? 1) : null,
    duel: S.phase === 'tsuikyu' && (S.duels || [])[S.duelIdx] ? (() => { const d = S.duels[S.duelIdx]; return { i: S.duelIdx + 1, n: S.duels.length, text: duelAsk(d, S.cur)[0], who: d.who, judge: d.judge || null }; })() : null,
    runoff: S.runoff && !S.runoffDone ? S.runoff : [],
    readyN: Object.keys(S.ready || {}).length,
    published: c ? S.published.map((x) => ({ ...publicClue(x.id), by: x.by })) : [],
    table: c ? c.cast.map((ch) => ({ id: ch, rows: TIMES.slice(0, c.nT).map((_, t) => saidAt(ch, t) ? { room: RS(S.T[ch][t].room), saw: S.T[ch][t].saw.map(SHORT) } : { room: '' }) })) : [],
    points: S.phase === 'tsuikyu' ? S.points.map((p) => p.text) : [],
    exposed: S.exposed,
    lieMarks: S.lieMarks || {},
    missed: S.missed || [],
    pq: S.phase === 'practice' && S.pq && ['pquiz', 'pqdone'].includes(S.sub) ? { a: S.pq.a, b: S.pq.b, liar: S.sub === 'pqdone' ? S.pq.liar : null } : null,
    stakes: Object.fromEntries(Object.entries(S.stakeShown || {}).map(([p, t]) => [p, TIMES[t]])),
    summary: c ? summaries() : [],
    conf: S.conf ? { by: S.conf.by, person: S.conf.person, time: S.conf.time, hit: S.sub === 'confront-done' ? S.conf.hit : null } : null,
    ask: S.ask ? { by: S.ask.by, person: S.ask.person, text: S.ask.text, answer: S.ask.answer || '' } : null,
  };
  net.setPub(pub);
  for (const p of S.players) if (!p.cpu) net.setPriv(p.uid, privFor(p.uid));
}

// 周ごとの「わかったこと」：食い違い・公開された手がかり・暴かれた秘密を3行まで
function summaries() {
  const out = [];
  if (!S.c || S.cur < 1) return out;
  const ks = findConflicts(cc());
  const last = ['tsuikyu', 'discuss', 'vote', 'reveal', 'truth', 'will', 'secrets', 'result'].includes(S.phase) ? S.cur : S.cur - 1;
  for (let t = 1; t <= last; t++) {
    const lines = [];
    const k = ks.filter((x) => x.time === t);
    if (k.length) lines.push(`${k.length}件の食い違い（${[...new Set(k.flatMap((x) => x.people))].map(SHORT).join('・')}）`);
    else lines.push('証言に食い違いはない');
    const pubs = S.published.filter((x) => x.round === t).map((x) => clueOf(x.id));
    const key = pubs.filter((cl) => ['weapon', 'item', 'flaw', 'clock', 'drag'].includes(cl.kind)).concat(pubs.filter((cl) => !['weapon', 'item', 'flaw', 'clock', 'drag'].includes(cl.kind)));
    if (key[0]) lines.push(`${ROOM(key[0].room)}：${key[0].text}${pubs.length > 1 ? `（ほか${pubs.length - 1}件）` : ''}`);
    else lines.push('公開された手がかりはない');
    const ex = Object.entries(S.exposedAt || {}).filter(([, tt]) => tt === t).map(([p]) => SHORT(p));
    if (ex.length) lines.push(DIF().oneLie ? `嘘を見破られた：${ex.join('・')}` : `暴かれた秘密：${ex.join('・')}`);
    const ms = Object.entries(S.missedAt || {}).filter(([, tt]) => tt === t).map(([p]) => SHORT(p));
    if (ms.length) lines.push(`突き付けを外した：${ms.join('・')}`);
    const sk = Object.entries(S.stakeAt || {}).filter(([, tt]) => tt === t).map(([p]) => `${SHORT(p)}（${TIMES[S.stakeShown[p]]}）`);
    if (sk.length) lines.push(`突き付けを外し、秘密の時刻が明かされた：${sk.join('・')}`);
    out.push({ time: TIMES[t], lines });
  }
  return out;
}

function publicClue(id) {
  const cl = clueOf(id);
  return { id, room: cl.room, kind: cl.kind, text: cl.text, img: cardImg(cl) || '' };
}

function secretFor(ch) {
  const c = S.c, sec = c.secrets[ch];
  const st = (SECRET_STORY[sec.id] || {})[ch] || {};
  const ex = c.testimony[ch][sec.time];
  let cover = st.cover;
  if (!cover) cover = `${LINES[ch].lie.replace('{time}', TIMES[sec.time]).replace('{room}', ROOM(ex.room))}（嘘の部屋は自分で選んでよい）`;
  const seen = c.records[ch][sec.time].saw.filter((q) => q !== sec.partner).map(SHORT);
  return { name: SECRETS.find((x) => x.id === sec.id).name, time: TIMES[sec.time], room: ROOM(sec.room), partner: sec.partner ? SHORT(sec.partner) : null,
    story: st.story || '', cover, seen, company: sec.lieKind === 'company' };
}

// 探偵のスマホ：捜査の結果（見つけた物は公開済み）、照会の結果、突き付け、巡査の気づき、票
function detPriv(uid) {
  const c = S.c;
  const slots = Object.entries(S.dsearch || {}).map(([t, recs]) => recs.map((r) => ({ t: +t, kind: r.kind, room: r.room ? ROOM(r.room) : null,
    found: (r.found || []).map((f) => clueOf(f.id)).filter(Boolean).map((cl) => ({ room: ROOM(cl.room), text: cl.text })),
    known: r.known || 0, person: r.person || null, time: r.time ?? null, sawNames: (r.saw || []).map(SHORT) }))).flat();
  return {
    seated: true, ch: DET, det: true, side: 'detective',
    roleText: 'あなたは探偵です。容疑者の中から犯人を見つけてください。犯人が逮捕されれば勝ち。突き付けで、犯人の犯行の時刻の嘘を当てていれば完勝です。',
    canDecline: S.phase === 'meet' && !S.detDeclined,
    slots, slotsLeft: S.cur >= 1 ? 2 - detSlots().length : 0, canSearch: detCanSearch(),
    canConfront: canConfront(DET), confUsed: Object.keys(S.detConf || {}).length,
    findN: findN(),
    hint: S.phase === 'discuss' ? (S.hint || null) : null,
    ready: !!S.ready?.[DET], vote: S.votes?.[DET] || null, voteOpts: S.phase === 'vote' ? voteOptions(DET) : [],
    oneLie: true, lieTime: null,
    result: S.phase === 'result' && S.judge ? S.judge.result[DET] : null,
    culprit: S.phase === 'result' ? c.culprit : null,
    hind: S.phase === 'result' && S.judge ? (S.detHitCulprit ? '犯人の、犯行の時刻の嘘を、突き付けで見破った。' : `決め手は、犯行の時刻 ${TIMES[c.crime.time]} に嘘をついていた者。${SHORT(c.culprit)}の嘘を突き付けで当てていれば、完勝だった。`) : '',
  };
}
function privFor(uid) {
  if (S.c && S.seat[uid] === DET) return detPriv(uid);
  if (!S.c || !S.seat[uid]) return { seated: false, name: S.players.find((p) => p.uid === uid)?.name || '' };
  const ch = S.seat[uid], c = S.c;
  const side = ch === c.culprit ? 'culprit' : ch === c.accomplice ? 'accomplice' : 'innocent';
  const sec = c.secrets[ch];
  const o = {
    seated: true, ch, side,
    roleText: sec ? ROLE_TEXT[side].replace('{culprit}', side === 'accomplice' ? FULL(c.culprit) : '')
      : ({ innocent: 'あなたは無実です。犯人が逮捕されれば勝ち。', culprit: DIF().oneLie ? ROLE_TEXT.culpritOne : 'あなたが犯人です。逃げ切れば勝ち。犯行の時刻をごまかしてください。',
        accomplice: `あなたは共犯者です。犯人は ${FULL(c.culprit)} です。犯人が逃げ切れば、あなたも勝ち。犯人をかばう嘘をついてもかまいません。` })[side],
    secret: sec ? secretFor(ch) : null,
    tie: TIES[ch][c.motives[ch]],
    exposed: S.exposed.includes(ch),
    willLine: ['will', 'secrets', 'result'].includes(S.phase) ? WILL.items[ch][c.motives[ch]] : null,
    sheet: recordSheet(c, ch),
    path: c.paths[ch],
    practice: testimonyLine(c, ch, 0, S.T),
    myTurn: S.phase === 'testimony' && S.sub === 'input',
    sent: !!S.got?.[ch],
    trueRow: S.cur >= 1 ? (DIF().oneLie ? truthRow(ch) : { room: c.records[ch][S.cur].room, saw: c.records[ch][S.cur].saw }) : null,
    oneLie: !!DIF().oneLie,
    lieIdx: DIF().oneLie ? lieT(ch) : null,
    lieTime: DIF().oneLie ? TIMES[lieT(ch)] : null,
    canConfront: canConfront(ch),
    decoy: side === 'innocent' && c.secrets[ch]?.time === c.crime.time,
    findN: S.c ? findN() : 2,
    canForge: canForge(ch),
    forgeOpts: canForge(ch) ? c.cast.filter((x) => x !== ch) : [],
    // 偽の痕跡を置かれた本人：公開されたら知らせる（本人は偽物だと分かる）
    plantedPub: c.forged && c.forged.victim === ch && S.published.some((x) => x.id === c.forged.clue) ? clueOf(c.forged.clue).text : null,
    forged: side === 'culprit' && c.forged ? { victim: c.forged.victim, time: TIMES[c.crime.time], room: ROOM(c.crime.room) } : null,
    act: S.phase === 'investigate' || S.phase === 'findings' ? (S.acts[ch] || null) : null,
    canInquire: !S.inquired[ch],
    canConceal: DIF().conceal && ch === c.culprit && !S.concealed && ['testimony', 'check'].includes(S.phase),
    concealPlan: ch === c.culprit && S.concealPlan ? { item: thingOf(clueOf(S.concealPlan.clueId).text), to: ROOM(S.concealPlan.room) } : null,
    concealDone: ch === c.culprit && S.concealDone ? { ...S.concealDone, fromName: ROOM(S.concealDone.from), toName: ROOM(S.concealDone.to) } : null,
    ownClues: ch === c.culprit ? c.clues.filter((x) => x.owner === ch && ['item', 'weapon'].includes(x.kind) && (x.time ?? 0) <= S.cur).map((x) => ({ id: x.id, text: x.text, room: x.room })) : [],
    traces: knownTraces(ch).map((cl) => ({ id: cl.id, text: cl.text, room: ROOM(cl.room) })),
    usedConf: !!S.usedConf[ch], usedAsk: !!S.usedAsk[ch],
    asked: S.phase === 'tsuikyu' && S.sub === 'interro' && S.ask && S.ask.person === ch && S.ask.answer == null ? S.ask.text : null,
    vote: S.votes?.[ch] || null,
    voteOpts: S.phase === 'vote' ? voteOptions(ch) : [],
    ready: !!S.ready?.[ch],
    // 人に見せる用（犯人・共犯だけ本物と違う。無実の人はそのまま同じものを見せればよい）
    show: side === 'innocent' ? null : (() => { const sh = showSheet(c, ch, S.T); return { roleText: ROLE_TEXT.shown, sheet: { rows: sh.rows, cautions: sh.cautions }, path: sh.path }; })(),
    trick: side === 'culprit' ? trickInfo(c) : null,
    trickChoice: side === 'culprit' && DIF().chooseTrick && !S.trickChosen && TRICK_OPEN.includes(S.phase) && (c.trickOptions || []).length > 1
      ? c.trickOptions.map((o) => ({ key: o.key, ...trickInfo({ ...c, clues: o.clues, trick: o.trick }) })) : null,
    chosenTrick: side === 'culprit' ? (c.trick ? (c.trickOptions || []).find((o) => o.trick.id === c.trick.id && (o.trick.framed || '') === (c.trick.framed || ''))?.key || null : null) : null,
    mySecretTime: DIF().oneLie ? TIMES[lieT(ch)] : sec ? TIMES[sec.time] : null,
    searched: Object.fromEntries(S.searches.filter((x) => x.by === ch).map((x) => [x.room, TIMES[x.t ?? 0]])),
    sceneAfter: S.phase === 'testimony' && S.cur > knownCrimeEnd() ? c.crime.room : null,
    draftLie: (() => {
      if ((S.gameNo || 1) > 1 || S.phase !== 'testimony' || S.sub !== 'input') return null;
      const t = S.cur, mine = (sec && sec.time === t) || (side === 'culprit' && t === c.crime.time);
      if (!mine || !isLie(c, c.testimony, ch, t)) return null;
      const r = c.testimony[ch][t]; return { room: r.room, saw: r.saw.slice() };
    })(),
    script: PUBLIC[ch]?.script || '',
    guide: (() => {
      if (!(DIF().assist && side === 'culprit' && S.phase === 'testimony' && S.sub === 'input' && S.cur === c.crime.time)) return null;
      const p = c.paths[ch], ct = c.crime.time, out = [];
      for (const [t, why] of [[ct - 1, '直前にいた部屋'], [ct + 1, '直後に行く部屋']]) {
        const r = p[t]; if (r && r !== c.crime.room && !out.some((x) => x.room === r)) out.push({ room: r, name: ROOM(r), why });
      }
      // 二つに満たなければ、犯行の時刻に誰もいなかった部屋を足す
      const empty = SEARCH_ROOMS.filter((r) => r !== c.crime.room && r !== 'hall' && !c.cast.some((q) => q !== ch && c.paths[q][ct] === r) && !out.some((x) => x.room === r));
      if (out.length < 2 && empty.length) out.push({ room: empty[0], name: ROOM(empty[0]), why: '人目のない部屋' });
      return out;
    })(),
    pqMine: S.pq?.ans?.[ch] || null,
    practiceNote: c.practiceLie && c.practiceLie.person === ch
      ? `21:00 のあなたの証言は、${SHORT(c.practiceLie.partner)}を見ていないことになっています。理由：${c.practiceLie.reason}。練習の終わりに、テレビがこのことを明かします。` : null,
  };
  if (o.act && o.act.kind === 'inquire') o.act = { ...o.act, sawNames: (o.act.saw || []).map(SHORT) };
  if (o.act && o.act.found) o.act = { ...o.act, found: o.act.found.map((f) => { const cl = clueOf(f.id); return { ...f, mine: cl.kind === 'secret' && !cl.fake && (cl.owner === ch || cl.partner === ch), planted: !!cl.fake && cl.owner === ch }; }) };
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
  const key = [S.phase, S.sub, S.turn, S.cur, S.shownBallots,
    S.phase === 'lobby' ? JSON.stringify([S.players, S.diff, S.total, S.tempo]) : '',
    S.phase === 'investigate' ? `${Object.keys(S.acts).filter((k) => S.acts[k].kind).length}-${Object.keys(S.acts).filter((k) => S.acts[k].done).length}` : '',
    S.phase === 'vote' ? Object.keys(S.votes).length : '',
    S.phase === 'testimony' && S.sub === 'input' ? JSON.stringify(S.got) : '',
    S.phase === 'tsuikyu' ? S.duelIdx : '', S.phase === 'practice' && S.pq ? Object.keys(S.pq.ans).length : '', S.published.length, S.det, S.phase === 'discuss' ? `${S.dt}-${!!S.hint}` : ''].join('|');
  if (key === shown) return;
  shown = key;
  const f = VIEWS[S.phase]; if (!f) return;
  stage.innerHTML = f() + tipCard();
  const after = AFTER[S.phase]; if (after) after();
  tick();
}

const phasebar = (active, right = '') => `<div class="pbar"><div class="phs">${phases().map((p) => p === active ? `<b>${p}</b>` : `<span>${p}</span>`).join('<i>―</i>')}</div>${right}</div>`;
const timerBox = (label = '残り時間') => `<div class="tbox"><small>${label}</small><b id="timer"></b></div>`;
const header = (label, title) => `<div class="hd"><span>${esc(label)}</span><h1>${esc(title)}</h1></div>`;
const tok = (ch) => `<i class="tki">${mark(ch)}</i>`;

function table(focus, { conflicts = [], speaking = null } = {}) {
  const c = S.c, T = S.T;
  const bad = new Set(); conflicts.forEach((k) => k.people.forEach((p) => bad.add(`${p}-${k.time}`)));
  const practiceBlank = S.phase === 'practice';
  const rows = S.base.map((ch) => {
    const cells = [];
    for (let t = 0; t < c.nT; t++) {
      const txt = practiceBlank ? '' : (saidAt(ch, t) ? RS(T[ch][t].room) : '');
      const ng = bad.has(`${ch}-${t}`) && txt;
      const lm = S.lieMarks?.[ch] === t && txt ? ' lie' : '';
      cells.push(`<td class="${t === focus ? 'fc' : ''}${lm}" data-cell="${ch}-${t}">${ng ? `<span class="ng">${esc(txt)}</span>` : esc(txt)}</td>`);
    }
    const ex = S.exposed.includes(ch);
    const sk = !ex && S.stakeShown?.[ch] != null ? `<span class="mini-sk">秘 ${TIMES[S.stakeShown[ch]]}</span>` : '';
    return `<tr class="${speaking === ch ? 'now' : ''}"><th>${mark(ch, 18)} ${esc(SHORT(ch))}<small class="pn">${esc(nameOf(ch))}</small>${ex ? '<span class="mini-st">暴かれた</span>' : ''}${sk}</th>${cells.join('')}</tr>`;
  }).join('');
  return `<table class="t"><thead><tr><th>人物</th>${TIMES.slice(0, c.nT).map((t, i) => `<th class="${i === focus ? 'fc' : ''}">${t}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`;
}

// 図面：駒＝その時刻の証言。影＝誰かが「見た」と言う位置。赤い線＝食い違い。札＝公開された手がかり
// 読み方は三つ：駒＝証言の位置、赤い縁と線＝食い違い、番号札＝論点の番号（影と本人には同じ番号）
// pend: 練習の回で、駒と線を一つずつ見せるために最初は伏せておく
function plan(time, { tokens = true, conflicts = null, clues = null, pend = false, truth = false, place = null } = {}) {
  let html = `<div class="plan${pend ? ' hold' : ''}">${PLAN_SVG}`;
  if (!clues) html += `<div class="scene" style="${sceneStyle()}">現場</div>`;
  const pos = {}, ghostPos = {};
  const P = pend ? ' pend' : '';
  if (tokens && time != null) {
    const byRoom = {};
    const put = (r, x) => (byRoom[r] = byRoom[r] || []).push(x);
    const src = truth ? S.c.records : S.T;
    if (place) { for (const ch of S.base) if (place[ch]) put(place[ch], { ch }); }
    else for (const ch of S.base) { if (!truth && !saidAt(ch, time)) continue; const r = src[ch][time]?.room; if (r) put(r, { ch }); }
    const liar = (ch) => truth && time > 0 && saidAt(ch, time) && isLie(S.c, S.T, ch, time);
    const ks = (conflicts || []).filter((k) => k.time === time && k.people.every((x) => saidAt(x, time)));
    const bad = new Set(); ks.forEach((k) => k.people.forEach((p) => bad.add(p)));
    // 「見た」と言う相手が別の部屋にいる → 言った人の部屋に、相手の影を置く
    const ghostKey = (k) => { const [p, q] = k.people, a = S.T[p][time], b = S.T[q][time]; return a.room === b.room ? null : a.saw.includes(q) ? [q, a.room] : [p, b.room]; };
    for (const k of ks) { const g = ghostKey(k); if (g && !(byRoom[g[1]] || []).some((x) => x.ghost === `${g[0]}@${g[1]}`)) put(g[1], { ch: g[0], ghost: `${g[0]}@${g[1]}` }); }
    let toks = '';
    for (const [r, list] of Object.entries(byRoom)) {
      const [x, y, w] = PLAN_BOX[r];
      const perRow = Math.max(1, Math.floor((w - 40) / 96));
      const top0 = y < 280 ? 98 : 96;
      list.forEach((it, i) => {
        const col = r === 'hall' ? i : i % perRow, row = r === 'hall' ? 0 : Math.floor(i / perRow);
        const cx = r === 'hall' ? x + 140 + i * 168 : x + 60 + col * 96;
        const cy = r === 'hall' ? y + 40 : y + top0 + row * 96;
        const hc = r === 'hall' ? ' h' : '';
        const at = { x: cx, y: cy, room: r, col, row };
        if (it.ghost) { ghostPos[it.ghost] = at; toks += `<div class="tk ghost${hc}${P}" data-g="${it.ghost}" style="left:${cx}px;top:${cy - 30}px"><i class="tki">${mark(it.ch, 28)}</i></div>`; }
        else { pos[it.ch] = at; toks += `<div class="tk${hc}${place && S.acts[it.ch]?.done ? ' fin' : ''}${bad.has(it.ch) ? ' bad' : ''}${liar(it.ch) ? ' liar' : ''}${truth && it.ch === S.c.culprit && time === S.c.crime.time ? ' crime' : ''}${P}" data-ch="${it.ch}" style="left:${cx}px;top:${cy - 30}px"><i class="tki">${mark(it.ch, 28)}</i><b>${esc(SHORT(it.ch))}</b></div>`; }
      });
    }
    // 同じ部屋の食い違い：隣どうしなら駒の隙間に線と番号。離れていれば、駒の列の上を弧で結ぶ
    let lines = '', badges = '';
    const stack = {};
    const badge = (x, top, n, cls = '') => { if (n <= 4) badges += `<span class="kno onmap${cls}${P}" style="left:${x}px;top:${top}px">${n}</span>`; };
    const corner = (at, key, n) => { const j = stack[key] = (stack[key] || 0) + 1; badge(at.x + 22 + (j - 1) * 30, at.y - 50, n, ' sm'); };
    ks.forEach((k, i) => {
      const n = i + 1, [p, q] = k.people;
      const A = pos[p], B = pos[q];
      if (!A || !B) return;
      if (A.room === B.room) {
        const near = A.row === B.row && Math.abs(A.col - B.col) === 1;
        if (A.room === 'hall') {
          const bot = A.y + 34 + (Math.abs(A.col - B.col) - 1) * 26;
          lines += `<path d="M${A.x} ${A.y + 30} C ${A.x} ${bot + 34}, ${B.x} ${bot + 34}, ${B.x} ${B.y + 30}" class="ksame arc${P}"/>`;
          badge((A.x + B.x) / 2, bot + 8, n);
        } else if (near) { lines += `<line x1="${A.x}" y1="${A.y}" x2="${B.x}" y2="${B.y}" class="ksame${P}"/>`; badge((A.x + B.x) / 2, (A.y + B.y) / 2 - 17, n, ' gap'); }
        else {
          const top = Math.min(A.y, B.y) - 38, mx = (A.x + B.x) / 2;
          lines += `<path d="M${A.x} ${A.y - 30} C ${A.x} ${top - 40}, ${B.x} ${top - 40}, ${B.x} ${B.y - 30}" class="ksame arc${P}"/>`;
          badge(mx, top - 47, n);
        }
        return;
      }
      const g = ghostKey(k), G = ghostPos[`${g[0]}@${g[1]}`];
      if (G) corner(G, `g${g[0]}${g[1]}`, n);
      corner(pos[g[0]], g[0], n);
    });
    html += `<svg class="klines" width="1100" height="700" viewBox="0 0 1100 700">${lines}</svg>` + toks + badges;
  }
  if (clues) html += clueChips(clues);
  return html + '</div>';
}
// 図面を描き直すとき、同じ人の駒は消さずに新しい位置へ滑らせる（練習の答え合わせなど）
function morphPlan(html) {
  const cur = stage.querySelector('.plan'); if (!cur) return;
  const tmp = document.createElement('div'); tmp.innerHTML = html;
  const nx = tmp.firstElementChild;
  cur.querySelectorAll('.klines, .kno.onmap, .tk.ghost').forEach((e) => e.classList.add('gone'));
  cur.querySelectorAll('.tk[data-ch]').forEach((e) => {
    const to = nx.querySelector(`.tk[data-ch="${e.dataset.ch}"]`);
    e.classList.remove('bad');
    if (to) { e.style.left = to.style.left; e.style.top = to.style.top; ['liar', 'crime'].forEach((k) => e.classList.toggle(k, to.classList.contains(k))); }
  });
  setTimeout(() => { if (cur.isConnected) cur.innerHTML = nx.innerHTML; }, 1300);
}
// 手がかりの札：部屋の下端に並べる（廊下は右端に縦に）。全文はスマホの「証拠」で読む
const ICON = {
  item: '<path d="M4 9l7-6h8v8l-7 7z"/><circle cx="15" cy="7" r="1.6"/>',
  weapon: '<path d="M11 2l3 6-3 13-3-13z"/><path d="M6 8h10"/>',
  footprints: '<ellipse cx="7" cy="8" rx="3" ry="4.5"/><ellipse cx="15" cy="14" rx="3" ry="4.5"/>',
  secret: '<circle cx="11" cy="11" r="8"/><circle cx="11" cy="11" r="4"/>',
  smell: '<path d="M5 18c-2-3 2-5 0-8s2-5 0-8M11 18c-2-3 2-5 0-8s2-5 0-8M17 18c-2-3 2-5 0-8s2-5 0-8"/>',
  clock: '<circle cx="11" cy="11" r="8"/><path d="M11 6v5l4 2"/>',
  fixed: '<rect x="5" y="3" width="12" height="17"/><path d="M3 11h16"/>',
  odd: '<path d="M8 8a3 3 0 1 1 4 3c-1 .5-1 1.5-1 3"/><circle cx="11" cy="18" r=".8"/>',
};
const icon = (k) => `<svg class="ci" width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">${ICON[k] || ICON.odd}</svg>`;
function chipOf(cl) {
  const m = (id) => (id ? mark(id, 22) : '');
  switch (cl.kind) {
    case 'item': return [icon('item'), `${m(cl.owner)}<span>落とし物</span>`];
    case 'weapon': return [icon('weapon'), `<span>凶器 ${TIMES[cl.time] || ''}</span>`, 'w'];
    case 'footprints': return [icon('footprints'), `<span>${cl.range && cl.range[0] !== cl.range[1] ? `${cl.range[0]}〜${cl.range[1]}` : cl.count}人</span>`];
    case 'secret': return [icon('secret'), `${m(cl.owner)}${m(cl.partner)}<span>秘密</span>`, 's'];
    case 'smell': return [icon('smell'), `${m(cl.owner)}<span>匂い</span>`];
    case 'clock': return [icon('clock'), `<span>${(cl.text.match(/\d{1,2}:\d{2}/) || [''])[0]}で停止</span>`];
    case 'fixed': return [icon('fixed'), '<span>閂</span>'];
    case 'drag': return [icon('odd'), '<span>引きずり跡</span>'];
    default: return [icon('odd'), '<span>不審な点</span>'];
  }
}
function clueChips(list) {
  const byRoom = {};
  for (const cl of list) (byRoom[cl.room] = byRoom[cl.room] || []).push(cl);
  const cr = S.c.crime.room;
  if (!byRoom[cr]) byRoom[cr] = [];
  let out = '';
  for (const [r, cls] of Object.entries(byRoom)) {
    const [x, y, w, h] = PLAN_BOX[r];
    const chips = (r === cr ? ['<span class="chip scene2">現場</span>'] : [])
      .concat(cls.map((cl) => { const [ic, body, k] = chipOf(cl); return `<span class="chip ${k || ''}">${ic}${body}</span>`; }));
    if (!chips.length) continue;
    out += r === 'hall'
      ? `<div class="chips vcol" style="right:${1100 - x - w + 10}px;top:${y + 4}px">${chips.join('')}</div>`
      : `<div class="chips" style="left:${x + 14}px;bottom:${700 - y - h + 10}px;width:${w - 28}px">${chips.join('')}</div>`;
  }
  return out;
}
function routeOverlay() {
  const p = S.c.paths[S.c.culprit];
  const used = {};
  const pts = p.map((r) => { const [x, y, w, h] = PLAN_BOX[r]; const n = used[r] = (used[r] || 0) + 1; return [x + w / 2 + (n - 1) * 104, y + h / 2 + (n - 1) * 14]; });
  const line = `<svg class="route" width="1100" height="700"><polyline points="${pts.map((q) => q.join(',')).join(' ')}" fill="none" stroke="#c23a22" stroke-width="5" stroke-dasharray="12 8" stroke-linejoin="round"/></svg>`;
  const marks = pts.map(([x, y], t) => `<span class="rmk ${t === S.c.crime.time ? 'crime' : ''}" style="left:${x - 46}px;top:${y - 22}px;animation-delay:${0.6 + t * 1.2}s">${TIMES[t]}</span>`).join('');
  return `<div class="routebox">${line}${marks}<span class="rlab">${mark(S.c.culprit, 18)} ${esc(SHORT(S.c.culprit))}の本当の道筋</span></div>`;
}
const sceneStyle = () => S.c.crime.room === 'bedroom' ? 'left:636px;top:226px' : 'left:224px;top:14px';
function sheet(inner, cls = '') { return `<div class="sheet ${cls}">${inner}</div>`; }

// 行末の数文字は折り返さない（最後の行に「た」「体）」だけが残るのを防ぐ）
const tailKeep = (t) => { const k = /（[^（]*）$/.test(t) ? t.lastIndexOf('（') : Math.max(0, t.length - 5); return `${esc(t.slice(0, k))}<span class="nw">${esc(t.slice(k))}</span>`; };
function evidenceList(limit = 8) {
  const items = S.published.slice(-limit).map((x) => {
    const cl = clueOf(x.id);
    const tag = cl.kind === 'secret' ? '<span class="trace">秘密の痕跡</span>' : '';
    return `<li><b>${esc(ROOM(cl.room))}</b><span>${tailKeep(cl.text)}${tag}</span></li>`;
  }).join('');
  const more = S.published.length > limit ? `<li class="none">ほか、前に公開された手がかりが ${S.published.length - limit} 件</li>` : '';
  return `<ul class="ev ${S.published.length > 6 ? 'many' : ''}">${items || '<li class="none">まだ公開された手がかりはありません</li>'}${more}</ul>`;
}

const dlgBox = (ch, id) => `<div class="dlg"><img src="${portrait(ch)}" alt="${esc(FULL(ch))}の肖像"><div><b>${mark(ch, 24)} ${esc(FULL(ch))}<small>${esc(nameOf(ch))}</small></b><p id="${id}"></p></div></div>`;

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
        <div class="col"><small>スマホで読み取るか、下の番号を入れて参加</small><div class="code">${esc(S.code || '')}</div><small class="url">${esc(url)}</small></div>
      </div>
      ${sheet(`<h2>参加者</h2><ol class="plist">${list}</ol>
        <p class="note">人数：<b>${S.total}人</b>（足りない分はCPU）　テンポ：<b>${TEMPO_NAME[S.tempo]}</b></p>
        <p class="note">最初に参加した人が進行役です。進行役のスマホで始めます。</p>`, 'lobby-sheet')}
      ${sound.on ? '' : '<button class="tvbtn sound" id="snd">音を出す</button>'}
      ${phasebar('', '<span class="hint">テレビの N キーでも次へ進めます</span>')}
    </div>`;
  },
  meet() {
    const detCard = `<figure class="card det" data-ch="${DET}">
      <img src="${portrait(DET)}" alt="探偵の肖像">
      <figcaption><b>${mark(DET, 20)} ${esc(FULL(DET))}</b><small>探偵</small><span class="pl">${isCpu(DET) ? 'CPU' : esc(nameOf(DET))}</span>
        <p class="face">嵐で立ち往生し、遺体が見つかった直後に館へ着いた。容疑者ではない。</p></figcaption></figure>`;
    const cards = S.c.cast.map((ch) => `<figure class="card" data-ch="${ch}">
      <img src="${portrait(ch)}" alt="${esc(FULL(ch))}の肖像">
      <figcaption><b>${mark(ch, 20)} ${esc(FULL(ch))}</b><small>${esc(ROLE(ch))}</small><span class="pl">${isCpu(ch) ? 'CPU' : esc(nameOf(ch))}</span>
        <dl class="pb"><dt>持ち物</dt><dd>${esc(CHARACTERS[ch].item)}</dd><dt>残す痕跡</dt><dd>${esc(CHARACTERS[ch].trace)}</dd></dl>
        ${(S.gameNo || 1) > 1 ? `<p class="face">${esc(PUBLIC[ch]?.face || '')}</p>` : ''}</figcaption></figure>`).join('');
    return `<div class="bp">${header('今夜の顔ぶれ', '顔合わせ')}
      <div class="cards n${members().length}">${cards}${detCard}</div>
      <div class="dlg meetd n${S.c.cast.length}" id="meetDlg" hidden></div>
      ${phasebar('事件発生', '<span class="hint">誰が何を持っているかは、スマホの「証拠」タブの人物帳でいつでも見られます</span>')}</div>`;
  },
  // 遊び方：核の一行と三つの手順だけ。細かい仕組みは、その場面が初めて来たときに説明札で教える
  // 読み上げのあと：探偵が問い詰める組を選ぶ
  pick() {
    const ks = findConflicts(cc()).filter((k) => k.time === S.cur);
    const items = ks.map((k, i) => `<li><span class="no">${i + 1}</span>${esc(SHORT(k.people[0]))}と${esc(SHORT(k.people[1]))}<small>${esc(RS(S.T[k.people[0]][S.cur].room))}／${esc(RS(S.T[k.people[1]][S.cur].room))}</small></li>`).join('');
    return `<div class="bp mapview">${header(`${TIMES[S.cur]} の食い違い`, '探偵の番')}
      ${plan(S.cur, { conflicts: ks })}
      ${sheet(`<h2>どの組を問い詰めるか</h2><p class="pk">探偵の ${mark(DET, 22)} ${esc(pname(DET))}さんが、スマホで対決させる組を選んでいます（二つまで）。</p><ol class="pkl">${items}</ol>`, 'side mapside')}
      ${phasebar(TIMES[S.cur], timerBox())}</div>`;
  },
  // 推理披露：探偵が名指し → 理由を語る → 名指しされた人の反論
  deduce() {
    const n = S.deduce?.named;
    const face = (ch, lab) => `<figure class="dface"><img src="${portrait(ch)}" alt=""><figcaption><small>${lab}</small><b>${mark(ch, 26)} ${esc(FULL(ch))}</b><span>${esc(pname(ch))}${isCpu(ch) ? '' : 'さん'}</span></figcaption></figure>`;
    const body = S.sub === 'name'
      ? `<div class="ded"><div class="dfaces">${face(DET, '探偵')}</div><p class="dline">探偵が、犯人だと思う一人を選んでいます。</p></div>`
      : `<div class="ded"><div class="dfaces">${face(DET, '探偵')}<span class="dmid">${S.sub === 'talk' ? '犯人は' : '反論'}</span>${face(n, S.sub === 'talk' ? '名指し' : '名指しされた人')}</div>
         <p class="dline">${S.sub === 'talk' ? `探偵が推理を語ります。なぜ${esc(SHORT(n))}なのか。` : `${esc(SHORT(n))}が反論します。ほかの人も、聞いて考えてください。`}</p></div>`;
    return `<div class="bp">${header('推理披露', S.sub === 'rebut' ? '反論' : '探偵の推理')}${body}${phasebar('評決の前', timerBox())}</div>`;
  },
  rules() {
    const steps = [
      ['探偵と容疑者', 'くじで一人が探偵。残りは館にいた容疑者で、犯人はその中に一人'],
      ['証言', '容疑者は時刻ごとに「どこにいて、誰を見たか」を書く。嘘は一人一回だけ。犯人は犯行の時刻に、ほかの人は秘密の時刻に嘘をつく'],
      ['捜査と追及', '全員で部屋を調べる。探偵は問い詰める組を選び、2周目から「この人は、この時刻に嘘をついた」と突き付けられる'],
      ['評決', '探偵が推理を披露し、名指しされた人が反論する。最後に全員一票で犯人を決める'],
    ];
    return `<div class="bp">${header('遊び方', '今夜のきまり')}
      <p class="core">嘘は一人一回。<b>犯行の時刻に嘘をついた者</b>を見抜く。</p>
      <ol class="rules">${steps.map(([h, t], i) => `<li><span class="no">${i + 1}</span><div><b>${esc(h)}</b><p>${esc(t)}</p></div></li>`).join('')}</ol>
      <p class="rules-more">細かいきまりは、その場面が初めて来たときに、画面の左下で説明します。</p>
      ${sheet(`<h2>勝ち負け</h2>
        <p>犯人が逮捕されれば、探偵と無実の人の勝ち。逃げ切れば犯人の勝ち。</p>
        <p><b>完勝</b>：無実の人は、秘密を守り切ること。探偵は、犯人の嘘を突き付けで当てること。犯人は、無実の人が逮捕されること。</p>
        <p class="pair"><span class="st keep">秘密を守った</span>秘密の時刻の嘘を見破られなかった</p>
        <p class="pair"><span class="st exp">秘密が崩れた</span>突き付けで嘘を見破られた</p>
        <p class="foot">スマホの画面は、見せても証明になりません。</p>`, 'side rulesheet')}
      ${phasebar('事件発生', '<span class="hint">進行役のスマホで次へ</span>')}</div>`;
  },
  discover() {
    const f = S.gogaiV.finderId;
    return `<div class="dark discW"><img class="discbg" src="img/scene-${S.c.crime.room}.jpg" alt="">
      <div class="disc"><img src="${portrait(f)}" alt="${esc(FULL(f))}の肖像"><div><small>第一発見者</small><b>${mark(f, 28)} ${esc(FULL(f))}<span>${esc(nameOf(f))}</span></b><p id="discText"></p></div></div></div>`;
  },
  gogai() {
    const g = gogai(S.c, S.gogaiV);
    const sus = S.c.cast.map((ch) => `<li>${mark(ch, 22)}<b>${esc(SHORT(ch))}</b><small>${esc(ROLE(ch))}</small></li>`).join('');
    return `<div class="news">
      <div class="nhead"><div class="v brand">白鷺日報</div><div class="v date">十一月四日　朝</div></div>
      <div class="nhl"><div class="v big">${esc(g.headline[0])}</div><div class="v big inv">${esc(g.headline[1])}</div></div>
      <div class="nsub"><div class="v">${vnum(g.sub[0])}</div><div class="v lo">${vnum(g.sub[1])}</div></div>
      <div class="v nbody">${[g.body[0], g.body[1] + WILL_RUMOR, g.body[2]].map((b) => `<p>　${vnum(b)}</p>`).join('')}</div>
      <figure class="nfig"><img src="img/mansion.jpg" alt="嵐の夜の白鷺館"><figcaption>${esc(g.caption)}</figcaption></figure>
      <div class="nfoot"><div class="v vlab">容疑者</div><ul>${sus}</ul></div>
      <div class="nnarr" id="gnarr"><p id="gtext"></p></div>
    </div>`;
  },
  practice() {
    const pend = !!S.c.practice && !S.sub && !S.practiceSolved;
    const q = S.pq, one = DIF().oneLie && q && ['trace', 'pquiz', 'pqdone'].includes(S.sub);
    const side = !one ? '' : sheet(`<h2>練習の痕跡</h2><p class="ptrace">${esc(q.trace)}</p>
      ${S.sub === 'trace' ? '' : `<h2 class="mt">練習の突き付け</h2><p class="pqq">21:00 に嘘をついたのは、どちらか。${S.sub === 'pquiz' ? `<small>スマホで選ぶ　${Object.keys(q.ans).length}／${S.c.cast.length}人</small>` : ''}</p>
      <div class="pqv">${[q.a, q.b].map((p) => { const n = S.c.cast.filter((x) => q.ans[x] === p).length;
        return `<div class="pqc ${S.sub === 'pqdone' && p === q.liar ? 'hit' : ''}"><img src="${portrait(p)}" alt=""><b>${mark(p, 20)} ${esc(SHORT(p))}</b>${S.sub === 'pqdone' ? `<small>${n}票</small>` : ''}${p === q.liar && S.sub === 'pqdone' ? '<span class="pqs">嘘</span>' : ''}</div>`; }).join('')}</div>
`}`, 'side mapside tall');
    return `<div class="bp mapview">${header('練習の回', '21:00 の証言')}
      ${plan(0, { conflicts: findConflicts(cc()), pend })}${side}
      <div class="dlg" id="pdlg" hidden></div>
      <div class="dlg narr low"><p id="narr"></p></div>
      ${phasebar('練習', '<span class="hint">進行役のスマホで次へ</span>')}</div>`;
  },
  clock() {
    const t = S.cur;
    return `<div class="bp">${header(curLabel(), '時計')}
      <div class="clockL"><small>時刻が進みました</small><b>${TIMES[t]}</b><p class="house" id="houseLine"></p>${unlockNote(t)}</div>
      ${clockSvg((t - 1) * 15, t * 15)}
      ${phasebar(TIMES[t], `<span class="hint">証言の順：${order().map(SHORT).join('　')}</span>`)}</div>`;
  },
  testimony() {
    const speaking = S.sub === 'speak';
    if (!speaking) {
      const hs = S.c.cast.filter((x) => !isCpu(x));
      const n = hs.filter((x) => S.got[x]).length;
      const st = S.c.cast.map((x) => `<li class="${S.got[x] ? 'ok' : ''}">${mark(x, 20)} ${esc(SHORT(x))}<small>${S.got[x] ? '済' : '入力中'}</small></li>`).join('');
      return `<div class="bp mapview">${header(`${TIMES[S.cur]} の証言`, '白鷺館　当主殺害事件')}
        ${plan(S.cur, { conflicts: findConflicts(cc()) })}
        ${sheet(`<h2>入力の進み</h2><ul class="done">${st}</ul>`, 'side mapside')}
        <div class="dlg wait"><p>容疑者が、スマホで ${TIMES[S.cur]} の証言を書いています${hs.length ? `（${n}／${hs.length}人）` : ''}。そろったら、順番に読み上げます。探偵は、このあいだに部屋を調べられます。</p></div>
        ${phasebar(TIMES[S.cur], timerBox('締め切りまで'))}</div>`;
    }
    const ch = order()[S.turn];
    return `<div class="bp mapview">${header(`${TIMES[S.cur]} の証言`, '白鷺館　当主殺害事件')}
      <div class="turn"><small>証言中</small><b>${mark(ch, 30)} ${esc(SHORT(ch))}<span>${esc(nameOf(ch))}</span></b></div>
      ${plan(S.cur, { conflicts: findConflicts(cc()) })}
      ${speaking ? dlgBox(ch, 'dlgText') : `<div class="dlg wait"><p>${esc(SHORT(ch))}が、スマホで ${TIMES[S.cur]} の証言を書いています。</p></div>`}
      ${phasebar(TIMES[S.cur], speaking ? '' : timerBox('申告まで'))}</div>`;
  },
  check() {
    const ks = findConflicts(cc()).filter((k) => k.time <= S.cur);
    const n = ks.filter((k) => k.time === S.cur).length;
    return `<div class="bp mapview">${header(`${TIMES[S.cur]} の証言が出そろった`, n ? `食い違い ${n} 件` : '食い違いなし')}
      ${plan(S.cur, { conflicts: findConflicts(cc()) })}
      <div class="dlg narr low"><p id="checkNarr"></p></div>
      ${phasebar(TIMES[S.cur])}</div>`;
  },
  investigate() {
    const done = S.c.cast.map((ch) => `<li class="${S.acts[ch]?.done ? 'ok' : ''}">${mark(ch, 20)} ${esc(SHORT(ch))}<small>${S.acts[ch]?.done ? '済' : '捜査中'}</small></li>`).join('');
    const place = {}, inq = [];
    for (const ch of S.c.cast) { const a = S.acts[ch]; if (!a || !a.kind) continue; if (a.kind === 'inquire') inq.push(ch); else place[ch] = a.room; }
    return `<div class="bp mapview">${header(`${TIMES[S.cur]} の捜査`, '部屋を調べる・記録を照会する')}
      ${plan(0, { place, clues: S.published.map((x) => clueOf(x.id)).filter(Boolean) })}
      ${sheet(`<h2>捜査の進み</h2><ul class="done">${done}</ul>${inq.length ? `<p class="foot">記録を照会：${inq.map((x) => `${mark(x, 16)} ${esc(SHORT(x))}`).join('　')}</p>` : ''}`, 'side mapside')}
      ${phasebar(TIMES[S.cur], timerBox())}</div>`;
  },
  findings() {
    const rows = S.c.cast.map((ch) => {
      const a = S.acts[ch] || {};
      const what = a.kind === 'search' || a.kind === 'conceal' ? `${ROOM(a.room)}を調べた` : a.kind === 'inquire' ? '記録を照会した' : '何もしなかった';
      const pl = a.pub || [];
      const pubs = pl.slice(0, 3).map((id) => { const cl = clueOf(id); return `<li>${cl.kind === 'secret' ? '<span class="trace">秘密の痕跡</span>' : ''}${esc(cl.text)}</li>`; }).join('') + (pl.length > 3 ? `<li>ほか ${pl.length - 3} 件</li>` : '');
      return `<div class="fr pending" data-ch="${ch}"><img src="${portrait(ch)}" alt=""><div><b>${mark(ch, 20)} ${esc(SHORT(ch))}<small>${esc(nameOf(ch))}</small><em>${esc(what)}</em></b>
        ${pubs ? `<ul>${pubs}</ul>` : `<p class="none">${a.claim === 'keep' ? '「見つけたが、今は言えない」' : a.claim === 'none' ? '「何も見つからなかった」' : '公開した手がかりはない'}</p>`}</div></div>`;
    }).join('');
    return `<div class="bp">${header(`${TIMES[S.cur]} の捜査の結果`, '捜査の報告')}
      <div class="finds rep n${S.c.cast.length}">${rows}</div>
      <div class="dlg rep" id="repDlg"></div>
      <div class="evcard" id="evCard"></div>
      ${phasebar(TIMES[S.cur], '<span class="hint">進行役のスマホで次へ（報告を飛ばせます）</span>')}</div>`;
  },
  event() {
    const e = midEvent(S.c);
    return `<div class="full"><img src="img/${EVENT_IMG[e.id]}.jpg" alt="${esc(e.name)}">
      <div class="vt"><p class="vlab">途中の出来事</p><h1 id="evOut"></h1><p id="evBack" hidden></p></div></div>`;
  },
  tsuikyu() {
    if (S.sub === 'confront' || S.sub === 'confront-done') return confrontView();
    if (S.sub === 'interro') return interroView();
    if ((S.duels || []).length && S.duelIdx < S.duels.length) return duelView();
    const ks = findConflicts(cc()).filter((k) => k.time <= S.cur);
    let kn = 0;
    const pts = S.points.map((p) => p.k ? `<li><span class="kno">${++kn}</span>${esc(p.text)}</li>` : `<li><span class="kno dot"></span>${esc(p.text)}</li>`).join('') || `<li class="none">${TIMES[S.cur]} の証言に、目立った食い違いはない。</li>`;
    if (DIF().oneLie) return `<div class="bp mapview">${header(`${TIMES[S.cur]} の追及`, '嘘の表')}
      ${plan(S.cur, { conflicts: ks, clues: S.published.map((x) => clueOf(x.id)).filter(Boolean) })}
      ${sheet(lieTable(S.cur), 'side mapside tall')}
      <div class="dlg cpu" id="cpuLine" hidden></div>
      ${phasebar(TIMES[S.cur], readyHint() + timerBox())}</div>`;
    return `<div class="bp">${header(`${TIMES[S.cur]} の追及`, (S.duels || []).length ? 'まとめ' : '追及')}
      ${plan(S.cur, { conflicts: ks, clues: S.published.map((x) => clueOf(x.id)).filter(Boolean) })}
      ${sheet(`<h2>論点</h2><ol class="pts">${pts}</ol><h2 class="mt">推理の問い</h2>${board()}`, 'side mapside tall')}
      <div class="dlg cpu" id="cpuLine" hidden></div>
      ${phasebar(TIMES[S.cur], readyHint() + timerBox())}</div>`;
  },
  discuss() {
    // 夜全体を一枚の図面で。時刻は進行役のスマホで切り替える（つまみに食い違いの数）
    const ks = findConflicts(cc()), t = S.dt ?? 1;
    const tabs = TIMES.slice(0, S.c.nT).map((tm, i) => { const n = ks.filter((k) => k.time === i).length;
      return `<li class="${i === t ? 'on' : ''}"><b>${tm}</b>${n ? `<small>食い違い ${n}</small>` : '<small>なし</small>'}</li>`; }).join('');
    let kn = 0;
    const pts = makePoints(t).map((p) => p.k ? `<li><span class="kno">${++kn}</span>${esc(p.text)}</li>` : `<li><span class="kno dot"></span>${esc(p.text)}</li>`).join('')
      || `<li class="none">${TIMES[t]} の証言に、目立った食い違いはない。</li>`;
    return `<div class="bp mapview">${header('評決の前に', '最後の話し合い')}
      <ol class="ttabs">${tabs}</ol>
      ${plan(t, { conflicts: ks, clues: S.published.map((x) => clueOf(x.id)).filter(Boolean) })}
      ${sheet(DIF().oneLie ? lieTable(S.c.nT - 1) : `<h2>${TIMES[t]} の論点</h2><ol class="pts">${pts}</ol><h2 class="mt">推理の問い</h2>${board()}`, 'side mapside tall')}

      ${phasebar('評決', readyHint() + timerBox())}</div>`;
  },
  // 決選投票の前：票の並んだ人だけを出し、弁明を聞く
  runoff() {
    const cs = (S.runoff || []).map((ch) => `<li><img src="${portrait(ch)}" alt="${esc(FULL(ch))}の肖像"><b>${mark(ch, 26)} ${esc(SHORT(ch))}</b><small>${esc(nameOf(ch))}</small><span class="n">${vnum(String(S.firstTally?.[ch] || 0))}票</span></li>`).join('');
    return `<div class="bp">${header('票が並んだ', '決選投票')}
      <ul class="runoff">${cs}</ul>
      <p class="runoff-note">一人ずつ、弁明を聞いてください。このあと、この${(S.runoff || []).length}人の中から一人を選び直します。もう一度並べば、逮捕はありません。</p>
      ${phasebar('評決', readyHint() + timerBox())}</div>`;
  },
  vote() {
    return `<div class="full"><img src="img/scene-verdict.jpg" alt="扉へ向かう足跡">
      <div class="vt"><h1>犯人は、この中に</h1><p>手元のスマホで、犯人だと思う一人を選んでください。</p><p class="cnt">投票　${vnum(String(Object.keys(S.votes).length))}人　${vnum(String(S.c.cast.length))}人中</p></div>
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
        <div class="ctext"><small>真相</small><h2>${mark(ch, 34)} ${esc(FULL(ch))}</h2><p id="confText"></p><p class="trk" id="trickText"></p></div></div>
    </div>`;
  },
  // 遺言書（短く）：犯人の行を大きく、残りは小さくまとめる
  will() {
    const w = will(S.c);
    const cul = w.items.find((it) => it.culprit);
    const rest = w.items.filter((it) => !it.culprit && S.c.cast.includes(it.who)).map((it) => `<li><b>${mark(it.who, 16)} ${esc(SHORT(it.who))}</b><span>${esc(it.text)}</span></li>`).join('');
    return `<div class="full"><img src="img/scene-will.jpg" alt="封を切る手元">
      <div class="will"><small>隠された遺言書</small><h1>${esc(w.heading).replace('（', '<br><small class="sub">（')}${w.heading.includes('（') ? '</small>' : ''}</h1>
        <p class="intro">${esc(w.intro)}</p>
        <div class="culw"><img src="img/p-genichiro.jpg" alt="鷹宮源一郎の肖像"><div><small>当主の声　${esc(SHORT(cul.who))}へ</small><p id="willText"></p></div></div>
        <div class="willrest" id="willRest"><ul class="restw">${rest}</ul><p class="epi">${esc(w.epilogue)}</p></div></div></div>`;
  },
  // 守り切った秘密だけを明かす（暴かれた秘密は、追及のときに本人が語っている）
  secrets() {
    const rows = keptSecrets().map((ch) => {
      const sec = S.c.secrets[ch];
      return `<li><img src="${portrait(ch)}" alt=""><div><b>${mark(ch, 20)} ${esc(SHORT(ch))}<small>${esc(SECRETS.find((x) => x.id === sec.id).name)}</small>${stampOf(ch)}</b><p>${esc(revealText(ch))}</p></div></li>`;
    }).join('');
    return `<div class="bp">${header('最後まで暴かれなかった秘密', '秘密の行方')}
      <ul class="secrets">${rows}</ul>
      ${phasebar('評決', '<span class="hint">進行役のスマホで次へ</span>')}</div>`;
  },
  // 答え合わせ：本当の行動表（嘘のマスに印）と、犯人の道筋、推理の筋の三行
  answer() {
    const c = S.c, ct = c.crime.time;
    const head = `<tr><th>人物</th>${TIMES.slice(0, c.nT).map((t) => `<th>${t}</th>`).join('')}</tr>`;
    const rows = S.base.map((ch) => {
      const cells = [];
      for (let t = 0; t < c.nT; t++) {
        const said = saidAt(ch, t) || t === 0 ? S.T[ch][t] : null;
        const lie = said && isLie(c, S.T, ch, t);
        const sec = c.secrets[ch] && c.secrets[ch].time === t;
        const tag = !lie ? '' : ch === c.culprit && t === ct ? '<em class="k">犯行</em>' : sec ? '<em class="s">秘密</em>' : ch === c.culprit ? '<em class="k">工作</em>' : '<em>嘘</em>';
        cells.push(`<td class="a t${t} ${lie ? 'lie' : ''}"><b>${esc(RS(c.paths[ch][t]))}</b>${lie ? `<s>${esc(RS(said.room))}</s>` : ''}${tag}</td>`);
      }
      return `<tr class="${ch === c.culprit ? 'cul' : ''}"><th>${mark(ch, 18)} ${esc(SHORT(ch))}${ch === c.culprit ? '<small>犯人</small>' : ''}</th>${cells.join('')}</tr>`;
    }).join('');
    const lines = reasoning(c, S.published).map((l, i) => `<li style="animation-delay:${0.4 + i * 2.2}s">${esc(l)}</li>`).join('');
    return `<div class="bp">${header('この夜、本当に起きたこと', '答え合わせ')}
      <div class="ansplan play">${plan(1, { conflicts: findConflicts(cc()) })}<div class="anst" id="anst"><b>${TIMES[1]}</b><span>証言</span></div></div>
      ${sheet(`<h2>本当の行動表</h2><table class="t ans">${head}${rows}</table><p class="anote">太字が本当の居場所。消し線は、そのとき証言した部屋。</p>`, 'side ansheet')}
      <div class="whybox wait"><h2>推理の筋</h2><ol class="why">${lines}</ol></div>
      ${phasebar('評決', '<span class="hint">進行役のスマホで次へ</span>')}</div>`;
  },
  // 続報：号外と同じ紙面で、四日の夕刊
  sequel() {
    const g = sequel(S.c, S.judge, S.exposed);
    const rows = S.c.cast.map((ch) => `<li>${mark(ch, 22)}<b>${esc(SHORT(ch))}</b><small>${ch === S.judge.arrested ? '逮捕' : S.exposed.includes(ch) ? '醜聞' : esc(ROLE(ch))}</small></li>`).join('');
    return `<div class="news">
      <div class="nhead"><div class="v brand">白鷺日報</div><div class="v date">十一月四日　夕刊　続報</div></div>
      <div class="nhl"><div class="v big">${esc(g.headline[0])}</div><div class="v big inv">${esc(g.headline[1])}</div></div>
      <div class="nsub"><div class="v">${vnum(g.sub[0])}</div><div class="v lo">${vnum(g.sub[1])}</div></div>
      <div class="v nbody">${g.body.map((b) => `<p>　${vnum(b)}</p>`).join('')}</div>
      <figure class="nfig"><img src="img/scene-unsolved.jpg" alt="嵐の明けた白鷺館"><figcaption>${esc(g.caption)}</figcaption></figure>
      <div class="nfoot"><div class="v vlab">関係者</div><ul>${rows}</ul></div>
      <div class="nnarr" id="gnarr"><p id="gtext"></p></div>
    </div>`;
  },
  result() {
    const j = S.judge;
    const rows = members().map((ch) => {
      const r = j.result[ch];
      if (ch === DET) {
        const nm = nameOf(ch);
        return `<tr class="det ${r.win ? 'win' : ''}"><th><span class="who"><img src="${portrait(ch)}" alt="">${mark(ch, 20)} ${esc(SHORT(ch))}<small class="pn">${isCpu(ch) ? 'CPU' : esc(nm)}</small></span></th>
          <td>${SIDE_NAME[r.side]}</td><td class="wl">${r.tier === 'perfect' ? '<b class="pf">完勝</b>' : r.win ? '勝ち' : '負け'}</td><td>${r.hitCulprit ? '<span class="st keep">犯人の嘘を見破った</span>' : ''}</td><td class="wins">${isCpu(ch) ? '' : `${S.wins[nm] || 0}勝${S.perfect?.[nm] ? `<small>（完勝${S.perfect[nm]}）</small>` : ''}`}</td></tr>`;
      }
      const sname = S.c.secrets[ch] ? `<small class="sn">${esc(SECRETS.find((x) => x.id === S.c.secrets[ch].id).name)}</small>` : '';
      const stamp = stampOf(ch) + sname;
      const nm = nameOf(ch);
      return `<tr class="${r.win ? 'win' : ''}"><th><span class="who"><img src="${portrait(ch)}" alt="">${mark(ch, 20)} ${esc(SHORT(ch))}<small class="pn">${isCpu(ch) ? 'CPU' : esc(nm)}</small></span></th>
        <td>${SIDE_NAME[r.side]}</td><td class="wl">${r.tier === 'perfect' ? '<b class="pf">完勝</b>' : r.win ? '勝ち' : '負け'}</td><td>${stamp}</td><td class="wins">${isCpu(ch) ? '' : `${S.wins[nm] || 0}勝${S.perfect?.[nm] ? `<small>（完勝${S.perfect[nm]}）</small>` : ''}`}</td></tr>`;
    }).join('');
    const head = j.solved ? `${esc(FULL(S.c.culprit))}は逮捕された。探偵側の勝ち。` : j.arrested ? `逮捕されたのは無実の${esc(SHORT(j.arrested))}。犯人の逃げ切り。` : '票が並び、逮捕なし。犯人の逃げ切り。';
    return `<div class="bp">${header('最終結果', head)}
      ${sheet(`<table class="t resT"><thead><tr><th>人物</th><th>役</th><th>結果</th><th>秘密</th><th>通算</th></tr></thead><tbody>${rows}</tbody></table>`, `result n${members().length}`)}
      ${phasebar('評決', '<span class="hint">進行役のスマホで「もう一度」</span>')}</div>`;
  },
};

// 突き付けの見せ場
function lieConfrontView() {
  const f = S.conf, by = f.by, p = f.person, done = S.sub === 'confront-done', sh = done ? 'show' : '';
  return `<div class="cf">
    <div class="cf-by"><img src="${portrait(by)}" alt=""><div><small>突き付けた者</small><b>${mark(by, 22)} ${esc(SHORT(by))}<span>${esc(nameOf(by))}</span></b><p id="cfCall">${done ? CONFRONT.call : ''}</p></div></div>
    <div class="cf-trace ${sh}" id="cfTrace"><small>指名</small><p>${esc(CONFRONT.claim.replace('{who}', SHORT(p)).replace('{time}', TIMES[f.time]))}</p></div>
    <div class="cf-target"><img src="${portrait(p)}" alt="${esc(FULL(p))}の肖像"><b>${mark(p, 30)} ${esc(FULL(p))}</b><small>${esc(nameOf(p))}</small></div>
    <div class="cf-line ${sh}" id="cfLine"><small>${TIMES[f.time]} の証言</small><p id="cfQuote">${done ? esc(`「${f.quote}」`) : ''}</p></div>
    ${f.hit ? `<div class="cf-stamp ${sh}" id="cfStamp"><span>嘘</span><small>${TIMES[f.time]}</small></div>
      <div class="cf-reject cf-hit ${sh}" id="cfExpose"><b>${esc(CONFRONT.hit.replace('{who}', SHORT(p)).replace('{time}', TIMES[f.time]))}</b><p>${esc(CONFRONT.hitSub)}</p></div>`
      : `<div class="cf-reject ${sh}" id="cfReject"><b>${esc(CONFRONT.rejected)}</b><p>${esc(CONFRONT.rejectedSub.replace('{who}', SHORT(p)).replace('{time}', TIMES[f.time]))}</p><p class="stake">${esc(CONFRONT.missOne.replace('{by}', SHORT(by)))}</p></div>`}
  </div>`;
}
function confrontView() {
  if (DIF().oneLie) return lieConfrontView();
  const f = S.conf, by = f.by, p = f.person, cl = clueOf(f.clueId);
  const done = S.sub === 'confront-done';
  const who = f.who && f.who.length ? f.who : [p];
  const exl = who.map((q) => `<div class="exl ${done ? 'show' : ''}"><img src="${portrait(q)}" alt="${esc(FULL(q))}の肖像"><div><b>${mark(q, 26)} ${esc(FULL(q))}<small>${esc(nameOf(q))}</small></b><p id="ex-${q}">${done ? esc(EXPOSE_LINES[f.secret]?.[q] || '') : ''}</p></div></div>`).join('');
  const sh = done ? 'show' : '';
  return `<div class="cf">
    <div class="cf-by"><img src="${portrait(by)}" alt=""><div><small>突き付けた者</small><b>${mark(by, 22)} ${esc(SHORT(by))}<span>${esc(nameOf(by))}</span></b><p id="cfCall">${done ? CONFRONT.call : ''}</p></div></div>
    <div class="cf-trace ${sh}" id="cfTrace"><small>秘密の痕跡　${esc(ROOM(cl.room))}</small><p>${esc(cl.text)}</p></div>
    <div class="cf-target"><img src="${portrait(p)}" alt="${esc(FULL(p))}の肖像"><b>${mark(p, 30)} ${esc(FULL(p))}</b><small>${esc(nameOf(p))}</small></div>
    <div class="cf-line ${sh}" id="cfLine"><small>${TIMES[f.time]} の証言</small><p id="cfQuote">${done ? esc(`「${f.quote || testimonyLine(S.c, p, f.time, S.T)}」`) : ''}</p></div>
    ${f.hit ? `<div class="cf-stamp ${sh}" id="cfStamp"><span>醜聞</span><small>${esc(SECRETS.find((x) => x.id === f.secret)?.name || '')}</small></div>
      <div class="cf-expose ${sh}" id="cfExpose">${exl}</div>`
      : f.honest ? `<div class="cf-reject ${sh}" id="cfReject"><b>${esc(CONFRONT.honest.replace('{who}', SHORT(p)))}</b><p>${esc(CONFRONT.honestSub.replace('{who}', SHORT(p)))}</p></div>`
      : `<div class="cf-reject ${sh}" id="cfReject"><b>${esc(CONFRONT.rejected)}</b><p>${esc(CONFRONT.rejectedSub.replace('{who}', SHORT(p)).replace('{time}', TIMES[f.time]))}</p>${f.stake != null ? `<p class="stake">${esc(CONFRONT.stake.replace('{by}', SHORT(by)).replace('{time}', TIMES[f.stake]))}</p>` : ''}</div>`}
  </div>`;
}

// 尋問の対面：問う人と答える人の肖像、問い、判の答え
function interroView() {
  const a = S.ask;
  const face = (ch, role, x) => `<div class="iface" style="left:${x}px"><span>${role}</span><img src="${portrait(ch)}" alt="${esc(FULL(ch))}の肖像"><b>${mark(ch, 26)} ${esc(FULL(ch))}</b><small>${esc(nameOf(ch))}</small></div>`;
  const ans = a.answer === 'yes' ? 'はい' : a.answer === 'no' ? 'いいえ' : a.answer === 'none' ? '無言' : '';
  return `<div class="bp">${header(`${TIMES[S.cur]} の追及`, '尋問')}
    ${face(a.by, '問う', 56)}${face(a.person, '答える', 1534)}
    <div class="iq"><div class="qbox"><span>問</span><p id="askText">${a.answer != null ? esc(a.text) : ''}</p></div>
      <div class="ans"><span>答</span><div class="istamp ${a.answer != null ? 'show' : ''}" id="askStamp"><span>${ans}</span></div></div>
      <p class="ansline" id="askAns"></p></div>
    ${phasebar(TIMES[S.cur], `<span class="hint">答えは${esc(SHORT(a.person))}のスマホで選びます。嘘をついても構いません</span>`)}</div>`;
}

const AFTER = {
  lobby() {
    const q = stage.querySelector('#qr');
    if (q && window.QRCode) new window.QRCode(q, { text: phoneUrl(), width: 260, height: 260, colorDark: '#17324d', colorLight: '#ece7dc' });
    const b = stage.querySelector('#snd'); if (b) b.onclick = () => { sound.unlock(); sound.bgm('kaimaku'); sound.setRain(true); redraw(true); };
    sound.bgm('kaimaku');
  },
  async meet() {
    sound.bgm('kaimaku');
    const my = seq;
    await wait(1200);
    const dlg = stage.querySelector('#meetDlg'); if (!dlg) return;
    dlg.hidden = false;
    // 2回目以降：一人ずつの台本読みはせず、顔ぶれと表の顔を一枚で見せる（読みたい人はスマホの台本で自由に）
    if ((S.gameNo || 1) > 1) {
      stage.querySelector('.cards')?.classList.add('brief');
      dlg.classList.add('brief');
      dlg.innerHTML = `<div><b>今夜の顔ぶれ</b><p id="introText" class="ask"></p></div>`;
      const el = dlg.querySelector('#introText');
      if (el) await sound.say(el, '役が入れ替わりました。顔ぶれと表の顔を確かめてください。台本を読みたい人は、スマホからどうぞ。', '語り');
      return;
    }
    stage.querySelector('.cards')?.classList.add('intro');
    for (const ch of S.c.cast) {
      if (my !== seq) return;
      stage.querySelectorAll('.card.now').forEach((x) => x.classList.remove('now'));
      stage.querySelector(`.card[data-ch="${ch}"]`)?.classList.add('now');
      const P0 = PUBLIC[ch] || {};
      const rel = P0.rel ? (S.c.cast.includes(P0.rel.to) ? P0.rel.text : P0.rel.alt) : '';
      dlg.innerHTML = `<img src="${portrait(ch)}" alt=""><div><b>${mark(ch, 24)} ${esc(FULL(ch))}<small>${isCpu(ch) ? 'CPU' : esc(nameOf(ch))}</small></b>
        <ul class="prof"><li><span>表の顔</span>${esc(P0.face || '')}</li><li><span>間柄</span>${esc(rel)}</li><li><span>噂</span>${esc(P0.rumor || '')}</li></ul>
        <p id="introText" class="ask"></p></div>`;
      const el = dlg.querySelector('#introText');
      S.introNow = ch; S.introAck = null; pushAll();
      if (isCpu(ch)) { if (el) await sound.say(el, P0.script || INTRO[ch], SHORT(ch)); await wait(800); }
      else {
        if (el) el.textContent = `${nameOf(ch)}さん、スマホに出た台本を、声に出して読んでください。`;
        // 本人が「読み終えた」を押すか、25秒たったら次へ
        const t0 = Date.now();
        while (my === seq && S.introAck !== ch && Date.now() - t0 < 25000) await wait(300);
        await wait(600);
      }
    }
    S.introNow = null; pushAll();
    if (my !== seq) return;
    stage.querySelectorAll('.card.now').forEach((x) => x.classList.remove('now'));
    stage.querySelector('.cards')?.classList.remove('intro');
    dlg.hidden = true;
  },
  async gogai() {
    sound.bgm('kaimaku');
    const my = seq, g = gogai(S.c, S.gogaiV);
    await wait(1000);
    const el = stage.querySelector('#gtext'); if (!el) return;
    await sound.say(el, `号外。${g.headline.join('')}。${g.sub[0]}。`, '語り', { speed: 60 });
    if (my !== seq) return;
    await wait(1800);
    stage.querySelector('#gnarr')?.classList.add('gone');
  },
  practice() { sound.bgm('shougen'); },
  // 周ごとに表情を変える：犯行の時刻の周は雷と雨音だけ、ほかは証言の曲
  clock() {
    sound.se('furiko-loop', 0.7); setTimeout(() => sound.se('hari'), 1200);
    const my = seq, line = HOUSE_LINES[S.cur]?.[S.house[S.cur] || 0] || '';
    setTimeout(() => { const el = stage.querySelector('#houseLine'); if (el && my === seq) sound.say(el, line, '語り', { speed: 50 }); }, 2600);
    if (S.cur === (S.stormT ?? S.c.crime.time)) { sound.stopBgm(600); sound.setRain(true); setTimeout(() => sound.se('kaminari', 0.9), 1800); }
    else sound.bgm('shougen');
  },
  testimony() {
    if (S.cur !== (S.stormT ?? S.c.crime.time)) sound.bgm('shougen');
    const n = stage.querySelectorAll('.plan .klines line, .plan .klines path, .plan .tk.ghost').length;
    if (lastK.t === S.cur && n > lastK.n) sound.se('akaenpitsu', 0.7);
    lastK = { t: S.cur, n };
  },
  investigate() { sound.bgm('shougen'); },
  findings() { runFindings(seq); },
  check() {
    const my = seq, pts = makePoints(S.cur).filter((p) => !p.text.includes('一人だった'));
    const first = pts[0] ? pts[0].text : `${TIMES[S.cur]} の証言に、食い違いはない。`;
    setTimeout(async () => {
      const el = stage.querySelector('#checkNarr'); if (!el || my !== seq) return;
      await sound.say(el, `${first}　次は捜査。${TIMES[S.cur]} までに残った手がかりを探す。`, '語り', { speed: 45 });
    }, 1400);
  },
  tsuikyu() {
    if (S.sub) return;
    sound.bgm('hyouketsu'); if (S.cpuLine) showCpuLine();
    const d = (S.duels || [])[S.duelIdx];
    const el = stage.querySelector('#duelAsk');
    if (d && el) {
      const [a1, a2] = duelAsk(d, S.cur);
      if (S.duelSaid === S.duelIdx) { el.textContent = `${a1}${a2}`; return; }
      S.duelSaid = S.duelIdx; save();
      if (S.duelIdx === 0) sound.se('hanko', 0.7);
      sound.say(el, `${a1}${a2}`, '語り');
    }
  },
  discuss() { sound.bgm('hyouketsu'); },
  vote() { sound.bgm('hyouketsu'); },
  async answer() {
    sound.se('kami-mekuru', 0.8);
    const my = seq, ks = findConflicts(cc());
    const lab = (t, w) => { const el = stage.querySelector('#anst'); if (el) el.innerHTML = `<b>${TIMES[t]}</b><span class="${w === '本当' ? 'tr' : ''}">${w}</span>`; };
    const box = () => stage.querySelector('.ansplan');
    // 本当の行動表も、時刻ごとに一列ずつ明かす
    stage.querySelectorAll('.ans td.a:not(.t0)').forEach((e) => e.classList.add('hid'));
    await wait(1600);
    for (let t = 1; t < S.c.nT; t++) {
      if (my !== seq) return;
      if (t > 1) { const b = box(); const cur = b?.querySelector('.plan'); if (cur) cur.outerHTML = plan(t, { conflicts: ks }); lab(t, '証言'); await wait(1800); }
      if (my !== seq) return;
      morphPlan(plan(t, { truth: true })); lab(t, '本当');
      setTimeout(() => stage.querySelectorAll(`.ans td.t${t}`).forEach((e) => e.classList.remove('hid')), 900);
      if (S.c.cast.some((ch) => saidAt(ch, t) && isLie(S.c, S.T, ch, t))) sound.se('akaenpitsu', 0.7);
      await wait(t === S.c.crime.time ? 3600 : 2600);
    }
    if (my !== seq) return;
    const b = box(); if (b) { b.classList.remove('play'); b.innerHTML = `${plan(null, { tokens: false })}${routeOverlay()}`; }
    stage.querySelectorAll('.ans td.hid').forEach((e) => e.classList.remove('hid'));
    stage.querySelector('.whybox')?.classList.remove('wait');
  },
  async sequel() {
    const my = seq, g = sequel(S.c, S.judge, S.exposed);
    sound.se('fuutou');
    await wait(1200);
    const el = stage.querySelector('#gtext'); if (!el || my !== seq) return;
    await sound.say(el, `続報。${g.headline.join('、')}。${g.sub[0]}。`, '語り', { speed: 60 });
  },
  async will() {
    sound.se('fuutou');
    const my = seq, w = will(S.c), cul = w.items.find((it) => it.culprit);
    await wait(1800); if (my !== seq) return;
    const el = stage.querySelector('#willText'); if (el) await sound.say(el, cul.text, '源一郎', { speed: 55 });
    if (my !== seq) return;
    await wait(1000);
    stage.querySelector('#willRest')?.classList.add('show');
  },
  result() { sound.bgm('shinsou'); },
};

function clockSvg(m0, m1) {
  const cx = 1260, cy = 500, R = 330; let s = '';
  for (let i = 0; i < 60; i++) {
    const a = (i * 6 - 90) * Math.PI / 180, r1 = R - (i % 5 === 0 ? 26 : 12);
    s += `<line x1="${cx + R * Math.cos(a)}" y1="${cy + R * Math.sin(a)}" x2="${cx + r1 * Math.cos(a)}" y2="${cy + r1 * Math.sin(a)}" stroke="#eef2f5" stroke-width="${i % 5 === 0 ? 3 : 1.2}"/>`;
  }
  ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'].forEach((n, i) => {
    const a = (i * 30 - 90) * Math.PI / 180, r = R - 72;
    s += `<text x="${cx + r * Math.cos(a)}" y="${cy + r * Math.sin(a) + 14}" text-anchor="middle" class="num">${n}</text>`;
  });
  const h = (m) => 270 + m / 2, mm = (m) => m * 6;
  return `<svg class="clock" width="1920" height="962" viewBox="0 0 1920 962" aria-hidden="true">
    <circle cx="${cx}" cy="${cy}" r="${R + 18}" fill="#0f2438" stroke="#eef2f5" stroke-width="2"/>${s}
    <line class="hand" x1="${cx}" y1="${cy}" x2="${cx}" y2="${cy - 180}" stroke="#eef2f5" stroke-width="10" stroke-linecap="round" style="transform-origin:${cx}px ${cy}px;--from:${h(m0)}deg;--to:${h(m1)}deg"/>
    <line class="hand" x1="${cx}" y1="${cy}" x2="${cx}" y2="${cy - 220}" stroke="#eef2f5" stroke-width="5" stroke-linecap="round" style="transform-origin:${cx}px ${cy}px;--from:${mm(m0)}deg;--to:${mm(m1)}deg"/>
    <circle cx="${cx}" cy="${cy}" r="12" fill="#eef2f5"/></svg>`;
}

function phoneUrl() {
  const u = new URL('phone.html', location.href);
  u.search = ''; u.searchParams.set('c', S.code || '');
  if (isLocal()) u.searchParams.set('local', '1');
  return u.href;
}

boot();
