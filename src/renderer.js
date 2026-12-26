'use strict';
// Arayüz mantığı. Drive'dan gelen her metin (dosya/klasör adı, hata) esc() ile kaçırılır
// veya textContent ile yazılır; sayfaya HTML/script olarak giremez. Satır içi stil de kullanılmaz (sıkı CSP).

const $ = (id) => document.getElementById(id);
let settings = {};
let jobs = [];
let ready = false; // rclone + Drive bağlantısı hazır mı
let editing = null;

const ACTIVE = ['running', 'stopping', 'verifying'];
const STATE_TXT = {
  resolving: 'Link çözülüyor…', choosing: 'Seçim bekliyor', queued: 'Sırada', running: 'İniyor', stopping: 'Duraklatılıyor…',
  stopped: 'Duraklatıldı', verifying: 'Doğrulanıyor…', done: 'Tamamlandı', error: 'Hata',
};
const I = {
  pause: '<svg viewBox="0 0 24 24"><rect class="fill" x="6.5" y="5" width="3.6" height="14" rx="1"/><rect class="fill" x="13.9" y="5" width="3.6" height="14" rx="1"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path class="fill" d="M8 5.5v13a1 1 0 0 0 1.5.9l10.2-6.5a1 1 0 0 0 0-1.7L9.5 4.6A1 1 0 0 0 8 5.5z"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  file: '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M12 5v14M6 13l6 6 6-6"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  bang: '<svg viewBox="0 0 24 24"><path d="M12 6v8M12 18h.01"/></svg>',
  pauseS: '<svg viewBox="0 0 24 24"><path d="M9 6v12M15 6v12"/></svg>',
  again: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg>',
  list: '<svg viewBox="0 0 24 24"><path d="m3 6 1.5 1.5L7.5 4.5M3 12l1.5 1.5 3-3M3 18l1.5 1.5 3-3M11 6h10M11 12h10M11 18h10"/></svg>',
  chev: '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>',
  cloud: '<svg viewBox="0 0 32 32"><path d="M9.5 24.5h-.8a6.2 6.2 0 0 1-.9-12.3 8.5 8.5 0 0 1 16.4 1.6 5.4 5.4 0 0 1 .3 10.7h-.9"/><path d="M16 14.5v12"/><path d="M11.8 22.4 16 26.6l4.2-4.2"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function fmtBytes(b) {
  if (b == null || isNaN(b)) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return (i ? b.toFixed(b < 10 ? 1 : 0) : b) + ' ' + u[i];
}
function fmtEta(s) {
  if (s == null || !isFinite(s)) return '';
  s = Math.max(0, Math.round(s));
  if (s < 60) return `≈ ${s} sn`;
  if (s < 3600) return `≈ ${Math.round(s / 60)} dk`;
  return `≈ ${Math.floor(s / 3600)} sa ${Math.round((s % 3600) / 60)} dk`;
}
function fmtDate(t) {
  const d = new Date(t), p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
let toastTimer;
function toast(t) {
  const el = $('toast');
  el.textContent = t;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
}
function setMsg(t, err) { const m = $('addMsg'); m.textContent = t || ''; m.className = 'msg' + (err ? ' err' : ''); }

document.body.classList.add(api.platform === 'darwin' ? 'mac' : api.platform === 'win32' ? 'win' : 'linux');

// ---------- rclone / Drive durumu ----------
async function refreshStatus() {
  const s = await api.status();
  const info = $('rcloneInfo');
  const setup = $('setup');
  const label = info.querySelector('span');
  ready = false;
  if (!s.rclone) {
    info.className = 'status err';
    label.textContent = 'rclone bulunamadı';
    setup.hidden = false;
    setup.innerHTML = `<h2>rclone bulunamadı</h2>
      <p>İndirme için rclone gerekli. Kur, sonra “Tekrar kontrol et”e bas.</p>
      <p>macOS: <code>brew install rclone</code> · Windows: <code>winget install Rclone.Rclone</code></p>
      <div class="acts"><button class="btn-primary" id="recheck">Tekrar kontrol et</button><button class="btn-secondary" id="pickR">rclone dosyasını seç…</button></div>`;
    $('recheck').onclick = refreshStatus;
    $('pickR').onclick = async () => { await api.pickRclone(); refreshStatus(); };
    updateAddBtn();
    return;
  }
  info.className = 'status ok';
  label.textContent = (s.version || 'rclone').replace(/^rclone\s*/, 'rclone ');
  info.title = s.rclone;
  const sel = $('remote');
  if (!s.remotes.length) {
    sel.hidden = true;
    setup.hidden = false;
    setup.innerHTML = `<h2>Google Drive bağlı değil</h2>
      <p>Google'da ücretsiz bir uygulama kimliği oluşturup buraya gir. Bir kez yapılır, yaklaşık 10 adım. <button class="link" id="guide">Adım adım rehber</button></p>
      <div class="cred">
        <input id="cid" placeholder="Client ID (….apps.googleusercontent.com)" aria-label="Client ID" spellcheck="false" autocomplete="off">
        <input id="csec" type="password" placeholder="Client Secret" aria-label="Client Secret" autocomplete="off">
      </div>
      <p>“Drive'ı bağla” deyince tarayıcıda Google girişi açılır. Yalnızca okuma izni istenir.</p>
      <p>Ya da başka bilgisayardaki <code>rclone.conf</code> dosyasını şuraya kopyala: <code>${esc(s.configPath || '')}</code></p>
      <div class="acts"><button class="btn-primary" id="connect">Drive'ı bağla</button><button class="btn-secondary" id="recheck">Tekrar kontrol et</button></div>
      <div id="connMsg" class="msg" role="status"></div>`;
    $('recheck').onclick = refreshStatus;
    $('guide').onclick = () => api.openGuide();
    $('connect').onclick = async () => {
      const m = $('connMsg');
      const say = (t, bad) => { m.textContent = t; m.className = 'msg' + (bad ? ' err' : ''); };
      say('Tarayıcıda Google hesabına giriş yap ve izin ver… Pencereyi kapattıysan tekrar “Drive\'ı bağla”ya bas.');
      try {
        const r = await api.connect($('cid').value, $('csec').value);
        if (r.ok) refreshStatus(); else say('Bağlanamadı: ' + r.error, true);
      } catch (err) { say(err.message, true); }
    };
    updateAddBtn();
    return;
  }
  setup.hidden = true;
  sel.innerHTML = s.remotes.map((r) => `<option ${r === s.remote ? 'selected' : ''}>${esc(r)}</option>`).join('');
  sel.hidden = s.remotes.length < 2;
  ready = true;
  updateAddBtn();
}

// ---------- ayarlar ----------
function showDest(p) {
  const el = $('dest');
  el.textContent = '';
  const b = document.createElement('bdi');
  b.textContent = p || '';
  el.appendChild(b);
  $('destBtn').title = p || '';
}
function setSeg(v) {
  for (const b of $('bwSeg').querySelectorAll('button')) {
    const on = b.dataset.v === v;
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
  }
  const custom = v === 'custom';
  $('bwBox').hidden = !custom; // özel kutusu yalnızca "Özel" seçiliyken görünür
  if (!custom) $('bwBox').classList.remove('bad');
}
const segVal = () => { const b = $('bwSeg').querySelector('[aria-checked="true"]'); return b ? b.dataset.v : ''; };
function setTransfers(n) {
  n = Math.min(32, Math.max(1, parseInt(n, 10) || 4));
  $('transfers').value = n;
  $('trMinus').disabled = n <= 1;
  $('trPlus').disabled = n >= 32;
  return n;
}

async function loadSettings() {
  settings = await api.getSettings();
  showDest(settings.dest);
  setTransfers(settings.transfers);
  const presets = [...$('bwSeg').querySelectorAll('button')].map((b) => b.dataset.v);
  if (presets.includes(settings.bwlimit || '')) { setSeg(settings.bwlimit || ''); $('bwlimit').value = ''; }
  else {
    setSeg('custom');
    const m = String(settings.bwlimit).match(/^([\d.]+)([KMG]?)$/);
    $('bwlimit').value = m ? (m[2] === 'K' ? +(m[1] / 1024).toFixed(2) : m[2] === 'G' ? m[1] * 1024 : m[1]) : '';
  }
  $('verify').checked = !!settings.verify;
  showTheme();
}

// ---------- tema: Sistem → Açık → Koyu ----------
const THEMES = {
  system: { next: 'light', label: 'Tema: Sistem', icon: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>' },
  light: { next: 'dark', label: 'Tema: Açık', icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>' },
  dark: { next: 'system', label: 'Tema: Koyu', icon: '<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>' },
};
function showTheme() {
  const t = THEMES[settings.theme] || THEMES.system;
  $('themeBtn').innerHTML = t.icon;
  $('themeBtn').title = t.label + ' (değiştirmek için tıkla)';
  $('themeBtn').setAttribute('aria-label', t.label);
}
$('themeBtn').onclick = async () => {
  const next = (THEMES[settings.theme] || THEMES.system).next;
  settings = await api.setSettings({ theme: next });
  showTheme();
  toast(THEMES[next].label);
};
function bwValue() {
  const v = segVal();
  if (v !== 'custom') return v;
  const n = parseFloat(String($('bwlimit').value).replace(',', '.'));
  if (!isFinite(n) || n <= 0) return null;
  return +n.toFixed(2) + 'M';
}
async function saveOpts() {
  const bw = bwValue();
  $('bwBox').classList.toggle('bad', bw === null);
  if (bw === null) return false;
  settings = await api.setSettings({
    transfers: setTransfers($('transfers').value), bwlimit: bw, verify: $('verify').checked,
    remote: $('remote').value || settings.remote,
  });
  return true;
}

$('bwSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  setSeg(b.dataset.v);
  if (b.dataset.v === 'custom') {
    if (!$('bwlimit').value) $('bwlimit').value = 10;
    $('bwlimit').focus();
    $('bwlimit').select();
  }
  saveOpts();
});
// Ok tuşlarıyla seçenekler arasında gezinme (radiogroup)
$('bwSeg').addEventListener('keydown', (e) => {
  if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  const btns = [...$('bwSeg').querySelectorAll('button')];
  const i = btns.indexOf(document.activeElement);
  const n = btns[(i + (e.key === 'ArrowRight' ? 1 : -1) + btns.length) % btns.length];
  setSeg(n.dataset.v);
  n.focus();
  if (n.dataset.v !== 'custom') saveOpts();
  e.preventDefault();
});
$('bwlimit').addEventListener('input', () => $('bwBox').classList.remove('bad'));
$('bwlimit').addEventListener('change', saveOpts);
$('trMinus').onclick = () => { setTransfers(+$('transfers').value - 1); saveOpts(); };
$('trPlus').onclick = () => { setTransfers(+$('transfers').value + 1); saveOpts(); };
$('transfers').addEventListener('change', saveOpts);
$('verify').addEventListener('change', saveOpts);
$('remote').addEventListener('change', saveOpts);
const pickDest = async () => { const d = await api.pickDest(); if (d) { settings.dest = d; showDest(d); } };
$('destBtn').onclick = pickDest;
$('destChange').onclick = pickDest;

// ---------- link alanı ----------
const links = $('links');
function autoGrow() { links.style.height = 'auto'; links.style.height = Math.min(links.scrollHeight, 140) + 'px'; }
function updateAddBtn() { $('addBtn').disabled = $('chooseBtn').disabled = !ready || !links.value.trim(); }
links.addEventListener('input', () => { autoGrow(); updateAddBtn(); setMsg(''); });
links.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!$('addBtn').disabled) $('addBtn').click(); }
});
$('drop').addEventListener('click', () => links.focus());
// Sürükle-bırak: tarayıcıdan sürüklenen link veya metin
const drop = $('drop');
for (const ev of ['dragenter', 'dragover']) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('dragging'); });
for (const ev of ['dragleave', 'dragend']) drop.addEventListener(ev, () => drop.classList.remove('dragging'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('dragging');
  const t = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
  if (!t) return;
  const clean = t.split(/\r?\n/).filter((l) => l && !l.startsWith('#')).join('\n');
  links.value = (links.value.trim() ? links.value.trim() + '\n' : '') + clean;
  autoGrow();
  updateAddBtn();
  links.focus();
});
// Pencerenin başka yerine bırakılan şey sayfayı değiştirmesin
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

