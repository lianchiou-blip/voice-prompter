{
const $ = id => document.getElementById(id);
const E = Engine;
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter(k => k != null)); return n; };
const icon = n => { const v = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); v.setAttribute('aria-hidden', 'true'); u.setAttribute('href', '#i-' + n); v.append(u); return v; };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ---------- 儲存：先存這台裝置，登入 claude.ai 時再同步到你的其他裝置 ---------- */
const ls = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('tp:' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('tp:' + k, JSON.stringify(v)); return true; } catch { return false; } },
};
const scripts = new Map(Object.entries(ls.get('scripts', {})));
let col = null, pushing = Promise.resolve();
const timers = new Map();
function save(s, touch = true) {
  if (touch) s.updated = Date.now();
  scripts.set(s.id, s);
  if (!ls.set('scripts', Object.fromEntries(scripts))) toast('這台裝置的儲存空間滿了，最新內容可能沒存到');
  if (!col) return;
  clearTimeout(timers.get(s.id));
  timers.set(s.id, setTimeout(() => push(s.id), 1200));
}
function push(id) {
  pushing = pushing.then(async () => {
    const s = scripts.get(id);
    if (!s) return;
    try { await col.doc(id).set({ title: s.title, text: s.text, updated: s.updated, deleted: !!s.deleted, session: s.session ? JSON.stringify(s.session) : '' }); syncNote('已同步到你的其他裝置'); }
    catch { syncNote('同步沒成功，內容仍存在這台裝置'); }
  });
}
const syncNote = t => { $('sync').textContent = t; };
async function connect() {
  syncNote('講稿存在這台裝置的瀏覽器裡');
  if (!self.claude?.use) return;
  try {
    const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
    const me = db && user && await user.id();
    if (!me) return;
    const c = db.collection('data/users/' + me);
    let first = true;
    c.onSnapshot(snap => {
      if (snap.metadata?.fromCache) return;
      const seen = new Set();
      let changed = false;
      snap.docs.forEach(d => {
        const r = d.data(), mine = scripts.get(d.id);
        seen.add(d.id);
        if (mine && mine.updated >= r.updated) return;
        if (cur && cur.id === d.id && view !== 'library') return;   // 正在用的那篇不要從底下換掉
        let session = null;
        try { session = r.session ? JSON.parse(r.session) : null; } catch {}
        scripts.set(d.id, { id: d.id, title: String(r.title ?? ''), text: String(r.text ?? ''), updated: +r.updated || 0, deleted: !!r.deleted, session });
        changed = true;
      });
      if (first) {
        first = false; col = c;
        const remote = new Map(snap.docs.map(d => [d.id, d.data().updated]));
        for (const s of scripts.values()) if (!seen.has(s.id) || s.updated > remote.get(s.id)) push(s.id);
        syncNote('已同步到你的其他裝置');
      }
      if (changed) { ls.set('scripts', Object.fromEntries(scripts)); if (view === 'library') drawLibrary(); }
    }, () => syncNote('目前無法同步，內容存在這台裝置'));
  } catch { syncNote('目前無法同步，內容存在這台裝置'); }
}

/* ---------- 畫面切換 ---------- */
let view = '', cur = null;
function go(v, s = cur) {
  if (view === 'prompter' && v !== 'prompter') leavePrompter();
  view = v; cur = s;
  for (const id of ['library', 'editor', 'prompter', 'review']) $(id).hidden = id !== v;
  ls.set('view', { v, id: s?.id, at: Date.now() });
  scrollTo(0, 0);
  ({ library: drawLibrary, editor: drawEditor, prompter: drawPrompter, review: drawReview })[v]();
}
document.querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(b.dataset.go));
let toastTimer;
function toast(text, label, act) {
  $('toast').replaceChildren(el('span', { textContent: text }), ...(label ? [el('button', { textContent: label, onclick() { $('toast').hidden = true; act(); } })] : []));
  $('toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').hidden = true, 7000);
}

