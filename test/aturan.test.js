import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nilai, tingkatDari } from '../docs/js/core/aturan.js';
import { lacak } from '../docs/js/core/lacak.js';
import { JARINGAN } from '../docs/js/core/jaringan.js';
import { labelDaftar } from '../docs/js/core/label.js';
import { CONTOH } from '../docs/js/contoh.js';

const J = JARINGAN.ethereum;
const ETH = { key: 'native', symbol: 'ETH', decimals: 18, nilai: 'native' };
const USDC = { key: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', symbol: 'USDC', decimals: 6, nilai: 'stable' };
const eth = (n) => BigInt(Math.round(n * 1000)) * 10n ** 15n;
const usdc = (n) => BigInt(n) * 10n ** 6n;
const A = (n) => `0x${n.toString(16).padStart(40, '0')}`;
const T = A(1);
const SANKSI = '0x098b716b8aaf21512996dc57eb0615e2383e2f96';
const TORNADO = '0x910cbd523d972eb0a6f4cae4618ad62622b39dbf';
const NOW = Date.UTC(2026, 10, 28);
const H = 3600e3;
const D = 24 * H;

/** Kasus minimal tanpa jaringan. tx: [dari, ke, jumlah, aset, waktu, jenis?] */
function kasus(tx, { diambil = [], info = {}, lengkap = true } = {}) {
  const transfer = tx.map(([dari, ke, jumlah, aset, waktu, jenis], i) => ({ id: `t${i}`, tx: `0x${String(i).padStart(64, '0')}`, dari, ke, jumlah, aset, waktu, jenis: jenis || (aset.nilai === 'native' ? 'native' : 'token') }));
  const simpul = new Map();
  const add = (k, hop) => {
    if (!simpul.has(k)) simpul.set(k, { key: k, tampil: k, hop, info: info[k] || { isContract: false, tags: [] }, label: labelDaftar('evm', k), diambil: diambil.includes(k) || k === T, cakupan: null });
  };
  add(T, 0);
  for (const t of transfer) { add(t.dari, 1); add(t.ke, 1); }
  simpul.get(T).cakupan = { lengkap, diambil: transfer.length, total: null };
  return { jaringan: J, target: T, simpul, transfer, catatan: [], dibuat: NOW, kedalaman: 2 };
}
const ids = (h) => h.temuan.map((x) => x.aturan).sort();

test('tingkat dari skor', () => {
  assert.equal(tingkatDari(0).id, 'RENDAH');
  assert.equal(tingkatDari(19).id, 'RENDAH');
  assert.equal(tingkatDari(20).id, 'SEDANG');
  assert.equal(tingkatDari(50).id, 'TINGGI');
  assert.equal(tingkatDari(80).id, 'KRITIS');
});

test('daftar sanksi OFAC termuat dan dikenali', () => {
  assert.equal(labelDaftar('evm', SANKSI)[0].kat, 'SANKSI');
  assert.equal(labelDaftar('evm', TORNADO)[0].kat, 'MIXER');
  assert.deepEqual(labelDaftar('evm', A(9)), []);
  assert.equal(labelDaftar('solana', 'FuCC7GoYwt5TsNTjWL23Xx9UKCvC18chjMEFPL3vJDCC')[0].kat, 'SANKSI');
});

test('target yang masuk daftar sanksi selalu 100', () => {
  const k = kasus([[A(5), T, eth(1), ETH, NOW - 100 * D]]);
  k.target = SANKSI;
  k.simpul.set(SANKSI, { key: SANKSI, tampil: SANKSI, hop: 0, info: {}, label: labelDaftar('evm', SANKSI), diambil: true, cakupan: { lengkap: true } });
  const h = nilai(k);
  assert.equal(h.skor, 100);
  assert.equal(h.tingkat.id, 'KRITIS');
});

test('arah penting: mengirim ke alamat bersanksi lebih berat dari menerima debu darinya', () => {
  const kirim = nilai(kasus([[T, SANKSI, eth(2), ETH, NOW - 50 * D]]));
  assert.deepEqual(ids(kirim), ['SANKSI_LANGSUNG']);
  assert.equal(kirim.temuan[0].poin, 70);

  const debu = nilai(kasus([[SANKSI, T, eth(0.0001), ETH, NOW - 50 * D]]));
  assert.deepEqual(ids(debu), ['DEBU_BERISIKO']);
  assert.ok(debu.skor < 20, 'debu saja tidak boleh membuat risiko sedang');

  const terima = nilai(kasus([[SANKSI, T, eth(3), ETH, NOW - 50 * D]]));
  assert.equal(terima.temuan[0].poin, 60);
});

test('panggilan kontrak ke mixer dihitung sebagai tindakan wallet', () => {
  const h = nilai(kasus([[T, TORNADO, 0n, ETH, NOW - 50 * D, 'call']]));
  assert.deepEqual(ids(h), ['MIXER_LANGSUNG']);
});

test('paparan 2 lompatan hanya dihitung kalau urutan waktunya masuk akal', () => {
  const P = A(7);
  const benar = nilai(kasus([
    [SANKSI, P, eth(50), ETH, NOW - 30 * D],
    [P, T, eth(10), ETH, NOW - 29 * D],
  ], { diambil: [P] }));
  assert.deepEqual(ids(benar), ['SANKSI_2_LOMPATAN']);
  assert.ok(benar.pihak.some((p) => p.key === SANKSI && p.hop === 2 && p.lewat[0] === P));

  // Perantara sudah mengirim ke target SEBELUM menerima dana bersanksi: dana target tidak mungkin berasal dari sana.
  const terbalik = nilai(kasus([
    [P, T, eth(10), ETH, NOW - 40 * D],
    [SANKSI, P, eth(50), ETH, NOW - 30 * D],
  ], { diambil: [P] }));
  assert.deepEqual(ids(terbalik), []);

  // Perantara tidak diambil riwayatnya: tidak boleh menyimpulkan apa pun.
  const tanpa = nilai(kasus([[SANKSI, P, eth(50), ETH, NOW - 30 * D], [P, T, eth(10), ETH, NOW - 29 * D]]));
  assert.deepEqual(ids(tanpa), []);
});

test('dana diteruskan: FIFO, rasio dan rata-rata waktu', () => {
  const h = nilai(kasus([
    [A(2), T, eth(10), ETH, NOW - 100 * D],
    [T, A(3), eth(9.5), ETH, NOW - 100 * D + 2 * H],
  ]));
  const t = h.temuan.find((x) => x.aturan === 'DANA_DITERUSKAN');
  assert.ok(t);
  assert.match(t.penjelasan, /95% dari 10 ETH/);
  assert.match(t.penjelasan, /2,0 jam/);

  const lambat = nilai(kasus([
    [A(2), T, eth(10), ETH, NOW - 100 * D],
    [T, A(3), eth(9.5), ETH, NOW - 90 * D],
  ]));
  assert.ok(!lambat.temuan.some((x) => x.aturan === 'DANA_DITERUSKAN'), 'disimpan 10 hari bukan lintasan');

  const kecil = nilai(kasus([[A(2), T, eth(1), ETH, NOW - 100 * D], [T, A(3), eth(1), ETH, NOW - 100 * D + H]]));
  assert.ok(!kecil.temuan.some((x) => x.aturan === 'DANA_DITERUSKAN'), 'jumlah kecil tidak dinilai');
});

test('pecahan seragam: enam transfer mirip dalam 48 jam, tapi tidak untuk jumlah acak', () => {
  const seragam = [9900, 9950, 9870, 9910, 9930, 9890].map((v, i) => [A(20 + i), T, usdc(v), USDC, NOW - 60 * D + i * 4 * H]);
  assert.ok(nilai(kasus(seragam)).temuan.some((x) => x.aturan === 'PECAHAN_MASUK'));
  const acak = [900, 9950, 3000, 12000, 700, 5400].map((v, i) => [A(20 + i), T, usdc(v), USDC, NOW - 60 * D + i * 4 * H]);
  assert.ok(!nilai(kasus(acak)).temuan.some((x) => x.aturan?.startsWith('PECAHAN')));
  const lama = [9900, 9950, 9870, 9910, 9930, 9890].map((v, i) => [A(20 + i), T, usdc(v), USDC, NOW - 60 * D + i * 3 * D]);
  assert.ok(!nilai(kasus(lama)).temuan.some((x) => x.aturan?.startsWith('PECAHAN')), 'tersebar berminggu-minggu');
});

test('token tak dikenal tidak dipakai untuk aturan berbasis jumlah', () => {
  const PALSU = { key: A(99), symbol: 'USDC', decimals: 6, nilai: null };
  const h = nilai(kasus([...Array(8)].map((_, i) => [A(30 + i), T, usdc(9900), PALSU, NOW - 60 * D + i * H])));
  assert.ok(!h.temuan.some((x) => x.aturan.startsWith('PECAHAN') || x.aturan === 'DOMPET_BARU'));
});

test('dompet baru hanya kalau seluruh riwayat terbaca', () => {
  const tx = [[A(2), T, eth(20), ETH, NOW - 2 * D]];
  assert.ok(nilai(kasus(tx)).temuan.some((x) => x.aturan === 'DOMPET_BARU'));
  assert.ok(!nilai(kasus(tx, { lengkap: false })).temuan.some((x) => x.aturan === 'DOMPET_BARU'));
});

test('sebaran ke banyak alamat dalam sehari', () => {
  const tx = [...Array(30)].map((_, i) => [T, A(100 + i), eth(0.2), ETH, NOW - 70 * D + i * 10 * 60e3]);
  assert.ok(nilai(kasus(tx)).temuan.some((x) => x.aturan === 'SEBARAN_KELUAR'));
});

test('alamat dengan dua label hanya dihitung sekali, lewat kategori terberat', () => {
  const k = kasus([[T, TORNADO, 0n, ETH, NOW - 50 * D, 'call']]);
  k.simpul.get(TORNADO).label.push({ kat: 'BLOKIR', sumber: 'Explorer', ket: 'BLOCKED' });
  const h = nilai(k);
  assert.deepEqual(ids(h), ['MIXER_LANGSUNG']);
  assert.equal(h.skor, 45);
  assert.equal(h.pihak[0].label.length, 2, 'label kedua tetap tampil');
});

test('skor dibatasi 99 kalau target sendiri tidak bersanksi', () => {
  const h = nilai(kasus([
    [T, SANKSI, eth(2), ETH, NOW - 50 * D],
    [TORNADO, T, eth(10), ETH, NOW - 49 * D, 'internal'],
    [T, TORNADO, eth(10), ETH, NOW - 48 * D],
  ]));
  assert.equal(h.skor, 99);
});

test('kasus contoh lewat penelusuran lengkap', async () => {
  const run = async (c) => nilai(await lacak({ jaringan: J, target: c.target.toLowerCase(), tampil: c.target, kedalaman: 2, penyedia: c.penyedia, dibuat: c.dibuat }));
  const r = await run(CONTOH.berisiko);
  assert.equal(r.tingkat.id, 'KRITIS');
  assert.deepEqual(ids(r), ['DANA_DITERUSKAN', 'DEBU_BERISIKO', 'DOMPET_BARU', 'MIXER_LANGSUNG', 'PECAHAN_MASUK', 'SANKSI_2_LOMPATAN']);
  for (const t of r.temuan) assert.ok(t.bukti.length > 0, `${t.aturan} punya bukti`);
  const b = await run(CONTOH.biasa);
  assert.equal(b.tingkat.id, 'RENDAH');
  assert.deepEqual(ids(b), ['DEBU_BERISIKO']);
});
