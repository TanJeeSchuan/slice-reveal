export default {
  base: './',
  // Loaded on demand; listed so the dev server doesn't reload the page mid-export to bundle it.
  optimizeDeps: { include: ['@mediabunny/aac-encoder'] },
  build: { target: 'esnext', chunkSizeWarningLimit: 1500 },
};
