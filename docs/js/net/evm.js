// Penyedia data EVM lewat REST API v2 Blockscout. Semua isi respons dianggap tidak tepercaya: alamat, hash, angka
// dan waktu divalidasi satu per satu, dan entri yang tidak sah dibuang (tidak ditebak).
import { cleanEvm } from '../core/alamat.js';
import { bigIntDari } from '../core/nilai.js';

const HASH = /^0x[0-9a-fA-F]{64}$/;
const UKURAN_HALAMAN = 50;

const bersih = (s, max = 40) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, '').trim().slice(0, max) : '');
const waktuDari = (s) => {
  const t = typeof s === 'string' ? Date.parse(s) : NaN;
  return Number.isFinite(t) && t > 1.4e12 && t < Date.now() + 3600e3 ? t : null;
};

/** Info alamat yang tertanam di objek from/to Blockscout. */
export function infoDariObjek(o) {
  if (!o || typeof o !== 'object') return null;
  const key = cleanEvm(o.hash);
  if (!key) return null;
  const tags = [];
  const m = o.metadata && typeof o.metadata === 'object' ? o.metadata : null;
  for (const t of Array.isArray(m?.tags) ? m.tags : []) {
    if (typeof t === 'string') tags.push(bersih(t, 80));
    else if (t && typeof t === 'object') tags.push(bersih(t.name, 80), bersih(t.slug, 80));
  }
  for (const t of Array.isArray(o.public_tags) ? o.public_tags : []) {
    if (t && typeof t === 'object') tags.push(bersih(t.label, 80), bersih(t.display_name, 80));
  }
  return {
    key,
    tampil: o.hash,
    info: {
      isContract: o.is_contract === true,
      name: bersih(o.name, 60) || null,
      verified: o.is_verified === true,
      isScam: o.is_scam === true || o.reputation === 'scam',
      tags: [...new Set(tags.filter(Boolean))].slice(0, 12),
    },
  };
}

export class PenyediaEvm {
  /** @param {object} j konfigurasi jaringan @param {import('./http.js').Klien} klien @param {{kunci?:string}} o */
  constructor(j, klien, { kunci } = {}) {
    if (j.perluKunci && !kunci) throw new Error(`${j.nama} butuh kunci API Blockscout. Isi di Pengaturan.`);
    this.j = j;
    this.k = klien;
    this.kunci = kunci && /^[A-Za-z0-9_-]{8,128}$/.test(kunci) ? kunci : null;
    this.dilihat = new Map(); // key -> info dari objek tertanam
  }

  url(path, params = {}) {
    const u = new URL(`${this.j.api}${path}`);
    for (const [k, v] of Object.entries(params)) {
      if (['string', 'number', 'boolean'].includes(typeof v)) u.searchParams.set(k, String(v));
    }
    if (this.j.perluKunci && this.kunci) u.searchParams.set('apikey', this.kunci);
    return u.href;
  }

  catat(o) {
    const d = infoDariObjek(o);
    if (d && !this.dilihat.has(d.key)) this.dilihat.set(d.key, d);
    return d?.key || null;
  }

  async info(addr) {
    const r = await this.k.json(this.url(`/api/v2/addresses/${addr}`));
    if (!r) return { ada: false, info: { isContract: false, name: null, verified: false, isScam: false, tags: [] } };
    const d = infoDariObjek(r);
    const saldo = bigIntDari(r.coin_balance);
    return { ada: true, info: { ...(d?.info || {}), saldo } };
  }

  async jumlahTx(addr) {
    const r = await this.k.json(this.url(`/api/v2/addresses/${addr}/counters`));
    const n = Number(r?.transactions_count);
    const t = Number(r?.token_transfers_count);
    return Number.isFinite(n) ? n + (Number.isFinite(t) ? t : 0) : null;
  }

  async halaman(path, extra, maks) {
    const items = [];
    let params = { ...extra };
    let lengkap = false;
    for (let i = 0; i < maks; i++) {
      if (this.k.habis) break;
      const r = await this.k.json(this.url(path, params));
      const batch = Array.isArray(r?.items) ? r.items : [];
      items.push(...batch);
      const next = r?.next_page_params;
      if (!next || typeof next !== 'object' || !batch.length) { lengkap = true; break; }
      params = { ...extra, ...next };
    }
    return { items, lengkap };
  }

