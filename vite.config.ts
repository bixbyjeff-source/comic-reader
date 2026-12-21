import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// On GitHub Actions, GITHUB_REPOSITORY is "username/repo-name".
// A project site lives at https://username.github.io/repo-name/ so the app's
// base path must be "/repo-name/". Locally (npm run dev) we use "/".
const repo = process.env.GITHUB_REPOSITORY?.split('/')[1];
const base = repo ? `/${repo}/` : '/';

export default defineConfig({
  base,
  // Build timestamp shown in Settings, so you can tell which version you're running.
  define: { __APP_VERSION__: JSON.stringify(new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC') },
  build: { target: 'es2022' },
  plugins: [
    VitePWA({
      // "prompt": a new version waits until you tap "Update" (see src/main.ts).
      registerType: 'prompt',
      includeAssets: ['icons/apple-touch-icon.png'],
      manifest: {
        name: 'Comic Reader',
        short_name: 'Comics',
        description: 'A personal offline comic book reader',
        start_url: base,
        scope: base,
        display: 'standalone',
        orientation: 'any',
        background_color: '#0b0b0f',
        theme_color: '#0b0b0f',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Cache every built file so the app works fully offline.
        globPatterns: ['**/*.{js,css,html,png,svg,webmanifest,mjs}', 'pdfjs/**/*'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallback: `${base}index.html`,
        cleanupOutdatedCaches: true,
      },
    }),
  ],
});

