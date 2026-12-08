import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';

const [version, keyFile, output, linux, windows] = process.argv.slice(2);
if (!/^\d{1,4}\.\d{1,3}\.\d{1,3}$/.test(version)) throw new Error('Ungültige Version.');
const key = createPrivateKey(await readFile(keyFile));
const publicKey = await readFile(new URL('../desktop-update-public.pem', import.meta.url), 'utf8');
if (createPublicKey(key).export({ type: 'spki', format: 'pem' }) !== publicKey) {
  throw new Error('Der Signaturschlüssel passt nicht zum eingebauten öffentlichen Schlüssel.');
}
const platforms = {};
for (const [platform, binary] of [['linux-x64', linux], ['windows-x64', windows]]) {
  const hash = createHash('sha256');
  const file = 'kirche-live-update-' + platform + '.gz';
  const digest = new Transform({
    transform(chunk, _, callback) {
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  await pipeline(createReadStream(binary), digest, createGzip(), createWriteStream(join(output, file)));
  platforms[platform] = { file, bytes: (await stat(binary)).size, sha256: hash.digest('hex') };
}
const manifest = Buffer.from(JSON.stringify({ version, platforms }));
await writeFile(join(output, 'kirche-live-update.json'), manifest);
await writeFile(join(output, 'kirche-live-update.json.sig'), sign(null, manifest, key));
