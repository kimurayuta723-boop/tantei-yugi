// 音：BGM（蓄音機のジャズ4曲）、効果音、文字送り（弱音ピアノ）
// ブラウザは画面を一度押すまで音を出せないので、unlock() をボタンから呼ぶ。
import './koe.js';

const BGM = { kaimaku: 'bgm-1-kaimaku', shougen: 'bgm-2-shougen', hyouketsu: 'bgm-3-hyouketsu', shinsou: 'bgm-4-shinsou' };

class Sound {
  constructor() {
    this.on = false; this.cur = null; this.curName = null; this.rain = null;
    this.koe = new window.Koe(); this.koe.setVolume(0.35);
    this.vol = { bgm: 0.28, se: 0.8 };   // BGM は声（文字送りの音）と効果音の邪魔をしない大きさに
  }
  unlock() {
    this.on = true;
    try { this.koe.start(); this.koe.ctx.resume(); } catch (e) { }
  }
  bgm(name) {
    if (!this.on || this.curName === name) return;
    this.curName = name;
    const old = this.cur;
    if (old) this.fade(old, 0, 1200, () => old.pause());
    if (!name) { this.cur = null; return; }
    const a = new Audio(`snd/${BGM[name]}.mp3`); a.loop = true; a.volume = 0;
    a.play().catch(() => { });
    this.fade(a, this.vol.bgm, 1500);
    this.cur = a;
  }
  stopBgm(ms = 600) { if (this.cur) { const a = this.cur; this.fade(a, 0, ms, () => a.pause()); } this.cur = null; this.curName = null; }
  se(name, vol = 1) {
    if (!this.on) return null;
    const a = new Audio(`snd/se-${name}.mp3`); a.volume = Math.min(1, this.vol.se * vol); a.play().catch(() => { });
    return a;
  }
  loop(name, vol = 0.5) {
    if (!this.on) return null;
    const a = new Audio(`snd/se-${name}.mp3`); a.loop = true; a.volume = vol; a.play().catch(() => { }); return a;
  }
  setRain(onOff) {
    if (onOff && !this.rain && this.on) { this.rain = this.loop('ame-loop', 0); this.fade(this.rain, 0.18, 2000); }
    if (!onOff && this.rain) { const r = this.rain; this.fade(r, 0, 800, () => r.pause()); this.rain = null; }
  }
  fade(a, to, ms, done) {
    const from = a.volume, t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / ms);
      a.volume = Math.max(0, Math.min(1, from + (to - from) * k));
      if (k < 1) requestAnimationFrame(step); else done && done();
    };
    requestAnimationFrame(step);
  }
  // 文字送り。音が無効でも文字は出す
  async say(el, text, who = '語り', opt = {}) {
    if (!this.on) { el.textContent = text; return; }
    // 文字送りは、離れて見るテレビに合わせて 1.75 倍ゆっくり（標準 1字 0.08秒）
    const speed = Math.round((opt.speed ?? 45) * 1.75);
    return this.koe.say(el, text, who, { gakki: 'piano', ...opt, speed });
  }
  stopSay() { this.koe.stop(); }
}
export const sound = new Sound();
