# 4 Elements

4 Elements is a local-first benchmark for AI-generated interactive 3D scenes. Each model gets the same brief — fire, water, earth and air, rendered in real time in the browser — and ships a complete, self-contained WebGL app. The playground is a thin shell that lets you switch between those apps and compare them.

## Models

| Model | Reasoning | Time to build | App |
| --- | --- | --- | --- |
| Opus 5 | Max | 47m | [`apps/opus-5`](apps/opus-5) |
| Opus 5.5 | Max | 1h 48m | [`apps/opus-5.5`](apps/opus-5.5) |
| Sonnet 5.5 | Max | 1h 6m 1s | [`apps/sonnet-5.5`](apps/sonnet-5.5) |
| Haiku 5.5 | Ultra | 3h 32m, with 20+ Opus 5.5 subagents | [`apps/haiku-5.5`](apps/haiku-5.5) |
| Kimi K3 | Max | 70m | [`apps/kimi-k3`](apps/kimi-k3) |
| Grok 4.7 | Extra High | 29m 15s | [`apps/grok-4.7`](apps/grok-4.7) |
| Grok 4.6 | High | 4m 26s | [`apps/grok-4.6`](apps/grok-4.6) |
| Grok 4.5 | High | 5m 37s | [`apps/grok-4.5`](apps/grok-4.5) |
| Fable 5 | Max | 16m | [`apps/fable-5`](apps/fable-5) |
| Sonnet 5 | Max | 17m | [`apps/sonnet-5`](apps/sonnet-5) |
| Terra Ultra | Ultra | 8m 41s | [`apps/terra-ultra`](apps/terra-ultra) |
| Luna Extra High | Extra High | 8m 46s | [`apps/luna-extra-high`](apps/luna-extra-high) |
| GLM 5.2 | Max | 8m 27s | [`apps/glm-5.2`](apps/glm-5.2) |
| GPT 5.5 | Extra High | 9m 59s | [`apps/gpt-5.5`](apps/gpt-5.5) |
| Fable 5.1 | Max | 39m 1s | [`apps/fable-5.1`](apps/fable-5.1) |
| Fable 5.2 | Max | 14h 22m, with 28 Fable 5.2 subagents; Opus 5.5 (9 subagents) led the last 3h 48m | [`apps/fable-5.2`](apps/fable-5.2) |
| GPT-6 Sol | Extra High | 7m 6s | [`apps/gpt-6-sol`](apps/gpt-6-sol) |
| GPT-6 Luna | Extra High | 10m 31s | [`apps/gpt-6-luna`](apps/gpt-6-luna) |
| GPT-6.1 Sol | Ultra | 13m 22s | [`apps/gpt-6.1-sol`](apps/gpt-6.1-sol) |
| Sol 6.2 Ultra | Ultra | 14m 16s | [`apps/sol-6.2-ultra`](apps/sol-6.2-ultra) |
| Astra 6.2 Ultra | Ultra | 39m 53s | [`apps/astra-6.2-ultra`](apps/astra-6.2-ultra) |
| Astra 6.3 Max | Max | 11m 9s | [`apps/astra-6.3-max`](apps/astra-6.3-max) |
| GPT-6 Astra | Ultra | 21m 52s | [`apps/gpt-6-astra`](apps/gpt-6-astra) |
| Sol Ultra | Ultra | 25m | [`apps/sol-ultra`](apps/sol-ultra) |
| Gemini 3.8 Flash | High | 35m 56s | [`apps/gemini-3.8-flash`](apps/gemini-3.8-flash) |
| Gemini 3.7 Flash | High | 28m 20s | [`apps/gemini-3.7-flash`](apps/gemini-3.7-flash) |
| Gemini 4 Argon | High | 5m | [`apps/gemini-4-argon`](apps/gemini-4-argon) |
| Gemini 4 Carbon High | High | 29m | [`apps/gemini-4-carbon-high`](apps/gemini-4-carbon-high) |
| Neon 4 Extra High | Extra High | 59m ($112) | [`apps/neon-4-extra-high`](apps/neon-4-extra-high) |
| Muse Wonder | High | 3m 44s, one API call with no tools | [`apps/muse-wonder`](apps/muse-wonder) |

