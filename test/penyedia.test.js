import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PenyediaEvm, infoDariObjek } from '../docs/js/net/evm.js';
import { PenyediaSolana } from '../docs/js/net/solana.js';
import { Klien, JaringanError, BatalError } from '../docs/js/net/http.js';
import { JARINGAN } from '../docs/js/core/jaringan.js';
import { labelExplorer } from '../docs/js/core/label.js';

const H = (n) => `0x${String(n).padStart(64, 'a')}`;
const A = (n) => `0x${String(n).padStart(40, '0')}`;
const TS = '2026-11-20T09:03:47.000000Z';

// Bentuk mengikuti respons asli /api/v2/addresses/{hash}/transactions di eth.blockscout.com.
const objAlamat = (hash, extra = {}) => ({ ens_domain_name: null, hash, implementations: [], is_contract: false, is_scam: false, is_verified: false, metadata: null, name: null, private_tags: [], proxy_type: null, public_tags: [], reputation: 'ok', watchlist_names: [], ...extra });
const itemTx = (o) => ({ hash: H(1), value: '1000000000000000000', status: 'ok', result: 'success', timestamp: TS, from: objAlamat(A(1)), to: objAlamat(A(2)), ...o });

const evm = () => new PenyediaEvm(JARINGAN.ethereum, new Klien({ fetchFn: () => { throw new Error('tidak boleh fetch'); } }));

test('EVM: transaksi biasa dinormalkan', () => {
  const p = evm();
  const t = p.normalTx(itemTx({}));
  assert.equal(t.dari, A(1));
  assert.equal(t.ke, A(2));
  assert.equal(t.jumlah, 10n ** 18n);
  assert.equal(t.jenis, 'native');
  assert.equal(t.waktu, Date.parse(TS));
  assert.equal(p.normalTx(itemTx({ value: '0' })).jenis, 'call');
});

test('EVM: entri gagal, tertunda atau rusak dibuang', () => {
  const p = evm();
  for (const bad of [
    itemTx({ status: 'error', result: 'execution reverted' }),
    itemTx({ status: null, result: 'pending' }),
    itemTx({ hash: '0x1234' }),
    itemTx({ value: '-5' }),
    itemTx({ value: '1.5' }),
    itemTx({ timestamp: 'kemarin' }),
    itemTx({ timestamp: '2099-01-01T00:00:00Z' }),
    itemTx({ from: objAlamat('<script>') }),
    itemTx({ to: null }),
    null, 'x', 42,
  ]) assert.equal(p.normalTx(bad), null, JSON.stringify(bad)?.slice(0, 60));
});

