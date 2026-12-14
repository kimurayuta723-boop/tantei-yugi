// 探偵遊戯 スマホ
// テレビから届く公開の情報（P）と、自分だけの情報（V）で画面を組み立て、操作をテレビへ送る。
import { createNet } from './net.js';
import { esc, SHORT, FULL, ROLE, ROOM, portrait, mark, MINI, ALL_ROOMS, SEARCH_ROOMS, DIFF_NAME, SIDE_NAME, TIMES, fmtSec } from './common.js';

const SOLO = window.TY_SOLO || null;
const app = document.getElementById('app');
const hostbar = document.getElementById('hostbar');
const params = new URLSearchParams(location.search);
let net, P = null, V = {}, joined = false, skew = 0, recOpen = false;
const ui = { rows: null, rowsFor: '', act: 'search', room: null, person: null, time: null, pub: {}, pubFor: '', vote: null };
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
function fixPub(p) { p.published = arr(p.published); p.cast = arr(p.cast); p.names = arr(p.names); return p; }
function fixPriv(v) {
  if (v.defaultRows) v.defaultRows = arr(v.defaultRows).map((r) => ({ room: r.room, saw: arr(r.saw) }));
  if (v.sheet) {
    v.sheet.rows = arr(v.sheet.rows).map((r) => ({ ...r, saw: arr(r.saw), passed: arr(r.passed) }));
    v.sheet.cautions = arr(v.sheet.cautions).map((k) => ({ ...k, seenBy: arr(k.seenBy), example: { room: k.example?.room || '', saw: arr(k.example?.saw) } }));
  }
  if (v.path) v.path = arr(v.path);
  if (v.act) { v.act.found = arr(v.act.found); v.act.pub = arr(v.act.pub); }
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
  return `<header class="seat">
    <img src="${portrait(V.ch)}" alt="">
    <div><b>${mark(V.ch, 18)} ${esc(FULL(V.ch))}</b><small>${esc(ROLE(V.ch))}</small></div>
    <button class="rec" id="recBtn" type="button">本当の記録<small>押している間だけ</small></button>
  </header>`;
}
const timer = () => P && P.deadline ? `<span class="tm" id="tm">残り ${fmtSec(left())}</span>` : '';
const head = (title, right = '') => `<div class="ph"><h2>${esc(title)}</h2>${right || timer()}</div>`;
const look = (msg) => `<div class="look"><p>${msg}</p></div>`;

function roleCard() {
  const side = V.side;
  return `<section class="role ${side}">
    <p class="kick">あなたの役</p>
    <h3>${SIDE_NAME[side]}</h3>
    <p>${esc(V.roleText)}</p>
    ${V.secret ? `<div class="secret"><p class="kick">あなたの秘密</p><b>${esc(V.secret.name)}</b>
      <p>${esc(V.secret.time)}　${esc(V.secret.room)}${V.secret.partner ? `　相手：${esc(V.secret.partner)}` : ''}</p>
      <p class="mu">この時刻だけは、嘘をついて秘密を守ってください。秘密の手がかりが公開されると「醜聞」になります。</p></div>` : ''}
  </section>`;
}

