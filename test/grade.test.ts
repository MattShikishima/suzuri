import assert from 'node:assert/strict';
import { test } from 'node:test';
import { missing, type Line } from '../server/recognise.ts';
import { gradeBoxes, known, model, readBoxes, untidy, variants } from './helpers.ts';
import { joined, marked } from './writing.ts';

test('ignores stroke order, direction and joined strokes', async () => {
  const strokes = untidy('遅', 7, 2);
  assert.ok((await gradeBoxes([[...strokes].reverse()], ['遅'])).answer, 'reversed order');
  assert.ok((await gradeBoxes([strokes.map((line) => [...line].reverse())], ['遅'])).answer, 'backwards');
  const joined = [[...strokes[0]!, ...strokes[1]!], ...strokes.slice(2)];
  assert.ok((await gradeBoxes([joined], ['遅'])).answer, 'joined');
});

test('rejects blanks, dots and scribbles', async () => {
  const zigzag = Array.from({ length: 30 }, (_, i): [number, number] => [i % 2 ? 90 : 10, 10 + i * 3]);
  const circle = Array.from({ length: 30 }, (_, i): [number, number] => [
    50 + 40 * Math.cos(i / 4.6),
    50 + 40 * Math.sin(i / 4.6),
  ]);
  for (const lines of [[], [[[50, 50]]], [zigzag], [circle]] as Line[][]) {
    assert.ok(!(await gradeBoxes([lines], ['遅'])).answer);
  }
});

// Real handwriting, traced by eye from screenshots of the canvas.
const handwriting: Record<string, Line[]> = {
  伐: [
    [[367, 228], [366, 270], [360, 335], [335, 430], [305, 535], [270, 620], [245, 660], [235, 710]],
    [[310, 595], [300, 650], [288, 720], [288, 780], [284, 850], [277, 900]],
    [[450, 545], [550, 525], [640, 512], [740, 500], [850, 480], [920, 463]],
    [[635, 293], [630, 330], [640, 395], [665, 500], [705, 610], [735, 700], [780, 810], [830, 920], [880, 1000], [905, 1038], [893, 980], [888, 890], [883, 785]],
    [[805, 575], [780, 620], [740, 665], [690, 710], [630, 770], [570, 825], [530, 855]],
    [[738, 178], [765, 203], [797, 222]],
  ],
  寿: [
    [[340, 358], [420, 325], [530, 300], [640, 300], [680, 303], [705, 315]],
    [[405, 438], [480, 430], [560, 418], [640, 418]],
    [[240, 575], [400, 545], [550, 525], [765, 510]],
    [[571, 210], [560, 270], [530, 380], [490, 510], [440, 640], [390, 730], [330, 810], [260, 875], [210, 897]],
    [[235, 728], [330, 700], [500, 675], [700, 650], [790, 645], [815, 652], [800, 625], [740, 612], [715, 585], [692, 560], [685, 650], [675, 760], [660, 880], [645, 980], [630, 1010], [600, 990]],
    [[551, 785], [580, 825], [595, 860], [588, 880]],
  ],
  愛: [
    [[550, 174], [568, 172], [610, 163], [665, 152]],
    [[472, 230], [490, 225], [505, 245], [518, 268]],
    [[530, 214], [550, 230], [568, 255]],
    [[722, 182], [680, 208], [640, 228], [585, 250]],
    [[457, 283], [462, 300], [455, 335], [450, 355]],
    [[470, 300], [500, 282], [570, 265], [650, 255], [710, 255], [733, 270], [725, 300], [702, 323]],
    [[492, 352], [475, 380], [455, 407]],
    [[516, 325], [525, 350], [520, 380], [540, 400], [590, 405], [625, 408], [608, 390], [603, 355]],
    [[568, 310], [585, 330]],
    [[640, 295], [655, 292], [668, 315], [675, 325]],
    [[520, 415], [510, 440], [480, 475], [450, 498]],
    [[525, 432], [560, 430], [588, 455], [560, 500], [520, 540], [480, 570], [455, 572]],
    [[525, 460], [545, 500], [560, 550], [590, 580], [640, 595], [680, 600]],
  ],
  // These four were once refused as 去午 and 交毛.
  去: [
    [[350, 484], [420, 455], [500, 430], [600, 421]],
    [[501, 352], [505, 420], [501, 510]],
    [[226, 644], [330, 600], [440, 548], [560, 508], [650, 485], [715, 478], [728, 490]],
    [[515, 530], [440, 665], [370, 770], [335, 830], [340, 862], [400, 840], [470, 805], [540, 784]],
    [[542, 729], [590, 790], [629, 855]],
  ],
  年: [
    [[1299, 268], [1298, 330], [1280, 400], [1255, 455], [1229, 490]],
    [[1322, 389], [1420, 366], [1500, 350], [1584, 330]],
    [[1336, 510], [1400, 482], [1460, 462], [1527, 447]],
    [[1345, 518], [1340, 590], [1335, 640]],
    [[1165, 716], [1280, 675], [1430, 635], [1560, 610], [1672, 604]],
    [[1443, 385], [1440, 500], [1430, 700], [1426, 900], [1424, 983]],
  ],
  交: [
    [[408, 289], [440, 335], [485, 357]],
    [[214, 489], [350, 437], [470, 390], [575, 353]],
    [[366, 506], [350, 565], [315, 630], [280, 675], [238, 710]],
    [[569, 473], [615, 510], [665, 570], [705, 597], [740, 602], [770, 592]],
    [[580, 588], [520, 705], [460, 810], [390, 895], [345, 935], [322, 945], [307, 925]],
    [[341, 768], [375, 768], [430, 803], [500, 865], [570, 915], [640, 950], [700, 962], [750, 957], [802, 944]],
  ],
  尾: [
    [[1300, 465], [1370, 425], [1450, 385], [1530, 362], [1570, 375], [1560, 420], [1530, 462], [1480, 485]],
    [[1318, 533], [1400, 512], [1465, 492]],
    [[1287, 482], [1296, 530], [1285, 600], [1250, 690], [1190, 760], [1130, 800], [1080, 817]],
    [[1427, 597], [1370, 635], [1310, 665], [1240, 695]],
    [[1437, 684], [1340, 715], [1285, 735], [1245, 760]],
    [[1160, 852], [1290, 813], [1400, 785], [1480, 762]],
    [[1353, 665], [1335, 770], [1318, 880], [1310, 950], [1330, 970], [1450, 968], [1580, 950], [1670, 915], [1703, 870],
      [1705, 820], [1690, 790]],
  ],
};

