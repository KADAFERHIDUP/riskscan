// Ekspor hasil. Tanpa DOM supaya bisa dites di Node; app.js yang membuat file unduhan.
import { KATEGORI, infoSanksi } from './core/label.js';
import { formatJumlah } from './core/nilai.js';

export const VERSI = '1.0.0';

/** Sel CSV yang aman dibuka di Excel/Sheets: sel berawalan = + - @ tab atau CR diberi apostrof. */
export function selCsv(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : '');
const namaLabel = (label) => label.map((l) => `${KATEGORI[l.kat].nama} (${l.sumber})`).join('; ');

/** Laporan JSON lengkap. BigInt ditulis sebagai string satuan terkecil dan sebagai teks yang mudah dibaca. */
export function laporanJson(kasus, hasil) {
  const j = kasus.jaringan;
  const t = kasus.simpul.get(kasus.target);
  const jml = (m) => Object.fromEntries([...m].map(([k, v]) => [k, v.toString()]));
  return JSON.stringify({
    alat: 'RiskScan', versi: VERSI, dibuat: iso(kasus.dibuat),
    jaringan: { id: j.id, nama: j.nama },
    alamat: t?.tampil || kasus.target,
    kedalaman: kasus.kedalaman,
    skor: hasil.skor,
    tingkat: hasil.tingkat.nama,
    labelAlamat: t?.label || [],
    temuan: hasil.temuan.map((x) => ({
      aturan: x.aturan, judul: x.judul, poin: x.poin, keparahan: x.keparahan, penjelasan: x.penjelasan,
      bukti: x.bukti.map((b) => ({ ...b, waktu: iso(b.waktu) })), alamat: x.alamat,
    })),
    pihak: hasil.pihak.map((p) => ({
      alamat: kasus.simpul.get(p.key)?.tampil || p.key, jarak: p.hop, lewat: p.lewat, label: p.label,
      masuk: jml(p.masuk), keluar: jml(p.keluar), jumlahTx: p.jumlahTx, pertama: iso(p.pertama), terakhir: iso(p.terakhir),
    })),
    cakupan: hasil.statistik.cakupan,
    statistik: {
      transferTarget: hasil.statistik.transferTarget,
      transferSemua: hasil.statistik.transferSemua,
      alamatDiambil: hasil.statistik.alamatDiambil,
      periode: hasil.statistik.periode?.map(iso) || null,
      total: hasil.statistik.totalAset.map((a) => ({ aset: a.aset.symbol, kontrak: a.aset.key, masuk: formatJumlah(a.masuk, a.aset.decimals, 18), keluar: formatJumlah(a.keluar, a.aset.decimals, 18) })),
    },
    catatan: kasus.catatan,
    dataSanksi: infoSanksi(),
    peringatan: 'Hasil ini indikasi risiko dari data publik yang terbatas, bukan putusan hukum.',
  }, null, 2);
}

/** CSV semua transfer yang dibaca, dengan label pihak lawan. Pemisah titik koma (Excel Indonesia). */
export function transferCsv(kasus) {
  const T = kasus.target;
  const lbl = (k) => namaLabel(kasus.simpul.get(k)?.label || []);
  const tampil = (k) => kasus.simpul.get(k)?.tampil || k;
  const head = ['waktu_utc', 'hash', 'dari', 'ke', 'arah', 'jumlah', 'aset', 'kontrak_aset', 'jenis', 'label_dari', 'label_ke'];
  const rows = kasus.transfer.map((t) => [
    iso(t.waktu), t.tx, tampil(t.dari), tampil(t.ke),
    t.ke === T ? 'masuk' : t.dari === T ? 'keluar' : 'antar pihak lain',
    t.jenis === 'call' ? '0' : formatJumlah(t.jumlah, t.aset.decimals, 18).replace(/\./g, ''),
    t.aset.symbol, t.aset.key, t.jenis, lbl(t.dari), lbl(t.ke),
  ]);
  return `﻿${[head, ...rows].map((r) => r.map(selCsv).join(';')).join('\r\n')}\r\n`;
}