const addLinks = async (choose) => {
  setMsg('');
  if (!(await saveOpts())) { setMsg('Özel hız geçersiz. 0’dan büyük bir sayı gir (MB/sn).', true); $('bwlimit').focus(); return; }
  const text = links.value.trim();
  if (!text) return;
  const r = await api.add(text, choose);
  if (r.bad.length) setMsg('Tanınmayan link: ' + r.bad.join(', ') + ' — Drive klasör veya dosya linki olmalı.', true);
  links.value = r.bad.join('\n');
  autoGrow();
  updateAddBtn();
  if (r.added) { setPanelOpen(true); toast(r.added > 1 ? `${r.added} indirme eklendi` : 'İndirme eklendi'); }
};

$('addBtn').onclick = () => addLinks(false);
$('chooseBtn').onclick = () => addLinks(true);

// ---------- indirme listesi ----------
function setPanelOpen(open) {
  $('dlToggle').setAttribute('aria-expanded', String(open));
  $('jobs').hidden = !open;
}
$('dlToggle').onclick = () => setPanelOpen($('dlToggle').getAttribute('aria-expanded') !== 'true');

function numbers(j) {
  const p = j.progress || {};
  const total = Math.max(p.totalBytes || 0, (j.size && j.size.bytes) || 0);
  const pct = j.state === 'done' ? 100 : total ? Math.min(100, ((p.bytes || 0) / total) * 100) : 0;
  const files = Math.max(p.totalFiles || 0, (j.size && j.size.count) || 0);
  return { p, total, pct, files };
}
function badgeIcon(st) {
  if (st === 'done') return I.check;
  if (st === 'error') return I.bang;
  if (st === 'stopped' || st === 'stopping') return I.pauseS;
  return I.down;
}