test('recognises real handwriting', async () => {
  for (const [kanji, lines] of Object.entries(handwriting)) {
    const result = await gradeBoxes([lines], [kanji]);
    assert.ok(result.answer, `${kanji} looked like ${result.readAs}`);
    assert.ok(!(await gradeBoxes([lines], ['遅'])).answer, `${kanji} was accepted as 遅`);
  }
});

test('grades whole words and alternative answers', async () => {
  const write = (word: string) => [...word].map((kanji, i) => untidy(kanji, i + 3, 3));
  const answers = ['犢鼻褌', '褌'];
  assert.equal((await gradeBoxes(write('犢鼻褌'), answers)).answer, '犢鼻褌');
  assert.equal((await gradeBoxes(write('褌'), answers)).answer, '褌', 'shorter alternative');
  assert.equal((await gradeBoxes(write('鼻褌'), answers)).answer, null, 'wrong length');
  assert.deepEqual(await gradeBoxes(write('匕育'), ['匕首']), { answer: null, readAs: '匕育' });
  // Kanji from two different answers do not make a third.
  assert.equal((await gradeBoxes(write('贔負'), ['贔屓', '最負'])).answer, null);
});

test('accepts 々 for a repeated kanji', async () => {
  // Traced from a screenshot of real writing.
  const 抑: Line[] = [
    [[92, 330], [140, 315], [185, 303]],
    [[175, 205], [172, 330], [165, 450], [153, 565], [145, 505], [128, 480]],
    [[85, 443], [165, 385], [250, 340]],
    [[340, 230], [320, 275], [290, 297]],
    [[264, 293], [240, 400], [240, 445], [262, 460], [298, 435]],
    [[353, 300], [358, 330], [345, 450], [323, 575]],
    [[370, 315], [370, 300], [410, 260], [470, 238], [485, 265], [480, 330], [447, 410], [427, 370]],
  ];
  const 々: Line[] = [
    [[750, 150], [705, 310], [655, 410]],
    [[705, 312], [840, 268], [855, 285], [820, 345], [770, 388]],
    [[705, 390], [760, 400], [808, 446]],
  ];
  assert.deepEqual(await gradeBoxes([抑, 々], ['抑抑']), { answer: '抑抑', readAs: '抑々', missing: [[], []] });
  assert.equal((await gradeBoxes([抑, 抑], ['抑抑'])).answer, '抑抑');
  assert.equal((await gradeBoxes([抑, 抑], ['抑々'])).answer, '抑々', 'the other way round');
  assert.equal((await gradeBoxes([抑, model('揚')], ['抑々'])).answer, null, 'not repeated');
  assert.equal((await gradeBoxes([抑, 々], ['抑揚'])).answer, null, 'not a repeat');
  assert.equal((await gradeBoxes([々, 抑], ['抑抑'])).answer, null, 'nothing before it to repeat');
  assert.equal((await gradeBoxes([model('舞'), 々, model('螺')], ['舞舞螺'])).answer, '舞舞螺');
});

