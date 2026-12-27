#!/usr/bin/env node
// Command-line export: drives the real page in headless Chromium.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { build, preview } from 'vite';

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string', short: 'o' },
    title: { type: 'string', default: 'Ta-da!' },
    detail: { type: 'string', default: '13' },
    speed: { type: 'string', default: '1' },
    crop: { type: 'string', default: 'square' },
    size: { type: 'string', default: '1080x1080' },
    mute: { type: 'boolean', default: false },
    stills: { type: 'string' },
  },
});
const input = positionals[0];
if (!input || !existsSync(input)) {
  console.error(`Usage: npm run render -- <image> [-o out.mp4] [--title "Ta-da!"] [--detail 8-15] [--speed 0.5-2.5]
       [--crop square|whole] [--size 1080x1080|1080x1920|1920x1080] [--mute] [--stills 2,10,20]`);
  process.exit(1);
}
const out = resolve(o.out ?? `${basename(input, extname(input))}-sliced.mp4`);
const browserPath = process.env.CHROMIUM ?? ['/usr/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/brave'].find(existsSync);
if (!browserPath) throw new Error('No Chromium found. Set CHROMIUM=/path/to/browser.');

// Build into a private folder so several renders can run side by side.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = mkdtempSync(join(tmpdir(), 'slice-reveal-'));
await build({ root, logLevel: 'error', build: { outDir, emptyOutDir: false } });
const server = await preview({ root, logLevel: 'error', build: { outDir }, preview: { port: 4300, strictPort: false } });
const browser = await chromium.launch({
  executablePath: browserPath,
  args: ['--headless=new', '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=gl'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.error('page:', m.text()));
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForSelector('body[data-ready]');
  await page.evaluate((opts) => {
    const f = document.forms.options.elements;
    f.crop.value = opts.crop;
    f.size.value = opts.size;
    f.passes.value = opts.detail;
    f.speed.value = opts.speed;
    f.title.value = opts.title;
    f.sound.checked = !opts.mute;
    f.title.dispatchEvent(new Event('input', { bubbles: true }));
  }, { ...o });
  await page.setInputFiles('#file', resolve(input));
  await page.waitForFunction((n) => document.getElementById('filename').textContent.includes(n), basename(input));

  if (o.stills) {
    for (const t of o.stills.split(',')) {
      const url = await page.evaluate((s) => {
        window.sliceReveal.show(Number(s));
        return document.getElementById('view').toDataURL('image/png');
      }, t);
      writeFileSync(out.replace(/\.mp4$/, `-${t}s.png`), Buffer.from(url.split(',')[1], 'base64'));
    }
  } else {
    const began = Date.now();
    const download = page.waitForEvent('download', { timeout: 0 });
    await page.click('#export');
    const ticker = setInterval(async () => {
      const p = await page.evaluate(() => document.getElementById('progress').value).catch(() => null);
      if (p !== null) process.stderr.write(`${Math.round(p * 100)}% `);
    }, 5000);
    const failed = page
      .waitForFunction(() => /failed/.test(document.getElementById('status').textContent), null, { timeout: 0 })
      .then(() => page.textContent('#status'))
      .then((m) => Promise.reject(new Error(m)));
    failed.catch(() => {});
    await (await Promise.race([download, failed]).finally(() => clearInterval(ticker))).saveAs(out);
    process.stderr.write('\n');
    await page.waitForSelector('body[data-codec]');
    const codec = await page.getAttribute('body', 'data-codec');
    if (codec !== 'avc') {
      const raw = `${out}.${codec}.mp4`;
      renameSync(out, raw);
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', raw, '-c:v', 'libx264', '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'copy', '-movflags', '+faststart', out]);
      rmSync(raw);
    }
    console.log(`${out}  (${((Date.now() - began) / 1000).toFixed(1)} s, encoded as ${codec})`);
  }
} finally {
  await browser.close();
  await server.close();
  rmSync(outDir, { recursive: true, force: true });
}
