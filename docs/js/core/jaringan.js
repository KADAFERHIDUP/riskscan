// Jaringan yang didukung. Host API di sini harus sama dengan connect-src di CSP index.html (dicek oleh tes).
//
// Ambang (threshold) ditulis dalam satuan koin, bukan rupiah: RiskScan tidak memakai kurs, supaya hasilnya tidak
// bergantung pada layanan harga. Hanya koin asli dan stablecoin dengan alamat kontrak yang pasti yang diberi nilai;
// token lain tetap tampil di graf, tapi tidak dipakai untuk aturan berbasis jumlah (nama token bisa dipalsukan).

const evm = (o) => ({ kind: 'evm', native: { symbol: 'ETH', decimals: 18 }, ...o,
  ambang: { native: '5', stable: '10000' }, debu: { native: '0.001', stable: '1' } });

export const JARINGAN = Object.freeze({
  ethereum: evm({
    id: 'ethereum', nama: 'Ethereum', chainId: 1,
    api: 'https://eth.blockscout.com', perluKunci: false,
    explorer: 'https://etherscan.io',
    stable: {
      '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48': { symbol: 'USDC', decimals: 6 },
      '0xdac17f958d2ee523a2206206994597c13d831ec7': { symbol: 'USDT', decimals: 6 },
      '0x6b175474e89094c44da98b954eedeac495271d0f': { symbol: 'DAI', decimals: 18 },
    },
  }),
  optimism: evm({
    id: 'optimism', nama: 'Optimism', chainId: 10,
    api: 'https://explorer.optimism.io', perluKunci: false,
    explorer: 'https://optimistic.etherscan.io',
    stable: {
      '0x0b2c639c533813f4aa9d7837caf62653d097ff85': { symbol: 'USDC', decimals: 6 },
      '0x94b008aa00579c1307b0ef2c499ad98a8ce58e58': { symbol: 'USDT', decimals: 6 },
    },
  }),
  arbitrum: evm({
    id: 'arbitrum', nama: 'Arbitrum One', chainId: 42161,
    api: 'https://api.blockscout.com/42161', perluKunci: true,
    explorer: 'https://arbiscan.io',
    stable: {
      '0xaf88d065e77c8cc2239327c5edb3a432268e5831': { symbol: 'USDC', decimals: 6 },
      '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9': { symbol: 'USDT', decimals: 6 },
    },
  }),
  base: evm({
    id: 'base', nama: 'Base', chainId: 8453,
    api: 'https://api.blockscout.com/8453', perluKunci: true,
    explorer: 'https://basescan.org',
    stable: {
      '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913': { symbol: 'USDC', decimals: 6 },
    },
  }),
  solana: {
    id: 'solana', nama: 'Solana', kind: 'solana',
    native: { symbol: 'SOL', decimals: 9 },
    // RPC resmi api.mainnet-beta.solana.com menolak permintaan dari browser (HTTP 403), jadi tidak dipakai.
    rpc: ['https://solana-rpc.publicnode.com'],
    explorer: 'https://explorer.solana.com',
    stable: {
      EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: { symbol: 'USDC', decimals: 6 },
      Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: { symbol: 'USDT', decimals: 6 },
    },
    ambang: { native: '100', stable: '10000' },
    debu: { native: '0.005', stable: '1' },
  },
});

/** Semua host yang boleh dihubungi halaman. Satu-satunya daftar; http.js menolak host lain. */
export const HOST_DIIZINKAN = Object.freeze([...new Set(Object.values(JARINGAN).flatMap((j) => [j.api, ...(j.rpc || [])])
  .filter(Boolean).map((u) => new URL(u).host))]);

// Etherscan dan explorer.solana.com memakai pola yang sama: /tx/<hash> dan /address/<alamat>.
export const linkTx = (j, tx) => `${j.explorer}/tx/${encodeURIComponent(tx)}`;
export const linkAlamat = (j, a) => `${j.explorer}/address/${encodeURIComponent(a)}`;