test('does not take a 新字体 for the 旧字体', async () => {
  // Untidy examples close enough to pass if the 新字体 were not ruled out. Several
  // of these 旧字体 look the same as the 新字体 in some fonts, so they are escaped.
  for (const [modern, old, seed] of [['欄', '\uf91d', 2], ['勤', '\ufa34', 4], ['響', '\ufa69', 1]] as const) {
    const lines = untidy(modern, seed, 4);
    assert.equal((await gradeBoxes([lines], [old])).answer, old, `${modern} is a close call`);
    assert.equal((await gradeBoxes([lines], [old], { mistake: modern })).answer, null, `${modern} written`);
    assert.equal((await gradeBoxes([untidy(old, seed, 2)], [old], { mistake: modern })).answer, old, `${old} written`);
  }
});

test('accepts 旧字体 and 異体字 for the usual form, and the other way round', async () => {
  const write = (word: string) => [...word].map((kanji, i) => untidy(kanji, i + 5, 3));
  for (const [answer, written] of [
    ['国学', '國學'],
    ['国学', '国學'],
    ['竈', '竃'],
    ['裏', '裡'],
    ['海', '\ufa45'],
    ['堂堂', '堂々'],
    ['国国', '國々'],
    ['闘', '鬪'],
    ['嘘', '噓'],
    ['繫船', '繋舩'],
    // As printed on the official 漢検 準1級 answer sheet of 2026-06.
    ['箪食', '簞食'],
    ['飛騨', '飛驒'],
    ['崖', '崕'],
    ['雄弁', '雄辯'],
  ] as const) {
    assert.equal((await gradeBoxes(write(written), [answer], { variants })).answer, answer, `${written} for ${answer}`);
  }
  assert.equal((await gradeBoxes(write('國'), ['国'])).answer, null, 'only because of the variants');
  // Different kanji today, though KANJIDIC2 links some of them.
  for (const [answer, written] of [['阪', '坂'], ['瓣', '辯'], ['針', '鍼'], ['弦', '絃'], ['着', '著']] as const) {
    assert.equal((await gradeBoxes(write(written), [answer], { variants })).answer, null, `${written} for ${answer}`);
  }
});

