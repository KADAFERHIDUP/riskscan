import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { HOST_DIIZINKAN } from '../docs/js/core/jaringan.js';
import { selCsv, transferCsv, laporanJson } from '../docs/js/laporan.js';
import { lacak } from '../docs/js/core/lacak.js';
import { nilai } from '../docs/js/core/aturan.js';
import { JARINGAN } from '../docs/js/core/jaringan.js';
import { CONTOH } from '../docs/js/contoh.js';

const root = new URL('../docs/', import.meta.url).pathname;
const html = readFileSync(join(root, 'index.html'), 'utf8');
const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
const dir = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? dir(join(d, f)) : [join(d, f)]));
const js = dir(join(root, 'js')).filter((f) => f.endsWith('.js'));

test('CSP: connect-src persis sama dengan daftar izin di kode', () => {
  const connect = /connect-src ([^;]+)/.exec(csp)[1].trim().split(/\s+/).map((u) => new URL(u).host).sort();
  assert.deepEqual(connect, [...HOST_DIIZINKAN].sort());
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|\*/);
});

test('kode halaman: tanpa HTML dari string, tanpa eval, fetch hanya di http.js', () => {
  for (const f of js) {
    const s = readFileSync(f, 'utf8');
    assert.doesNotMatch(s, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|setAttribute\('style'/, f);
    if (!f.endsWith('/net/http.js')) assert.doesNotMatch(s, /\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon/, f);
    assert.doesNotMatch(s, /localStorage/, `${f}: kunci API hanya boleh di sessionStorage`);
  }
  assert.doesNotMatch(html, /<script(?![^>]*src="js\/app\.js")/);
  assert.doesNotMatch(html, /\son[a-z]+=/i, 'tanpa event handler inline');
});

test('CSV aman dibuka di Excel', () => {
  assert.equal(selCsv('=HYPERLINK("http://x")'), `"'=HYPERLINK(""http://x"")"`);
  assert.equal(selCsv('+1'), "'+1");
  assert.equal(selCsv('-1'), "'-1");
  assert.equal(selCsv('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(selCsv('a;b'), '"a;b"');
  assert.equal(selCsv(null), '');
});

test('laporan JSON dan CSV dari kasus contoh: lengkap, tanpa kunci API', async () => {
  const c = CONTOH.berisiko;
  const kasus = await lacak({ jaringan: JARINGAN.ethereum, target: c.target.toLowerCase(), tampil: c.target, kedalaman: 2, penyedia: c.penyedia, dibuat: c.dibuat });
  const hasil = nilai(kasus);
  const j = JSON.parse(laporanJson(kasus, hasil));
  assert.equal(j.skor, hasil.skor);
  assert.equal(j.alamat, c.target);
  assert.ok(j.temuan.every((t) => Array.isArray(t.bukti)));
  assert.equal(j.dataSanksi.evm > 100, true);
  assert.doesNotMatch(JSON.stringify(j), /apikey|proapi_/);
  const csv = transferCsv(kasus);
  assert.ok(csv.startsWith('﻿waktu_utc;hash;'));
  assert.equal(csv.trim().split('\r\n').length, kasus.transfer.length + 1);
  assert.match(csv, /Sanksi OFAC/);
});