// 本当の記録（押している間だけ表示）：小さな図面に道筋、時刻の帯、嘘をつくときの手がかり
function recordSheet() {
  const s = V.sheet; if (!s) return '';
  const path = V.path || [];
  const center = (r) => { const [x, y, w, h] = MINI[r]; return [x + w / 2, y + h / 2 + (r === 'hall' ? 0 : 6)]; };
  const pts = path.map((r, i) => { const [x, y] = center(r); return [x + (i % 2 ? 10 : -10), y]; });
  const secT = V.secret ? TIMES.indexOf(V.secret.time) : -1;
  const rooms = ALL_ROOMS.map((r) => { const [x, y, w, h] = MINI[r]; return `<div class="mr ${path.includes(r) ? 'v' : ''}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"><span>${ROOM(r)}</span></div>`; }).join('');
  const marks = pts.map(([x, y], i) => `<span class="mm ${i === secT ? 'sec' : ''}" style="left:${x - 12}px;top:${y - 12}px">${i + 1}</span>`).join('');
  const line = `<svg width="342" height="220" class="ml"><polyline points="${pts.map((p) => p.join(',')).join(' ')}" fill="none" stroke="#ece7dc" stroke-width="2"/></svg>`;
  const strip = s.rows.map((r, i) => `<div class="sc ${i === secT ? 'sec' : ''}"><i>${i + 1}</i><b>${esc(r.time)}</b><span>${esc(r.room)}</span><small>${r.saw.length ? esc(r.saw.join('・')) : '一人'}</small>${r.passed.length ? `<em>すれ違い：${esc(r.passed.join('・'))}</em>` : ''}</div>`).join('');
  const cau = s.cautions.map((k) => `<li><b>${esc(k.time)}</b> のあなたを見たのは ${k.seenBy.length ? `<b>${esc(k.seenBy.join('・'))}</b>` : '誰もいない'}。${k.seenBy.length ? 'この人と言うことがずれると、矛盾が出ます。' : ''}<br><span class="mu">嘘の例：「${esc(k.example.room)}・${k.example.saw.length ? esc(k.example.saw.join('・')) + 'と一緒' : '一人だった'}」</span></li>`).join('');
  return `<div class="overlay" id="recOv" hidden><div class="recsheet">
    <h2>本当の記録</h2>
    <div class="mini">${rooms}${line}${marks}</div>
    <div class="strip n${s.rows.length}">${strip}</div>
    ${secT >= 0 ? `<p class="small">破線の ${secT + 1} が秘密の時刻です。</p>` : ''}
    ${cau ? `<div class="clue"><b>嘘をつくときの手がかり</b><ul>${cau}</ul></div>` : ''}
    <p class="mu small">すれ違った人は、証言の判定には使いません。話の材料にしてください。</p>
  </div></div>`;
}

function hostControls() {
  if (!isHost() || !P) { hostbar.innerHTML = ''; return; }
  const ph = P.phase;
  let b = '';
  if (ph === 'lobby') b = '';
  else if (ph === 'result') b = '<button data-h="again">もう一度遊ぶ</button>';
  else if (['truth', 'will', 'meet', 'gogai', 'practice', 'table', 'findings', 'event', 'clock'].includes(ph) || (ph === 'reveal' && P.sub === 'done')) b = '<button data-h="next">次へ</button>';
  else if (P.deadline) b = '<button data-h="extend" class="ghost">30秒延長</button><button data-h="skip">先へ進める</button>';
  hostbar.innerHTML = b ? `<div class="hb"><small>進行役</small>${b}</div>` : '';
  hostbar.querySelectorAll('[data-h]').forEach((el) => el.onclick = () => send({ k: 'host', cmd: el.dataset.h }));
}

/* ================= 画面 ================= */
function render() {
  if (!joined) return;
  hostControls();
  if (!P) { app.innerHTML = look('テレビとの接続を待っています。<br>テレビの画面を開き直すと、続きから始まります。'); return; }
  const f = SCREENS[P.phase] || (() => look('テレビを見てください。'));
  const body = P.phase === 'lobby' || !V.seated ? f() : topbar() + f() + recordSheet();
  app.innerHTML = body;
  bind();
}

