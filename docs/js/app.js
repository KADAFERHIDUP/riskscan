// Halaman RiskScan. Semua isi dari API dan dari input ditampilkan dengan textContent, tidak pernah sebagai HTML.
import { parseEvm, parseSolana, guessKind, shortAddr, AlamatError } from './core/alamat.js';
import { JARINGAN, linkTx, linkAlamat } from './core/jaringan.js';
import { KATEGORI, infoSanksi } from './core/label.js';
import { lacak, BATAS } from './core/lacak.js';
import { nilai } from './core/aturan.js';
import { formatJumlah } from './core/nilai.js';
import { Klien, BatalError } from './net/http.js';
import { PenyediaEvm } from './net/evm.js';
import { PenyediaSolana } from './net/solana.js';
import { gambarGraf } from './grafik.js';
import { laporanJson, transferCsv } from './laporan.js';
import { CONTOH } from './contoh.js';

const $ = (id) => document.getElementById(id);
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
  }
  kids.flat().forEach((c) => n.append(c instanceof Node ? c : document.createTextNode(c ?? '')));
  return n;
};
const setC = (n, v) => { n.style.setProperty('--c', v); return n; };
const nf = (n) => n.toLocaleString('id-ID');
const tgl = (ms) => (ms ? new Date(ms).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const tglPendek = (ms) => (ms ? new Date(ms).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

const S = { kasus: null, hasil: null, ac: null, sibuk: false };
const KUNCI_SESI = 'riskscan-kunci-blockscout';

// ---------------------------------------------------------------- awal
const sk = infoSanksi();
$('sanksi-info').textContent = `Data sanksi per ${tglPendek(Date.parse(sk.diperbarui))}`;
try { $('kunci').value = sessionStorage.getItem(KUNCI_SESI) || ''; } catch { /* penyimpanan sesi tidak tersedia */ }
$('kunci').addEventListener('change', () => {
  const v = $('kunci').value.trim();
  try { if (v) sessionStorage.setItem(KUNCI_SESI, v); else sessionStorage.removeItem(KUNCI_SESI); } catch { /* abaikan */ }
});

// Isian dari tautan (#ethereum/0x…): hanya mengisi formulir, tidak langsung memeriksa.
function dariHash() {
  const m = /^#([a-z]+)\/([0-9A-Za-z]{32,64})$/.exec(location.hash);
  if (m && JARINGAN[m[1]]) { $('jaringan').value = m[1]; $('alamat').value = m[2]; }
}
dariHash();

$('alamat').addEventListener('input', () => {
  $('err-alamat').textContent = '';
  const kind = guessKind($('alamat').value);
  const sel = $('jaringan');
  if (kind === 'solana' && sel.value !== 'solana') sel.value = 'solana';
  else if (kind === 'evm' && sel.value === 'solana') sel.value = 'ethereum';
});
$('jaringan').addEventListener('change', () => {
  if (JARINGAN[$('jaringan').value].perluKunci) $('setelan').open = true;
});

// ---------------------------------------------------------------- memeriksa
$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (S.sibuk) return;
  const j = JARINGAN[$('jaringan').value];
  $('err-alamat').textContent = '';
  $('err-run').textContent = '';
  let alamat;
  try {
    const kind = guessKind($('alamat').value);
    if (kind && kind !== j.kind) throw new AlamatError(`Alamat ini berbentuk ${kind === 'evm' ? 'EVM (0x…)' : 'Solana'}, tapi jaringan yang dipilih ${j.nama}.`);
    alamat = j.kind === 'evm' ? parseEvm($('alamat').value) : parseSolana($('alamat').value);
  } catch (err) {
    $('err-alamat').textContent = err instanceof AlamatError ? err.message : 'Alamat tidak sah';
    $('alamat').focus();
    return;
  }
  $('alamat').value = alamat;
  const kunci = $('kunci').value.trim();
  if (j.perluKunci && !kunci) {
    $('setelan').open = true;
    $('err-run').textContent = `${j.nama} membutuhkan kunci API Blockscout.`;
    $('kunci').focus();
    return;
  }
  history.replaceState(null, '', `#${j.id}/${alamat}`);

  const ac = new AbortController();
  const klien = new Klien({ maksPermintaan: BATAS[j.kind].maksPermintaan, signal: ac.signal, onPermintaan: (n) => { S.permintaan = n; tampilProgres(); } });
  let penyedia;
  try {
    penyedia = j.kind === 'evm' ? new PenyediaEvm(j, klien, { kunci }) : new PenyediaSolana(j, klien);
  } catch (err) {
    $('err-run').textContent = err.message;
    return;
  }
  const key = j.kind === 'evm' ? alamat.toLowerCase() : alamat;
  await jalankan({ jaringan: j, target: key, tampil: alamat, kedalaman: Number($('kedalaman').value) === 1 ? 1 : 2, penyedia, ac });
});