test('takes a 旧字体 whose proportions are more like the 新字体', async () => {
  // The network calls this 併, which is also closer in shape. But it has the strokes of 倂.
  const 倂: Line[] = [
    [[33, 9], [36, 23], [31, 43], [23, 62], [14, 82], [9, 89]],
    [[32, 59], [31, 73], [31, 86]],
    [[56, 21], [53, 32]],
    [[46, 45], [58, 42], [68, 38]],
    [[60, 43], [57, 72], [53, 83], [46, 95]],
    [[51, 60], [67, 59]],
    [[85, 29], [93, 36]],
    [[78, 47], [96, 47], [99, 48]],
    [[76, 58], [97, 57]],
    [[90, 55], [89, 93], [90, 98]],
  ];
  assert.equal((await gradeBoxes([倂], ['倂'], { mistake: '併' })).answer, '倂');
  assert.equal((await gradeBoxes([倂], ['併'], { variants })).answer, '併');
  // Two marks where the pen slipped don't make it wrong either.
  for (const [old, modern] of [['倂', '併'], ['溫', '温'], ['閒', '間'], ['旣', '既']] as const) {
    for (let seed = 1; seed <= 5; seed++) {
      const lines = marked(untidy(old, seed, 3), seed, 2);
      assert.equal((await gradeBoxes([lines], [old], { mistake: modern })).answer, old, `${old} ${seed}`);
      const result = await gradeBoxes([untidy(modern, seed, 3)], [old], { mistake: modern });
      assert.deepEqual(result, { answer: null, readAs: modern }, `${modern} for ${old} ${seed}`);
    }
  }
});

test('does not take a kanji for one with another part', async () => {
  // The network finds 萢 likely too, and its shape is even closer than that of 范.
  const 范: Line[] = [
    [[9, 37], [27, 29], [56, 22], [84, 19], [95, 18]],
    [[36, 15], [34, 20], [35, 31]],
    [[59, 13], [62, 15], [55, 30]],
    [[26, 53], [31, 57], [31, 59]],
    [[23, 67], [27, 73]],
    [[32, 86], [25, 95], [22, 94], [23, 91]],
    [[50, 61], [53, 54], [64, 48], [66, 62], [61, 73], [55, 71]],
    [[48, 62], [46, 76], [44, 92], [50, 99], [64, 98], [80, 91], [91, 80], [90, 76]],
  ];
  assert.deepEqual(await gradeBoxes([范], ['萢'], { variants }), { answer: null, readAs: '范' });
  assert.equal((await gradeBoxes([范], ['范'], { variants })).answer, '范');
});

test('does not take a kanji without one of its parts, unless strokes are joined', async () => {
  const strokes = untidy('総', 2, 2);
  assert.equal((await gradeBoxes([strokes], ['総'])).answer, '総');
  assert.equal((await gradeBoxes([strokes.slice(0, -4)], ['総'])).answer, null, 'without 心');
  assert.equal((await gradeBoxes([[...strokes.slice(0, -5), strokes.slice(-5).flat()]], ['総'])).answer, '総');
  for (const kanji of '近漢温滅開閱') {
    for (let seed = 1; seed <= 5; seed++) {
      const lines = joined(untidy(kanji, seed, 3), seed, 0.9);
      assert.equal((await gradeBoxes([lines], [kanji])).answer, kanji, `${kanji} ${seed} in ${lines.length} strokes`);
    }
  }
});

test('still asks for the exact form where that is the point', async () => {
  for (const written of ['亜', '亞']) {
    const result = await gradeBoxes([untidy(written, 3, 3)], ['亞'], { mistake: '亜', variants });
    assert.equal(result.answer, written === '亞' ? '亞' : null, written);
  }
});

test('tells close pairs apart when they are written well', async () => {
  // The network finds both about as likely, or doesn't know the kanji written.
  for (const [answer, written] of [
    ['于', '干'], ['胄', '冑'], ['胃', '冑'], ['巳', '已'], ['鮴', '鮇'], ['蛯', '鮱'], ['嬋', '蟬'], ['寵', '龐'], ['峡', '俠'],
  ] as const) {
    assert.equal((await gradeBoxes([model(written)], [answer], { variants })).answer, null, `${written} for ${answer}`);
    assert.equal((await gradeBoxes([model(answer)], [answer], { variants })).answer, answer);
  }
});

