// Windows 11 (x64) sürümünü üretir: dist/RcloneIndirici-win.zip
// Electron'un resmi Windows paketini indirir, kodu resources/app içine koyar.
// macOS'tan da çalışır: node build-win.js
const { downloadArtifact } = require('@electron/get');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

(async () => {
  const version = require('electron/package.json').version;
  const zip = await downloadArtifact({ version, platform: 'win32', arch: 'x64', artifactName: 'electron' });
  const out = path.join(__dirname, 'dist', 'RcloneIndirici-win');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  execFileSync('unzip', ['-q', zip, '-d', out]);
  fs.renameSync(path.join(out, 'electron.exe'), path.join(out, 'RcloneIndirici.exe'));
  fs.rmSync(path.join(out, 'resources', 'default_app.asar'), { force: true });
  const app = path.join(out, 'resources', 'app');
  fs.mkdirSync(app, { recursive: true });
  fs.cpSync(path.join(__dirname, 'src'), path.join(app, 'src'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'package.json'), path.join(app, 'package.json'));
  const vendor = path.join(__dirname, 'vendor');
  if (fs.existsSync(vendor)) fs.cpSync(vendor, path.join(out, 'resources', 'vendor'), { recursive: true });
  const zipOut = out + '.zip';
  fs.rmSync(zipOut, { force: true });
  execFileSync('zip', ['-qr', path.basename(zipOut), path.basename(out)], { cwd: path.dirname(out) });
  console.log('Hazır:', zipOut);
})().catch((e) => { console.error(e); process.exit(1); });