// Kart parçaları; her parça yalnızca değiştiğinde yeniden çizilir (butonlar titremez, tıklama kaçmaz).
function parts(j) {
  const { p, total, pct, files } = numbers(j);
  const st = j.state;
  const running = st === 'running';

  const icon = `${j.kind === 'file' ? I.file : I.folder}<span class="badge b-${st}">${badgeIcon(st)}</span>`;
  const name = esc(j.name || j.driveId);

  const meta = [];
  if (st === 'resolving') meta.push('Link çözülüyor…');
  else if (st === 'choosing') { /* boyut seçimden sonra belli olur */ }
  else if (j.progress || j.size) meta.push(`${fmtBytes(p.bytes || (st === 'done' ? total : 0))} / ${fmtBytes(total)}`);
  if (running && p.speed != null) meta.push(`${fmtBytes(p.speed)}/sn`);
  if (files && st !== 'resolving') meta.push(`${p.files ?? 0}/${files} dosya`);
  if (!running && st !== 'resolving') meta.push(`<span class="st-${st}">${STATE_TXT[st]}</span>`);
  if (j.sizing && !j.size) meta.push('boyut hesaplanıyor…');
  const metaHtml = meta.join('<span class="dot">•</span>');

  const pctHtml = ['resolving', 'choosing'].includes(st) || (st === 'queued' && !j.progress) ? '' :
    `<b>${pct.toFixed(0)}%</b><span>${running ? fmtEta(p.eta) : st === 'verifying' ? 'doğrulanıyor' : ''}</span>`;

  const a = [];
  if (running || st === 'queued' || st === 'resolving') a.push(`<button class="rbtn" data-act="pause" aria-label="Duraklat" title="Duraklat (kaldığı yerden devam eder)">${I.pause}</button>`);
  else if (st === 'stopping') a.push(`<button class="rbtn" disabled aria-label="Duraklatılıyor">${I.pause}</button>`);
  else if (st === 'stopped' || st === 'error') a.push(`<button class="rbtn play" data-act="resume" aria-label="Devam et" title="Devam et">${I.play}</button>`);
  else if (st === 'choosing') a.push(`<button class="rbtn play" data-act="choose" aria-label="İçeriği seç" title="İçeriği seç">${I.list}</button>`);
  if (st !== 'resolving') a.push(`<button class="rbtn" data-act="open" aria-label="Klasörü aç" title="Klasörü aç">${I.folder}</button>`);
  if (st === 'verifying' || st === 'stopping') a.push(`<button class="rbtn x" disabled aria-label="İptal">${I.x}</button>`);
  else if (running || st === 'queued' || st === 'resolving') a.push(`<button class="rbtn x" data-act="cancel" aria-label="İptal et" title="İptal et (inmiş dosyalar diskte kalır)">${I.x}</button>`);
  else a.push(`<button class="rbtn x" data-act="remove" aria-label="Listeden kaldır" title="Listeden kaldır (dosyalar silinmez)">${I.x}</button>`);

  const v = j.verify;
  const verifyHtml = v ? `<div class="note ${v.ok ? 'ok' : 'bad'}">
      <b>${v.ok ? (j.excluded ? '✓ Eksiksiz — seçilen dosyaların hepsi indi' : '✓ Eksiksiz — Drive ile birebir aynı') : '✖ Drive ile fark var'}</b>
      <span>${v.matching} eşleşiyor</span><span>${v.missing.length} eksik</span><span>${v.differ.length} boyutu farklı</span>
      ${v.extra.length ? `<span>${v.extra.length} sadece diskte</span>` : ''}
      ${v.remoteBytes != null ? `<span>Drive ${fmtBytes(v.remoteBytes)} · Disk ${fmtBytes(v.localBytes)}</span>` : ''}
      ${[...v.missing.map((f) => 'eksik: ' + f), ...v.differ.map((f) => 'farklı: ' + f)].slice(0, 15).map((f) => `<div class="vf">${esc(f)}</div>`).join('')}
    </div>` : '';
  const canRename = j.kind === 'folder' && !ACTIVE.includes(st) && st !== 'done' && st !== 'resolving';
  const canPick = j.kind === 'folder' && ['queued', 'stopped', 'error', 'choosing'].includes(st);
  const cur = running ? (p.current || []).slice(0, 4).map((c) =>
    `<div>↓ ${esc(c.name)} — ${c.percentage != null ? c.percentage + '%' : '…'}${c.size ? ' / ' + fmtBytes(c.size) : ''}</div>`).join('') : '';
  const extra = `<div class="dl-line">
      <span class="dl-path" title="${esc(j.target || j.dest)}">${esc(j.target || j.dest)}${j.opts.bwlimit ? ' · sınır ' + esc(j.opts.bwlimit.replace(/M$/, ' MB/sn')) : ''}${j.excluded ? ` · ${j.excluded} öğe hariç` : ''}</span>
      ${canPick ? '<button class="link" data-act="choose">İçeriği seç</button>' : ''}
      ${canRename ? '<button class="link" data-act="rename">Adı değiştir</button>' : ''}
    </div>
    ${cur ? `<div class="cur">${cur}</div>` : ''}
    ${verifyHtml}
    ${j.error ? `<div class="note bad"><b>${esc(j.error)}</b></div>` : ''}`;

  return {
    icon, name, meta: metaHtml, pct: pctHtml, acts: a.join(''), extra,
    bar: { pct, cls: `bar ${['done', 'error', 'stopped', 'stopping'].includes(st) ? st : ''} ${st === 'resolving' || st === 'verifying' || (running && !total) ? 'indet' : ''}`.trim() },
    log: j.log.slice(-100).join('\n'), logCount: j.log.length,
  };
}

