// Penyedia data Solana lewat JSON-RPC publik. Transfer diambil dari instruksi yang sudah diurai node (jsonParsed):
// transfer SOL dari System Program dan transfer token SPL. Akun token dipetakan ke pemiliknya, supaya graf
// menunjukkan wallet, bukan akun token.
import { cleanSolana } from '../core/alamat.js';
import { bigIntDari } from '../core/nilai.js';
import { JaringanError, BatalError } from './http.js';

const SIG = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
const TOKEN_PROGRAMS = new Set(['spl-token', 'spl-token-2022']);
const bersih = (s, max = 12) => (typeof s === 'string' ? s.replace(/[^\x20-\x7e]/g, '').trim().slice(0, max) : '');

export class PenyediaSolana {
  constructor(j, klien) {
    this.j = j;
    this.k = klien;
    this.ep = 0;
    this.id = 1;
    this.batchOk = true;
  }

  async panggil(body) {
    let galat;
    for (let n = 0; n < this.j.rpc.length; n++) {
      const url = this.j.rpc[(this.ep + n) % this.j.rpc.length];
      try {
        const r = await this.k.json(url, { method: 'POST', body });
        this.ep = (this.ep + n) % this.j.rpc.length;
        return r;
      } catch (e) {
        if (e instanceof BatalError || this.k.habis) throw e;
        galat = e;
      }
    }
    throw galat || new JaringanError('Semua RPC Solana gagal dihubungi');
  }

  async rpc(method, params) {
    const r = await this.panggil({ jsonrpc: '2.0', id: this.id++, method, params });
    if (r?.error) throw new JaringanError(`RPC Solana: ${bersih(r.error.message, 120) || 'galat'}`);
    return r?.result;
  }

  /** Beberapa panggilan sekaligus; kalau RPC menolak batch, jatuh ke panggilan satu per satu. */
  async rpcBanyak(calls) {
    if (this.batchOk && calls.length > 1) {
      const body = calls.map(([method, params]) => ({ jsonrpc: '2.0', id: this.id++, method, params }));
      try {
        const r = await this.panggil(body);
        if (Array.isArray(r)) {
          const byId = new Map(r.map((x) => [x?.id, x]));
          return body.map((b) => (byId.get(b.id)?.error ? null : byId.get(b.id)?.result ?? null));
        }
      } catch (e) {
        if (e instanceof BatalError || this.k.habis) throw e;
      }
      this.batchOk = false;
    }
    const out = [];
    for (const [m, p] of calls) {
      try { out.push(await this.rpc(m, p)); } catch (e) { if (e instanceof BatalError || this.k.habis) throw e; out.push(null); }
    }
    return out;
  }

  async info(addr) {
    const r = await this.rpc('getAccountInfo', [addr, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }]);
    const v = r?.value;
    if (!v) return { ada: false, info: { isContract: false, name: null, verified: false, isScam: false, tags: [] } };
    return { ada: true, info: { isContract: v.executable === true, name: null, verified: false, isScam: false, tags: [], saldo: bigIntDari(v.lamports) } };
  }

  async jumlahTx() { return null; }

  native() { return { key: 'native', symbol: 'SOL', decimals: 9, nilai: 'native' }; }

  aset(mint, decimals) {
    const s = this.j.stable[mint];
    if (s) return { key: mint, symbol: s.symbol, decimals: s.decimals, nilai: 'stable' };
    const d = Number.isInteger(decimals) && decimals >= 0 && decimals <= 36 ? decimals : 0;
    return { key: mint, symbol: `${mint.slice(0, 4)}…`, decimals: d, nilai: null };
  }

  async transfer(addr, { jumlah = 40 } = {}) {
    const sigs = await this.rpc('getSignaturesForAddress', [addr, { limit: jumlah, commitment: 'finalized' }]);
    const list = (Array.isArray(sigs) ? sigs : []).filter((s) => s && SIG.test(s.signature || '') && s.err == null);
    const out = [];
    for (let i = 0; i < list.length && !this.k.habis; i += 10) {
      const part = list.slice(i, i + 10);
      const res = await this.rpcBanyak(part.map((s) => ['getTransaction', [s.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'finalized' }]]));
      res.forEach((tx, k) => { if (tx) out.push(...this.urai(part[k].signature, tx)); });
    }
    return { transfer: out, lengkap: (Array.isArray(sigs) ? sigs.length : 0) < jumlah };
  }

  /** Uraikan satu transaksi jsonParsed menjadi daftar transfer. Diekspor lewat kelas supaya bisa dites tanpa jaringan. */
  urai(sig, tx) {
    if (!tx || typeof tx !== 'object' || tx.meta?.err) return [];
    const waktu = Number.isSafeInteger(tx.blockTime) ? tx.blockTime * 1000 : null;
    if (waktu === null || waktu < 1.4e12 || waktu > Date.now() + 3600e3) return [];
    const keys = (tx.transaction?.message?.accountKeys || []).map((k) => (typeof k === 'string' ? k : k?.pubkey));
    const akunToken = new Map();
    for (const b of [...(tx.meta?.preTokenBalances || []), ...(tx.meta?.postTokenBalances || [])]) {
      const pk = keys[b?.accountIndex];
      const owner = cleanSolana(b?.owner);
      const mint = cleanSolana(b?.mint);
      if (pk && owner && mint) akunToken.set(pk, { owner, mint, decimals: Number(b.uiTokenAmount?.decimals) });
    }
    const ins = [...(tx.transaction?.message?.instructions || [])];
    for (const g of tx.meta?.innerInstructions || []) ins.push(...(g?.instructions || []));
    const out = [];
    let n = 0;
    for (const x of ins) {
      const p = x?.parsed;
      if (!p || typeof p !== 'object' || !p.info) continue;
      const info = p.info;
      if (x.program === 'system' && (p.type === 'transfer' || p.type === 'transferWithSeed')) {
        const dari = cleanSolana(info.source);
        const ke = cleanSolana(info.destination);
        const v = bigIntDari(info.lamports);
        if (dari && ke && v !== null && v > 0n) out.push({ id: `${sig}:${n++}`, tx: sig, waktu, dari, ke, aset: this.native(), jumlah: v, jenis: 'native' });
      } else if (TOKEN_PROGRAMS.has(x.program) && (p.type === 'transfer' || p.type === 'transferChecked')) {
        const src = akunToken.get(info.source);
        const dst = akunToken.get(info.destination);
        const mint = cleanSolana(info.mint) || src?.mint || dst?.mint;
        const dari = src?.owner || cleanSolana(info.authority) || cleanSolana(info.multisigAuthority);
        const ke = dst?.owner;
        const v = bigIntDari(info.tokenAmount?.amount ?? info.amount);
        const dec = Number(info.tokenAmount?.decimals ?? src?.decimals ?? dst?.decimals);
        if (dari && ke && mint && v !== null && v > 0n) out.push({ id: `${sig}:${n++}`, tx: sig, waktu, dari, ke, aset: this.aset(mint, dec), jumlah: v, jenis: 'token' });
      }
    }
    return out;
  }
}