const SCREENS = {
  lobby() {
    const names = (P.names || []).map((n, i) => `<li>${esc(n)}${i === 0 ? '<small>進行役</small>' : ''}</li>`).join('');
    let host = '';
    if (isHost()) {
      const seg = (k, opts, cur) => `<div class="seg">${opts.map(([v, l]) => `<button data-set="${k}" data-v="${v}" class="${String(cur) === String(v) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
      host = `<section class="box"><p class="kick">あなたが進行役です</p>
        <p class="lab">難しさ</p>${seg('diff', [['easy', 'やさしい'], ['normal', 'ふつう'], ['hard', 'むずかしい']], P.diff)}
        <p class="lab">人数（足りない分はCPU）</p>${seg('total', [[5, '5人'], [6, '6人'], [7, '7人'], [8, '8人']], P.total)}
        <button class="go" id="start">この顔ぶれで始める</button>
        <p class="mu small">25分ほどかかります。進行役は、テレビの画面の「次へ」をこのスマホで押します。</p></section>`;
    }
    return `<main class="pad"><p class="kick">探偵遊戯　其ノ一</p><h1 class="ttl">白鷺館事件</h1>
      <p>参加しました。全員がそろうのを待っています。</p>
      <ol class="names">${names}</ol>${host}</main>`;
  },
  meet() { return `<main class="pad">${roleCard()}<p class="mu small">右上の「本当の記録」を押している間だけ、その夜あなたが本当にいた場所が出ます。人に見られないように。</p></main>`; },
  gogai() { return SCREENS.meet(); },
  practice() {
    return `<main class="pad">${head('練習の回　21:00')}
      <section class="box big"><p class="kick">声に出して読み上げてください</p><p class="say">${esc(V.practice || '')}</p></section>
      <p class="mu small">21:00 の証言は全員、この文のとおりに読みます。ここから矛盾の見つけ方を練習します。</p></main>`;
  },
  clock() { return `<main class="pad">${look('時計が進みました。<br>次は、あなたが自分で証言を決めます。')}</main>`; },
  testimony() {
    if (V.myTurn && !V.sent) return testimonyForm();
    const who = P.turn;
    if (V.myTurn && V.sent) return `<main class="pad">${head('申告しました')}${look('30秒が過ぎると、テレビで読み上げられます。')}</main>`;
    return `<main class="pad">${head('証言', '')}${look(`いま証言しているのは<br><b>${mark(who, 18)} ${esc(SHORT(who))}</b>`)}
      <p class="mu small">自分の番が来たら、ここに入力の画面が出ます。今のうちに「本当の記録」を確かめておきましょう。</p></main>`;
  },
  table() { return `<main class="pad">${look('証言が出そろいました。<br>テレビの行動表で、赤い丸の食い違いを確かめてください。')}</main>`; },
  investigate() { return investigate(); },
  findings() { return `<main class="pad">${head('捜査の報告', '')}${actSummary()}${look('テレビで、みんなの捜査の結果を確かめてください。')}</main>`; },
  event() { return `<main class="pad">${look('……何かが起きた。<br>テレビを見てください。')}</main>`; },
  discuss() {
    const list = (P.published || []).map((x) => `<li><b>${esc(ROOM(x.room))}</b>${esc(x.text)}${x.kind === 'secret' ? '<span class="stamp">醜聞</span>' : ''}</li>`).join('');
    return `<main class="pad">${head('話し合い')}${actSummary(true)}
      <section class="box"><p class="kick">公開された手がかり</p><ul class="ev">${list || '<li class="mu">なし</li>'}</ul></section></main>`;
  },
  vote() {
    if (V.vote) return `<main class="pad">${head('投票しました')}${look(`あなたの票：<b>${esc(FULL(V.vote))}</b><br>開票を待っています。`)}</main>`;
    const opts = cast().filter((x) => x.id !== me()).map((x) => `<button class="pick ${ui.vote === x.id ? 'on' : ''}" data-vote="${x.id}"><img src="${portrait(x.id)}" alt=""><b>${mark(x.id, 16)} ${esc(SHORT(x.id))}</b><small>${x.cpu ? 'CPU' : esc(x.player)}</small></button>`).join('');
    return `<main class="pad">${head('評決')}<p>犯人だと思う一人を選んでください。最多票の一人が逮捕されます。同数なら逮捕なし。</p>
      <div class="picks">${opts}</div><button class="go" id="voteGo" ${ui.vote ? '' : 'disabled'}>${ui.vote ? esc(SHORT(ui.vote)) + 'に投票する' : '一人を選んでください'}</button></main>`;
  },
  reveal() { return `<main class="pad">${look('開票しています。<br>テレビを見てください。')}</main>`; },
  truth() { return `<main class="pad">${look('真相が明かされます。')}</main>`; },
  will() { return `<main class="pad">${look('隠された遺言書が見つかりました。')}</main>`; },
  result() {
    const r = V.result; if (!r) return look('結果を待っています。');
    const st = r.secret === 'kept' ? '<span class="st keep">秘密を守った</span>' : r.secret === 'exposed' ? '<span class="st exp">醜聞</span>' : '';
    return `<main class="pad">${head('結果', '')}
      <section class="res ${r.win ? 'win' : ''}"><p class="kick">${SIDE_NAME[r.side]}</p><h3>${r.win ? '勝ち' : '負け'}</h3>${st}</section>
      <section class="box"><p class="kick">見落とした瞬間</p><p>${esc(V.hind || '')}</p></section>
      <p class="mu small">犯人は ${esc(FULL(V.culprit))} でした。</p></main>`;
  },
};

