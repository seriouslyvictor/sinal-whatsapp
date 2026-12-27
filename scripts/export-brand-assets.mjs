// Draws every brand image from the two SVGs in assets/brand:
//   pnpm run brand:export
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const sharp = require(require.resolve('sharp', { paths: [dirname(require.resolve('next/package.json'))] }));

const root = resolve(import.meta.dirname, '..');
const icon = await readFile(resolve(root, 'assets/brand/icon.svg'));
const png = (size) => sharp(icon, { density: 72 * (size / 64) * 2 }).resize(size, size).png().toBuffer();

/** An .ico is a directory of images; each entry may simply be a PNG. */
async function ico(sizes) {
  const images = await Promise.all(sizes.map(png));
  const directory = Buffer.alloc(6 + 16 * sizes.length);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(sizes.length, 4);
  let offset = directory.length;
  sizes.forEach((size, index) => {
    const at = 6 + 16 * index;
    directory.writeUInt8(size % 256, at);
    directory.writeUInt8(size % 256, at + 1);
    directory.writeUInt16LE(1, at + 4);
    directory.writeUInt16LE(32, at + 6);
    directory.writeUInt32LE(images[index].length, at + 8);
    directory.writeUInt32LE(offset, at + 12);
    offset += images[index].length;
  });
  return Buffer.concat([directory, ...images]);
}

await Promise.all([
  png(256).then((data) => writeFile(resolve(root, 'public/brand/icon-256.png'), data)),
  png(180).then((data) => writeFile(resolve(root, 'app/apple-icon.png'), data)),
  ico([16, 32, 48, 256]).then((data) => writeFile(resolve(root, 'app/favicon.ico'), data)),
  sharp(resolve(root, 'assets/brand/og.svg')).resize(1200, 630).png().toFile(resolve(root, 'app/opengraph-image.png')),
]);
