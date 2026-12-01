// Penelusuran alur dana: ambil riwayat target, lalu (kalau kedalaman 2) riwayat beberapa pihak lawan terpenting,
// dan susun semuanya menjadi satu "kasus" untuk dinilai oleh aturan.js.
//
// Penyedia (provider) cukup punya: info(addr), jumlahTx(addr), transfer(addr, opsi), dan opsional peta `dilihat`
// (info alamat yang ikut terbawa di respons, misalnya tag explorer pada pihak lawan).
import { labelDaftar, labelExplorer, gabungLabel } from './label.js';

export const BATAS = Object.freeze({
  evm: { halamanTarget: 3, halamanPerantara: 1, perantara: 10, maksPermintaan: 140 },
  solana: { txTarget: 40, txPerantara: 10, perantara: 6, maksPermintaan: 120 },
});

/**
 * @param {{jaringan:object, target:string, tampil:string, kedalaman:1|2, penyedia:object, onProgres?:Function, dibuat?:number}} o
 */
export async function lacak({ jaringan, target, tampil, kedalaman = 2, penyedia, onProgres = () => {}, dibuat = Date.now() }) {
  const B = BATAS[jaringan.kind];
  const simpul = new Map();
  const transfer = new Map();
  const catatan = [];

  const pastikan = (key, hop, tampilan) => {
    let s = simpul.get(key);
    if (!s) {
      s = { key, tampil: tampilan || key, hop, info: null, label: labelDaftar(jaringan.kind, key), diambil: false, cakupan: null };
      simpul.set(key, s);
    } else if (hop < s.hop) s.hop = hop;
    return s;
  };
  const serap = (list, hop) => {
    for (const t of list) {
      if (!transfer.has(t.id)) transfer.set(t.id, t);
      pastikan(t.dari, hop);
      pastikan(t.ke, hop);
    }
  };
  const perkayaDariDilihat = () => {
    for (const [key, d] of penyedia.dilihat || []) {
      const s = simpul.get(key);
      if (!s) continue;
      if (!s.info) s.info = d.info;
      if (d.tampil) s.tampil = d.tampil;
      s.label = gabungLabel(s.label, labelExplorer(d.info));
    }
  };

  // ---------------------------------------------------------------- target
  onProgres({ tahap: 'target', pesan: 'Membaca info alamat' });
  const t = pastikan(target, 0, tampil);
  const info = await penyedia.info(target);
  t.info = info.info;
  t.label = gabungLabel(t.label, labelExplorer(info.info));
  if (!info.ada) catatan.push('Alamat ini belum pernah tercatat di jaringan yang dipilih. Periksa lagi jaringannya.');

  onProgres({ tahap: 'target', pesan: 'Mengambil riwayat transaksi' });
  const opsiTarget = jaringan.kind === 'evm' ? { halaman: B.halamanTarget } : { jumlah: B.txTarget };
  const r = await penyedia.transfer(target, opsiTarget);
  serap(r.transfer, 1);
  catatan.push(...(r.catatan || []));
  t.diambil = true;
  let total = null;
  if (!r.lengkap) { try { total = await penyedia.jumlahTx(target); } catch { total = null; } }
  t.cakupan = { lengkap: r.lengkap, diambil: r.dibaca ?? new Set(r.transfer.map((x) => x.tx)).size, total };
  if (!r.lengkap) catatan.push('Riwayat target tidak dibaca seluruhnya; hanya transaksi terbaru yang diperiksa.');
  perkayaDariDilihat();

  // ---------------------------------------------------------------- perantara (lompatan ke-2)
  if (kedalaman >= 2) {
    const skorPihak = new Map();
    for (const x of transfer.values()) {
      if (x.dari !== target && x.ke !== target) continue;
      const lawan = x.dari === target ? x.ke : x.dari;
      if (lawan === target) continue;
      const s = skorPihak.get(lawan) || { n: 0, nilai: 0n };
      s.n++;
      if (x.aset.nilai === 'native') s.nilai += x.jumlah;
      skorPihak.set(lawan, s);
    }
    const kandidat = [...skorPihak.entries()]
      .filter(([k]) => { const s = simpul.get(k); return s && !s.label.length && !s.info?.isContract; })
      .sort((a, b) => b[1].n - a[1].n || (b[1].nilai > a[1].nilai ? 1 : b[1].nilai < a[1].nilai ? -1 : 0))
      .slice(0, B.perantara)
      .map(([k]) => k);
    const opsi = jaringan.kind === 'evm' ? { halaman: B.halamanPerantara } : { jumlah: B.txPerantara };
    for (let i = 0; i < kandidat.length; i++) {
      const k = kandidat[i];
      onProgres({ tahap: 'perantara', pesan: `Menelusuri pihak lawan ${i + 1} dari ${kandidat.length}`, i: i + 1, n: kandidat.length });
      try {
        const rr = await penyedia.transfer(k, opsi);
        serap(rr.transfer, 2);
        catatan.push(...(rr.catatan || []));
        const s = simpul.get(k);
        s.diambil = true;
        s.cakupan = { lengkap: rr.lengkap, diambil: rr.transfer.length, total: null };
      } catch (e) {
        if (e?.name === 'BatalError' || e?.constructor?.name === 'BatalError') throw e;
        catatan.push(`Riwayat ${k.slice(0, 10)}… gagal diambil: ${e.message}`);
        if (/Batas jumlah permintaan/.test(e.message)) break;
      }
    }
    perkayaDariDilihat();
  }

  return { jaringan, target, simpul, transfer: [...transfer.values()].sort((a, b) => a.waktu - b.waktu), catatan, dibuat, kedalaman };
}