/* ---------- 講稿庫 ---------- */
const DEMO = `你有沒有發現，越努力的人越容易焦慮？
因為我們總是在跟別人比較。看到別人升遷，就覺得自己不夠好；看到別人出國，就覺得自己白活了。

【停一下，看鏡頭】
但是，人生不是一百公尺短跑，而是一場馬拉松。
今天我想分享三個方法，讓你慢慢找回自己的節奏。

第一個方法，每天早上給自己10分鐘，什麼都不做。
第二個方法，把手機放在客廳充電，不要帶進房間。
第三個方法，睡前寫下三件今天做得好的事情。

你不用變成更好的人，你只要記得，你現在這樣就已經很好了。`;
const words = t => E.tokenize(t).length;
const mins = n => { const s = Math.round(n / 4.2); return s < 60 ? `約 ${Math.max(1, s)} 秒` : `約 ${Math.floor(s / 60)} 分 ${s % 60} 秒`; };
const progress = s => s.session?.runs?.some(r => r.text) && s.session.src === s.text;
function drawLibrary() {
  const q = $('search').value.trim().toLowerCase();
  const all = [...scripts.values()].filter(s => !s.deleted).sort((a, b) => b.updated - a.updated);
  const show = all.filter(s => !q || (s.title + s.text).toLowerCase().includes(q));
  $('list').replaceChildren(...show.map(s => {
    const n = words(s.text);
    const pct = progress(s) ? Math.min(100, Math.round(100 * s.session.pos / Math.max(1, n))) : 0, bar = el('i');
    bar.style.width = pct + '%';
    return el('article', { className: 'row' },
      el('h2', { textContent: s.title || '未命名' }),
      el('span', { className: 'dim', textContent: `${n} 字，${mins(n)}` }),
      el('p', { className: 'dim', textContent: s.text.replace(/\s+/g, ' ').slice(0, 160) }),
      pct ? el('div', { className: 'meter' }, el('span', {}, bar), `念到 ${pct}%`) : null,
      el('div', { className: 'acts' },
        el('button', { className: 'go', disabled: !n, onclick: () => go('prompter', s) }, icon('mic'), pct && s.session.pos < n - 2 ? '繼續提詞' : '開始提詞'),
        el('button', { textContent: '編輯', onclick: () => go('editor', s) }),
        s.session?.runs?.some(r => r.text) ? el('button', { textContent: '校對', onclick: () => go('review', s) }) : null));
  }));
  if (!show.length) $('list').append(el('div', { className: 'empty' }, ...(all.length
    ? [el('p', { textContent: '找不到符合的講稿。' })]
    : [el('p', { textContent: '貼上講稿，或載入 Word、純文字檔。開始念之後，畫面會聽你的聲音自動跟到下一句。' }),
       el('button', { className: 'go', textContent: '用示範講稿試試', onclick: () => go('prompter', create('示範：找回自己的節奏', DEMO)) })])));
}
function create(title, text) { const s = { id: uid(), title, text, session: null }; save(s); return s; }
$('search').oninput = drawLibrary;
$('new').onclick = () => { go('editor', { id: uid(), title: '', text: '', session: null }); $('title').focus(); };
$('pick').onclick = () => $('file').click();
async function readDocx(buf) {
  const v = new DataView(buf), u = new Uint8Array(buf);
  let p = buf.byteLength - 22;
  while (p >= 0 && v.getUint32(p, true) !== 0x06054b50) p--;
  if (p < 0) throw Error('zip');
  let at = v.getUint32(p + 16, true);
  for (let i = v.getUint16(p + 10, true); i--;) {
    const nl = v.getUint16(at + 28, true), name = new TextDecoder().decode(u.subarray(at + 46, at + 46 + nl));
    if (name === 'word/document.xml') {
      const h = v.getUint32(at + 42, true), from = h + 30 + v.getUint16(h + 26, true) + v.getUint16(h + 28, true);
      const raw = u.slice(from, from + v.getUint32(at + 20, true));
      const xml = v.getUint16(at + 10, true) ? await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text() : new TextDecoder().decode(raw);
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      return [...doc.getElementsByTagName('w:p')].map(w => [...w.getElementsByTagName('*')].map(n =>
        n.nodeName === 'w:t' ? n.textContent : n.nodeName === 'w:br' ? '\n' : n.nodeName === 'w:tab' && n.parentNode.nodeName === 'w:r' ? ' ' : '').join('')).join('\n');
    }
    at += 46 + nl + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  throw Error('docx');
}
async function load(files) {
  let last, n = 0;
  for (const f of files) {
    try {
      const buf = await f.arrayBuffer();
      let t;
      if (/\.docx$/i.test(f.name)) t = await readDocx(buf);
      else if (/\.(doc|pdf|pages|rtf)$/i.test(f.name)) throw Error('type');
      else try { t = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { t = new TextDecoder(new Uint8Array(buf)[0] === 0xff ? 'utf-16le' : 'big5').decode(buf); }
      t = t.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
      if (!t) throw Error('empty');
      last = create(f.name.replace(/\.[^.]+$/, ''), t); n++;
    } catch { toast(`「${f.name}」讀不出文字，請另存成 .docx 或 .txt，或直接貼上內容`); }
  }
  if (n === 1 && files.length === 1) go('editor', last); else if (view === 'library') drawLibrary();
}
$('file').onchange = async e => { const f = [...e.target.files]; e.target.value = ''; await load(f); };
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); if (view === 'library' && e.dataTransfer.files.length) load([...e.dataTransfer.files]); });

