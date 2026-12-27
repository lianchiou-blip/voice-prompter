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
// 每篇講稿各存一份（tp:s:編號），開好幾個分頁也不會互相蓋掉
const scripts = new Map();
const KEY = 'tp:s:';
// 刪掉的稿只留一個記號（別的分頁和裝置要知道它被刪了），內容不留，空間才會真的空出來
const grave = s => ({ id: s.id, title: '', text: '', session: null, deleted: true, updated: s.updated, textAt: s.textAt, sessAt: s.sessAt });
const unsaved = new Set();   // 空間滿了、還沒存進去的講稿
function keep(s) {
  const ok = ls.set('s:' + s.id, s.deleted ? grave(s) : s);
  if (ok) unsaved.delete(s.id); else unsaved.add(s.id);
  return ok;
}
addEventListener('beforeunload', e => { if (unsaved.size) e.preventDefault(); });
const FULL = '這台裝置的儲存空間滿了，這篇還沒存到。先別關掉這一頁，回講稿庫刪掉不用的講稿，就會自動補存。';
// 存檔前先看別的分頁有沒有改過這篇：講稿文字和念稿紀錄各自以較新的為準，互不覆蓋
function merge(s, kind, d = ls.get('s:' + s.id)) {
  if (!d) return;
  if (d.deleted) { if (!kind) s.deleted = true; return; }
  if (kind !== 'text' && (d.textAt || 0) > (s.textAt || 0)) { s.title = d.title; s.text = d.text; s.textAt = d.textAt; }
  if (kind !== 'session' && (d.sessAt || 0) > (s.sessAt || 0)) { s.session = d.session; s.sessAt = d.sessAt; }
  if (kind !== 'deleted') s.deleted = false;
}
const newer = s => { const m = s && s.id && scripts.get(s.id); return s && s.id && (!m || (s.updated || 0) > (m.updated || 0)); };
function readAll() {
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith(KEY)) { const s = ls.get(k.slice(3)); if (newer(s)) scripts.set(s.id, s); } } } catch {}
  const old = ls.get('scripts');   // 舊版把全部存成一包：搬過來，全部搬成功才刪掉
  if (old) { let ok = true; for (const s of Object.values(old)) if (newer(s)) { scripts.set(s.id, s); ok = keep(s) && ok; } if (ok) try { localStorage.removeItem('tp:scripts'); } catch {} }
}
readAll();
for (const s of scripts.values()) for (const k of ['title', 'text']) if (typeof s[k] !== 'string') s[k] = String(s[k] ?? '');   // 一篇資料壞掉，不能害整個講稿庫打不開
for (const s of scripts.values()) if (s.deleted && (s.text || s.session)) { scripts.set(s.id, grave(s)); keep(s); }   // 以前刪掉的稿內容還佔著空間
addEventListener('storage', e => {
  if (!e.key?.startsWith(KEY) || !e.newValue) return;
  const s = ls.get(e.key.slice(3));
  if (!newer(s)) return;
  if (cur?.id === s.id && view !== 'library') {   // 正在用的那篇不要從底下換掉
    if (s.deleted) return toast('這篇在別的分頁刪掉了。在這裡繼續寫或繼續念，就會留下來。');
    if ((s.textAt || 0) <= (cur.textAt || 0)) { clearTimeout(catchTimer); catchTimer = setTimeout(catchUp, 3500); return; }
    if (view === 'editor') { merge(cur, 'session'); drawEditor(); $('saved').textContent = '已更新成別的分頁改過的內容'; }
    else toast('這篇在別的分頁改過，離開再進來就會用新版');
    return;
  }
  scripts.set(s.id, s); if (view === 'library') drawLibrary();
});
// 別的分頁錄了新的、這裡沒有動過：換成新的那份，免得這個舊分頁之後把它蓋掉
let catchTimer = 0;
function catchUp() {
  if (!cur || document.hidden || listening || tailing || !['prompter', 'review'].includes(view) || (view === 'review' && editing !== -1) || $('export').open) return;
  const d = ls.get('s:' + cur.id);
  if (!d || d.deleted || (d.textAt || 0) > (cur.textAt || 0) || (d.sessAt || 0) <= (cur.sessAt || 0) || (view === 'prompter' && sig() !== opened)) return;
  merge(cur, undefined, d); ses = null; go(view); toast('這篇在別的分頁有新的紀錄，已經換成最新的');
}
addEventListener('pageshow', e => e.persisted && catchUp());
let col = null, pushing = Promise.resolve();
const timers = new Map();
function save(s, kind = 'session') {   // kind：這次改的是 text（標題、內容）、session（念稿紀錄）還是 deleted
  const d = ls.get('s:' + s.id);
  // 別的分頁也錄了新的：兩份都留，另一份存成副本
  if (kind === 'session' && !d?.deleted && (d?.sessAt || 0) > (s.sessAt || 0) && d.session?.runs?.some(r => r.text)) {
    const c = { id: s.id + '-b', title: (d.title || '未命名') + '（另一個分頁錄的）', text: d.session.src, session: d.session, updated: Date.now(), textAt: Date.now(), sessAt: Date.now() };
    scripts.set(c.id, c); keep(c); toast(`這篇在別的分頁也錄了，那份另存成「${c.title}」`);
  }
  if (kind !== 'deleted') s.deleted = false;      // 別的分頁刪了，但這裡還在寫：留下來
  merge(s, kind, d); s.updated = Date.now();
  if (kind === 'text') s.textAt = s.updated; else if (kind === 'session') s.sessAt = s.updated;
  scripts.set(s.id, s);
  const told = unsaved.has(s.id), ok = keep(s);
  if (ok) for (const id of [...unsaved]) keep(scripts.get(id));      // 空出位置了，把剛剛沒存到的補存
  else if (!told) toast(FULL);
  if (!col) return ok;
  clearTimeout(timers.get(s.id));
  timers.set(s.id, setTimeout(() => push(s.id), 1200));
  return ok;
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
      if (changed) { scripts.forEach(keep); if (view === 'library') drawLibrary(); }
    }, () => syncNote('目前無法同步，內容存在這台裝置'));
  } catch { syncNote('目前無法同步，內容存在這台裝置'); }
}

