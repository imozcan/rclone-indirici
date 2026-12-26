'use strict';
// Rclone İndirici — Electron ana süreç.
// Yalnızca "rclone copy" / "backend copyid" kullanır: Drive'da hiçbir şey silinmez/değişmez.

const { app, BrowserWindow, ipcMain, dialog, shell, Notification, powerSaveBlocker, nativeTheme } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const IS_WIN = process.platform === 'win32';
const SETTINGS_FILE = () => path.join(app.getPath('userData'), 'settings.json');

const DEFAULTS = {
  rclonePath: '',
  remote: 'gdrive',
  dest: path.join(os.homedir(), 'Downloads'),
  transfers: 4,
  streams: 8,
  bwlimit: '',
  verify: true,
  theme: 'system', // system | light | dark
};

let settings = { ...DEFAULTS };
let win = null;
let rcloneBin = null;
let jobs = [];
let nextId = 1;
let running = null; // { job, proc }
let sleepBlock = null;
const nameCache = new Map();
let history = [];
const HISTORY_FILE = () => path.join(app.getPath('userData'), 'history.json');

// ---------- ayarlar ----------
function loadSettings() {
  try {
    settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(SETTINGS_FILE(), 'utf8')) };
  } catch {
    settings = { ...DEFAULTS };
  }
}
function loadHistory() {
  try { history = JSON.parse(fs.readFileSync(HISTORY_FILE(), 'utf8')); } catch { history = []; }
  if (!Array.isArray(history)) history = [];
}
function saveHistory() {
  try { fs.writeFileSync(HISTORY_FILE(), JSON.stringify(history.slice(0, 500), null, 1)); } catch {}
}
// Her indirme için geçmişe tek kayıt tutulur; durum değiştikçe güncellenir.
function recordHistory(job) {
  let h = history.find((x) => x.key === job.histKey);
  if (!h) {
    job.histKey = `${Date.now()}-${job.id}`;
    h = { key: job.histKey, addedAt: Date.now() };
    history.unshift(h);
  }
  Object.assign(h, {
    link: job.link, driveId: job.driveId, kind: job.kind, name: job.name, dest: job.dest, target: job.target || null,
    state: job.state, size: job.size, updatedAt: Date.now(), error: job.error || null,
    verify: job.verify ? { ok: job.verify.ok, matching: job.verify.matching, missing: job.verify.missing.length,
      differ: job.verify.differ.length } : null,
  });
  saveHistory();
}

function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(SETTINGS_FILE()), { recursive: true });
    fs.writeFileSync(SETTINGS_FILE(), JSON.stringify(settings, null, 2));
  } catch (e) {
    console.error('ayar kaydedilemedi', e);
  }
}

// ---------- rclone bulma ----------
function candidates() {
  const exe = IS_WIN ? 'rclone.exe' : 'rclone';
  const list = [];
  if (settings.rclonePath) list.push(settings.rclonePath);
  list.push(path.join(process.resourcesPath || '', 'vendor', exe));
  list.push(path.join(__dirname, '..', 'vendor', exe));
  if (IS_WIN) {
    const la = process.env.LOCALAPPDATA || '';
    const up = process.env.USERPROFILE || '';
    list.push(
      path.join(la, 'Microsoft', 'WinGet', 'Links', exe),
      path.join(up, 'scoop', 'shims', exe),
      'C:\\ProgramData\\chocolatey\\bin\\rclone.exe',
      'C:\\rclone\\rclone.exe',
      'C:\\Program Files\\rclone\\rclone.exe'
    );
    // winget paket klasörü (Links yoksa)
    try {
      const pk = path.join(la, 'Microsoft', 'WinGet', 'Packages');
      for (const d of fs.readdirSync(pk)) {
        if (!/^Rclone\.Rclone/i.test(d)) continue;
        for (const sub of fs.readdirSync(path.join(pk, d))) list.push(path.join(pk, d, sub, exe));
      }
    } catch {}
  } else {
    list.push('/opt/homebrew/bin/rclone', '/usr/local/bin/rclone', '/usr/bin/rclone',
      path.join(os.homedir(), 'bin', 'rclone'));
  }
  for (const dir of (process.env.PATH || '').split(path.delimiter)) if (dir) list.push(path.join(dir, exe));
  return list;
}
function findRclone() {
  for (const p of candidates()) {
    try {
      if (p && fs.statSync(p).isFile()) return p;
    } catch {}
  }
  return null;
}