/* ---------- 編輯 ---------- */
function drawEditor() { $('title').value = cur.title; $('body').value = cur.text; $('saved').textContent = ''; tally(); }
function tally() { const n = words($('body').value); $('count').textContent = `${n} 字，${mins(n)}`; $('read').disabled = !n; }
$('title').oninput = $('body').oninput = () => {
  cur.title = $('title').value; cur.text = $('body').value; tally();
  save(cur); $('saved').textContent = '已儲存';
};
$('read').onclick = () => {
  if (!cur.title.trim()) { cur.title = cur.text.trim().split('\n')[0].slice(0, 18); save(cur); }
  go('prompter');
};
$('del').onclick = () => {
  const s = cur;
  if (!scripts.has(s.id)) return go('library');
  s.deleted = true; save(s); go('library');
  toast(`已刪除「${s.title || '未命名'}」`, '復原', () => { s.deleted = false; save(s); if (view === 'library') drawLibrary(); });
};

/* ---------- 提詞 ---------- */
const prefs = Object.assign({ size: innerWidth < 600 ? 44 : 64, width: 14, pal: 'white', eye: 24, lang: 'zh-TW', mirror: false, showheard: true, nopunct: true, nopause: false, shift: 0 }, ls.get('prefs', {}));
let tokens = [], lines = [], spans = [], rows = [], tracker, ses, runToks = [], live = [], liveCut = 0, liveTimes = [], lastText = 0, listening = false, wake = null, handsOff = 0, endTimer = 0, shownPos = -1, shownLine = -1, storeTimer = 0;
const clock = () => Date.now() - ses.t0;