const CARD = `<div class="dl-main">
    <div class="dl-ico" data-k="icon"></div>
    <div class="dl-body">
      <div class="dl-name" data-k="name"></div>
      <div class="dl-meta" data-k="meta"></div>
      <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"><i></i></div>
    </div>
    <div class="dl-pct" data-k="pct"></div>
    <div class="dl-acts" data-k="acts"></div>
  </div>
  <div class="dl-extra"><div data-k="extra"></div><details hidden><summary></summary><pre></pre></details></div>`;

function setPart(el, key, html) {
  const t = el.querySelector(`[data-k="${key}"]`);
  if (t._h !== html) { t.innerHTML = html; t._h = html; }
}

function render() {
  if (editing !== null) return;
  const box = $('jobs');
  $('dlCount').textContent = jobs.length ? `(${jobs.length})` : '';
  if (!jobs.length) {
    if (!box.querySelector('.empty')) {
      box.innerHTML = `<div class="empty">${I.cloud}<b>Henüz indirme yok</b><span>Drive klasör veya dosya linkini yukarı yapıştır ve İndir’e bas. Birden fazla link ekleyebilirsin.</span></div>`;
    }
    return;
  }
  box.querySelector('.empty')?.remove();
  const ids = new Set(jobs.map((j) => String(j.id)));
  for (const el of [...box.querySelectorAll('.dl')]) if (!ids.has(el.dataset.id)) el.remove();
  let prev = null;
  for (const j of [...jobs].reverse()) {
    let el = box.querySelector(`.dl[data-id="${j.id}"]`);
    if (!el) {
      el = document.createElement('div');
      el.className = 'dl';
      el.dataset.id = j.id;
      el.innerHTML = CARD;
    }
    const want = prev ? prev.nextSibling : box.firstChild;
    if (want !== el) box.insertBefore(el, want);
    prev = el;
    const h = parts(j);
    for (const k of ['icon', 'name', 'meta', 'pct', 'acts', 'extra']) setPart(el, k, h[k]);
    const bar = el.querySelector('.bar');
    if (bar.className !== h.bar.cls) bar.className = h.bar.cls;
    bar.firstElementChild.style.width = h.bar.pct.toFixed(1) + '%';
    bar.setAttribute('aria-valuenow', h.bar.pct.toFixed(0));
    el.querySelector('.dl-name').title = j.name || '';
    const det = el.querySelector('details'), pre = det.querySelector('pre');
    det.hidden = !h.logCount;
    det.querySelector('summary').textContent = `Ayrıntılar (${h.logCount})`;
    if (j.state === 'error' && !det._auto) { det.open = true; det._auto = true; }
    if (pre.textContent !== h.log) { pre.textContent = h.log; pre.scrollTop = pre.scrollHeight; }
  }
}

