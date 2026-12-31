// Downloads the network that reads handwriting, and gets it ready for use.
// Usage: npm run get-model
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { FEATURES } from '../server/reader.ts';
import { exposeOutput } from './onnx.ts';

// DaKanji v2.0, MIT, © 2021 CaptainDario. Files of a release can be replaced, so check them.
const RELEASE = 'https://github.com/dariyooo/DaKanji-Single-Kanji-Recognition/releases/download/v2.0/';
const MODEL = {
  name: 'char_classifier_onnx.zip',
  sha256: '82a687dd6c57e3075535f385e9ae973ebe2427c3dcde8f66912f9d8b6e7b2467',
};
const LABELS = {
  name: 'char_classifier_labels.zip',
  sha256: '1f7de7c2fd7fb65bdec34e136ac76a0aa69b1c860f2b340ce325102ce48e9457',
};

async function download({ name, sha256 }: typeof MODEL): Promise<Buffer> {
  const response = await fetch(RELEASE + name);
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  const zip = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(zip).digest('hex') !== sha256) {
    throw new Error(`${name} is not the file this project was tested with. Nothing was changed.`);
  }
  return onlyFile(zip);
}

/** Unpack a zip that holds a single file. */
function onlyFile(zip: Buffer): Buffer {
  const start = 30 + zip.readUInt16LE(26) + zip.readUInt16LE(28);
  return inflateRawSync(zip.subarray(start));
}

const [model, labels] = await Promise.all([download(MODEL), download(LABELS)]);
const folder = new URL('../data/model/', import.meta.url);
mkdirSync(folder, { recursive: true });
// The released model ends in probabilities, rounded too much to compare kanji.
// Its scores from the step before that are exact. The step before those is for added kanji.
writeFileSync(new URL('model.onnx', folder), exposeOutput(exposeOutput(model, 'linear_1'), FEATURES));
writeFileSync(new URL('labels.txt', folder), labels);
console.log(`Saved the network in data/model. It knows ${[...labels.toString().trim()].length} characters.`);
