// build/p*.png dosyalarından build/icon.ico üretir (PNG gömülü ICO).
const fs = require('fs');
const path = require('path');
const sizes = [16, 32, 64, 128, 256];
const imgs = sizes.map((s) => fs.readFileSync(path.join(__dirname, `p${s}.png`)));
const head = Buffer.alloc(6);
head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
let off = 6 + 16 * sizes.length;
const dir = sizes.map((s, i) => {
  const e = Buffer.alloc(16);
  e.writeUInt8(s >= 256 ? 0 : s, 0); e.writeUInt8(s >= 256 ? 0 : s, 1);
  e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
  e.writeUInt32LE(imgs[i].length, 8); e.writeUInt32LE(off, 12);
  off += imgs[i].length;
  return e;
});
fs.writeFileSync(path.join(__dirname, 'icon.ico'), Buffer.concat([head, ...dir, ...imgs]));
console.log('build/icon.ico');
