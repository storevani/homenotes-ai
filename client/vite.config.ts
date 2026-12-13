import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
export default defineConfig({
  plugins: [react(), tailwindcss(), {
    name: 'homenotes-offline-shell',
    apply: 'build',
    // A never-opened editor can request lazy dialogs while the backend is
    // down. Cache their hashed chunks too, without executing them on startup.
    generateBundle(_, bundle) {
      const paths = Object.keys(bundle).filter(name => /\.(?:js|css)$/.test(name))
        .sort().map(name => JSON.stringify('/' + name));
      const source = readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8')
        .replace('/* bundled assets */', paths.join(', '));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  }],
  root: 'client',
  build: {
    outDir: '../dist-client',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/mermaid')) return 'vendor-mermaid';
          if (id.includes('node_modules/@tiptap')) return 'vendor-tiptap';
          if (id.includes('node_modules/@codemirror') || id.includes('node_modules/@lezer')) return 'vendor-editor';
          if (id.includes('node_modules/marked') || id.includes('node_modules/dompurify') || id.includes('node_modules/highlight.js') || id.includes('node_modules/katex')) return 'vendor-markdown';
          if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) return 'vendor-react';
        },
      },
    },
  },
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:3000' } },
});