test('takes 屆 for 屆, though the network hardly tells it from 届', async () => {
  let accepted = 0;
  for (let seed = 1; seed <= 20; seed++) {
    if ((await gradeBoxes([untidy('屆', seed, 2)], ['屆'], { mistake: '届' })).answer) accepted++;
    assert.equal((await gradeBoxes([untidy('届', seed, 2)], ['屆'], { mistake: '届' })).answer, null);
  }
  assert.ok(accepted >= 18, `accepted ${accepted} of 20`);
});

test('wants more than the strokes that a hint showed', async () => {
  for (const [kanji, count, mistake] of [['事', 6], ['介', 3], ['區', 8, '区']] as const) {
    const shown = [model(kanji).slice(0, count)];
    for (const lines of [model(kanji), untidy(kanji, 2, 3)]) {
      const traced = [lines.slice(0, count)];
      assert.equal((await gradeBoxes(traced, [kanji], { mistake })).answer, kanji, `${kanji} is a close call`);
      assert.equal((await gradeBoxes(traced, [kanji], { mistake, shown })).answer, null, `${kanji} traced`);
      assert.equal((await gradeBoxes([lines], [kanji], { mistake, shown })).answer, kanji, `${kanji} written`);
    }
  }
  // 一 is shown whole. Other spellings than the one in the hint still count.
  for (const [answer, written, counts] of [['一', '一', [1]], ['国', '國', [6]], ['堂堂', '堂々', [8, 8]]] as const) {
    const boxes = [...written].map((kanji) => untidy(kanji, 3, 3));
    const shown = [...answer].map((kanji, i) => model(kanji).slice(0, counts[i]));
    assert.equal((await gradeBoxes(boxes, [answer], { variants, shown })).answer, answer, written);
  }
});

test('notices a missing stroke', async () => {
  let [right, wrong, all] = [0, 0, 0];
  for (const kanji of '遅書謝議鬱川') {
    const lines = untidy(kanji, 4, 2);
    for (const left of lines.keys()) {
      const result = await gradeBoxes([lines.toSpliced(left, 1)], [kanji]);
      if (!result.answer) continue;
      all++;
      const [noted] = result.missing!;
      if (noted!.includes(left)) right++;
      else if (noted!.length) wrong++;
    }
  }
  assert.ok(right > all * 0.9 && wrong < all * 0.05, `${right} of ${all} right, ${wrong} wrong`);
  // Each box on its own. Without 言 there is nothing to say, as that is another kanji.
  const [感, 謝] = [untidy('感', 2, 2), untidy('謝', 2, 2)];
  assert.deepEqual((await gradeBoxes([感.toSpliced(7, 1), 謝], ['感謝'])).missing, [[7], []]);
  assert.equal((await gradeBoxes([感, 謝.slice(7)], ['感謝'])).missing, undefined);
  // This looks more like the 旧字体, which has one stroke more.
  assert.deepEqual(await gradeBoxes([model('漢').slice(0, -1)], ['漢'], { variants }), { answer: '漢', readAs: '漢', missing: [[12]] });
  // Whoever leaves out four or more joins strokes, and it would be hard to say which.
  assert.deepEqual(missing(model('議'), untidy('議', 2, 2).slice(3)), [0, 1, 2]);
  assert.deepEqual(missing(model('議'), untidy('議', 2, 2).slice(4)), []);
});

test('does not miss strokes that are only joined, or may be left out', async () => {
  const complete = async (written: string, lines: Line[], answer = written) => {
    const result = await gradeBoxes([lines], [answer], { variants });
    if (result.answer) assert.deepEqual(result.missing, [[]], `${written} for ${answer} in ${lines.length} strokes`);
    return result.answer ? 1 : 0;
  };
  for (const kanji of '書謝口糸近漢泣駅') {
    let accepted = 0;
    for (let seed = 1; seed <= 8; seed++) {
      for (const often of [0.3, 0.9]) accepted += await complete(kanji, joined(untidy(kanji, seed, 3), seed, often));
    }
    assert.ok(accepted >= 14, `${kanji}: ${accepted} of 16 accepted`);
  }
  for (const [kanji, lines] of Object.entries(handwriting)) assert.equal(await complete(kanji, lines), 1);
  // One dot on 辶, 葛 as in 渇, 嗅 with 大 for 犬, and 僅 as in 謹 are all correct.
  for (const [kanji, stroke] of [['遜', 10], ['謎', 13], ['葛', 10], ['嗅', 12], ['僅', 5], ['迍', 5]] as const) {
    assert.equal(await complete(kanji, untidy(kanji, 3, 2).toSpliced(stroke, 1)), 1, kanji);
  }
  // Each of these has fewer strokes than the other form, which also counts.
  for (const [answer, written] of [['著', '\ufa5f'], ['\ufa5f', '著'], ['漢', '\ufa47'], ['\ufa47', '漢'], ['黄', '黃'], ['黃', '黄']] as const) {
    assert.equal(await complete(written, untidy(written, 3, 2), answer), 1, `${written} for ${answer}`);
  }
});

