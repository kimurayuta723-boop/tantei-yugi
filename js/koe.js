// 文字送りの音（探偵遊戯）
// 1文字ごとに短い楽音を鳴らす。音はその場で合成するので音声ファイルは不要。
// 使い方: const k = new Koe(); await k.say(要素, '文章', '黒川', {gakki:'marimba'});

const KOE_HITO = { // 人物ごとの基準の高さ（MIDI番号）
  '柏木': 62, '三条': 65, '沖田': 67, '黒川': 69, '誠': 72,
  '葉山': 74, '美津子': 77, '白石': 79, '語り': 57
};
const KOE_ONKAI = [2, 5, 7, 9, 0]; // ニ短調の五音（BGMと同じ調）
const hzOf = m => 440 * 2 ** ((m - 69) / 12);

class Koe {
  constructor() { this.ctx = null; this.vol = 0.5; }
  start() {
    if (this.ctx) return;
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    const n = this.ctx.sampleRate * 0.2, b = this.ctx.createBuffer(1, n, this.ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    this.noise = b;
    this.out = this.ctx.createGain(); this.out.gain.value = this.vol; this.out.connect(this.ctx.destination);
  }
  // 人物の基準の近くにある五音から一つ選ぶ（話し声の抑揚の代わり）
  note(hito) {
    const base = KOE_HITO[hito] ?? 69;
    const near = [];
    for (let m = base - 4; m <= base + 4; m++) if (KOE_ONKAI.includes(((m % 12) + 12) % 12)) near.push(m);
    return near[Math.floor(Math.random() * near.length)];
  }
  tone(t, f, amp, decay, type = 'sine', dest = this.out) {
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.value = f;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(amp, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    o.connect(g).connect(dest); o.start(t); o.stop(t + decay + 0.02);
  }
  click(t, lo, hi, amp, decay) {
    const s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    s.buffer = this.noise; s.playbackRate.value = 0.8 + Math.random() * 0.4;
    f.type = 'bandpass'; f.frequency.value = (lo + hi) / 2; f.Q.value = (lo + hi) / 2 / (hi - lo);
    g.gain.setValueAtTime(amp, t); g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    s.connect(f).connect(g).connect(this.out); s.start(t, Math.random() * 0.1); s.stop(t + decay + 0.01);
  }
  hit(gakki, m) {
    const t = this.ctx.currentTime + 0.005, f = hzOf(m);
    switch (gakki) {
      case 'mokkin': // 木琴：一つ上の音域。木の板を叩いた硬い音と3倍音
        this.tone(t, f * 2, 0.5, 0.14);
        this.tone(t, f * 6, 0.12, 0.04);
        this.click(t, 1800, 4500, 0.25, 0.012);
        break;
      case 'marimba': // マリンバ：一つ下の音域。丸く低い木の音
        this.tone(t, f, 0.7, 0.28);
        this.tone(t, f * 4, 0.12, 0.07);
        this.click(t, 400, 1400, 0.15, 0.015);
        break;
      case 'piano': { // 弱音ピアノ：BGMと同じ楽器を、ごく小さく
        const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200; lp.connect(this.out);
        [1, 2, 3, 4, 5].forEach(k => this.tone(t, f * k * (1 + 0.0004 * k * k), 0.4 / k ** 1.3, 0.22 / (1 + 0.3 * k), 'sine', lp));
        this.click(t, 300, 1200, 0.08, 0.01);
        break; }
      case 'orgel': // オルゴール：二つ上の音域、細く長く残る
        this.tone(t, f * 2, 0.32, 0.6);
        this.tone(t, f * 2 * 5.4, 0.05, 0.12);
        this.click(t, 4000, 9000, 0.06, 0.004);
        break;
      case 'type': // タイプ打鍵：音程なし、人物ごとに鍵の硬さを変える
        this.click(t, 1200 + (m - 57) * 60, 5000 + (m - 57) * 120, 0.7, 0.02);
        this.click(t + 0.004, 150, 600, 0.35, 0.03);
        break;
    }
  }
  // 1文字ずつ表示しながら鳴らす。中断は stop()
  async say(el, text, hito, { gakki = 'piano', speed = 55, every = 1 } = {}) {
    this.start(); if (this.ctx.state === 'suspended') await this.ctx.resume();
    const id = this.run = Symbol();
    // 最初に全文を見えない状態で並べてから、一文字ずつ見せる（途中で改行の位置が変わって文字が跳ねないように）
    const chars = [...text];
    el.textContent = '';
    const shown = document.createElement('span'), rest = document.createElement('span');
    rest.style.visibility = 'hidden'; rest.textContent = text;
    el.append(shown, rest);
    let n = 0, i = 0;
    for (const ch of chars) {
      if (this.run !== id) return;   // 別の読み上げに替わったときは、そのまま止める
      i++;
      shown.textContent += ch;
      rest.textContent = chars.slice(i).join('');
      const quiet = /[\s、。，．！？!?…ー「」『』（）・]/.test(ch);
      if (!quiet && n++ % every === 0) this.hit(gakki, this.note(hito));
      const wait = /[。！？!?]/.test(ch) ? speed * 6 : /[、…]/.test(ch) ? speed * 3 : speed;
      await new Promise(r => setTimeout(r, wait));
    }
    el.textContent = text;
  }
  stop() { this.run = null; }
  setVolume(v) { this.vol = v; if (this.out) this.out.gain.value = v; }
}
if (typeof window !== 'undefined') window.Koe = Koe;