$('b-batal').addEventListener('click', () => S.ac?.abort());

async function jalankan({ jaringan, target, tampil, kedalaman, penyedia, ac, dibuat }) {
  S.sibuk = true;
  S.ac = ac;
  S.permintaan = 0;
  S.pesan = 'Memulai';
  sibuk(true);
  try {
    const kasus = await lacak({ jaringan, target, tampil, kedalaman, penyedia, dibuat, onProgres: (p) => { S.pesan = p.pesan; tampilProgres(); } });
    const hasil = nilai(kasus);
    S.kasus = kasus;
    S.hasil = hasil;
    render();
    $('ringkas').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  } catch (err) {
    $('err-run').textContent = err instanceof BatalError ? 'Pemeriksaan dibatalkan.' : (err?.message || 'Terjadi galat');
  } finally {
    S.sibuk = false;
    S.ac = null;
    sibuk(false);
  }
}

function sibuk(on) {
  $('progres').hidden = !on;
  $('b-batal').hidden = !on;
  for (const id of ['b-periksa', 'b-contoh-risiko', 'b-contoh-biasa', 'jaringan', 'alamat', 'kedalaman']) $(id).disabled = on;
  document.body.classList.toggle('busy', on);
  if (on) tampilProgres();
}
function tampilProgres() {
  $('progres-teks').textContent = `${S.pesan}… ${S.permintaan ? `(${nf(S.permintaan)} permintaan)` : ''}`;
}

for (const [id, nama] of [['b-contoh-risiko', 'berisiko'], ['b-contoh-biasa', 'biasa']]) {
  $(id).addEventListener('click', () => {
    if (S.sibuk) return;
    const c = CONTOH[nama];
    $('err-run').textContent = '';
    $('jaringan').value = 'ethereum';
    $('alamat').value = c.target;
    jalankan({ jaringan: JARINGAN.ethereum, target: c.target.toLowerCase(), tampil: c.target, kedalaman: 2, penyedia: c.penyedia, ac: new AbortController(), dibuat: c.dibuat });
  });
}

// ---------------------------------------------------------------- tampilan hasil
const lblChip = (l) => setC(el('span', { class: 'lbl', title: l.ket }, KATEGORI[l.kat].nama), `var(--kat-${l.kat})`);
/** Satu chip per kategori; keterangan dari beberapa sumber digabung di tooltip. */
const chips = (label) => {
  const per = new Map();
  for (const l of label) per.set(l.kat, [...(per.get(l.kat) || []), `${l.sumber}: ${l.ket}`]);
  return [...per].map(([kat, ket]) => lblChip({ kat, ket: ket.join(' · ') }));
};
const aLink = (href, teks) => el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, teks);

