import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Nur Code von der eigenen Adresse darf laufen, und die App darf sich nur mit
// dem eigenen Supabase-Projekt verbinden. Im Dev-Server nicht aktiv, weil Vite dort
// Inline-Skripte für das Neuladen einfügt.
const csp = (server: string | undefined) => [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  `connect-src 'self'${server ? ` ${new URL(server).origin}` : ''}`,
  "manifest-src 'self'",
  "worker-src 'self'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

export default defineConfig(({ mode }) => ({
  // Relative Pfade, damit die App später unter name.github.io/<repo>/ läuft.
  base: './',
  plugins: [
    react(),
    {
      name: 'csp',
      apply: 'build',
      transformIndexHtml: () => [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: csp(loadEnv(mode, process.cwd(), 'VITE_').VITE_SERVER_URL) },
          injectTo: 'head-prepend',
        },
      ],
    },
  ],
  build: {
    rolldownOptions: {
      input: { app: 'index.html', sw: 'src/sw.ts' },
      // Der Service Worker braucht eine feste Adresse im Hauptordner, sonst gilt er nicht für die ganze App.
      output: { entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js') },
    },
  },
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1' },
  test: { environment: 'node', include: ['src/**/*.test.ts', 'supabase/**/*.test.ts'], testTimeout: 30_000, hookTimeout: 30_000 },
}));
