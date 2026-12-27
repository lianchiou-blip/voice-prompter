// 執行：node test.js
const E = require('./engine.js'), assert = require('assert');
const T = `你有沒有發現，越努力的人越容易焦慮？
因為我們總是在跟別人比較。【停頓】看到別人升遷，就覺得自己不夠好；看到別人出國，就覺得自己白活了。
但是，人生不是一百公尺短跑，而是一場馬拉松。2026年，我想用 ChatGPT 幫我省下30%的時間。
所以今天我要分享三個方法，讓你慢慢找回自己的節奏。
第一個方法，每天早上給自己10分鐘，什麼都不做。
第二個方法，把手機放在客廳充電，不要帶進房間。
第三個方法，睡前寫下三件今天做得好的事情。`;
const tok = E.tokenize(T), lines = E.splitLines(T, tok);
const at = s => tok.findIndex(t => t.s >= T.indexOf(s));
let n = 0;
const test = (name, f) => { f(); n++; console.log('ok  ' + name); };
// 模擬即時辨識：文字一個一個長出來
function speak(tr, s, heard = []) {
  const all = E.tokenize(s, false), ev = [];
  for (let i = 1; i <= all.length; i++) { const r = tr.feed(heard.concat(all.slice(0, i))); if (r) ev.push(r); }
  return { ev, heard: heard.concat(all) };
}
const near = (a, b, d = 2) => assert(Math.abs(a - b) <= d, `位置 ${a}，預期 ${b}`);
const run = (from, to, text) => ({ from, to, text, times: E.tokenize(text, false).map((_, i) => i * 200) });
const said = l => l.takes[l.pick].read.map(x => x.t).join('');
const find = (r, s) => r.find(l => l.text.includes(s));

