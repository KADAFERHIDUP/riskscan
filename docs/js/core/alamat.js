// Validasi dan bentuk baku alamat. Alamat yang salah ketik harus ditolak, bukan ditebak: memeriksa wallet yang
// salah lebih berbahaya daripada tidak memeriksa sama sekali.
import { keccak256, toHex } from './keccak.js';

export class AlamatError extends Error {}

const HEX40 = /^0x[0-9a-fA-F]{40}$/;
const enc = new TextEncoder();

/** Checksum EIP-55: huruf besar/kecil di alamat ditentukan oleh hash Keccak-256 alamat huruf kecil. */
export function checksumEvm(addr) {
  const lower = addr.slice(2).toLowerCase();
  const hash = toHex(keccak256(enc.encode(lower)));
  let out = '0x';
  for (let i = 0; i < 40; i++) out += parseInt(hash[i], 16) >= 8 ? lower[i].toUpperCase() : lower[i];
  return out;
}

/**
 * Alamat EVM dari input pengguna. Semua huruf kecil atau semua huruf besar diterima (tanpa checksum);
 * campuran huruf harus lolos checksum EIP-55, karena campuran yang salah hampir selalu berarti salah ketik.
 * @returns {string} alamat dengan checksum
 */
export function parseEvm(input) {
  const s = String(input ?? '').trim();
  if (!HEX40.test(s)) throw new AlamatError('Alamat EVM harus 0x diikuti 40 karakter heksadesimal');
  const body = s.slice(2);
  const mixed = body !== body.toLowerCase() && body !== body.toUpperCase();
  const sum = checksumEvm(s);
  if (mixed && sum !== s) throw new AlamatError('Checksum alamat tidak cocok. Kemungkinan ada huruf yang salah ketik');
  if (/^0x0{40}$/i.test(s)) throw new AlamatError('Alamat nol (0x000…0) bukan wallet');
  return sum;
}

/** Bentuk kunci internal untuk EVM: huruf kecil. Dipakai untuk membandingkan, bukan untuk ditampilkan. */
export const keyEvm = (a) => a.toLowerCase();

// ---------------------------------------------------------------- Solana (base58, 32 byte)
const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const MAP = new Map([...ALPHABET].map((c, i) => [c, BigInt(i)]));

export function base58Decode(s) {
  let n = 0n;
  for (const ch of s) {
    const v = MAP.get(ch);
    if (v === undefined) return null;
    n = n * 58n + v;
  }
  const bytes = [];
  while (n > 0n) { bytes.unshift(Number(n & 0xffn)); n >>= 8n; }
  for (const ch of s) { if (ch === '1') bytes.unshift(0); else break; }
  return new Uint8Array(bytes);
}

export function parseSolana(input) {
  const s = String(input ?? '').trim();
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) {
    throw new AlamatError('Alamat Solana berisi 32–44 karakter base58 (tanpa 0, O, I, l)');
  }
  const bytes = base58Decode(s);
  if (!bytes || bytes.length !== 32) throw new AlamatError('Alamat Solana harus mewakili tepat 32 byte');
  return s;
}

/** Alamat dari data API (tidak dipercaya): kembalikan kunci baku, atau null kalau formatnya tidak sah. */
export function cleanEvm(a) {
  return typeof a === 'string' && HEX40.test(a) ? a.toLowerCase() : null;
}
export function cleanSolana(a) {
  if (typeof a !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a)) return null;
  const b = base58Decode(a);
  return b && b.length === 32 ? a : null;
}

/** Tebak jenis alamat dari bentuknya (untuk membantu pengguna memilih jaringan). */
export function guessKind(input) {
  const s = String(input ?? '').trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(s)) return 'evm';
  if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) return 'solana';
  return null;
}

export const shortAddr = (a) => (a && a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a || '');
