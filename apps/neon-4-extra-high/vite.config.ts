import { defineConfig } from 'vite';

export default defineConfig({
  // Served from /models/neon-4-extra-high/ inside the playground, so asset URLs
  // must be relative rather than rooted at /.
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
  build: {
    target: 'esnext',
    chunkSizeWarningLimit: 750,
    outDir: '../playground/public/models/neon-4-extra-high',
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'three',
              test: /[\\/]node_modules[\\/].*three[\\/]/,
              priority: 20,
            },
            {
              name: 'element-fire',
              test: /[\\/]src[\\/]elements[\\/]fire[\\/]/,
              priority: 10,
            },
            {
              name: 'element-water',
              test: /[\\/]src[\\/]elements[\\/]water[\\/]/,
              priority: 10,
            },
            {
              name: 'element-earth',
              test: /[\\/]src[\\/]elements[\\/]earth[\\/]/,
              priority: 10,
            },
            {
              name: 'element-air',
              test: /[\\/]src[\\/]elements[\\/]air[\\/]/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
});