function render() {
  const { kasus, hasil } = S;
  const j = kasus.jaringan;
  const t = kasus.simpul.get(kasus.target);
  const contoh = Object.values(CONTOH).some((c) => c.target.toLowerCase() === kasus.target.toLowerCase());
  for (const id of ['ringkas', 'temuan', 'graf', 'pihak']) $(id).hidden = false;

  $('r-sub').textContent = `${j.nama} · ${kasus.kedalaman} lompatan · ${tgl(kasus.dibuat)}${contoh ? ' · DATA CONTOH (rekaan)' : ''}`;
  $('skor').textContent = hasil.skor;
  setC($('skor-panel'), `var(--k-${hasil.tingkat.id})`);
  $('tingkat').textContent = `Risiko ${hasil.tingkat.nama.toLowerCase()}`;
  $('tingkat').className = `tingkat ${hasil.tingkat.id}`;
  setC($('tingkat'), `var(--k-${hasil.tingkat.id})`);
  $('meter').style.left = `${Math.min(100, hasil.skor)}%`;

  const st = hasil.statistik;
  const angka = [
    ['Transaksi wallet dibaca', nf(st.transferTarget)],
    ['Pihak lawan langsung', nf(st.pihakLangsung)],
    ['Alamat ditelusuri', nf(st.alamatDiambil)],
    ...st.totalAset.slice(0, 3).flatMap((a) => [[`${a.aset.symbol} masuk`, formatJumlah(a.masuk, a.aset.decimals, 4)], [`${a.aset.symbol} keluar`, formatJumlah(a.keluar, a.aset.decimals, 4)]]),
  ];
  $('r-angka').replaceChildren(...angka.map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, v))));

  $('r-alamat').textContent = t?.tampil || kasus.target;
  $('r-label').replaceChildren(...chips(t?.label || []), ...(t?.info?.isContract ? [el('span', { class: 'pill' }, 'Kontrak')] : []));
  const c = st.cakupan;
  const cak = $('r-cakupan');
  cak.replaceChildren();
  if (c) {
    cak.append(c.lengkap ? el('b', {}, 'Seluruh riwayat terbaca. ') : el('b', {}, `${nf(c.diambil)} transaksi terbaru${c.total ? ` dari sekitar ${nf(c.total)}` : ''} yang dibaca. `));
    cak.append(st.periode ? `Periode ${tglPendek(st.periode[0])} – ${tglPendek(st.periode[1])}. ` : 'Belum ada transaksi. ');
    cak.append('Temuan hanya berlaku untuk data yang dibaca.');
  }
  const alasan = hasil.temuan.filter((x) => x.poin >= 12).slice(0, 4);
  $('r-alasan').replaceChildren(...(alasan.length
    ? [el('h3', {}, 'Alasan utama'), el('ol', {}, ...alasan.map((x) => el('li', {}, x.judul)))]
    : [el('h3', {}, 'Alasan utama'), el('p', {}, hasil.temuan.length ? 'Hanya temuan kecil yang tidak memengaruhi penilaian.' : 'Tidak ada aturan risiko yang terpicu.')]));
  $('r-catatan').replaceChildren(...kasus.catatan.map((x) => el('li', {}, x)));

  renderTemuan();
  gambarGraf($('graf-svg'), { kasus, hasil, onPilih: detailTitik });
  $('legenda').replaceChildren(
    el('li', {}, setC(el('i'), 'var(--ink)'), 'Wallet yang diperiksa'),
    ...Object.values(KATEGORI).map((k) => el('li', {}, setC(el('i'), `var(--kat-${k.id})`), k.nama)),
    el('li', {}, setC(el('i'), '#fff'), 'Tanpa label'),
  );
  detailTitik(null);
  $('q').value = '';
  renderPihak();
}

function renderTemuan() {
  const { kasus, hasil } = S;
  const j = kasus.jaringan;
  const box = $('temuan-list');
  $('t-hint').textContent = hasil.temuan.length ? `${hasil.temuan.length} aturan terpicu` : '';
  if (!hasil.temuan.length) {
    box.replaceChildren(el('p', { class: 'kosong-temuan' }, 'Tidak ada aturan risiko yang terpicu pada transaksi yang dibaca. Ini bukan jaminan bersih: riwayat yang lebih lama atau jaringan lain tidak ikut diperiksa.'));
    return;
  }
  const tampil = (k) => kasus.simpul.get(k)?.tampil || k;
  box.replaceChildren(...hasil.temuan.map((x) => {
    const item = setC(el('article', { class: `temuan-item ${x.keparahan}` }), `var(--k-${x.keparahan.toUpperCase()})`);
    item.append(el('div', { class: 'temuan-top' }, el('h3', {}, x.judul), el('span', { class: 'poin' }, `+${x.poin}`)), el('p', {}, x.penjelasan));
    if (x.bukti.length) {
      const rows = x.bukti.map((b) => el('tr', {},
        el('td', {}, tgl(b.waktu)),
        el('td', { class: 'mono-cell' }, aLink(linkTx(j, b.tx), shortAddr(b.tx))),
        el('td', { class: 'mono-cell' }, b.dari === kasus.target ? 'wallet ini' : shortAddr(tampil(b.dari))),
        el('td', { class: 'mono-cell' }, b.ke === kasus.target ? 'wallet ini' : shortAddr(tampil(b.ke))),
        el('td', { class: 'num' }, b.jumlah)));
      item.append(el('details', {}, el('summary', {}, `Bukti (${x.bukti.length} transaksi)`),
        el('div', { class: 'scroll' }, el('table', { class: 'list' },
          el('thead', {}, el('tr', {}, el('th', {}, 'Waktu'), el('th', {}, 'Transaksi'), el('th', {}, 'Dari'), el('th', {}, 'Ke'), el('th', { class: 'num' }, 'Jumlah'))),
          el('tbody', {}, rows)))));
    }
    return item;
  }));
}

function ringkasJumlah(map) {
  const out = [];
  for (const [k, v] of map) {
    const a = S.kasus.transfer.find((t) => t.aset.key === k)?.aset;
    if (a) out.push(`${formatJumlah(v, a.decimals, 4)} ${a.symbol}${a.nilai ? '' : ' (token tak terverifikasi)'}`);
  }
  if (!out.length) return '–';
  return el('span', {}, ...out.slice(0, 3).map((x) => el('span', { class: 'baris' }, x)));
}