// ---------- süreç yardımcıları ----------
function run(args, { timeout = 120000 } = {}) {
  return new Promise((resolve) => {
    if (!rcloneBin) return resolve({ code: -1, out: '', err: 'rclone bulunamadı' });
    const p = spawn(rcloneBin, args, { windowsHide: true });
    let out = '', err = '';
    p.stdout.setEncoding('utf8');
    p.stderr.setEncoding('utf8');
    const t = setTimeout(() => p.kill(), timeout);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out, err: String(e) }); });
    p.on('close', (code) => { clearTimeout(t); resolve({ code, out, err }); });
  });
}

async function status() {
  rcloneBin = findRclone();
  const s = { rclone: rcloneBin, version: null, remotes: [], remote: settings.remote, configPath: null };
  if (!rcloneBin) return s;
  const v = await run(['version'], { timeout: 15000 });
  s.version = (v.out.split('\n')[0] || '').trim() || null;
  const cp = await run(['config', 'file'], { timeout: 15000 });
  s.configPath = (cp.out.trim().split('\n').pop() || '').trim();
  // config dump token içerir: yalnızca ana süreçte okunur, arayüze sadece isimler gider.
  const d = await run(['config', 'dump'], { timeout: 15000 });
  try {
    const conf = JSON.parse(d.out || '{}');
    s.remotes = Object.keys(conf).filter((k) => {
      const c = conf[k];
      // Girişi yarım kalmış (token'sız) bağlantı hazır sayılmaz.
      return c && c.type === 'drive' && (c.token || c.service_account_file || c.service_account_credentials || c.env_auth === 'true');
    });
  } catch {}
  if (s.remotes.length && !s.remotes.includes(settings.remote)) {
    settings.remote = s.remotes[0];
    saveSettings();
  }
  s.remote = settings.remote;
  return s;
}

// ---------- link çözümleme ----------
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{9,}$/;

function parseLink(text) {
  const r = parseLinkRaw(text);
  // Güvenlik: ID '-' ile başlayamaz (rclone parametresi gibi okunmasın).
  return r && ID_RE.test(r.id) ? r : null;
}

function parseLinkRaw(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  let m;
  if ((m = t.match(/\/folders\/([A-Za-z0-9_-]{10,})/))) return { id: m[1], kind: 'folder' };
  if ((m = t.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/))) return { id: m[1], kind: 'file' };
  if ((m = t.match(/\/d\/([A-Za-z0-9_-]{10,})/))) return { id: m[1], kind: 'file' };
  if ((m = t.match(/[?&]id=([A-Za-z0-9_-]{10,})/))) return { id: m[1], kind: 'unknown' };
  if ((m = t.match(/^([A-Za-z0-9_-]{20,})$/))) return { id: m[1], kind: 'unknown' };
  return null;
}

const remoteRoot = () => settings.remote + ':';

async function lookupName(id) {
  if (nameCache.has(id)) return nameCache.get(id);
  for (const extra of [['--drive-shared-with-me'], []]) {
    const r = await run(['lsjson', remoteRoot(), '--max-depth', '1', ...extra], { timeout: 90000 });
    if (r.code !== 0) continue;
    try {
      for (const it of JSON.parse(r.out)) {
        nameCache.set(it.ID, { name: it.Name, isDir: it.IsDir, size: it.Size });
      }
    } catch {}
    if (nameCache.has(id)) return nameCache.get(id);
  }
  return null;
}

