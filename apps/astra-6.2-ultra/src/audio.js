// The gallery soundscape is synthesized locally and starts only on demand.
export function createAmbience() {
  let context, master, filter;
  let enabled = false, paused = false, selected = -1;
  const cutoff = [950, 1500, 310, 2200];
  function sync() {
    if (!context) return;
    master.gain.setTargetAtTime(enabled && !paused ? .12 : 0, context.currentTime, .25);
    filter.frequency.setTargetAtTime(cutoff[selected] ?? 700, context.currentTime, .4);
  }
  async function toggle() {
    if (!context) {
      context = new AudioContext();
      master = context.createGain();
      master.gain.value = 0;
      master.connect(context.destination);
      filter = context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = .35;
      filter.connect(master);
      const buffer = context.createBuffer(1, context.sampleRate * 6, context.sampleRate);
      const samples = buffer.getChannelData(0);
      let brown = 0;
      for (let i = 0; i < samples.length; i++) {
        brown = (brown + (Math.random() * 2 - 1) * .045) / 1.045;
        samples[i] = brown * 2 + (Math.random() - .5) * .09;
      }
      const source = context.createBufferSource();
      source.buffer = buffer; source.loop = true; source.connect(filter); source.start();
      const sweep = context.createOscillator(), amount = context.createGain();
      sweep.frequency.value = .095; amount.gain.value = 120;
      sweep.connect(amount).connect(filter.frequency); sweep.start();
    }
    await context.resume();
    enabled = !enabled;
    sync();
    return enabled;
  }
  return { toggle, select(i) { selected = i; sync(); }, pause(value) { paused = value; sync(); } };
}
