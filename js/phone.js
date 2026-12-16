// 探偵遊戯 スマホ
// テレビから届く公開の情報（P）と、自分だけの情報（V）で画面を組み立て、操作をテレビへ送る。
import { createNet } from './net.js';
import { esc, SHORT, FULL, ROLE, ROOM, portrait, mark, MINI, ALL_ROOMS, SEARCH_ROOMS, DIFF_NAME, SIDE_NAME, TIMES, fmtSec, DET } from './common.js';
import { CHARACTERS } from './engine/data.js';
import { PUBLIC } from './engine/texts.js';

const SOLO = window.TY_SOLO || null;
const app = document.getElementById('app');
const hostbar = document.getElementById('hostbar');
const params = new URLSearchParams(location.search);
let net, P = null, V = {}, joined = false, skew = 0;
const ui = { tab: 'game', row: null, rowFor: '', act: 'search', room: null, person: null, time: null, pub: {}, pubFor: '', vote: null, clue: null, to: null, mode: null, qk: 'room', qt: null, qr: null, qw: null };
const send = (a) => net && net.send(a);

/* ================= 参加 ================= */
async function boot() {
  app.innerHTML = '<p class="mu pad">接続しています</p>';
  net = await createNet();
  net.onPub((p) => { P = p ? fixPub(p) : p; if (p) skew = Date.now() - (p.now || Date.now()); render(); });
  net.onPriv((v) => { V = fixPriv(v || {}); render(); });
  if (SOLO) { await waitFor(() => SOLO.code); return join(SOLO.code, SOLO.name); }
  let saved = {}; try { saved = JSON.parse(localStorage.getItem('ty-join') || '{}'); } catch (e) { }
  const code = (params.get('c') || '').toUpperCase();
  if (code && saved.name && saved.code === code) return join(code, saved.name);
  joinForm(code, saved.name || '');
}
// Firebase は空の配列を保存しないので、届いたときに補う
const arr = (x) => (Array.isArray(x) ? x : x && typeof x === 'object' ? Object.values(x) : []);
function fixPub(p) {
  p.runoff = arr(p.runoff); p.stakes = p.stakes || {}; p.lieMarks = p.lieMarks || {}; p.pickList = arr(p.pickList);
  if (p.phase !== 'meet' && typeof ui !== 'undefined') ui.introDone = false;
  p.published = arr(p.published); p.cast = arr(p.cast); p.names = arr(p.names); p.order = arr(p.order); p.points = arr(p.points); p.exposed = arr(p.exposed);
  p.summary = arr(p.summary).map((x) => ({ time: x.time, lines: arr(x.lines) }));
  p.table = arr(p.table).map((r) => ({ id: r.id, rows: arr(r.rows).map((x) => ({ room: x.room || '', saw: arr(x.saw) })) }));
  return p;
}
function fixPriv(v) {
  if (v.draftLie) v.draftLie = { room: v.draftLie.room, saw: arr(v.draftLie.saw) };
  if (v.defaultRows) v.defaultRows = arr(v.defaultRows).map((r) => ({ room: r.room, saw: arr(r.saw) }));
  if (v.sheet) {
    v.sheet.rows = arr(v.sheet.rows).map((r) => ({ ...r, saw: arr(r.saw), passed: arr(r.passed), watched: arr(r.watched) }));
    v.sheet.cautions = arr(v.sheet.cautions).map((k) => ({ ...k, seenBy: arr(k.seenBy), example: { room: k.example?.room || '', saw: arr(k.example?.saw) } }));
  }
  if (v.path) v.path = arr(v.path);
  if (v.act) { v.act.found = arr(v.act.found); v.act.pub = arr(v.act.pub); }
  if (v.trueRow) v.trueRow.saw = arr(v.trueRow.saw);
  v.slots = arr(v.slots).map((x) => ({ ...x, found: arr(x.found), sawNames: arr(x.sawNames) }));
  v.traces = arr(v.traces); v.ownClues = arr(v.ownClues); v.voteOpts = arr(v.voteOpts); v.forgeOpts = arr(v.forgeOpts);
  if (v.act && v.act.kind === 'inquire') v.act.sawNames = arr(v.act.sawNames);
  if (v.show) {
    v.show.path = arr(v.show.path);
    v.show.sheet.rows = arr(v.show.sheet.rows).map((r) => ({ ...r, saw: arr(r.saw), passed: arr(r.passed), watched: arr(r.watched) }));
    v.show.sheet.cautions = arr(v.show.sheet.cautions).map((k) => ({ ...k, seenBy: arr(k.seenBy), example: { room: k.example?.room || '', saw: arr(k.example?.saw) } }));
  }
  return v;
}
const waitFor = (f) => new Promise((r) => { const t = setInterval(() => { if (f()) { clearInterval(t); r(); } }, 100); });

function joinForm(code, name, err = '') {
  app.innerHTML = `<main class="pad join">
    <p class="kick">探偵遊戯　其ノ一</p><h1 class="ttl">白鷺館事件</h1>
    <form id="jf" novalidate>
      <label><span>部屋の番号</span><input name="code" maxlength="4" autocapitalize="characters" autocomplete="off" value="${esc(code)}"></label>
      <label><span>あなたの名前（8文字まで）</span><input name="name" maxlength="8" autocomplete="nickname" value="${esc(name)}"></label>
      <p class="err">${esc(err)}</p>
      <button class="go" type="submit">参加する</button>
    </form>
    <p class="mu small">一度抜けても、同じ名前で入り直せば同じ席に戻れます。</p></main>`;
  document.getElementById('jf').onsubmit = (e) => {
    e.preventDefault();
    const f = e.target; const c = f.code.value.trim().toUpperCase(), n = f.name.value.trim().slice(0, 8);
    if (c.length !== 4 || !n) { joinForm(c, n, '番号（4文字）と名前を入れてください。'); return; }
    join(c, n);
  };
}

async function join(code, name) {
  app.innerHTML = '<p class="mu pad">参加しています</p>';
  const r = await net.join(code, name);
  if (!r.ok) { joinForm(code, name, r.err); return; }
  joined = true;
  try { localStorage.setItem('ty-join', JSON.stringify({ code, name })); } catch (e) { }
  render();
}

/* ================= 共通の部品 ================= */
const left = () => P && P.deadline ? P.deadline - (Date.now() - skew) : null;
const isHost = () => P && net && P.host === net.uid;
const cast = () => (P && P.cast) || [];
const me = () => V.ch;

function topbar() {
  if (!V.seated) return '';
  const need = needsMe();
  const tab = (k, l) => `<button class="tab ${ui.tab === k ? 'on' : ''}" data-tab="${k}">${l}${k === 'game' && need && ui.tab !== 'game' ? '<i class="dot" aria-label="あなたの番"></i>' : ''}</button>`;
  return `<header class="seat">
    <img src="${portrait(V.ch)}" alt="">
    <div><b>${mark(V.ch, 18)} ${esc(FULL(V.ch))}</b><small>${esc(ROLE(V.ch))}</small></div>
  </header>
  <nav class="tabs">${V.det ? `${tab('game', '進行')}${tab('role', '探偵の手帳')}${tab('ev', '証拠')}` : `${tab('game', '進行')}${tab('role', '役と秘密')}${tab('rec', '本当の記録')}${tab('ev', '証拠')}`}</nav>
  ${!V.det && (ui.tab === 'role' || ui.tab === 'rec') ? `<button class="showsw" id="showSw">人に見せる用に切り替える</button>` : ''}`;
}
// 自分の操作を待っている画面か（ほかのタブを見ているときに印を出す）
const needsMe = () => P && V.det ? !!(V.canSearch && ['testimony', 'pick', 'investigate'].includes(P.phase)) || (P.phase === 'pick') || (P.phase === 'deduce' && P.sub !== 'rebut') || (P.phase === 'vote' && !V.vote) || (P.phase === 'practice' && P.pq && !P.pq.liar && !V.pqMine) : P && ((P.phase === 'practice' && P.pq && !P.pq.liar && !V.pqMine) || (P.phase === 'meet' && P.introNow === me() && !ui.introDone) || !!V.trickChoice || (P.phase === 'testimony' && V.myTurn && !V.sent) || (P.phase === 'investigate' && !(V.act && V.act.done)) || (P.phase === 'vote' && !V.vote) || !!V.asked);
const timer = () => P && P.deadline ? `<span class="tm" id="tm">残り ${fmtSec(left())}</span>` : '';
const head = (title, right = '') => `<div class="ph"><h2>${esc(title)}</h2>${right || timer()}</div>`;
const look = (msg) => `<div class="look"><p>${msg}</p></div>`;

// 犯人の工作を選ぶ（顔合わせから練習のあいだ）。選ばなければ一つ目になる
function trickChooser() {
  if (!V.trickChoice) return '';
  const os = V.trickChoice.map((o, i) => `<li><b>${esc(o.name)}</b><p>${esc(o.you)}</p><p class="small">${esc(o.hint)}</p>
    <button class="go ghostb" data-trick="${esc(o.key)}">この工作にする</button></li>`).join('');
  return `<section class="box trickbox"><p class="kick">あなたの工作を選ぶ</p>
    <p class="small">21:15 の証言が始まるまでに一つ選んでください。選ばなければ、一つ目になります。誰にも見られないように。</p>
    <ol class="tricks">${os}</ol></section>`;
}
// 見せる用：犯人・共犯は無実の人と同じ表示に。無実の人は本物のまま（見た目は同じ）
const showing = () => ui.show && Date.now() < ui.show;
function roleCard() {
  const fake = showing() && V.show;
  const side = fake ? 'innocent' : V.side, sec = V.secret;
  const trick = !fake && V.trick && !V.trickChoice ? `<section class="box trickbox"><p class="kick">あなたの工作</p><p>${esc(V.trick.you)}</p><p class="small">${esc(V.trick.hint)}</p></section>` : '';
  const pnote = V.practiceNote ? `<section class="box"><p class="kick">21:00 の小さな嘘</p><p class="small">${esc(V.practiceNote)}</p></section>` : '';
  return `${fake ? '' : trickChooser()}<section class="role ${side}">
    <p class="kick">あなたの役</p>
    <h3>${SIDE_NAME[side]}</h3>
    <p>${esc(fake ? V.show.roleText : V.roleText)}</p>
  </section>${trick}${pnote}
  <section class="box"><p class="kick">当主との因縁</p><p>${esc(V.tie || '')}</p>
    <p class="mu small">全員に、こうした因縁があります。話し合いで匂わせても、隠しても構いません。</p></section>
  ${V.decoy ? `<p class="warnbox">あなたの嘘の時刻は、犯行があったと思われる時刻と重なります。犯人と同じ時刻に嘘をつくので、疑われやすい立場です。痕跡が見つかれば疑いは晴れます。</p>` : ''}
  ${sec ? `<section class="secret ${V.exposed ? 'exp' : ''}">
    <p class="kick">あなたの秘密${V.exposed ? '<span class="st exp">秘密が崩れた</span>' : ''}</p>
    <h3>${esc(sec.name)}</h3>
    <p class="when">${esc(sec.time)}　${esc(sec.room)}${sec.partner ? `　相手：${esc(sec.partner)}` : ''}</p>
    <p>${esc(sec.story)}</p>
    <div class="how"><p class="kick">嘘のつき方の例</p><p>${esc(sec.cover)}</p>
      ${sec.seen && sec.seen.length ? `<p class="small">その時刻、${esc(sec.seen.join('・'))}が同じ部屋であなたを見ています（何をしていたかまでは見られていません）。部屋を偽ると、その人の証言と食い違います。${V.oneLie ? '' : '押し切るか、本当のことを言うかはあなた次第です。'}</p>` : '<p class="small">その時刻にあなたを見た人は、ほかにいません。</p>'}</div>
    <p class="mu small">${V.oneLie ? `嘘は一人一回。${esc(sec.time)} があなたの嘘の時刻です。${esc(sec.room)}には、この秘密の痕跡が時刻付きで残っています。突き付けで嘘を見破られなければ「秘密を守った」（完勝の条件）。` : `${esc(sec.room)}には、この秘密の痕跡が残っています。${esc(sec.time)} に嘘をつき通し、突き付けで崩されなければ「秘密を守った」（完勝の条件）。暴かれるか、その時刻に本当のことを話すと「秘密が崩れた」になります。`}</p>
  </section>` : `<section class="box"><p class="kick">あなたの秘密</p><p>今夜のあなたに、事件とは別の秘密はありません。</p></section>`}
  ${V.willLine ? `<section class="box"><p class="kick">遺言書にあった、あなたへの一行</p><p class="say">${esc(V.willLine)}</p></section>` : ''}`;
}

