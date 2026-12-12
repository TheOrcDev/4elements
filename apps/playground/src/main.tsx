import { ArrowSquareOutIcon } from "@phosphor-icons/react";
import { Analytics } from "@vercel/analytics/react";
import { useQueryState } from "nuqs";
import { NuqsAdapter } from "nuqs/adapters/react";
import { StrictMode, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { AstraShowcase } from "@/components/astra-showcase";
import { GithubStars } from "@/components/github-stars";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import "./styles.css";

const REPO = "TheOrcDev/4elements";
const showcaseId = "gpt-6.3-astra";

type ModelName =
  | "opus-5"
  | "kimi-k3"
  | "grok-4.5"
  | "fable-5"
  | "sol-ultra"
  | "terra-ultra"
  | "luna-extra-high"
  | "gpt-5.5"
  | "sonnet-5"
  | "grok-4.6"
  | "glm-5.2"
  | "gemini-3.7-flash"
  | "fable-5.1"
  | "gemini-3.8-flash"
  | "gpt-6-astra"
  | "grok-4.7"
  | "gpt-6-sol"
  | "gpt-6-luna"
  | "opus-5.5"
  | "sonnet-5.5"
  | "gpt-6.1-sol"
  | "sol-6.2-ultra"
  | "astra-6.2-ultra"
  | "astra-6.3-max"
  | typeof showcaseId
  | "haiku-5.5"
  | "muse-wonder"
  | "fable-5.2"
  | "gemini-4-argon"
  | "gemini-4-carbon-high"
  | "neon-4-extra-high";

type ModelProvider =
  | "openai"
  | "anthropic"
  | "google"
  | "grok"
  | "meta"
  | "other";

interface ProviderOption {
  label: string;
  value: ModelProvider;
}

const providerOptions: readonly ProviderOption[] = [
  { label: "OpenAI", value: "openai" },
  { label: "Anthropic", value: "anthropic" },
  { label: "Google", value: "google" },
  { label: "Grok", value: "grok" },
  { label: "Meta", value: "meta" },
  { label: "Other", value: "other" },
] as const;

interface ModelOption {
  /** Other models the run delegated to, when it did not work alone. */
  builtWith?: string;
  controls: string;
  /** Reported run cost, when the entry records one. */
  cost?: string;
  /** Wall-clock time the model took to produce its app. */
  duration: string;
  /**
   * Reasoning setting the run used, and what it is called there. That is the
   * highest the model offers unless effortDetail says otherwise.
   */
  effort: string;
  effortDetail: string;
  label: string;
  provider: ModelProvider;
  summary: string;
  value: ModelName;
}

const modelOptions: readonly ModelOption[] = [
  {
    label: "Opus 5",
    value: "opus-5",
    provider: "anthropic",
    effort: "Max",
    effortDetail: "Thinking effort: max",
    duration: "47m",
    summary:
      "Fire, water, earth and air share one stage, each on its own custom GLSL shader — a volumetric raymarched flame, a refracting swell, ridged terrain with magma in the cracks, and 50k particles integrating a curl field.",
    controls: "Drag to orbit, scroll to zoom, click an element to fly to it.",
  },
  {
    label: "Kimi K3",
    value: "kimi-k3",
    provider: "other",
    effort: "Max",
    effortDetail: "reasoning_effort: max",
    duration: "70m",
    summary:
      "Four procedural elemental worlds you move between, each with its own shaders, GPU particles and bloom pass.",
    controls: "Nav buttons or keys 1–4 / ← →, drag to orbit, scroll to zoom.",
  },
  {
    label: "Grok 4.5",
    value: "grok-4.5",
    provider: "grok",
    effort: "High",
    effortDetail: "reasoning_effort: high",
    duration: "5m 37s",
    summary:
      "One stage holding GPU particle flames, a vortex field with wind ribbons, a multi-wave water surface with caustics, and displaced rock with crystal spikes — finished with unreal bloom and ACES tone mapping.",
    controls:
      "Nav buttons or click an element to focus, drag to orbit, scroll to zoom.",
  },
  {
    label: "Fable 5",
    value: "fable-5",
    provider: "anthropic",
    effort: "Max",
    effortDetail: "Thinking effort: max",
    duration: "16m",
    summary:
      "One interactive scene for all four elements, built on custom GLSL shaders, GPU particles and bloom post-processing.",
    controls:
      "Keys 1–4 or click an element to summon it, 0 or Esc for the full view, drag to orbit, scroll to zoom.",
  },
  {
    label: "Sol Ultra",
    value: "sol-ultra",
    provider: "openai",
    effort: "Ultra",
    effortDetail: "Effort tier: ultra",
    duration: "25m",
    summary:
      "A field-guide study of the four elements, each with its own bloom-lit Three.js composition, reached from a guide along the bottom of the frame.",
    controls:
      "Keys 1–4 or the field guide to select an element, arrow keys to move between them, Esc or O for the overview, drag to orbit, scroll to zoom.",
  },
  {
    label: "Terra Ultra",
    value: "terra-ultra",
    provider: "openai",
    effort: "Ultra",
    effortDetail: "Effort tier: ultra",
    duration: "8m 41s",
    summary:
      "A sanctum giving each element its own procedural form: ascending embers over a pulsing core, orbiting wind ribbons, a refractive sapphire orb ringed by waves, and levitating faceted stone veined with crystal.",
    controls: "Drag to orbit, scroll to zoom, and use the element controls.",
  },
  {
    label: "Luna Extra High",
    value: "luna-extra-high",
    provider: "openai",
    effort: "Extra High",
    effortDetail: "Effort tier: extra high",
    duration: "8m 46s",
    summary:
      "A field-guide atlas holding all four specimens in one grid, each its own live geometry, with a side panel selecting the active force and reading out its state, energy and range.",
    controls:
      "Select a force from the panel to change specimen, drag to orbit, scroll to zoom, reset view to recentre.",
  },
  {
    label: "GPT 5.5",
    value: "gpt-5.5",
    provider: "openai",
    effort: "Extra High",
    effortDetail: "Effort tier: extra high",
    duration: "9m 59s",
    summary:
      "Four plinths strung along one lit path, each holding an element built from custom shader materials and instanced point systems, composited through an unreal bloom pass.",
    controls: "Pick an element to focus it, drag to orbit, scroll to zoom.",
  },
  {
    label: "Sonnet 5",
    value: "sonnet-5",
    provider: "anthropic",
    effort: "Max",
    effortDetail: "Thinking effort: max",
    duration: "17m",
    summary:
      "The four elements set against a starfield, each on its own shader material and particle system, composited through an unreal bloom pass.",
    controls:
      "Click to begin, click an element to focus it, drag to orbit, scroll to zoom.",
  },
  {
    label: "Grok 4.6",
    value: "grok-4.6",
    provider: "grok",
    effort: "High",
    effortDetail: "reasoning_effort: high",
    duration: "4m 26s",
    summary:
      "A cinematic sanctum holding all four elements, with a dock for focusing each one in turn.",
    controls:
      "Dock buttons or keys 1–4 to focus an element, 0 for the overview, drag to orbit, scroll to zoom.",
  },
  {
    label: "GLM 5.2",
    value: "glm-5.2",
    provider: "other",
    effort: "Max",
    effortDetail: "Effort tier: max",
    duration: "8m 27s",
    summary:
      "An invocation of the four elements on one stage, each raised from its own shader material and particle system, composited through an unreal bloom pass.",
    controls:
      "Keys 1–5 or click an element to focus it, All for the full view, drag to orbit, scroll to zoom.",
  },
  {
    label: "Gemini 3.7 Flash",
    value: "gemini-3.7-flash",
    provider: "google",
    effort: "High",
    effortDetail: "thinking_level: high",
    duration: "28m 20s",
    summary:
      "A nexus holding the four elements plus a fifth fusion form, each on its own TypeScript shader module, with a camera controller, post-processing chain and generated audio.",
    controls:
      "Use the overlay to move between elements, drag to orbit, scroll to zoom.",
  },
  {
    label: "Fable 5.1",
    value: "fable-5.1",
    provider: "anthropic",
    effort: "Max",
    effortDetail: "Thinking effort: max",
    duration: "39m 1s",
    summary:
      "One environment holding all four elements, each on its own shader module over a shared noise field, with an overview you can fly back out to.",
    controls:
      "Pick an element to fly to it, Overview to pull back, drag to orbit, scroll to zoom.",
  },
  {
    label: "Gemini 3.8 Flash",
    value: "gemini-3.8-flash",
    provider: "google",
    effort: "High",
    effortDetail: "thinking_level: high",
    duration: "35m 56s",
    summary:
      "Four elements ringing a central catalyst they channel energy beams into, each its own shader module, with a convergence view, cinematic orbit and generated audio.",
    controls:
      "Pick an element or Convergence to change view, space to cast a surge, drag to orbit, scroll to zoom.",
  },
  {
    label: "GPT-6 Astra",
    value: "gpt-6-astra",
    provider: "openai",
    effort: "Ultra",
    effortDetail: "Effort tier: ultra",
    duration: "21m 52s",
    summary:
      "An observatory framing the four elements as an editorial study, with a card index, an atmosphere slider driving element intensity, and pause and reset over a live FPS readout.",
    controls:
      "Keys 1–4 or the cards to focus an element, Esc to return, space to pause, drag to orbit, scroll to zoom.",
  },
  {
    label: "Grok 4.7",
    value: "grok-4.7",
    provider: "grok",
    effort: "Extra High",
    effortDetail: "Effort tier: extra high",
    duration: "29m 15s",
    summary:
      "All four elements alive in one dark chamber, each raised on its own pedestal from custom GLSL materials.",
    controls:
      "Pick an element or All to change view, click an element to focus it, drag to orbit, scroll to move closer.",
  },
  {
    label: "GPT-6 Sol",
    value: "gpt-6-sol",
    provider: "openai",
    effort: "Extra High",
    effortDetail: "Effort tier: extra high",
    duration: "7m 6s",
    summary:
      "An editorial collection of the four forces under their Latin names, each card holding its own live 3D form you can drag, opening into a detail view of its qualities.",
    controls:
      "Drag a form to explore it in 3D, open a card for its detail view, Escape to close.",
  },
  {
    label: "GPT-6 Luna",
    value: "gpt-6-luna",
    provider: "openai",
    effort: "Extra High",
    effortDetail: "Effort tier: extra high",
    duration: "10m 31s",
    summary:
      "An atlas of field notes on the four elements, each a live specimen with its own reading of the qualities that define it.",
    controls:
      "Pick an element from the index or use the arrow keys, drag to orbit, scroll to zoom.",
  },
  {
    label: "GPT-6.1 Sol",
    value: "gpt-6.1-sol",
    provider: "openai",
    effort: "Ultra",
    effortDetail: "Effort tier: ultra",
    duration: "13m 22s",
    summary:
      "Four procedural sculptures shown one at a time on a shared plinth, each beside its Latin name, qualities and a reference reading, with intensity and motion sliders, a PNG snapshot and an optional procedural ambience.",
    controls:
      "Pick a card or press 1–4 to switch sculpture, drag to orbit, scroll to zoom, Space to pause.",
  },
  {
    label: "Sol 6.2 Ultra",
    value: "sol-6.2-ultra",
    provider: "openai",
    effort: "Ultra",
    effortDetail: "Effort tier: ultra",
    duration: "14m 16s",
    summary:
      "Elementa displays four sculptures on brass-trimmed plinths: volumetric flames, a breaking wave, fractured rock, and a swirling tornado.",
    controls:
      "Click a sculpture or press 1–4 for a close-up, Esc for the overview, drag to orbit, scroll or pinch to zoom, Space to pause.",
  },
  {
    label: "Astra 6.2 Ultra",
    value: "astra-6.2-ultra",
    provider: "openai",
    effort: "Ultra",
    effortDetail: "Effort tier: ultra",
    duration: "39m 53s",
    summary:
      "Elemental Atlas exhibits a flame rising from hot coals, a curling wave with airborne spray, a floating alpine crag and a funnel of mist on four machined graphite plinths.",
    controls:
      "Click a sculpture or press 1–4 to inspect it. Drag to rotate, press Esc to return to the gallery, or use Space to pause and resume.",
  },
  {
    label: "Astra 6.3 Max",
    value: "astra-6.3-max",
    provider: "openai",
    effort: "Max",
    effortDetail: "Effort tier: max",
    duration: "11m 9s",
    summary:
      "A flame sheds sparks beside a sphere of splashing water, a mossy rock and swirling ribbons of air. Each sculpture has its own sound in close-up.",
    controls:
      "Click an element or press 1–4 to explore it. Drag to rotate, use ← and → to switch elements, and press Esc to return. Space pauses motion and M toggles sound.",
  },
  {
    label: "Leviathan",
    value: showcaseId,
    provider: "openai",
    effort: "Max",
    effortDetail: "Effort tier: max",
    duration: "12m 35s",
    summary:
      "Leviathan carries a forest through the clouds. Koi swim up its waterfalls, gulls circle its breath and its tail burns like a comet.",
    controls:
      "Click an element or press 1–4, Esc for the overview. Drag to orbit, scroll or pinch to zoom, hold to awaken. T tours, M toggles sound and Space pauses.",
  },
  {
    label: "Opus 5.5",
    value: "opus-5.5",
    provider: "anthropic",
    effort: "Max",
    effortDetail: "Thinking effort: max",
    duration: "1h 48m",
    summary:
      "A sanctum of the four classical elements, each paired with its Platonic solid and its qualities, built on its own camera rig, sky, lighting, post-processing and soundscape.",
    controls:
      "Click an element or press 1–4 to focus it, Esc to return to the sanctum, drag to orbit, scroll to zoom.",
  },
  {
    label: "Sonnet 5.5",
    value: "sonnet-5.5",
    provider: "anthropic",
    effort: "Max",
    effortDetail: "Thinking effort: max",
    duration: "1h 6m 1s",
    summary:
      "Four procedural shrines on a moonlit plaza: a raymarched flame, a refractive water orb over a reflecting pool, a cyclone of wind streaks, and a floating earth island with a grass meadow, tied together by a central nexus crystal.",
    controls:
      "Use the dock or press 1–5 to fly between shrines, press and hold a shrine to unleash it, Esc for the overview, drag to orbit, scroll to zoom.",
  },
  {
    label: "Haiku 5.5",
    value: "haiku-5.5",
    provider: "anthropic",
    effort: "Ultra",
    effortDetail: "Effort tier: ultra",
    duration: "3h 32m",
    builtWith: "20+ Opus 5.5 subagents",
    summary:
      "Each element is its own scene with its own camera and lighting: a raymarched flame over a hearth, a streamline vortex with travelling light pulses, a Gerstner ocean with foam and sun glitter, and a stratified butte under soft shadows.",
    controls:
      "Use the pills or press 1–4 to switch element, drag to orbit, scroll to zoom, Space to pause, A for auto-orbit, R to reset the camera.",
  },
  {
    label: "Muse Wonder",
    value: "muse-wonder",
    provider: "meta",
    effort: "High",
    effortDetail: "reasoning effort: high, one below its top setting, xhigh",
    duration: "3m 44s",
    summary:
      "Four shader orbs on glowing pedestals under one starfield: a plasma ball wrapped in flame particles, a fresnel wave shell with orbiting droplets, a low-poly planet with crystals and pines, and a glass core inside a tornado of wind particles, all through an unreal bloom pass.",
    controls:
      "Use the dock or press 1–5 to switch view (1 is all four), click an orb to focus it, Esc for the overview, Auto Tour to cycle, drag to orbit, scroll to zoom.",
  },
  {
    label: "Fable 5.2",
    value: "fable-5.2",
    provider: "anthropic",
    effort: "Max",
    effortDetail: "Thinking effort: max",
    duration: "14h 22m",
    builtWith:
      "28 Fable 5.2 subagents, then Opus 5.5 with 9 for the last 3h 48m",
    summary:
      "One dusk scene on a mirror-flat film of water: a raymarched pyre, a ray-traced column of open sea, a levitating monolith split around an amethyst geode and a volumetric tornado under its own storm cloud, each lighting, reflecting in and rippling the same water, with camera flights, a tour and a procedural soundscape.",
    controls:
      "Click an element or press 1–4 to fly to it, 0 or Esc for the overview, drag to orbit, scroll to zoom, T for the tour, M for sound, Q for quality, ? for every key.",
  },
  {
    label: "Gemini 4 Argon",
    value: "gemini-4-argon",
    provider: "google",
    effort: "High",
    effortDetail: "thinking_level: high",
    duration: "5m",
    summary:
      "Four shrines — a ridged magma core, a Gerstner water orb, a crystal-veined monolith and nested tornado funnels — channel shader energy and GPU particles into a central aether merkaba, through an unreal bloom pass.",
    controls:
      "Use the dock or press 1–6 to focus a shrine, click a label to fly to it, drag to orbit, scroll to zoom, Space to trigger a surge.",
  },
  {
    label: "Gemini 4 Carbon High",
    value: "gemini-4-carbon-high",
    provider: "google",
    effort: "High",
    effortDetail: "thinking_level: high",
    duration: "29m",
    summary:
      "Four outdoor realms in a 2×2 view: a volcanic lava canyon, a coastal waterfall cove, a sunlit alpine meadow, and a high mountain summit above a cloud sea, with a guided tour, nature audio and an unreal bloom pass.",
    controls:
      "Click a realm or press 1–4 to enter it, 0 or Esc for all realms, drag to orbit, scroll to zoom, T for the tour, M for audio, H to hide the UI, Q for quality, Space for a surge.",
  },
  {
    label: "Neon 4 Extra High",
    value: "neon-4-extra-high",
    provider: "google",
    effort: "Extra High",
    effortDetail: "thinking_level: extra high",
    duration: "59m",
    cost: "$112",
    summary:
      "Aetherium holds Fire, Water, Earth and Air around a central Confluence Nexus in a floating obsidian Elemental Sanctum, with intensity sliders, quality tiers and optional procedural audio.",
    controls:
      "Drag to orbit, scroll to zoom, press 1–6 for camera presets, S to surge, T for the cinematic tour, Space to pause, H to hide the HUD.",
  },
] as const;

const defaultModel: ModelName = "opus-5";

function isModelName(value: string): value is ModelName {
  return modelOptions.some((model) => model.value === value);
}

function isModelProvider(value: string): value is ModelProvider {
  return providerOptions.some((provider) => provider.value === value);
}

function getModelProvider(model: ModelName): ModelProvider {
  return (
    modelOptions.find((option) => option.value === model)?.provider ?? "other"
  );
}

function App() {
  const [modelQuery, setModelQuery] = useQueryState("model", {
    defaultValue: defaultModel,
    clearOnDefault: false,
  });
  const selectedModel = isModelName(modelQuery) ? modelQuery : defaultModel;
  const isShowcase = selectedModel === showcaseId;
  const [returnModel, setReturnModel] = useState<ModelName>("astra-6.3-max");
  const stage = useRef<HTMLElement>(null);
  const activeModel =
    modelOptions.find((model) => model.value === selectedModel) ??
    modelOptions[0];
  const [isSceneReady, setIsSceneReady] = useState(false);
  // Follows the selected model, so a deep link opens on the right provider tab,
  // but can be moved on its own to browse other providers.
  const [selectedProvider, setSelectedProvider] = useState<ModelProvider>(() =>
    getModelProvider(selectedModel)
  );
  const filteredModelOptions = modelOptions.filter(
    (model) => model.value !== showcaseId && model.provider === selectedProvider
  );

  const sceneUrl = `${import.meta.env.BASE_URL}models/${selectedModel}/index.html`;

  const loadModel = (model: string) => {
    if (isModelName(model)) {
      setIsSceneReady(false);
      setModelQuery(model);
      setSelectedProvider(getModelProvider(model));
    }
  };

  const toggleShowcase = () => {
    if (isShowcase) {
      loadModel(returnModel);
    } else {
      setReturnModel(selectedModel);
      loadModel(showcaseId);
    }
    if (window.matchMedia("(max-width: 47.99rem)").matches) {
      // The provider grid above the scene can change height on selection.
      requestAnimationFrame(() =>
        stage.current?.scrollIntoView({ block: "end" })
      );
    }
  };

  const filterByProvider = (provider: string) => {
    if (isModelProvider(provider)) {
      setSelectedProvider(provider);
    }
  };

  return (
    <main className="grid min-h-dvh w-full grid-cols-1 bg-background text-foreground md:grid-cols-[minmax(320px,390px)_minmax(0,1fr)]">
      <aside className="flex h-auto min-h-[42dvh] flex-col gap-5 overflow-auto border-border border-b bg-card p-6 text-card-foreground md:h-dvh md:border-r md:border-b-0">
        <header className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="font-heading font-semibold text-3xl leading-none tracking-normal">
              4 Elements
            </h1>
            <span className="font-bold text-muted-foreground text-xs uppercase tracking-normal">
              3D scene benchmark
            </span>
          </div>
          <GithubStars repo={REPO} />
        </header>

        <AstraShowcase active={isShowcase} onToggle={toggleShowcase} />

        <Separator />

        <section className="flex flex-col gap-3">
          <h2 className="font-semibold text-sm">Model</h2>
          <Tabs onValueChange={filterByProvider} value={selectedProvider}>
            <TabsList
              aria-label="Model provider filter"
              className="grid-flow-row grid-cols-3"
            >
              {providerOptions.map((provider) => (
                <TabsTrigger
                  className="py-1.5"
                  key={provider.value}
                  value={provider.value}
                >
                  {provider.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <ToggleGroup
            aria-label="Model selector"
            className="grid w-full grid-cols-2"
            data-model={selectedModel}
            onValueChange={loadModel}
            size="sm"
            spacing={2}
            type="single"
            value={selectedModel}
            variant="outline"
          >
            {filteredModelOptions.map((model) => (
              <ToggleGroupItem
                className="w-full min-w-0 shrink truncate px-2 normal-case tracking-normal"
                key={model.value}
                value={model.value}
              >
                {model.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {isShowcase ? (
            <h2 className="font-heading font-semibold text-lg">
              {activeModel.label}
            </h2>
          ) : (
            <dl className="grid grid-cols-2 gap-3 rounded-md border border-border bg-muted/40 px-3 py-2">
              <div className="flex flex-col gap-0.5">
                <dt className="font-bold text-muted-foreground text-xs uppercase tracking-normal">
                  Reasoning
                </dt>
                <dd
                  className="font-medium text-sm"
                  title={activeModel.effortDetail}
                >
                  {activeModel.effort}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className="font-bold text-muted-foreground text-xs uppercase tracking-normal">
                  Time to build
                </dt>
                <dd className="font-medium text-sm">{activeModel.duration}</dd>
              </div>
              {activeModel.cost ? (
                <div className="flex flex-col gap-0.5">
                  <dt className="font-bold text-muted-foreground text-xs uppercase tracking-normal">
                    Cost
                  </dt>
                  <dd className="font-medium text-sm">{activeModel.cost}</dd>
                </div>
              ) : null}
              {activeModel.builtWith ? (
                <div className="col-span-2 flex flex-col gap-0.5">
                  <dt className="font-bold text-muted-foreground text-xs uppercase tracking-normal">
                    Built with
                  </dt>
                  <dd className="font-medium text-sm">
                    {activeModel.builtWith}
                  </dd>
                </div>
              ) : null}
            </dl>
          )}
          <p className="text-muted-foreground text-sm">{activeModel.summary}</p>
        </section>

        <Separator />

        <section className="flex flex-col gap-2">
          <h2 className="font-semibold text-sm">Controls</h2>
          <p className="text-muted-foreground text-sm">
            {activeModel.controls}
          </p>
        </section>

        <Button asChild className="mt-auto w-full" variant="outline">
          <a href={sceneUrl} rel="noopener" target="_blank">
            <ArrowSquareOutIcon aria-hidden="true" data-icon="inline-start" />
            Open {activeModel.label} full screen
          </a>
        </Button>
      </aside>

      <section
        aria-label="Interactive 3D scene viewport"
        className="relative h-[58dvh] min-w-0 bg-background md:h-dvh"
        data-scene-stage
        ref={stage}
      >
        {/* Each model app draws its own title and HUD, so the shell stays out
            of the viewport apart from the load state. */}
        {isSceneReady ? null : (
          <p
            aria-live="polite"
            className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center text-muted-foreground text-sm"
          >
            Loading {activeModel.label}…
          </p>
        )}
        {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: onLoad here is the frame's resource-load event, not a user interaction. */}
        <iframe
          className="h-full w-full border-0"
          key={selectedModel}
          onLoad={() => setIsSceneReady(true)}
          src={sceneUrl}
          title={`${activeModel.label} four elements scene`}
        />
      </section>
    </main>
  );
}

// Vite preview has no Vercel Insights endpoint on loopback.
const isLoopback = ["localhost", "127.0.0.1", "[::1]"].includes(
  window.location.hostname
);
const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Root element not found.");
}

createRoot(rootElement).render(
  <StrictMode>
    <NuqsAdapter>
      <App />
      {isLoopback ? null : <Analytics />}
    </NuqsAdapter>
  </StrictMode>
);
