// Membuat docs/js/core/sanksi-data.js dari daftar alamat sanksi OFAC (SDN) yang disusun otomatis oleh
// github.com/0xB10C/ofac-sanctioned-digital-currency-addresses (cabang "lists").
//
//   git clone --depth 1 -b lists https://github.com/0xB10C/ofac-sanctioned-digital-currency-addresses /tmp/ofac
//   node tools/perbarui-sanksi.mjs /tmp/ofac
//
// Hanya alamat yang formatnya sah yang diambil. Jumlahnya juga dicek: kalau daftar baru jauh lebih pendek dari
// daftar lama, skrip berhenti, supaya file sumber yang rusak tidak diam-diam mengosongkan daftar sanksi.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const dir = process.argv[2];
if (!dir || !existsSync(dir)) {
  console.error('Pakai: node tools/perbarui-sanksi.mjs <folder daftar OFAC>');
  process.exit(1);
}
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'js', 'core', 'sanksi-data.js');

const read = (name) => {
  const p = join(dir, name);
  return existsSync(p) ? readFileSync(p, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
};
const EVM = /^0x[0-9a-fA-F]{40}$/;
const SOL = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

// Daftar ETH, ARB, BSC, USDC dan USDT berisi alamat EVM; kunci yang sama berlaku di semua jaringan EVM.
const evm = new Set();
for (const f of ['ETH', 'ARB', 'BSC', 'USDC', 'USDT', 'ETC']) {
  for (const a of read(`sanctioned_addresses_${f}.txt`)) if (EVM.test(a)) evm.add(a.toLowerCase());
}
const solana = new Set(read('sanctioned_addresses_SOL.txt').filter((a) => SOL.test(a)));
for (const a of read('sanctioned_addresses_USDC.txt')) if (SOL.test(a) && !a.startsWith('0x')) solana.add(a);

let updated = new Date().toISOString().slice(0, 10);
try {
  updated = execFileSync('git', ['-C', dir, 'log', '-1', '--format=%cs'], { encoding: 'utf8' }).trim() || updated;
} catch { /* bukan repo git: pakai tanggal hari ini */ }

if (existsSync(out)) {
  const old = readFileSync(out, 'utf8');
  const oldCount = (old.match(/'0x[0-9a-f]{40}'/g) || []).length;
  if (oldCount && evm.size < oldCount * 0.8) {
    console.error(`Daftar baru hanya ${evm.size} alamat EVM, sebelumnya ${oldCount}. Dihentikan; periksa sumbernya.`);
    process.exit(2);
  }
}

const list = (s) => [...s].sort().map((a) => `    '${a}',`).join('\n');
writeFileSync(out, `// Dibuat otomatis oleh tools/perbarui-sanksi.mjs. Jangan diubah manual.
// Sumber: daftar SDN OFAC (Departemen Keuangan AS), diekstrak oleh
// github.com/0xB10C/ofac-sanctioned-digital-currency-addresses.
export const SANKSI = Object.freeze({
  diperbarui: '${updated}',
  sumber: 'OFAC SDN (via 0xB10C/ofac-sanctioned-digital-currency-addresses)',
  evm: Object.freeze([
${list(evm)}
  ]),
  solana: Object.freeze([
${list(solana)}
  ]),
});
`);
console.log(`sanksi-data.js: ${evm.size} alamat EVM, ${solana.size} alamat Solana, data ${updated}`);