/* ---------- 畫面切換 ---------- */
let view = '', cur = null;
function go(v, s = cur) {
  settle(); typing = null;      // 改到一半的字先收下
  document.activeElement?.blur?.();      // 藏起來的輸入框在 Safari 還會收到鍵盤，先放掉
  if (view === 'prompter' && v !== 'prompter') leavePrompter();
  view = v; cur = s;
  if (s) merge(s);
  if (s?.session) modern(s.session);
  if (s?.session && !s.deleted && s.session.src !== s.text) adapt(s);
  trail(v);
  for (const id of ['library', 'editor', 'prompter', 'review']) $(id).hidden = id !== v;
  try { sessionStorage.setItem('tp:view', JSON.stringify({ v, id: s?.id, at: Date.now() })); } catch {}   // 每個分頁各記各的
  scrollTo(0, 0);
  ({ library: drawLibrary, editor: drawEditor, prompter: drawPrompter, review: drawReview })[v]();
}
document.querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(b.dataset.go));
// 手機的返回鍵：在講稿裡按返回是回到講稿庫，不是離開網站
let ignorePop = false;
const inside = () => { try { return !!history.state?.tp; } catch { return false; } };
function trail(v) {
  try {
    if (v !== 'library') { if (!inside()) history.pushState({ tp: 1 }, ''); }
    else if (inside()) { ignorePop = true; history.back(); }
  } catch {}
}
addEventListener('popstate', () => {
  if (ignorePop) { ignorePop = false; if (view !== 'library' && !inside()) history.pushState({ tp: 1 }, ''); return; }
  if (inside()) { if (view === 'library') { if (cur && !cur.deleted) go('editor'); else trail('library'); } return; }
  if (view === 'library') return;
  if ($('export').open || !$('panel').hidden) { if ($('export').open) $('export').close(); else $('opts').click(); history.pushState({ tp: 1 }, ''); return; }
  go('library');
});
// 舊紀錄的「第幾句」是用舊的斷句算的，長句改切短後要換算
function modern(o) {
  if (o.v === 2) return;
  o.v = 2;
  const k = E.tokenize(o.src), old = E.splitLines(o.src, k, true), now = E.splitLines(o.src, k);
  if (old.length === now.length) return;
  const move = (from, rest) => { const to = {}; for (const i in from || {}) { let first = true; now.forEach((l, j) => { if (old[i] && l.a >= old[i].a && l.b <= old[i].b && l.s >= old[i].s && l.e <= old[i].e) { to[j] = first ? from[i] : rest(from[i]); first = false; } }); } return to; };
  o.edits = move(o.edits, () => ''); o.picks = move(o.picks, x => x);
}
// 講稿改過後，把念過的位置、紀錄、改字搬到新版
function adapt(s) {
  const o = s.session, map = E.remap(o.src, s.text);
  if (!map) return;
  const move = (from, to = {}) => { for (const k in from || {}) if (map.line[k] >= 0) to[map.line[k]] = from[k]; return to; };
  o.edits = move(o.edits); o.picks = move(o.picks); o.again = move(o.again);
  for (const r of o.runs) { r.from = map.pos(r.from); r.to = map.pos(r.to); }
  o.pos = map.pos(o.pos); o.src = s.text; save(s);
}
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
// 字數：中文一個字算一個，英文一個單字算一個；時間另外用拍數算（英文一個音節一拍）
const words = t => E.tokenize(t).filter((x, i, a) => !/[a-z\u00c0-\u024f]/i.test(x.ch) || !i || x.sp || a[i - 1].e !== x.s).length;
const beatsOf = t => E.beats(E.tokenize(t)).reduce((a, b) => a + b, 0);
const mins = n => { const s = Math.round(n / 4.2); return s < 60 ? `約 ${Math.max(1, s)} 秒` : `約 ${Math.floor(s / 60)} 分 ${s % 60} 秒`; };
const progress = s => s.session?.runs?.some(r => r.text) && s.session.src === s.text;
// 一篇有幾個字、念多久、幾個音。內容沒變就不重算
const sizes = new Map();
function measured(s) {
  let m = sizes.get(s.id);
  if (m?.text !== s.text) sizes.set(s.id, m = { text: s.text, n: words(s.text), long: beatsOf(s.text), len: E.tokenize(s.text).length });
  return m;
}
function drawLibrary() {
  const q = $('search').value.trim().toLowerCase();
  const all = [...scripts.values()].filter(s => !s.deleted).sort((a, b) => b.updated - a.updated);
  const show = all.filter(s => !q || (s.title + s.text).toLowerCase().includes(q));
  $('list').replaceChildren(...show.map(s => {
    const { n, long, len } = measured(s);
    const pct = progress(s) ? Math.min(100, Math.round(100 * s.session.pos / Math.max(1, len))) : 0, bar = el('i');
    bar.style.width = pct + '%';
    return el('article', { className: 'row' },
      el('h2', { textContent: s.title || '未命名' }),
      el('span', { className: 'dim', textContent: `${n} 字，${mins(long)}` }),
      el('p', { className: 'dim', textContent: s.text.replace(/\s+/g, ' ').slice(0, 160) }),
      pct ? el('div', { className: 'meter' }, el('span', {}, bar), `念到 ${pct}%`) : null,
      el('div', { className: 'acts' },
        el('button', { className: 'go', disabled: !n, onclick: () => go('prompter', s) }, icon('mic'), pct && s.session.pos < len - 2 ? '繼續提詞' : '開始提詞'),
        el('button', { textContent: '編輯', onclick: () => go('editor', s) }),
        s.session?.runs?.some(r => r.text) ? el('button', { textContent: '校對', onclick: () => go('review', s) }) : null));
  }));
  const lost = [...unsaved].filter(id => !scripts.get(id)?.deleted).length;
  if (lost && $('toast').textContent === FULL) $('toast').hidden = true;      // 下面已經寫了，不用說兩次
  if (lost) $('list').prepend(el('p', { className: 'warn', role: 'alert', textContent: `儲存空間滿了，有 ${lost} 篇還沒存到，關掉這一頁就會不見。刪掉幾篇不用的講稿，就會自動補存。` }));
  if (!show.length) $('list').append(el('div', { className: 'empty' }, ...(all.length
    ? [el('p', { textContent: '找不到符合的講稿。' })]
    : [el('p', { textContent: '貼上講稿，或載入 Word、純文字檔。開始念之後，畫面會聽你的聲音自動跟到下一句。' }),
       el('button', { className: 'go', textContent: '用示範講稿試試', onclick: () => go('prompter', create('示範：找回自己的節奏', DEMO)) })])));
}
function create(title, text) { const s = { id: uid(), title, text, session: null }; save(s, 'text'); return s; }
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
function drawEditor() { $('title').value = cur.title; $('body').value = cur.text; $('saved').textContent = unsaved.has(cur.id) ? '還沒存到：儲存空間滿了' : ''; $('saved').classList.toggle('bad', unsaved.has(cur.id)); tally(); }
function tally() { const n = words($('body').value); $('count').textContent = `${n} 字，${mins(beatsOf($('body').value))}`; $('read').disabled = !n; }
$('title').oninput = $('body').oninput = () => {
  if (view !== 'editor') return;
  cur.title = $('title').value; cur.text = $('body').value; tally();
  const ok = save(cur, 'text'); $('saved').textContent = ok ? '已儲存' : '還沒存到：儲存空間滿了'; $('saved').classList.toggle('bad', !ok);
};
$('read').onclick = () => {
  if (!cur.title.trim()) { cur.title = cur.text.trim().split('\n')[0].slice(0, 18); save(cur, 'text'); }
  go('prompter');
};
$('del').onclick = () => {
  const s = cur;
  if (!scripts.has(s.id)) return go('library');
  s.deleted = true; save(s, 'deleted'); go('library');
  toast(`已刪除「${s.title || '未命名'}」`, '復原', () => { s.deleted = false; save(s, 'deleted'); if (view === 'library') drawLibrary(); });
};

