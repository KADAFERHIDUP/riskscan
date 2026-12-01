// Dua kasus contoh (rekaan) untuk mencoba RiskScan tanpa jaringan. Datanya lewat penyedia tiruan, lalu diproses
// oleh mesin yang sama persis dengan pemeriksaan sungguhan.
//
// Semua alamat di sini dibuat dari hash kata kunci, jadi bukan wallet siapa pun, kecuali dua alamat publik yang
// sengaja dipakai sebagai "sumber berisiko": satu alamat dari daftar sanksi OFAC dan satu kontrak Tornado Cash.
import { keccak256, toHex } from './core/keccak.js';
import { checksumEvm } from './core/alamat.js';

const enc = new TextEncoder();
const buat = (seed) => checksumEvm(`0x${toHex(keccak256(enc.encode(`riskscan-contoh:${seed}`))).slice(0, 40)}`);
const hash = (seed) => `0x${toHex(keccak256(enc.encode(`riskscan-tx:${seed}`)))}`;

const SEKARANG = Date.UTC(2026, 10, 28, 12, 0, 0);
const JAM = 3600e3;
const HARI = 24 * JAM;
const ETH = { key: 'native', symbol: 'ETH', decimals: 18, nilai: 'native' };
const USDC = { key: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', symbol: 'USDC', decimals: 6, nilai: 'stable' };
const PALSU = { key: buat('token-palsu').toLowerCase(), symbol: 'USDT', decimals: 6, nilai: null };
const eth = (s) => BigInt(Math.round(Number(s) * 1e6)) * 10n ** 12n;
const usdc = (s) => BigInt(Math.round(Number(s) * 100)) * 10n ** 4n;

function bangun(nama, daftarTx, infoAlamat, target) {
  let n = 0;
  const transfer = daftarTx.map(([dari, ke, jumlah, aset, waktu, jenis]) => {
    n++;
    return { id: `${nama}:${n}`, tx: hash(`${nama}:${n}`), waktu, dari: dari.toLowerCase(), ke: ke.toLowerCase(), aset, jumlah, jenis: jenis || (aset.nilai === 'native' ? 'native' : 'token') };
  });
  const dilihat = new Map();
  for (const [a, info] of Object.entries(infoAlamat)) dilihat.set(a.toLowerCase(), { key: a.toLowerCase(), tampil: a, info: { isContract: false, name: null, verified: false, isScam: false, tags: [], ...info } });
  for (const t of transfer) {
    for (const a of [t.dari, t.ke]) if (!dilihat.has(a)) dilihat.set(a, { key: a, tampil: checksumEvm(a), info: { isContract: false, name: null, verified: false, isScam: false, tags: [] } });
  }
  return {
    target,
    dibuat: SEKARANG,
    penyedia: {
      dilihat,
      async info(a) { return { ada: true, info: dilihat.get(a)?.info || { isContract: false, tags: [] } }; },
      async jumlahTx() { return null; },
      async transfer(a) { return { transfer: transfer.filter((t) => t.dari === a || t.ke === a), lengkap: true }; },
    },
  };
}

// ---------------------------------------------------------------- 1. wallet berisiko
const W = buat('wallet-berisiko');
const P1 = buat('perantara-1');
const P2 = buat('teman');
const SANKSI = '0x098B716B8Aaf21512996dC57EB0615e2383E2f96'; // alamat publik di daftar SDN OFAC
const TORNADO = '0x910Cbd523D972eb0a6f4cAe4618aD62622b39DbF'; // kontrak Tornado Cash 10 ETH
const ROUTER = buat('router-dex');
const SCAM = buat('pengirim-token-palsu');
const X1 = buat('tujuan-1');
const X2 = buat('tujuan-2');
const X3 = buat('tujuan-3');
const BURSA = buat('bursa');
const awal = SEKARANG - 4 * HARI;

const berisiko = bangun('berisiko', [
  // lompatan 2: dana dari alamat bersanksi masuk ke perantara, lalu perantara mengirim ke wallet target
  [SANKSI, P1, eth(120), ETH, awal - 1 * HARI],
  [buat('acak-1'), P1, eth(3), ETH, awal - 3 * HARI],
  [P1, W, eth(40), ETH, awal],
  [P1, buat('acak-2'), eth(60), ETH, awal + 2 * JAM],
  // penarikan dari mixer langsung ke target (transaksi internal)
  [TORNADO, W, eth(10), ETH, awal + 1 * HARI, 'internal'],
  // enam pecahan USDC hampir sama dari enam alamat dalam sehari
  ...[9850, 9910, 9790, 9880, 9935, 9820].map((v, i) => [buat(`pengirim-pecahan-${i}`), W, usdc(v), USDC, awal + 1 * HARI + i * 3 * JAM]),
  // diteruskan cepat
  [W, X1, eth(25), ETH, awal + 2 * JAM],
  [W, X2, eth(14.9), ETH, awal + 1 * HARI + 1 * JAM],
  [W, X1, eth(9.95), ETH, awal + 1 * HARI + 5 * JAM],
  [W, X3, usdc(58000), USDC, awal + 2 * HARI],
  [W, ROUTER, 0n, ETH, awal + 2 * HARI + 1 * JAM, 'call'],
  // teman biasa
  [P2, W, eth(0.5), ETH, awal + 3 * HARI],
  [P2, BURSA, eth(1), ETH, awal - 10 * HARI],
  [BURSA, P2, eth(2), ETH, awal - 20 * HARI],
  // debu token palsu dari pengirim yang ditandai penipuan
  [SCAM, W, usdc(1000), PALSU, awal + 3 * HARI + 2 * JAM],
], {
  [SCAM]: { isScam: true, tags: ['Fake_Phishing1234'] },
  [ROUTER]: { isContract: true, name: 'SwapRouter', verified: true },
  [TORNADO]: { isContract: true, name: 'TornadoCash_Eth_10', verified: true },
  [BURSA]: { tags: ['Exchange'] },
}, W);

// ---------------------------------------------------------------- 2. wallet biasa
const U = buat('wallet-biasa');
const B2 = buat('bursa-lokal');
const G = buat('gaji');
const awal2 = SEKARANG - 200 * HARI;
const biasa = bangun('biasa', [
  [B2, U, eth(1.2), ETH, awal2],
  [U, ROUTER, 0n, ETH, awal2 + 2 * HARI, 'call'],
  [G, U, usdc(450), USDC, awal2 + 30 * HARI],
  [G, U, usdc(450), USDC, awal2 + 60 * HARI],
  [G, U, usdc(450), USDC, awal2 + 90 * HARI],
  [U, B2, usdc(900), USDC, awal2 + 95 * HARI],
  [U, buat('teman-2'), eth(0.05), ETH, awal2 + 120 * HARI],
  [B2, U, eth(0.8), ETH, awal2 + 150 * HARI],
  [SCAM, U, usdc(500), PALSU, awal2 + 160 * HARI],
  [B2, buat('pengguna-lain'), eth(5), ETH, awal2 + 10 * HARI],
], {
  [SCAM]: { isScam: true, tags: ['Fake_Phishing1234'] },
  [ROUTER]: { isContract: true, name: 'SwapRouter', verified: true },
  [B2]: { tags: ['Exchange'] },
}, U);

export const CONTOH = Object.freeze({
  berisiko: { judul: 'Wallet berisiko', ...berisiko },
  biasa: { judul: 'Wallet biasa', ...biasa },
});