function safeName(n) {
  return String(n || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim() || 'Drive';
}

async function resolveJob(job) {
  job.state = 'resolving';
  push();
  try {
    if (job.kind !== 'file') {
      // Klasör mü? root-folder-id ile listelenebiliyorsa klasördür.
      const r = await run(['lsjson', remoteRoot(), '--drive-root-folder-id', job.driveId, '--max-depth', '1'],
        { timeout: 90000 });
      if (r.code === 0) job.kind = 'folder';
      else if (job.kind === 'folder') throw new Error(cleanErr(r.err) || 'Klasöre erişilemedi.');
      else job.kind = 'file';
    }
    const info = await lookupName(job.driveId);
    if (info && info.name) job.name = info.name;
    if (job.halted) return;
    if (job.kind === 'file') {
      if (info && info.size > 0) job.size = { bytes: info.size, count: 1 };
      job.state = 'queued';
      recordHistory(job);
      push();
      pump();
      return;
    }
    if (!job.name) job.name = 'Drive_' + job.driveId.slice(0, 8);
    if (job.choose) { // "Seçerek indir": kullanıcı içeriği onaylayana kadar bekler
      job.state = 'choosing';
      push();
      return;
    }
    job.state = 'queued';
    recordHistory(job);
    // Boyut ölçümü arka planda; büyük klasörlerde uzun sürebilir, indirme onu beklemez.
    job.sizing = true;
    push();
    pump();
    const s = await run(['size', remoteRoot(), '--drive-root-folder-id', job.driveId, '--json'], { timeout: 900000 });
    job.sizing = false;
    if (s.code === 0 && !job.excludes) { // bu arada seçim yapıldıysa boyut seçimden gelir
      try {
        const j = JSON.parse(s.out);
        job.size = { bytes: j.bytes, count: j.count };
      } catch {}
    }
    // İndirme boyut bilinmeden başladıysa disk alanını şimdi kontrol et.
    if (running && running.job === job && job.state === 'running') {
      const lack = await diskShortage(job);
      if (lack && job.state === 'running') { job.error = lack; stopJob(job); }
    }
    recordHistory(job);
    push();
  } catch (e) {
    job.state = 'error';
    job.error = e.message;
    recordHistory(job);
    push();
  }
  pump();
}

function cleanErr(s) {
  const lines = String(s || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const last = lines.filter((l) => /error|fail|denied|not found/i.test(l)).pop() || lines.pop() || '';
  return last.replace(/^\S+ \S+ ERROR\s*:\s*/, '').slice(0, 300);
}

// ---------- içerik seçimi ----------
async function loadListing(job) {
  if (job.listing) return job.listing;
  const r = await run(['lsjson', remoteRoot(), '--drive-root-folder-id', job.driveId, '-R', '--fast-list',
    '--no-modtime', '--no-mimetype'], { timeout: 600000 });
  if (r.code !== 0) throw new Error(cleanErr(r.err) || 'İçerik listelenemedi.');
  job.listing = JSON.parse(r.out).map((x) => ({ path: x.Path, dir: !!x.IsDir, size: Math.max(0, x.Size || 0) }));
  return job.listing;
}
// Dosya adındaki özel karakterler rclone filtresinde desen sayılmasın.
function escapeFilter(p) {
  return p.replace(/[\\*?[\]{}]/g, '\\$&').replace(/[\r\n]/g, '?').replace(/\s$/, '[ ]');
}
// Hariç tutulanları dosyaya yazar; indirme, doğrulama ve boyut aynı filtreyi kullanır.
function filterArgs(job) {
  if (!job.excludes || !job.excludes.length) return [];
  const dirs = new Set(job.listing.filter((x) => x.dir).map((x) => x.path));
  const f = path.join(app.getPath('userData'), `filtre-${job.id}.txt`);
  fs.writeFileSync(f, job.excludes.map((p) => '/' + escapeFilter(p) + (dirs.has(p) ? '/**' : '')).join('\n') + '\n');
  return ['--exclude-from', f];
}
function isExcluded(set, rel) {
  for (let p = rel; p; p = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '') if (set.has(p)) return true;
  return false;
}

// ---------- kuyruk / indirme ----------
function publicJob(j) {
  // İçerik listesi ve hariç tutulanlar büyük olabilir; her güncellemede arayüze gönderilmez.
  const { listing, excludes, ...rest } = j;
  return { ...rest, excluded: excludes ? excludes.length : 0 };
}
let pushTimer = null;
function push() {
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    if (win && !win.isDestroyed()) win.webContents.send('jobs', jobs.map(publicJob));
  }, 150);
}

function addLog(job, line) {
  job.log.push(line);
  if (job.log.length > 200) job.log.splice(0, job.log.length - 200);
}

// Kalan indirme diske sığmıyorsa hata metni, sığıyorsa null döner.
async function diskShortage(job) {
  if (!job.size || !job.size.bytes) return null;
  try {
    const st = await fs.promises.statfs(job.dest);
    const free = st.bavail * st.bsize;
    const have = job.kind === 'folder' ? localTotals(path.join(job.dest, safeName(job.name)), job.excludes).bytes : 0;
    const need = job.size.bytes - have;
    return free < need ? `Diskte yer yok: ${fmt(free)} boş, ${fmt(need)} gerekli.` : null;
  } catch { return null; }
}

let starting = false; // iki işin aynı anda başlamasını engeller
async function pump() {
  if (running || starting) return;
  const job = jobs.find((j) => j.state === 'queued');
  if (!job) {
    if (sleepBlock !== null) { powerSaveBlocker.stop(sleepBlock); sleepBlock = null; }
    return;
  }
  starting = true;
  try { await startJob(job); } finally { starting = false; }
  if (!running) pump();
}

