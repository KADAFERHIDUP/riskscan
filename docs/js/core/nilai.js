// Jumlah koin selalu BigInt dalam satuan terkecil (wei, lamport). Tidak pernah floating point.

const INT = /^\d{1,80}$/;

/** Angka bulat tak bertanda dari API ("123", 123). Selain itu null: data aneh tidak ditebak jadi nol. */
export function bigIntDari(v) {
  if (typeof v === 'bigint') return v >= 0n ? v : null;
  if (typeof v === 'number') return Number.isSafeInteger(v) && v >= 0 ? BigInt(v) : null;
  if (typeof v === 'string' && INT.test(v)) return BigInt(v);
  return null;
}

/** "1.5" → 1500000000000000000n untuk desimal 18. Dipakai untuk ambang di konfigurasi. */
export function satuanKe(str, decimals) {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(String(str));
  if (!m) throw new Error(`Angka tidak sah: ${str}`);
  const frac = (m[2] || '').slice(0, decimals).padEnd(decimals, '0');
  return BigInt(m[1]) * 10n ** BigInt(decimals) + BigInt(frac || '0');
}

/** Format Indonesia: titik ribuan, koma desimal, maksimal `maxDec` angka di belakang koma (dipotong, bukan dibulatkan). */
export function formatJumlah(v, decimals, maxDec = 4) {
  if (v === null || v === undefined) return '';
  const neg = v < 0n;
  let x = neg ? -v : v;
  const base = 10n ** BigInt(decimals);
  const whole = x / base;
  let frac = (x % base).toString().padStart(decimals, '0').slice(0, maxDec).replace(/0+$/, '');
  const w = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  if (!frac && x > 0n && whole === 0n) return `${neg ? '-' : ''}< 0,${'0'.repeat(Math.max(0, maxDec - 1))}1`;
  return `${neg ? '-' : ''}${w}${frac ? `,${frac}` : ''}`;
}

/** Rasio a/b sebagai angka (untuk perbandingan saja, bukan uang). */
export function rasio(a, b) {
  if (b === 0n) return a === 0n ? 0 : Infinity;
  return Number((a * 1000000n) / b) / 1000000;
}
