// Label risiko untuk alamat. Tiga sumber, dari yang paling kuat:
//  1. Daftar sanksi OFAC (sanksi-data.js), diperbarui otomatis tiap minggu oleh CI.
//  2. Daftar mixer yang dikurasi di bawah (kontrak Tornado Cash di Ethereum).
//     Catatan: sanksi OFAC atas Tornado Cash dicabut pada Maret 2025, jadi kontraknya tidak lagi ada di daftar
//     SDN. Untuk AML, mixer tetap risiko tinggi: asal dana sengaja dikaburkan.
//  3. Tag publik dari explorer (Blockscout): is_scam, metadata.tags, dan nama kontrak terverifikasi.
import { SANKSI } from './sanksi-data.js';

export const KATEGORI = Object.freeze({
  SANKSI: { id: 'SANKSI', nama: 'Sanksi OFAC', warna: '#c01f26' },
  MIXER: { id: 'MIXER', nama: 'Mixer', warna: '#8a4fd0' },
  EKSPLOIT: { id: 'EKSPLOIT', nama: 'Peretasan / eksploit', warna: '#d0440d' },
  PENIPUAN: { id: 'PENIPUAN', nama: 'Penipuan / phishing', warna: '#d07a0d' },
  BLOKIR: { id: 'BLOKIR', nama: 'Diblokir penerbit token', warna: '#8a6a00' },
});

const SANKSI_EVM = new Set(SANKSI.evm);
const SANKSI_SOL = new Set(SANKSI.solana);

const MIXER_EVM = new Map([
  ['0xd90e2f925da726b50c4ed8d0fb90ad053324f31b', 'Tornado Cash: Router'],
  ['0x12d66f87a04a9e220743712ce6d9bb1b5616b8fc', 'Tornado Cash: 0,1 ETH'],
  ['0x47ce0c6ed5b0ce3d3a51fdb1c52dc66a7c3c2936', 'Tornado Cash: 1 ETH'],
  ['0x910cbd523d972eb0a6f4cae4618ad62622b39dbf', 'Tornado Cash: 10 ETH'],
  ['0xa160cdab225685da1d56aa342ad8841c3b53f291', 'Tornado Cash: 100 ETH'],
]);

// Kata di tag atau nama kontrak. Sengaja sempit: label yang salah lebih merugikan daripada label yang terlewat.
const POLA = [
  [KATEGORI.SANKSI, /\b(ofac|sanction(ed)?|sdn)\b/i],
  [KATEGORI.MIXER, /tornado|\bmixer\b|\bmixing\b|cyclone\s*protocol|typhoon/i],
  [KATEGORI.EKSPLOIT, /exploit(er)?|\bhack(er|ed)?\b|heist|drainer|attacker/i],
  [KATEGORI.PENIPUAN, /phish(ing)?|\bscam(mer)?\b|fake[_\s-]|impersonat/i],
  [KATEGORI.BLOKIR, /\bblock(ed|list(ed)?)\b|\bfrozen\b|blacklist/i],
];

/** Label dari daftar internal. @returns {{kat, sumber, ket}[]} */
export function labelDaftar(kind, key) {
  const out = [];
  if (kind === 'evm') {
    if (SANKSI_EVM.has(key)) out.push({ kat: 'SANKSI', sumber: 'OFAC SDN', ket: `Daftar SDN per ${SANKSI.diperbarui}` });
    if (MIXER_EVM.has(key)) out.push({ kat: 'MIXER', sumber: 'Daftar RiskScan', ket: MIXER_EVM.get(key) });
  } else if (SANKSI_SOL.has(key)) {
    out.push({ kat: 'SANKSI', sumber: 'OFAC SDN', ket: `Daftar SDN per ${SANKSI.diperbarui}` });
  }
  return out;
}

/**
 * Label dari info explorer: { name, isScam, tags: string[] }. Nama kontrak hanya dipercaya kalau kontraknya
 * terverifikasi; nama di kontrak tanpa verifikasi bisa ditulis siapa saja.
 */
export function labelExplorer(info) {
  if (!info) return [];
  const out = [];
  if (info.isScam) out.push({ kat: 'PENIPUAN', sumber: 'Explorer', ket: 'Ditandai sebagai scam oleh explorer' });
  const texts = [...(info.tags || [])];
  if (info.name && info.verified) texts.push(info.name);
  for (const t of texts) {
    for (const [kat, re] of POLA) {
      if (re.test(t) && !out.some((l) => l.kat === kat.id)) out.push({ kat: kat.id, sumber: 'Explorer', ket: String(t).slice(0, 80) });
    }
  }
  return out;
}

export function gabungLabel(...lists) {
  const seen = new Set();
  const out = [];
  for (const l of lists.flat()) {
    const k = `${l.kat}|${l.sumber}`;
    if (!seen.has(k)) { seen.add(k); out.push(l); }
  }
  return out;
}

export const infoSanksi = () => ({ diperbarui: SANKSI.diperbarui, sumber: SANKSI.sumber, evm: SANKSI.evm.length, solana: SANKSI.solana.length });