$('jobs').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const card = b.closest('.dl');
  const id = +card.dataset.id;
  const j = jobs.find((x) => x.id === id);
  if (!j) return;
  switch (b.dataset.act) {
    case 'pause': api.stop(id); break;
    case 'choose': openPicker(id); break;
    case 'resume': if (await saveOpts()) api.resume(id); break;
    case 'open': api.openJob(id); break;
    case 'remove': api.remove(id); break;
    case 'cancel':
      if (confirm(`“${j.name || 'İndirme'}” iptal edilsin mi?\nŞimdiye kadar inen dosyalar diskte kalır.`)) api.cancel(id);
      break;
    case 'rename': {
      editing = id;
      const nameEl = card.querySelector('.dl-name');
      nameEl.textContent = '';
      const inp = document.createElement('input');
      inp.value = j.name || '';
      inp.setAttribute('aria-label', 'Klasör adı');
      nameEl.appendChild(inp);
      inp.focus();
      inp.select();
      const done = async (save) => {
        if (editing !== id) return;
        editing = null;
        if (save) await api.rename(id, inp.value);
        nameEl._h = null;
        jobs = await api.list();
        render();
      };
      inp.onkeydown = (ev) => { if (ev.key === 'Enter') done(true); if (ev.key === 'Escape') done(false); };
      inp.onblur = () => done(true);
      break;
    }
  }
});