async function startJob(job) {
  const dest = job.dest;
  try {
    fs.mkdirSync(dest, { recursive: true });
  } catch (e) {
    job.state = 'error'; job.error = 'Hedef klasör oluşturulamadı: ' + e.message; push(); return pump();
  }
  const lack = await diskShortage(job);
  if (job.state !== 'queued') return; // bu sırada duraklatıldı/iptal edildi
  if (lack) { job.state = 'error'; job.error = lack; push(); return; }

  const common = [
    '--transfers', String(job.opts.transfers),
    '--multi-thread-streams', String(job.opts.streams),
    '--checkers', '8',
    '--retries', '5',
    '--low-level-retries', '20',
    '--use-json-log', '--stats', '1s', '--stats-log-level', 'NOTICE', '-v',
  ];
  if (job.opts.bwlimit) common.push('--bwlimit', job.opts.bwlimit);

  let args;
  if (job.kind === 'folder') {
    job.target = path.join(dest, safeName(job.name));
    args = ['copy', remoteRoot(), job.target, '--drive-root-folder-id', job.driveId, ...filterArgs(job), ...common];
  } else {
    job.target = dest;
    args = ['backend', 'copyid', remoteRoot(), job.driveId, dest.replace(/[\\/]*$/, '') + '/', ...common];
  }

  job.base = job.kind === 'folder' ? localTotals(job.target, job.excludes) : { bytes: 0, count: 0 };
  if (job.excludes && job.excludes.length) addLog(job, `Seçim: ${job.excludes.length} öğe hariç tutuldu.`);
  if (job.base.count) addLog(job, `Diskte zaten ${job.base.count} dosya var (${fmt(job.base.bytes)}); bunlar atlanacak.`);
  job.progress = null;
  job.state = 'running';
  job.error = null;
  job.startedAt = Date.now();
  job.stopRequested = false;
  job.errors = 0;
  addLog(job, `Başladı → ${job.target}`);
  if (sleepBlock === null) sleepBlock = powerSaveBlocker.start('prevent-app-suspension');

  const proc = spawn(rcloneBin, args, { windowsHide: true });
  running = { job, proc };
  push();

  let buf = '';
  const onData = (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) handleLine(job, line);
    }
  };
  proc.stdout.setEncoding('utf8');
  proc.stderr.setEncoding('utf8');
  proc.stdout.on('data', onData);
  proc.stderr.on('data', onData);
  proc.on('error', (e) => addLog(job, 'Başlatılamadı: ' + e.message));
  recordHistory(job);
  proc.on('close', async (code) => {
    running = null;
    job.endedAt = Date.now();
    if (job.cancelRequested) {
      job.state = 'stopped';
      recordHistory(job);
      jobs = jobs.filter((x) => x !== job);
      push();
      return pump();
    }
    if (job.stopRequested) {
      job.state = 'stopped';
      addLog(job, 'Duraklatıldı. "Devam" ile kaldığı yerden sürer (inmiş dosyalar atlanır).');
    } else if (code !== 0) {
      job.state = 'error';
      job.error = job.lastError || `rclone ${code} koduyla çıktı.`;
      notify('İndirme hata verdi', job.name);
    } else if (job.opts.verify) {
      job.state = 'verifying';
      push();
      await verify(job);
    } else {
      job.state = 'done';
      notify('İndirme tamamlandı', job.name);
    }
    recordHistory(job);
    push();
    pump();
  });
}

function handleLine(job, line) {
  let j;
  try { j = JSON.parse(line); } catch { addLog(job, line); push(); return; }
  if (j.stats) {
    const s = j.stats;
    const b = job.base || { bytes: 0, count: 0 };
    job.progress = {
      bytes: b.bytes + s.bytes,
      totalBytes: b.bytes + s.totalBytes,
      speed: s.speed,
      eta: s.eta,
      files: b.count + s.transfers,
      totalFiles: b.count + s.totalTransfers,
      checks: s.checks,
      totalChecks: s.totalChecks,
      errors: s.errors,
      elapsed: s.elapsedTime,
      current: (s.transferring || []).map((t) => ({
        name: t.name, size: t.size, bytes: t.bytes, percentage: t.percentage, speed: t.speedAvg || t.speed,
      })),
    };
    job.errors = s.errors;
    push();
    return;
  }
  const obj = j.object ? `${j.object}: ` : '';
  if (j.level === 'error' || j.level === 'critical') {
    job.lastError = obj + j.msg;
    addLog(job, '✖ ' + obj + j.msg);
  } else if (j.msg === 'Copied (new)' || j.msg === 'Copied (replaced existing)' || /^Multi-thread Copied/.test(j.msg)) {
    addLog(job, '✓ ' + (j.object || ''));
    if (job.kind === 'file' && j.object) {
      job.downloadedName = j.object;
      if (!job.name || job.name.startsWith('Drive_')) job.name = j.object;
      if (!job.size && j.size) job.size = { bytes: j.size, count: 1 };
    }
  } else if (j.level === 'notice' || j.level === 'warning') {
    addLog(job, obj + j.msg);
  }
  push();
}

