import { createHash } from 'node:crypto';
import { cpSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Lists the built files in the service worker, so the app opens with no network. */
function precache(): Plugin {
  let out = 'dist';
  return {
    name: 'precache',
    apply: 'build',
    configResolved(c) {
      out = c.build.outDir;
    },
    closeBundle() {
      // Face tracking for camera stickers. Served by Haven itself, and only downloaded when used.
      for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) cpSync(`node_modules/@mediapipe/tasks-vision/wasm/${f}`, join(out, 'vision', f));
      const walk = (d: string): string[] =>
        readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
      const files = walk(out).filter((f) => !f.endsWith('sw.js') && !f.endsWith('build-hash.txt') && !relative(out, f).startsWith('vision')).sort();
      const hash = createHash('sha256');
      for (const f of files) hash.update(relative(out, f)).update(readFileSync(f));
      const version = hash.digest('hex');
      const urls = files.map((f) => '/' + relative(out, f)).map((f) => (f === '/index.html' ? '/' : f.replace(/\.html$/, '')));
      const sw = readFileSync(join(out, 'sw.js'), 'utf8');
      writeFileSync(join(out, 'sw.js'), sw.replace('__VERSION__', version.slice(0, 16)).replace('["__FILES__"]', JSON.stringify(urls)));
      // Published with each release so people can compare builds (plan section 6).
      writeFileSync(join(out, 'build-hash.txt'), version + '\n');
    },
  };
}

export default defineConfig({
  plugins: [react(), precache()],
  build: {
    target: 'es2022',
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
    rollupOptions: { input: { index: 'index.html', signin: 'signin.html', app: 'app.html' } },
  },
});
