import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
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
  }, {
    name: 'homenotes-precompress',
    apply: 'build',
    // The Rust server sends these files as they are, without spending CPU on
    // compression for each request.
    async writeBundle({ dir }) {
      await Promise.all((readdirSync(dir!, { recursive: true }) as string[]).map(async name => {
        if (!/\.(?:js|css|html|webmanifest|svg|ttf)$/.test(name)) return;
        const file = join(dir!, name), source = readFileSync(file);
        if (source.length < 1024) return;
        writeFileSync(file + '.gz', await promisify(gzip)(source, { level: 9 }));
        writeFileSync(file + '.br', await promisify(brotliCompress)(source, {
          params: { [constants.BROTLI_PARAM_QUALITY]: 9 },
        }));
      }));
    },
  }],
  root: 'client',
  build: {
    outDir: '../dist-client',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          // Shared helpers must live in a chunk every page needs. Rollup may
          // otherwise put them into a heavy lazy chunk, which then loads at startup.
          if (id.includes('vite/preload-helper') || id.includes('commonjsHelpers')) return 'vendor-react';
          // Mermaid splits itself by diagram type; leave its chunks alone.
          if (id.includes('node_modules/@tiptap')) return 'vendor-tiptap';
          if (id.includes('node_modules/@codemirror') || id.includes('node_modules/@lezer')) return 'vendor-editor';
          if (/node_modules\/(?:marked|dompurify)\//.test(id)) return 'vendor-markdown';
          if (/node_modules\/(?:react|react-dom|scheduler)\//.test(id)) return 'vendor-react';
        },
      },
    },
  },
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:3000' } },
});