test('數字念法', () => {
  for (const [a, b] of [['30%', '百分之三十'], ['10', '十'], ['105', '一百零五'], ['12000', '一萬二千'], ['3.5', '三點五'], ['10005', '一萬零五'], ['2026', '二零二六']]) assert.equal(E.sayNumber(a), b);
});
test('繁體同音字、台灣口音', () => {
  assert.equal(E.level('覺', '决') >= 1, true); assert.equal(E.level('她', '他'), 2);
  assert.equal(E.level('在', '再'), 2); assert.equal(E.level('是', '四'), 2); assert.equal(E.level('買', '賣'), 1); assert.equal(E.level('手', '客'), 0);
});
test('照稿念全文會走到底，且不倒退', () => {
  const tr = new E.Tracker(tok), r = speak(tr, T.replace('【停頓】', ''));
  near(tr.pos, tok.length, 0); assert(!r.ev.some(e => e.back));
  assert(!r.ev.some((e, i) => i && e.pos - r.ev[i - 1].pos > 3));
});
test('辨識成同音字仍跟得上', () => {
  const tr = new E.Tracker(tok); speak(tr, '你有沒有發線月努力的人月容易交慮因為我們總事再跟別人筆較'); near(tr.pos, at('看到別人升遷'));
});
test('漏字、口誤、贅字仍跟得上', () => {
  const tr = new E.Tracker(tok); speak(tr, '你有沒有發現就是越認真的人越容易焦慮因為我們都在跟別人比較'); near(tr.pos, at('看到別人升遷'));
});
test('脫稿閒聊時停在原地，回稿後接上', () => {
  const tr = new E.Tracker(tok); let r = speak(tr, '你有沒有發現越努力的人越容易焦慮'); const p = tr.pos;
  r = speak(tr, '欸外面好像有垃圾車經過我們先等它一下喔好了', r.heard); assert(tr.pos >= p && tr.pos < at('看到別人升遷'), '不可離開下一句');
  speak(tr, '因為我們總是在跟別人比較', r.heard); near(tr.pos, at('看到別人升遷'));
});
test('跳過一整段會自動追上', () => {
  const tr = new E.Tracker(tok); const r = speak(tr, '你有沒有發現越努力的人越容易焦慮');
  speak(tr, '所以今天我要分享三個方法讓你慢慢找回自己的節奏', r.heard); near(tr.pos, at('第一個方法'));
});
test('倒回去重念會跟著退回，並切成新的一輪', () => {
  const tr = new E.Tracker(tok); tr.seek(at('但是，人生'));
  let r = speak(tr, '但是人生不是一百公尺短跑而是一場馬拉松'); r = speak(tr, '但是人生不是一百公尺短跑', r.heard);
  const b = r.ev.find(e => e.back); assert(b); near(tr.pos, at('而是一場')); near(b.cut, 19, 2);
});
test('重複句型「第N個方法」不會亂跳', () => {
  const tr = new E.Tracker(tok); tr.seek(at('第一個方法'));
  let r = speak(tr, '第一個方法每天早上給自己十分鐘什麼都不做'); near(tr.pos, at('第二個方法'), 0);
  r = speak(tr, '第二個方法', r.heard); near(tr.pos, at('第二個方法') + 5, 0); assert(!r.ev.some(e => e.back));
});
test('校對：同音字還原成原稿，真的念錯才標出來', () => {
  const r = E.review(T, [run(0, at('但是，人生'), '你有沒有發線越認真的人越容易焦慮因為我們總是再跟別人比較看到別人升遷就覺得自己不夠好看到別人出國就覺得自己白活了')]);
  assert.equal(said(find(r, '發現')), '你有沒有發現，'); assert(find(r, '發現').takes[0].clean);
  assert.equal(said(find(r, '越努力')), '越認真的人越容易焦慮？'); assert(!find(r, '越努力').takes[0].clean);
  assert.equal(said(find(r, '升遷')), '看到別人升遷，'); assert.equal(find(r, '第一個').pick, -1);
});
test('校對：數字與英文', () => {
  const r = E.review(T, [run(at('2026'), at('所以今天'), '2026年我想用chat gpt幫我省下百分之三十的時間')]);
  const l = find(r, 'ChatGPT'); assert.equal(said(l), '我想用 ChatGPT 幫我省下30%的時間。'); assert(l.takes[0].clean);
});
test('校對：重念採用最後一次', () => {
  const a = at('但是，人生');
  const r = E.review(T, [run(a, a + 19, '但是人生不是一百公里短跑而是一場馬拉松'), run(a, a + 12, '但是人生不是一百公尺短跑')]);
  const l = find(r, '一百公'); assert.equal(l.takes.length, 2); assert.equal(l.pick, 1); assert(l.takes[1].clean);
  assert.equal(said(find(r, '馬拉松')), '而是一場馬拉松。');
});
test('脫稿講到稿子裡的詞，不會跳走；回稿馬上接上', () => {
  for (const feel of ['flexible', 'steady']) for (const c of ['那我自己以前也是工作的時間太長所以身體出了一些問題', '我有一個朋友他每天早上都會去跑步', '其實手機這種東西大家都有然後每個人都覺得自己不夠好', '等一下我講錯了重來一次']) {
    const tr = new E.Tracker(tok, feel); tr.seek(at('第一個方法'));
    let r = speak(tr, '第一個方法每天早上給自己十分鐘什麼都不做'); const p = tr.pos;
    r = speak(tr, c, r.heard); near(tr.pos, p, 4);
    speak(tr, '第二個方法把手機放在客廳', r.heard); near(tr.pos, at('充電'), 1, c);
  }
});
test('改稿後保留念過的位置與紀錄', () => {
  const N = T.replace('越努力的人', '越拼命工作的人').replace('馬拉松。', '馬拉松。我想了很久。'), m = E.remap(T, N), nt = E.tokenize(N);
  const p = m.pos(at('所以今天')); assert.equal(N.slice(nt[p].s, nt[p].s + 4), '所以今天');
  assert.equal(E.remap(T, '今晚吃什麼好呢，牛肉麵還是滷肉飯？'), null);
  assert.equal(E.remap(T, T).pos(33), 33);
});
const strip = s => s.replace(/【[^】]*】|（[^）]*）/g, '').replace(/[^\p{L}\p{N}]/gu, '');
test('沒標點的長段落會依詞界切短，英文句點會斷句', () => {
  const L = '今天想跟大家聊聊我自己這幾年開始拍影片之後最大的改變就是我不再害怕鏡頭因為我發現大家其實沒有那麼在意你講錯一兩個字所以如果你也想開始拍影片不要等到準備好再開始', k = E.tokenize(L), l = E.splitLines(L, k);
  console.log('    ' + l.map(x => L.slice(x.s, x.e)).join(' | '));
  assert(l.every(x => x.b - x.a <= 20 && x.b - x.a >= 5)); assert.equal(l.map(x => L.slice(x.s, x.e)).join(''), L);
  l.forEach((x, i) => assert.equal(x.a, i ? l[i - 1].b : 0));
  const en = 'My name is Mr. Lee and I teach. It costs 3.5 dollars today. Thank you for watching.'; assert.equal(E.splitLines(en, E.tokenize(en)).length, 3);
});
test('脫稿多說的話單獨列出，不混進講稿，也不會不見', () => {
  const chat = '我們其實昨天才在討論這件事情然後大家都覺得很有道理', i = T.indexOf('第二個方法'), H = E.tokenize(strip(T.slice(0, i)) + chat + strip(T.slice(i)), false).map(t => t.ch).join('');
  const r = E.review(T, [{ from: 0, to: tok.length, text: H, times: [...H].map((_, i) => i * 200) }]);
  assert.equal(r.extras.length, 1); assert.equal(r.extras[0].text, chat); assert(T.slice(r[r.extras[0].at].s).startsWith('第二個方法'));
  assert(r.every(x => x.silent || x.text.includes('%') || x.takes[x.pick].clean));
});
test('念一半從句首重念，不會先跳到相似的下一句', () => {
  for (const feel of ['flexible', 'steady']) for (const [head, half, full] of [['第一個方法', '第一個方法每天早上給', '第一個方法每天早上給自己十分鐘什麼都不做'], ['看到別人升遷', '看到別人升遷就覺得自己', '看到別人升遷就覺得自己不夠好看到別人出國']]) {
    const tr = new E.Tracker(tok, feel); tr.seek(at(head));
    const a = speak(tr, half), p = tr.pos, b = speak(tr, full.slice(0, half.length), a.heard);
    assert(!b.ev.some(e => e.pos > p + 2), `${feel} ${head} 從 ${p} 跳到 ${Math.max(...b.ev.map(e => e.pos))}`);
  }
});
test('句子重新起頭，前半句不會留在字幕裡', () => {
  const S = '大家好我是小安。\n今天天氣很好我們一起去公園散步吧。\n晚上回家再吃一頓好吃的火鍋。', full = '今天天氣很好我們一起去公園散步吧晚上回家再吃一頓好吃的火鍋';
  for (let n = 2; n <= 15; n++) for (const um of ['', '呃']) {
    const h = '大家好我是小安' + full.slice(0, n) + um + full, r = E.review(S, [{ from: 0, to: 99, text: h, times: [...h].map((_, i) => i * 200) }]);
    { assert.equal(r[1].takes[r[1].pick].read.map(x => x.t).join(''), '今天天氣很好我們一起去公園散步吧。', `${n}${um}`); assert.equal(r.extras.length, 0); }
  }
  const h = '大家好我是小安今天天氣很好我們一起去吃飯公園散步吧'; // 真的多說的字還是要留著
  assert(E.review(S, [{ from: 0, to: 30, text: h, times: [...h].map((_, i) => i * 200) }])[1].takes[0].read.map(x => x.t).join('').includes('吃飯'));
});
// 一路餵給跟稿，倒回時照 app.js 的做法切成兩段，再校對
function live(S, said, step = 3) {
  const toks = E.tokenize(S), tr = new E.Tracker(toks, 'flexible'), runs = [], all = E.tokenize(said, false).map((t, i) => ({ ...t, t: i * 200 }));
  let h = [], from = 0, to = 0; const put = a => a.length && runs.push({ from, to, text: a.map(t => t.ch).join(''), times: a.map(t => t.t) });
  for (let i = 0; i < all.length; i += step) {
    h = h.concat(all.slice(i, i + step)); const r = tr.feed(h);
    if (r?.back && !r.same) { put(h.slice(0, r.cut)); from = to = r.from; h = h.slice(r.cut); tr.seen = h.length; }
    to = Math.max(to, tr.pos);
  }
  put(h); const r = E.review(S, runs);
  const on = x => !x.off && [x.after, x.before].some(i => i != null && r[i].takes[r[i].pick]?.run === x.run);
  return { bad: r.filter(l => !l.silent && !l.takes[l.pick]?.clean).map(l => l.text), extras: r.extras.map(x => x.text), kept: r.extras.filter(on).map(x => x.text) };
}
const PHONE = '後來我發現，問題不是時間不夠。\n而是注意力一直被打斷。\n第一個方法，把手機放在另一個房間。\n你會發現，工作變得輕鬆很多。\n第二個方法，把最重要的事情放在早上做。';
test('重念時前一句不會掉字', () => {
  const p = PHONE.replace(/[^\u4e00-\u9fff\n]/g, ''), L = p.split('\n');
  for (let k = 1; k < L.length; k++) for (let n = 4; n <= L[k].length; n++) for (const step of [1, 2, 3, 4]) {
    const r = live(PHONE, L.slice(0, k).join('') + L[k].slice(0, n) + L.slice(k).join(''), step);
    assert.deepEqual(r.bad, [], `第 ${k} 句念 ${n} 字後重念，每次 ${step} 字`);
  }
});
test('脫稿的話裡有下一句開頭的字，不會把那個字吃掉', () => {
  const L = PHONE.replace(/[^\u4e00-\u9fff\n]/g, '').split('\n'), r = live(PHONE, L.slice(0, 3).join('') + '對了我跟你們說我昨天真的忘記把手機放外面' + L.slice(3).join(''));
  assert.deepEqual(r.bad, []); assert.deepEqual(r.extras, ['對了我跟你們說我昨天真的忘記把手機放外面']);
});
test('說「講錯了重來」再重念：那句話不進字幕，真的脫稿要留著', () => {
  const L = PHONE.replace(/[^\u4e00-\u9fff\n]/g, '').split('\n');
  for (const w of ['等一下我講錯了重來一次', '不好意思再一次', '欸不對', '等一下重來']) for (let k = 1; k < L.length; k++) for (const n of [2, 4, 99]) {
    const r = live(PHONE, L.slice(0, k).join('') + L[k].slice(0, n) + w + L.slice(k).join(''));
    assert.deepEqual(r.bad, [], `${w} 第 ${k} 句念 ${n} 字`); assert.deepEqual(r.kept, [], `${w} 第 ${k} 句念 ${n} 字`);
  }
  const chat = '不好意思我先喝口水再跟大家說', r = live(PHONE, L.slice(0, 2).join('') + chat + L.slice(2).join(''));
  assert.deepEqual(r.bad, []); assert.deepEqual(r.kept, [chat]);
  const own = '我想說的不對的事情有很多。\n等一下我們一起來看。', o = own.replace(/[^\u4e00-\u9fff]/g, '');
  assert.deepEqual(live(own, o), { bad: [], extras: [], kept: [] });      // 講稿本來就有這些字
});
test('停頓後的下一句，不會蓋掉前一句', () => {
  globalThis.self = globalThis; globalThis.Engine = E; require('./speech.js');
  const S = globalThis.Listener, C = t => [t, 1, 0.9], A = '很多人問我你是怎麼開始的', B = '很多人問我你是怎麼堅持的', res = l => l.map(([t, f, c]) => Object.assign([{ transcript: t, confidence: c }], { isFinal: !!f }));
  const go = steps => { const mem = { own: new Set(), seen: 0 }; let t; for (const s of steps) t = S.join(res(s), mem, 100); return t; };
  assert.equal(go([[[A]], [C(A)], [C(A), ['很多人']], [C(A), [B.slice(0, 11)]], [C(A), C(B)]]), A + ' ' + B);
  assert.equal(go([[C('今天天器')], [C('今天天器'), C('今天天氣很好')], [C('今天天器'), C('今天天氣很好'), C('今天天氣很好我們')]]), '今天天氣很好我們');   // Android 越吐越長
  assert(S.wiped('第一早睡', '第二')); assert(S.wiped('很簡單', '可')); assert(!S.wiped('第一早睡', '第一早睡第二')); assert(!S.wiped('地義早睡', '第一早睡喝水'));
});
test('語速用拍數算：中文一字一拍，英文看單字長短', () => {
  const b = t => { const w = E.beats(E.tokenize(t)); assert.equal(w.length, E.tokenize(t).length); return w.reduce((x, y) => x + y, 0); };
  assert(E.beats(E.tokenize('今天有30%的人')).every(x => x === 1));
  assert.equal(Math.round(b('GPT')), 3); assert(b('I') < 1.2 && b('beautiful') > 2 && b('beautiful') < 4);
  const s = b('Today I want to share three simple habits that changed my life.'); assert(s > 12 && s < 20, s);      // 12 個單字，約 16 個音節
});
test('辨識器回頭改尾巴的字，不算倒回重念', () => {
  const long = E.tokenize(T + T), h = long, wrong = E.tokenize('時得', false);
  for (const k of [100, 181, 205, 260]) {
    const tr = new E.Tracker(long);
    for (let i = 4; i <= k; i += 3) tr.feed(h.slice(0, i));
    tr.feed(h.slice(0, k)); const a = tr.feed(h.slice(0, k - 2).concat(wrong)), b = tr.feed(h.slice(0, k + 3)), c = tr.feed(h.slice(0, k + 8));
    for (const r of [a, b, c]) assert(!r?.back || r.same, `第 ${k} 字被當成重念`);
    near(tr.pos, k + 8);
  }
  const tr = new E.Tracker(tok), s = T.slice(0, T.indexOf('【')), one = speak(tr, s);      // 真的重念還是要切開
  assert(speak(tr, '因為我們總是在跟別人比較', one.heard).ev.some(r => r.back && !r.same));
});
test('閒聊提到稿子後面的詞，不會衝過去', () => {
  const S = '大家好，今天要聊拍影片。\n第一步，先想好你要跟誰說話。\n第二步，拿起手機，直接錄三十秒。\n第三步，不要剪，先發出去再說。\n我剛開始的時候，每一支影片都只有幾十個人看。\n如果你喜歡這支影片，記得追蹤我的 Instagram，也可以用手機內建的相機來拍。\n我們下次見。', k = E.tokenize(S);
  for (const feel of ['flexible', 'steady']) for (const w of ['我昨天在 Instagram 上面看到一個東西', '我覺得手機內建的相機就很好了']) {
    const tr = new E.Tracker(k, feel), a = speak(tr, S.slice(0, S.indexOf('第二步'))), p = tr.pos;
    const b = speak(tr, w, a.heard); assert(tr.pos <= p + 8, `${feel} ${w}：${p} → ${tr.pos}`);
    speak(tr, '第二步拿起手機直接錄三十秒', b.heard); near(tr.pos, k.findIndex(t => t.s >= S.indexOf('第三步')));
  }
  const tr = new E.Tracker(k), a = speak(tr, S.slice(0, S.indexOf('第二步')));      // 真的跳句還是要跟上
  speak(tr, '我剛開始的時候每一支影片', a.heard); near(tr.pos, k.findIndex(t => t.s >= S.indexOf('都只有')));
});
test('辨識器送來空白，前面聽到的字要留著', () => {
  globalThis.self = globalThis; globalThis.Engine = E;
  let rec; const src = require('fs').readFileSync(__dirname + '/speech.js', 'utf8'), log = [];
  const w = { Engine: E, SpeechRecognition: class { constructor() { rec = this; } start() {} stop() {} abort() {} } };
  new Function('self', src)(w);
  const L = new w.Listener({ text: t => log.push(t), commit: () => log.push('|'), state() {}, log() {}, done() {} });
  const say = t => { rec.onresult({ results: t ? [Object.assign([{ transcript: t, confidence: 0 }], { isFinal: false })] : [] }); L.emit(); };
  L.start('zh-TW'); say('大家好我是小安今天要聊'); say(''); say('第一步先想好');
  assert.deepEqual(log, ['大家好我是小安今天要聊', '|', '第一步先想好']);
  log.length = 0; say(''); say('第一步先想好你要跟誰說'); say(''); L.stop();
  assert(!log.includes('')); assert.equal(log.filter(t => t !== '|').at(-1), '第一步先想好你要跟誰說');
});
test('副歌重複：辨識器漏字、改字，也不會卡住或跳回第一次', () => {
  const C = '慢慢來，沒關係，你已經做得很好了。\n深呼吸，放輕鬆，把今天放下來。\n', S = '今天很累對不對。\n' + C + '你不需要每一天都很厲害。\n' + C + '明天的事，明天再想。\n', k = E.tokenize(S);
  const second = k.findIndex(t => t.s >= S.lastIndexOf('慢慢來')), end = k.findIndex(t => t.s >= S.indexOf('明天的事'));
  for (const drop of [[], [second + 4, second + 5], [second + 2, second + 9, second + 15]]) for (const bad of [0, 1]) {
    const tr = new E.Tracker(k), h = [], where = [];
    k.forEach((t, i) => { if (!drop.includes(i)) { h.push(t); where.push(i); } });
    for (let n = 3; n <= h.length; n += 2) {
      const now = h.slice(0, n); if (bad && n % 6 < 2) now.splice(-3, 2, ...E.tokenize('得以', false));      // 尾巴先聽錯，下次才改對
      tr.feed(now); const at = where[n - 1] + 1;
      if (at > second + 3 && at < end) assert(tr.pos >= second - 1 && at - tr.pos <= 8, `漏 ${drop.length} 改 ${bad}：念到 ${at}，停在 ${tr.pos}`);
    }
  }
});
test('Android 改寫前一筆：數字、開頭改字都不重複；不同的句子不合併', () => {
  globalThis.self = globalThis; globalThis.Engine = E; const S = globalThis.Listener;
  const go = l => { const mem = { own: new Set(), seen: 0 }; let t; for (let i = 1; i <= l.length; i++) t = S.join(l.slice(0, i).map(x => Object.assign([{ transcript: x, confidence: 0 }], { isFinal: true })), mem, 100); return t; };
  for (const l of [['這台相機我花了一萬兩千八百五十元', '這台相機我花了12,850元', '這台相機我花了12,850元結果只用了兩次'], ['覺得今天很累', '我覺得今天很累所以想早點睡'], ['家好', '大家好我是小安'], ['i set a timer for forty five minutes', 'i set a timer for 45 minutes and started'], ['at a friend told me', 'then a friend told me something']]) assert.equal(go(l), l.at(-1));
  for (const l of [['看到別人升遷就覺得自己不夠好', '看到別人出國就覺得自己白活了'], ['第一早睡', '第二早起'], ['today i want to share', 'yesterday he went to school']]) assert.equal(go(l), l.join(' '));
});
test('長稿速度', () => {
  const big = T.repeat(12), bt = E.tokenize(big), tr = new E.Tracker(bt), h = E.tokenize(big, false);
  tr.seek(1500); let t = Date.now(); for (let i = 0; i < 50; i++) tr.feed(h.slice(0, 1500 + i));
  const per = (Date.now() - t) / 50; t = Date.now(); E.review(big, [run(0, bt.length, big)]);
  console.log(`    ${bt.length} 字：跟稿 ${per.toFixed(1)}ms／次，校對 ${Date.now() - t}ms`); assert(per < 40); assert(Date.now() - t < 900);
});
console.log(lines.map(l => T.slice(l.s, l.e)).join(' | '));
console.log(`\n${n} 項全過`);
