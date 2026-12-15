import { defineConfig } from 'vite';

export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  worker: { format: 'es' },
  build: {
    // WKWebView on macOS 12+ and the evergreen WebView2.
    target: ['safari15.4', 'chrome111'],
    chunkSizeWarningLimit: 4000,
  },
});
