# Elementa

An interactive Three.js study of fire, water, earth and air. The scene uses procedural geometry, custom GLSL materials and synthesized sound. All assets run locally.

## Open the preview

After building, open `apps/playground/public/models/astra-6.3-max/index.html` from the workspace root in a WebGL 2 browser with hardware acceleration enabled. The built HTML includes all scripts and styles and works offline.

## Develop with Vite

Use Node.js 22.12 or newer and run these commands from the workspace root.

```sh
pnpm install
pnpm --filter @4elements/astra-6.3-max dev
```

Open the URL Vite prints in the terminal. The default is [localhost:5173](http://localhost:5173/). Run `pnpm --filter @4elements/astra-6.3-max build` to regenerate the standalone preview and `pnpm --filter @4elements/astra-6.3-max preview` to serve the production build locally.

## Explore

Select a sculpture and drag to rotate it. The arrow buttons cycle through close-ups. Choose **All elements** to return. Sound is off by default. It follows the selected element when enabled.

| Key | Action |
| --- | --- |
| 1–4 | Select Fire, Water, Earth or Air |
| ← / → | Previous or next close-up |
| Escape | Return to the overview |
| Space | Pause or resume motion when no button has keyboard focus |
| M | Toggle audio |
| F | Toggle fullscreen on supported browsers |

If your device requests reduced motion, the scene starts paused.

## Project structure

- `src/elements/` contains the fire volume, water surface and spray, fractured terrain and plants, and wind currents.
- `src/stage.js` handles the camera, atmospheric light, ground reflections and bloom.
- `src/main.js` manages responsive positioning, transitions and input.
- `src/sound.js` generates the ambient mix with Web Audio.
- `vite.config.js` embeds the production JavaScript and CSS in the HTML preview.
