# Leviathan

GPT-6.3 Astra · Max · Four Elements

A whale swims through an archipelago in the clouds. A maple and a pine forest grow on its back. Koi follow six waterfalls upstream, gulls wheel around a vortex of breath, and the whale's flukes burn.

## Fly

From the repository root, run `pnpm --filter @4elements/gpt-6.3-astra dev` or choose GPT-6.3 Astra in the playground.

- Tap an element or use 1–4 for Fire, Water, Earth and Air. The arrow keys step between them.
- Use the compass, 0 or Escape for the wide view.
- Drag to orbit and pinch or scroll to zoom.
- Hold the scene to awaken the whale, then release to let it settle.
- T starts or ends a guided flight. M toggles sound. Space pauses or resumes. Reduced-motion mode starts paused.

## Making the scene

Everything is drawn locally in WebGL 2 with Three.js. A spline defines the whale's cross sections. Its star map is drawn into a canvas at startup. The flukes and fire share a travelling deformation, and the droplets sample the same paths as the waterfall sheets. Each koi gets a moving coordinate frame from the tangent to its upstream spiral. The gulls have articulated wings.

The shader for the air ribbons traces a moving helix. The terrain, branches and leaf sprays form a triangle batch, with a light-space depth bake for shadows. A second bake integrates four volumes of cloud into a texture atlas. The camera moves through layers of these clouds and distant towers. A four-scale bloom pass scatters the highlights.

The scene scales resolution and multisampling down on slower devices. Audio starts on demand and mixes filtered noise, modulated oscillators and delayed notes. There are no external asset requests or generated images. Cinzel is bundled via Fontsource.

First end-to-end run on Warchief took 12m 35s, from 23:48:02 CET on 11 December 2026 to 00:00:37 CET on 12 December. This excludes subsequent polish, playground verification and screenshots.