// Drive'daki her dosya diskte var mı ve boyutu aynı mı? rclone check --combined çıktısı:
//   "= yol" eşleşiyor, "+ yol" sadece Drive'da (diskte eksik), "- yol" sadece diskte, "* yol" boyut farklı, "! yol" okunamadı.
// macOS'un exFAT disklerde kendiliğinden oluşturduğu "._" dosyaları ve .DS_Store karşılaştırmaya girmez.
const OS_JUNK = ['--exclude', '._*', '--exclude', '.DS_Store'];
const isJunk = (name) => name.startsWith('._') || name === '.DS_Store';
async function verify(job) {
  addLog(job, 'Doğrulanıyor: Drive ile indirilenler karşılaştırılıyor (dosya adı + boyut)…');
  const v = { matching: 0, missing: [], differ: [], extra: [], unreadable: [], remoteBytes: null, localBytes: null };

  if (job.kind === 'file') {
    // Tek dosya: Drive'daki boyut ile diskteki boyutu karşılaştır.
    const name = job.downloadedName;
    const local = name ? path.join(job.target, name) : null;
    let localSize = null;
    try { localSize = fs.statSync(local).size; } catch {}
    const remoteSize = job.size ? job.size.bytes : job.progress && job.progress.totalBytes;
    v.remoteBytes = remoteSize ?? null;
    v.localBytes = localSize;
    if (localSize == null) v.missing.push(name || job.driveId);
    else if (remoteSize != null && remoteSize !== localSize) v.differ.push(name);
    else v.matching = 1;
  } else {
    const filter = [...filterArgs(job), ...OS_JUNK];
    const r = await run(['check', remoteRoot(), job.target, '--drive-root-folder-id', job.driveId,
      '--size-only', '--drive-skip-gdocs', '--combined', '-', ...filter], { timeout: 3600000 });
    for (const l of r.out.split('\n')) {
      const m = l.match(/^([=\-*+!]) (.+)$/);
      if (!m) continue;
      ({ '=': () => v.matching++, '+': () => v.missing.push(m[2]), '*': () => v.differ.push(m[2]),
        '-': () => v.extra.push(m[2]), '!': () => v.unreadable.push(m[2]) })[m[1]]();
    }
    if (r.code !== 0 && r.code !== 1) v.unreadable.push('(rclone check: ' + cleanErr(r.err) + ')');
    const [rs, ls] = await Promise.all([
      run(['size', remoteRoot(), '--drive-root-folder-id', job.driveId, '--drive-skip-gdocs', '--json', ...filter], { timeout: 900000 }),
      run(['size', job.target, '--json', ...filter], { timeout: 900000 }),
    ]);
    try { v.remoteBytes = JSON.parse(rs.out).bytes; } catch {}
    try { v.localBytes = JSON.parse(ls.out).bytes; } catch {}
  }

  v.ok = !v.missing.length && !v.differ.length && !v.unreadable.length;
  job.verify = v;
  const summary = `${v.matching} eşleşiyor · ${v.missing.length} eksik · ${v.differ.length} boyutu farklı` +
    (v.extra.length ? ` · ${v.extra.length} sadece diskte` : '');
  addLog(job, 'Doğrulama: ' + summary);
  for (const f of v.missing.slice(0, 50)) addLog(job, '✖ eksik: ' + f);
  for (const f of v.differ.slice(0, 50)) addLog(job, '✖ boyut farklı: ' + f);
  for (const f of v.unreadable.slice(0, 20)) addLog(job, '✖ okunamadı: ' + f);
  if (v.ok) {
    job.state = 'done';
    notify('İndirme tamamlandı ✓ eksiksiz', `${job.name} — ${v.matching} dosya`);
  } else {
    job.state = 'error';
    job.error = `Eksik/farklı dosya var (${summary}). "Devam" ile tamamla.`;
    notify('İndirmede eksik var', job.name);
  }
}