test('ignores a stray tap', async () => {
  for (const [kanji, lines] of Object.entries(handwriting)) {
    const [xs, ys] = [lines.flat().map(([x]) => x), lines.flat().map(([, y]) => y)];
    const [right, bottom] = [Math.max(...xs), Math.max(...ys)];
    const tap: Line = [[right + (right - Math.min(...xs)) * 0.6, bottom + (bottom - Math.min(...ys)) * 0.3]];
    assert.equal((await gradeBoxes([[...lines, tap]], [kanji])).answer, kanji);
  }
});

test('accepts dots that were only tapped', async () => {
  for (const kanji of '鳥鳴雨感演駅') {
    for (let seed = 1; seed <= 5; seed++) {
      const lines = untidy(kanji, seed, 3);
      const isShort = (line: Line) => Math.hypot(line.at(-1)![0] - line[0]![0], line.at(-1)![1] - line[0]![1]) < 15;
      const tapped = lines.map((line) => (isShort(line) ? [line[0]!] : line));
      assert.equal((await gradeBoxes([tapped], [kanji])).answer, kanji, `${kanji} ${seed}`);
    }
  }
});

test('says what was written, not what it is near', async () => {
  const result = await gradeBoxes([untidy('神', 2, 3)], ['\ufa19'], { mistake: '神' });
  assert.deepEqual(result, { answer: null, readAs: '神' });
});

test('is quick about endless scribbles', async () => {
  const zigzag = Array.from({ length: 50_000 }, (_, i): [number, number] => [i % 2, i % 2]);
  const start = performance.now();
  await gradeBoxes([[zigzag]], ['遅']);
  assert.ok(performance.now() - start < 1000);
});

test('reads kanji the network never saw', async () => {
  // KanjiVG lacks the ones in the second half.
  for (const kanji of '簞搔頰鷗囊祛姬劄𩸽鴲') {
    for (let seed = 1; seed <= 3; seed++) {
      assert.equal((await gradeBoxes([untidy(kanji, seed, 3)], [kanji])).answer, kanji, `${kanji} ${seed}`);
    }
  }
  for (const [answer, written] of [['簞', '篳'], ['搔', '播'], ['杌', '机'], ['机', '杌'], ['祛', '法']] as const) {
    assert.equal((await gradeBoxes([untidy(written, 3, 2)], [answer])).answer, null, `${written} for ${answer}`);
  }
});

test('knows a score for every kanji that has strokes', async () => {
  const [reading] = await readBoxes([model('一')]);
  const missing = [...known.keys()].filter((kanji) => reading!.score(kanji) === undefined);
  assert.deepEqual(missing, [], 'Run: npm run build-classes');
});

test('never refuses a kanji by naming it', async () => {
  for (const kanji of '前遅鬱簞') {
    const all = model(kanji);
    for (let left = 1; left <= all.length; left++) {
      const { answer, readAs } = await gradeBoxes([all.slice(0, left)], [kanji]);
      assert.equal(readAs === kanji, answer === kanji, `${kanji} with ${left} strokes, read as ${readAs}`);
    }
  }
});

test('accepts a perfect copy', async () => {
  for (const kanji of '褌仗住厭嚼遅一') {
    assert.equal((await gradeBoxes([model(kanji)], [kanji])).answer, kanji);
  }
});