const cutter = self.Intl?.Segmenter ? new Intl.Segmenter('zh-Hant', { granularity: 'word' }) : null;
function wordStarts(str, off) {
  if (!cutter) return { has: () => true };
  const out = new Set();
  for (const w of cutter.segment(str)) if (!/^[的了嗎呢吧啊喔們地得著過]$/.test(w.segment)) out.add(off + w.index);
  return out;
}
function drawPrompter() {
  if (!ses || cur.session !== ses || ses.src !== cur.text) {
    if (cur.session?.src !== cur.text || !cur.session) cur.session = { src: cur.text, t0: 0, pos: 0, runs: [], pauses: [], edits: {}, picks: {} };
    ses = cur.session;
  }
  const text = cur.text;
  tokens = E.tokenize(text); lines = E.splitLines(text, tokens);
  tracker = new E.Tracker(tokens);
  if (ses.pos >= tokens.length - 2) ses.pos = 0;
  tracker.seek(ses.pos);
  spans = []; rows = [];
  let para = -1;
  $('roll').replaceChildren(...lines.map((l, i) => {
    const d = el('div', { className: 'ln' + (para >= 0 && l.p !== para ? ' para' : '') });
    para = l.p;
    let at = l.s, box = null, glue = false;
    const starts = wordStarts(text.slice(l.s, l.e), l.s);
    // 同一個詞包在一起不拆行；標點黏在前一個詞後面，開頭引號黏在後一個詞前面
    const put = (node, fresh) => { if (!box || (fresh && !glue)) d.append(box = el('span', { className: 'w' })); glue = false; box.append(node); };
    const gap = to => {
      for (const part of text.slice(at, to).split(/(【[^】]*】|\[[^\]]*\]|（[^）]*）|\([^)]*\))/)) {
        if (/^[【\[（(]/.test(part) && part.length > 1) { d.append(el('span', { className: 'note', textContent: part })); box = null; }
        else for (const c of part) {
          if (/\s/.test(c)) { d.append(c); box = null; }
          else if ('「『《“（('.includes(c)) { put(c, true); glue = true; }
          else put(c, false);
        }
      }
    };
    for (let t = l.a; t < l.b; t++) {
      if (t > l.a && tokens[t].s === tokens[t - 1].s) { spans[t] = spans[t - 1]; continue; }
      gap(tokens[t].s);
      spans[t] = el('span', { textContent: text.slice(tokens[t].s, tokens[t].e) });
      put(spans[t], starts.has(tokens[t].s)); at = tokens[t].e;
    }
    gap(l.e);
    d.onclick = () => jump(l.a);
    rows[i] = d;
    return d;
  }));
  shownPos = -1; shownLine = -1;
  openRun(tracker.pos); say('');
  $('heard').textContent = '';
  applyPrefs(); setMic('idle');
  document.fonts?.ready.then(() => view === 'prompter' && paint(true));
}
function applyPrefs() {
  const p = $('prompter');
  p.style.setProperty('--fs', prefs.size + 'px');
  p.style.setProperty('--cols', prefs.width);
  p.dataset.pal = prefs.pal;
  p.classList.toggle('mirror', prefs.mirror);
  document.querySelectorAll('[data-size]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.size === prefs.size));
  document.querySelectorAll('[data-pal]').forEach(b => b.tagName === 'BUTTON' && b.setAttribute('aria-pressed', b.dataset.pal === prefs.pal));
  $('heard').style.visibility = prefs.showheard ? '' : 'hidden';
  for (const k of ['size', 'eye', 'lang', 'width']) $(k).value = prefs[k];
  for (const k of ['mirror', 'showheard', 'nopunct', 'nopause']) $(k).checked = prefs[k];
  $('shift').value = prefs.shift;
  if (view === 'prompter') {
    $('roll').style.paddingTop = eyeY() + 'px';
    $('guide').style.top = eyeY() + 'px';
    paint(true);
  }
}
const eyeY = () => Math.round($('stage').clientHeight * prefs.eye / 100);
for (const k of ['size', 'eye', 'width', 'lang', 'mirror', 'showheard', 'nopunct', 'nopause', 'shift']) $(k).addEventListener('input', () => {
  const n = $(k);
  prefs[k] = n.type === 'checkbox' ? n.checked : k === 'lang' ? n.value : +n.value || 0;
  ls.set('prefs', prefs);
  if (view === 'prompter') applyPrefs();
  if (k === 'lang' && listening) { listener.lang = prefs.lang; listener.flush(); }
});
const setPref = (k, v) => { prefs[k] = v; ls.set('prefs', prefs); applyPrefs(); };
document.querySelectorAll('button[data-size]').forEach(b => b.onclick = () => setPref('size', +b.dataset.size));
document.querySelectorAll('button[data-pal]').forEach(b => b.onclick = () => setPref('pal', b.dataset.pal));
$('closeopts').onclick = () => $('opts').click();
addEventListener('resize', () => view === 'prompter' && applyPrefs());

function lineAt(pos) {
  // 剩最後一個字就先亮下一句，抵銷辨識的延遲
  const p = Math.min(tokens.length - 1, pos);
  let i = lines.findIndex(l => l.b > p);
  if (i < 0) i = lines.length - 1;
  if (pos >= lines[i].b - 1 && lines[i].b - lines[i].a > 3 && pos > lines[i].a) { let j = i + 1; while (j < lines.length && lines[j].a === lines[j].b) j++; if (j < lines.length) i = j; }
  return i;
}
function paint(force) {
  if (!lines.length) return;
  const pos = tracker.pos, li = lineAt(pos);
  if (pos !== shownPos || force) {
    const lo = force || shownPos < 0 ? 0 : Math.min(pos, shownPos), hi = force || shownPos < 0 ? tokens.length : Math.max(pos, shownPos);
    for (let t = lo; t < hi; t++) if (spans[t] !== spans[t - 1] || t === lo) spans[t].classList.toggle('r', t < pos);
    shownPos = pos;
    $('track').firstElementChild.style.transform = `scaleX(${pos / Math.max(1, tokens.length)})`;
    $('left').textContent = pos >= tokens.length - 1 ? '念完了' : '剩' + mins(tokens.length - pos);
  }
  if (li !== shownLine || force) {
    rows.forEach((r, i) => { r.classList.toggle('past', i < li); r.classList.toggle('cur', i === li); r.classList.toggle('next', i === li + 1); if (i === li) r.setAttribute('aria-current', 'true'); else r.removeAttribute('aria-current'); });
    shownLine = li;
  }
  follow(force);
}
function follow(now) {
  if (Date.now() < handsOff) return;
  const l = lines[shownLine], t = Math.min(Math.max(tracker.pos, l.a), l.b - 1);
  const node = l.b > l.a && t > l.a ? spans[t] : rows[shownLine];
  const top = Math.round(node.getBoundingClientRect().top - $('roll').getBoundingClientRect().top - eyeY());
  if (Math.abs(top - (follow.top ?? -1)) < 4 && !now) return;
  follow.top = top;
  $('stage').scrollTo({ top, behavior: now || matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
}
// 手動捲動時先放手 4 秒
for (const ev of ['touchmove', 'wheel']) $('stage').addEventListener(ev, () => { handsOff = Date.now() + 4000; follow.top = null; }, { passive: true });

/* 一「輪」= 一次連續往前念。倒回去重念就開新的一輪，校對時採用最後念的那次 */
function openRun(from) {
  runToks = []; live = []; liveCut = 0; liveTimes = [];
  ses.runs = ses.runs.filter(r => r.text);
  ses.runs.push({ from, to: from, text: '', times: [] });
}
function stash() {
  const r = ses.runs[ses.runs.length - 1], all = runToks.concat(live.slice(liveCut));
  r.text = all.map(t => (t.sp ? ' ' : '') + t.ch).join('');
  r.times = all.map(t => Math.round(t.t));
  r.to = Math.max(r.to, tracker.pos);
  ses.pos = tracker.pos;
}
function store() { clearTimeout(storeTimer); storeTimer = 0; if (ses && cur?.session === ses && ses.t0) { stash(); save(cur); } }
const storeSoon = () => { if (!storeTimer) storeTimer = setTimeout(store, 3000); };

function onText(text) {
  if (!listening) return;
  const now = clock(), toks = E.tokenize(text, false);
  const old = liveTimes.length, k = toks.length - old;
  for (let i = 1; i <= k; i++) { const from = Math.max(lastText, now - k * 260); liveTimes.push(from + (now - from) * i / k); }
  liveTimes.length = toks.length;
  lastText = now;
  toks.forEach((t, i) => t.t = liveTimes[i]);
  live = toks; liveCut = Math.min(liveCut, live.length);
  const heard = runToks.concat(live.slice(liveCut));
  $('heard').replaceChildren(el('bdi', { textContent: text.slice(-60) }));
  const hit = tracker.feed(heard);
  if (hit?.back) {
    const moved = heard.slice(hit.cut), keepCut = live.length - moved.length;
    const r = ses.runs[ses.runs.length - 1], kept = heard.slice(0, hit.cut);
    r.text = kept.map(t => (t.sp ? ' ' : '') + t.ch).join(''); r.times = kept.map(t => Math.round(t.t));
    const inLive = live, times = liveTimes;
    openRun(hit.from);
    live = inLive; liveTimes = times;
    if (keepCut >= 0) liveCut = keepCut; else { runToks = moved.slice(0, -keepCut); liveCut = 0; }
    tracker.seen = moved.length;
  }
  if (hit) { paint(); storeSoon(); }
  say(tracker.lost ? '還沒對上講稿。照稿念下一句就會接上，或直接點你要念的那句。' : '');
  clearTimeout(endTimer);
  if (tracker.pos >= tokens.length - 1) endTimer = setTimeout(() => { if (listening) { pause(); say('念完了。可以校對字幕，或點任一句重念。'); $('toreview').classList.add('hot'); } }, 2500);
}
function onCommit() {
  if (!ses) return;
  runToks = runToks.concat(live.slice(liveCut)); live = []; liveCut = 0; liveTimes = [];
}
const ASK = '等待麥克風授權… 手機詢問時請按「允許」。';
const WHY = {
  stuck: '語音辨識沒有回應。請再按一次「開始」；還是不行，請關掉這個分頁重新打開，或到「顯示」最下面複製診斷紀錄。',
  'not-allowed': self.claude?.use
    ? '沒有麥克風權限。Claude App 裡不能用麥克風，請改用 Safari 或 Chrome；如果之前按過不允許，請到這一頁的權限選單改成允許。（not-allowed）'
    : '麥克風被擋住了。請在網址列旁的網站設定把麥克風改成「允許」，重新整理後再按「開始」。如果是從 LINE 打開的，請改用 Safari 或 Chrome。（not-allowed）',
  'audio-capture': '找不到麥克風，或正被其他 App 使用。',
  'language-not-supported': '這台裝置不支援這個語言的語音辨識，請到「設定」換一個。',
  network: '語音辨識連不上。請確認網路後再按「開始」。',
  none: '這個瀏覽器沒有語音辨識，請改用 Chrome 或 Safari。現在仍可點句子或按方向鍵換句。',
};
WHY['service-not-allowed'] = '語音辨識被關閉了。iPhone／iPad 請到「設定 › 一般 › 鍵盤」打開「啟用聽寫」，並用 Safari 開啟這一頁。（service-not-allowed）';
// 診斷紀錄：存在這台裝置，就算頁面當掉，重開後還看得到
const diag = ls.get('diag', []);
function note(t) { diag.push(new Date().toTimeString().slice(0, 8) + ' ' + t); diag.splice(0, diag.length - 40); ls.set('diag', diag); }
{ let last = Date.now(); setInterval(() => { const d = Date.now() - last - 1000; last = Date.now(); if (d > 1500 && !document.hidden && listening) note(`page blocked ${d}ms`); }, 1000); }
addEventListener('error', e => note('js ' + e.message));
$('diag').onclick = async () => { const t = [navigator.userAgent, `${innerWidth}x${innerHeight}`, ...diag].join('\n'); try { await navigator.clipboard.writeText(t); toast('已複製診斷紀錄，貼給我就能查'); } catch { $('diagtext').hidden = false; $('diagtext').value = t; $('diagtext').select(); } };
const listener = new Listener({
  log: note,
  text: onText, commit: onCommit,
  state(s, why) {
    if (s === 'live') { setMic('live'); awake(true); if ($('msg').textContent === ASK) say(''); }
    else if (s === 'retry') say(why === 'quiet' ? '還沒聽到你的聲音，正在重新啟動辨識…' : '網路不穩，正在重新連線…');
    else if (listening) { pause(); if (why) say(WHY[why] || WHY.network); }
  },
});
function say(t) { if ($('msg').textContent !== t) $('msg').textContent = t; $('msg').hidden = !t; }
function setMic(s) {
  $('prompter').classList.toggle('live', s === 'live');
  $('mic').querySelector('use').setAttribute('href', s === 'live' ? '#i-pause' : '#i-mic');
  $('mic').lastElementChild.textContent = s === 'live' ? '暫停' : s === 'wait' ? '準備中' : ses?.t0 ? '繼續' : '開始';
}
async function awake(on) { try { if (on && wake) return; if (on) wake = await navigator.wakeLock.request('screen'); else { await wake?.release(); wake = null; } } catch {} }
function play() {
  if (!Listener.ok) return say(WHY.none);
  say(''); $('panel').hidden = true; $('opts').setAttribute('aria-expanded', false); $('toreview').classList.remove('hot');
  if (tracker.pos >= tokens.length - 1) jump(0);
  if (!ses.t0) ses.t0 = Date.now();
  const p = ses.pauses[ses.pauses.length - 1];
  if (p && p.b == null) p.b = clock();
  lastText = clock(); listening = true; handsOff = 0;
  setMic('wait'); say(ASK); note('press start'); listener.start(prefs.lang); paint();
}
function pause() {
  if (!listening) return;
  clearTimeout(endTimer);
  listening = false; listener.stop();
  ses.pauses.push({ a: clock(), b: null });
  setMic('idle'); awake(false); store();
}
function jump(pos) {
  if (listening) listener.flush(); else onCommit();
  if (ses.t0) stash();
  tracker.seek(pos); ses.pos = tracker.pos;
  openRun(tracker.pos);
  handsOff = 0; $('heard').textContent = ''; say(''); clearTimeout(endTimer);
  paint();
}
const step = d => { let i = lines.findIndex(l => l.b > tracker.pos); if (i < 0) i = lines.length - 1; if (d < 0 && tracker.pos > lines[i].a + 1) d = 0; i += d; while (lines[i] && lines[i].a === lines[i].b) i += d || 1; if (lines[i]) jump(lines[i].a); };
function redo() {
  let i = lines.findIndex(l => l.b > tracker.pos); if (i < 0) i = lines.length - 1;
  const start = k => lines.find(l => l.p === lines[k].p && l.b > l.a)?.a ?? lines[k].a;
  let a = start(i);
  if (tracker.pos - a < 2 && a > 0) a = start(lines.findIndex(l => l.b >= a && l.b > l.a));   // 剛念完一段：重念的是剛剛那段
  jump(a);
}
function leavePrompter() { pause(); onCommit(); store(); ses.runs = ses.runs.filter(r => r.text); if (!ses.t0) cur.session = null; $('panel').hidden = true; $('toreview').classList.remove('hot'); }
$('mic').onclick = () => listening ? pause() : play();
$('redo').onclick = redo;
$('exit').onclick = () => go('library');
$('toreview').onclick = () => { if (!ses.t0) return say('還沒有念過的內容。按「開始」念一段，再回來校對。'); go('review'); };
$('opts').onclick = () => { const h = $('panel').hidden = !$('panel').hidden; $('opts').setAttribute('aria-expanded', !h); };
$('restart').onclick = () => {
  pause(); const old = cur.session, s = cur;
  cur.session = ses = null; $('panel').hidden = true; drawPrompter(); setMic('idle');
  if (old.t0) { save(s); toast('已清空這篇的紀錄，從頭開始', '復原', () => { s.session = old; ses = null; save(s); if (cur === s) go(view); }); }
};
addEventListener('keydown', e => {
  if (view !== 'prompter' || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
  const k = e.key;
  if (k === ' ' && e.target.tagName !== 'BUTTON') listening ? pause() : play();
  else if (['ArrowDown', 'ArrowRight', 'PageDown'].includes(k)) step(1);
  else if (['ArrowUp', 'ArrowLeft', 'PageUp'].includes(k)) step(-1);
  else if (k === 'Escape') { if (!$('panel').hidden) $('opts').click(); else go('library'); }
  else return;
  e.preventDefault();
});
document.addEventListener('visibilitychange', () => { if (document.hidden && view === 'prompter' && listening) { pause(); say('畫面離開過，已自動暫停。按「繼續」接著念。'); } });
addEventListener('pagehide', () => view === 'prompter' && store());

/* ---------- 校對 ---------- */
let result = [], only = null, editing = -1;
function drawReview() {
  ses = cur.session;
  if (!ses?.runs?.length) return go('library');
  result = E.review(ses.src, ses.runs.filter(r => r.text));
  ses.edits ||= {}; ses.picks ||= {};
  $('rtitle').textContent = cur.title || '未命名';
  editing = -1;
  if (only === null) only = 'diff';
  applyPrefs(); drawLines();
}
const pickOf = i => { const r = result[i], p = ses.picks[i]; return r.takes[p < r.takes.length ? p : r.pick]; };
const plain = segs => segs.map(s => s.t).join('').trim();
const final = i => ses.edits[i] ?? (pickOf(i) ? plain(pickOf(i).read) : '');
const differs = i => !pickOf(i)?.clean;
function drawLines() {
  const use = result.map((r, i) => i).filter(i => !result[i].silent);
  const diff = use.filter(i => pickOf(i) && differs(i)).length, miss = use.filter(i => !pickOf(i)).length;
  const tabs = [['diff', diff, '不一樣'], ['miss', miss, '沒念到'], ['all', use.length, '全部句子']];
  $('sum').replaceChildren(...tabs.map(([k, n, t]) => { const b = el('button', { onclick() { only = k; editing = -1; drawLines(); document.querySelector(`#sum [data-f=${k}]`).focus(); } }, el('b', { textContent: n }), t); b.dataset.f = k; b.setAttribute('aria-pressed', k === only); return b; }));
  const seg = (cls, list) => el('p', { className: cls }, ...list.map(s => s.k ? el('mark', { textContent: s.t }) : s.t));
  const change = f => () => { f(); save(cur); drawLines(); };
  $('lines').replaceChildren(...use.filter(i => only === 'all' || (only === 'miss' ? !pickOf(i) : pickOf(i) && differs(i))).map(i => {
    const r = result[i], t = pickOf(i), edited = ses.edits[i] != null;
    if (editing === i) {
      const inp = el('input', { value: final(i), ariaLabel: '字幕文字' });
      const ok = change(() => { ses.edits[i] = inp.value.trim(); editing = -1; });
      inp.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) ok(); };
      setTimeout(() => inp.focus());
      return el('li', {}, inp, el('div', { className: 'acts' }, el('button', { className: 'go', textContent: '完成', onclick: ok })));
    }
    return el('li', {},
      el('div', {},
        edited ? el('p', { className: 'said', textContent: ses.edits[i] || '（這句不上字幕）' }) : t ? seg('said', t.read) : el('p', { className: 'said miss', textContent: '沒念到' }),
        edited || !t ? el('p', { className: 'orig', textContent: '講稿：' + r.text }) : t.clean ? null : seg('orig', [{ t: '講稿：', k: '' }, ...t.orig])),
      el('div', { className: 'acts' },
        el('button', { textContent: '改字', onclick() { editing = i; drawLines(); } }),
        !edited && t && !t.clean ? el('button', { textContent: '用講稿', onclick: change(() => ses.edits[i] = r.text.replace(/【[^】]*】|（[^）]*）/g, '')) }) : null,
        edited ? el('button', { textContent: '還原', onclick: change(() => delete ses.edits[i]) }) : null,
        r.takes.length > 1 ? el('button', { textContent: `第 ${r.takes.indexOf(t) + 1}／${r.takes.length} 次`, onclick: change(() => { ses.picks[i] = (r.takes.indexOf(t) + 1) % r.takes.length; delete ses.edits[i]; }) }) : null,
        el('button', { textContent: '重念', onclick() { ses.pos = r.a; delete ses.edits[i]; delete ses.picks[i]; goAt(r.a); } })));
  }));
  if (!$('lines').children.length) $('lines').append(el('li', {}, el('p', { textContent: '這裡沒有句子要處理。' })));
}
function goAt(pos) {
  if (cur.session.src !== cur.text) { toast('講稿改過了，會從新的版本重新開始'); return go('prompter'); }
  ses.pos = pos; go('prompter');
}
$('more').onclick = () => go('prompter');

const tidy = t => prefs.nopunct ? t.replace(/[，。、；：,;]+(?!\d)/g, ' ').replace(/ +/g, ' ').trim() : t;
function cues() {
  const off = t => { let cut = 0; if (prefs.nopause) for (const p of ses.pauses) if (p.b != null && p.b <= t + 1) cut += p.b - p.a; return t - cut; };
  const c = result.map((r, i) => ({ i, t: pickOf(i), text: tidy(final(i)) })).filter(x => x.t && x.text)
    .map(x => ({ text: x.text, a: off(x.t.t0) - 550, b: off(x.t.t1) + 100 })).sort((x, y) => x.a - y.a);
  c.forEach((x, k) => { x.a += prefs.shift * 1000; x.b += prefs.shift * 1000; x.a = Math.max(0, x.a); if (k && x.a < c[k - 1].b) { c[k - 1].b = Math.max(c[k - 1].a + 200, x.a); x.a = Math.max(x.a, c[k - 1].b); } x.b = Math.max(x.b, x.a + 500); });
  return c;
}
const stamp = ms => { ms = Math.round(ms); const p = (n, w = 2) => String(n).padStart(w, '0'); return `${p(Math.floor(ms / 36e5))}:${p(Math.floor(ms / 6e4) % 60)}:${p(Math.floor(ms / 1e3) % 60)},${p(ms % 1e3, 3)}`; };
const srt = () => cues().map((c, i) => `${i + 1}\n${stamp(c.a)} --> ${stamp(c.b)}\n${c.text}\n`).join('\n');
const txt = () => result.map((r, i) => pickOf(i) || ses.edits[i] ? tidy(final(i)) : '').filter(Boolean).join('\n');
async function copy(t) {
  try { await navigator.clipboard.writeText(t); $('done').textContent = '已複製，可以貼到剪輯軟體。'; }
  catch { const a = el('textarea', { value: t }); $('done').replaceChildren('自動複製沒成功，請長按下面的文字複製：', a); a.style.width = '100%'; a.select(); }
}
$('copy').onclick = () => copy(txt());
$('copysrt').onclick = () => copy(srt());
let saver = null;
$('savesrt').onclick = async () => {
  const name = (cur.title || '字幕').replace(/[\\/:*?"<>|]/g, '');
  if (self.claude?.use) {
    if (!saver) return void ($('done').textContent = '這裡不能下載檔案，請改用「複製 SRT」。');
    // claude.ai 不允許 .srt 副檔名
    try { await saver.save({ filename: name + '.srt.txt', data: srt() }); $('done').textContent = '已下載。把檔名最後的 .txt 刪掉，就能匯入剪輯軟體。'; }
    catch (e) { $('done').textContent = e?.code === 'declined' ? '沒有下載。' : '下載沒成功，請改用「複製 SRT」。'; }
    return;
  }
  const a = el('a', { href: URL.createObjectURL(new Blob([srt()], { type: 'text/plain' })), download: name + '.srt' });
  a.click(); $('done').textContent = '已下載 SRT。';
};

/* ---------- 啟動 ---------- */
applyPrefs();
{ // 允許麥克風時頁面會重新載入，所以要回到剛剛的畫面
  const v = ls.get('view', {}), s = scripts.get(v.id);
  if (s && !s.deleted && v.v !== 'library' && Date.now() - v.at < 6e5) go(v.v, s); else go('library', null);
}
connect();
self.claude?.use?.('downloads').then(d => saver = d).catch(() => {});
}