// Devam ederken diskte zaten olan (tamamlanmış) dosyalar; rclone istatistikleri bunları saymaz.
function localTotals(dir, excludes) {
  const t = { bytes: 0, count: 0 };
  const skip = new Set((excludes || []).map((p) => p.normalize('NFC')));
  const walk = (d) => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (isJunk(e.name)) continue;
      const fp = path.join(d, e.name);
      if (skip.size && isExcluded(skip, path.relative(dir, fp).split(path.sep).join('/').normalize('NFC'))) continue;
      if (e.isDirectory()) walk(fp);
      else if (e.isFile() && !e.name.endsWith('.partial')) {
        try { t.bytes += fs.statSync(fp).size; t.count++; } catch {}
      }
    }
  };
  if (dir) walk(dir);
  return t;
}

function notify(title, body) {
  try {
    if (Notification.isSupported()) new Notification({ title, body }).show();
  } catch {}
}

function fmt(b) {
  if (!b && b !== 0) return '?';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return b.toFixed(i ? 1 : 0) + ' ' + u[i];
}

function stopJob(job) {
  if (running && running.job === job) {
    job.stopRequested = true;
    job.state = 'stopping';
    push();
    const p = running.proc;
    p.kill(IS_WIN ? undefined : 'SIGINT');
    setTimeout(() => { if (p.exitCode === null) p.kill('SIGKILL'); }, 8000);
  } else if (['queued', 'resolving'].includes(job.state)) {
    job.halted = true;
    job.state = 'stopped';
    push();
  }
}

