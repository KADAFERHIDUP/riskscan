import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { keccak256, toHex } from '../docs/js/core/keccak.js';
import { checksumEvm, parseEvm, parseSolana, cleanEvm, cleanSolana, guessKind, base58Decode, AlamatError } from '../docs/js/core/alamat.js';
import { satuanKe, formatJumlah, bigIntDari } from '../docs/js/core/nilai.js';

const enc = new TextEncoder();

test('keccak256: vektor resmi', () => {
  assert.equal(toHex(keccak256(enc.encode(''))), 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
  assert.equal(toHex(keccak256(enc.encode('abc'))), '4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
});

test('keccak-f benar untuk banyak blok (dibandingkan dengan SHA3-256 bawaan Node, padding diganti)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../docs/js/core/keccak.js', import.meta.url), 'utf8').replace('^= 0x01', '^= 0x06');
  const mod = await import(`data:text/javascript,${encodeURIComponent(src)}`);
  for (const n of [0, 1, 135, 136, 137, 272, 1000]) {
    const b = Buffer.alloc(n, n % 251);
    assert.equal(mod.toHex(mod.keccak256(new Uint8Array(b))), createHash('sha3-256').update(b).digest('hex'), `panjang ${n}`);
  }
});

test('EIP-55: vektor dari spesifikasi', () => {
  for (const a of ['0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
    '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB', '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb']) {
    assert.equal(checksumEvm(a.toLowerCase()), a);
    assert.equal(parseEvm(a), a);
  }
});

test('alamat EVM: huruf kecil semua diterima, checksum salah ditolak', () => {
  assert.equal(parseEvm(' 0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed '), '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed');
  assert.throws(() => parseEvm('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD'), AlamatError);
  assert.throws(() => parseEvm('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAe'), AlamatError);
  assert.throws(() => parseEvm('5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'), AlamatError);
  assert.throws(() => parseEvm('0x' + '0'.repeat(40)), AlamatError);
  assert.throws(() => parseEvm('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeg'), AlamatError);
});

test('alamat Solana: base58 32 byte', () => {
  assert.equal(parseSolana('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'), 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
  assert.equal(base58Decode('11111111111111111111111111111111').length, 32);
  assert.throws(() => parseSolana('0PjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'), AlamatError); // 0 bukan base58
  assert.throws(() => parseSolana('EPjFWdd5AufqSSqeM2qN1xzybapC8G4'), AlamatError);
  assert.throws(() => parseSolana('zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz'), AlamatError); // terlalu besar untuk 32 byte
});

test('data API yang aneh dibuang, bukan ditebak', () => {
  assert.equal(cleanEvm('0xABCDEFabcdef0123456789abcdef0123456789ab'), '0xabcdefabcdef0123456789abcdef0123456789ab');
  for (const x of [null, 42, '0x123', '<img src=x>', { hash: '0x' }]) assert.equal(cleanEvm(x), null);
  assert.equal(cleanSolana('bukan alamat'), null);
  assert.equal(guessKind('0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed'), 'evm');
  assert.equal(guessKind('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'), 'solana');
  assert.equal(guessKind('halo'), null);
});

test('jumlah selalu BigInt, format Indonesia, tanpa pembulatan diam-diam', () => {
  assert.equal(satuanKe('1.5', 18), 1500000000000000000n);
  assert.equal(satuanKe('10000', 6), 10000000000n);
  assert.equal(formatJumlah(1234567890000000000000n, 18), '1.234,5678');
  assert.equal(formatJumlah(1n, 18), '< 0,0001');
  assert.equal(formatJumlah(0n, 6), '0');
  assert.equal(bigIntDari('123456789012345678901234567890'), 123456789012345678901234567890n);
  for (const x of ['-1', '1.5', '1e18', '', null, -3, 1.2, '0x10']) assert.equal(bigIntDari(x), null, String(x));
});
