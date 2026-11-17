# Elementa

An interactive Three.js exhibition of fire, water, earth, and air. All four sculptures are drawn in real time with procedural geometry, materials, and particles.

## Run locally

Use Node.js 20.19+ or 22.12+.

```sh
pnpm install
pnpm --filter @4elements/sol-6.2-ultra dev
```

Open the URL Vite prints. Run `pnpm --filter @4elements/sol-6.2-ultra build` to build the scene for the benchmark playground.

## Explore the scene

- Select a sculpture or press **1–4** to open a close-up. Press **Escape** to return to the overview.
- Drag to orbit, and scroll or pinch to zoom.
- Use the pause and fullscreen controls in the top-right corner.

The scene requires WebGL 2. It starts paused when reduced motion is enabled.
