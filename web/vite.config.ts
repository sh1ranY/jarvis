import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { english } from './locales/plugin';

// English by default. VITE_LANG=zh keeps the Chinese source text.
export default defineConfig({
  plugins: [...(process.env.VITE_LANG === 'zh' ? [] : [english()]), react()],
  base: './',
  build: { target: 'es2020' },
});