/* ---------- 提詞 ---------- */
const prefs = Object.assign({ size: innerWidth < 600 ? 44 : 64, width: 14, pal: 'white', feel: 'flexible', eye: 24, lag: 0.5, lang: 'zh-TW', mirror: false, showheard: true, nopunct: true, nopause: false, shift: 0 }, ls.get('prefs', {}));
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
    if (cur.session?.src !== cur.text && cur.session?.runs?.some(r => r.text)) {      // 先把念過的那份存好再重來，不能只留幾秒讓人決定
      const old = cur.session, c = { id: uid(), title: (cur.title || '未命名') + '（舊版）', text: old.src, session: old };
      save(c, 'text'); save(c);
      if (!unsaved.has(c.id)) toast(`講稿改了大半，會從頭開始記錄。之前念的留在「${c.title}」`, '不用留', () => { c.deleted = true; save(c, 'deleted'); if (view === 'library') drawLibrary(); });
    }
    if (cur.session?.src !== cur.text || !cur.session) cur.session = { v: 2, src: cur.text, t0: 0, pos: 0, runs: [], pauses: [], edits: {}, picks: {} };
    ses = cur.session;
  }
  const text = cur.text;
  tokens = E.tokenize(text); lines = E.splitLines(text, tokens);
  tracker = new E.Tracker(tokens, prefs.feel);
  if (ses.pos >= endPos()) ses.pos = 0;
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
  shownPos = -1; shownLine = -1; filling = null; measure();
  resume(tracker.pos); say('');
  if (ses.t0) stash();
  stored = JSON.stringify(ses); opened = sig();
  $('heard').textContent = '';
  applyPrefs(); setMic('idle');
  document.fonts?.ready.then(() => view === 'prompter' && paint(true));
}
function applyPrefs() {
  const p = $('prompter');
  p.style.setProperty('--fs', fontPx() + 'px');
  p.style.setProperty('--cols', prefs.width);
  p.dataset.pal = prefs.pal;
  p.classList.toggle('mirror', prefs.mirror);
  document.querySelectorAll('[data-size]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.size === prefs.size));
  document.querySelectorAll('[data-feel]').forEach(b => b.setAttribute('aria-pressed', b.dataset.feel === prefs.feel));
  document.querySelectorAll('[data-pal]').forEach(b => b.tagName === 'BUTTON' && b.setAttribute('aria-pressed', b.dataset.pal === prefs.pal));
  $('smaller').disabled = fontPx() <= SIZES[0]; $('bigger').disabled = fontPx() >= Math.min(roomPx(), SIZES.at(-1)); $('size').max = Math.min(roomPx(), SIZES.at(-1));
  $('heard').style.visibility = prefs.showheard ? '' : 'hidden';
  for (const k of ['size', 'eye', 'lag', 'lang', 'width']) $(k).value = prefs[k];
  for (const k of ['mirror', 'showheard', 'nopunct', 'nopause']) $(k).checked = prefs[k];
  $('shift').value = prefs.shift;
  if (view === 'prompter') {
    $('roll').style.paddingTop = eyeY() + 'px';
    $('guide').style.top = 0;
    paint(true);
  }
}
const eyeY = () => Math.round($('stage').clientHeight * prefs.eye / 100);
for (const k of ['size', 'eye', 'lag', 'width', 'lang', 'mirror', 'showheard', 'nopunct', 'nopause', 'shift']) $(k).addEventListener('input', () => {
  const n = $(k);
  handsOff = 0; prefs[k] = n.type === 'checkbox' ? n.checked : k === 'lang' ? n.value : +n.value || 0;
  ls.set('prefs', prefs);
  if (view === 'prompter') applyPrefs();
  if (k === 'lang' && listening) { listener.lang = prefs.lang; listener.flush(); }
});
// A−／A+：念到一半也能按。只換大小，正在念的字留在箭頭旁邊，不重新捲
// 字再大，一行至少要放得下三個字、直的至少看得到兩三行，不然正在念的那行會被擠出畫面
const roomPx = () => Math.max(56, Math.floor(Math.min((innerWidth - 44) / 3.1, innerHeight / 4.4)));
const fontPx = () => Math.min(prefs.size, roomPx());
const SIZES = [28, 32, 36, 40, 44, 48, 56, 64, 72, 80, 92, 104, 120, 140];
function resize(d) {
  const now = fontPx(), v = d > 0 ? SIZES.find(x => x > now) : SIZES.findLast(x => x < now);
  if (!v || (d > 0 && now >= roomPx())) return;
  inPlace(() => setPref('size', v));
}
// 重新排版，但正在聽的時候留在原本念到的地方，不重新捲
function inPlace(f) {
  const keep = [vis, visV, run, runV], live = listening;
  f();
  if (live) { [vis, visV, run, runV] = keep; mark(true); place(pathAt(run)); point(0); kick(); }
}
// 字型不擋畫面，可能在提詞途中才載好：字寬會變，要重量一次
document.fonts?.addEventListener?.('loadingdone', () => { if (view === 'prompter' && lines.length) { const at = handsOff; inPlace(() => paint(true)); handsOff = at; } });
$('smaller').onclick = () => resize(-1);
$('bigger').onclick = () => resize(1);
$('zoom').onmousedown = e => e.preventDefault();   // 不搶焦點，空白鍵仍然是開始／暫停
const setPref = (k, v) => { handsOff = 0; prefs[k] = v; ls.set('prefs', prefs); applyPrefs(); };
document.querySelectorAll('button[data-size]').forEach(b => b.onclick = () => setPref('size', +b.dataset.size));
document.querySelectorAll('button[data-pal]').forEach(b => b.onclick = () => setPref('pal', b.dataset.pal));
document.querySelectorAll('button[data-feel]').forEach(b => b.onclick = () => { setPref('feel', b.dataset.feel); if (tracker) { const p = tracker.pos; tracker = new E.Tracker(tokens, prefs.feel); tracker.seek(p); } });
$('closeopts').onclick = () => $('opts').click();
addEventListener('resize', () => view === 'prompter' && applyPrefs());

/* ---------- 動畫 ----------
   tracker.pos 是辨識確認的位置，比嘴巴慢、一次跳好幾個字。
   vis 是「估計你正在念的字」：填色、箭頭、捲動三個都只看它，所以不會各指各的。
   每一格畫面只改一個字的填色和捲動量，所以手機也順。 */
let vis = 0, visV = 0, rate = 4.2, heardAt = 0, moveAt = 0, movePos = 0, topY = 0, vel = 0, raf = 0, lastT = 0, filling = null, rowTop = [], spanTop = [], first = [], count = [];
// prefs.lag：辨識大約比嘴巴慢幾秒。每支手機不同、網頁量不到，所以讓人自己微調。寧可少估：慢一點還看得到字，超前就找不到自己念到哪
let rateS = 4.2, beat = 0.6, rest = [], spoke = [];
// 語速、填色、捲動都用「拍」算，不用「第幾個字」：英文一個字母一格，一秒會念過十幾格，用格數算永遠追不上。中文一字一拍，兩者相同
let sum = [0];
const toB = p => { const i = Math.min(sum.length - 1, Math.max(0, Math.floor(p))); return sum[i] + ((sum[i + 1] ?? sum[i]) - sum[i]) * (p - i); };
function toT(b) {
  const n = sum.length - 1; if (b <= 0) return 0; if (b >= sum[n]) return n;
  let lo = 0, hi = n; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (sum[m] <= b) lo = m; else hi = m; }
  return lo + (b - sum[lo]) / (sum[hi] - sum[lo]);
}
function measure() {
  rowTop = rows.map(r => r.offsetTop);
  spanTop = []; first = []; count = [];
  lines.forEach((l, i) => { for (let t = l.a; t < l.b; t++) {
    const same = t > l.a && spans[t] === spans[t - 1];
    first[t] = same ? first[t - 1] : t; count[first[t]] = t - first[t] + 1;
    spanTop[t] = same ? spanTop[t - 1] : rowTop[i] + spans[t].offsetTop;
  } });
  chart();
}
// 念到哪裡算「念完」：最後一句要念過一半。結尾只有「謝謝」兩個字時才不會提早結束
function endPos() {
  const l = lines.findLast(x => x.b > x.a);
  return l ? Math.max(tokens.length - 2, l.a + Math.ceil((l.b - l.a) / 2)) : 0;
}
function lineAt(p) {
  const i = lines.findIndex(l => l.b > p + 0.3);
  if (i >= 0) return i;
  let k = lines.length - 1; while (k > 0 && lines[k].a === lines[k].b) k--;
  return k;
}
function mark(force) {
  if (!lines.length) return;
  const pos = Math.floor(vis), li = lineAt(vis);
  if (pos !== shownPos || force) {
    const lo = force || shownPos < 0 ? 0 : Math.min(pos, shownPos), hi = force || shownPos < 0 ? tokens.length : Math.max(pos, shownPos);
    for (let t = lo; t < hi; t++) if (t === first[t]) spans[t].classList.toggle('r', t + count[t] <= pos);
    shownPos = pos;
  }
  const f = pos < tokens.length ? first[pos] : null, node = f == null ? null : spans[f], part = f == null ? 0 : (vis - f) / count[f];
  if (filling && filling !== node) { filling.classList.remove('f'); filling.style.removeProperty('--f'); }
  if (node && part > 0.02) { if (filling !== node) node.classList.add('f'); node.style.setProperty('--f', (part * 100).toFixed(0) + '%'); filling = node; } else { node?.classList.remove('f'); filling = null; }
  if (li !== shownLine || force) {
    const lo = force || shownLine < 0 ? 0 : Math.min(li, shownLine), hi = force || shownLine < 0 ? rows.length : Math.max(li, shownLine) + 2;
    for (let i = lo; i < Math.min(hi, rows.length); i++) {
      const c = rows[i].classList;
      c.toggle('past', i < li); c.toggle('cur', i === li); c.toggle('next', i === li + 1);
      if (i === li) rows[i].setAttribute('aria-current', 'true'); else rows[i].removeAttribute('aria-current');
    }
    shownLine = li;
  }
}
function progressInfo() {
  const pos = tracker.pos;
  $('track').firstElementChild.style.transform = `scaleX(${pos / Math.max(1, tokens.length)})`;
  const t = pos >= endPos() ? '念完了' : '剩' + mins(sum.at(-1) - sum[pos]);
  if ($('left').textContent !== t) $('left').textContent = t;
}
// 從確認的位置往前推 sec 秒會念到哪。逗號、句號會換氣，推過去要多花時間，才不會你停下來它還往前跑
function reach(p, sec) {
  const top = Math.ceil(toT(toB(p) + Math.max(6, Math.ceil(beat * rateS) + 3)) - 1e-6);
  while (p < top) {
    const w = (sum[p + 1] - sum[p]) / rateS, cost = w + (rest[p] || 0);
    if (sec < cost) return p + Math.min(1, sec / w);
    sec -= cost; p++;
  }
  return top;
}
function guess(quiet) {
  const pos = tracker.pos;
  if (pos >= endPos()) return tokens.length;
  if (quiet > beat + 0.9) return pos;                                  // 真的停下來了：接下來要念的就是 pos
  return reach(pos, prefs.lag + Math.min(quiet, beat * 1.15));
}
/* 像片尾字幕那樣連續往上流，不是一行一行跳。
   path[t]：念到第 t 個字時該捲到哪裡（同一行念到一半，就捲了半行），前後幾個字平均過，長短行之間速度才不會忽快忽慢。
   run：捲動目前走到第幾個字，平滑地跟著 vis。
   slip：跳句、倒回時和新位置的距離，平滑收到 0。 */
