import assert from 'node:assert/strict';
import { test } from 'node:test';
import { grade } from '../server/grade.ts';
import type { Line } from '../server/recognise.ts';
import { known, model, untidy, variants } from './helpers.ts';

test('ignores stroke order, direction and joined strokes', () => {
  const strokes = untidy('遅', 7, 2);
  assert.ok(grade([[...strokes].reverse()], ['遅'], known).answer, 'reversed order');
  assert.ok(grade([strokes.map((line) => [...line].reverse())], ['遅'], known).answer, 'backwards');
  const joined = [[...strokes[0]!, ...strokes[1]!], ...strokes.slice(2)];
  assert.ok(grade([joined], ['遅'], known).answer, 'joined');
});

test('rejects blanks, dots and scribbles', () => {
  const zigzag = Array.from({ length: 30 }, (_, i): [number, number] => [i % 2 ? 90 : 10, 10 + i * 3]);
  const circle = Array.from({ length: 30 }, (_, i): [number, number] => [
    50 + 40 * Math.cos(i / 4.6),
    50 + 40 * Math.sin(i / 4.6),
  ]);
  for (const lines of [[], [[[50, 50]]], [zigzag], [circle]] as Line[][]) {
    assert.ok(!grade([lines], ['遅'], known).answer);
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
};

test('recognises real handwriting', () => {
  for (const [kanji, lines] of Object.entries(handwriting)) {
    const result = grade([lines], [kanji], known);
    assert.ok(result.answer, `${kanji} looked like ${result.readAs}`);
    assert.ok(!grade([lines], ['遅'], known).answer, `${kanji} was accepted as 遅`);
  }
});

test('grades whole words and alternative answers', () => {
  const write = (word: string) => [...word].map((kanji, i) => untidy(kanji, i + 3, 3));
  const answers = ['犢鼻褌', '褌'];
  assert.equal(grade(write('犢鼻褌'), answers, known).answer, '犢鼻褌');
  assert.equal(grade(write('褌'), answers, known).answer, '褌', 'shorter alternative');
  assert.equal(grade(write('鼻褌'), answers, known).answer, null, 'wrong length');
  assert.deepEqual(grade(write('匕育'), ['匕首'], known), { answer: null, readAs: '匕育' });
  // Kanji from two different answers do not make a third.
  assert.equal(grade(write('贔負'), ['贔屓', '最負'], known).answer, null);
});

test('accepts 々 for a repeated kanji', () => {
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
  assert.deepEqual(grade([抑, 々], ['抑抑'], known), { answer: '抑抑', readAs: '抑々' });
  assert.equal(grade([抑, 抑], ['抑抑'], known).answer, '抑抑');
  assert.equal(grade([抑, 々], ['抑揚'], known).answer, null, 'not a repeat');
  assert.equal(grade([々, 抑], ['抑抑'], known).answer, null, 'nothing before it to repeat');
  assert.equal(grade([model('舞'), 々, model('螺')], ['舞舞螺'], known).answer, '舞舞螺');
});

test('does not take a 新字体 for the 旧字体', () => {
  // Untidy examples close enough to pass if the 新字体 were not ruled out. Several
  // of these 旧字体 look the same as the 新字体 in some fonts, so they are escaped.
  for (const [modern, old, seed] of [['欄', '\uf91d', 2], ['勤', '\ufa34', 4], ['響', '\ufa69', 1]] as const) {
    const lines = untidy(modern, seed, 4);
    assert.equal(grade([lines], [old], known).answer, old, `${modern} is a close call`);
    assert.equal(grade([lines], [old], known, { mistake: modern }).answer, null, `${modern} written`);
    assert.equal(grade([untidy(old, seed, 2)], [old], known, { mistake: modern }).answer, old, `${old} written`);
  }
});

test('accepts 旧字体 and 異体字 for the usual form, and the other way round', () => {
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
    assert.equal(grade(write(written), [answer], known, { variants }).answer, answer, `${written} for ${answer}`);
  }
  assert.equal(grade(write('國'), ['国'], known).answer, null, 'only because of the variants');
  // Different kanji today, though KANJIDIC2 links some of them.
  for (const [answer, written] of [['阪', '坂'], ['瓣', '辯'], ['針', '鍼'], ['弦', '絃'], ['着', '著']] as const) {
    assert.equal(grade(write(written), [answer], known, { variants }).answer, null, `${written} for ${answer}`);
  }
});

test('still asks for the exact form where that is the point', () => {
  for (const written of ['亜', '亞']) {
    const result = grade([untidy(written, 3, 3)], ['亞'], known, { mistake: '亜', variants });
    assert.equal(result.answer, written === '亞' ? '亞' : null, written);
  }
});

test('accepts a perfect copy', () => {
  for (const kanji of '褌仗住厭嚼遅一') {
    assert.equal(grade([model(kanji)], [kanji], known).answer, kanji);
  }
});
