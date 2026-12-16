import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

// AELOKIA Web — the LastWave Desktop frontend running 100% in the browser.
// The Tauri IPC layer is replaced by the `webshim` browser backend via aliases.
const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  plugins: [tailwindcss(), svelte()],
  resolve: {
    alias: {
      $src: r('./src'),
      // Tauri API surface → browser implementations
      '@tauri-apps/api/core': r('./webshim/tauri/core.ts'),
      '@tauri-apps/api/event': r('./webshim/tauri/event.ts'),
      '@tauri-apps/api/window': r('./webshim/tauri/window.ts'),
      '@tauri-apps/api/app': r('./webshim/tauri/app.ts'),
      '@tauri-apps/plugin-opener': r('./webshim/tauri/opener.ts'),
    },
  },
  server: {
    port: 5173,
    strictPort: false,
  },
  build: {
    target: 'esnext',
    chunkSizeWarningLimit: 1600,
  },
});