let path = [0], rowH = 60, run = 0, runV = 0, slip = 0, slipV = 0, pull = 4.5, arrowRow = 0, hop = 0, arrowY = 0, spanH = 0, tight = 1;
function chart() {
  const n = tokens.length, y = new Float64Array(n + 1), R = 5;
  rowH = parseFloat(getComputedStyle($('roll')).lineHeight) || 60; spanH = spans[0]?.offsetHeight || rowH;
  const text = cur.text;
  sum = [0]; for (const w of E.beats(tokens)) sum.push(sum[sum.length - 1] + w);
  rest = tokens.map((t, i) => { const c = text.slice(t.e, tokens[i + 1]?.s ?? t.e); return /[。！？!?\n]|\.\s/.test(c) ? 0.45 : /[，、；：,;:]/.test(c) ? 0.15 : 0; });
  for (let a = 0; a < n;) {
    let b = a + 1; while (b < n && spanTop[b] === spanTop[a]) b++;
    const next = b < n ? spanTop[b] : spanTop[a];
    for (let t = a; t < b; t++) y[t] = spanTop[a] + (next - spanTop[a]) * (t - a) / (b - a);
    a = b;
  }
  y[n] = n ? spanTop[n - 1] : 0;
  // 字很大時一行只有兩三個字，慢個幾個字就差好幾行：一行字越少，捲動要跟得越緊
  let k = 1; for (let t = 1; t < n; t++) if (spanTop[t] !== spanTop[t - 1]) k++;
  tight = Math.min(3, Math.max(1, 5 * k / Math.max(1, sum[n])));
  const yAt = p => { const i = Math.floor(p); return y[i] + ((y[i + 1] ?? y[i]) - y[i]) * (p - i); };
  path = Array.from(y, (_, t) => { let all = 0; for (let k = -R; k <= R; k++) all += yAt(toT(sum[t] + k)); return Math.max(0, all / (2 * R + 1) - rowH / 2 - eyeY()); });
}
function pathAt(p) { const t = Math.min(path.length - 1, Math.max(0, p)), i = Math.floor(t); return path[i] + ((path[i + 1] ?? path[i]) - path[i]) * (t - i); }
// 從畫面現在的地方，平滑接到目前這句
function anchor(v = 0) { run = vis; runV = 0; slip = topY - pathAt(run); slipV = v; pull = Math.abs(slip) > rowH * 5 ? 6 : 4; }
function glide(dt) {
  if (Math.abs(toB(vis) - toB(run)) > 14) anchor(vel);                                           // 倒回或跳到遠處
  const want = Math.max(-4, Math.min(rateS * 2, Math.min(visV, rateS) * 0.8 + (toB(vis) - toB(run)) * 1.1 * tight));
  runV += (want - runV) * (1 - Math.exp(-dt * tight / 0.6));
  run = toT(toB(run) + runV * dt);
  const w = pull; slipV += (-w * w * slip - 2 * w * slipV) * dt; slip += slipV * dt;
  if (Math.abs(slip) < 0.3 && Math.abs(slipV) < 3) slip = slipV = 0;
  const y = Math.max(0, pathAt(run) + slip);
  vel = (y - topY) / dt; place(y);
  return !slip && Math.abs(want) < 0.05 && Math.abs(runV) < 0.05;                                           // true = 已經停穩
}
function place(y) {   // 整數部分用捲動、小數部分用位移，慢速移動才不會一格一格跳
  topY = y; const n = Math.round(y);
  $('stage').scrollTop = n; $('roll').style.translate = `0 ${(n - y).toFixed(2)}px`;
}
// 箭頭貼著正在念的那一行走，換行時很快滑到下一行，不會指在兩行中間
function point(dt) {
  if (!tokens.length) return;
  const t = Math.min(tokens.length - 1, Math.max(0, Math.floor(toT(toB(vis) + rateS * (visV > 0.5 ? 0.12 : 0) + 0.05))));
  if (spanTop[t] !== spanTop[arrowRow]) { hop = dt ? hop + spanTop[arrowRow] - spanTop[t] : 0; if (Math.abs(hop) > rowH * 3) hop = 0; }
  arrowRow = t; hop *= dt ? Math.exp(-dt / 0.06) : 0; if (Math.abs(hop) < 0.3) hop = 0;
  arrowY = spanTop[t] - topY + hop;
  const g = $('guide').style, h = fontPx() * 1.65, y = arrowY + (spanH - h) / 2;
  g.transform = `translateY(${y.toFixed(1)}px)`; g.opacity = y > $('stage').clientHeight - h * 0.6 ? 0 : 1;
}
// 立刻到位（開啟、改字級、轉向時用）；平常換位置用 kick() 讓動畫自己追上
function paint(force) {
  if (!lines.length) return;
  if (force) { measure(); vis = tracker.pos; visV = 0; mark(true); progressInfo(); vel = 0; if (Date.now() >= handsOff) { run = vis; runV = slip = slipV = 0; place(pathAt(run)); peek(); } point(0); return; }
  progressInfo(); kick();
}
function kick() { if (!raf) { lastT = 0; raf = requestAnimationFrame(frame); } }
function frame(now) {
  raf = 0;
  if (view !== 'prompter' || !lines.length) return;
  const dt = Math.min(0.05, lastT ? (now - lastT) / 1000 : 0.016); lastT = now;
  const quiet = listening && heardAt ? (performance.now() - heardAt) / 1000 : Infinity, to = guess(quiet);
  rateS += (rate - rateS) * (1 - Math.exp(-dt / 0.8));
  if (toB(to) < toB(vis) - 8) { vis = to; visV = 0; }                                              // 倒回去重念：直接退回
  else {
    const moving = to > tracker.pos && quiet < beat, d = toB(to) - toB(vis);
    const want = Math.max(quiet > beat + 0.9 ? -3 : 0, Math.min(Math.max(rateS * 2, d * 3), (moving ? rateS : 0) + d * 2.5));
    visV += (want - visV) * (1 - Math.exp(-dt / 0.12));
    vis = toT(toB(vis) + visV * dt);
    if (Math.abs(toB(to) - toB(vis)) < 0.05 && Math.abs(visV) < 0.2) { vis = to; visV = 0; }
  }
  mark(false);
  let still = true;
  if (Date.now() < handsOff) { topY = $('stage').scrollTop; anchor(); still = !listening; $('roll').style.translate = ''; peek(); }
  else still = glide(dt);
  point(dt);
  if (listening || !still || visV || vis !== to) raf = requestAnimationFrame(frame);
}
// 看最近幾秒「總共念了幾個字 ÷ 花了幾秒」，換氣時間另外扣掉；辨識一次送很多字時也不會誤以為你念很快
function pace() {
  const now = performance.now(), d = toB(tracker.pos) - toB(movePos), s = (now - moveAt) / 1000;
  // 這段時間送來的字數夠多，表示你一直在念，只是手機隔很久才送一次；字太少就是你停頓了，不算進節奏
  if (d > 0 && d < 40 && s > 0.05 && s < 5 && d > s * rate * 0.55) beat += (Math.min(4, Math.max(0.3, s)) - beat) * 0.3;
  if (d > 0 && d < 30 && d < s * 9 + 6 && s < 5) {      // 一瞬間前進太多是跳句，不是念得快
    let br = 0; for (let t = movePos; t < tracker.pos; t++) br += rest[t] || 0;
    spoke.push([d, Math.max(0.05, s - br)]); if (spoke.length > 14) spoke.shift();
    let n = 9, sec = 9 / 4.2; for (const [a, b] of spoke) { n += a; sec += b; }
    rate = Math.min(8, Math.max(2.2, n / sec));
  }
  moveAt = now; movePos = tracker.pos;
}
// 沒在聽的時候可以慢慢往下看，不會自己彈回來；看不到目前這句時才出現「回到目前這句」
function peek() {
  const r = rows[shownLine], y = r ? rowTop[shownLine] - $('stage').scrollTop : 0;
  $('back').hidden = !(Date.now() < handsOff && !listening && r && (y < 0 || y > $('stage').clientHeight * 0.8));
}
function recenter() { handsOff = 0; topY = $('stage').scrollTop; vel = 0; anchor(); $('back').hidden = true; kick(); }
$('back').onclick = recenter;
$('stage').addEventListener('scroll', () => { if (Date.now() < handsOff && !listening) peek(); }, { passive: true });
// 手動捲動時先放手：正在聽是 4 秒，沒在聽就一直放手
for (const ev of ['touchmove', 'wheel']) $('stage').addEventListener(ev, () => { handsOff = listening ? Date.now() + 4000 : Infinity; kick(); }, { passive: true });
// KTV 式的起唱倒數；你先開口就立刻收起來
let cueTimer = 0;
function cue(on) {
  clearTimeout(cueTimer); $('cue').hidden = !on;
  if (on) { $('cue').style.top = Math.max(6, eyeY() - 30) + 'px'; cueTimer = setTimeout(() => cue(false), 3000); }
}

