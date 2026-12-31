// Lists which kanji are the 旧字体 or 異体字 of each other, from KANJIDIC2.
// Usage: npm run build-variants -- path/to/kanjidic2.xml
import { readFileSync, writeFileSync } from 'node:fs';
import type { KanjiFile } from '../server/grade.ts';

/** Linked in KANJIDIC2, but different kanji today, or only used as radicals. */
const DIFFERENT =
  '仂働 刀刂 釖刂 心忄 老耂 网罒 彐彑 兎菟 兎莵 兔菟 兔莵 坂阪 埼崎 埼嵜 埼碕 崎碕 嵜碕 墸躇 姮嫦 嫐嬲 ' +
  '瓣辧 瓣辨 瓣辮 瓣辯 辧辮 辧辯 辨辮 辨辯 辮辯 曚矇 曚蒙 矇蒙 箪簟 籔薮 籔藪 粥鬻 羇羈 羇覊 靫靭 靫靱 靹鞆 魳鰤 ' +
  '灞覇 灞霸 蚖螈 辵辶 鮧鯷';

/** Missing from KANJIDIC2. */
const EXTRA =
  '内內 尚尙 屏屛 并幷 床牀 彦彥 悦悅 戸戶 教敎 清淸 産產 税稅 脱脫 致𦤶 跡蹟 跡迹 蹟迹 郷鄕 鋭銳 青靑 ' +
  '倶俱 妍姸 呑吞 嘘噓 裏裡 仙僊 佇竚 俟竢 傑杰 剪翦 勗勖 怱匆 博愽 廻迴 樽墫 牆墻 粧妝 箒帚 彷髣 懼惧 捍扞 ' +
  '拿拏 搗擣 考攷 映暎 桿杆 村邨 柏栢 檳梹 槨椁 檐簷 檣艢 櫓艪 蘖櫱 歌謌 遡泝 溯泝 淚泪 浣澣 熔鎔 箋牋 牴觝 甕瓮 ' +
  '甎磚 耕畊 痒癢 睹覩 砧碪 粘黏 紲緤 繍綉 繡綉 綿緜 腮顋 舗鋪 舖鋪 草艸 豆荳 蝎蠍 雑襍 雜襍 襪韈 訛譌 蹠跖 蹤踪 ' +
  '遁遯 銹鏥 閧鬨 隙𨻶 騭隲 韻韵 饋餽 駁駮 箪簞 騨驒 崖崕 吳呉 娛娯 姬姫 歲歳 旣既 絕絶 說説 ' +
  '閱閲 閒間 頹頽 拋抛 荆荊 衮袞 篡簒 劄箚 拏挐 槀槁 筯箸 箋䇳 蛙鼃 蜋螂 𥡴稽';

const input = process.argv[2];
if (!input) {
  console.error('Usage: npm run build-variants -- path/to/kanjidic2.xml');
  process.exit(1);
}

const dataFolder = new URL('../data/', import.meta.url);
const { kanji } = JSON.parse(readFileSync(new URL('kanji.json', dataFolder), 'utf8')) as KanjiFile;
const entries = [...readFileSync(input, 'utf8').matchAll(/<character>([\s\S]*?)<\/character>/g)].map(
  ([, body]) => ({ body: body!, literal: /<literal>(.+?)<\/literal>/.exec(body!)![1]! }),
);

// Variants are given as places in the JIS tables or as code points.
const places = new Map<string, string>();
for (const { body, literal } of entries) {
  for (const [, table, place] of body.matchAll(/<cp_value cp_type="(\w+)">(.+?)</g)) {
    places.set(`${table} ${place}`, literal);
  }
}

const key = (a: string, b: string) => [a, b].sort().join('');
const split = (pairs: string) => pairs.split(' ').map((pair) => [...pair] as [string, string]);
const pairs = new Set<string>();
/** Only keep kanji that can be recognised. */
const add = (a: string, b: string | undefined) => {
  if (b && a !== b && kanji[a] && kanji[b]) pairs.add(key(a, b));
};
for (const { body, literal } of entries) {
  for (const [, table, place] of body.matchAll(/<variant var_type="(\w+)">(.+?)</g)) {
    add(literal, places.get(`${table} ${place}`));
  }
}
// Unicode itself ties compatibility characters, such as U+FA45, to the usual ones.
for (const character of Object.keys(kanji)) add(character, character.normalize('NFC'));
for (const [a, b] of split(DIFFERENT)) {
  if (!pairs.delete(key(a, b))) console.warn(`Not linked in KANJIDIC2 anyway: ${a}${b}`);
}
for (const [a, b] of split(EXTRA)) {
  if (pairs.has(key(a, b))) console.warn(`Already linked: ${a}${b}`);
  if (!kanji[a] || !kanji[b]) console.warn(`No stroke data: ${a}${b}`);
  add(a, b);
}

const source = 'KANJIDIC2 (https://www.edrdg.org), © EDRDG, CC BY-SA 4.0, edited';
writeFileSync(new URL('variants.json', dataFolder), JSON.stringify({ source, pairs: [...pairs].sort().join(' ') }));
console.log(`Wrote ${pairs.size} pairs.`);