// ---------- IPC ----------
// Güvenlik: yalnızca kendi penceremizdeki yerel sayfadan gelen çağrılar kabul edilir.
function trusted(e) {
  const url = (e.senderFrame && e.senderFrame.url) || '';
  return !!win && e.sender === win.webContents && url.startsWith('file:') && url.endsWith('/src/index.html');
}
function handle(channel, fn) {
  ipcMain.handle(channel, (e, ...args) => {
    if (!trusted(e)) throw new Error('İzin verilmeyen çağrı');
    return fn(e, ...args);
  });
}
handle('status', () => status());
handle('settings:get', () => settings);
handle('settings:set', (_e, patch) => {
  // rclone yolu ve hedef klasör yalnızca sistem seçme penceresiyle değişir.
  patch = patch && typeof patch === 'object' ? patch : {};
  for (const k of ['transfers', 'streams', 'bwlimit']) if (k in patch) settings[k] = patch[k];
  if ('verify' in patch) settings.verify = !!patch.verify;
  if (['system', 'light', 'dark'].includes(patch.theme)) { settings.theme = patch.theme; applyTheme(); }
  if (typeof patch.remote === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(patch.remote)) settings.remote = patch.remote;
  settings.transfers = Math.min(32, Math.max(1, parseInt(settings.transfers, 10) || 4));
  settings.streams = Math.min(16, Math.max(1, parseInt(settings.streams, 10) || 8));
  settings.bwlimit = /^\d+(\.\d+)?[KMG]?$/i.test(String(settings.bwlimit || '').trim())
    ? String(settings.bwlimit).trim().toUpperCase() : '';
  saveSettings();
  return settings;
});
handle('pick:dest', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'İndirme klasörü seç', defaultPath: settings.dest,
    properties: ['openDirectory', 'createDirectory'],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  settings.dest = r.filePaths[0];
  saveSettings();
  return settings.dest;
});
handle('pick:rclone', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'rclone programını seç', properties: ['openFile'] });
  if (r.canceled || !r.filePaths[0]) return null;
  settings.rclonePath = r.filePaths[0];
  saveSettings();
  return status();
});
handle('jobs:add', (_e, text, choose) => {
  const lines = String(text || '').slice(0, 20000).split(/[\s,]+/).filter(Boolean).slice(0, 100);
  const bad = [];
  let added = 0;
  for (const l of lines) {
    const p = parseLink(l);
    if (!p) { bad.push(l); continue; }
    if (jobs.some((j) => j.driveId === p.id && ['queued', 'running', 'stopping', 'resolving', 'choosing', 'verifying'].includes(j.state))) continue;
    const job = {
      id: nextId++, link: l, driveId: p.id, kind: p.kind, name: null, state: 'resolving',
      dest: settings.dest,
      opts: { transfers: settings.transfers, streams: settings.streams, bwlimit: settings.bwlimit, verify: settings.verify },
      size: null, progress: null, log: [], error: null, verify: null, choose: choose === true,
    };
    jobs.push(job);
    added++;
    resolveJob(job);
  }
  push();
  return { added, bad };
});
handle('jobs:list', () => jobs.map(publicJob));
handle('jobs:stop', (_e, id) => { const j = jobs.find((x) => x.id === id); if (j) stopJob(j); });
handle('jobs:resume', (_e, id) => {
  const j = jobs.find((x) => x.id === id);
  if (!j || ['running', 'stopping', 'verifying'].includes(j.state)) return;
  j.error = null;
  j.verify = null;
  j.halted = false;
  j.opts = { transfers: settings.transfers, streams: settings.streams, bwlimit: settings.bwlimit, verify: settings.verify };
  if (!j.name) { resolveJob(j); return; }
  j.state = 'queued';
  push();
  pump();
});
const canChoose = (j) => j && j.kind === 'folder' && ['choosing', 'queued', 'stopped', 'error'].includes(j.state);
handle('jobs:contents', async (_e, id) => {
  const j = jobs.find((x) => x.id === id);
  if (!canChoose(j)) return { error: 'Seçim için önce indirmeyi duraklat.' };
  try { return { items: await loadListing(j), excludes: j.excludes || [] }; } catch (e) { return { error: e.message }; }
});
handle('jobs:select', (_e, id, excludes) => {
  const j = jobs.find((x) => x.id === id);
  if (!canChoose(j) || !j.listing || !Array.isArray(excludes)) return false;
  const known = new Set(j.listing.map((x) => x.path)); // yalnızca listedeki yollar kabul edilir
  j.excludes = excludes.filter((p) => known.has(p));
  const skip = new Set(j.excludes);
  const files = j.listing.filter((x) => !x.dir && !isExcluded(skip, x.path));
  if (!files.length) return false;
  j.size = { bytes: files.reduce((a, x) => a + x.size, 0), count: files.length };
  j.opts = { transfers: settings.transfers, streams: settings.streams, bwlimit: settings.bwlimit, verify: settings.verify };
  Object.assign(j, { error: null, verify: null, progress: null, halted: false, choose: false, sizing: false, state: 'queued' });
  recordHistory(j);
  push();
  pump();
  return true;
});
// İptal: duraklat ve listeden kaldır. İnmiş dosyalar diskte kalır.
handle('jobs:cancel', (_e, id) => {
  const j = jobs.find((x) => x.id === id);
  if (!j || j.state === 'verifying') return;
  if (running && running.job === j) { j.cancelRequested = true; stopJob(j); return; }
  j.halted = true;
  if (['queued', 'resolving', 'choosing', 'stopped', 'error', 'done'].includes(j.state)) { recordHistory(j); jobs = jobs.filter((x) => x !== j); push(); }
});
handle('jobs:remove', (_e, id) => {
  const j = jobs.find((x) => x.id === id);
  if (!j || ['running', 'stopping', 'verifying'].includes(j.state)) return;
  jobs = jobs.filter((x) => x !== j);
  push();
});
handle('jobs:rename', (_e, id, name) => {
  const j = jobs.find((x) => x.id === id);
  if (j && !['running', 'stopping', 'verifying'].includes(j.state) && String(name).trim()) j.name = String(name).trim().slice(0, 200);
  push();
});
handle('history:list', () => history);
handle('history:remove', (_e, key) => { history = history.filter((h) => h.key !== key); saveHistory(); return history; });
handle('history:clear', () => { history = []; saveHistory(); return history; });
// Güvenlik: arayüz yol göndermez; sadece bilinen bir indirmenin klasörü açılır,
// ve yalnızca klasörse (dosya açmak bir programı çalıştırabilir).
function openFolder(p) {
  if (!p) return;
  let q = path.resolve(p);
  while (!fs.existsSync(q) && path.dirname(q) !== q) q = path.dirname(q); // silinmişse üst klasör
  try { if (fs.statSync(q).isDirectory()) shell.openPath(q); } catch {}
}
handle('open:job', (_e, id) => { const j = jobs.find((x) => x.id === id); if (j) openFolder(j.target || j.dest); });
handle('open:history', (_e, key) => { const h = history.find((x) => x.key === key); if (h) openFolder(h.target || h.dest); });