/* 一「輪」= 一次連續往前念。倒回去重念就開新的一輪，校對時採用最後念的那次 */
function openRun(from) {
  runToks = []; live = []; liveCut = 0; liveTimes = [];
  ses.runs = ses.runs.filter(r => r.text);
  ses.runs.push({ from, to: from, text: '', times: [] });
}
// 從上次停的地方接著念，就續寫同一輪，半句話才不會被拆開
function resume(pos) {
  const r = ses.runs[ses.runs.length - 1], toks = r?.text && pos > 0 && r.to === pos ? E.tokenize(r.text, false) : null;
  if (!toks || toks.length !== r.times.length) return openRun(pos);
  toks.forEach((t, i) => t.t = r.times[i]);
  runToks = toks; live = []; liveCut = 0; liveTimes = []; tracker.seek(pos, toks.length);
}
function stash() {
  const r = ses.runs[ses.runs.length - 1], all = runToks.concat(live.slice(liveCut));
  r.text = all.map(t => (t.sp ? ' ' : '') + t.ch).join('');
  r.times = all.map(t => Math.round(t.t));
  r.to = Math.max(r.to, tracker.pos);
  ses.pos = tracker.pos;
}
// 只有真的念過、改過才存。停在舊畫面的分頁關掉時，不能把別的分頁剛錄好的蓋掉
let stored = '', opened = '';
const sig = () => JSON.stringify([ses.runs.filter(r => r.text).map(r => [r.from, r.text]), ses.edits, ses.picks, ses.extra]);
function store() {
  clearTimeout(storeTimer); storeTimer = 0;
  if (!ses || cur?.session !== ses || !ses.t0) return;
  stash();
  const now = JSON.stringify(ses);
  if (now === stored) return;
  if ((ls.get('s:' + cur.id)?.sessAt || 0) > (cur.sessAt || 0) && sig() === opened) return;
  if (save(cur)) { stored = now; opened = sig(); }
}
const storeSoon = () => { if (!storeTimer) storeTimer = setTimeout(store, 3000); };

