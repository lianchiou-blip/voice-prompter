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
  const GRANT = 20000, QUIET = 20000, CLOSE = 1500;   // 等授權、等回應、等前一個關閉的上限（毫秒）
  class Listener {
    // on.text(全文) 一直更新；on.commit() 這一輪定稿；on.state(狀態, 原因)；on.log(文字) 診斷
    constructor(on) { this.on = on; this.want = false; this.rec = null; this.closing = null; this.fails = 0; this.silent = 0; this.pending = null; }
    static get ok() { return !!SR; }
    start(lang) { this.lang = lang; this.want = true; this.fails = this.silent = 0; this.why = null; if (!this.rec && !this.closing) this.open(); }
    stop() { this.want = false; clearTimeout(this.timer); this.close(); this.on.state('idle'); }
    // 丟掉還在路上的辨識結果，馬上重聽
    flush() { this.close(); if (this.want) this.later(60); }
    // 一定要等前一個辨識器真的結束才能開下一個，不然 iPhone 會整個沒反應
    close() {
      const r = this.rec;
      clearTimeout(this.dog); this.emit(); this.rec = null; this.on.commit();
      if (!r) return;
      r.onresult = r.onerror = r.onstart = r.onspeechstart = null;
      const done = () => { if (this.closing !== r) return; clearTimeout(this.closer); this.closing = null; r.onend = null; if (this.want) this.later(60); };
      this.closing = r; r.onend = done;
      this.closer = setTimeout(() => { this.on.log('close timeout'); done(); }, CLOSE);
      try { r.abort(); } catch { done(); }
    }
    later(ms) { clearTimeout(this.timer); this.timer = setTimeout(() => this.want && !this.rec && !this.closing && this.open(), ms); }
    // 結果來得很密時，只處理最新的一筆
    emit() { clearTimeout(this.beat); this.beat = 0; if (this.pending != null) { const t = this.pending; this.pending = null; this.on.text(t); } }
    fail(why) { this.want = false; clearTimeout(this.timer); this.close(); this.on.state('idle', why); }
    watch(ms, act) { clearTimeout(this.dog); this.dog = setTimeout(act, ms); }
    open() {
      const r = this.rec = new SR();
      let prev = '', began = Date.now();
      const quiet = () => this.watch(QUIET, () => {
        this.on.log('no response');
        // 已經啟動、只是沒人說話：不算故障，換一個新的辨識器繼續聽
        this.silent++; this.on.state('retry', 'quiet'); this.close();
      });
      r.lang = this.lang; r.continuous = true; r.interimResults = true; r.maxAlternatives = 1;
      r.onstart = () => { this.on.log('start'); this.on.state('live'); quiet(); };
      r.onspeechstart = () => { this.on.log('speech'); quiet(); };
      r.onresult = e => {
        this.fails = this.silent = 0; quiet();
        const t = join(e.results);
        // iOS 停頓後會把文字清空重來：先把前一段定稿
        if (prev.length > 6 && t.length < prev.length * 0.5) { this.emit(); this.on.commit(); }
        prev = t; this.pending = t;
        if (!this.beat) this.beat = setTimeout(() => this.emit(), 70);
      };
      r.onerror = e => {
        this.on.log('error ' + e.error);
        if (['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported'].includes(e.error)) { this.want = false; this.why = e.error; }
        else if (e.error === 'network') { this.fails++; this.on.state('retry', 'network'); }
      };
      r.onend = () => {
        if (this.rec !== r) return;
        this.on.log('end');
        clearTimeout(this.dog); this.emit(); r.onresult = r.onerror = r.onend = r.onstart = null; this.rec = null; this.on.commit();
        if (!this.want) { this.on.state('idle', this.why); this.why = null; return; }
        if (Date.now() - began < 800) this.fails++;
        if (this.fails > 6) return this.fail('network');
        this.later(this.fails ? 400 * this.fails : 60);
      };
      this.watch(GRANT, () => { this.on.log('no start'); this.fail('stuck'); });
      this.on.log('open');
      try { r.start(); } catch (e) { this.on.log('throw ' + e.name); clearTimeout(this.dog); this.rec = null; if (++this.fails < 6) this.later(500); else this.fail('network'); }
    }
  }
  root.Listener = Listener;
})(self);