// Drive bağlantısı: rclone tarayıcıda Google girişini açar. Salt-okunur kapsam.
let connecting = null;
handle('open:guide', () => shell.openExternal('https://github.com/imozcan/rclone-indirici#google-drive-bağlantısı'));
handle('history:copy', (_e, key) => {
  const h = history.find((x) => x.key === key);
  if (h && h.link) require('electron').clipboard.writeText(h.link);
});
// rclone'un ortak Google kimliği 2026'da kapandığı için kullanıcının kendi Client ID'si gerekir.
handle('drive:connect', async (_e, clientId, clientSecret) => {
  if (!rcloneBin) throw new Error('Önce rclone kurulmalı.');
  const cid = String(clientId || '').trim(), sec = String(clientSecret || '').trim();
  if (!/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(cid)) return { ok: false, error: 'Client ID ".apps.googleusercontent.com" ile bitmeli.' };
  if (!/^[A-Za-z0-9_-]{10,200}$/.test(sec)) return { ok: false, error: 'Client Secret geçersiz görünüyor.' };
  if (connecting) connecting.kill(); // önceki yarım kalan giriş denemesi
  let names = {};
  try { names = JSON.parse((await run(['config', 'dump'], { timeout: 15000 })).out || '{}'); } catch {}
  // Aynı adlı başka türde bir bağlantının üzerine yazma.
  let rn = 'gdrive';
  for (let i = 2; names[rn] && names[rn].type !== 'drive'; i++) rn = 'gdrive' + i;
  const p = spawn(rcloneBin, ['config', 'create', rn, 'drive', 'scope=drive.readonly', `client_id=${cid}`, `client_secret=${sec}`], { windowsHide: true });
  connecting = p;
  let err = '';
  p.stdout.resume(); // çıktı token içerir: okunmaz, saklanmaz
  p.stderr.setEncoding('utf8');
  p.stderr.on('data', (d) => (err += d));
  return await new Promise((resolve) => {
    p.on('error', (e) => resolve({ ok: false, error: e.message }));
    p.on('close', (code) => {
      if (connecting === p) connecting = null;
      if (code === 0) { settings.remote = rn; saveSettings(); }
      resolve({ ok: code === 0, error: code === 0 ? null : cleanErr(err) || 'Google girişi tamamlanmadı.' });
    });
  });
});

// ---------- tema ----------
// Arayüz prefers-color-scheme ile renk seçer; nativeTheme bunu ayara göre belirler.
const THEME_BG = { dark: { bg: '#1c1c1c', fg: '#d4d4d4' }, light: { bg: '#f5f5f7', fg: '#1d1d1f' } };
function applyTheme() {
  nativeTheme.themeSource = settings.theme || 'system';
}
function syncWindowTheme() {
  if (!win || win.isDestroyed()) return;
  const t = THEME_BG[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'];
  win.setBackgroundColor(t.bg);
  if (process.platform !== 'darwin' && win.setTitleBarOverlay) {
    try { win.setTitleBarOverlay({ color: t.bg, symbolColor: t.fg, height: 52 }); } catch {}
  }
}
nativeTheme.on('updated', syncWindowTheme);

// ---------- pencere ----------
function createWindow() {
  win = new BrowserWindow({
    width: 820, height: 720, minWidth: 560, minHeight: 540,
    title: 'Rclone İndirici',
    backgroundColor: THEME_BG[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'].bg,
    // Kendi başlık çubuğumuz: macOS'ta trafik ışıkları içeride, Windows'ta sistem düğmeleri üstte.
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    trafficLightPosition: { x: 18, y: 18 },
    titleBarOverlay: process.platform === 'darwin' ? undefined : { ...(({ bg, fg }) => ({ color: bg, symbolColor: fg }))(THEME_BG[nativeTheme.shouldUseDarkColors ? 'dark' : 'light']), height: 52 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      webSecurity: true, spellcheck: false, devTools: !!process.env.RCLONE_INDIRICI_DEV,
    },
  });
  // Güvenlik: sayfa başka adrese gidemez, yeni pencere açamaz.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'index.html'));
  win.on('close', (e) => {
    if (running) {
      const c = dialog.showMessageBoxSync(win, {
        type: 'warning', buttons: ['İndirmeyi durdur ve çık', 'Vazgeç'], defaultId: 1, cancelId: 1,
        message: 'İndirme sürüyor', detail: 'Çıkarsan indirme durur. Sonra aynı linki ekleyip devam edebilirsin; inmiş dosyalar tekrar inmez.',
      });
      if (c === 1) { e.preventDefault(); return; }
      try { running.proc.kill(); } catch {}
    }
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    // Güvenlik: kamera, mikrofon, bildirim dışı izinlerin hepsi reddedilir.
    const { session } = require('electron');
    session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    loadSettings();
    applyTheme();
    loadHistory();
    rcloneBin = findRclone();
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => { // geçici filtre dosyalarını temizle
    if (connecting) connecting.kill();
    const d = app.getPath('userData');
    try { for (const f of fs.readdirSync(d)) if (/^filtre-\d+\.txt$/.test(f)) fs.unlinkSync(path.join(d, f)); } catch {}
  });
}
