// Windows 11 (x64) sürümünü üretir: dist/RcloneIndirici-win.zip
// Electron'un resmi Windows paketini indirir, kodu resources/app içine koyar.
// macOS'tan da çalışır: node build-win.js
const { downloadArtifact } = require('@electron/get');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// Exe'ye kendi simgemizi ve sürüm bilgisini gömer (saf JS; Windows/wine gerekmez).
function setExeIconAndInfo(file) {
  const R = require('resedit');
  const ico = path.join(__dirname, 'build', 'icon.ico');
  const exe = R.NtExecutable.from(fs.readFileSync(file), { ignoreCert: true });
  const res = R.NtExecutableResource.from(exe);
  if (fs.existsSync(ico)) {
    const icon = R.Data.IconFile.from(fs.readFileSync(ico));
    R.Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, icon.icons.map((i) => i.data));
  }
  const version = require('./package.json').version;
  const [a, b, c] = version.split('.').map(Number);
  const vi = R.Resource.VersionInfo.fromEntries(res.entries)[0];
  const lang = { lang: 1033, codepage: 1200 };
  vi.setStringValues(lang, {
    ProductName: 'Rclone İndirici', FileDescription: 'Rclone İndirici', CompanyName: 'Rclone İndirici',
    OriginalFilename: 'RcloneIndirici.exe', InternalName: 'RcloneIndirici', LegalCopyright: 'MIT',
    FileVersion: version, ProductVersion: version,
  });
  vi.setFileVersion(a, b, c, 0, 1033);
  vi.setProductVersion(a, b, c, 0, 1033);
  vi.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  fs.writeFileSync(file, Buffer.from(exe.generate()));
}

(async () => {
  const version = require('electron/package.json').version;
  const zip = await downloadArtifact({ version, platform: 'win32', arch: 'x64', artifactName: 'electron' });
  const out = path.join(__dirname, 'dist', 'RcloneIndirici-win');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  execFileSync('unzip', ['-q', zip, '-d', out]);
  fs.renameSync(path.join(out, 'electron.exe'), path.join(out, 'RcloneIndirici.exe'));
  setExeIconAndInfo(path.join(out, 'RcloneIndirici.exe'));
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