/* ---------- 証言の入力（部屋と見た人。30秒） ---------- */
function testimonyForm() {
  const key = `${P.turn}-${P.deadline}`;
  if (ui.rowsFor !== key) { ui.rows = JSON.parse(JSON.stringify(V.defaultRows || [])); ui.rowsFor = key; }
  const others = cast().filter((x) => x.id !== me());
  const blocks = ui.rows.map((row, i) => {
    const t = i + 1;
    const rooms = ALL_ROOMS.map((r) => `<button class="chip ${row.room === r ? 'on' : ''}" data-row="${i}" data-room="${r}">${ROOM(r)}</button>`).join('');
    const ppl = others.map((x) => `<button class="chip p ${row.saw.includes(x.id) ? 'on' : ''}" data-row="${i}" data-saw="${x.id}">${mark(x.id, 14)}${esc(SHORT(x.id))}</button>`).join('');
    return `<section class="tb"><h3>${TIMES[t]}</h3><p class="lab">いた部屋</p><div class="chips">${rooms}</div>
      <p class="lab">見た人（誰も選ばなければ「一人だった」）</p><div class="chips">${ppl}</div></section>`;
  }).join('');
  const summary = ui.rows.map((r, i) => `${TIMES[i + 1]} ${ROOM(r.room)}・${r.saw.length ? r.saw.map(SHORT).join('・') : '一人'}`).join('／');
  return `<main class="pad">${head('あなたの番です')}
    <p class="small">最初は本当の記録のとおりに入っています。嘘をつく時刻だけ変えてください。時間内に送らないと、おすすめの証言が使われます。</p>
    ${blocks}
    <p class="small sum">${esc(summary)}</p>
    <button class="go" id="tsend">この内容で申告する</button></main>`;
}

/* ---------- 捜査 ---------- */
function investigate() {
  const a = V.act;
  const title = `捜査　第${P.round === 1 ? '一' : '二'}回`;
  if (a && a.done) return `<main class="pad">${head(title)}${actSummary()}${look('ほかの人の捜査が終わるのを待っています。')}</main>`;
  if (a && a.kind === 'search') {
    const key = `${P.round}-${a.room}`;
    if (ui.pubFor !== key) { ui.pub = {}; a.found.forEach((f) => { ui.pub[f.id] = false; }); ui.pubFor = key; }
    const items = a.found.map((f) => `<li class="fd"><p>${esc(f.text)}</p><div class="seg sm"><button data-pub="${f.id}" data-v="1" class="${ui.pub[f.id] ? 'on' : ''}">公開する</button><button data-pub="${f.id}" data-v="0" class="${ui.pub[f.id] ? '' : 'on'}">伏せる</button></div></li>`).join('');
    return `<main class="pad">${head(title)}<section class="box"><p class="kick">${esc(ROOM(a.room))}を調べた</p>
      <ul class="found">${items || '<li class="mu">めぼしいものは見つからなかった。</li>'}</ul></section>
      <p class="mu small">公開した手がかりはテレビに出ます。伏せた手がかりは、あなただけが知っています。話し合いで使っても構いません。</p>
      <button class="go" id="pubGo">これで報告する</button></main>`;
  }
  // 行動を選ぶ
  const seg = `<div class="seg"><button data-mode="search" class="${ui.act === 'search' ? 'on' : ''}">部屋を調べる</button><button data-mode="inquire" class="${ui.act === 'inquire' ? 'on' : ''}" ${V.canInquire ? '' : 'disabled'}>記録を照会する${V.canInquire ? '' : '（使用済み）'}</button></div>`;
  let body = '';
  if (ui.act === 'search') {
    const rooms = ALL_ROOMS.map((r) => { const [x, y, w, h] = MINI[r]; return `<button class="mr btn ${ui.room === r ? 'on' : ''}" data-sroom="${r}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"><span>${ROOM(r)}</span></button>`; }).join('');
    body = `<p class="small">調べる部屋を選んでください。足跡や落とし物が見つかります。</p><div class="mini">${rooms}</div>
      <button class="go" id="actGo" ${ui.room ? '' : 'disabled'}>${ui.room ? esc(ROOM(ui.room)) + 'を調べる' : '部屋を選んでください'}</button>`;
  } else {
    const ppl = cast().filter((x) => x.id !== me()).map((x) => `<button class="chip p ${ui.person === x.id ? 'on' : ''}" data-ip="${x.id}">${mark(x.id, 14)}${esc(SHORT(x.id))}</button>`).join('');
    const ts = TIMES.slice(0, P.nT).map((t, i) => `<button class="chip ${ui.time === i ? 'on' : ''}" data-it="${i}">${t}</button>`).join('');
    body = `<p class="small">一人の、ある時刻の本当の居場所が分かります。結果はあなたにだけ出ます。一ゲームに一回だけ。</p>
      <p class="lab">誰の</p><div class="chips">${ppl}</div><p class="lab">どの時刻</p><div class="chips">${ts}</div>
      <button class="go" id="actGo" ${ui.person && ui.time != null ? '' : 'disabled'}>照会する</button>`;
  }
  return `<main class="pad">${head(title)}${seg}${body}</main>`;
}

