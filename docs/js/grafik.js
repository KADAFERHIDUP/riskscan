// Graf alur dana dalam SVG, disusun per kolom supaya mudah dibaca:
//   [asal lompatan 2] → [pengirim] → (wallet) → [penerima] → [tujuan lompatan 2]
// Semua teks dari data dimasukkan sebagai textContent; tidak ada HTML dari data.
import { shortAddr } from './core/alamat.js';
import { KATEGORI } from './core/label.js';

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, ...kids) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) n.setAttribute(k, String(v));
  for (const c of kids) n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return n;
};
const MAKS_PER_KOLOM = 12;
const W = 1000;
const X = { '-2': 70, '-1': 290, 0: 500, 1: 710, 2: 930 };
const JUDUL = { '-2': 'Asal (2 lompatan)', '-1': 'Mengirim ke wallet', 0: 'Wallet', 1: 'Menerima dari wallet', 2: 'Tujuan (2 lompatan)' };

const warnaLabel = (label) => (label?.length ? `var(--kat-${label[0].kat})` : null);

/**
 * @param {HTMLElement} wadah
 * @param {{kasus:object, hasil:object, onPilih:(baris:object|null)=>void}} o
 */
export function gambarGraf(wadah, { kasus, hasil, onPilih }) {
  wadah.replaceChildren();
  const T = kasus.target;
  const baris = new Map(hasil.pihak.map((p) => [p.key, p]));
  const kolom = { '-2': [], '-1': [], 0: [], 1: [], 2: [] };

  // Tentukan kolom tiap pihak langsung dari arah dominannya.
  for (const p of hasil.pihak) {
    if (p.hop !== 1) continue;
    let nIn = 0;
    let nOut = 0;
    for (const t of kasus.transfer) {
      if (t.ke === T && t.dari === p.key) nIn++;
      else if (t.dari === T && t.ke === p.key) nOut++;
    }
    p._kol = nIn >= nOut ? -1 : 1;
    p._n = nIn + nOut;
    kolom[p._kol].push(p);
  }
  // Pihak lompatan 2: di sisi perantara yang dilewatinya.
  for (const p of hasil.pihak) {
    if (p.hop !== 2) continue;
    const sisi = p.lewat.map((k) => baris.get(k)?._kol).find((v) => v !== undefined) ?? -1;
    p._kol = sisi * 2;
    p._n = p.jumlahTx;
    kolom[p._kol].push(p);
  }
  const lebih = {};
  for (const k of Object.keys(kolom)) {
    kolom[k].sort((a, b) => (b.label.length - a.label.length) || (b._n - a._n));
    if (kolom[k].length > MAKS_PER_KOLOM) { lebih[k] = kolom[k].length - MAKS_PER_KOLOM; kolom[k] = kolom[k].slice(0, MAKS_PER_KOLOM); }
  }
  const terbanyak = Math.max(1, ...Object.values(kolom).map((c) => c.length));
  const H = Math.max(300, terbanyak * 52 + 90);
  const posisi = new Map();
  posisi.set(T, { x: X[0], y: H / 2 + 10 });
  for (const [k, list] of Object.entries(kolom)) {
    const step = (H - 90) / Math.max(1, list.length);
    list.forEach((p, i) => posisi.set(p.key, { x: X[k], y: 60 + step * (i + 0.5) }));
  }

  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Graf alur dana: ${hasil.pihak.length} pihak lawan` });
  for (const k of Object.keys(X)) {
    if (k !== '0' && !kolom[k].length) continue;
    root.append(svg('text', { class: 'kolom', x: X[k], y: 26, 'text-anchor': 'middle' }, JUDUL[k]));
  }

  // Tepi
  const gTepi = svg('g');
  const tebal = (n) => Math.min(9, 1.5 + Math.log2(1 + n) * 1.6);
  const garis = (a, b, n, risiko) => {
    const pa = posisi.get(a);
    const pb = posisi.get(b);
    if (!pa || !pb) return;
    const mx = (pa.x + pb.x) / 2;
    const p = svg('path', { class: `tepi${risiko ? ' risiko' : ''}`, d: `M${pa.x} ${pa.y} C${mx} ${pa.y} ${mx} ${pb.y} ${pb.x} ${pb.y}`, 'stroke-width': tebal(n).toFixed(1) });
    if (risiko) p.style.setProperty('--c', risiko);
    gTepi.append(p);
  };
  for (const k of ['-1', '1']) {
    for (const p of kolom[k]) garis(k === '-1' ? p.key : T, k === '-1' ? T : p.key, p._n, warnaLabel(p.label));
  }
  for (const k of ['-2', '2']) {
    for (const p of kolom[k]) for (const via of p.lewat) if (posisi.has(via)) garis(k === '-2' ? p.key : via, k === '-2' ? via : p.key, p._n, warnaLabel(p.label));
  }
  root.append(gTepi);

  // Titik
  const gTitik = svg('g');
  const semua = [{ key: T, target: true }, ...Object.values(kolom).flat()];
  let aktif = null;
  for (const p of semua) {
    const pos = posisi.get(p.key);
    if (!pos) continue;
    const s = kasus.simpul.get(p.key);
    const label = p.target ? (s?.label || []) : p.label;
    const r = p.target ? 30 : 11 + Math.min(9, (p._n || 1) * 1.2);
    const nama = s?.info?.name || shortAddr(s?.tampil || p.key);
    const g = svg('g', { class: 'titik', tabindex: 0, role: 'button', transform: `translate(${pos.x} ${pos.y})`, 'aria-label': `${p.target ? 'Wallet yang diperiksa' : 'Pihak lawan'} ${s?.tampil || p.key}${label.length ? `, ${label.map((l) => KATEGORI[l.kat].nama).join(', ')}` : ''}` });
    const c = svg('circle', { r });
    c.style.fill = p.target ? 'var(--ink)' : (warnaLabel(label) || '#ffffff');
    g.append(c);
    if (p.target) {
      const inner = svg('circle', { r: 19 });
      inner.style.fill = `var(--k-${hasil.tingkat.id})`;
      inner.style.stroke = 'none';
      g.append(inner);
    }
    const teks = svg('text', { y: r + 15, 'text-anchor': 'middle' }, nama.length > 22 ? `${nama.slice(0, 21)}…` : nama);
    g.append(teks);
    const pilih = () => {
      aktif?.classList.remove('aktif');
      g.classList.add('aktif');
      aktif = g;
      onPilih(p.target ? { key: T, target: true } : baris.get(p.key));
    };
    g.addEventListener('click', pilih);
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pilih(); } });
    gTitik.append(g);
  }
  root.append(gTitik);
  for (const [k, n] of Object.entries(lebih)) {
    root.append(svg('text', { class: 'kolom', x: X[k], y: H - 12, 'text-anchor': 'middle' }, `+${n} lainnya di tabel`));
  }
  wadah.append(root);
}