// 本当の記録：小さな図面に、扉と廊下を通る道筋。時刻ごとに見た人とすれ違った人の顔
const HALL_Y = 106;
const DOOR_X = { study: 81, bedroom: 183, greenhouse: 255, dining: 90, billiard: 183, kitchen: 258 };
const SPOT = { study: [50, 52], bedroom: [150, 52], greenhouse: [292, 52], dining: [52, 176], billiard: [196, 176], kitchen: [300, 176] };
const NAME_ID = () => Object.fromEntries(cast().map((x) => [SHORT(x.id), x.id]));
const face = (nm, size = 34) => { const id = NAME_ID()[nm]; return id ? `<span class="face"><img src="${portrait(id)}" alt="" style="width:${size}px;height:${Math.round(size * 4 / 3)}px"><small>${esc(nm)}</small></span>` : `<span class="face"><small>${esc(nm)}</small></span>`; };

function routeMap(path, secT) {
  const pos = path.map((r, i) => {
    if (r !== 'hall') return SPOT[r];
    const near = [path[i - 1], path[i + 1]].filter((x) => x && x !== 'hall').map((x) => DOOR_X[x]);
    return [near.length ? near.reduce((a, b) => a + b, 0) / near.length : 171, HALL_Y];
  });
  // 同じ部屋に二度いたときは、印を少しずらす
  const used = {};
  const mk = pos.map(([x, y], i) => { const k = path[i]; const n = used[k] = (used[k] || 0) + 1; return [x + (n - 1) * 24, y]; });
  let segs = '';
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i], b = path[i + 1]; if (a === b) continue;
    const y = HALL_Y - 6 + i * 4;
    const pts = [mk[i]];
    if (a !== 'hall') pts.push([DOOR_X[a], mk[i][1] < HALL_Y ? 84 : 128], [DOOR_X[a], y]); else pts.push([mk[i][0], y]);
    if (b !== 'hall') pts.push([DOOR_X[b], y], [DOOR_X[b], mk[i + 1][1] < HALL_Y ? 84 : 128]); else pts.push([mk[i + 1][0], y]);
    pts.push(mk[i + 1]);
    segs += `<polyline points="${pts.map((p) => p.join(',')).join(' ')}" fill="none" stroke="#ece7dc" stroke-width="2" stroke-linejoin="round" ${i + 1 === secT || i === secT ? 'stroke-dasharray="5 4"' : ''}/>`;
  }
  const rooms = ALL_ROOMS.map((r) => { const [x, y, w, h] = MINI[r]; return `<div class="mr ${path.includes(r) ? 'v' : ''}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"><span>${ROOM(r)}</span></div>`; }).join('');
  const doors = Object.entries(DOOR_X).map(([r, x]) => `<i class="door" style="left:${x - 9}px;top:${MINI[r][1] < 84 ? 82 : 124}px"></i>`).join('');
  const marks = mk.map(([x, y], i) => `<span class="mm ${i === secT ? 'sec' : ''}" style="left:${x - 12}px;top:${y - 12}px">${i + 1}</span>`).join('');
  return `<div class="mini">${rooms}${doors}<svg width="342" height="220" class="ml">${segs}</svg>${marks}</div>`;
}

function recordTab() {
  const fake = showing() && V.show;
  const s = fake ? V.show.sheet : V.sheet; if (!s) return '';
  const secT = V.secret ? TIMES.indexOf(V.secret.time) : -1;
  const rows = s.rows.map((r, i) => `<li class="${i === secT ? 'sec' : ''}">
    <i class="no">${i + 1}</i>
    <div class="rw"><p><b>${esc(r.time)}</b>　<span class="rm">${esc(r.room)}</span>${i === secT ? '<span class="tag">秘密の時刻</span>' : ''}</p>
      <div class="faces">${r.saw.length ? r.saw.map((n) => face(n)).join('') : '<span class="mu small">誰にも会っていない（一人）</span>'}</div>
      ${r.passed.length ? `<p class="small pass">次の時刻へ移るとき、廊下で ${r.passed.map((n) => face(n, 24)).join('')} とすれ違った</p>` : ''}
      ${r.watched.length ? `<p class="small pass">廊下にいる間に、${r.watched.map((n) => face(n, 24)).join('')} が通っていった</p>` : ''}</div></li>`).join('');
  const cau = s.cautions.map((k) => `<li><b>${esc(k.time)}</b> のあなたを見たのは ${k.seenBy.length ? `<b>${esc(k.seenBy.join('・'))}</b>。この人と言うことがずれると、矛盾が出ます` : '誰もいません'}。<br><span class="mu">嘘の例：「${esc(k.example.room)}・${k.example.saw.length ? esc(k.example.saw.join('・')) + 'と一緒' : '一人だった'}」</span></li>`).join('');
  return `<main class="pad">
    <div class="ph"><h2>本当の記録</h2><span class="tm">人に見せないように</span></div>
    ${routeMap((fake ? V.show.path : V.path) || [], secT)}
    <ol class="recrows">${rows}</ol>
    ${cau ? `<section class="clue"><b>嘘をつくときの手がかり</b><ul>${cau}</ul></section>` : ''}
    <p class="mu small">すれ違った人は、証言の判定には使いません。話の材料にしてください。</p>
  </main>`;
}

function hostControls() {
  if (!isHost() || !P) { hostbar.innerHTML = ''; return; }
  const ph = P.phase;
  let b = '';
  if (ph === 'lobby') b = '';
  else if (ph === 'result') b = '<button data-h="again">もう一度遊ぶ</button>';
  else if (['truth', 'answer', 'will', 'secrets', 'sequel', 'rules', 'discover', 'meet', 'gogai', 'practice', 'check', 'findings', 'event', 'clock'].includes(ph) || (ph === 'reveal' && P.sub === 'done') || (ph === 'tsuikyu' && P.sub === 'confront-done')) b = '<button data-h="next">次へ</button>';
  else if (P.deadline && ((ph === 'tsuikyu' && !P.sub) || ['discuss', 'runoff', 'vote'].includes(ph))) b = '<button data-h="extend" class="ghost">30秒延長</button>';
  else if (P.deadline) b = '<button data-h="extend" class="ghost">30秒延長</button><button data-h="skip">先へ進める</button>';
  // 最後の話し合い：テレビの図面の時刻を切り替える
  const tsel = ph === 'discuss' && P.nT ? `<div class="hts"><small>テレビの図面</small>${TIMES.slice(0, P.nT).map((tm, i) => `<button data-h="time" data-t="${i}" class="${i === P.dt ? 'on' : 'ghost'}">${tm}</button>`).join('')}</div>` : '';
  hostbar.innerHTML = b || tsel ? `${tsel}<div class="hb"><small>進行役</small>${b}</div>` : '';
  hostbar.querySelectorAll('[data-h]').forEach((el) => el.onclick = () => send({ k: 'host', cmd: el.dataset.h, ...(el.dataset.t != null ? { t: +el.dataset.t } : {}) }));
}

/* ================= 画面 ================= */
let prevNeed = false;
function render() {
  if (!joined) return;
  const nd = !!(V.seated && needsMe()); if (nd && !prevNeed) ui.tab = 'game'; prevNeed = nd;
  if (P && ui.lastPh !== `${P.phase}-${P.cur}-${P.sub}`) { ui.lastPh = `${P.phase}-${P.cur}-${P.sub}`; ui.mode = null; }
  hostControls();
  if (!P) { app.innerHTML = look('テレビとの接続を待っています。<br>テレビの画面を開き直すと、続きから始まります。'); return; }
  const f = SCREENS[P.phase] || (() => look('テレビを見てください。'));
  let body;
  if (P.phase === 'lobby' || !V.seated) body = f();
  else if (V.det) body = topbar() + (ui.tab === 'role' ? `<main class="pad">${detRoleCard()}</main>` : ui.tab === 'ev' ? evidenceTab() : nowBar() + (DSCREENS[P.phase] || f)());
  else if (ui.tab === 'role') body = topbar() + `<main class="pad">${roleCard()}</main>`;
  else if (ui.tab === 'rec') body = topbar() + recordTab();
  else if (ui.tab === 'ev') body = topbar() + evidenceTab();
  else body = topbar() + nowBar() + (['testimony', 'check'].includes(P.phase) ? concealBox() : '') + (V.exposed ? `<p class="banner">${V.oneLie ? 'あなたの嘘は見破られた。' : 'あなたの秘密は暴かれた。'}<b>秘密が崩れた</b></p>` : '') + (V.plantedPub ? `<p class="banner">公開された「${esc(V.plantedPub)}」は、あなたのものではありません。あなたはその時刻、現場にいなかった。誰かが置いた偽物です。</p>` : '') + (V.trickChoice && P.phase !== 'meet' ? `<main class="pad">${trickChooser()}</main>` : '') + f();
  const y = window.scrollY;
  app.innerHTML = body;
  bind();
  if (ui.keepScroll) window.scrollTo(0, y);
}
const T = (i) => TIMES[i] || '';