Every model except Muse Wonder ran at the highest reasoning setting it offers, so the times are comparable as "best effort", not as like-for-like compute. For Opus 5, Opus 5.5, Fable 5, Fable 5.1, Fable 5.2, Sonnet 5 and Sonnet 5.5 that is thinking effort `max`. Kimi K3 uses [`reasoning_effort`](https://platform.kimi.ai/docs/guide/use-kimi-k2-thinking-model) at `max`, the top of its `low` / `high` / `max` range. Grok 4.5 uses [`reasoning_effort`](https://docs.x.ai/developers/grok-4-5) at `high`, the top of its `low` / `medium` / `high` range. Grok 4.7 ran at extra high, above that range. Terra Ultra, Sol Ultra, GPT-6.1 Sol Ultra, Sol 6.2 Ultra, Astra 6.2 Ultra, Astra 6.3 Max, Haiku 5.5 Ultra, Luna Extra High, Neon 4 Extra High and GLM 5.2 Max name their tier in the model name itself. The Gemini entries use [`thinking_level`](https://ai.google.dev/gemini-api/docs/gemini-3) at `high`, the top of their `low` / `high` range, except Neon 4 Extra High, which ran at extra high. Muse Wonder ran at reasoning effort `high`, one step below `xhigh`, the top of its `minimal` / `low` / `medium` / `high` / `xhigh` range. Time to build is wall-clock from the brief to a working app.

**Opus 5** puts all four elements on one stage, each on its own custom GLSL shader: a volumetric raymarched flame, a refracting swell, ridged terrain with magma in the cracks, and 50k particles integrating a curl field.

**Opus 5.5** builds a sanctum of the four classical elements, each paired with its Platonic solid and its qualities, on its own camera rig, sky, lighting, post-processing and soundscape.

**Sonnet 5.5** raises four procedural shrines on a moonlit plaza: a raymarched flame, a refractive water orb over a reflecting pool, a cyclone of wind streaks, and a floating earth island with a grass meadow, tied together by a central nexus crystal.

**Haiku 5.5** orchestrated more than 20 Opus 5.5 subagents for its build, so its time and result are not Haiku working alone. It gives each element its own scene with its own camera and lighting: a raymarched flame over a hearth, a streamline vortex with travelling light pulses, a Gerstner ocean with foam and sun glitter, and a stratified butte under soft shadows.

**Kimi K3** builds four procedural elemental worlds you move between, each with its own shaders, GPU particles and bloom pass.

**Grok 4.7** keeps all four elements alive in one dark chamber, each raised on its own pedestal from custom GLSL materials.

**Grok 4.6** builds a cinematic sanctum holding all four elements, with a dock for focusing each one in turn.

**Grok 4.5** holds one stage with GPU particle flames, a vortex field with wind ribbons, a multi-wave water surface with caustics, and displaced rock with crystal spikes, finished with unreal bloom and ACES tone mapping.

**Fable 5** stands the four elements on lit plinths in one scene, on custom GLSL shaders with GPU particles and bloom post-processing.

**Fable 5.1** holds all four elements in one environment, each on its own shader module over a shared noise field, with an overview you can fly back out to.

**Fable 5.2** ran as a team: one session orchestrating 28 subagents of itself through a build, a critique and polish round, a speed round and a whole-scene review, so its time is a team's wall-clock rather than one model working alone, and it leaves out 6h 37m overnight when the session sat idle after its usage credits ran out. Its credits ran out for good during the review's fixes, at 10h 33m: from there the same session continued on Opus 5.5, which completed, verified and polished the scene with 9 subagents of its own, so the last 3h 48m are Opus 5.5's work. It stands all four elements on one mirror-flat film of water at dusk: a raymarched pyre, a ray-traced column of open sea with fish and caustics, a levitating monolith split around an amethyst geode, and a volumetric tornado under its own storm cloud, each lighting, reflecting in and rippling the same water, with camera flights, a tour and a procedural soundscape.

**GLM 5.2** raises the four elements on one stage, each from its own shader material and particle system, composited through an unreal bloom pass.

**Sonnet 5** sets the four elements against a starfield, each on its own shader material and particle system, composited through an unreal bloom pass.

**Terra Ultra** builds a sanctum where each element has its own procedural form — ascending embers over a pulsing core, orbiting wind ribbons, a refractive sapphire orb ringed by waves, and levitating faceted stone veined with crystal.

**Luna Extra High** lays all four specimens out as an atlas, each its own live geometry in a grid, with a side panel selecting the active force and reading out its state, energy and range.

**GPT 5.5** strings four plinths along one lit path, each holding an element built from custom shader materials and instanced point systems, composited through an unreal bloom pass.

**Gemini 3.8 Flash** rings a central catalyst with the four elements, each channelling an energy beam into it, with a convergence view, cinematic orbit and generated audio.

**Gemini 3.7 Flash** builds a nexus holding the four elements plus a fifth fusion form, each on its own TypeScript shader module, with a camera controller, post-processing chain and generated audio.

**Gemini 4 Argon** rings four shrines around a central aether merkaba: a ridged magma core in volumetric flame, a Gerstner water orb with caustics, a split granite monolith veined with crystal, and nested tornado funnels around a storm eye, with ley-line streams into the nexus and an unreal bloom pass.

**Gemini 4 Carbon High** opens onto four outdoor realms in a 2×2 view: a volcanic lava canyon, a coastal waterfall cove, a sunlit alpine meadow, and a high mountain summit above a cloud sea, with a guided tour, nature audio and an unreal bloom pass.

**Neon 4 Extra High** builds Aetherium in a floating obsidian Elemental Sanctum, with Fire, Water, Earth and Air around a central Confluence Nexus, intensity sliders, quality tiers and optional procedural audio.

**GPT-6 Sol** lays the four forces out as an editorial collection under their Latin names, each card holding its own live 3D form to drag, opening into a detail view of its qualities.

**GPT-6 Luna** keeps an atlas of field notes on the four elements, each a live specimen with its own reading of the qualities that define it.

**GPT-6.1 Sol** shows four procedural sculptures one at a time on a shared plinth, each beside its Latin name, qualities and a reference reading, with intensity and motion sliders, a PNG snapshot and an optional procedural ambience.

**Sol 6.2 Ultra** presents Elementa, an exhibition with four sculptures on brass-trimmed plinths: volumetric fire, a breaking wave, fractured rock, and a rotating tornado, with close-up views for each element.

**Astra 6.2 Ultra** builds Elemental Atlas, a gallery of four animated specimens on machined graphite plinths. Embers rise from a coal bed, spray breaks off a curling wave, a pine-covered crag floats above its loose stones, and mist traces a twisting funnel.

**Astra 6.3 Max** places four sculptures above a reflective floor. Sparks rise from the flame, droplets break away from a sphere of water, grass grows on a floating rock, and ribbons trace the wind. Select a sculpture to rotate it and hear its sound.

**GPT-6 Astra** frames the elements as an editorial observatory, with a card index, an atmosphere slider driving element intensity, and pause and reset over a live FPS readout.

**Sol Ultra** presents the elements as a field guide, each with its own bloom-lit composition.

**Muse Wonder** wrote its whole app in a single reply through Vercel AI Gateway, with no tools to run or test it, and the app built and ran on the first try. It sets four shader orbs on glowing pedestals under one starfield: a noise-displaced plasma ball wrapped in flame particles, a fresnel wave shell with orbiting droplets, a low-poly planet with crystals and pines, and a glass core inside a tornado of wind particles, all through an unreal bloom pass, with a dock, info panels and an auto-tour.

Each app's own README documents how that model built its scenes.

## Astra going nuts

Choose **Astra going nuts** above the provider tabs to open [Leviathan](apps/gpt-6.3-astra), a bonus scene outside the benchmark. Press the button again to return to the previous model. The original **Astra 6.3 Max** entry stays in the OpenAI tab.

**GPT-6.3 Astra** builds Leviathan, a celestial whale with a forest on its back. Koi climb waterfalls that stream from its cliffs, fire trails from its flukes and gulls circle the whirlwind rising from its blowhole. Fly to each element to hear its part in a procedural score.

## How it works

Model apps are kept exactly as the model wrote them — their own Three.js version, their own build, their own in-scene UI. They are not ported to a shared renderer, because the point of the benchmark is what the model actually produced.

Each app builds to `apps/playground/public/models/<model-id>/`, and the playground loads the selected one in an iframe. That isolation is what lets two apps on different Three.js versions coexist, and it keeps each model's post-processing and animation loop intact.

That output is generated, not committed, so the playground's own `dev` and `build` scripts build the model apps first. Deploying works whether the host builds from the repo root or from `apps/playground`.

## Requirements

- Node.js compatible with Vite 6 and React 19.
- pnpm 10.33.0, as declared in `packageManager`.

## Getting started

```sh
pnpm install
```

```sh
pnpm dev
```

`pnpm dev` builds every model app first, then starts the playground. Open the Vite URL it prints, by default:

```txt
http://localhost:5173/
```

Opus 5 is the default. Deep-link to a model with the `model` search param:

```txt
http://localhost:5173/?model=kimi-k3
```

To work on a single model app with hot reload, run it on its own:

```sh
pnpm --filter @4elements/opus-5 dev
```

## Scripts

```sh
pnpm dev          # Build the model apps, then start the playground
pnpm build        # Build the model apps, then build the playground
pnpm build:models # Build only the model apps into the playground's public dir
pnpm preview      # Preview the production build
pnpm check        # Run Biome/Ultracite checks
pnpm fix          # Apply Biome/Ultracite fixes
pnpm typecheck    # Run TypeScript checks for the playground
pnpm test:visual  # Run Playwright smoke tests
```

`pnpm test:visual` expects a server to be running, and defaults to the preview port. Set `FOUR_ELEMENTS_URL` to point somewhere else:

```sh
FOUR_ELEMENTS_URL=http://localhost:5173/ pnpm test:visual
```

The smoke test loads each model on desktop and mobile viewports, confirms the URL state, checks that the model's canvas has a live WebGL context, watches for page errors, and writes screenshots to `tests/visual`.

## Workspace

```txt
apps/playground       Vite React shell: model selector and viewport
apps/opus-5           Opus 5's Four Elements app
apps/opus-5.5         Opus 5.5's Four Elements app
apps/sonnet-5.5       Sonnet 5.5's Four Elements app
apps/haiku-5.5        Haiku 5.5's Four Elements app
apps/kimi-k3          Kimi K3's Four Elements app
apps/grok-4.5         Grok 4.5's Four Elements app
apps/grok-4.6         Grok 4.6's Four Elements app
apps/grok-4.7         Grok 4.7's Four Elements app
apps/fable-5          Fable 5's Four Elements app
apps/fable-5.1        Fable 5.1's Four Elements app
apps/fable-5.2        Fable 5.2's Four Elements app
apps/sonnet-5         Sonnet 5's Four Elements app
apps/glm-5.2          GLM 5.2's Four Elements app
apps/gemini-3.7-flash Gemini 3.7 Flash's Four Elements app
apps/gemini-3.8-flash Gemini 3.8 Flash's Four Elements app
apps/gemini-4-argon   Gemini 4 Argon's Four Elements app
apps/gemini-4-carbon-high Gemini 4 Carbon High's Four Elements app
apps/neon-4-extra-high Neon 4 Extra High's Four Elements app
apps/sol-ultra        Sol Ultra's Four Elements app
apps/terra-ultra      Terra Ultra's Four Elements app
apps/luna-extra-high  Luna Extra High's Four Elements app
apps/gpt-5.5          GPT 5.5's Four Elements app
apps/gpt-6-astra      GPT-6 Astra's Four Elements app
apps/gpt-6-sol        GPT-6 Sol's Four Elements app
apps/gpt-6-luna       GPT-6 Luna's Four Elements app
apps/gpt-6.1-sol      GPT-6.1 Sol's Four Elements app
apps/sol-6.2-ultra    Sol 6.2 Ultra's Four Elements app
apps/astra-6.2-ultra  Astra 6.2 Ultra's Four Elements app
apps/astra-6.3-max    Astra 6.3 Max's Four Elements app
apps/gpt-6.3-astra    Leviathan, a bonus scene outside the benchmark
apps/muse-wonder      Muse Wonder's Four Elements app
tests/visual          Playwright smoke test and generated screenshots
```

Only the playground follows this repo's lint and formatting standards. The model apps are excluded in `biome.jsonc` so their code stays byte-for-byte as generated.

## UI notes

The playground uses shadcn components and semantic Tailwind tokens — `bg-background`, `text-muted-foreground`, `border-border` and component variants. It deliberately draws nothing over the viewport except a load state, since each model app renders its own title, HUD and element navigation.

The selected model is stored in the URL with the simplest `nuqs` `useQueryState` flow.

## Resources

- [Base UI](https://base-ui.com/) — unstyled, accessible React component primitives.