  /**
   * Transfer milik alamat: transaksi biasa, transfer token ERC-20, dan transaksi internal.
   * @returns {Promise<{transfer:object[], lengkap:boolean}>}
   */
  async transfer(addr, { halaman = 2 } = {}) {
    const base = `/api/v2/addresses/${addr}`;
    const catatan = [];
    // Riwayat transaksi wajib. Transfer token dan transaksi internal boleh gagal (Blockscout kadang menjawab HTTP 500
    // untuk alamat yang sangat ramai); pemeriksaan tetap jalan dan kekurangannya dicatat.
    const tx = await this.halaman(`${base}/transactions`, {}, halaman);
    const opsional = async (path, extra, nama) => {
      try { return await this.halaman(path, extra, halaman); } catch (e) {
        if (e?.name === 'BatalError' || e?.constructor?.name === 'BatalError' || this.k.habis) throw e;
        catatan.push(`${nama} untuk ${addr.slice(0, 10)}… tidak bisa diambil: ${e.message}.`);
        return { items: [], lengkap: false };
      }
    };
    const tok = await opsional(`${base}/token-transfers`, { type: 'ERC-20' }, 'Transfer token');
    const inter = await opsional(`${base}/internal-transactions`, {}, 'Transaksi internal');
    const out = [];
    for (const it of tx.items) { const t = this.normalTx(it); if (t) out.push(t); }
    for (const it of tok.items) { const t = this.normalToken(it); if (t) out.push(t); }
    for (const it of inter.items) { const t = this.normalInternal(it); if (t) out.push(t); }
    return { transfer: out, lengkap: tx.lengkap && tok.lengkap && inter.lengkap, catatan, dibaca: tx.items.length + tok.items.length + inter.items.length };
  }

  native() { return { key: 'native', symbol: this.j.native.symbol, decimals: this.j.native.decimals, nilai: 'native' }; }

  normalTx(it) {
    if (!it || typeof it !== 'object' || !HASH.test(it.hash || '')) return null;
    // Hanya transaksi yang berhasil dan sudah masuk blok. Gagal atau tertunda: tidak ada dana yang pindah.
    if (it.status !== 'ok' && it.result !== 'success') return null;
    const dari = this.catat(it.from);
    const ke = this.catat(it.to);
    const waktu = waktuDari(it.timestamp);
    const v = bigIntDari(it.value);
    if (!dari || !ke || waktu === null || v === null) return null;
    return { id: `${it.hash.toLowerCase()}:tx`, tx: it.hash.toLowerCase(), waktu, dari, ke, aset: this.native(), jumlah: v, jenis: v > 0n ? 'native' : 'call' };
  }

  normalToken(it) {
    const txh = it?.transaction_hash || it?.tx_hash;
    if (!it || typeof it !== 'object' || !HASH.test(txh || '')) return null;
    const tok = it.token && typeof it.token === 'object' ? it.token : {};
    if (tok.type && tok.type !== 'ERC-20') return null;
    const kontrak = cleanEvm(tok.address_hash || tok.address);
    const dari = this.catat(it.from);
    const ke = this.catat(it.to);
    const waktu = waktuDari(it.timestamp);
    const jumlah = bigIntDari(it.total?.value);
    if (!kontrak || !dari || !ke || waktu === null || jumlah === null) return null;
    const stable = this.j.stable[kontrak];
    let decimals = Number(it.total?.decimals ?? tok.decimals);
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) decimals = 0;
    const aset = stable
      ? { key: kontrak, symbol: stable.symbol, decimals: stable.decimals, nilai: 'stable' }
      : { key: kontrak, symbol: bersih(tok.symbol, 12) || 'TOKEN', decimals, nilai: null };
    const idx = Number.isInteger(it.log_index) ? it.log_index : bersih(String(it.log_index ?? ''), 12);
    return { id: `${txh.toLowerCase()}:log:${idx}:${dari}:${ke}`, tx: txh.toLowerCase(), waktu, dari, ke, aset, jumlah, jenis: 'token' };
  }

  normalInternal(it) {
    const txh = it?.transaction_hash || it?.tx_hash;
    if (!it || typeof it !== 'object' || !HASH.test(txh || '')) return null;
    if (it.success === false || it.error) return null;
    const dari = this.catat(it.from);
    const ke = this.catat(it.to || it.created_contract);
    const waktu = waktuDari(it.timestamp);
    const v = bigIntDari(it.value);
    if (!dari || !ke || waktu === null || v === null || v === 0n) return null;
    const idx = Number.isInteger(it.index) ? it.index : bersih(String(it.index ?? ''), 12);
    return { id: `${txh.toLowerCase()}:int:${idx}:${dari}:${ke}`, tx: txh.toLowerCase(), waktu, dari, ke, aset: this.native(), jumlah: v, jenis: 'internal' };
  }
}
