// Satu-satunya pintu keluar ke jaringan. Semua permintaan lewat sini supaya aturan yang sama selalu berlaku:
//  - hanya host di daftar izin (sama dengan connect-src di CSP; CSP adalah pagar kedua di browser),
//  - tanpa cookie dan tanpa referrer,
//  - batas waktu, batas ukuran respons, batas jumlah permintaan per pemeriksaan,
//  - jeda minimal per host dan coba ulang terbatas saat kena batas laju (HTTP 429) atau galat server.
import { HOST_DIIZINKAN } from '../core/jaringan.js';

export class JaringanError extends Error {
  constructor(msg, { status = 0, host = '' } = {}) { super(msg); this.status = status; this.host = host; }
}
export class BatalError extends Error { constructor() { super('Pemeriksaan dibatalkan'); } }

const MAKS_BYTE = 6 * 1024 * 1024;
const BATAS_WAKTU = 20000;
const JEDA_HOST = { default: 260, 'solana-rpc.publicnode.com': 150 };
const terakhir = new Map();
const tidur = (ms, signal) => new Promise((res, rej) => {
  if (signal?.aborted) return rej(new BatalError());
  const id = setTimeout(res, ms);
  signal?.addEventListener('abort', () => { clearTimeout(id); rej(new BatalError()); }, { once: true });
});

export class Klien {
  /** @param {{maksPermintaan:number, signal?:AbortSignal, onPermintaan?:(n:number)=>void, fetchFn?:typeof fetch}} o */
  constructor({ maksPermintaan = 150, signal, onPermintaan, fetchFn } = {}) {
    this.maks = maksPermintaan;
    this.jumlah = 0;
    this.signal = signal;
    this.onPermintaan = onPermintaan;
    this.fetch = fetchFn || globalThis.fetch.bind(globalThis);
  }

  get habis() { return this.jumlah >= this.maks; }

  /**
   * @param {string} url
   * @param {{method?:string, body?:any}} [o]
   */
  async json(url, { method = 'GET', body } = {}) {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !HOST_DIIZINKAN.includes(u.host)) {
      throw new JaringanError(`Host ${u.host} tidak ada di daftar izin`, { host: u.host });
    }
    for (let coba = 0; ; coba++) {
      if (this.signal?.aborted) throw new BatalError();
      if (this.habis) throw new JaringanError('Batas jumlah permintaan untuk satu pemeriksaan sudah tercapai', { host: u.host });
      const jeda = JEDA_HOST[u.host] ?? JEDA_HOST.default;
      const tunggu = (terakhir.get(u.host) || 0) + jeda - Date.now();
      if (tunggu > 0) await tidur(tunggu, this.signal);
      terakhir.set(u.host, Date.now());
      this.jumlah++;
      this.onPermintaan?.(this.jumlah);

      const ac = new AbortController();
      const henti = () => ac.abort();
      this.signal?.addEventListener('abort', henti, { once: true });
      const timer = setTimeout(henti, BATAS_WAKTU);
      let res;
      try {
        res = await this.fetch(u.href, {
          method,
          headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          redirect: 'error',
          signal: ac.signal,
        });
      } catch (e) {
        clearTimeout(timer);
        this.signal?.removeEventListener('abort', henti);
        if (this.signal?.aborted) throw new BatalError();
        if (coba < 2) { await tidur(800 * (coba + 1), this.signal); continue; }
        throw new JaringanError(ac.signal.aborted ? `${u.host} tidak menjawab dalam ${BATAS_WAKTU / 1000} detik` : `Tidak bisa menghubungi ${u.host}. Periksa koneksi, atau layanan sedang menolak permintaan dari browser.`, { host: u.host });
      }
      try {
        if (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) {
          if (coba < 3) {
            const ra = Number(res.headers.get('Retry-After'));
            await tidur(Number.isFinite(ra) && ra > 0 ? Math.min(ra, 10) * 1000 : 1500 * (coba + 1), this.signal);
            continue;
          }
          throw new JaringanError(res.status === 429 ? `${u.host} membatasi jumlah permintaan. Tunggu sebentar lalu coba lagi.` : `${u.host} sedang bermasalah (HTTP ${res.status}).`, { status: res.status, host: u.host });
        }
        if (res.status === 401 || res.status === 403) {
          throw new JaringanError(`${u.host} menolak akses (HTTP ${res.status}). Jaringan ini mungkin butuh kunci API.`, { status: res.status, host: u.host });
        }
        if (res.status === 404) return null;
        if (res.status >= 500) throw new JaringanError(`${u.host} gagal memproses permintaan (HTTP ${res.status})`, { status: res.status, host: u.host });
        if (!res.ok) throw new JaringanError(`${u.host} menjawab HTTP ${res.status}`, { status: res.status, host: u.host });
        const teks = await bacaTerbatas(res);
        try { return JSON.parse(teks); } catch { throw new JaringanError(`${u.host} mengirim data yang bukan JSON`, { host: u.host }); }
      } finally {
        clearTimeout(timer);
        this.signal?.removeEventListener('abort', henti);
      }
    }
  }
}

async function bacaTerbatas(res) {
  const len = Number(res.headers.get('Content-Length'));
  if (Number.isFinite(len) && len > MAKS_BYTE) throw new JaringanError('Respons terlalu besar');
  if (!res.body?.getReader) {
    const t = await res.text();
    if (t.length > MAKS_BYTE) throw new JaringanError('Respons terlalu besar');
    return t;
  }
  const reader = res.body.getReader();
  const parts = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAKS_BYTE) { await reader.cancel(); throw new JaringanError('Respons terlalu besar'); }
    parts.push(value);
  }
  const all = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { all.set(p, off); off += p.byteLength; }
  return new TextDecoder().decode(all);
}
