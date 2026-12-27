/* 瀏覽器語音辨識的包裝：各家手機行為不同，這裡統一成「這一輪目前聽到的全文」。 */
(function (root) {
  const SR = root.SpeechRecognition || root.webkitSpeechRecognition;
  // 後一筆的開頭跟前一筆幾乎一樣（只改了幾個字）。開頭兩個字的讀音要相同，才不會把「第一個…」「第二個…」當成同一句
  function grown(last, t) {
    if (t.startsWith(last)) return true;
    const a = [...last.replace(/\s/g, '')], b = [...t.replace(/\s/g, '')], n = a.length, like = root.Engine?.level || ((x, y) => x === y);
    if (n < 2 || b.length < n - 1 || !like(a[0], b[0]) || (n > 2 && !like(a[1], b[1]))) return false;
    const max = n < 4 ? 1 : Math.min(8, Math.floor(n * 0.25));
    let row = b.slice(0, n + max).map((_, j) => j + 1); row.unshift(0);
    for (let i = 1; i <= n; i++) {
      const next = [i];
      for (let j = 1; j < row.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next; if (Math.min(...row) > max) return false;
    }
    return Math.min(...row) <= max;
  }
  // 拆成一個一個音：數字換成念法，「12,850」和「一萬兩千八百五十」才比得起來
  const sounds = t => root.Engine?.tokenize ? root.Engine.tokenize(t, false).map(x => x.ch) : [...t.replace(/\s/g, '')];
  // a 的字依序出現在 b 裡的有幾個（同音、音近都算）
  function common(a, b) {
    const like = root.Engine?.level || ((x, y) => x === y);
    let row = new Array(b.length + 1).fill(0);
    for (const x of a) { const next = [0]; for (let j = 1; j <= b.length; j++) next[j] = Math.max(row[j], next[j - 1], row[j - 1] + (like(x, b[j - 1]) ? 1 : 0)); row = next; }
    return row[b.length];
  }
  // Android 還沒定案的一筆（信心是 0），下一筆常連開頭一起改掉，用寬一點的標準認：七成五以上的字照順序都在
  function redone(last, t, mem) {
    const key = last + '\n' + t, seen = mem.like ||= new Map();
    if (!seen.has(key)) {
      // 英文比單字，不比字母（兩句不同的英文，字母也會有一大半照順序對上）
      const parts = /[\u3400-\u9fff]/.test(last + t) ? sounds : x => x.toLowerCase().split(/\s+/), a = parts(last), n = a.length, b = parts(t);
      // 只有一兩個字時，只認「前面補了一個字」（家好 → 大家好）
      seen.set(key, n < 3 ? b.length > n && common(a, b.slice(0, n + 1)) === n : b.length >= n * 0.7 && common(a, b.slice(0, Math.ceil(n * 1.3) + 2)) >= n * 0.75);
    }
    return seen.get(key);
  }
  // Android 會把同一句越長越多地重複吐出來，有時還回頭改字：後一筆是前一筆的延續時只留後者
  // 排比句（你是怎麼開始的／你是怎麼堅持的）念完時長得也像「改了幾個字」，但它是從頭一個字一個字長出來的。
  // 所以前一筆定稿後才冒出來、一開始並不像的，就記在 mem.own：它是新的一句，之後再像也不能蓋掉前一句
  function join(results, mem, gap = 0) {
    const parts = [];
    let done = false, sure = false;
    for (let i = 0; i < results.length; i++) {
      const t = results[i][0].transcript.trim(), last = parts[parts.length - 1];
      if (t) {
        const more = last && (grown(last, t) || (done && !sure && redone(last, t, mem)));
        if (last && done && (!more || (i >= mem.seen && gap > 600 && sure && !t.startsWith(last)))) mem.own.add(i);
        if (more && !mem.own.has(i)) parts[parts.length - 1] = t; else parts.push(t);
        done = results[i].isFinal; sure = results[i][0].confidence > 0;
      }
    }
    mem.seen = results.length;
    return parts.join(' ');
  }
  // 停頓後送來的文字，開頭跟剛才那段對不上一半：是清空重來，不是改字
  function wiped(prev, t) {
    const a = sounds(prev.slice(0, 80)).slice(0, 24), b = sounds(t.slice(0, 120)).slice(0, 36);
    return common(a, b) < a.length * 0.6;
  }
  const GRANT = 20000, QUIET = 20000, CLOSE = 1500, TAIL = 1200, RETRY = 60000;   // 等授權、等回應、等前一個關閉、等最後幾個字、斷線重試的上限（毫秒）
  class Listener {
    // on.text(全文) 一直更新；on.commit() 這一輪定稿；on.state(狀態, 原因)；on.log(文字) 診斷
    constructor(on) { this.on = on; this.want = false; this.rec = null; this.closing = null; this.fails = 0; this.silent = 0; this.pending = null; this.tail = null; this.badAt = 0;
      root.addEventListener?.('online', () => { if (this.want && !this.rec && !this.closing) this.later(0); });   // 網路一回來就馬上重連
    }
    static get ok() { return !!SR; }
    start(lang) { this.lang = lang; this.want = true; this.settle(); this.fails = this.silent = this.badAt = 0; this.why = null; if (!this.rec && !this.closing) this.open(); }
    stop() { this.want = false; clearTimeout(this.timer); this.close(); this.on.state('idle'); }
    // 溫和地停：辨識會慢半拍，最多再等 1.2 秒把已經說出口的最後幾個字收完，再呼叫 on.done()
    finish() {
      const r = this.rec;
      this.want = false; clearTimeout(this.timer); clearTimeout(this.dog); clearTimeout(this.calm);
      if (!r) { this.close(); return this.on.done(); }
      this.emit(); this.rec = null; this.closing = this.tail = r;
      r.onerror = r.onstart = r.onspeechstart = null; r.onend = () => this.settle(true);
      this.closer = setTimeout(() => this.settle(), TAIL);
      try { r.stop(); } catch { this.settle(); }
    }
    // 不等了，現在就定稿
    settle(ended) {
      const r = this.tail;
      if (!r) return;
      this.tail = null; clearTimeout(this.closer); r.onresult = null; this.emit(); this.on.commit();
      if (ended) { r.onend = null; this.closing = null; if (this.want) this.later(60); } else this.drop(r);
      this.on.done();
    }
    // 丟掉還在路上的辨識結果，馬上重聽
    flush() { this.close(); if (this.want) this.later(60); }
    // 一定要等前一個辨識器真的結束才能開下一個，不然 iPhone 會整個沒反應
    close() {
      const r = this.rec;
      this.settle(); clearTimeout(this.dog); clearTimeout(this.calm); this.emit(); this.rec = null; this.on.commit();
      if (!r) return;
      r.onresult = r.onerror = r.onstart = r.onspeechstart = null;
      this.drop(r);
    }
    drop(r) {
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
      let prev = '', began = Date.now(), at = 0, blank = false, mem = { own: new Set(), seen: 0 };
      const quiet = () => this.watch(QUIET, () => {
        this.on.log('no response');
        // 已經啟動、只是沒人說話：不算故障，換一個新的辨識器繼續聽
        this.silent++; this.on.state('retry', 'quiet'); this.close();
      });
      r.lang = this.lang; r.continuous = true; r.interimResults = true; r.maxAlternatives = 1;
      r.onstart = () => { this.on.log('start'); this.on.state('live'); quiet(); this.calm = setTimeout(() => this.rec === r && this.on.state('steady'), 1500); };
      r.onspeechstart = () => { this.on.log('speech'); quiet(); };
      r.onresult = e => {
        this.fails = this.silent = this.badAt = 0; if (this.rec === r) quiet();
        const now = Date.now(), gap = now - at, had = mem.seen;
        let t = join(e.results, mem, gap);
        // 有時會送來一筆空白（停頓後清空、結束時的最後一筆）：先前聽到的字要留著，等下一筆有字的再判斷
        if (!t) { mem.seen = had; blank = true; return; }
        at = now;
        // iOS 停頓後會把文字清空重來：先把前一段定稿。短句（第一，早睡）清空後長度差不多，要看內容
        if (t && ((prev.length > 6 && t.length < prev.length * 0.5) || (prev && (blank || gap > 500) && wiped(prev, t)))) { this.emit(); this.on.commit(); mem = { own: new Set(), seen: 0 }; t = join(e.results, mem); }
        prev = t; this.pending = t; blank = false;
        if (!this.beat) this.beat = setTimeout(() => this.emit(), 70);
      };
      r.onerror = e => {
        this.on.log('error ' + e.error);
        if (['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported'].includes(e.error)) { this.want = false; this.why = e.error; }
        else if (e.error === 'network') { r.offline = true; this.on.state('retry', 'network'); }
      };
      r.onend = () => {
        if (this.rec !== r) return;
        this.on.log('end');
        clearTimeout(this.dog); clearTimeout(this.calm); this.emit(); r.onresult = r.onerror = r.onend = r.onstart = null; this.rec = null; this.on.commit();
        if (!this.want) { this.on.state('idle', this.why); this.why = null; return; }
        // 斷線：持續重試一分鐘；不是斷線卻一直馬上結束，六次就放棄
        const short = Date.now() - began < 800;
        if (r.offline || short) this.fails++; else this.fails = this.badAt = 0;
        if (r.offline) this.badAt ||= Date.now();
        if (this.badAt ? Date.now() - this.badAt > RETRY : this.fails > 6) return this.fail('network');
        this.later(this.fails ? Math.min(4000, 400 * this.fails) : 60);
      };
      this.watch(GRANT, () => { this.on.log('no start'); this.fail('stuck'); });
      this.on.log('open');
      try { r.start(); } catch (e) { this.on.log('throw ' + e.name); clearTimeout(this.dog); this.rec = null; if (++this.fails < 6) this.later(500); else this.fail('network'); }
    }
  }
  Listener.join = join; Listener.wiped = wiped;   // 給 test.js 用
  root.Listener = Listener;
})(self);
