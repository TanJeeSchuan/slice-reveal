import { readFileSync } from 'node:fs';

// The AAC encoder contains FFmpeg code, whose licence Vite's own list doesn't include.
const ffmpegLicense = {
  name: 'ffmpeg-license',
  apply: 'build',
  generateBundle() {
    const dir = new URL('./node_modules/@mediabunny/aac-encoder/licenses/ffmpeg/', import.meta.url);
    const source = ['LICENSE.md', 'COPYING.LGPLv2.1'].map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n\n');
    this.emitFile({ type: 'asset', fileName: 'licenses-ffmpeg.txt', source });
  },
};

export default {
  base: './',
  plugins: [ffmpegLicense],
  // Loaded on demand; listed so the dev server doesn't reload the page mid-export to bundle it.
  optimizeDeps: { include: ['@mediabunny/aac-encoder'] },
  build: { target: 'esnext', chunkSizeWarningLimit: 1500, license: { fileName: 'licenses.txt' } },
};
