/* 瀏覽器語音辨識的包裝：各家手機行為不同，這裡統一成「這一輪目前聽到的全文」。 */
(function (root) {
  const SR = root.SpeechRecognition || root.webkitSpeechRecognition;
  // Android 會把同一句越長越多地重複吐出來，後一筆包含前一筆時只留後者
  function join(results) {
    const parts = [];
    for (let i = 0; i < results.length; i++) {
      const t = results[i][0].transcript.trim(), last = parts[parts.length - 1];
      if (!t) continue;
      if (last && t.startsWith(last)) parts[parts.length - 1] = t; else parts.push(t);
    }
    return parts.join(' ');
  }
  class Listener {
    // on.text(全文) 一直更新；on.commit() 表示這一輪定稿；on.state(狀態, 原因)
    constructor(on) { this.on = on; this.want = false; this.rec = null; this.fails = 0; }
    static get ok() { return !!SR; }
    start(lang) { this.lang = lang; this.want = true; this.fails = 0; if (!this.rec) this.open(); }
    stop() { this.want = false; clearTimeout(this.timer); const r = this.rec; this.drop(); if (r) try { r.abort(); } catch {} this.on.state('idle'); }
    // 丟掉還在路上的辨識結果，馬上重聽
    flush() { const r = this.rec; this.drop(); if (r) try { r.abort(); } catch {} if (this.want) this.later(250); }
    drop() { if (this.rec) { this.rec.onresult = this.rec.onerror = this.rec.onend = this.rec.onstart = null; this.rec = null; } this.on.commit(); }
    later(ms) { clearTimeout(this.timer); this.timer = setTimeout(() => this.want && !this.rec && this.open(), ms); }
    open() {
      const r = this.rec = new SR();
      let prev = '', began = Date.now();
      r.lang = this.lang; r.continuous = true; r.interimResults = true; r.maxAlternatives = 1;
      r.onstart = () => this.on.state('live');
      r.onresult = e => {
        this.fails = 0;
        const t = join(e.results);
        // iOS 停頓後會把文字清空重來：先把前一段定稿
        if (prev.length > 6 && t.length < prev.length * 0.5) this.on.commit();
        prev = t; this.on.text(t);
      };
      r.onerror = e => {
        if (['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported'].includes(e.error)) { this.want = false; this.why = e.error; }
        else if (e.error === 'network') { this.fails++; this.on.state('retry', 'network'); }
      };
      r.onend = () => {
        if (this.rec !== r) return;
        this.drop();
        if (!this.want) { this.on.state('idle', this.why); this.why = null; return; }
        if (Date.now() - began < 800) this.fails++;
        if (this.fails > 6) { this.want = false; this.on.state('idle', 'network'); return; }
        this.later(this.fails ? 400 * this.fails : 60);
      };
      try { r.start(); } catch { this.rec = null; this.fails++; if (this.fails < 6) this.later(500); else { this.want = false; this.on.state('idle', 'network'); } }
    }
  }
  root.Listener = Listener;
})(self);
