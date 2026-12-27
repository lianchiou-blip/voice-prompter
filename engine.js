/* 跟稿引擎：把講稿和辨識結果都換成「讀音」再比對，所以辨識成同音字也跟得上。 */
(function (root) {
  const py = root.pinyinPro || (typeof require === 'function' ? require('./pinyin-pro.js') : null);
  const NUM = '零一二三四五六七八九';
  const isHan = c => /[\u3400-\u9fff\uf900-\ufaff]/.test(c);
  const isLatin = c => /[A-Za-z\u00c0-\u024f]/.test(c);

  // 台灣口音常混的音視為同音：ㄓ/ㄗ、ㄔ/ㄘ、ㄕ/ㄙ、ㄥ/ㄣ
  const fuzz = p => p.replace(/^([zcs])h/, '$1').replace(/([ie])ng/, '$1n');
  // 更寬的音近：ㄋ/ㄌ/ㄖ、ㄏ/ㄈ、ㄤ/ㄢ、ㄨㄛ/ㄛ/ㄡ。只用來跟稿，校對時仍算不同字
  const loose = p => p.replace(/^[nr](?=.)/, 'l').replace(/^f/, 'h').replace(/ang$/, 'an').replace(/(uo|ou)$/, 'o');
  const cache = new Map();
  function readings(ch) {
    let r = cache.get(ch);
    if (!r) {
      const c = ch === '兩' || ch === '两' ? '二' : ch;
      let tone = isHan(c) ? py.pinyin(c, { multiple: true, toneType: 'num', type: 'array' }) : [c.toLowerCase()];
      tone = [...new Set(tone.map(fuzz))];
      r = { tone, base: [...new Set(tone.map(t => isHan(c) ? loose(t.replace(/\d$/, '')) : t))] };
      cache.set(ch, r);
    }
    return r;
  }
  const meet = (a, b) => a.some(x => b.includes(x));
  // 3 同字、2 同音同調、1 音近、0 不同
  function level(a, b) {
    if (a === b) return 3;
    const x = readings(a), y = readings(b);
    return meet(x.tone, y.tone) ? 2 : isHan(a) && isHan(b) && meet(x.base, y.base) ? 1 : 0;
  }

  function sayInt(s) {
    if (s.length > 12 || (s.length > 1 && s[0] === '0')) return [...s].map(d => NUM[d]).join('');
    let n = Number(s);
    if (!n) return '零';
    const four = v => {
      let out = '', gap = false;
      [[1000, '千'], [100, '百'], [10, '十'], [1, '']].forEach(([u, name]) => {
        const d = Math.floor(v / u) % 10;
        if (d) { if (gap && out) out += '零'; out += NUM[d] + name; gap = false; } else gap = true;
      });
      return out;
    };
    let out = '', first = true, need = false;
    [[1e8, '億'], [1e4, '萬'], [1, '']].forEach(([u, name]) => {
      const v = Math.floor(n / u) % 1e4;
      if (v) { if (!first && (v < 1000 || need)) out += '零'; out += four(v) + name; first = false; need = false; }
      else if (!first) need = true;
    });
    return out.replace(/^一十/, '十');
  }
  function sayNumber(raw, next) {
    const pct = /[%％]$/.test(raw);
    const [i, f] = raw.replace(/[,%％]/g, '').split('.');
    const year = !f && !pct && i.length === 4 && (next === '年' || /^(19|20)/.test(i));
    let out = year ? [...i].map(d => NUM[d]).join('') : sayInt(i);
    if (f) out += '點' + [...f].map(d => NUM[d]).join('');
    return (pct ? '百分之' : '') + out;
  }

  // 每個 token = 一個會念出來的音；s/e 是它在原文的位置。括號裡的是提示，不用念。
  function tokenize(text, notes = true) {
    const src = String(text).replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xfee0));
    const re = /【[^】\n]*】|\[[^\]\n]*\]|（[^）\n]*）|\([^)\n]*\)|\d[\d,]*(?:\.\d+)?[%％]?|[\s\S]/g;
    const out = [];
    let m, prevEnd = -1;
    const push = (ch, s, e) => {
      const last = out[out.length - 1];
      out.push({ ch, s, e, sp: !!last && isLatin(ch) && isLatin(last.ch) && s !== prevEnd });
      prevEnd = e;
    };
    const walk = (str, off) => {
      re.lastIndex = 0;
      const r = new RegExp(re.source, 'g');
      let k;
      while ((k = r.exec(str))) {
        const t = k[0], s = off + k.index, e = s + t.length;
        if (t.length > 1 && /^[【\[（(]/.test(t)) { if (!notes) walk(t.slice(1, -1), s + 1); }
        else if (/^\d/.test(t)) for (const c of sayNumber(t.replace(/,+$/, ''), str[k.index + t.length])) push(c, s, e);
        else if (isHan(t) || isLatin(t)) push(t, s, e);
      }
    };
    walk(src, 0);
    return out;
  }

  // 英文字大約幾個音節：數母音群，扣掉不發音的字尾（make、makes、liked）
  function syllables(w) {
    const n = (w.match(/[aeiouy\u00c0-\u024f]+/g) || []).length;
    const mute = (/[^aeiouy]e$/.test(w) && !/[^aeiouy]le$/.test(w)) || /[^aeiouytd]ed$/.test(w) || /[^aeiouyszxcgh]es$/.test(w);
    return Math.max(1, n - (mute ? 1 : 0));
  }
  // 每個 token 念起來佔幾拍：中文一個字一拍；英文一個字母一個 token，整個字有幾個音節就分幾拍，縮寫（GPT）一個字母一拍
  function beats(tokens) {
    const out = new Array(tokens.length).fill(1);
    for (let a = 0; a < tokens.length;) {
      let b = a + 1;
      if (isLatin(tokens[a].ch)) {
        while (b < tokens.length && isLatin(tokens[b].ch) && !tokens[b].sp && tokens[b].s === tokens[b - 1].e) b++;
        const w = tokens.slice(a, b).map(t => t.ch).join('');
        const caps = (w.match(/[A-Z]{2,5}(?![a-z])/g) || []).join('').length, rest = w.replace(/[A-Z]{2,5}(?![a-z])/g, '');
        const n = caps + (rest ? syllables(rest.toLowerCase()) * 0.5 + rest.length * 0.18 : 0);   // strength 和 idea 音節數差很多，念起來沒差那麼多：音節、字母各算一半
        for (let i = a; i < b; i++) out[i] = n / (b - a);
      }
      a = b;
    }
    return out;
  }

  // 沒有標點的長句，依詞界切成大約 13 個字一段，優先斷在「但是、所以、如果」這類詞前面
  const LONG = 24, FIT = 13;
  const joint = /^(但是|可是|不過|然後|所以|因為|而且|如果|結果|後來|其實|因此|或者|並且|雖然|只要|當|而|那)$/, clingy = /^[的了嗎呢吧啊喔們地得著過]/;
  const cutter = typeof Intl === 'object' && Intl.Segmenter ? new Intl.Segmenter('zh-Hant', { granularity: 'word' }) : null;
  function chop(text, tokens, l) {
    const n = l.b - l.a, wide = [0];
    for (let i = 0; i < n; i++) { const c = tokens[l.a + i].ch; wide.push(wide[i] + (/^[a-z]/i.test(c) ? (c.length + 1) / 2 : 1)); }
    if (wide[n] <= LONG) return [l];
    const starts = new Map();
    if (cutter) for (const w of cutter.segment(text.slice(l.s, l.e))) starts.set(l.s + w.index, w.segment);
    const best = [0], from = [0];
    for (let j = 1; j <= n; j++) {
      best[j] = Infinity;
      const t = tokens[l.a + j], w = j < n && (cutter ? starts.get(t.s) : t.ch);
      if (j < n && (!w || clingy.test(w) || t.s === tokens[l.a + j - 1].s)) continue;
      for (let i = 0; i < j; i++) {
        const c = best[i] + (wide[j] - wide[i] - FIT) ** 2 + (wide[j] - wide[i] > 20 ? 1e4 : 0) - (joint.test(w) ? 14 : 0);
        if (c < best[j]) { best[j] = c; from[j] = i; }
      }
    }
    const out = [];
    for (let j = n; j > 0; j = from[j]) { const i = from[j]; out.unshift({ ...l, a: l.a + i, b: l.a + j, s: i ? tokens[l.a + i].s : l.s, e: j < n ? tokens[l.a + j].s : l.e }); }
    return out;
  }

  // 切成提詞／字幕用的短句；p 是段落編號，a/b 是 token 範圍
  function splitLines(text, tokens, whole) {
    const lines = [];
    let para = 0, start = 0, depth = 0;
    const cut = end => {
      if (text.slice(start, end).trim()) lines.push({ s: start, e: end, p: para });
      start = end;
    };
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if ('【（([「『《“'.includes(c)) depth++;
      if ('】）)]」』》”'.includes(c)) depth = Math.max(0, depth - 1);
      if (c === '\n') { cut(i); start = i + 1; para++; depth = 0; continue; }
      const dot = c === '.' && /^(\s|$)/.test(text.slice(i + 1, i + 2)) && /[a-z]{2}$/i.test(text.slice(Math.max(start, i - 2), i)) && !/\b(mr|mrs|ms|dr|vs|st|no|etc)$/i.test(text.slice(Math.max(start, i - 4), i));
      const stop = dot || '。！？!?；;…'.includes(c), comma = '，,：:'.includes(c) && !/\d/.test(text[i + 1] || '');
      if (stop || (comma && !depth)) {
        let j = i + 1;
        while (j < text.length && '。！？!?；;…」』”）)'.includes(text[j])) { if ('」』”）)'.includes(text[j])) depth = Math.max(0, depth - 1); j++; }
        cut(j); i = j - 1;
      }
    }
    cut(text.length);
    let t = 0;
    for (const l of lines) {
      l.a = t;
      while (t < tokens.length && tokens[t].s < l.e) t++;
      l.b = t;
    }
    // 太短的句子併回同段前一句
    const out = [];
    for (const l of lines) {
      const q = out[out.length - 1];
      if (q && q.p === l.p && (l.b - l.a < 4 || q.b - q.a < 4) && l.b - q.a <= 16) { q.e = l.e; q.b = l.b; }
      else out.push(l);
    }
    return whole ? out : out.flatMap(l => chop(text, tokens, l));
  }

  const TAIL = 20, LETTER = 0.6;      // 每次拿最後 20 個音去比；英文一個字母只算 0.6 個音，不然念一個 Instagram 就像對上九個字
  const heft = t => isLatin(t.ch) ? LETTER : 1;
  // near 往前一點、skip 跳句、back 倒回、wide 全文找、lost 幾個字對不上就開始全文找
  // hop／far：跳到附近／跳到遠處，至少要對上幾個字。脫稿時常會講到稿子裡也有的詞，只對上一個詞不能動
  const FEEL = {
    steady: { near: 4, skip: 7, back: 10, wide: 14, lost: 10, hop: 5, far: 8, back2: 10, tol: 2, slope: 0.12 },
    flexible: { near: 3.2, skip: 5.4, back: 8, wide: 11, lost: 6, hop: 4, far: 7, back2: 9, tol: 4, slope: 0.25 },
  };
  class Tracker {
    constructor(tokens, feel) { this.f = FEEL[feel] || FEEL.flexible; this.t = tokens; this.pos = 0; this.miss = 0; this.seen = 0; this.wideAt = 0; this.since = 0; this.at = 0; this.trail = [[0, 0]]; this.leap = null;
      let n = 0; this.open = tokens.map((t, i) => n += !i || t.s - tokens[i - 1].e > (t.sp ? 1 : 0) ? 1 : 0); }      // 到這個字為止有幾個句子開頭（前面是標點或換行）
    get lost() { return this.miss >= 10; }
    // had：接著念時，這一輪之前已經聽到幾個字
    seek(pos, had = 0) { this.pos = Math.max(0, Math.min(this.t.length, pos)); this.miss = 0; this.seen = 0; this.since = 0; this.at = had; this.trail = [[had, this.pos]]; this.leap = null; }
    // 念到第 i 個字的時候，最遠到過講稿的哪裡
    reached(i) { let far = -1; for (const [at, p] of this.trail) if (at <= i + 2 && p > far) far = p; return far; }
    // 跳到很遠的地方要對上幾個字。連著標點後面的下一句也對上，是真的在念稿；從一句開頭對上的也可能是跳句（開頭一兩個字可能聽錯）；
    // 只對上句子中間的詞，多半是閒聊剛好提到
    far(start, end) { const o = this.open; return this.f.far + (o[end - 1] > o[start + 1] ? 0 : o[start] > (start > 2 ? o[start - 3] : 0) ? 2 : 4); }
    // heard：這一輪到目前為止聽到的 token。回傳 null 或 {pos, back, from, cut}
    feed(heard) {
      const fresh = Math.max(0, heard.length - this.seen);
      this.seen = heard.length;
      this.at = Math.min(this.at, heard.length); this.since = heard.length - this.at;      // 離上次對上講稿的那個字（at），又聽到幾個字。用位置相減，尾巴被改掉也不會算錯
      let base = heard.length;
      for (let n = 0; base > 0 && n < TAIL && heard.length - base < 36;) n += heft(heard[--base]) < 1 ? 0.55 : 1;
      const h = heard.slice(base);
      if (h.length < 2) return null;
      const pos = this.pos;
      let hit = this.scan(h, Math.max(0, pos - 60), Math.min(this.t.length, pos + 60), false);
      // 剛跳到後面：同時看看現在念的是不是接得上跳之前的地方，比較像就回去
      if (this.leap) { const home = this.scan(h, Math.max(0, this.leap.pos - 4), Math.min(this.t.length, this.leap.pos + 30), false); if (home && home.end < pos && (!hit || home.raw > hit.raw)) hit = home; }
      // 全文搜尋比較花力氣，每多聽到 4 個字才找一次
      if (!hit && this.miss + fresh >= this.f.lost && Math.abs(heard.length - this.wideAt) >= 4) { this.wideAt = heard.length; hit = this.scan(h, 0, this.t.length, true); }
      if (!hit) { this.miss += fresh; return null; }
      this.miss = 0;
      if (hit.end === pos) { this.at = Math.min(this.at, heard.length - hit.rest); return null; }
      const back = hit.end < pos, at = heard.length - hit.rest;
      this.pos = hit.end;
      if (!back) {
        if (hit.start - pos > 8) this.leap = { pos, at }; else if (this.leap && at - this.leap.at > 12) this.leap = null;
        this.at = at; this.trail.push([at, hit.end]);
        return { pos: hit.end, back, from: hit.start, cut: base + hit.h0 };
      }
      // 剛開始重念時只聽到三四個字，對上的位置可能差幾個字，附近都試一次、挑最像的。
      // 分數封頂：很久以前念過的一長串一定很像，不能因此蓋過剛剛重念的這幾個字
      let r = null;
      for (let rest = 0; rest <= hit.rest; rest++) for (let e = Math.max(1, hit.end - 6); e <= Math.min(pos, hit.end + 6); e++) {
        const x = this.restart(heard, heard.length - rest, e), v = Math.min(x.best, 8) - rest * 1.5 - Math.abs(e - hit.end) * 0.05;
        if (!r || v > r.v) r = { ...x, v, e };
      }
      if (r.e >= pos) { this.pos = pos; this.miss += fresh; return null; }      // 其實還停在原地（多半是閒聊講到前面的詞），不算重念
      // 真的倒回重念：在那之前已經念過這裡了。如果是一路接著念過來、只是尾巴幾個字被辨識器改掉，
      // 或剛才誤跳到後面、現在接回原處，都不是重念，不能在句子中間切成兩輪（會掉字）
      const { leap } = this, resumed = leap && Math.abs(r.from - leap.pos) <= 3;
      if (resumed || r.from >= this.reached(r.cut) - 3 || r.cut < this.trail[0][0] - 3) {
        if (!resumed && pos - r.e <= 4) { this.pos = pos; return null; }
        this.pos = r.e; this.leap = null; this.at = heard.length - hit.rest;
        this.trail = this.trail.filter(x => x[1] < r.e); this.trail.push([heard.length - hit.rest, r.e]);
        return { pos: r.e, back, same: true };
      }
      this.pos = r.e; this.leap = null;
      this.at = Math.max(0, heard.length - r.cut - hit.rest);
      this.trail = [[0, r.from], [this.at, r.e]];
      return { pos: r.e, back, from: r.from, cut: r.cut };
    }
    // 倒回時找出「從哪個字開始重念」：從剛對上的地方往回一字一字比，連續幾個字對不上就是重念的起點。
    // 只看比對路徑會從前一句中間切開，前一句的字幕就掉字
    restart(heard, m, end) {
      const M = Math.min(m, 160), N = Math.min(end, 160), DROP = 3.5;
      let prev = [0], best = 0, cut = m, from = end;
      for (let j = 1; j <= N && j <= DROP; j++) prev[j] = -j;
      for (let i = 1; i <= M; i++) {
        const row = []; let live = false;
        for (let j = 0; j <= N; j++) {
          let s = prev[j] != null ? prev[j] - 1 : -99;
          if (j && row[j - 1] != null) s = Math.max(s, row[j - 1] - 1);
          if (j && prev[j - 1] != null) {
            const L = level(heard[m - i].ch, this.t[end - j].ch), d = prev[j - 1] + (L > 1 ? 2 : L ? 1.2 : -1.5);
            if (d > s) s = d;
            if (L && d >= s && d > best) { best = d; cut = m - i; from = end - j; }
          }
          if (s >= best - DROP) { row[j] = s; live = true; }
        }
        if (!live) break;
        prev = row;
      }
      return { cut, from, best };
    }
    scan(h, lo, hi, wide) {
      const m = h.length, n = hi - lo, pos = this.pos;
      let prev = new Array(n + 1).fill(null), best = null, rival = 0;
      // 連續對不上就放棄這條路徑，免得脫稿時被前文的高分一路帶著漂走
      const w = h.map(heft);
      const alive = (c, cost) => c && c.s > cost && c.s - cost >= c.top - 6;
      for (let i = 1; i <= m; i++) {
        const row = new Array(n + 1).fill(null);
        for (let j = 1; j <= n; j++) {
          const L = level(h[i - 1].ch, this.t[lo + j - 1].ch);
          let c = null;
          const d = prev[j - 1], u = prev[j], l = row[j - 1];
          if (L) {
            const g = L > 1 ? 2 : 1.2, ahead = lo + j > pos ? 1 : 0;
            c = d ? { s: d.s + g, top: Math.max(d.top, d.s + g), r: d.r + 1, m: d.m + 1, w: d.w + w[i - 1], a: d.a + ahead, o: d.o, j0: d.j0, i0: d.i0 } : { s: g, top: g, r: 1, m: 1, w: w[i - 1], a: ahead, o: 0, j0: j - 1, i0: i - 1 };
          } else if (alive(d, 1.5)) c = { ...d, s: d.s - 1.5, r: 0 };
          if (alive(u, 1) && (!c || u.s - 1 > c.s)) c = { ...u, s: u.s - 1, r: 0 };
          if (alive(l, 1) && (!c || l.s - 1 > c.s)) c = { ...l, s: l.s - 1, r: 0 };
          row[j] = c;
          if (c && L && i >= m - 3) {
            const start = lo + c.j0, end = lo + j, skip = Math.max(0, start - pos);
            // 剛聽到的這幾個字，跟前面念過的地方有多像（可能是從句首重念）
            if (end < pos) rival = Math.max(rival, c.s - c.o - (m - i) * 0.6);
            let need = this.f.near, cost = (m - i) * 0.6;
            if (end < pos) { need = this.f.back; cost += 2 + (pos - end) * 0.04; }      // 回頭重念：證據要夠
            else if (skip > 2) { need = this.f.skip + Math.min(skip, 60) * 0.08; cost += skip * 0.06; } // 跳句
            if (wide) need = this.f.wide;
            // 剛剛跳到後面，現在念的又接得上跳之前的地方：剛才是誤跳，快點回去
            const home = end < pos && this.leap && Math.abs(start - this.leap.pos - 1) <= 4 && c.w >= 5 && c.m >= Math.max(i - c.i0, j - c.j0) * 0.7;
            if (home) { need = 4.5; cost = (m - i) * 0.6; }
            const far = end < pos || skip > 8, span = Math.max(i - c.i0, j - c.j0);
            // 照稿念但聽不清楚時，聽到的字數和稿子前進的字數差不多，這種跳躍可以放心跟；脫稿不會剛好對上
            const lead = end - pos, said = this.since - (m - i), paced = !wide && lead > 2 && said <= 40 && Math.abs(lead - said) <= this.f.tol + said * this.f.slope && c.m >= 3 && c.m >= span * 0.6;
            if (paced) { need = Math.min(need, 4.5); cost = (m - i) * 0.6; }
            else if (home) ;
            else if (far ? (end < pos ? (c.w + c.m) / 2 < this.f.back2 : c.w < this.far(start, end)) || c.m < span * 0.7 : skip > 2 ? c.m < this.f.hop : end - pos > 2 && c.a < (end - pos) * 0.55) continue;
            const s = c.s - cost;
            if (c.s >= need && c.m >= 2 && (c.r >= 2 || Math.abs(end - pos) <= 1) && (!best || s > best.score)) best = { score: s, start, end, h0: c.i0, rest: m - i, raw: c.s - c.o - (m - i) * 0.6 };
          }
        }
        // 之前就聽到的字得的分數記在 o，等一下只比「剛聽到的字」
        if (i === m - this.since) for (const c of row) if (c) c.o = c.s;
        prev = row;
      }
      // 「第一個方法」重念時也很像「第二個方法」：前面念過的地方一樣像或更像，就先不往後跳，等多聽幾個字
      // 辨識器常漏掉幾個字，念得越久誤差越大，只要是從剛剛念過的地方一路接過來的，容許的差距就跟著放寬，不然副歌會一直等下去
      if (best && best.end - pos > this.since - best.rest + 1 + (best.start < pos - 2 ? this.since * 0.15 : 0) && rival >= best.raw - 0.5) return null;
      return best;
    }
  }

  // 事後逐字比對：heard 整段對到講稿 [a,b)，兩端的講稿可以沒念到
  function align(script, heard, a, b) {
    const m = heard.length, n = b - a, W = n + 1;
    // 每組字只比一次、做成表，長稿才不會卡住
    const index = (list, from, len) => { const map = new Map(), ids = new Int32Array(len); for (let i = 0; i < len; i++) { const c = list[from + i].ch; if (!map.has(c)) map.set(c, map.size); ids[i] = map.get(c); } return [ids, [...map.keys()]]; };
    const [hid, hc] = index(heard, 0, m), [sid, sc] = index(script, a, n), S = sc.length, gain = new Float32Array(hc.length * S), G = [-1.2, 0.8, 2, 2.2];
    hc.forEach((x, i) => sc.forEach((y, j) => { gain[i * S + j] = G[level(x, y)]; }));
    const dir = new Uint8Array((m + 1) * W);
    let prev = new Float32Array(W), cur = new Float32Array(W);
    for (let i = 1; i <= m; i++) {
      const row = hid[i - 1] * S, o = i * W, del = i === m ? 0 : 1;
      cur[0] = -i; dir[o] = 2;
      for (let j = 1; j <= n; j++) {
        let s = prev[j - 1] + gain[row + sid[j - 1]], k = 1;
        if (prev[j] - 1 > s) { s = prev[j] - 1; k = 2; }
        if (cur[j - 1] - del > s) { s = cur[j - 1] - del; k = 3; }
        cur[j] = s; dir[o + j] = k;
      }
      [prev, cur] = [cur, prev];
    }
    const ops = [];
    let i = m, j = n;
    while (i > 0) {
      const k = dir[i * W + j];
      if (k === 1) { const L = level(heard[i - 1].ch, script[a + j - 1].ch); ops.push({ k: L >= 2 ? 'ok' : 'sub', si: a + j - 1, hi: i - 1 }); i--; j--; }
      else if (k === 2) { ops.push({ k: 'ins', si: a + j, hi: i - 1 }); i--; }
      else { ops.push({ k: 'del', si: a + j - 1 }); j--; }
    }
    return ops.reverse();
  }

  // 句子念到一半又從頭念：前面那半句（連同中間的「呃」）不算。回傳要拿掉的 [a,b)
  function restarts(ops, heard, lines, script) {
    const list = ops.filter(o => o.hi != null), si = new Map(), out = [], alike = (x, y) => y < heard.length && x >= 0 && level(heard[x].ch, heard[y].ch) >= 2;
    for (const o of list) if (o.k !== 'ins') si.set(o.hi, o.si);
    const head = i => si.has(i) && lines.some(l => l.a === si.get(i));
    // 句首短短幾個字馬上重來（今天、今天天氣…），講稿本來就有重複的不算
    for (let a = 0; a < heard.length; a++) if (head(a)) for (let n = 6; n >= 2; n--) {
      let k = 0, um = 0;
      for (; um <= 2; um++) { if (um && si.has(a + n + um - 1)) { um = 3; break; } for (k = 0; k < n && alike(a + k, a + n + um + k);) k++; if (k === n) break; }
      if (um > 2) continue;
      const q = si.get(a); let twice = q + n * 2 <= script.length;
      for (k = 0; twice && k < n; k++) twice = level(script[q + k].ch, script[q + n + k].ch) >= 2;
      if (!twice) { out.push({ a, b: a + n + um, z: a + n * 2 + um }); a += n + um; }
      break;
    }
    for (let a = 0; a < heard.length; a++) {
      if (si.has(a) || out.some(x => a >= x.a && a < x.z)) continue;
      let b = a; while (b < heard.length && !si.has(b)) b++;
      const n = b - a;
      let same = 0; while (same < n && alike(a + same, b + same)) same++;
      let hit = same >= 2 && same >= n * 0.7 && (same >= 3 || head(b));
      // 比對時可能配到前一次的前幾個字、後一次的後幾個字，挪回去看是不是同一段重複
      for (let um = 0; um <= 2 && !hit; um++) {   // um：中間夾幾個「呃」
        const m = n - um;
        if (m < 2 || m < um * 2) break;
        for (let x = a; !hit && x >= a - m; x--) { let k = 0; while (k < m && alike(x + k, x + n + k)) k++; hit = k === m && (m >= 3 || head(x) || head(x + n)); }
      }
      if (hit) out.push({ a, b });
      a = b;
    }
    return out;
  }

  // 找出「講稿沒有、多說的一整段話」：連續對不上講稿的字超過 7 個。回傳 [{a,b,after,before}]，a/b 是聽到的字的範圍
  function asides(ops, heard, lines, again, script) {
    const list = ops.filter(o => o.hi != null), si = new Map(), found = [];
    for (const o of list) if (o.k !== 'ins') si.set(o.hi, o.si);
    let c = null;
    const close = () => { if (c && c.best >= 7) found.push(c); c = null; };
    for (const o of list) {
      if (o.k === 'ins') { c ||= { a: o.hi, b: o.hi, s: 0, best: 0 }; c.s++; if (c.s >= c.best) { c.best = c.s; c.b = o.hi + 1; } }
      else if (c) { c.s += o.k === 'sub' ? 0.2 : -1.5; if (c.s < c.best - 6) close(); }
    }
    close();
    const lineOf = i => i == null ? null : lines.findIndex(l => l.b > i), ends = i => i != null && lines.some(l => l.b === i + 1), out = [];
    for (const g of found) {
      let { a, b } = g;
      // 閒聊和講稿開頭用到同一個字時，邊界可能差幾個字：挪到剛好是句尾的地方
      if (a > 0 && !ends(si.get(a - 1))) {
        let d = 0, hit = 0;
        while (d < 8 && a - d > 0 && heard[a - d - 1].ch === heard[b - d - 1].ch) { d++; if (a - d === 0 || ends(si.get(a - d - 1))) { hit = -d; break; } }
        for (d = 0; !hit && d < 8 && b + d < heard.length && heard[a + d].ch === heard[b + d].ch; ) { d++; if (ends(si.get(b + d - 1))) hit = d; }
        a += hit; b += hit;
      }
      if (again && a <= 8) a = 0;
      let p = a - 1, q = b;
      while (p >= 0 && !si.has(p)) p--;
      while (q < heard.length && !si.has(q)) q++;
      // 閒聊裡剛好有下一句的字（「我跟你們說」的「你」），會把下一句的開頭搶走：把字還給講稿
      if (si.has(q) && q === b) {
        let k = si.get(q) - 1; const low = si.has(p) ? si.get(p) : -1;
        while (k > low && b - 1 > a && level(heard[b - 1].ch, script[k].ch) >= 2) { b--; k--; }
        // 上一句的結尾也一樣
        let f = low + 1;
        while (si.has(p) && p === a - 1 && f <= k && !lines.some(l => l.a === f) && b - 1 > a && level(heard[a].ch, script[f].ch) >= 2) { a++; f++; }
      }
      const after = lineOf(si.get(p)), before = lineOf(si.get(q));
      if (after != null && after === before) continue;   // 插在一句話中間：留在那一句裡，順序才對
      out.push({ a, b, after, before });
    }
    return out;
  }

  // 「等一下我講錯了，重來一次」這類話。講稿裡本來就有的不算，由呼叫的地方判斷
  const OOPS = /[重從]來一[次遍]|重來|重[新講說念唸錄拍](?:一[次遍])?|再[來念唸講說錄]?一[次遍]|[講說念唸]錯|錯了|不對|等一?下|等等|抱歉|不好意思|對不起|卡住|(?<![a-z])ng(?![a-z])|sorry/gi;
  function oops(heard) {
    const at = [], out = []; let str = '';
    heard.forEach((t, i) => { for (const c of t.ch) { at.push(i); str += c; } });
    for (const m of str.matchAll(OOPS)) {
      const a = at[m.index], b = at[m.index + m[0].length - 1] + 1, q = out[out.length - 1];
      if (q && a - q.b <= 6) q.b = b; else out.push({ a, b });
    }
    return out;
  }
  // 同一輪裡「念一半或念完 → 講錯了重來 → 從頭念」：在重念的地方切成兩輪，中間那句話另外列出、預設不放字幕
  function retakes(script, lines, runs) {
    const out = [], said = [], part = (heard, run, a, b) => ({ text: heard.slice(a, b).map(t => (t.sp ? ' ' : '') + t.ch).join('').trim(), times: run.times.slice(a, b) });
    // 跟稿時已經切開，但「重來一次」有幾個字留在後面那輪的開頭：還給前一輪
    const list = [];
    for (let run of runs) {
      const prev = list[list.length - 1], head = prev ? tokenize(run.text, false) : [], tail = prev ? tokenize(prev.text, false).slice(-12) : [];
      const m = prev && oops(tail.concat(head.slice(0, 14))).find(x => x.b > tail.length), n = m ? m.b - tail.length : 0;
      if (n && n < head.length) {
        const si = align(script, head, Math.max(0, run.from - 6), Math.min(script.length, Math.max(run.to, run.from) + 25)).filter(o => o.k === 'ok' && o.hi < n).length;
        if (si <= n * 0.5) { const p = part(head, run, 0, n); list[list.length - 1] = { ...prev, text: prev.text + p.text, times: prev.times.concat(p.times) }; run = { ...run, ...part(head, run, n, head.length) }; }
      }
      list.push(run);
    }
    for (let run of list) for (let guard = 0; ; guard++) {
      const heard = tokenize(run.text, false), marks = guard < 60 ? oops(heard) : [];
      let hit = null;
      if (marks.length) {
        const ok = new Map();
        for (const o of align(script, heard, Math.max(0, run.from - 6), Math.min(script.length, Math.max(run.to, run.from) + 25))) if (o.k === 'ok') ok.set(o.hi, o.si);
        const oks = (a, b) => { let n = 0; for (let i = a; i < b; i++) if (ok.has(i)) n++; return n; }, same = (x, y) => level(heard[x].ch, heard[y].ch) >= 2;
        for (const { a, b } of marks) {
          if (oks(a, b) > (b - a) * 0.6) continue;                       // 講稿本來就有這幾個字
          // q：重念從哪個字開始；x：第一次是從哪個字開始；e：第一次念到哪裡
          for (let q = b; q <= Math.min(heard.length - 2, b + 10); q++) for (let x = Math.max(0, a - 45); x < a - 1; x++) {
            if (!same(x, q)) continue;
            let m = 0, miss = 0, good = 0;
            for (let k = 0; x + k < a && q + k < heard.length; k++) { if (same(x + k, q + k)) { good++; m = k + 1; } else if (++miss > 1 + k * 0.2) break; }
            const si = ok.get(x) ?? ok.get(q), head = lines.some(l => l.a === si), gap = a - x - m, v = good - (q - b) * 0.3 - gap * 0.3;
            if (good < 2 || (good < 4 && !head) || gap > 12 || oks(x + m, a) > good * 0.34 || oks(b, q) > 2) continue;
            if (oks(x, x + m) + oks(q, q + m) > m * 1.4) continue;       // 兩段都各自對得上講稿：是前後兩句長得像，不是重念
            if (!hit || v > hit.v) hit = { v, x, e: x + m, q, si: ok.get(x) ?? null, sq: ok.get(q) ?? null };
          }
          if (hit) break;
        }
      }
      if (!hit) { out.push(run); break; }
      const { e, q } = hit;
      const start = Math.min(hit.si ?? hit.sq ?? run.from, hit.sq ?? hit.si ?? run.from), li = Math.max(0, lines.findIndex(l => l.b > start));
      if (e > 0) out.push({ ...run, ...part(heard, run, 0, e), to: Math.min(run.to, start + e - hit.x) });
      said.push({ run: -1, key: 'x' + run.times[e], text: part(heard, run, e, q).text, t0: run.times[e], t1: run.times[q - 1], after: li, before: null, at: li, off: true });
      run = { ...run, ...part(heard, run, q, heard.length), from: start };
    }
    return { runs: out, said };
  }

  // runs：[{from,to,text,times}]，每次倒回去重念就是新的一輪。回傳每一句的所有版本與建議採用的版本
  function review(text, runs) {
    const script = tokenize(text), lines = splitLines(text, script);
    const cut = retakes(script, lines, runs), takes = lines.map(() => []), extras = cut.said;
    runs = cut.runs;
    runs.forEach((run, ri) => {
      const heard = tokenize(run.text, false);
      if (!heard.length) return;
      const lo = Math.max(0, run.from - 6), hi = Math.min(script.length, Math.max(run.to, run.from) + 25), said = t => t.map(x => (x.sp ? ' ' : '') + x.ch).join('').trim();
      let ops = align(script, heard, lo, hi);
      // 依序拿掉：重頭的半句 → 多說的話，每拿掉一批就重新比對。left 是留下的字在 heard 裡的位置
      let left = heard.map((_, i) => i);
      const drop = list => {
        left = left.filter(i => !list.some(x => i >= x.a && i < x.b));
        ops = left.length ? align(script, left.map(i => heard[i]), lo, hi) : [];
      };
      const again = restarts(ops, heard, lines, script);
      if (again.length) drop(again);
      const more = asides(ops, left.map(i => heard[i]), lines, ri > 0, script).map(x => ({ ...x, a: left[x.a], b: left[x.b - 1] + 1 }));
      if (more.length) {
        drop(more);
        for (const x of more) extras.push({ run: ri, key: 'x' + run.times[x.a], text: said(heard.slice(x.a, x.b)), t0: run.times[x.a], t1: run.times[x.b - 1], after: x.after, before: x.before, at: x.before ?? (x.after != null ? x.after + 1 : Math.max(0, lines.findIndex(l => l.b > run.from))),
          off: ((x.b === heard.length && ri < runs.length - 1) || (!x.a && ri > 0)) && oops(heard.slice(x.a, x.b)).length > 0 });
      }
      ops = ops.map(o => o.hi == null ? o : { ...o, hi: left[o.hi] });
      const byLine = new Map();
      let li = lines.findIndex(l => l.b > run.from);
      if (li < 0) li = lines.length - 1;
      const first = ops.find(o => o.k === 'ok' || o.k === 'sub');
      if (first) li = lines.findIndex(l => l.b > first.si);
      for (const o of ops) {
        if (o.k !== 'ins') while (li < lines.length - 1 && lines[li].b <= o.si) li++;
        if (!byLine.has(li)) byLine.set(li, []);
        byLine.get(li).push(o);
      }
      const spoken = new Set([...byLine].filter(([, v]) => v.some(o => o.k === 'ok' || o.k === 'sub')).map(([k]) => k));
      for (const [k, list] of byLine) {
        const l = lines[k], hits = list.filter(o => o.k === 'ok' || o.k === 'sub');
        // half：這次只念了半句，而且前後的句子都沒接著念（從中間切開、念到一半又重來）
        const half = !!hits.length && ((!spoken.has(k - 1) && hits[0].si > l.a) || (!spoken.has(k + 1) && hits.at(-1).si < l.b - 1));
        const ok = list.filter(o => o.k === 'ok').length, used = list.filter(o => o.hi != null);
        if (!used.length || (!ok && l.b > l.a && used.length < 3)) continue;
        takes[k].push({ run: ri, half, cover: ok / Math.max(1, l.b - l.a), t0: run.times[used[0].hi], t1: run.times[used[used.length - 1].hi], ...compose(text, script, l, list, heard) });
      }
    });
    const out = lines.map((l, k) => {
      const ts = takes[k];
      let pick = -1;
      // 用最後一次；但最後一次只念半句、前面有完整的，就用完整的那次
      const whole = ts.some(t => t.cover >= 0.5 && !t.half);
      ts.forEach((t, i) => { if (t.cover >= 0.5 && !(whole && t.half)) pick = i; });
      if (pick < 0) ts.forEach((t, i) => { if (pick < 0 || t.cover >= ts[pick].cover) pick = i; });
      return { ...l, text: text.slice(l.s, l.e).trim(), silent: l.a === l.b, takes: ts, pick };
    });
    out.extras = extras;
    return out;
  }

  function compose(text, script, l, ops, heard) {
    const state = new Map(), ins = new Map();
    const word = o => (heard[o.hi].sp ? ' ' : '') + heard[o.hi].ch;
    for (const o of ops) {
      if (o.k === 'ins') ins.set(o.si, (ins.get(o.si) || '') + word(o));
      else state.set(o.si, o.k === 'sub' ? word(o) : o.k);
    }
    const read = [], orig = [];
    const add = (arr, t, k) => { if (!t) return; const q = arr[arr.length - 1]; if (q && q.k === k) q.t += t; else arr.push({ t, k }); };
    let at = l.s, i = l.a;
    const gap = to => { const g = text.slice(at, to); add(orig, g, ''); add(read, g.replace(/【[^】\n]*】|\[[^\]\n]*\]|（[^）\n]*）|\([^)\n]*\)/g, ''), ''); at = to; };
    while (i < l.b) {
      let j = i + 1;
      while (j < l.b && script[j].s === script[i].s) j++;       // 同一個數字拆成的多個音要一起處理
      gap(script[i].s);
      const src = text.slice(script[i].s, script[i].e);
      let same = true, said = '';
      for (let q = i; q < j; q++) {
        const extra = ins.get(q) || '', st = state.get(q);
        if (q > i && extra) same = false;
        if (q === i) add(read, extra, 'ins'); else said += extra;
        if (st !== 'ok') same = false;
        if (st === 'ok') said += script[q].ch; else if (st && st !== 'del') said += st;
      }
      if (same) { add(read, src, ''); add(orig, src, ''); }
      else { add(read, said, 'sub'); add(orig, src, said ? 'sub' : 'del'); }
      at = script[i].e; i = j;
    }
    const tail = ins.get(l.b) || '';
    add(read, tail, 'ins');
    gap(l.e);
    const trim = a => { if (a[0]) a[0].t = a[0].t.trimStart(); if (a.length) a[a.length - 1].t = a[a.length - 1].t.trimEnd(); return a.filter(x => x.t); };
    trim(read); trim(orig);
    return { read, orig, clean: ![...read, ...orig].some(x => x.k) };
  }

  // 講稿改過後，算出舊位置對應的新位置，讓念過的紀錄可以留下來。改掉大半就回傳 null
  function remap(oldText, newText) {
    const o = tokenize(oldText), n = tokenize(newText);
    if (!o.length || !n.length) return null;
    const to = new Int32Array(o.length + 1).fill(-1);
    let head = 0, tail = 0, same;
    while (head < o.length && head < n.length && o[head].ch === n[head].ch) { to[head] = head; head++; }
    while (tail < o.length - head && tail < n.length - head && o[o.length - 1 - tail].ch === n[n.length - 1 - tail].ch) { tail++; to[o.length - tail] = n.length - tail; }
    same = head + tail;
    const mid = o.slice(head, o.length - tail);
    if (mid.length && n.length - tail > head) for (const p of align(n, mid, head, n.length - tail)) if (p.hi != null && p.k !== 'ins') { to[head + p.hi] = p.si; if (n[p.si].ch === mid[p.hi].ch) same++; }
    if (same < o.length * 0.4) return null;
    to[o.length] = n.length;
    for (let i = o.length - 1; i >= 0; i--) if (to[i] < 0) to[i] = to[i + 1];
    const a = splitLines(oldText, o), b = splitLines(newText, n), line = a.map(l => b.findIndex(x => x.a === to[l.a] && newText.slice(x.s, x.e).trim() === oldText.slice(l.s, l.e).trim()));
    return { pos: p => to[Math.max(0, Math.min(o.length, p))], line };
  }

  const api = { tokenize, splitLines, beats, Tracker, FEEL, review, remap, level, sayNumber };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.Engine = api;
})(typeof self !== 'undefined' ? self : globalThis);
