import { defineConfig } from 'vite';

export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  // Monaco ships its own copy of DOMPurify. This replaces it with the package, whose version
  // `overrides` in package.json sets, so that security fixes reach the app.
  resolve: { alias: [{ find: /^\.\/dompurify\/dompurify\.js$/, replacement: 'dompurify' }] },
  worker: { format: 'es' },
  build: {
    // WKWebView on macOS 12+ and the evergreen WebView2.
    target: ['safari15.4', 'chrome111'],
    chunkSizeWarningLimit: 4000,
  },
});
