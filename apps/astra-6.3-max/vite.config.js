import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

// Keep the development workflow standard. The production preview can also be
// opened from disk, even where module requests over file:// are blocked.
export default defineConfig({
  base: './',
  build: {
    outDir: '../playground/public/models/astra-6.3-max',
    emptyOutDir: true,
    modulePreload: false,
    chunkSizeWarningLimit: 850,
  },
  plugins: [{
    name: 'standalone-preview',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle }) {
        for (const asset of Object.values(bundle)) {
          if (asset.type === 'chunk' && asset.isEntry) {
            const script = asset.code.replaceAll('</script>', '<\\/script>')
            html = html.replace(/<script [^>]+src="[^"]+"><\/script>/, () =>
              '<script type="module">' + script + '</script>')
          }
          if (asset.fileName.endsWith('.css')) {
            html = html.replace(/<link rel="stylesheet"[^>]+>/, () =>
              '<style>' + asset.source + '</style>')
          }
        }
        const license = readFileSync('node_modules/three/LICENSE', 'utf8')
        return html.replace('</head>', '<!-- Three.js\n' + license + '-->\n</head>')
      },
    },
  }],
})
