// Mesin penilaian risiko. Fungsi murni: data kasus masuk, skor dan temuan keluar. Tidak ada jaringan, tidak ada DOM,
// jadi hasilnya bisa diulang dan dites persis.
//
// Prinsip:
//  - Arah aliran dana penting. Mengirim ke alamat bersanksi adalah tindakan pemilik wallet; menerima debu dari alamat
//    bersanksi bisa dilakukan siapa saja ke siapa saja (dusting), jadi bobotnya kecil.
//  - Paparan tidak langsung (2 lompatan) hanya dihitung kalau urutan waktunya masuk akal: dana harus tiba di perantara
//    sebelum perantara mengirim ke target, bukan sesudahnya.
//  - Setiap temuan membawa bukti (hash transaksi) dan penjelasan dalam bahasa biasa. Skor tanpa alasan tidak berguna
//    untuk analis.
//  - Cakupan data selalu dilaporkan. "Tidak ditemukan" berarti tidak ditemukan pada transaksi yang diperiksa.
import { KATEGORI } from './label.js';
import { satuanKe, formatJumlah, rasio } from './nilai.js';

const JAM = 3600 * 1000;
const HARI = 24 * JAM;

export const TINGKAT = Object.freeze([
  { id: 'KRITIS', nama: 'Kritis', min: 80 },
  { id: 'TINGGI', nama: 'Tinggi', min: 50 },
  { id: 'SEDANG', nama: 'Sedang', min: 20 },
  { id: 'RENDAH', nama: 'Rendah', min: 0 },
]);
export const tingkatDari = (skor) => TINGKAT.find((t) => skor >= t.min);
const keparahan = (poin) => (poin >= 60 ? 'kritis' : poin >= 35 ? 'tinggi' : poin >= 12 ? 'sedang' : 'rendah');

// Poin untuk paparan [masuk, keluar] per kategori.
const POIN_LANGSUNG = {
  SANKSI: [60, 70], MIXER: [50, 45], EKSPLOIT: [55, 15], PENIPUAN: [35, 10], BLOKIR: [35, 30],
};
const POIN_TIDAK_LANGSUNG = {
  SANKSI: [25, 20], MIXER: [18, 12], EKSPLOIT: [18, 5], PENIPUAN: [8, 3], BLOKIR: [10, 8],
};
const POIN_LABEL_TARGET = { SANKSI: 80, EKSPLOIT: 70, MIXER: 60, PENIPUAN: 60, BLOKIR: 50 };
const FRASA = { SANKSI: 'alamat bersanksi', MIXER: 'mixer', EKSPLOIT: 'alamat peretas', PENIPUAN: 'alamat penipuan', BLOKIR: 'alamat yang dibekukan' };
const ARTI_KELUAR = {
  SANKSI: 'Wallet ini mengirim dana ke alamat yang masuk daftar sanksi.',
  MIXER: 'Wallet ini menyetor ke mixer, layanan yang memutus jejak asal dana.',
  EKSPLOIT: 'Wallet ini mengirim ke alamat peretas. Bisa jadi korban (misalnya tebusan), perlu dicek manual.',
  PENIPUAN: 'Wallet ini mengirim ke alamat penipuan. Biasanya ini tanda korban, bukan pelaku.',
  BLOKIR: 'Wallet ini mengirim ke alamat yang dibekukan penerbit token.',
};
const ARTI_MASUK = {
  SANKSI: 'Wallet ini menerima dana langsung dari alamat yang masuk daftar sanksi.',
  MIXER: 'Wallet ini menerima penarikan dari mixer, jadi asal dananya sengaja dikaburkan.',
  EKSPLOIT: 'Wallet ini menerima dana dari alamat peretas. Ini pola umum pencucian hasil peretasan.',
  PENIPUAN: 'Wallet ini menerima dana dari alamat penipuan.',
  BLOKIR: 'Wallet ini menerima dana dari alamat yang dibekukan penerbit token.',
};

