// Render the short transients once. Web Audio can then run the whole mix
// independently of the animation loop, even when frames are expensive.
function particles(context, water) {
  const rate = 22050
  const buffer = context.createBuffer(2, rate * (water ? 17 : 13), rate)
  const left = buffer.getChannelData(0)
  const right = buffer.getChannelData(1)
  for (let start = 0; start < buffer.length; ) {
    const size = Math.random()
    const pan = Math.random() * 0.8 + 0.1
    const volume = water ? 0.008 + 0.07 * size ** 3 : 0.01 + 0.13 * size ** 4
    const decay = water ? 0.007 + size * 0.017 : 0.002 + size * 0.009
    const frequency = (water ? 360 : 670) * 2 ** (2.5 * (1 - size) + Math.random())
    const step = (2 * Math.PI * frequency) / rate
    for (let i = 0; i < decay * rate * 6; i++) {
      const age = i / (rate * decay)
      // Small resonating bubbles rise in pitch. Embers pop with a noisy attack.
      const wave = water
        ? Math.sin(step * i * (1 + 0.035 * age))
        : 0.45 * Math.sin(step * i) + Math.random() * 1.6 - 0.8
      const sample = volume * wave * Math.exp(-age) * Math.min(1, i / 12)
      const index = (start + i) % buffer.length
      left[index] += sample * (1 - pan)
      right[index] += sample * pan
    }
    start += Math.ceil(rate * (0.002 + Math.random() ** 2 * (water ? 0.27 : 0.11)))
  }
  return buffer
}

function buildMix(context) {
  function gain(destination, value) {
    const node = context.createGain()
    node.gain.value = value
    node.connect(destination)
    return node
  }

  function tone(destination, frequency, volume) {
    const osc = context.createOscillator()
    osc.frequency.value = frequency
    osc.connect(gain(destination, volume))
    osc.start()
  }

  function loop(destination, buffer) {
    const source = context.createBufferSource()
    source.buffer = buffer
    source.loop = true
    source.connect(destination)
    source.start(0, Math.random() * buffer.duration)
  }

  const master = gain(context.destination, 0)
  const layers = {
    fire: gain(master, 0),
    air: gain(master, 0),
    water: gain(master, 0),
    earth: gain(master, 0),
  }

  // A quiet open fifth with slowly shifting upper partials.
  const root = 65.406
  const harmonics = [1, 1.5, 2, 3.004, 4.5, 5.995]
  harmonics.forEach((ratio, i) => {
    const pan = context.createStereoPanner()
    pan.pan.value = (i % 2 ? 1 : -1) * i * 0.135
    pan.connect(master)
    const voice = gain(pan, 0.7)
    tone(voice.gain, 0.043 + i * 0.013, 0.3)
    tone(voice, root * ratio, 0.022 / (1 + i))
  })

  const noise = context.createBuffer(2, 22050 * 7, 22050)
  for (let channel = 0; channel < 2; channel++) {
    const samples = noise.getChannelData(channel)
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
  }

  function breeze(destination, type, hz, amount, speed, depth) {
    const filter = context.createBiquadFilter()
    filter.type = type
    filter.frequency.value = hz
    filter.Q.value = type === 'lowpass' ? -3 : 0.9
    tone(filter.frequency, speed, depth)
    filter.connect(gain(destination, amount))
    loop(filter, noise)
  }

  breeze(layers.fire, 'lowpass', 240, 0.28, 0.27, 55)
  loop(layers.fire, particles(context, false))
  breeze(layers.water, 'bandpass', 1100, 0.05, 0.19, 170)
  loop(layers.water, particles(context, true))
  breeze(layers.earth, 'lowpass', 78, 0.85, 0.12, 24)
  tone(layers.earth, root * 0.75, 0.022)
  breeze(layers.air, 'bandpass', 560, 0.095, 0.082, 290)
  breeze(layers.air, 'bandpass', 2400, 0.018, 0.14, 630)
  const gust = gain(master, 0)
  breeze(gust, 'bandpass', 880, 1, 0.18, 320)

  return {
    master,
    focus(name, transition) {
      const now = context.currentTime
      for (const [key, layer] of Object.entries(layers)) {
        const volume = name === null ? 0.23 : name === key ? 1 : 0
        layer.gain.setTargetAtTime(volume, now, 0.28)
      }
      if (transition) {
        gust.gain.cancelScheduledValues(now)
        gust.gain.setTargetAtTime(0.06, now, 0.09)
        gust.gain.setTargetAtTime(0, now + 0.18, 0.23)
      }
    },
  }
}

export function createSound() {
  let context, mix, suspendTimer
  let selected = null
  let enabled = false
  return {
    async setEnabled(on) {
      if (!on && !context) return
      clearTimeout(suspendTimer)
      enabled = on
      if (on) {
        context ??= new AudioContext()
        await context.resume()
        if (!enabled) return
        mix ??= buildMix(context)
        mix.focus(selected, false)
        mix.master.gain.setTargetAtTime(1, context.currentTime, 0.25)
      } else {
        mix?.master.gain.setTargetAtTime(0, context.currentTime, 0.045)
        suspendTimer = setTimeout(() => context.suspend(), 350)
      }
    },
    focus(name) {
      if (name === selected) return
      selected = name
      if (enabled) mix?.focus(name, true)
    },
  }
}
