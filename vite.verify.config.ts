import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';

export default defineConfig(() => ({
  base: '/nas/verify-v50/',
  plugins: [react(), tailwindcss()],
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: { '@': path.resolve(__dirname, '.') },
  },
  build: {
    outDir: path.resolve(__dirname, 'verify-v50'),
    emptyOutDir: true,
    rollupOptions: {
      input: path.resolve(__dirname, 'verify-v50.html'),
    },
  },
}));