// ---------- içerik seçme penceresi ----------
const picker = $('picker');
const offered = new Set(); // "Seçerek" eklenen iş için pencere bir kez kendiliğinden açılır
let pk = null; // { id, root }
function autoPick() {
  if (picker.open) return;
  const j = jobs.find((x) => x.state === 'choosing' && !offered.has(x.id));
  if (j) openPicker(j.id);
}
function buildTree(items, excludes) {
  const root = { path: '', dir: true, kids: [], on: true };
  const dirs = new Map([['', root]]);
  const dirOf = (p) => {
    if (dirs.has(p)) return dirs.get(p);
    const i = p.lastIndexOf('/');
    const n = { path: p, name: p.slice(i + 1), dir: true, kids: [], on: true, up: dirOf(i < 0 ? '' : p.slice(0, i)) };
    n.up.kids.push(n);
    dirs.set(p, n);
    return n;
  };
  for (const x of items) {
    if (x.dir) { dirOf(x.path); continue; }
    const i = x.path.lastIndexOf('/');
    const up = dirOf(i < 0 ? '' : x.path.slice(0, i));
    up.kids.push({ path: x.path, name: x.path.slice(i + 1), size: x.size, on: true, up });
  }
  const ex = new Set(excludes);
  const cmp = new Intl.Collator('tr', { numeric: true }).compare;
  const walk = (n, on) => {
    n.on = on && !ex.has(n.path);
    if (!n.dir) return;
    n.kids.sort((a, b) => (b.dir ? 1 : 0) - (a.dir ? 1 : 0) || cmp(a.name, b.name));
    n.kids.forEach((k) => walk(k, n.on));
  };
  walk(root, true);
  tally(root);
  return root;
}
// Her düğüm için toplam/seçili dosya sayısı ve boyutu
function tally(n) {
  if (!n.dir) { n.all = 1; n.sel = n.on ? 1 : 0; n.bytes = n.size; n.selBytes = n.on ? n.size : 0; return; }
  n.all = n.sel = n.bytes = n.selBytes = 0;
  for (const k of n.kids) { tally(k); n.all += k.all; n.sel += k.sel; n.bytes += k.bytes; n.selBytes += k.selBytes; }
}
function setNode(n, on) { n.on = on; if (n.dir) n.kids.forEach((k) => setNode(k, on)); }
function paint(n) {
  if (n.box) {
    n.box.checked = n.all ? n.sel === n.all : n.on;
    n.box.indeterminate = n.sel > 0 && n.sel < n.all;
  }
  if (n.dir) n.kids.forEach(paint);
}
function refreshPicker() {
  const r = pk.root;
  tally(r);
  paint(r);
  $('pkSum').textContent = `${r.sel} / ${r.all} dosya · ${fmtBytes(r.selBytes)}`;
  $('pkGo').disabled = !r.sel;
  $('pkEverything').disabled = !r.all;
}
function addRows(n, box) {
  for (const k of n.kids) {
    const row = document.createElement('div');
    row.className = 'pk-row' + (k.dir ? ' dir' : '');
    row.innerHTML = `${k.dir ? `<button class="pk-tw" aria-expanded="false" aria-label="${esc(k.name)} klasörünü aç">${I.chev}</button>` : '<span class="pk-tw"></span>'}
      <input type="checkbox" aria-label="${esc(k.name)}">${k.dir ? I.folder : I.file}
      <span class="pk-name" title="${esc(k.name)}">${esc(k.name)}</span>
      <span class="pk-size">${k.dir ? `${k.all} dosya · ` : ''}${fmtBytes(k.bytes)}</span>`;
    box.appendChild(row);
    k.box = row.querySelector('input');
    k.box.onchange = () => { setNode(k, k.box.checked); refreshPicker(); };
    const nameEl = row.querySelector('.pk-name');
    if (!k.dir) { nameEl.onclick = () => k.box.click(); continue; }
    const kids = document.createElement('div');
    kids.className = 'pk-kids';
    kids.hidden = true;
    box.appendChild(kids);
    const tw = row.querySelector('button');
    // Alt klasör satırları ilk açılışta çizilir; çok dosyalı linklerde pencere hızlı kalır.
    tw.onclick = nameEl.onclick = () => {
      if (!kids.firstChild) { addRows(k, kids); paint(k); }
      kids.hidden = !kids.hidden;
      tw.setAttribute('aria-expanded', String(!kids.hidden));
    };
  }
}
async function openPicker(id) {
  const j = jobs.find((x) => x.id === id);
  if (!j || picker.open) return;
  offered.add(id);
  pk = { id, root: null };
  const mine = pk;
  $('pkTitle').textContent = j.name || 'İçerik';
  $('pkTree').innerHTML = '<div class="empty"><span>İçerik listeleniyor…</span></div>';
  $('pkSum').textContent = '';
  $('pkAllRow').hidden = true;
  $('pkGo').disabled = $('pkEverything').disabled = true;
  picker.showModal();
  const r = await api.contents(id);
  if (pk !== mine) return; // bu arada kapatıldı
  $('pkTree').textContent = '';
  if (r.error || !r.items.some((x) => !x.dir)) {
    $('pkTree').innerHTML = `<div class="empty"><b>${r.error ? 'İçerik alınamadı' : 'Klasör boş'}</b><span>${esc(r.error || 'Bu linkte indirilecek dosya yok.')}</span></div>`;
    return;
  }
  pk.root = buildTree(r.items, r.excludes);
  pk.root.box = $('pkAll');
  $('pkAllRow').hidden = false;
  addRows(pk.root, $('pkTree'));
  refreshPicker();
}
$('pkAll').onchange = () => { setNode(pk.root, $('pkAll').checked); refreshPicker(); };
async function startPicked() {
  const excludes = [];
  // Tamamı çıkarılan klasör tek kayıt olarak gider, kısmi olanın içine inilir.
  const walk = (n) => n.kids.forEach((k) => { if (k.all && !k.sel) excludes.push(k.path); else if (k.dir) walk(k); });
  walk(pk.root);
  if (!(await saveOpts())) { picker.close(); setMsg('Özel hız geçersiz. 0’dan büyük bir sayı gir (MB/sn).', true); return; }
  const ok = await api.select(pk.id, excludes);
  picker.close();
  if (!ok) toast('Seçim uygulanamadı; indirme başlamış olabilir');
}
$('pkGo').onclick = startPicked;
$('pkEverything').onclick = () => { setNode(pk.root, true); refreshPicker(); startPicked(); };
$('pkClose').onclick = () => picker.close();
picker.addEventListener('close', () => { pk = null; $('pkTree').textContent = ''; autoPick(); });

