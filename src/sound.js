// Chops layered from recorded samples (Kenney's RPG pack, CC0; see sounds/LICENSE.txt).
import chopUrl from './sounds/chop.wav?url';
import drawUrl from './sounds/draw.wav?url';
import thudUrl from './sounds/thud.wav?url';
import tickUrl from './sounds/tick.wav?url';
import { clamp01 } from './timeline.js';

const RATE = 48000;
let samples;

async function loadSamples() {
  const ctx = new OfflineAudioContext(1, 1, RATE);
  const load = async (url) => {
    const buffer = await ctx.decodeAudioData(await (await fetch(url)).arrayBuffer());
    const d = buffer.getChannelData(0);
    let peak = 0;
    for (const v of d) peak = Math.max(peak, Math.abs(v));
    // The recordings have a lead-in; `hit` is where the impact really starts.
    const hit = Math.max(0, d.findIndex((v) => Math.abs(v) > peak * 0.35) / RATE - 0.002);
    return { buffer, hit, level: 1 / peak };
  };
  const [chop, thud, tick, draw] = await Promise.all([chopUrl, thudUrl, tickUrl, drawUrl].map(load));
  return { chop, thud, tick, draw };
}

function random(seed) {
  return () => (seed = (seed * 16807) % 2147483647) / 1073741823.5 - 1; // -1..1
}

/** Mixes the whole soundtrack ahead of time, for both preview and export. */
export async function renderSound(tl) {
  samples ??= loadSamples();
  const { chop, thud, tick, draw } = await samples;
  const ctx = new OfflineAudioContext(2, Math.ceil(tl.duration * RATE), RATE);
  const vary = random(4242);

  const limiter = new DynamicsCompressorNode(ctx, { threshold: -9, knee: 6, ratio: 8, attack: 0.002, release: 0.09 });
  const master = new GainNode(ctx, { gain: 0.8 });
  limiter.connect(master).connect(ctx.destination);

  // A short, quiet room so the chops don't sound pasted on.
  const ir = ctx.createBuffer(2, RATE * 0.22, RATE);
  for (const c of [0, 1]) {
    const d = ir.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] = vary() * Math.exp(-i / (RATE * 0.04));
  }
  const room = new ConvolverNode(ctx, { buffer: ir });
  room.connect(new GainNode(ctx, { gain: 0.16 })).connect(limiter);

  const hit = (sample, at, { gain, rate, tail, pan = 0, fromStart = false }) => {
    const src = new AudioBufferSourceNode(ctx, { buffer: sample.buffer, playbackRate: rate });
    const env = new GainNode(ctx, { gain: gain * sample.level });
    env.gain.setValueAtTime(gain * sample.level, at + tail * 0.3);
    env.gain.linearRampToValueAtTime(0, at + tail);
    const out = src.connect(env).connect(new StereoPannerNode(ctx, { pan }));
    out.connect(limiter);
    out.connect(room);
    src.start(at, fromStart ? 0 : sample.hit);
    src.stop(at + tail);
  };

  hit(draw, Math.max(0, tl.cuts[0].t - 1), { gain: 0.22, rate: 1.05, tail: 0.42, fromStart: true });

  tl.cuts.forEach((cut, i) => {
    const near = tl.cuts[i + 1]?.pass === cut.pass ? tl.cuts[i + 1].t - cut.t : 0.3;
    const fine = clamp01(Math.log2(cut.n) / 6); // 0 for the first cuts, 1 for the tiny ones
    const tail = Math.min(0.3, Math.max(0.055, near * 1.6));
    const rate = (0.84 + 0.46 * fine) * (1 + vary() * 0.05);
    const gain = (0.8 - 0.42 * fine) * (1 + vary() * 0.14);
    const pan = cut.axis === 'v' ? (cut.pos - 0.5) * 0.7 : 0;
    hit(chop, cut.t, { gain, rate, tail, pan });
    hit(thud, cut.t, { gain: gain * 0.7 * (1 - fine * 0.6), rate: rate * 0.85, tail, pan });
    hit(tick, cut.t, { gain: gain * 0.18, rate: rate * 1.1, tail: Math.min(tail, 0.09), pan });
  });

  const mixed = await ctx.startRendering();
  // Inaudible noise (about -86 dB). Without it, the WASM AAC encoder loops forever
  // on the near-silent decay between chops.
  for (const c of [0, 1]) {
    const d = mixed.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] += vary() * 5e-5;
  }
  return mixed;
}