// いまやること：その場面で自分がすることを一行で
function nowLine() {
  const ph = P.phase, sub = P.sub;
  if (V.det) {
    if (ph === 'meet') return '自己紹介を聞く。あなたは探偵（容疑者ではない）';
    if (ph === 'testimony') return V.canSearch ? '証言を待つあいだに、部屋を一つ調べる' : '読み上げを聞き、食い違いを探す';
    if (ph === 'pick') return '対決させる組を選ぶ（二つまで）';
    if (ph === 'investigate') return V.canSearch ? `部屋を調べるか、記録を照会する（この周あと${V.slotsLeft}回）` : '容疑者の捜査を待つ';
    if (ph === 'tsuikyu') return P.duel ? 'あなたが判定役。どちらを信じるか言う' : V.canConfront ? '問い詰める。嘘の時刻が分かったら突き付ける' : '問い詰める。済んだら「終えてよい」';
    if (ph === 'discuss') return '容疑者に話を聞き、推理を組み立てる';
    if (ph === 'deduce') return sub === 'name' ? '犯人だと思う一人を名指しする' : sub === 'talk' ? '推理を語る。語り終えたら押す' : '名指しした人の反論を聞く';
    if (ph === 'vote') return V.vote ? '開票を待つ' : '犯人だと思う一人に投票する（全員一票）';
  }
  if (V.trickChoice) return '工作を一つ選ぶ（誰にも見られないように）';
  switch (ph) {
    case 'meet': return P.introNow === me() && !ui.introDone ? '台本を声に出して読み、「読み終えた」を押す' : '自己紹介を聞く。自分の役と秘密は、人に見られないように読む';
    case 'answer': return 'テレビで、本当の行動と推理の筋を確かめる';
    case 'sequel': return 'テレビで、翌朝の新聞を見る';
    case 'rules': return 'テレビで今夜のきまりを確かめる';
    case 'discover': case 'gogai': case 'event': case 'reveal': case 'truth': case 'will': case 'secrets': return 'テレビを見る';
    case 'practice': return P.pq ? (P.pq.liar ? 'テレビで答えを確かめる' : '嘘をついたのはどちらか、スマホで選ぶ（練習）') : 'テレビで、矛盾の見つけ方を覚える';
    case 'clock': return 'テレビの時計を見る。次は全員同時に証言を書く';
    case 'testimony': return V.myTurn && !V.sent ? (V.oneLie ? (V.lieIdx === P.cur ? 'あなたが嘘をつく時刻。本当とは違う部屋を選んで送る' : 'この時刻は本当のことを言う。確かめて送る') : 'この時刻にいた部屋と、見た人を選んで送る（全員同時。嘘でもよい）') : V.myTurn ? 'ほかの人が送るのを待つ' : '読み上げを聞き、ほかの人の話と食い違うところを探す';
    case 'check': return 'テレビの図面で、赤い線（食い違い）を確かめる';
    case 'investigate': {
      const a = V.act;
      if (a && a.done) return 'ほかの人の捜査が終わるのを待つ';
      if (a && a.kind === 'search') return '見つけたものを公開するか伏せるか決めて、報告する';
      return V.oneLie ? '部屋を一つ調べる（記録の照会も一回だけできる）' : '部屋を一つ調べるか、記録を照会する';
    }
    case 'findings': return 'みんなの報告を聞く。はったりかもしれない';
    case 'tsuikyu': if (P.duel) return P.duel.who.includes(me()) ? '対決の当事者。顔を上げて説明する' : P.duel.judge === me() ? '判定役。どちらを信じるか言う' : 'テレビの対決を聞き、問い詰める。済んだら「次の論点へ」';
      if (!sub && V.oneLie) return V.canConfront ? '論点について話す。嘘をついた人と時刻が分かったら突き付ける。話し尽きたら「終えてよい」' : '論点について話す。話し尽きたら「終えてよい」';
      return sub ? 'テレビを見る' : (P.secrets ? '論点について話す。嘘をついていそうな痕跡の持ち主に突き付ける。話し尽きたら「終えてよい」' : '論点について話す。話し尽きたら「終えてよい」');
    case 'discuss': return '犯人は誰か話し合う。話し尽きたら「終えてよい」';
    case 'runoff': return '票の並んだ人の弁明を聞く';
    case 'vote': return V.vote ? '開票を待つ' : '犯人だと思う一人に投票する';
    case 'result': return '結果を確かめる。もう一度遊ぶときは進行役が押す';
    default: return '';
  }
}
const nowBar = () => { const t = nowLine(); return t ? `<p class="nowbar"><span>いまやること</span>${esc(t)}</p>` : ''; };
/* ---------- わかったこと・証拠 ---------- */
function summaryBox(onlyLast = false) {
  const list = onlyLast ? P.summary.slice(-1) : P.summary;
  if (!list.length) return '';
  return `<section class="sumbox"><p class="kick">わかったこと</p>${list.map((x) => `<div class="sline"><b>${esc(x.time)}</b><ul>${x.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul></div>`).join('')}</section>`;
}
function evidenceTab() {
  const cards = P.published.filter((x) => x.img).map((x) => `<figure class="ecard"><img src="img/${x.img}.jpg" alt=""><figcaption><small>${esc(ROOM(x.room))}</small>${esc(x.text)}</figcaption></figure>`).join('');
  const rest = P.published.filter((x) => !x.img).map((x) => `<li><b>${esc(ROOM(x.room))}</b>${esc(x.text)}${x.kind === 'secret' ? '<span class="tag">秘密の痕跡</span>' : ''}</li>`).join('');
  return `<main class="pad"><div class="ph"><h2>証拠</h2><span class="tm">公開されたものだけ</span></div>
    ${summaryBox()}
    ${cards ? `<div class="ecards">${cards}</div>` : ''}
    <section class="box"><p class="kick">そのほかの手がかり</p><ul class="ev">${rest || '<li class="mu">まだない</li>'}</ul></section>
    ${personBook()}</main>`;
}

// 人物帳：持ち物と、残す痕跡（落とし物・匂い・秘密の痕跡には名前が出る。凶器には出ない）
// 表の顔・間柄・噂（顔合わせで皆が聞いたこと）
function pubLines(id) {
  const P0 = PUBLIC[id]; if (!P0) return '';
  const rel = P0.rel ? (cast().some((x) => x.id === P0.rel.to) ? P0.rel.text : P0.rel.alt) : '';
  return `<p><span>表の顔</span>${esc(P0.face)}</p><p><span>間柄</span>${esc(rel)}</p><p><span>噂</span>${esc(P0.rumor)}</p>`;
}
function personBook() {
  const rows = cast().map((x) => { const C = CHARACTERS[x.id]; return `<li><img src="${portrait(x.id)}" alt=""><div><b>${mark(x.id, 14)} ${esc(SHORT(x.id))}<small>${esc(ROLE(x.id))}</small></b>
    <p><span>持ち物</span>${esc(C.item)}</p><p><span>残す痕跡</span>${esc(C.trace)}</p>${pubLines(x.id)}</div></li>`; }).join('');
  return `<section class="box"><p class="kick">人物帳</p><ul class="pbook">${rows}</ul></section>`;
}
/* ---------- 行動表（スマホ版）と疑いメモ ---------- */
const MEMO = ['？', '怪', '白'];
const memoKey = () => `ty-memo-${P.code}`;
const memo = () => { try { return JSON.parse(localStorage.getItem(memoKey()) || '{}'); } catch (e) { return {}; } };
function miniTable(upto) {
  const n = Math.min(P.nT, upto + 1);
  const m = memo();
  const head = `<tr><th></th>${TIMES.slice(0, n).map((t) => `<th>${t}</th>`).join('')}<th>メモ</th></tr>`;
  const rows = P.table.map((r) => `<tr class="${P.exposed.includes(r.id) ? 'exp' : ''}"><th>${mark(r.id, 12)}${esc(SHORT(r.id))}${r.id === me() ? '<small>あなた</small>' : ''}${P.stakes[r.id] && !P.exposed.includes(r.id) && P.lieMarks[r.id] == null ? `<small class="sk">秘 ${esc(P.stakes[r.id])}</small>` : ''}${arr(P.missed).includes(r.id) ? '<small class="sk">外れ</small>' : ''}</th>
    ${r.rows.slice(0, n).map((x, t) => `<td class="${P.lieMarks[r.id] === t && x.room ? 'lie' : ''}">${x.room ? `<b>${esc(x.room)}</b><small>${x.saw.length ? esc(x.saw.join('・')) : '一人'}</small>` : ''}</td>`).join('')}
    <td>${r.id === me() ? '' : `<button class="memo m${MEMO.indexOf(m[r.id] || '？')}" data-memo="${r.id}">${m[r.id] || '？'}</button>`}</td></tr>`).join('');
  return `<div class="mt-wrap"><table class="mt">${head}${rows}</table></div><p class="mu small">メモは自分のスマホにだけ残ります。押すたびに「？・怪・白」が変わります。</p>`;
}

const SCREENS = {
  lobby() {
    const myName = V.name || '';
    const names = (P.names || []).map((n, i) => `<li>${esc(n)}${i === 0 ? '<small>進行役</small>' : ''}${n === myName ? '<small>あなた</small>' : ''}</li>`).join('');
    let host = '';
    if (isHost()) {
      const seg = (k, opts, cur) => `<div class="seg">${opts.map(([v, l]) => `<button data-set="${k}" data-v="${v}" class="${String(cur) === String(v) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
      host = `<section class="box"><p class="kick">あなたが進行役です</p>
        <p class="lab">人数（足りない分はCPU）</p>${seg('total', [[5, '5人'], [6, '6人'], [7, '7人'], [8, '8人']], P.total)}
        <p class="lab">テンポ</p>${seg('tempo', [['jikkuri', 'じっくり'], ['sakusaku', 'さくさく']], P.tempo)}
        <p class="mu small">じっくり：証言90秒・捜査90秒・追及は最長3分・話し合いは最長5分。さくさく：証言45秒・捜査60秒・追及は最長90秒・話し合いは最長2分。追及と話し合いは、全員が「終えてよい」を押すと先へ進みます。</p>
        <button class="go" id="start">この顔ぶれで始める</button></section>`;
    }
    return `<main class="pad"><p class="kick">探偵遊戯　其ノ一</p><h1 class="ttl">白鷺館事件</h1>
      <p>参加しました。全員がそろうのを待っています。</p>
      ${myName ? `<p class="mu small">あなたの名前は「${esc(myName)}」です。入り直すときも、この名前で入ってください。</p>` : ''}
      <ol class="names">${names}</ol>${host}</main>`;
  },
  meet() {
    // 自分の番：台本を声に出して読む
    if (P.introNow === me() && !ui.introDone) {
      return `<main class="pad"><section class="box big script"><p class="kick">あなたの番です。声に出して読んでください</p><p class="say">${esc(V.script || '')}</p></section>
        <button class="go" id="introGo">読み終えた</button></main>`;
    }
    const now = P.introNow ? `<p class="nowsay">自己紹介中：<b>${mark(P.introNow, 16)} ${esc(SHORT(P.introNow))}</b></p>` : '';
    // 2回目以降は台本読みを任意に（一人ずつの順番はない）
    const free = !P.introNow && V.script ? `<details class="box"><summary class="kick">自己紹介の台本（読みたい人は声に出して）</summary><p class="say">${esc(V.script)}</p></details>` : '';
    return `<main class="pad">${now}${free}${roleCard()}<p class="mu small">上のタブで「役と秘密」「本当の記録」をいつでも見られます。人に見られないように。</p></main>`;
  },
  answer() { return `<main class="pad">${look('テレビで、この夜に本当に起きたことを確かめてください。')}</main>`; },
  sequel() { return `<main class="pad">${look('翌朝の新聞が届きました。テレビを見てください。')}</main>`; },
  discover() { return `<main class="pad">${look('……誰かの叫び声がした。<br>テレビを見てください。')}</main>`; },
  rules() { return `<main class="pad">${look('テレビで、今夜のきまりを確かめてください。')}<p class="mu small">秘密の相手がいる人は、今のうちに目配せで口裏を合わせておきましょう。証言は全員が同時に書くので、あとから相手に合わせることはできません。</p></main>`; },
  gogai() { return SCREENS.meet(); },
  practice() {
    if (P.pq) {
      const q = P.pq;
      const btn = (p) => `<button class="pick ${V.pqMine === p ? 'on' : ''} ${q.liar === p ? 'hit' : ''}" data-pq="${p}" ${V.pqMine || q.liar ? 'disabled' : ''}><img src="${portrait(p)}" alt=""><b>${mark(p, 16)} ${esc(SHORT(p))}</b>${q.liar === p ? '<small>嘘</small>' : ''}</button>`;
      return `<main class="pad">${head('練習の突き付け')}
        <p>21:00 に嘘をついたのは、どちらでしょう。テレビの痕跡を手がかりに選んでください。本番では、これが「突き付け」になります。</p>
        <div class="picks">${btn(q.a)}${btn(q.b)}</div>
        ${q.liar ? `<p class="small">${V.pqMine === q.liar ? '当たり。' : V.pqMine ? '外れ。' : ''}嘘をついていたのは${esc(SHORT(q.liar))}でした。</p>` : V.pqMine ? '<p class="mu small">選びました。ほかの人を待っています。</p>' : ''}</main>`;
    }
    return `<main class="pad">${head('練習の回　21:00', '')}
      <section class="box big"><p class="kick">あなたの 21:00 の証言（テレビが読み上げます）</p><p class="say">${esc(V.practice || '')}</p></section>
      <p class="mu small">21:00 の証言は全員、この文のとおりです。ここから矛盾の見つけ方を練習します。</p></main>`;
  },
  clock() { return `<main class="pad">${look(`時計が ${T(P.cur)} へ進みました。<br>証言の順：${P.order.map((x) => esc(SHORT(x))).join('・')}`)}${summaryBox()}</main>`; },
  testimony() {
    if (V.myTurn && !V.sent) return testimonyForm();
    if (V.myTurn && V.sent) return `<main class="pad">${head('申告しました')}${look('全員がそろうか時間が来ると、テレビが順番に読み上げます。')}${miniTable(P.cur)}</main>`;
    const who = P.turn;
    return `<main class="pad">${head(`${T(P.cur)} の証言`, '')}
      <p class="nowsay">読み上げ中：<b>${mark(who, 16)} ${esc(SHORT(who))}</b></p>
      ${miniTable(P.cur)}</main>`;
  },
  check() { return `<main class="pad">${head(`${T(P.cur)} の証言が出そろった`, '')}${miniTable(P.cur)}</main>`; },
  investigate() { return investigate(); },
  pick() { return `<main class="pad">${head(`${T(P.cur)} の食い違い`, '')}${look('探偵が、対決させる組を選んでいます。')}${miniTable(P.cur)}</main>`; },
  deduce() {
    const n = P.deduce?.named;
    if (P.sub === 'name') return `<main class="pad">${look('探偵が、犯人だと思う一人を選んでいます。')}</main>`;
    if (P.sub === 'talk') return `<main class="pad">${head('推理披露', '')}${look(n === me() ? '探偵が、あなたを犯人だと名指ししました。推理を聞き、このあと反論してください。' : `探偵が${esc(SHORT(n))}を名指ししました。推理を聞いてください。`)}</main>`;
    return `<main class="pad">${head('反論', '')}${look(n === me() ? 'あなたの番です。顔を上げて、探偵の推理に反論してください。' : `${esc(SHORT(n))}の反論を聞いてください。このあと、全員一票で投票します。`)}</main>`;
  },
  findings() { return `<main class="pad">${head('捜査の報告', '')}${actSummary()}${look('テレビで、みんなの捜査の結果を確かめてください。')}</main>`; },
  event() { return `<main class="pad">${look('……何かが起きた。<br>テレビを見てください。')}</main>`; },
  tsuikyu() { return tsuikyu(); },
  discuss() {
    const list = (P.published || []).map((x) => `<li><b>${esc(ROOM(x.room))}</b>${esc(x.text)}${x.kind === 'secret' ? '<span class="tag">秘密の痕跡</span>' : ''}</li>`).join('');
    return `<main class="pad">${head('最後の話し合い')}${P.hint ? `<section class="box trickbox"><p class="kick">探偵の勘</p><p>${esc(P.hint)}</p></section>` : ''}${summaryBox()}${miniTable(P.nT - 1)}
      <section class="box"><p class="kick">公開された手がかり</p><ul class="ev">${list || '<li class="mu">なし</li>'}</ul></section>${V.ready ? '<p class="mu small center">「終えてよい」を押しました。全員がそろうと次へ進みます。</p>' : '<button class="go ghostb" id="readyGo">話し合いを終えてよい</button>'}</main>`;
  },
  runoff() {
    const names = (P.runoff || []).map((x) => esc(SHORT(x))).join('・');
    return `<main class="pad">${head('決選投票の前に')}<p>票が並びました。${names}の弁明を聞いてください。このあと、この中から一人を選び直します。</p>${V.ready ? '<p class="mu small center">「終えてよい」を押しました。全員がそろうと次へ進みます。</p>' : '<button class="go ghostb" id="readyGo">話し合いを終えてよい</button>'}</main>`;
  },
  vote() {
    if (V.vote) return `<main class="pad">${head('投票しました')}${look(`あなたの票：<b>${esc(FULL(V.vote))}</b><br>開票を待っています。`)}</main>`;
    const m = memo();
    const allow = V.voteOpts && V.voteOpts.length ? V.voteOpts : cast().filter((x) => x.id !== me()).map((x) => x.id);
    const opts = cast().filter((x) => allow.includes(x.id)).map((x) => `<button class="pick ${ui.vote === x.id ? 'on' : ''}" data-vote="${x.id}"><img src="${portrait(x.id)}" alt=""><b>${mark(x.id, 16)} ${esc(SHORT(x.id))}</b><small>${x.cpu ? 'CPU' : esc(x.player)}${m[x.id] && m[x.id] !== '？' ? `・メモ「${m[x.id]}」` : ''}</small></button>`).join('');
    const ro = P.runoff && P.runoff.length;
    return `<main class="pad">${head(ro ? '決選投票' : '評決')}<p>${ro ? '票の並んだ人の中から、犯人だと思う一人を選んでください。もう一度並べば、逮捕はありません。' : '犯人だと思う一人を選んでください。最多票の一人が逮捕されます。並んだときは決選投票になります。'}</p>
      <div class="picks">${opts}</div><button class="go" id="voteGo" ${ui.vote ? '' : 'disabled'}>${ui.vote ? esc(SHORT(ui.vote)) + 'に投票する' : '一人を選んでください'}</button></main>`;
  },
  reveal() { return `<main class="pad">${look('開票しています。<br>テレビを見てください。')}</main>`; },
  truth() { return `<main class="pad">${look('真相が明かされます。')}</main>`; },
  will() { return `<main class="pad">${look('隠された遺言書が見つかりました。')}${V.willLine ? `<section class="box"><p class="kick">あなたへの一行</p><p class="say">${esc(V.willLine)}</p></section>` : ''}</main>`; },
  secrets() { return `<main class="pad">${look('テレビに、最後まで守られた秘密が出ています。')}</main>`; },
  result() {
    const r = V.result; if (!r) return look('結果を待っています。');
    const st = (r.missed ? '<small>突き付けを外した</small>' : '') + (r.secret === 'kept' ? '<span class="st keep">秘密を守った</span>' : r.secret === 'exposed' ? '<span class="st exp">秘密が崩れた</span><small>暴かれた</small>' : r.secret === 'told' ? '<span class="st exp">秘密が崩れた</span><small>自分で話した</small>' : '');
    return `<main class="pad">${head('結果', '')}
      <section class="res ${r.win ? 'win' : ''}"><p class="kick">${SIDE_NAME[r.side]}</p><h3>${r.tier === 'perfect' ? '完勝' : r.win ? '勝ち' : '負け'}</h3>${st}
        ${r.win && r.tier !== 'perfect' ? `<p class="small">${r.missed ? '突き付けを外していなければ、完勝でした。' : r.secret ? '秘密も守り切れば、完勝でした。' : ''}</p>` : ''}</section>
      <section class="box"><p class="kick">見落とした瞬間</p><p>${esc(V.hind || '')}</p></section>
      <p class="mu small">犯人は ${esc(FULL(V.culprit))} でした。</p></main>`;
  },
};

/* ---------- 探偵の画面 ---------- */
function detRoleCard() {
  return `<section class="role detective"><p class="kick">あなたの役</p><h3>探偵</h3><p>${esc(V.roleText || '')}</p></section>
    ${V.canDecline ? `<section class="box"><p class="kick">くじの引き直し</p><p class="small">探偵を引き受けられないときは、一度だけ別の人に替われます。替わると、その人の容疑者の役をあなたが受け継ぎます。</p><button class="go ghostb" id="declineGo">探偵を替わってもらう</button></section>` : ''}
    <section class="box"><p class="kick">探偵の手番（毎周）</p><ul class="dl">
      <li><b>捜査</b>　部屋を2回調べられる（証言のあいだから捜査の終わりまで）。2回目は記録の照会にしてもよい。見つけた物はすべて公開される</li>
      <li><b>尋問</b>　読み上げのあと、対決させる組を二つまで選ぶ。対決では判定役</li>
      <li><b>突き付け</b>　2周目から各周1回。「この人は、この時刻に嘘をついた」</li>
      <li><b>推理披露</b>　最後に犯人だと思う一人を名指しし、理由を語る。投票は全員一票</li></ul></section>
    ${detLog()}`;
}
function detLog() {
  if (!V.slots.length) return '';
  const li = V.slots.map((x) => x.kind === 'inquire'
    ? `<li><b>${T(P.cur === x.t ? x.t : x.t)}の周　照会</b>${esc(SHORT(x.person))}は ${T(x.time)} に、${x.sawNames.length ? esc(x.sawNames.join('・')) + 'と一緒だった' : '誰とも一緒ではなかった'}</li>`
    : `<li><b>${T(x.t)}の周　${esc(x.room)}</b>${x.found.length ? x.found.map((f) => esc(f.text)).join('<br>') : '新しいものは見つからなかった'}${x.known ? `<small>（公開済みの手がかりが${x.known}件）</small>` : ''}</li>`).join('');
  return `<section class="box"><p class="kick">あなたの捜査の記録</p><ul class="ev">${li}</ul></section>`;
}
// 探偵の捜査：部屋を選ぶ。照会は捜査の時間だけ（2回目として）
function detSearchBox(allowInq) {
  if (!V.canSearch) return `<p class="mu small">この周の捜査は済みました。</p>`;
  const rooms = ALL_ROOMS.map((r) => { const [x, y, w, h] = MINI[r]; return `<button class="mr btn ${ui.room === r ? 'on' : ''}" data-sroom="${r}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"><span>${ROOM(r)}</span></button>`; }).join('');
  let inq = '';
  if (allowInq && P.cur >= 2) {
    const ppl = cast().map((x) => `<button class="chip p ${ui.person === x.id ? 'on' : ''}" data-ip="${x.id}">${mark(x.id, 14)}${esc(SHORT(x.id))}</button>`).join('');
    const ts = TIMES.slice(1, P.cur).map((t, i) => `<button class="chip ${ui.time === i + 1 ? 'on' : ''}" data-it="${i + 1}">${t}</button>`).join('');
    inq = `<details class="box" ${ui.inqOpen ? 'open' : ''} id="inqBox"><summary class="sq">代わりに、記録を照会する</summary>
      <p class="small">一人が前の時刻に本当は誰と一緒にいたかが、あなたにだけ分かります（部屋は分かりません）。</p>
      <p class="lab">誰の</p><div class="chips">${ppl}</div><p class="lab">どの時刻</p><div class="chips">${ts}</div>
      <button class="go ghostb" id="dInqGo" ${ui.person && ui.time != null ? '' : 'disabled'}>照会する</button></details>`;
  }
  return `<p class="small">この周はあと${V.slotsLeft}回。一度に${V.findN === 3 ? '3つ' : '2つ'}まで見つかり、見つけた物はすべて公開されます。</p>
    <div class="mini">${rooms}</div>
    <button class="go" id="dSearchGo" ${ui.room ? '' : 'disabled'}>${ui.room ? esc(ROOM(ui.room)) + 'を調べる' : '部屋を選んでください'}</button>${inq}`;
}
const DSCREENS = {
  practice() { return P.pq ? SCREENS.practice() : `<main class="pad">${look('練習の回です。テレビで、矛盾の見つけ方を確かめてください。探偵のあなたも、練習の突き付けに参加できます。')}</main>`; },
  meet() { return `<main class="pad">${detRoleCard()}</main>`; },
  testimony() {
    return `<main class="pad">${head(`${T(P.cur)} の証言`)}${detSearchBox(false)}${detLog()}<details class="peek"><summary>ここまでの証言を見る</summary>${miniTable(P.cur)}</details></main>`;
  },
  pick() {
    const items = P.pickList.map((k) => `<button class="chip blk ${(ui.pick || []).includes(k.i) ? 'on' : ''}" data-pk="${k.i}"><b>${k.i + 1}</b>　${mark(k.a, 14)}${esc(SHORT(k.a))}（${esc(k.ra)}）と ${mark(k.b, 14)}${esc(SHORT(k.b))}（${esc(k.rb)}）</button>`).join('');
    return `<main class="pad">${head('対決させる組を選ぶ')}
      <p class="small">テレビの赤い線の組です。二つまで選ぶと、追及の時間に対決として大きく扱われ、あなたが判定役になります。選ばなければ、上から自動で選ばれます。</p>
      <div class="chips col">${items}</div>
      <button class="go" id="pickGo">${(ui.pick || []).length ? `この${ui.pick.length}組にする` : '自動で選ぶ'}</button>
      ${V.canSearch ? `<details class="box"><summary class="sq">いまのうちに部屋を調べる</summary>${detSearchBox(false)}</details>` : ''}
      ${miniTable(P.cur)}</main>`;
  },
  investigate() {
    return `<main class="pad">${head(`捜査　${T(P.cur)}`)}${detSearchBox(true)}${detLog()}</main>`;
  },
  tsuikyu() { return tsuikyu(); },
  discuss() {
    const list = (P.published || []).map((x) => `<li><b>${esc(ROOM(x.room))}</b>${esc(x.text)}${x.kind === 'secret' ? '<span class="tag">秘密の痕跡</span>' : ''}</li>`).join('');
    return `<main class="pad">${head('最後の話し合い')}${V.hint ? `<section class="box trickbox"><p class="kick">巡査の気づき（あなたにだけ）</p><p>${esc(V.hint)}</p></section>` : ''}${summaryBox()}${miniTable(P.nT - 1)}
      <section class="box"><p class="kick">公開された手がかり</p><ul class="ev">${list || '<li class="mu">なし</li>'}</ul></section>${detLog()}
      ${V.ready ? '<p class="mu small center">「終えてよい」を押しました。全員がそろうと推理披露へ進みます。</p>' : '<button class="go ghostb" id="readyGo">話し合いを終えてよい</button>'}</main>`;
  },
  deduce() {
    if (P.sub === 'name') {
      const opts = cast().map((x) => `<button class="pick ${ui.vote === x.id ? 'on' : ''}" data-vote="${x.id}"><img src="${portrait(x.id)}" alt=""><b>${mark(x.id, 16)} ${esc(SHORT(x.id))}</b><small>${x.cpu ? 'CPU' : esc(x.player)}</small></button>`).join('');
      return `<main class="pad">${head('推理披露')}<p>犯人だと思う一人を名指ししてください。テレビに大きく出て、あなたが理由を語ります（60秒）。そのあと、名指しされた人が反論します。</p>
        <div class="picks">${opts}</div><button class="go" id="nameGo" ${ui.vote ? '' : 'disabled'}>${ui.vote ? esc(SHORT(ui.vote)) + 'を名指しする' : '一人を選んでください'}</button></main>`;
    }
    if (P.sub === 'talk') return `<main class="pad">${head('推理披露')}<p>テレビの前で、なぜ${esc(SHORT(P.deduce?.named || ''))}が犯人だと考えるのかを語ってください。</p><button class="go" id="dedGo">語り終えた</button>${summaryBox()}${miniTable(P.nT - 1)}</main>`;
    return `<main class="pad">${look(`${esc(SHORT(P.deduce?.named || ''))}の反論を聞いてください。このあと、全員一票で投票します。`)}</main>`;
  },
  result() {
    const r = V.result; if (!r) return look('結果を待っています。');
    return `<main class="pad">${head('結果', '')}
      <section class="res ${r.win ? 'win' : ''}"><p class="kick">探偵</p><h3>${r.tier === 'perfect' ? '完勝' : r.win ? '勝ち' : '負け'}</h3>${r.hitCulprit ? '<span class="st keep">犯人の嘘を見破った</span>' : ''}</section>
      <section class="box"><p class="kick">ふり返り</p><p>${esc(V.hind || '')}</p></section>
      <p class="mu small">犯人は ${esc(FULL(V.culprit))} でした。</p></main>`;
  },
};

/* ---------- 証言の入力（その時刻だけ。じっくり90秒・さくさく45秒） ---------- */
function testimonyForm() {
  if (V.oneLie) return oneLieForm();
  const key = `${P.cur}-${P.turn}`;   // 延長で締め切りが変わっても、入力中の内容を消さない
  const sec = V.secret && V.secret.time === T(P.cur);
  // 秘密の時刻は空欄から。嘘をつくか、本当のことを言うかを自分で選ぶ
  // 初回は、秘密の時刻（犯人は犯行の時刻も）に嘘の一例をはじめから入れておく
  // 犯人の手引きがあるときは、その一つ目を入れる（候補が二重にならないように）
  const dl = V.draftLie && V.guide && V.guide.length ? { room: V.guide[0].room, saw: [] } : V.draftLie;
  if (ui.rowFor !== key) { ui.row = dl ? JSON.parse(JSON.stringify(dl)) : sec ? { room: null, saw: [] } : JSON.parse(JSON.stringify(V.trueRow || { room: 'hall', saw: [] })); ui.rowFor = key; }
  const others = cast().filter((x) => x.id !== me());
  const row = ui.row;
  // テレビと同じ図面で選ぶ。選んだ部屋には、自分と「見た人」の記号が入る
  const rooms = ALL_ROOMS.map((r) => { const [x, y, w, h] = MINI[r]; const on = row.room === r;
    const who = on ? `<i class="mw">${[me(), ...row.saw].map((id) => mark(id, 15)).join('')}</i>` : '';
    return `<button class="mr btn ${on ? 'on' : ''}" data-room="${r}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"><span>${ROOM(r)}</span>${who}</button>`; }).join('');
  const ppl = others.map((x) => `<button class="chip p ${row.saw.includes(x.id) ? 'on' : ''}" data-saw="${x.id}">${mark(x.id, 14)}${esc(SHORT(x.id))}</button>`).join('');
  // 犯人の手引き（標準だけ）：犯行の時刻の嘘の候補
  const guide = V.guide && V.guide.length ? `<section class="box trickbox"><p class="kick">犯人の手引き：嘘の候補</p>
    <p class="small">押すと下の欄に入ります。見た人は空欄になるので、必要なら足してください。</p>
    <div class="chips">${V.guide.map((g) => `<button class="chip" data-guide="${g.room}">${esc(g.name)}に一人でいた<small>（${esc(g.why)}）</small></button>`).join('')}</div></section>` : '';
  return `<main class="pad">${head(`証言　${T(P.cur)}`)}${guide}
    ${V.draftLie ? `<p class="warnbox">${T(P.cur)} は、あなたが嘘をつく時刻です。初回なので、${V.guide && V.guide.length ? '上の候補の一つ目を' : '嘘の一例を'}はじめから入れてあります。このまま送っても、自分で変えてもかまいません。${sec && arr(V.secret.seen).length ? `ただし、${esc(arr(V.secret.seen).join('・'))}に見られているので、部屋を偽るとその人の証言と食い違います。` : ''}</p>` : sec ? `<p class="warnbox">${T(P.cur)} は、あなたの秘密の時刻です。部屋も見た人も空欄から選んでください。本当のことを言えば疑いは減りますが、秘密は守れず「完勝」はなくなります。嘘のつき方の例：${esc(V.secret.cover)}</p>` : '<p class="small">最初は本当の記録のとおりに入っています。嘘をつくなら変えてください。時間内に送らなくても、この画面に入っている内容が使われます。</p>'}
    <section class="tb"><p class="lab">いた部屋（図面を押す）</p><div class="mini">${rooms}</div>${V.sceneAfter && ui.row.room === V.sceneAfter ? `<p class="small warnline">${ROOM(V.sceneAfter)}は現場です。犯行のあとにいたと言うと、「なぜ遺体に気づかなかったのか」と問われます。</p>` : ''}
      <p class="lab">見た人（誰も選ばなければ「一人だった」）</p><div class="chips">${ppl}</div></section>
    <p class="small sum">${row.room ? `${T(P.cur)}　${ROOM(row.room)}・${row.saw.length ? row.saw.map(SHORT).join('・') + 'と一緒' : '一人'}` : 'まだ部屋を選んでいません'}</p>
    <button class="go" id="tsend" ${row.room ? '' : 'disabled'}>この内容で申告する</button>
    <details class="peek"><summary>ここまでの証言を見る</summary>${miniTable(P.cur)}</details></main>`;
}

// 一人一回の嘘：嘘の時刻でなければ本当の行動に固定。嘘の時刻は、本当にいた部屋以外から選ぶ
function oneLieForm() {
  const key = `${P.cur}-${P.turn}`;
  const lieNow = V.lieIdx === P.cur, tr = V.trueRow || { room: 'hall', saw: [] };
  const dl = V.draftLie && V.guide && V.guide.length ? { room: V.guide[0].room, saw: [] } : V.draftLie;
  if (ui.rowFor !== key) { ui.row = lieNow ? (dl ? JSON.parse(JSON.stringify(dl)) : { room: null, saw: [] }) : JSON.parse(JSON.stringify(tr)); ui.rowFor = key; }
  const row = ui.row;
  const same = row.room === tr.room && JSON.stringify([...row.saw].sort()) === JSON.stringify([...tr.saw].sort());
  const rooms = ALL_ROOMS.map((r) => { const [x, y, w, h] = MINI[r]; const on = row.room === r, real = r === tr.room;
    const who = on ? `<i class="mw">${[me(), ...row.saw].map((id) => mark(id, 15)).join('')}</i>` : '';
    const dis = !lieNow ? (on ? '' : 'disabled') : '';
    return `<button class="mr btn ${on ? 'on' : ''} ${lieNow && real ? 'real' : ''}" data-room="${r}" ${dis} style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"><span>${ROOM(r)}</span>${lieNow && real ? '<i class="sdone">本当にいた部屋</i>' : ''}${who}</button>`; }).join('');
  const ppl = cast().filter((x) => x.id !== me()).map((x) => `<button class="chip p ${row.saw.includes(x.id) ? 'on' : ''}" data-saw="${x.id}" ${lieNow ? '' : 'disabled'}>${mark(x.id, 14)}${esc(SHORT(x.id))}</button>`).join('');
  const guide = lieNow && V.guide && V.guide.length ? `<section class="box trickbox"><p class="kick">犯人の手引き：嘘の候補</p>
    <p class="small">押すと下の欄に入ります。見た人は空欄になるので、必要なら足してください。</p>
    <div class="chips">${V.guide.map((g) => `<button class="chip" data-guide="${g.room}">${esc(g.name)}に一人でいた<small>（${esc(g.why)}）</small></button>`).join('')}</div></section>` : '';
  const seen = V.secret && arr(V.secret.seen).length ? `${esc(arr(V.secret.seen).join('・'))}に見られているので、その人の証言と食い違います。` : '';
  const why = V.side === 'culprit' ? '犯行の時刻です' : V.decoy ? 'あなたの秘密の時刻です。犯行があったと思われる時刻と重なるので、疑われやすくなります' : 'あなたの秘密の時刻です';
  const msg = lieNow
    ? `<p class="warnbox">${T(P.cur)} は、あなたが嘘をつく時刻です（${why}）。嘘は一人一回。本当のこと（${esc(ROOM(tr.room))}・${tr.saw.length ? esc(tr.saw.map(SHORT).join('・')) + 'と一緒' : '一人'}）と違う内容にしてください。部屋を偽るのがふつうですが、部屋はそのままで「誰と一緒だったか」だけ偽ってもかまいません。${seen}${V.draftLie ? '初回なので、嘘の一例をはじめから入れてあります。' : ''}${V.secret && V.secret.cover && V.side !== 'culprit' ? `<br>例：${esc(V.secret.cover)}` : ''}</p>`
    : `<p class="small">${T(P.cur)} は、本当のことを言う時刻です。嘘は一人一回で、あなたの嘘は ${esc(V.lieTime || '')}。内容を確かめて送ってください。</p>`;
  return `<main class="pad">${head(`証言　${T(P.cur)}`)}${guide}${msg}
    <section class="tb"><p class="lab">いた部屋${lieNow ? '（図面を押す）' : ''}</p><div class="mini">${rooms}</div>${lieNow && V.sceneAfter && row.room === V.sceneAfter ? `<p class="small warnline">${ROOM(V.sceneAfter)}は現場です。犯行のあとにいたと言うと、「なぜ遺体に気づかなかったのか」と問われます。</p>` : ''}
      <p class="lab">見た人${lieNow ? '（誰も選ばなければ「一人だった」）' : ''}</p><div class="chips">${ppl}</div></section>
    <p class="small sum">${row.room ? `${T(P.cur)}　${ROOM(row.room)}・${row.saw.length ? row.saw.map(SHORT).join('・') + 'と一緒' : '一人'}` : 'まだ部屋を選んでいません'}</p>
    ${lieNow && same ? '<p class="small warnline">本当のことと同じです。嘘の時刻なので、部屋か見た人を変えてください。</p>' : ''}
    <button class="go" id="tsend" ${row.room && !(lieNow && same) ? '' : 'disabled'}>この内容で申告する</button>
    <details class="peek"><summary>ここまでの証言を見る</summary>${miniTable(P.cur)}</details></main>`;
}

/* ---------- 捜査 ---------- */
function investigate() {
  const a = V.act;
  const title = `${T(P.cur)} の捜査`;
  if (a && a.done) return `<main class="pad">${head(title)}${actSummary()}${look('ほかの人の捜査が終わるのを待っています。')}</main>`;
  if (a && a.kind === 'search') {
    const key = `${P.cur}-${a.room}`;
    if (ui.pubFor !== key) { ui.pub = {}; a.found.forEach((f) => { ui.pub[f.id] = false; }); ui.pubFor = key; }
    const note = (f) => f.kind !== 'secret' ? '' : f.planted ? '<p class="sn">あなたは、この時刻にここにいなかった。誰かが置いたものです。</p>' : f.mine ? '<p class="sn">これは、あなた自身の秘密の痕跡です。公開すると、誰かに突き付けられるかもしれません。</p>'
      : V.oneLie ? '<p class="sn">誰かの秘密の痕跡です。書かれた時刻に、持ち主はこの部屋にいました。その時刻の証言と違えば、それがその人の一回きりの嘘です。</p>'
      : '<p class="sn">誰かの秘密の痕跡です。事件と関係があるとは限りません。追及の時間に、持ち主の証言へ突き付けて当たれば、その人の秘密が暴かれます。公開しなくても、見つけたあなたは突き付けられます。</p>';
    const items = a.found.map((f) => `<li class="fd ${f.kind === 'secret' ? 'secretf' : ''}"><p>${esc(f.text)}</p>${note(f)}<div class="seg sm"><button data-pub="${f.id}" data-v="1" class="${ui.pub[f.id] ? 'on' : ''}">公開する</button><button data-pub="${f.id}" data-v="0" class="${ui.pub[f.id] ? '' : 'on'}">伏せる</button></div></li>`).join('');
    return `<main class="pad">${head(title)}<section class="box"><p class="kick">${esc(ROOM(a.room))}を調べた</p>
      <ul class="found">${items || '<li class="mu">新しいものは見つからなかった。</li>'}</ul>
      ${a.known ? `<p class="mu small">ほかに、公開済みの手がかりが ${a.known} 件（テレビの図面に出ています）。</p>` : ''}
      ${a.more ? '<p class="mu small">この部屋には、まだ何かありそうだ。ほかの人が調べると、別のものが見つかるかもしれない。</p>' : ''}</section>
      <p class="mu small">公開した手がかりはテレビに出ます。伏せた手がかりは、あなただけが知っています。</p>
      ${Object.values(ui.pub).some(Boolean) || V.oneLie ? '' : `<p class="lab">何も公開しないときの報告</p><div class="seg sm"><button data-claim="none" class="${ui.claim !== 'keep' ? 'on' : ''}">「何も見つからなかった」</button><button data-claim="keep" class="${ui.claim === 'keep' ? 'on' : ''}">「見つけたが、今は言えない」</button></div>
      <p class="mu small">どちらを名乗るかは、実際に見つけたかどうかと関係なく選べます。</p>`}
      <button class="go" id="pubGo">これで報告する</button></main>`;
  }
  if (V.oneLie) return oneLieInvestigate(title);
  const canInq = V.canInquire && P.cur >= 1;
  const modes = [['search', '部屋を調べる', true], ['inquire', `記録を照会${V.canInquire ? '' : '（済）'}`, canInq]];
  const seg = `<div class="seg">${modes.map(([k, l, ok]) => `<button data-mode="${k}" class="${ui.act === k ? 'on' : ''}" ${ok ? '' : 'disabled'}>${l}</button>`).join('')}</div>`;
  let body = '';
  if (ui.act === 'search') {
    // 自分がその部屋をいつまでの分調べたか（時刻が進むと、新しい痕跡が出ることがある）
    const sd = V.searched || {};
    const rooms = ALL_ROOMS.map((r) => { const [x, y, w, h] = MINI[r]; return `<button class="mr btn ${ui.room === r ? 'on' : ''}" data-sroom="${r}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"><span>${ROOM(r)}</span>${sd[r] ? `<i class="sdone">${sd[r]}まで調べ済み</i>` : ''}</button>`; }).join('');
    body = `<p class="small">${T(P.cur)} までに残った手がかりから、まだ誰も見ていないもの、誰かが見つけて伏せたものの順に、一度に2つまで見つけます。公開済みのものは数に入りません。足跡の数は夜全体のものです。</p><div class="mini">${rooms}</div>
      <button class="go" id="actGo" ${ui.room ? '' : 'disabled'}>${ui.room ? esc(ROOM(ui.room)) + 'を調べる' : '部屋を選んでください'}</button>`;
  } else if (ui.act === 'inquire') {
    const ppl = cast().filter((x) => x.id !== me()).map((x) => `<button class="chip p ${ui.person === x.id ? 'on' : ''}" data-ip="${x.id}">${mark(x.id, 14)}${esc(SHORT(x.id))}</button>`).join('');
    const ts = TIMES.slice(0, P.cur).map((t, i) => `<button class="chip ${ui.time === i ? 'on' : ''}" data-it="${i}">${t}</button>`).join('');
    body = `<p class="small">一人が、前の時刻に本当は誰と一緒にいたかが分かります（部屋は分かりません）。照会できるのは ${T(P.cur)} より前だけ。結果はあなたにだけ出ます。一ゲームに一回。</p>
      <p class="lab">誰の</p><div class="chips">${ppl}</div><p class="lab">どの時刻</p><div class="chips">${ts}</div>
      <button class="go" id="actGo" ${ui.person && ui.time != null ? '' : 'disabled'}>照会する</button>`;
  } else {
    const own = V.ownClues.map((c) => `<button class="chip ${ui.clue === c.id ? 'on' : ''}" data-oc="${c.id}">${esc(c.text.split('。')[0])}（${esc(ROOM(c.room))}）</button>`).join('');
    const rooms = ALL_ROOMS.map((r) => `<button class="chip ${ui.to === r ? 'on' : ''}" data-to="${r}">${ROOM(r)}</button>`).join('');
    body = `<p class="small">一度だけ、自分の手がかりを別の部屋へ移せます。元の部屋には「引きずった跡」が残ります。テレビには「どこかを調べた」とだけ出ます。</p>
      <p class="lab">動かすもの</p><div class="chips">${own || '<span class="mu small">まだ動かせるものがありません</span>'}</div>
      <p class="lab">移す先</p><div class="chips">${rooms}</div>
      <p class="lab">何も公開しないときの報告</p><div class="seg sm"><button data-claim="none" class="${ui.claim !== 'keep' ? 'on' : ''}">「何も見つからなかった」</button><button data-claim="keep" class="${ui.claim === 'keep' ? 'on' : ''}">「見つけたが、今は言えない」</button></div>
      <p class="mu small">どちらを名乗るかは、実際に見つけたかどうかと関係なく選べます。</p>
      <button class="go" id="actGo" ${ui.clue && ui.to ? '' : 'disabled'}>動かす</button>`;
  }
  const done = V.concealDone && V.concealDone.cur === P.cur ? `<section class="box trickbox"><p class="kick">隠蔽工作（済）</p><p>${esc(V.concealDone.item)}を、${esc(V.concealDone.fromName)}から${esc(V.concealDone.toName)}へ移した。${esc(V.concealDone.fromName)}には引きずった跡が残っている。</p></section>` : '';
  return `<main class="pad">${head(title)}${done}${seg}${body}</main>`;
}
// 一人一回の嘘：調べるは一画面。部屋を調べるのが基本で、人の記録の照会（一回）と犯人の偽装（一回）は下に畳む
function oneLieInvestigate(title) {
  const sd = V.searched || {};
  const rooms = ALL_ROOMS.map((r) => { const [x, y, w, h] = MINI[r]; return `<button class="mr btn ${ui.room === r ? 'on' : ''}" data-sroom="${r}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"><span>${ROOM(r)}</span>${sd[r] ? `<i class="sdone">${sd[r]}まで調べ済み</i>` : ''}</button>`; }).join('');
  let inq = '';
  if (P.cur >= 2) {
    if (V.canInquire) {
      const ppl = cast().filter((x) => x.id !== me()).map((x) => `<button class="chip p ${ui.person === x.id ? 'on' : ''}" data-ip="${x.id}">${mark(x.id, 14)}${esc(SHORT(x.id))}</button>`).join('');
      const ts = TIMES.slice(1, P.cur).map((t, i) => `<button class="chip ${ui.time === i + 1 ? 'on' : ''}" data-it="${i + 1}">${t}</button>`).join('');
      inq = `<details class="box" ${ui.inqOpen ? 'open' : ''} id="inqBox"><summary class="sq">代わりに、人の記録を照会する（一ゲームに一回）</summary>
        <p class="small">部屋を調べる代わりに、一人が前の時刻に本当は誰と一緒にいたかを知ります（部屋は分かりません）。結果はあなたにだけ出ます。</p>
        <p class="lab">誰の</p><div class="chips">${ppl}</div><p class="lab">どの時刻</p><div class="chips">${ts}</div>
        <button class="go ghostb" id="inqGo" ${ui.person && ui.time != null ? '' : 'disabled'}>照会する</button></details>`;
    } else inq = '<p class="mu small">記録の照会は使いました。</p>';
  }
  let forge = '';
  if (V.forged) forge = `<section class="box trickbox"><p class="kick">偽装（済）</p><p>${esc(SHORT(V.forged.victim))}の痕跡を、${esc(V.forged.room)}に置いた（${esc(V.forged.time)} ごろに見えるように）。そばに、新しすぎるという綻びが残っている。</p></section>`;
  else if (V.canForge) {
    const ppl = V.forgeOpts.map((id) => `<button class="chip p ${ui.fv === id ? 'on' : ''}" data-fv="${id}">${mark(id, 14)}${esc(SHORT(id))}</button>`).join('');
    forge = `<details class="box trickbox" ${ui.fOpen ? 'open' : ''} id="fBox"><summary class="sq">偽装（一度だけ・誰にも見られないように）</summary>
      <p class="small">一人を選ぶと、その人の痕跡が現場に「犯行の時刻ごろのもの」として置かれます。疑いをその人へ向けられますが、そばに「新しすぎる」という綻びが残ります。現場の足跡の数とも合わなくなることがあります。あなた自身も、いつもどおり捜査をします。</p>
      <p class="lab">誰の痕跡を置くか</p><div class="chips">${ppl}</div>
      <button class="go ghostb" id="forgeGo" ${ui.fv ? '' : 'disabled'}>この人の痕跡を置く</button></details>`;
  }
  return `<main class="pad">${head(title)}${forge}
    <p class="small">${T(P.cur)} までに残った手がかりから、まだ誰も見ていないもの、誰かが見つけて伏せたものの順に、一度に${V.findN === 3 ? '<b>3つ</b>（最後の周）' : '2つ'}まで見つけます。秘密の痕跡には時刻があり、持ち主がその時刻にその部屋にいたことを示します。</p>
    <div class="mini">${rooms}</div>
    <button class="go" id="actGo" ${ui.room ? '' : 'disabled'}>${ui.room ? esc(ROOM(ui.room)) + 'を調べる' : '部屋を選んでください'}</button>${inq}</main>`;
}
// 犯人の隠蔽工作（一度だけ）：証言から赤丸のあいだに予約し、捜査が始まる瞬間に行う
function concealBox() {
  if (!V.canConceal || !V.ownClues.length) return '';
  const own = V.ownClues.map((c) => `<button class="chip ${ui.cc === c.id ? 'on' : ''}" data-cc="${c.id}">${esc(c.text.split('。')[0].replace(/が(落ちていた|隠されていた)$/, ''))}（${esc(ROOM(c.room))}）</button>`).join('');
  const rooms = ALL_ROOMS.map((r) => `<button class="chip ${ui.ct === r ? 'on' : ''}" data-ct="${r}">${ROOM(r)}</button>`).join('');
  const plan = V.concealPlan ? `<p class="small">予約中：${esc(V.concealPlan.item)}を${esc(V.concealPlan.to)}へ移す。<button class="link" id="concealCancel">取り消す</button></p>` : '';
  return `<main class="pad"><details class="box trickbox" ${ui.ccOpen ? 'open' : ''} id="ccBox"><summary class="kick">隠蔽工作（一度だけ・誰にも見られないように）</summary>
    <p class="small">自分の手がかりを一つ、別の部屋へ移せます。捜査が始まる瞬間、誰かが調べるより先に行われます。元の部屋には「引きずった跡」が残ります。あなた自身も、いつもどおり捜査をします。</p>
    ${plan}<p class="lab">動かすもの</p><div class="chips">${own}</div><p class="lab">移す先</p><div class="chips">${rooms}</div>
    <button class="go ghostb" id="concealGo" ${ui.cc && ui.ct ? '' : 'disabled'}>この内容で予約する</button></details></main>`;
}

function actSummary() {
  const a = V.act; if (!a) return '';
  if (a.kind === 'inquire') return `<section class="box"><p class="kick">照会の結果（あなただけ）</p><p><b>${esc(SHORT(a.person))}</b> の ${T(a.time)} は、本当は ${a.sawNames.length ? `<b>${esc(a.sawNames.join('・'))}</b>と一緒にいた` : '<b>誰とも一緒ではなかった</b>'}。</p><p class="mu small">部屋は分かりません。証言の「見た人」と比べてください。</p></section>`;
  if (a.kind === 'conceal') return `<section class="box"><p class="kick">隠蔽工作</p><p>${esc(a.item.split('。')[0])}を、${esc(ROOM(a.to))}へ移した。</p></section>`;
  if (a.kind === 'search') {
    const items = a.found.map((f) => `<li>${esc(f.text)}${(a.pub || []).includes(f.id) ? '<small>公開</small>' : '<small>伏せた</small>'}</li>`).join('');
    return `<section class="box"><p class="kick">${esc(ROOM(a.room))}で見つけたもの</p><ul class="found">${items || '<li class="mu">なし</li>'}</ul></section>`;
  }
  return '';
}

/* ---------- 追及：突き付け・尋問・答える ---------- */
function tsuikyu() {
  if (V.asked) {
    return `<main class="pad">${head('尋問されています', '')}<section class="box big"><p class="kick">問い</p><p class="say">${esc(V.asked)}</p></section>
      <p class="small">はい・いいえで答えてください。嘘をついても構いません。</p>
      <div class="yn"><button class="go" data-ans="1">はい</button><button class="go ghostb" data-ans="0">いいえ</button></div></main>`;
  }
  if (P.sub === 'confront' || P.sub === 'confront-done') return `<main class="pad">${look(`${esc(SHORT(P.conf?.by || ''))}が、${esc(SHORT(P.conf?.person || ''))}に突き付けた。<br>テレビを見てください。`)}</main>`;
  if (P.sub === 'interro') return `<main class="pad">${look(`${esc(SHORT(P.ask?.by || ''))}が、${esc(SHORT(P.ask?.person || ''))}を尋問しています。`)}</main>`;
  const pts = P.points.map((t) => `<li>${esc(t)}</li>`).join('');
  if (ui.mode === 'confront' && V.oneLie) {
    const ppl = cast().filter((x) => x.id !== me() && P.lieMarks[x.id] == null).map((x) => `<button class="chip p ${ui.person === x.id ? 'on' : ''}" data-ip="${x.id}">${mark(x.id, 14)}${esc(SHORT(x.id))}</button>`).join('');
    const ts = TIMES.slice(1, P.cur + 1).map((t, i) => `<button class="chip ${ui.time === i + 1 ? 'on' : ''}" data-it="${i + 1}">${t}</button>`).join('');
    const ready = ui.person && ui.time != null;
    return `<main class="pad">${head('突き付ける', '')}
      <p class="small">「この人は、この時刻に嘘をついた」と全員の前で指名します。嘘は一人一回なので、当たればその人の嘘の時刻が確定し、ほかの時刻は本当だと分かります（本当の居場所は答え合わせまで伏せられます）。犯人の、犯行の時刻の嘘を当てれば、あなたの完勝の条件になります。</p>
      <p class="warnbox">外すと、テレビに「外れ」と出ます（勝ち負けには関係しません）。この周の突き付けは、これで終わりです。</p>
      <p class="lab">誰が</p><div class="chips">${ppl}</div><p class="lab">どの時刻に</p><div class="chips">${ts}</div>
      ${ready ? `<p class="sum">「${esc(SHORT(ui.person))}は、${T(ui.time)} に嘘をついている」</p>` : ''}
      <button class="go" id="cfGo" ${ready ? '' : 'disabled'}>突き付ける</button>
      <button class="link" data-mode2="">やめる</button></main>`;
  }
  if (ui.mode === 'confront') {
    const tr = V.traces.map((c) => `<button class="chip blk ${ui.clue === c.id ? 'on' : ''}" data-tr="${c.id}"><b>${esc(c.room)}</b>　${esc(c.text)}</button>`).join('');
    const ppl = cast().filter((x) => x.id !== me() && !P.exposed.includes(x.id)).map((x) => `<button class="chip p ${ui.person === x.id ? 'on' : ''}" data-ip="${x.id}">${mark(x.id, 14)}${esc(SHORT(x.id))}</button>`).join('');
    const ts = TIMES.slice(0, P.cur + 1).map((t, i) => i === 0 ? '' : `<button class="chip ${ui.time === i ? 'on' : ''}" data-it="${i}">${t}</button>`).join('');
    return `<main class="pad">${head('突き付ける', '')}
      <p class="small">秘密の痕跡と、その持ち主だと思う人を選びます。痕跡には持ち主の名前が出ています。その人が痕跡の時刻に嘘をついていれば、秘密が暴かれます。本当のことを言っていれば、何も起きません。一人一回。</p>
      ${V.mySecretTime ? `<p class="warnbox">外したら、あなたの秘密の時刻（${esc(V.mySecretTime)}）がテレビに出ます。</p>` : ''}
      <p class="lab">痕跡</p><div class="chips col">${tr || '<span class="mu small">まだ知っている痕跡がありません。公開された痕跡か、自分で見つけた痕跡だけ使えます。</span>'}</div>
      <p class="lab">誰に</p><div class="chips">${ppl}</div>
      <button class="go" id="cfGo" ${ui.clue && ui.person ? '' : 'disabled'}>突き付ける</button>
      <button class="link" data-mode2="">やめる</button></main>`;
  }
  if (ui.mode === 'ask') {
    const ppl = cast().filter((x) => x.id !== me()).map((x) => `<button class="chip p ${ui.person === x.id ? 'on' : ''}" data-ip="${x.id}">${mark(x.id, 14)}${esc(SHORT(x.id))}</button>`).join('');
    const ts = TIMES.slice(0, P.cur + 1).map((t, i) => `<button class="chip ${ui.qt === i ? 'on' : ''}" data-qt="${i}">${t}</button>`).join('');
    const kinds = `<div class="seg sm"><button data-qk="room" class="${ui.qk === 'room' ? 'on' : ''}">どこにいたか</button><button data-qk="saw" class="${ui.qk === 'saw' ? 'on' : ''}">誰を見たか</button></div>`;
    const objs = ui.qk === 'room' ? ALL_ROOMS.map((r) => `<button class="chip ${ui.qr === r ? 'on' : ''}" data-qr="${r}">${ROOM(r)}</button>`).join('')
      : cast().filter((x) => x.id !== ui.person).map((x) => `<button class="chip p ${ui.qw === x.id ? 'on' : ''}" data-qw="${x.id}">${mark(x.id, 14)}${esc(SHORT(x.id))}</button>`).join('');
    const ready = ui.person && ui.qt != null && (ui.qk === 'room' ? ui.qr : ui.qw);
    const preview = ready ? `${T(ui.qt)}に、${ui.qk === 'room' ? ROOM(ui.qr) + 'にいましたか。' : SHORT(ui.qw) + 'を見ましたか。'}` : '';
    return `<main class="pad">${head('尋問する', '')}
      <p class="small">一人に、全員の前で「はい・いいえ」で答えさせます。一人一回。</p>
      <p class="lab">誰に</p><div class="chips">${ppl}</div><p class="lab">問いの形</p>${kinds}
      <p class="lab">時刻</p><div class="chips">${ts}</div><p class="lab">${ui.qk === 'room' ? '部屋' : '人'}</p><div class="chips">${objs}</div>
      ${preview ? `<p class="sum">問い：「${esc(preview)}」</p>` : ''}
      <button class="go" id="askGo" ${ready ? '' : 'disabled'}>尋問する</button>
      <button class="link" data-mode2="">やめる</button></main>`;
  }
  return `<main class="pad">${head(`${T(P.cur)} の追及`)}
    ${P.duel ? `<section class="box duelbox"><p class="kick">対決　${P.duel.i}／${P.duel.n}</p><p>${esc(P.duel.text)}</p>
      ${P.duel.who.includes(me()) ? '<p class="mine">あなたの番です。顔を上げて、探偵に説明してください。</p>' : P.duel.judge === me() ? '<p class="mine">探偵のあなたが判定役です。二人に問いを重ね、どちらの話を信じるか言ってください。</p>' : ''}</section>`
      : `<p class="small">${V.det ? '容疑者に話を聞いてください。スマホでするのは、突き付けと「終えてよい」だけです。' : '顔を上げて、探偵とテレビの論点について話してください。スマホでするのは「終えてよい」だけです。'}</p>`}
    <div class="acts">
      ${V.det ? `<button class="go" data-mode2="confront" ${V.canConfront ? '' : 'disabled'}>${P.cur < 2 ? '突き付けは2周目から' : V.canConfront ? '突き付ける（この周1回）' : 'この周は突き付けた'}</button>` : ''}
    </div>
${V.ready ? `<p class="mu small center">${P.duel ? '「次の論点へ」' : '「終えてよい」'}を押しました。全員がそろうと次へ進みます。</p>` : `<button class="go ghostb" id="readyGo">${P.duel ? '次の論点へ' : '話し合いを終えてよい'}</button>`}
    <details class="peek"><summary>論点と行動表を見る</summary>${summaryBox(true)}<ol class="pts">${pts || '<li class="mu">目立った食い違いはない</li>'}</ol>${miniTable(P.cur)}</details></main>`;
}

/* ================= 操作 ================= */
function bind() {
  const $ = (s) => app.querySelector(s), $$ = (s) => app.querySelectorAll(s);
  ui.keepScroll = false;
  const re = () => { ui.keepScroll = true; render(); };
  $$('[data-tab]').forEach((b) => b.onclick = () => { ui.tab = b.dataset.tab; render(); window.scrollTo(0, 0); });
  $$('[data-set]').forEach((b) => b.onclick = () => send({ k: 'host', cmd: 'set', [b.dataset.set]: b.dataset.v }));
  const st = $('#start'); if (st) st.onclick = () => send({ k: 'host', cmd: 'start' });
  $$('[data-memo]').forEach((b) => b.onclick = () => {
    const m = memo(); const cur = m[b.dataset.memo] || '？'; m[b.dataset.memo] = MEMO[(MEMO.indexOf(cur) + 1) % MEMO.length];
    try { localStorage.setItem(memoKey(), JSON.stringify(m)); } catch (e) { } re();
  });
  // 証言
  // 変えるたびに下書きを送る（時間切れのときは、この内容が使われる）
  const draft = () => send({ k: 'draft', row: ui.row });
  $$('[data-room]').forEach((b) => b.onclick = () => { ui.row.room = b.dataset.room; draft(); re(); });
  $$('[data-saw]').forEach((b) => b.onclick = () => { const id = b.dataset.saw; ui.row.saw = ui.row.saw.includes(id) ? ui.row.saw.filter((x) => x !== id) : [...ui.row.saw, id]; draft(); re(); });
  const sw = $('#showSw'); if (sw) sw.onclick = () => { ui.show = showing() ? 0 : Date.now() + 30000; render(); setTimeout(render, 30200); };
  const rd = $('#readyGo'); if (rd) rd.onclick = () => { rd.disabled = true; send({ k: 'ready' }); };
  const ts = $('#tsend'); if (ts) ts.onclick = () => { send({ k: 'testimony', row: ui.row }); ts.disabled = true; ts.textContent = '送りました'; };
  // 捜査
  $$('[data-mode]').forEach((b) => b.onclick = () => { ui.act = b.dataset.mode; ui.clue = null; ui.to = null; re(); });
  $$('[data-sroom]').forEach((b) => b.onclick = () => { ui.room = b.dataset.sroom; re(); });
  $$('[data-ip]').forEach((b) => b.onclick = () => { ui.person = b.dataset.ip; re(); });
  $$('[data-it]').forEach((b) => b.onclick = () => { ui.time = +b.dataset.it; re(); });
  $$('[data-oc]').forEach((b) => b.onclick = () => { ui.clue = b.dataset.oc; re(); });
  $$('[data-to]').forEach((b) => b.onclick = () => { ui.to = b.dataset.to; re(); });
  const ag = $('#actGo'); if (ag) ag.onclick = () => {
    ag.disabled = true;
    if (ui.act === 'search') send({ k: 'act', kind: 'search', room: ui.room });
    else if (ui.act === 'inquire') send({ k: 'act', kind: 'inquire', person: ui.person, time: ui.time });
    else send({ k: 'act', kind: 'conceal', clueId: ui.clue, room: ui.to, claim: ui.claim || 'none' });
    ui.room = null; ui.person = null; ui.time = null; ui.clue = null; ui.to = null; ui.act = 'search';
  };
  $$('[data-pub]').forEach((b) => b.onclick = () => { ui.pub[b.dataset.pub] = b.dataset.v === '1'; re(); });
  const pg = $('#pubGo'); if (pg) pg.onclick = () => { pg.disabled = true; send({ k: 'publish', ids: Object.keys(ui.pub).filter((k) => ui.pub[k]), claim: ui.claim || 'none' }); ui.claim = null; };
  $$('[data-claim]').forEach((b) => b.onclick = () => { ui.claim = b.dataset.claim; re(); });
  $$('[data-guide]').forEach((b) => b.onclick = () => { ui.row = { room: b.dataset.guide, saw: [] }; send({ k: 'draft', row: ui.row }); re(); });
  const ig = $('#introGo'); if (ig) ig.onclick = () => { ui.introDone = true; send({ k: 'introDone' }); render(); };
  $$('[data-cc]').forEach((b) => b.onclick = () => { ui.cc = b.dataset.cc; ui.ccOpen = true; re(); });
  $$('[data-ct]').forEach((b) => b.onclick = () => { ui.ct = b.dataset.ct; ui.ccOpen = true; re(); });
  const ccb = $('#ccBox'); if (ccb) ccb.ontoggle = () => { ui.ccOpen = ccb.open; };
  const cgo = $('#concealGo'); if (cgo) cgo.onclick = () => { send({ k: 'concealPlan', clueId: ui.cc, room: ui.ct }); ui.cc = null; ui.ct = null; };
  const ccx = $('#concealCancel'); if (ccx) ccx.onclick = () => send({ k: 'concealPlan', clueId: null });
  $$('[data-trick]').forEach((b) => b.onclick = () => { $$('[data-trick]').forEach((x) => x.disabled = true); send({ k: 'trick', key: b.dataset.trick }); });
  // 追及
  $$('[data-mode2]').forEach((b) => b.onclick = () => { ui.mode = b.dataset.mode2 || null; ui.clue = null; ui.person = null; ui.time = null; ui.qt = null; ui.qr = null; ui.qw = null; render(); window.scrollTo(0, 0); });
  $$('[data-tr]').forEach((b) => b.onclick = () => { ui.clue = b.dataset.tr; re(); });
  $$('[data-qk]').forEach((b) => b.onclick = () => { ui.qk = b.dataset.qk; re(); });
  $$('[data-qt]').forEach((b) => b.onclick = () => { ui.qt = +b.dataset.qt; re(); });
  $$('[data-qr]').forEach((b) => b.onclick = () => { ui.qr = b.dataset.qr; re(); });
  $$('[data-qw]').forEach((b) => b.onclick = () => { ui.qw = b.dataset.qw; re(); });
  const cg = $('#cfGo'); if (cg) cg.onclick = () => { cg.disabled = true; send(V.oneLie ? { k: 'confront', person: ui.person, time: ui.time } : { k: 'confront', clueId: ui.clue, person: ui.person }); ui.mode = null; };
  // 照会（一人一回の嘘の画面）・偽装
  const ib = $('#inqBox'); if (ib) ib.ontoggle = () => { ui.inqOpen = ib.open; };
  const iq = $('#inqGo'); if (iq) iq.onclick = () => { iq.disabled = true; send({ k: 'act', kind: 'inquire', person: ui.person, time: ui.time }); ui.person = null; ui.time = null; ui.inqOpen = false; };
  $$('[data-fv]').forEach((b) => b.onclick = () => { ui.fv = b.dataset.fv; ui.fOpen = true; re(); });
  const fb = $('#fBox'); if (fb) fb.ontoggle = () => { ui.fOpen = fb.open; };
  const fg = $('#forgeGo'); if (fg) fg.onclick = () => { fg.disabled = true; send({ k: 'forge', victim: ui.fv }); ui.fv = null; ui.fOpen = false; };
  const kg = $('#askGo'); if (kg) kg.onclick = () => {
    kg.disabled = true;
    send({ k: 'ask', person: ui.person, q: { kind: ui.qk, time: ui.qt, room: ui.qk === 'room' ? ui.qr : null, who: ui.qk === 'saw' ? ui.qw : null } }); ui.mode = null;
  };
  $$('[data-ans]').forEach((b) => b.onclick = () => { $$('[data-ans]').forEach((x) => x.disabled = true); send({ k: 'answer', yes: b.dataset.ans === '1' }); });
  $$('[data-pq]').forEach((b) => b.onclick = () => { $$('[data-pq]').forEach((x) => x.disabled = true); send({ k: 'pq', who: b.dataset.pq }); });
  // 探偵
  const dg = $('#declineGo'); if (dg) dg.onclick = () => { dg.disabled = true; send({ k: 'decline' }); };
  const dsg = $('#dSearchGo'); if (dsg) dsg.onclick = () => { dsg.disabled = true; send({ k: 'dsearch', kind: 'search', room: ui.room }); ui.room = null; };
  const diq = $('#dInqGo'); if (diq) diq.onclick = () => { diq.disabled = true; send({ k: 'dsearch', kind: 'inquire', person: ui.person, time: ui.time }); ui.person = null; ui.time = null; ui.inqOpen = false; };
  $$('[data-pk]').forEach((b) => b.onclick = () => { const i = +b.dataset.pk; const cur = ui.pick || []; ui.pick = cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i].slice(-2); re(); });
  const pkg = $('#pickGo'); if (pkg) pkg.onclick = () => { pkg.disabled = true; send({ k: 'pick', ids: ui.pick || [] }); ui.pick = []; };
  const ng = $('#nameGo'); if (ng) ng.onclick = () => { if (ui.vote) { ng.disabled = true; send({ k: 'name', target: ui.vote }); ui.vote = null; } };
  const ddg = $('#dedGo'); if (ddg) ddg.onclick = () => { ddg.disabled = true; send({ k: 'deduced' }); };
  // 評決
  $$('[data-vote]').forEach((b) => b.onclick = () => { ui.vote = b.dataset.vote; re(); });
  const vg = $('#voteGo'); if (vg) vg.onclick = () => { if (ui.vote) { vg.disabled = true; send({ k: 'vote', target: ui.vote }); } };
}

setInterval(() => { const t = document.getElementById('tm'); if (t && P && P.deadline) { const l = left(); t.textContent = `残り ${fmtSec(l)}`; t.classList.toggle('hurry', l > 0 && l <= 10000); } }, 500);
boot();
