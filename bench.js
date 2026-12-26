// 執行：node bench.js　比較靈敏度：帶雜訊的辨識結果下，落後幾個字、有沒有跳錯
const E = require('./engine.js');
const T = `你昨天滑了多久的手機？先不要急著回答，打開設定看一下，答案可能會嚇到你。
我上個月看到自己的數字，一天5個小時。換算下來，一年有76天，我都在滑手機。
後來我沒有刪掉軟體，也沒有把手機鎖起來。我只改了三件小事。
第一件事，把手機放在伸手拿不到的地方。第二件事，吃飯的時候，手機螢幕朝下。第三件事，睡前30分鐘，換成一本書。
就這樣，兩個禮拜之後，我每天多了一個小時。這一個小時，我拿來散步、做飯，還有好好跟家人說話。
其實我們不是沒有時間，只是時間被一點一點滑走了。今天晚上，你想把哪一個小時拿回來？留言告訴我，我們一起試試看。`;
const tok = E.tokenize(T), JUNK = [...'天地人和大小多少來去看聽走跑吃喝玩樂高低前後左右明暗東西水火'];
const CHAT = E.tokenize('欸等一下我喝個水喔剛剛那個狗一直在叫好像有人按電鈴我去看一下馬上回來不好意思', false);
let seed; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
for (const feel of ['steady', 'flexible']) for (const noise of [0.1, 0.3, 0.45]) {
  let lag = 0, n = 0, wrong = 0, chat = 0, skip = 0, skipN = 0;
  for (let r = 0; r < 40; r++) {
    seed = r * 977 + 13;
    const tr = new E.Tracker(tok, feel), h = [];
    for (let i = 0; i < tok.length; i++) {
      const x = rnd();
      if (x < noise * 0.65) h.push({ ch: JUNK[Math.floor(rnd() * JUNK.length)] }); else if (x > noise) h.push(tok[i]);
      tr.feed(h); lag += Math.max(0, i + 1 - tr.pos); n++; if (Math.abs(tr.pos - i - 1) > 12) wrong++;
    }
    const at = 20 + Math.floor(rnd() * 150), c = new E.Tracker(tok, feel); c.seek(at); let g = tok.slice(at - 15, at); // 閒聊
    for (const t of CHAT) { g = g.concat(t); c.feed(g); } if (Math.abs(c.pos - at) > 5) chat++;
    const s = new E.Tracker(tok, feel); s.seek(at); g = tok.slice(at - 15, at); const to = at + 25; let k = 0; // 跳過 25 個字
    while (k < 30 && Math.abs(s.pos - (to + k)) > 3) { g = g.concat(tok[(to + k) % tok.length]); k++; s.feed(g); } skip += k; skipN++;
  }
  console.log(`${feel.padEnd(8)} 雜訊${noise * 100}%  平均落後 ${(lag / n).toFixed(2)} 字  偏離>12字 ${(100 * wrong / n).toFixed(1)}%  閒聊跑掉 ${chat}/40  跳句後 ${(skip / skipN).toFixed(1)} 字追上`);
}