// ---------- geçmiş ----------
async function renderHistory() {
  const list = await api.history();
  const box = $('historyList');
  if (!list.length) {
    box.innerHTML = `<div class="empty">${I.clock}<b>Geçmiş boş</b><span>İndirdiğin linkler burada saklanır; tekrar indirebilir veya linki kopyalayabilirsin.</span></div>`;
    return;
  }
  box.innerHTML = list.map((h) => {
    const v = h.verify;
    const st = ['done', 'error', 'stopped'].includes(h.state) ? h.state : 'stopped';
    const bits = [fmtDate(h.addedAt)];
    if (h.size) bits.push(`${fmtBytes(h.size.bytes)} · ${h.size.count} dosya`);
    bits.push(`<span class="st-${st}">${v ? (v.ok ? '✓ Eksiksiz' : `✖ ${v.missing} eksik, ${v.differ} farklı`) : STATE_TXT[h.state] || ''}</span>`);
    return `<div class="hrow" data-key="${esc(h.key)}">
      <div class="dl-ico">${h.kind === 'file' ? I.file : I.folder}<span class="badge b-${st}">${badgeIcon(st)}</span></div>
      <div class="dl-body">
        <div class="dl-name" title="${esc(h.name || '')}">${esc(h.name || h.driveId)}</div>
        <div class="dl-meta">${bits.join('<span class="dot">•</span>')}</div>
        <div class="dl-path selectable" title="${esc(h.link)}">${esc(h.link)}</div>
      </div>
      <div class="hacts">
        <button class="btn-secondary" data-h="again">${I.again}<span>Tekrar indir</span></button>
        <button class="btn-secondary" data-h="copy">${I.copy}<span>Kopyala</span></button>
        <button class="rbtn" data-h="open" aria-label="Klasörü aç" title="Klasörü aç">${I.folder}</button>
        <button class="rbtn x" data-h="del" aria-label="Geçmişten sil" title="Geçmişten sil (dosyalar silinmez)">${I.x}</button>
      </div>
    </div>`;
  }).join('');
}
$('historyList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-h]');
  if (!b) return;
  const key = b.closest('.hrow').dataset.key;
  const h = (await api.history()).find((x) => x.key === key);
  if (!h) return;
  switch (b.dataset.h) {
    case 'again':
      showMain();
      links.value = h.link;
      autoGrow();
      updateAddBtn();
      if (!$('addBtn').disabled) $('addBtn').click();
      break;
    case 'copy': await api.historyCopy(key); toast('Link kopyalandı'); break;
    case 'open': api.openHistory(key); break;
    case 'del': await api.historyRemove(key); renderHistory(); break;
  }
});
$('clearHistory').onclick = async () => {
  if (!confirm('Geçmiş tamamen silinsin mi?\nİndirilen dosyalar silinmez.')) return;
  await api.historyClear();
  renderHistory();
};
function showMain() { $('historyView').hidden = true; $('mainView').hidden = false; $('historyBtn').querySelector('span').textContent = 'Geçmiş'; }
function showHistory() { $('mainView').hidden = true; $('historyView').hidden = false; $('historyBtn').querySelector('span').textContent = 'İndirmeler'; renderHistory(); }
$('historyBtn').onclick = () => ($('historyView').hidden ? showHistory() : showMain());
$('backBtn').onclick = showMain;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !picker.open && !$('historyView').hidden) showMain(); });

api.onJobs((j) => { jobs = j; render(); autoPick(); });

(async () => {
  await loadSettings();
  render();
  await refreshStatus();
  jobs = await api.list();
  render();
  links.focus();
})();