function detailTitik(p) {
  const box = $('graf-detail');
  const { kasus, hasil } = S;
  if (!p) { box.replaceChildren(el('p', { class: 'muted' }, 'Pilih titik di graf untuk melihat rinciannya.')); return; }
  const s = kasus.simpul.get(p.key);
  const j = kasus.jaringan;
  const label = p.target ? (s?.label || []) : p.label;
  const dl = p.target
    ? [['Skor', `${hasil.skor} / 100`], ['Transaksi dibaca', nf(hasil.statistik.transferTarget)]]
    : [['Jarak', p.hop === 1 ? 'Langsung' : `2 lompatan (lewat ${p.lewat.map((k) => shortAddr(kasus.simpul.get(k)?.tampil || k)).join(', ')})`],
      ['Transaksi', nf(p.jumlahTx)], ['Masuk ke wallet', ringkasJumlah(p.masuk)], ['Keluar dari wallet', ringkasJumlah(p.keluar)],
      ['Terakhir', tglPendek(p.terakhir)]];
  box.replaceChildren(
    el('h3', {}, p.target ? 'Wallet yang diperiksa' : (s?.info?.name || 'Pihak lawan')),
    el('code', {}, s?.tampil || p.key),
    el('ul', { class: 'label-target' }, ...chips(label), ...(s?.info?.isContract ? [el('span', { class: 'pill' }, 'Kontrak')] : [])),
    el('dl', {}, ...dl.map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, v)))),
    el('p', {}, aLink(linkAlamat(j, s?.tampil || p.key), 'Buka di explorer')),
  );
}

function renderPihak() {
  const { kasus, hasil } = S;
  const q = $('q').value.trim().toLowerCase();
  const tampil = (k) => kasus.simpul.get(k)?.tampil || k;
  const list = hasil.pihak.filter((p) => !q || p.key.toLowerCase().includes(q) || (kasus.simpul.get(p.key)?.info?.name || '').toLowerCase().includes(q)
    || p.label.some((l) => `${KATEGORI[l.kat].nama} ${l.ket}`.toLowerCase().includes(q)));
  const rows = list.slice(0, 300).map((p) => el('tr', {},
    el('td', { class: 'addr' }, aLink(linkAlamat(kasus.jaringan, tampil(p.key)), shortAddr(tampil(p.key))), kasus.simpul.get(p.key)?.info?.name ? el('small', {}, kasus.simpul.get(p.key).info.name) : ''),
    el('td', {}, p.hop === 1 ? 'Langsung' : '2 lompatan'),
    el('td', {}, el('div', { class: 'lbls' }, ...chips(p.label), ...(kasus.simpul.get(p.key)?.info?.isContract ? [el('span', { class: 'pill' }, 'Kontrak')] : []))),
    el('td', { class: 'num multi' }, p.hop === 1 ? ringkasJumlah(p.masuk) : '–'),
    el('td', { class: 'num multi' }, p.hop === 1 ? ringkasJumlah(p.keluar) : '–'),
    el('td', { class: 'num' }, nf(p.jumlahTx)),
    el('td', {}, tglPendek(p.terakhir))));
  $('pihak-rows').replaceChildren(...(rows.length ? rows : [el('tr', { class: 'empty-row' }, el('td', { colspan: 7 }, q ? 'Tidak ada yang cocok.' : 'Belum ada pihak lawan.'))]));
}
$('q').addEventListener('input', () => S.hasil && renderPihak());

// ---------------------------------------------------------------- ekspor
function unduh(nama, isi, type) {
  const url = URL.createObjectURL(new Blob([isi], { type }));
  const a = el('a', { href: url, download: nama });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const namaFile = (ext) => `riskscan-${S.kasus.jaringan.id}-${(S.kasus.simpul.get(S.kasus.target)?.tampil || S.kasus.target).slice(0, 10)}-${new Date(S.kasus.dibuat).toISOString().slice(0, 10)}.${ext}`;
$('b-json').addEventListener('click', () => S.hasil && unduh(namaFile('json'), laporanJson(S.kasus, S.hasil), 'application/json'));
$('b-csv').addEventListener('click', () => S.kasus && unduh(namaFile('csv'), transferCsv(S.kasus), 'text/csv;charset=utf-8'));
$('b-cetak').addEventListener('click', () => window.print());
window.addEventListener('beforeprint', () => document.querySelectorAll('.temuan-item details').forEach((d) => { d.open = true; }));
$('b-salin').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('r-alamat').textContent);
    $('b-salin').textContent = 'Tersalin';
    setTimeout(() => { $('b-salin').textContent = 'Salin'; }, 1500);
  } catch { /* clipboard ditolak */ }
});
