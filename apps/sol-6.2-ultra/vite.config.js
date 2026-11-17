import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  build: {
    outDir: "../playground/public/models/sol-6.2-ultra",
    emptyOutDir: true,
  },
});