function onText(text) {
  if (!listening && !tailing) return;
  const now = tailing ? Math.min(clock(), tailing.at) : clock(), toks = E.tokenize(text, false);
  const old = liveTimes.length, k = toks.length - old;
  if (k > 0) {   // 一次送來好幾個字：照每個音的長短，往回分配時間
    const w = E.beats(toks).slice(old), all = w.reduce((x, y) => x + y, 0), from = Math.max(lastText, now - all * 260);
    let at = 0; for (const x of w) { at += x; liveTimes.push(from + (now - from) * at / all); }
  }
  liveTimes.length = toks.length;
  lastText = now;
  toks.forEach((t, i) => t.t = liveTimes[i]);
  live = toks; liveCut = Math.min(liveCut, live.length);
  const heard = runToks.concat(live.slice(liveCut));
  $('heard').replaceChildren(el('bdi', { textContent: text.slice(-60) }));
  const hit = tracker.feed(heard);
  if (hit?.same) ses.runs[ses.runs.length - 1].to = Math.max(ses.runs[ses.runs.length - 1].from, hit.pos);
  else if (hit?.back) {
    const moved = heard.slice(hit.cut), keepCut = live.length - moved.length;
    const r = ses.runs[ses.runs.length - 1], kept = heard.slice(0, hit.cut);
    r.text = kept.map(t => (t.sp ? ' ' : '') + t.ch).join(''); r.times = kept.map(t => Math.round(t.t));
    const inLive = live, times = liveTimes;
    openRun(hit.from);
    live = inLive; liveTimes = times;
    if (keepCut >= 0) liveCut = keepCut; else { runToks = moved.slice(0, -keepCut); liveCut = 0; }
    tracker.seen = moved.length;
  }
  if (hit) { heardAt = performance.now(); cue(false); pace(); if (hit.back) { vis = Math.min(vis, tracker.pos); visV = 0; } paint(); storeSoon(); }
  if (tailing) return;
  say(tracker.lost ? '還沒對上講稿。照稿念下一句就會接上，或直接點你要念的那句。' : '');
  clearTimeout(endTimer);
  if (tracker.pos >= endPos()) endTimer = setTimeout(() => { if (listening) pause(); }, tracker.leap ? 6000 : 1800);   // 剛從很前面跳過來的，可能只是閒聊提到結尾的詞，多等一下
}
function onCommit() {
  if (!ses) return;
  runToks = runToks.concat(live.slice(liveCut)); live = []; liveCut = 0; liveTimes = [];
}
const ASK = '等待麥克風授權… 手機詢問時請按「允許」。';
const OFFLINE = '網路斷了，正在重新連線。這段時間念的字聽不到，等這行字消失再接著念。';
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
  text: onText, commit: onCommit, done: onTail,
  state(s, why) {
    if (s === 'live') { if (unheard()) { zero(); lastText = 0; } else if (newRec && ses.recs) ses.recs[ses.recs.length - 1] = clock(); newRec = false; ses.live = true; setMic('live'); awake(true); if (fresh) { fresh = false; cue(true); } if ($('msg').textContent === ASK) say(''); }
    else if (s === 'steady') { if ($('msg').textContent === OFFLINE) say(''); }
    else if (s === 'retry') say(why === 'quiet' ? '我在聽，準備好就開始念。' : OFFLINE);
    else if (listening) { pause(); if (why) say(WHY[why] || WHY.network); }
  },
});
function say(t) { if ($('msg').textContent !== t) $('msg').textContent = t; $('msg').hidden = !t; }
function setMic(s) {
  $('prompter').classList.toggle('live', s === 'live');
  $('mic').querySelector('use').setAttribute('href', s === 'live' ? '#i-pause' : '#i-mic');
  $('mic').lastElementChild.textContent = s === 'live' ? '暫停' : s === 'wait' ? '準備中' : ses && !unheard() ? '繼續' : '開始';
}
async function awake(on) { try { if (on && wake) return; if (on) wake = await navigator.wakeLock.request('screen'); else { await wake?.release(); wake = null; } } catch {} }
// 還沒有真正聽到過（第一次按開始、麥克風被擋）：字幕時間要等開始聽才起算
const unheard = () => !ses.t0 || (!ses.live && !ses.runs.some(r => r.text));
let newRec = false;
function zero() { ses.t0 = Date.now(); ses.pauses = []; delete ses.recs; }
function play() {
  catchUp();
  if (!Listener.ok) return say(WHY.none);
  say(''); $('panel').hidden = true; $('opts').setAttribute('aria-expanded', false); $('toreview').classList.remove('hot');
  tailing && (tailing.ask = false); listener.settle();
  if (tracker.pos >= endPos()) jump(0);
  // 念完後從頭再來，或隔了 20 分鐘以上才接著念：攝影機應該是新的一段影片，字幕時間要重新從 0 算
  if (unheard()) zero();
  else if ((ses.done && tracker.pos < 4) || clock() - (ses.pauses.at(-1)?.a ?? clock()) > 12e5) { (ses.recs ||= [0]).push(clock()); ses.done = false; newRec = true; }
  const p = ses.pauses[ses.pauses.length - 1];
  if (p && p.b == null) p.b = clock();
  lastText = clock(); listening = true; heardAt = 0; recenter();
  fresh = true; setMic('wait'); say(ASK); note('press start'); listener.start(prefs.lang); paint();
}
// 按下暫停後再收大約一秒，已經說出口、還在辨識的最後幾個字才不會漏掉
let tailing = null;
function pause(ask = true) {
  if (!listening) return;
  clearTimeout(endTimer);
  tailing = { at: clock(), ask }; listening = false;
  if (Date.now() < handsOff) handsOff = Infinity;
  ses.pauses.push({ a: clock(), b: null });
  cue(false); setMic('idle'); awake(false); listener.finish();
}
function onTail() {
  const t = tailing; tailing = null;
  if (!t || !ses) return;
  const end = tracker.pos >= endPos();
  if (end) ses.done = true;
  store();
  if (unsaved.has(cur.id)) say('儲存空間滿了，剛剛念的還沒存到。先別關掉這一頁，回講稿庫刪掉不用的講稿，就會自動補存。');
  if (t.then) return t.then();
  if (end && t.ask && view === 'prompter' && !$('export').open) { $('toreview').classList.add('hot'); askExport(); }
}
function finishNow() { pause(false); if (tailing) { tailing.ask = false; tailing.then = null; } listener.settle(); }
function jump(pos) {
  if (tailing) tailing.ask = false;
  if (listening) listener.flush(); else { listener.settle(); onCommit(); }
  if (ses.t0) stash();
  tracker.seek(pos); ses.pos = vis = movePos = tracker.pos; moveAt = heardAt = visV = 0;
  openRun(tracker.pos);
  recenter(); $('heard').textContent = ''; say(''); clearTimeout(endTimer);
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
function leavePrompter() { finishNow(); onCommit(); $('back').hidden = true; store(); ses.runs = ses.runs.filter(r => r.text); if (!ses.t0) cur.session = null; $('panel').hidden = true; $('toreview').classList.remove('hot'); }
$('mic').onclick = () => listening ? pause() : play();
$('redo').onclick = redo;
$('exit').onclick = () => go('library');
$('toreview').onclick = () => { if (!ses.runs.some(r => r.text) && !runToks.length && !live.length) return say('還沒有念過的內容。按「開始」念一段，再回來校對。'); if (listening) pause(false); if (tailing) tailing.then = () => go('review'); else go('review'); };
$('opts').onclick = () => { const h = $('panel').hidden = !$('panel').hidden; $('opts').setAttribute('aria-expanded', !h); };
$('restart').onclick = () => {
  finishNow(); const old = cur.session, s = cur;
  cur.session = ses = null; $('panel').hidden = true; drawPrompter(); setMic('idle');
  if (old.t0) { save(s); toast('已清空這篇的紀錄，從頭開始', '復原', () => {
    if (s.deleted) return;
    if (cur === s && view === 'prompter') finishNow();
    s.session = old; if (cur === s) ses = null;      // 已經換到別篇的話，不能動那篇的紀錄
    save(s); if (cur === s && view !== 'editor') go(view);
  }); }
};
addEventListener('keydown', e => {
  if (view !== 'prompter' || $('export').open || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
  const k = e.key;
  if (k === ' ' && e.target.tagName !== 'BUTTON') listening ? pause() : play();
  else if (['ArrowDown', 'ArrowRight', 'PageDown'].includes(k)) step(1);
  else if (['ArrowUp', 'ArrowLeft', 'PageUp'].includes(k)) step(-1);
  else if ((k === '+' || k === '=' || k === '-') && !e.ctrlKey && !e.metaKey) resize(k === '-' ? -1 : 1);
  else if (k === 'Escape') { if (!$('panel').hidden) $('opts').click(); else go('library'); }
  else return;
  e.preventDefault();
});
document.addEventListener('visibilitychange', () => { if (document.hidden) settle(); if (document.hidden && view === 'prompter' && listening) { finishNow(); say('畫面離開過，已自動暫停。按「繼續」接著念。'); } if (!document.hidden) catchUp(); });
addEventListener('pagehide', () => { settle(); if (view === 'prompter') store(); });

/* ---------- 校對 ---------- */
let fresh = false;
let result = [], only = null, editing = -1;
let computed = '';
function compute() {
  const key = cur.id + ses.t0 + ses.src + ses.runs.map(r => r.from + ':' + r.to + r.text).join('|');
  if (key !== computed) { result = E.review(ses.src, ses.runs.filter(r => r.text)); computed = key; }
  ses.edits ||= {}; ses.picks ||= {}; ses.extra ||= {}; ses.again ||= {};
  // 按過「重念」的句子：真的念了新的一次，才換掉之前改好的字
  for (const i in ses.again) if (result[i]?.takes.some(t => t.t0 > ses.again[i] && t.cover >= 0.5)) { delete ses.edits[i]; delete ses.picks[i]; delete ses.again[i]; }
}
/* 念完：問要不要輸出文字講稿 */
let which = 'said';
function askExport() {
  compute(); which = 'said'; $('edone').textContent = unsaved.has(cur.id) ? '儲存空間滿了，這次念的還沒存到。請先複製或下載，再回講稿庫刪掉不用的講稿。' : '';
  const use = result.map((r, i) => i).filter(i => !result[i].silent), diff = use.filter(i => pickOf(i) && differs(i) && ses.edits[i] == null).length, miss = use.filter(i => !pickOf(i) && !ses.edits[i]).length, more = result.extras.filter(kept).length;
  $('esum').textContent = diff || miss || more ? `有 ${[diff && `${diff} 句跟講稿不一樣`, miss && `${miss} 句沒念到`, more && `${more} 段講稿外多說的話`].filter(Boolean).join('、')}。` : '每一句都跟講稿一樣。';
  $('eshare').hidden = !navigator.share || !!self.claude?.use;
  drawExport(); $('export').showModal();
}
// 講稿裡的提示（括號的四種寫法，跟提詞時略過的一樣）
const bare = t => t.replace(/【[^】\n]*】|\[[^\]\n]*\]|（[^）\n]*）|\([^)\n]*\)/g, '');
// 原本講稿：照原來的分段和標點，只拿掉提示
const chosen = () => which === 'said' ? txt() : bare(ses.src).split('\n').map(l => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
function drawExport() { document.querySelectorAll('[data-which]').forEach(b => b.setAttribute('aria-pressed', b.dataset.which === which)); $('epre').textContent = chosen(); $('epre').scrollTop = 0; }
document.querySelectorAll('[data-which]').forEach(b => b.onclick = () => { which = b.dataset.which; drawExport(); });
$('ecopy').onclick = async () => {
  try { await navigator.clipboard.writeText(chosen()); $('edone').textContent = '已複製，可以貼到剪輯軟體或備忘錄。'; }
  catch { getSelection().selectAllChildren($('epre')); $('edone').textContent = '自動複製沒成功，文字已選取，請長按複製。'; }
};
const fileName = () => (cur.title || '講稿').replace(/[\\/:*?"<>|]/g, '') + (which === 'said' ? '（實際念的）' : '') + '.txt';
$('esave').onclick = async () => {
  if (self.claude?.use) { try { await saver.save({ filename: fileName(), data: chosen() }); $('edone').textContent = '已下載。'; } catch { $('edone').textContent = '沒有下載，請改用「複製文字」。'; } return; }
  el('a', { href: URL.createObjectURL(new Blob(['\ufeff' + chosen()], { type: 'text/plain' })), download: fileName() }).click(); $('edone').textContent = '已下載文字檔。';
};
$('eshare').onclick = async () => { try { await navigator.share({ title: cur.title, text: chosen() }); } catch {} };
$('ereview').onclick = () => { $('export').close(); go('review'); };
$('eagain').onclick = () => { $('export').close(); jump(0); };
$('eclose').onclick = () => $('export').close();
$('export').onclick = e => { if (e.target === $('export')) $('export').close(); };
function drawReview() {
  ses = cur.session;
  if (!ses?.runs?.length) return go('library');
  compute();
  $('rtitle').textContent = cur.title || '未命名';
  editing = -1; rec = null;
  if (only === null) only = 'diff';
  applyPrefs(); drawLines();
}
const pickOf = i => { const r = result[i], p = ses.picks[i]; return r.takes[p < r.takes.length ? p : r.pick]; };
const plain = segs => segs.map(s => s.t).join('').trim();
const final = i => ses.edits[i] ?? (pickOf(i) ? plain(pickOf(i).read) : '');
const differs = i => !pickOf(i)?.clean;
// 講稿外多說的話：前後句採用的是同一次念的就留著；後來重念蓋掉的（例如「等一下我講錯了」）預設不放
const extraOf = x => ses.extra[x.key] || {};
const kept = x => extraOf(x).on ?? (!x.off && [x.after, x.before].some(i => i != null && pickOf(i)?.run === x.run));
const extraText = x => extraOf(x).text ?? x.text;
// 依講稿順序，把每一句和多說的話排在一起
function flow() {
  const out = [], put = i => result.extras.filter(x => x.at === i).sort((a, b) => a.t0 - b.t0).forEach(x => out.push({ x }));
  result.forEach((r, i) => { put(i); if (!r.silent) out.push({ i }); });
  put(result.length);
  return out;
}
// 改到一半還沒按「完成」的字。離開、複製、改別句之前先收下，不會白打
let typing = null;
function settle() { if (typing && typing.inp.value !== typing.was) { typing.was = typing.inp.value; typing.put(typing.was.trim()); save(cur); } }
$('review').addEventListener('click', e => e.target !== typing?.inp && settle(), true);
function drawLines() {
  settle(); typing = null;
  const use = result.map((r, i) => i).filter(i => !result[i].silent);
  const diff = use.filter(i => pickOf(i) && differs(i)).length, miss = use.filter(i => !pickOf(i)).length;
  const tabs = [['diff', diff, '不一樣'], ['miss', miss, '沒念到'], ['all', use.length, '全部句子']];
  if (result.extras.length) tabs.splice(2, 0, ['more', result.extras.length, '多說的']); else if (only === 'more') only = 'diff';
  $('sum').replaceChildren(...tabs.map(([k, n, t]) => { const b = el('button', { onclick() { only = k; editing = -1; drawLines(); document.querySelector(`#sum [data-f=${k}]`).focus(); } }, el('b', { textContent: n }), t); b.dataset.f = k; b.setAttribute('aria-pressed', k === only); return b; }));
  const seg = (cls, list) => el('p', { className: cls }, ...list.map(s => s.k ? el('mark', { textContent: s.t }) : s.t));
  const change = f => () => { f(); save(cur); drawLines(); };
  const extra = x => {
    const set = o => ses.extra[x.key] = { ...extraOf(x), ...o }, on = kept(x);
    if (editing === x.key) return editor(extraText(x), v => set({ text: v, on: true }));
    return el('li', { className: on ? 'extra' : 'extra off' },
      el('div', {}, el('p', { className: 'said', textContent: extraText(x) }), el('p', { className: 'orig', textContent: on ? '講稿外多說的，會放進字幕' : '講稿外多說的，不放進字幕' })),
      el('div', { className: 'acts' }, el('button', { textContent: '改字', onclick() { editing = x.key; drawLines(); } }), el('button', { textContent: on ? '不要這段' : '放進字幕', onclick: change(() => set({ on: !on })) })));
  };
  const editor = (value, put) => {
    const inp = el('input', { value, ariaLabel: '字幕文字' }), ok = change(() => { put(inp.value.trim()); typing = null; editing = -1; });
    typing = { inp, was: value, put };
    inp.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) ok(); };
    setTimeout(() => inp.focus());
    return el('li', {}, inp, el('div', { className: 'acts' }, el('button', { className: 'go', textContent: '完成', onclick: ok })));
  };
  $('lines').replaceChildren(...flow().filter(({ i, x }) => only === 'all' || (x ? only === 'more' : only === 'miss' ? !pickOf(i) : only === 'diff' && pickOf(i) && differs(i))).map(({ i, x }) => {
    if (x) return extra(x);
    const r = result[i], t = pickOf(i), edited = ses.edits[i] != null;
    if (editing === i) return editor(final(i), v => ses.edits[i] = v);
    return el('li', {},
      el('div', {},
        edited ? el('p', { className: 'said', textContent: ses.edits[i] || '（這句不上字幕）' }) : t ? seg('said', t.read) : el('p', { className: 'said miss', textContent: '沒念到' }),
        edited || !t ? el('p', { className: 'orig', textContent: '講稿：' + r.text }) : t.clean ? null : seg('orig', [{ t: '講稿：', k: '' }, ...t.orig])),
      el('div', { className: 'acts' },
        el('button', { textContent: '改字', onclick() { editing = i; drawLines(); } }),
        !edited && t && !t.clean ? el('button', { textContent: '用講稿', onclick: change(() => ses.edits[i] = bare(r.text).trim()) }) : null,
        edited ? el('button', { textContent: '還原', onclick: change(() => { delete ses.edits[i]; delete ses.again[i]; }) }) : null,
        r.takes.length > 1 ? el('button', { textContent: `第 ${r.takes.indexOf(t) + 1}／${r.takes.length} 次`, onclick: change(() => { ses.picks[i] = (r.takes.indexOf(t) + 1) % r.takes.length; delete ses.edits[i]; }) }) : null,
        el('button', { textContent: '重念', onclick() { ses.again[i] = Date.now() - ses.t0; goAt(r.a); } })));
  }));
  drawRecs();
  if (!$('lines').children.length) $('lines').append(el('li', {}, el('p', { textContent: '這裡沒有句子要處理。' })));
}
function goAt(pos) {
  ses.pos = pos; go('prompter');
}
$('more').onclick = () => go('prompter');

const tidy = t => prefs.nopunct ? t.replace(/[，。、；：,;]+(?!\d)/g, ' ').replace(/ +/g, ' ').trim() : t;
/* 每次錄影是一段獨立的影片，字幕時間各自從 0 開始。rec 是選到的第幾次，-1 = 攝影機沒停、全部連在一起 */
let rec = null;
const recs = () => ses.recs || [0];
const recAt = t => { const m = recs(); let k = 0; while (k + 1 < m.length && m[k + 1] <= t + 1) k++; return k; };
const takeIn = (i, k) => { const p = pickOf(i), r = result[i]; return k < 0 || (p && recAt(p.t0) === k) ? p : r.takes.filter(t => recAt(t.t0) === k && t.cover >= 0.5).at(-1); };
function drawRecs() {
  const m = recs(), n = m.map((_, k) => result.filter((r, i) => !r.silent && takeIn(i, k)).length), use = m.map((_, k) => k).filter(k => n[k]);
  $('recbox').hidden = use.length < 2;
  if (rec === null || (rec >= 0 && !use.includes(rec))) rec = use.length < 2 ? (use[0] ?? 0) : use.reduce((a, k) => n[k] >= n[a] ? k : a, use[0]);
  $('rec').replaceChildren(...use.map(k => el('option', { value: k, textContent: `第 ${k + 1} 次（${n[k]} 句）` })), el('option', { value: -1, textContent: '攝影機沒停，全部連在一起' }));
  $('rec').value = rec;
}
$('rec').onchange = () => { rec = +$('rec').value; };
// 多說的話可能很長，依字數切成一條條字幕，時間按比例分
function slice(text, a, b) {
  const k = E.tokenize(text), p = E.splitLines(text, k), n = Math.max(1, k.length);
  return p.map(l => ({ text: tidy(text.slice(l.s, l.e)), a: a + (b - a) * l.a / n, b: a + (b - a) * l.b / n }));
}
// 沒念到的句子算在哪一次錄影：跟著前一句有念到的，沒有就跟後一句
const near = i => { const has = k => result[k] && !result[k].silent && pickOf(k); let k = i; while (k >= 0 && !has(k)) k--; if (k < 0) for (k = i; k < result.length && !has(k);) k++; return has(k) ? recAt(pickOf(k).t0) : 0; };
function cues() {
  const from = rec > 0 ? recs()[rec] : 0, upto = rec >= 0 ? recs()[rec + 1] ?? Infinity : Infinity;
  const off = t => { t = Math.min(t, upto); let cut = from; if (prefs.nopause) for (const p of ses.pauses) if (p.b != null && p.a >= from && p.b <= t + 1) cut += p.b - p.a; return t - cut; };
  const c = [];
  for (const { i, x } of flow()) {
    if (x) { if (kept(x) && extraText(x) && (rec < 0 || recAt(x.t0) === rec)) c.push(...slice(extraText(x), off(x.t0) - 550, off(x.t1) + 100)); continue; }
    const t = takeIn(i, rec), text = t ? tidy(t === pickOf(i) ? final(i) : plain(t.read)) : !pickOf(i) && ses.edits[i] && (rec < 0 || near(i) === rec) && tidy(ses.edits[i]);
    if (text) c.push(t ? { text, a: off(t.t0) - 550, b: off(t.t1) + 100 } : { text, need: Math.max(800, beatsOf(text) * 240) });
  }
  // 沒聽到、自己補上的句子沒有時間：放在前後兩句中間，照字數分
  for (let i = 0; i < c.length; i++) if (c[i].a == null) {
    let j = i; while (c[j] && c[j].a == null) j++;
    const gap = c.slice(i, j), need = gap.reduce((n, x) => n + x.need, 0), p = c[i - 1], q = c[j]?.a > (p?.a ?? -Infinity) ? c[j] : null;
    let a = p ? p.b : q ? Math.min(Math.max(0, q.a - need), q.a - 300 * gap.length) : 0, long = q ? Math.min(need, q.a - a) : need;
    if (p && long < 600 * gap.length) { long = Math.min(600 * gap.length, (p.b - p.a) / 2 + Math.max(0, long)); a = q ? q.a - long : a; }      // 中間沒空檔：跟前一句借一點
    for (const x of gap) { x.a = a; a = x.b = a + long * x.need / need; }
    i = j - 1;
  }
  c.sort((x, y) => x.a - y.a);
  c.forEach((x, k) => { x.a += prefs.shift * 1000; x.b += prefs.shift * 1000; x.a = Math.max(0, x.a); if (k && x.a < c[k - 1].b) { c[k - 1].b = Math.max(c[k - 1].a + 200, x.a); x.a = Math.max(x.a, c[k - 1].b); } x.b = Math.max(x.b, x.a + 500); });
  return c;
}
const stamp = ms => { ms = Math.round(ms); const p = (n, w = 2) => String(n).padStart(w, '0'); return `${p(Math.floor(ms / 36e5))}:${p(Math.floor(ms / 6e4) % 60)}:${p(Math.floor(ms / 1e3) % 60)},${p(ms % 1e3, 3)}`; };
const srt = () => cues().map((c, i) => `${i + 1}\n${stamp(c.a)} --> ${stamp(c.b)}\n${c.text}\n`).join('\n');
const txt = () => flow().map(({ i, x }) => x ? (kept(x) ? tidy(extraText(x)) : '') : pickOf(i) || ses.edits[i] ? tidy(final(i)) : '').filter(Boolean).join('\n');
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
  let v = {};
  try { v = JSON.parse(sessionStorage.getItem('tp:view')) || {}; } catch {}
  const s = scripts.get(v.id);
  if (s && !s.deleted && v.v !== 'library' && Date.now() - v.at < 6e5) go(v.v, s); else go('library', null);
}
connect();
self.claude?.use?.('downloads').then(d => saver = d).catch(() => {});
}