export const BATAS_PERILAKU = Object.freeze({
  umurBaruHari: 7,
  maksTxDompetBaru: 50,
  rasioDiteruskan: 0.9,
  jamDiteruskan: 24,
  jendelaPecahanJam: 48,
  minPecahan: 6,
  toleransiPecahan: 1.03,
  jendelaSebaranJam: 24,
  minSebaran: 25,
});

/** Siapkan ambang dalam satuan terkecil per aset bernilai. */
function ambangUntuk(j, aset) {
  const jenis = aset.nilai;
  if (!jenis) return null;
  return {
    besar: satuanKe(j.ambang[jenis], aset.decimals),
    debu: satuanKe(j.debu[jenis], aset.decimals),
  };
}

/** Transfer debu: jumlah bernilai di bawah ambang debu, atau token tak dikenal yang dikirim orang lain ke target. */
function isDebu(j, t, target) {
  // Panggilan kontrak tanpa nilai: tindakan pengirim. Kalau yang memanggil orang lain, tidak ada dana yang pindah.
  if (t.jenis === 'call') return t.ke === target && t.dari !== target;
  if (!t.aset.nilai) return t.ke === target && t.dari !== target;
  const a = ambangUntuk(j, t.aset);
  return t.jumlah < a.debu;
}

const fmt = (t) => `${formatJumlah(t.jumlah, t.aset.decimals)} ${t.aset.symbol}`;
const bukti = (t) => ({ tx: t.tx, waktu: t.waktu, dari: t.dari, ke: t.ke, jumlah: t.jenis === 'call' ? 'panggilan kontrak' : fmt(t) });

/**
 * @param {object} kasus lihat lacak.js
 * @returns {{skor:number, tingkat:object, temuan:object[], pihak:object[], statistik:object}}
 */
