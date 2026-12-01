# RiskScan

Pemeriksa risiko AML (anti pencucian uang) untuk wallet kripto di Ethereum, Optimism, Arbitrum, Base dan Solana. Masukkan satu alamat wallet, lalu RiskScan menelusuri riwayat transaksinya sampai dua lompatan. Hasilnya berupa skor risiko, daftar temuan beserta bukti transaksinya, dan graf alur dana.

Demo: [riskscan.kadaferhidup.my.id](https://riskscan.kadaferhidup.my.id). Tekan **Contoh: wallet berisiko** untuk mencoba tanpa jaringan.

## Kenapa ada

Bursa kripto, kustodian dan bank yang melayani aset kripto wajib menyaring dana yang masuk. Pertanyaan yang diajukan tim AML setiap hari kurang lebih sama:

- Apakah wallet ini atau pihak yang bertransaksi dengannya masuk daftar sanksi?
- Apakah dananya berasal dari mixer atau hasil peretasan, langsung maupun lewat perantara?
- Apakah polanya mirip pencucian uang?

RiskScan menjawab tiga pertanyaan itu dari data publik blockchain, dan setiap jawabannya disertai alasan yang bisa dicek ulang.

## Yang diperiksa

| Aturan | Poin | Artinya |
|---|---|---|
| Target di daftar sanksi OFAC | 100 | Skor langsung 100, apa pun temuan lainnya |
| Transaksi langsung dengan alamat bersanksi | 60 masuk / 70 keluar | Mengirim ke alamat bersanksi adalah tindakan pemilik wallet, jadi bobotnya lebih berat |
| Transaksi langsung dengan mixer | 50 masuk / 45 keluar | Kontrak Tornado Cash, atau tag dan nama kontrak terverifikasi di explorer |
| Transaksi langsung dengan peretas | 55 masuk / 15 keluar | Mengirim ke peretas sering berarti korban (misalnya tebusan), jadi bobotnya kecil |
| Transaksi langsung dengan penipu atau alamat yang dibekukan | 10–35 | Dari tag explorer (`is_scam`, tag phishing, blocklist) |
| Paparan lewat perantara (2 lompatan) | 3–25 | Hanya dihitung kalau urutan waktunya masuk akal: dana tiba di perantara sebelum perantara mengirim ke target |
| Wallet baru langsung menampung dana besar | 15 | Umur di bawah 7 hari dan menerima dana di atas ambang. Hanya berlaku kalau seluruh riwayatnya terbaca |
| Dana masuk langsung diteruskan | 15 | Minimal 90% dana masuk keluar lagi dengan rata-rata waktu tahan di bawah 24 jam, dihitung FIFO (ciri tahap layering) |
| Pecahan seragam | 15 | Minimal 6 transfer dengan selisih jumlah ≤3% dalam 48 jam (structuring atau smurfing) |
| Sebaran cepat | 8 | 25 alamat berbeda atau lebih dalam 24 jam |
| Kiriman debu dari alamat berisiko | 3 | Siapa pun bisa mengirim debu ke wallet mana pun, jadi ini hanya dicatat |

Total poin dibatasi 99 kecuali target sendiri bersanksi. Tingkat risiko: Rendah (< 20), Sedang (20–49), Tinggi (50–79), Kritis (≥ 80).

## Aturan yang dipegang

- **Arah dan waktu dihitung.** Menerima debu dari alamat bersanksi tidak disamakan dengan mengirim ke sana. Untuk paparan lewat perantara, dana yang tiba di perantara sesudah ia mengirim ke target tidak dihitung.
- **Jumlah tidak pernah floating point.** Semua jumlah disimpan sebagai `BigInt` dalam satuan terkecil (wei, lamport).
- **Stablecoin dikenali dari alamat kontraknya, bukan dari namanya.** Token palsu bernama "USDT" tetap tampil di graf, tetapi tidak dipakai untuk aturan yang berbasis jumlah.
- **Alamat yang salah ketik ditolak.** Checksum EIP-55 dicek dengan Keccak-256 yang ditulis sendiri dan dites terhadap vektor resmi. Alamat Solana harus mewakili tepat 32 byte.
- **Cakupan data selalu dilaporkan.** "Tidak ada temuan" hanya berlaku untuk transaksi yang benar-benar dibaca. Wallet yang sangat aktif hanya dibaca transaksi terbarunya, dan halaman menyebutkannya.

## Sumber data

| Jaringan | Sumber | Kunci API |
|---|---|---|
| Ethereum | `eth.blockscout.com` (REST API v2) | Tidak perlu |
| Optimism | `explorer.optimism.io` (Blockscout) | Tidak perlu |
| Arbitrum One | `api.blockscout.com/42161` | Kunci Blockscout gratis dari dev.blockscout.com |
| Base | `api.blockscout.com/8453` | Kunci Blockscout, paket berbayar |
| Solana | RPC publik PublicNode (`solana-rpc.publicnode.com`). RPC resmi Solana menolak permintaan dari browser | Tidak perlu |

Daftar sanksi berasal dari daftar SDN OFAC, yang diekstrak oleh [0xB10C/ofac-sanctioned-digital-currency-addresses](https://github.com/0xB10C/ofac-sanctioned-digital-currency-addresses). Workflow `sanksi.yml` mengambilnya ulang setiap Senin. Kalau daftar baru jauh lebih pendek dari yang lama, pembaruan dihentikan, supaya sumber yang rusak tidak mengosongkan daftar sanksi.

## Keamanan

- **Tidak ada server.** Browser membaca data langsung dari API publik. Tidak ada akun, tidak ada basis data, dan tidak ada yang disimpan.
- **Koneksi keluar dikunci dua lapis.** `connect-src` di CSP hanya mengizinkan empat host API di atas, dan `http.js` menolak host lain sebelum `fetch` dipanggil. Tes memastikan keduanya selalu sama.
- **Setiap permintaan dibatasi.** Permintaan dikirim tanpa cookie dan tanpa referrer, dengan batas waktu 20 detik dan batas ukuran respons 6 MB. Redirect tidak diikuti. Satu pemeriksaan maksimal 140 permintaan (120 di Solana), dan kalau API membatasi laju (HTTP 429) permintaan dicoba ulang dengan jeda.
- **Data API dianggap tidak tepercaya.** Setiap alamat, hash, angka dan waktu divalidasi, dan entri yang rusak dibuang, bukan ditebak. Nama token dibersihkan dari karakter kontrol dan karakter pembalik arah teks. Semua teks ditampilkan dengan `textContent`; CI menolak `innerHTML`, `eval` dan sejenisnya.
- **Kunci API tidak pernah disimpan permanen.** Kunci hanya ada di `sessionStorage` tab, hanya dikirim ke `api.blockscout.com`, dan tidak ikut ke laporan maupun tautan.
- **CSV aman dibuka di Excel.** Sel yang diawali `=`, `+`, `-` atau `@` diberi apostrof.

## Menjalankan dan menguji

```bash
npm test                          # 35 tes (Node 22, tanpa install)
python3 -m http.server -d docs    # buka http://localhost:8000
```

Memperbarui daftar sanksi secara manual:

```bash
git clone --depth 1 -b lists https://github.com/0xB10C/ofac-sanctioned-digital-currency-addresses /tmp/ofac
node tools/perbarui-sanksi.mjs /tmp/ofac
```

## Struktur

```
docs/
  index.html            halaman (CSP ketat)
  js/core/              mesin tanpa DOM dan tanpa jaringan
    alamat.js           validasi alamat EVM (EIP-55) dan Solana (base58)
    keccak.js           Keccak-256
    jaringan.js         jaringan, stablecoin, ambang, daftar host
    label.js            sanksi, mixer, tag explorer
    sanksi-data.js      daftar OFAC (dibuat otomatis)
    lacak.js            penelusuran 2 lompatan
    aturan.js           aturan dan skor
    nilai.js            jumlah BigInt
  js/net/               http.js (satu-satunya pintu jaringan), evm.js (Blockscout), solana.js (RPC)
  js/app.js, grafik.js, laporan.js, contoh.js
test/                   tes mesin, penyedia data dan keamanan
tools/perbarui-sanksi.mjs
```

## Batasan

- Hasilnya indikasi risiko, bukan putusan hukum. Label dari explorer bisa salah atau terlambat.
- Penelusuran dibatasi: hanya transaksi terbaru, dan hanya 10 pihak lawan (8 di Solana) yang riwayatnya ikut dibaca. Lompatan yang lebih jauh tidak diperiksa.
- Belum ada daftar label untuk bursa, bridge atau mixer di Solana. Di Solana, yang dicek baru daftar sanksi dan pola transaksi.
- Jembatan lintas jaringan (bridge) tidak diikuti ke jaringan lain.

## Proyek lain

[MiniBank](https://github.com/KADAFERHIDUP/minibank) · [fraud-guard](https://github.com/KADAFERHIDUP/fraud-guard) · [kredit-core](https://github.com/KADAFERHIDUP/kredit-core) · [snap-sim](https://github.com/KADAFERHIDUP/snap-sim) · [qris-sim](https://github.com/KADAFERHIDUP/qris-sim) · [rekon](https://github.com/KADAFERHIDUP/rekon)

## Lisensi

MIT. Dibuat oleh Ahmad Umraithi, Teknik Informatika Universitas Malikussaleh.