test('EVM: stablecoin dikenali dari alamat kontrak, bukan dari simbol', () => {
  const p = evm();
  const asli = p.normalToken({ transaction_hash: H(2), log_index: 3, timestamp: TS, from: objAlamat(A(1)), to: objAlamat(A(2)),
    token: { address_hash: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', decimals: '6', type: 'ERC-20' }, total: { value: '2500000', decimals: '6' } });
  assert.equal(asli.aset.nilai, 'stable');
  assert.equal(asli.jumlah, 2500000n);
  const palsu = p.normalToken({ tx_hash: H(3), log_index: 1, timestamp: TS, from: objAlamat(A(1)), to: objAlamat(A(2)),
    token: { address: A(77), symbol: 'USDC‮\u0000PALSUUUUUUUUUUUU', decimals: '6', type: 'ERC-20' }, total: { value: '2500000', decimals: '6' } });
  assert.equal(palsu.aset.nilai, null);
  assert.equal(palsu.aset.symbol, 'USDCPALSUUUU', 'karakter kontrol dan arah teks dibuang, panjang dibatasi');
  const nft = p.normalToken({ transaction_hash: H(4), timestamp: TS, from: objAlamat(A(1)), to: objAlamat(A(2)), token: { address_hash: A(78), type: 'ERC-721' }, total: { token_id: '1' } });
  assert.equal(nft, null);
  const desimalAneh = p.normalToken({ transaction_hash: H(5), timestamp: TS, from: objAlamat(A(1)), to: objAlamat(A(2)), token: { address_hash: A(79), type: 'ERC-20' }, total: { value: '1', decimals: '999' } });
  assert.equal(desimalAneh.aset.decimals, 0);
});

test('EVM: transaksi internal (penarikan dari mixer datang lewat sini)', () => {
  const p = evm();
  const t = p.normalInternal({ transaction_hash: H(6), index: 2, timestamp: TS, success: true, type: 'call', value: '10000000000000000000',
    from: objAlamat('0x910Cbd523D972eb0a6f4cAe4618aD62622b39DbF', { is_contract: true, name: 'TornadoCash_Eth_10', is_verified: true }), to: objAlamat(A(5)) });
  assert.equal(t.jenis, 'internal');
  assert.equal(t.dari, '0x910cbd523d972eb0a6f4cae4618ad62622b39dbf');
  assert.equal(p.normalInternal({ ...t, transaction_hash: H(7), success: false }), null);
  assert.ok(p.dilihat.get('0x910cbd523d972eb0a6f4cae4618ad62622b39dbf').info.verified);
});

test('EVM: tag explorer menjadi label, nama kontrak hanya kalau terverifikasi', () => {
  const tagged = infoDariObjek(objAlamat(A(1), { metadata: { tags: [{ name: 'Tornado.Cash: Router', slug: 'tornado-cash', tagType: 'name' }, 'BLOCKED'] } }));
  assert.deepEqual(labelExplorer(tagged.info).map((l) => l.kat).sort(), ['BLOKIR', 'MIXER']);
  assert.deepEqual(labelExplorer(infoDariObjek(objAlamat(A(2), { is_contract: true, name: 'TornadoClone', is_verified: false })).info), []);
  assert.equal(labelExplorer(infoDariObjek(objAlamat(A(3), { is_scam: true })).info)[0].kat, 'PENIPUAN');
  assert.deepEqual(labelExplorer(infoDariObjek(objAlamat(A(4), { name: 'Uniswap V3: Router', is_verified: true, is_contract: true })).info), []);
});

test('EVM: Arbitrum/Base tanpa kunci ditolak sebelum ada permintaan; kunci tidak sah diabaikan', () => {
  assert.throws(() => new PenyediaEvm(JARINGAN.arbitrum, new Klien()), /kunci API/);
  const p = new PenyediaEvm(JARINGAN.arbitrum, new Klien(), { kunci: 'proapi_abc123XYZ' });
  assert.equal(new URL(p.url('/api/v2/addresses/x')).searchParams.get('apikey'), 'proapi_abc123XYZ');
  const e = new PenyediaEvm(JARINGAN.ethereum, new Klien(), { kunci: 'proapi_abc123XYZ' });
  assert.equal(new URL(e.url('/api/v2/addresses/x')).searchParams.get('apikey'), null, 'kunci tidak dikirim ke host lain');
  const jahat = new PenyediaEvm(JARINGAN.arbitrum, new Klien(), { kunci: 'a&b=c#x' });
  assert.equal(jahat.kunci, null);
});

test('EVM: paginasi mengikuti next_page_params sampai habis atau sampai batas halaman', async () => {
  const urls = [];
  const fetchFn = async (url) => {
    urls.push(url);
    const u = new URL(url);
    const hal = Number(u.searchParams.get('items_count') || 0) / 50;
    const body = u.pathname.endsWith('/transactions')
      ? { items: [itemTx({ hash: H(100 + hal) })], next_page_params: hal < 5 ? { block_number: 100 - hal, index: 1, items_count: (hal + 1) * 50 } : null }
      : { items: [], next_page_params: null };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const p = new PenyediaEvm(JARINGAN.ethereum, new Klien({ fetchFn, maksPermintaan: 50 }));
  const r = await p.transfer(A(1), { halaman: 3 });
  assert.equal(r.transfer.length, 3);
  assert.equal(r.lengkap, false);
  assert.ok(urls.every((u) => u.startsWith('https://eth.blockscout.com/api/v2/addresses/')));
  assert.ok(urls.some((u) => u.includes('block_number=99')));
});

test('Solana: transfer SOL dan token SPL dari transaksi jsonParsed (termasuk instruksi dalam)', () => {
  const W = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'; // dipakai sebagai alamat sembarang yang sah
  const X = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
  const ATA_W = '6wjqWWra8ombzaw6VHrG5xpQ972jCYF6bbHiFCbWmr4U';
  const ATA_X = 'Fc1EwQUZyTEagaDvA1utHXCcZNyG1x2PLt2DfNu1cJdH';
  const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const tx = {
    blockTime: 1764000000,
    meta: {
      err: null,
      preTokenBalances: [{ accountIndex: 2, mint: MINT, owner: W, uiTokenAmount: { decimals: 6 } }, { accountIndex: 3, mint: MINT, owner: X, uiTokenAmount: { decimals: 6 } }],
      postTokenBalances: [],
      innerInstructions: [{ index: 0, instructions: [
        { program: 'spl-token', parsed: { type: 'transferChecked', info: { source: ATA_W, destination: ATA_X, mint: MINT, authority: W, tokenAmount: { amount: '2500000', decimals: 6 } } } },
      ] }],
    },
    transaction: { message: { accountKeys: [{ pubkey: W }, { pubkey: X }, { pubkey: ATA_W }, { pubkey: ATA_X }], instructions: [
      { program: 'system', parsed: { type: 'transfer', info: { source: W, destination: X, lamports: 1500000000 } } },
      { program: 'system', parsed: { type: 'transfer', info: { source: W, destination: X, lamports: -5 } } },
      { program: 'system', parsed: { type: 'createAccount', info: { source: W, newAccount: X, lamports: 2039280 } } },
      { programId: 'ComputeBudget111111111111111111111111111111', data: 'xyz' },
    ] } },
  };
  const p = new PenyediaSolana(JARINGAN.solana, new Klien());
  const out = p.urai('5'.repeat(88), tx);
  assert.equal(out.length, 2);
  assert.deepEqual([out[0].dari, out[0].ke, out[0].jumlah, out[0].aset.symbol], [W, X, 1500000000n, 'SOL']);
  assert.deepEqual([out[1].dari, out[1].ke, out[1].jumlah, out[1].aset.symbol, out[1].aset.nilai], [W, X, 2500000n, 'USDC', 'stable']);
  assert.deepEqual(p.urai('5'.repeat(88), { ...tx, meta: { ...tx.meta, err: { InstructionError: [0, 'Custom'] } } }), []);
  assert.deepEqual(p.urai('5'.repeat(88), { ...tx, blockTime: null }), []);
});

test('Solana: transaksi diambil satu per satu (tanpa batch), yang gagal dilewati', async () => {
  const bodies = [];
  const fetchFn = async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    if (body.method === 'getSignaturesForAddress') return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: [{ signature: '5'.repeat(88), err: null }, { signature: '6'.repeat(88), err: null }, { signature: '7'.repeat(88), err: { x: 1 } }] }));
    if (body.params[0].startsWith('6')) return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, error: { code: -32000, message: 'tidak ada' } }));
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: null }));
  };
  const p = new PenyediaSolana(JARINGAN.solana, new Klien({ fetchFn }));
  const r = await p.transfer('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', { jumlah: 10 });
  assert.ok(bodies.every((b) => !Array.isArray(b)), 'tidak ada batch');
  assert.equal(bodies.filter((b) => b.method === 'getTransaction').length, 2, 'transaksi gagal (err) tidak diambil');
  assert.equal(r.dibaca, 2);
  assert.equal(r.lengkap, true);
});

