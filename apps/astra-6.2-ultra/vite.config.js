import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

function inlineEntry() {
  return {
    name: 'inline-exhibition',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const page = bundle['index.html'];
        const used = new Set();
        function assetAt(url) {
          const key = url.replace(/^\.?\//, '');
          const asset = bundle[key];
          if (!asset) throw new Error(`Missing generated asset ${url}`);
          used.add(key);
          return asset;
        }

        page.source = String(page.source)
          .replace(/<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/gi, (_tag, url) => {
            const code = assetAt(url).code.replace(/<\/script/gi, '<\\/script');
            return `<script type="module">${code}</script>`;
          })
          .replace(/<link\b(?=[^>]*\brel="stylesheet")[^>]*\bhref="([^"]+)"[^>]*>/gi, (_tag, url) => {
            const css = String(assetAt(url).source).replace(/<\/style/gi, '<\\/style');
            return `<style>${css}</style>`;
          });

        const notices = ['./node_modules/three/LICENSE', './src/assets/DM-Sans-OFL.txt']
          .map(path => readFileSync(new URL(path, import.meta.url), 'utf8')).join('\n\n');
        page.source = page.source.replace('</head>', '<!--\n' + notices.replaceAll('--', '—') + '\n-->\n</head>');
        for (const key of used) delete bundle[key];
      },
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [inlineEntry()],
  build: {
    outDir: '../playground/public/models/astra-6.2-ultra',
    emptyOutDir: true,
    assetsInlineLimit: () => true,
    cssCodeSplit: false,
    modulePreload: false,
    rolldownOptions: { output: { codeSplitting: false } },
  },
});
