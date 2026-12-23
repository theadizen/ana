import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: '/ana/',
  assetsInclude: ['**/*.mp4'],
  build: {
    outDir: 'dist',
    assetsInlineLimit: 0,
  },
});