test('EVM: HTTP 500 di transaksi internal tidak menggagalkan pemeriksaan, tapi dicatat', async () => {
  let n500 = 0;
  const fetchFn = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/internal-transactions')) { n500++; return new Response('"Internal server error"', { status: 500 }); }
    const items = u.pathname.endsWith('/transactions') ? [itemTx({})] : [];
    return new Response(JSON.stringify({ items, next_page_params: null }));
  };
  const p = new PenyediaEvm(JARINGAN.ethereum, new Klien({ fetchFn }));
  const r = await p.transfer(A(1), { halaman: 2 });
  assert.equal(r.transfer.length, 1);
  assert.equal(r.lengkap, false);
  assert.match(r.catatan[0], /Transaksi internal.*HTTP 500/);
  assert.equal(n500, 1, 'HTTP 500 tidak dicoba ulang berkali-kali');
});

test('HTTP: host di luar daftar izin ditolak tanpa fetch', async () => {
  let dipanggil = 0;
  const k = new Klien({ fetchFn: async () => { dipanggil++; return new Response('{}'); } });
  for (const u of ['https://evil.example/api', 'http://eth.blockscout.com/api/v2', 'https://eth.blockscout.com.evil.example/x', 'https://user@evil.example/']) {
    await assert.rejects(k.json(u), JaringanError, u);
  }
  assert.equal(dipanggil, 0);
});

test('HTTP: batas jumlah permintaan, 429 dicoba ulang, respons terlalu besar ditolak, pembatalan', async () => {
  let n = 0;
  const k = new Klien({ maksPermintaan: 2, fetchFn: async () => { n++; return new Response('{"ok":1}', { status: 200 }); } });
  await k.json('https://eth.blockscout.com/a');
  await k.json('https://eth.blockscout.com/b');
  await assert.rejects(k.json('https://eth.blockscout.com/c'), /Batas jumlah permintaan/);
  assert.equal(n, 2);

  let coba = 0;
  const k2 = new Klien({ fetchFn: async () => (++coba === 1 ? new Response('', { status: 429, headers: { 'Retry-After': '0' } }) : new Response('{"x":2}')) });
  assert.deepEqual(await k2.json('https://eth.blockscout.com/d'), { x: 2 });

  const besar = new Klien({ fetchFn: async () => new Response('x'.repeat(7 * 1024 * 1024)) });
  await assert.rejects(besar.json('https://eth.blockscout.com/e'), /terlalu besar/);

  const bukanJson = new Klien({ fetchFn: async () => new Response('<html>') });
  await assert.rejects(bukanJson.json('https://eth.blockscout.com/f'), /bukan JSON/);

  const ac = new AbortController();
  ac.abort();
  await assert.rejects(new Klien({ signal: ac.signal, fetchFn: async () => new Response('{}') }).json('https://eth.blockscout.com/g'), BatalError);

  const opsi = [];
  await new Klien({ fetchFn: async (u, o) => { opsi.push(o); return new Response('{}'); } }).json('https://eth.blockscout.com/h');
  assert.equal(opsi[0].credentials, 'omit');
  assert.equal(opsi[0].referrerPolicy, 'no-referrer');
  assert.equal(opsi[0].redirect, 'error');
});