function actSummary(all = false) {
  const a = V.act; if (!a) return '';
  if (a.kind === 'inquire') return `<section class="box"><p class="kick">照会の結果（あなただけ）</p><p><b>${esc(SHORT(a.person))}</b> の ${TIMES[a.time]} は、本当は <b>${esc(a.roomName)}</b> にいた。</p></section>`;
  if (a.kind === 'search') {
    const items = a.found.map((f) => `<li>${esc(f.text)}${(a.pub || []).includes(f.id) ? '<small>公開</small>' : '<small>伏せた</small>'}</li>`).join('');
    return `<section class="box"><p class="kick">${esc(ROOM(a.room))}で見つけたもの</p><ul class="found">${items || '<li class="mu">なし</li>'}</ul></section>`;
  }
  return '';
}

/* ================= 操作 ================= */
function bind() {
  const $ = (s) => app.querySelector(s), $$ = (s) => app.querySelectorAll(s);
  // 本当の記録：押している間だけ
  const rb = $('#recBtn'), ov = $('#recOv');
  if (rb && ov) {
    // 押した瞬間に記録が上に重なるので、指を離すまでボタンが指を捕まえておく
    const on = (e) => { e.preventDefault(); try { rb.setPointerCapture(e.pointerId); } catch (x) { } recOpen = true; ov.hidden = false; };
    const off = () => { recOpen = false; ov.hidden = true; };
    rb.addEventListener('pointerdown', on); ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((k) => rb.addEventListener(k, off));
    ov.addEventListener('pointerup', off);
    if (recOpen) ov.hidden = false;
    rb.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  $$('[data-set]').forEach((b) => b.onclick = () => send({ k: 'host', cmd: 'set', [b.dataset.set]: b.dataset.v }));
  const st = $('#start'); if (st) st.onclick = () => send({ k: 'host', cmd: 'start' });
  // 証言
  $$('[data-room]').forEach((b) => b.onclick = () => { ui.rows[+b.dataset.row].room = b.dataset.room; render(); });
  $$('[data-saw]').forEach((b) => b.onclick = () => {
    const r = ui.rows[+b.dataset.row]; const id = b.dataset.saw;
    r.saw = r.saw.includes(id) ? r.saw.filter((x) => x !== id) : [...r.saw, id]; render();
  });
  const ts = $('#tsend'); if (ts) ts.onclick = () => { send({ k: 'testimony', rows: ui.rows }); ts.disabled = true; ts.textContent = '送りました'; };
  // 捜査
  $$('[data-mode]').forEach((b) => b.onclick = () => { ui.act = b.dataset.mode; render(); });
  $$('[data-sroom]').forEach((b) => b.onclick = () => { ui.room = b.dataset.sroom; render(); });
  $$('[data-ip]').forEach((b) => b.onclick = () => { ui.person = b.dataset.ip; render(); });
  $$('[data-it]').forEach((b) => b.onclick = () => { ui.time = +b.dataset.it; render(); });
  const ag = $('#actGo'); if (ag) ag.onclick = () => {
    ag.disabled = true;
    if (ui.act === 'search') send({ k: 'act', kind: 'search', room: ui.room });
    else send({ k: 'act', kind: 'inquire', person: ui.person, time: ui.time });
    ui.room = null; ui.person = null; ui.time = null;
  };
  $$('[data-pub]').forEach((b) => b.onclick = () => { ui.pub[b.dataset.pub] = b.dataset.v === '1'; render(); });
  const pg = $('#pubGo'); if (pg) pg.onclick = () => { pg.disabled = true; send({ k: 'publish', ids: Object.keys(ui.pub).filter((k) => ui.pub[k]) }); };
  // 評決
  $$('[data-vote]').forEach((b) => b.onclick = () => { ui.vote = b.dataset.vote; render(); });
  const vg = $('#voteGo'); if (vg) vg.onclick = () => { if (ui.vote) { vg.disabled = true; send({ k: 'vote', target: ui.vote }); } };
}

setInterval(() => { const t = document.getElementById('tm'); if (t && P && P.deadline) t.textContent = `残り ${fmtSec(left())}`; }, 500);
boot();