export function nilai(kasus) {
  const j = kasus.jaringan;
  const T = kasus.target;
  const simpul = kasus.simpul;
  const labelOf = (k) => simpul.get(k)?.label || [];
  // Satu alamat bisa punya beberapa label (misalnya router Tornado Cash: mixer dan diblokir penerbit USDC).
  // Untuk skor, setiap alamat hanya dihitung lewat kategori terberatnya, supaya satu pihak tidak dihitung dua kali.
  const BERAT = (kat) => Math.max(...POIN_LANGSUNG[kat]);
  const katUtama = (k) => {
    const l = labelOf(k);
    return l.length ? l.map((x) => x.kat).sort((a, b) => BERAT(b) - BERAT(a))[0] : null;
  };
  const temuan = [];
  const tambah = (o) => temuan.push({ ...o, keparahan: keparahan(o.poin) });

  const milikTarget = kasus.transfer.filter((t) => t.dari === T || t.ke === T);

  // ---------------------------------------------------------------- 1. label pada target sendiri
  const labelTarget = labelOf(T);
  let paksa100 = false;
  for (const l of labelTarget) {
    if (l.kat === 'SANKSI' && l.sumber === 'OFAC SDN') {
      paksa100 = true;
      tambah({ aturan: 'SANKSI_TARGET', judul: 'Alamat ini masuk daftar sanksi OFAC', poin: 100,
        penjelasan: `Alamat ini tercantum di daftar SDN OFAC (${l.ket}). Transaksi dengan alamat ini dilarang bagi pihak yang tunduk pada sanksi AS dan diblokir oleh banyak bursa.`,
        bukti: [], alamat: [T] });
    } else {
      tambah({ aturan: `LABEL_TARGET_${l.kat}`, judul: `Alamat ini ditandai: ${KATEGORI[l.kat].nama}`, poin: POIN_LABEL_TARGET[l.kat],
        penjelasan: `Sumber: ${l.sumber}. ${l.ket}`, bukti: [], alamat: [T] });
    }
  }

  // ---------------------------------------------------------------- 2. rekap pihak lawan langsung
  const pihak = new Map();
  const rek = (k) => {
    if (!pihak.has(k)) pihak.set(k, { key: k, hop: 1, masuk: new Map(), keluar: new Map(), tx: new Set(), pertama: Infinity, terakhir: 0, transfer: [], via: null });
    return pihak.get(k);
  };
  for (const t of milikTarget) {
    if (t.dari === t.ke) continue;
    const lawan = t.dari === T ? t.ke : t.dari;
    const r = rek(lawan);
    const arah = t.dari === T ? r.keluar : r.masuk;
    if (t.jenis !== 'call') arah.set(t.aset.key, (arah.get(t.aset.key) || 0n) + t.jumlah);
    r.tx.add(t.tx);
    r.pertama = Math.min(r.pertama, t.waktu);
    r.terakhir = Math.max(r.terakhir, t.waktu);
    r.transfer.push(t);
  }

  // ---------------------------------------------------------------- 3. paparan langsung
  const debuPasif = [];
  for (const kat of Object.keys(POIN_LANGSUNG)) {
    const masuk = [];
    const keluar = [];
    for (const r of pihak.values()) {
      if (katUtama(r.key) !== kat) continue;
      for (const t of r.transfer) {
        if (t.dari === T) keluar.push(t);
        else if (!isDebu(j, t, T)) masuk.push(t);
        else debuPasif.push({ t, kat });
      }
    }
    if (!masuk.length && !keluar.length) continue;
    const [pm, pk] = POIN_LANGSUNG[kat];
    const poin = Math.max(masuk.length ? pm : 0, keluar.length ? pk : 0) + (masuk.length && keluar.length ? 5 : 0);
    const alamat = [...new Set([...masuk, ...keluar].map((t) => (t.dari === T ? t.ke : t.dari)))];
    const arti = [masuk.length ? ARTI_MASUK[kat] : '', keluar.length ? ARTI_KELUAR[kat] : ''].filter(Boolean).join(' ');
    tambah({ aturan: `${kat}_LANGSUNG`, judul: `Bertransaksi langsung dengan ${FRASA[kat]}`, poin,
      penjelasan: `${arti} ${masuk.length} transaksi masuk, ${keluar.length} transaksi keluar, dengan ${alamat.length} alamat.`,
      bukti: [...masuk, ...keluar].sort((a, b) => a.waktu - b.waktu).slice(0, 20).map(bukti), alamat });
  }
  if (debuPasif.length) {
    const alamat = [...new Set(debuPasif.map(({ t }) => t.dari))];
    tambah({ aturan: 'DEBU_BERISIKO', judul: 'Menerima kiriman debu dari alamat berisiko', poin: 3,
      penjelasan: `${debuPasif.length} kiriman sangat kecil atau token tak dikenal masuk dari alamat berlabel (${[...new Set(debuPasif.map((d) => KATEGORI[d.kat].nama))].join(', ')}). Siapa pun bisa mengirim debu ke wallet mana pun, jadi ini bukan bukti kesalahan pemilik wallet, cukup dicatat.`,
      bukti: debuPasif.slice(0, 10).map(({ t }) => bukti(t)), alamat });
  }

  // ---------------------------------------------------------------- 4. paparan tidak langsung (2 lompatan)
  const tidakLangsung = new Map(); // kat -> {masuk:[], keluar:[]}
  const hop2 = new Map();
  for (const r of pihak.values()) {
    const n = r.key;
    if (!simpul.get(n)?.diambil) continue;
    if (labelOf(n).length) continue; // sudah dihitung sebagai paparan langsung
    const keTarget = r.transfer.filter((t) => t.dari === n && !isDebu(j, t, T));
    const dariTarget = r.transfer.filter((t) => t.dari === T);
    const akhirMasuk = keTarget.length ? Math.max(...keTarget.map((t) => t.waktu)) : -Infinity;
    const awalKeluar = dariTarget.length ? Math.min(...dariTarget.map((t) => t.waktu)) : Infinity;
    for (const t of kasus.transfer) {
      if (t.dari !== n && t.ke !== n) continue;
      const x = t.dari === n ? t.ke : t.dari;
      if (x === T || x === n) continue;
      const kx = katUtama(x);
      if (kx) {
        const slot = tidakLangsung.get(kx) || { masuk: [], keluar: [] };
        let kena = false;
        if (t.ke === n && !isDebu(j, t, n) && t.waktu <= akhirMasuk) { slot.masuk.push({ t, lewat: n, x }); kena = true; }
        if (t.dari === n && t.waktu >= awalKeluar) { slot.keluar.push({ t, lewat: n, x }); kena = true; }
        tidakLangsung.set(kx, slot);
        if (kena) {
          const h = hop2.get(x) || { key: x, hop: 2, lewat: new Set(), masuk: new Map(), keluar: new Map(), tx: new Set(), pertama: Infinity, terakhir: 0, transfer: [] };
          h.lewat.add(n);
          h.tx.add(t.tx);
          h.pertama = Math.min(h.pertama, t.waktu);
          h.terakhir = Math.max(h.terakhir, t.waktu);
          hop2.set(x, h);
        }
      }
    }
  }
  for (const [kat, { masuk, keluar }] of tidakLangsung) {
    if (!masuk.length && !keluar.length) continue;
    const [pm, pk] = POIN_TIDAK_LANGSUNG[kat];
    const poin = Math.max(masuk.length ? pm : 0, keluar.length ? pk : 0);
    const perantara = [...new Set([...masuk, ...keluar].map((m) => m.lewat))];
    const asal = [...new Set([...masuk, ...keluar].map((m) => m.x))];
    const kalimat = [
      masuk.length ? `dana dari ${FRASA[kat]} masuk ke ${new Set(masuk.map((m) => m.lewat)).size} perantara yang kemudian mengirim ke wallet ini` : '',
      keluar.length ? `wallet ini mengirim ke ${new Set(keluar.map((m) => m.lewat)).size} perantara yang kemudian mengirim ke ${FRASA[kat]}` : '',
    ].filter(Boolean).join('; ');
    tambah({ aturan: `${kat}_2_LOMPATAN`, judul: `Terhubung lewat perantara dengan ${FRASA[kat]}`, poin,
      penjelasan: `Dua lompatan: ${kalimat}. Urutan waktunya sudah dicek. Paparan tidak langsung lebih lemah dari paparan langsung, tapi pola perantara seperti ini sering dipakai untuk menyamarkan asal dana.`,
      bukti: [...masuk, ...keluar].map((m) => m.t).sort((a, b) => a.waktu - b.waktu).slice(0, 20).map(bukti),
      alamat: [...perantara, ...asal] });
  }

  // ---------------------------------------------------------------- 5. perilaku (hanya aset bernilai, tanpa panggilan kontrak)
  const bernilai = milikTarget.filter((t) => t.aset.nilai && t.jenis !== 'call' && t.dari !== t.ke);
  const perAset = new Map();
  for (const t of bernilai) {
    if (!perAset.has(t.aset.key)) perAset.set(t.aset.key, { aset: t.aset, masuk: [], keluar: [] });
    perAset.get(t.aset.key)[t.dari === T ? 'keluar' : 'masuk'].push(t);
  }
  const infoT = simpul.get(T) || {};
  const B = BATAS_PERILAKU;

  // 5a. dompet baru dengan dana besar
  if (infoT.cakupan?.lengkap && !infoT.info?.isContract && milikTarget.length && milikTarget.length <= B.maksTxDompetBaru) {
    const pertama = Math.min(...milikTarget.map((t) => t.waktu));
    const umur = kasus.dibuat - pertama;
    if (umur >= 0 && umur < B.umurBaruHari * HARI) {
      const besar = [];
      for (const { aset, masuk } of perAset.values()) {
        const tot = masuk.reduce((s, t) => s + t.jumlah, 0n);
        if (tot >= ambangUntuk(j, aset).besar) besar.push(`${formatJumlah(tot, aset.decimals)} ${aset.symbol}`);
      }
      if (besar.length) {
        tambah({ aturan: 'DOMPET_BARU', judul: 'Wallet baru langsung menampung dana besar', poin: 15,
          penjelasan: `Transaksi pertama wallet ini baru ${Math.max(1, Math.round(umur / HARI))} hari lalu, dan sudah menerima ${besar.join(' dan ')}. Wallet sekali pakai seperti ini sering dipakai untuk memindahkan dana hasil kejahatan.`,
          bukti: milikTarget.slice().sort((a, b) => a.waktu - b.waktu).slice(0, 5).map(bukti), alamat: [T] });
      }
    }
  }

  // 5b. dana langsung diteruskan (FIFO: tiap pengiriman keluar memakai dana masuk yang paling lama)
  const diteruskan = [];
  for (const { aset, masuk, keluar } of perAset.values()) {
    const ambang = ambangUntuk(j, aset);
    const totMasuk = masuk.reduce((s, t) => s + t.jumlah, 0n);
    if (totMasuk < ambang.besar / 2n || !keluar.length) continue;
    const ev = [...masuk.map((t) => ({ t, in: true })), ...keluar.map((t) => ({ t, in: false }))]
      .sort((a, b) => a.t.waktu - b.t.waktu || (a.in === b.in ? 0 : a.in ? -1 : 1));
    const lot = [];
    let terpakai = 0n;
    let waktuX = 0n; // jumlah × milidetik, BigInt supaya tidak meluap
    for (const e of ev) {
      if (e.in) { lot.push({ sisa: e.t.jumlah, waktu: e.t.waktu }); continue; }
      let butuh = e.t.jumlah;
      while (butuh > 0n && lot.length) {
        const l = lot[0];
        const ambil = l.sisa < butuh ? l.sisa : butuh;
        l.sisa -= ambil;
        butuh -= ambil;
        terpakai += ambil;
        waktuX += ambil * BigInt(Math.max(0, e.t.waktu - l.waktu));
        if (l.sisa === 0n) lot.shift();
      }
    }
    const r = rasio(terpakai, totMasuk);
    if (terpakai === 0n || r < B.rasioDiteruskan) continue;
    const rataJam = Number(waktuX / terpakai) / JAM;
    if (rataJam >= B.jamDiteruskan) continue;
    diteruskan.push({ teks: `${Math.round(r * 100)}% dari ${formatJumlah(totMasuk, aset.decimals)} ${aset.symbol} yang masuk sudah dikirim keluar lagi, rata-rata ${rataJam < 1 ? `${Math.max(1, Math.round(rataJam * 60))} menit` : `${rataJam.toFixed(1).replace('.', ',')} jam`} setelah diterima`, ev });
  }

  if (diteruskan.length) {
    tambah({ aturan: 'DANA_DITERUSKAN', judul: 'Dana masuk langsung diteruskan keluar', poin: 15,
      penjelasan: `${diteruskan.map((d) => d.teks).join('; ')}. Wallet yang hanya menjadi lintasan seperti ini adalah ciri tahap layering dalam pencucian uang.`,
      bukti: diteruskan.flatMap((d) => d.ev.slice(0, 8)).map((e) => bukti(e.t)), alamat: [T] });
  }

  // 5c. pecahan seragam (structuring / smurfing)
  for (const { aset, masuk, keluar } of perAset.values()) {
    const minimal = ambangUntuk(j, aset).besar / 20n;
    for (const [arah, list] of [['masuk', masuk], ['keluar', keluar]]) {
      const cand = list.filter((t) => t.jumlah >= minimal).sort((a, b) => a.waktu - b.waktu);
      let terbaik = null;
      for (let i = 0; i < cand.length; i++) {
        const win = [];
        for (let k = i; k < cand.length && cand[k].waktu - cand[i].waktu <= B.jendelaPecahanJam * JAM; k++) win.push(cand[k]);
        if (win.length < B.minPecahan) continue;
        const sorted = win.slice().sort((a, b) => (a.jumlah < b.jumlah ? -1 : a.jumlah > b.jumlah ? 1 : 0));
        let lo = 0;
        for (let hi = 0; hi < sorted.length; hi++) {
          while (rasio(sorted[hi].jumlah, sorted[lo].jumlah) > B.toleransiPecahan) lo++;
          const n = hi - lo + 1;
          if (n >= B.minPecahan && (!terbaik || n > terbaik.length)) terbaik = sorted.slice(lo, hi + 1);
        }
      }
      if (!terbaik) continue;
      const lawan = new Set(terbaik.map((t) => (arah === 'masuk' ? t.dari : t.ke)));
      tambah({ aturan: `PECAHAN_${arah.toUpperCase()}`, judul: arah === 'masuk' ? 'Menerima banyak pecahan dengan jumlah hampir sama' : 'Mengirim banyak pecahan dengan jumlah hampir sama', poin: 15,
        penjelasan: `${terbaik.length} transfer ${arah} ${aset.symbol} dalam ${B.jendelaPecahanJam} jam, jumlahnya hampir sama (sekitar ${formatJumlah(terbaik[0].jumlah, aset.decimals, 2)} ${aset.symbol}), ${arah === 'masuk' ? 'dari' : 'ke'} ${lawan.size} alamat. Memecah dana menjadi bagian seragam adalah pola structuring untuk menghindari batas pelaporan atau deteksi.`,
        bukti: terbaik.slice(0, 12).map(bukti), alamat: [...lawan] });
    }
  }

  // 5d. sebaran cepat (fan-in / fan-out)
  for (const arah of ['masuk', 'keluar']) {
    const list = milikTarget.filter((t) => t.jenis !== 'call' && (arah === 'masuk' ? t.ke === T && t.dari !== T : t.dari === T && t.ke !== T) && !isDebu(j, t, T))
      .sort((a, b) => a.waktu - b.waktu);
    let best = null;
    for (let i = 0, k = 0; i < list.length; i++) {
      while (list[i].waktu - list[k].waktu > B.jendelaSebaranJam * JAM) k++;
      const lawan = new Set(list.slice(k, i + 1).map((t) => (arah === 'masuk' ? t.dari : t.ke)));
      if (lawan.size >= B.minSebaran && (!best || lawan.size > best.lawan.size)) best = { lawan, list: list.slice(k, i + 1) };
    }
    if (!best) continue;
    tambah({ aturan: `SEBARAN_${arah.toUpperCase()}`, judul: arah === 'masuk' ? 'Dana masuk dari banyak alamat sekaligus' : 'Dana disebar ke banyak alamat sekaligus', poin: 8,
      penjelasan: `${best.lawan.size} alamat berbeda dalam ${B.jendelaSebaranJam} jam. Pola ini wajar untuk bursa, payroll atau airdrop, tapi pada wallet pribadi bisa berarti pengumpulan atau penyebaran dana hasil kejahatan.`,
      bukti: best.list.slice(0, 12).map(bukti), alamat: [...best.lawan].slice(0, 50) });
  }

  // ---------------------------------------------------------------- skor
  temuan.sort((a, b) => b.poin - a.poin);
  const total = temuan.reduce((s, t) => s + t.poin, 0);
  const skor = paksa100 ? 100 : Math.min(99, total);

  // ---------------------------------------------------------------- tabel pihak
  const baris = [...pihak.values(), ...hop2.values()].map((r) => ({
    key: r.key, hop: r.hop, lewat: r.lewat ? [...r.lewat] : [],
    label: labelOf(r.key), info: simpul.get(r.key)?.info || null,
    masuk: r.masuk, keluar: r.keluar, jumlahTx: r.tx.size,
    pertama: Number.isFinite(r.pertama) ? r.pertama : null, terakhir: r.terakhir || null,
  })).sort((a, b) => (b.label.length - a.label.length) || (a.hop - b.hop) || (b.jumlahTx - a.jumlahTx));

  // ---------------------------------------------------------------- statistik
  const waktu = milikTarget.map((t) => t.waktu);
  const totalAset = [...perAset.values()].map(({ aset, masuk, keluar }) => ({
    aset, masuk: masuk.reduce((s, t) => s + t.jumlah, 0n), keluar: keluar.reduce((s, t) => s + t.jumlah, 0n),
  }));
  const statistik = {
    transferTarget: milikTarget.length,
    transferSemua: kasus.transfer.length,
    alamatDiambil: [...simpul.values()].filter((s) => s.diambil).length,
    pihakLangsung: pihak.size,
    periode: waktu.length ? [Math.min(...waktu), Math.max(...waktu)] : null,
    cakupan: infoT.cakupan || null,
    totalAset,
  };

  return { skor, tingkat: tingkatDari(skor), temuan, pihak: baris, statistik };
}
