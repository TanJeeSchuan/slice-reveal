import { exportVideo } from './export.js';
import { prepareImage, sampleImage } from './image.js';
import { Stage } from './scene.js';
import { renderSound } from './sound.js';
import { buildTimeline } from './timeline.js';

const $ = (id) => document.getElementById(id);
const form = $('options');
const stage = new Stage($('view'));

let source = sampleImage();
let name = 'sample';
let tl;
let audio = null; // rebuilt lazily: only playing with sound or exporting needs it
let time = Infinity; // start on the finished picture
let playing = null;
let job = null;
let audioCtx;
let premix;

function options() {
  const data = new FormData(form);
  const [width, height] = data.get('size').split('x').map(Number);
  return {
    crop: data.get('crop'), width, height,
    passes: Number(data.get('passes')), speed: Number(data.get('speed')),
    title: data.get('title'), sound: data.has('sound'),
  };
}

function rebuild() {
  const o = options();
  const wasAtEnd = !tl || time >= tl.duration;
  const progress = tl ? time / tl.duration : 1;
  const image = prepareImage(source, o.crop);
  tl = buildTimeline({ aspect: image.aspect, passes: o.passes, speed: o.speed, hasTitle: Boolean(o.title.trim()) });
  audio = null;
  stage.configure({ image, timeline: tl, title: o.title, width: o.width, height: o.height });
  stage.canvas.style.setProperty('--ratio', o.width / o.height);
  $('passesOut').textContent = `${tl.cols} × ${tl.rows} blocks`;
  $('speedOut').textContent = `${tl.duration.toFixed(1)} s`;
  $('seek').max = tl.duration;
  show(wasAtEnd ? tl.duration : progress * tl.duration);
  // Mixing takes a second or two, so do it before Play is pressed.
  clearTimeout(premix);
  premix = setTimeout(() => o.sound && soundtrack(), 400);
}

function show(t) {
  time = Math.min(tl.duration, Math.max(0, t));
  stage.render(time, !playing);
  $('seek').value = time;
  $('clock').textContent = `${time.toFixed(1)} / ${tl.duration.toFixed(1)} s`;
}

// ---- playback ----

function pause() {
  if (!playing) return;
  cancelAnimationFrame(playing.raf);
  playing.node?.stop();
  playing = null;
  $('play').textContent = 'Play';
}

const soundtrack = () => (audio ??= renderSound(tl)); // a promise, reused until something changes

async function play() {
  pause();
  if (time >= tl.duration - 0.01) time = 0;
  audioCtx ??= new AudioContext();
  audioCtx.resume();
  const run = { raf: 0, node: null };
  playing = run;
  $('play').textContent = 'Pause';
  const from = time;
  if (options().sound) {
    const buffer = await soundtrack();
    if (playing !== run) return; // paused or changed while mixing
    run.node = audioCtx.createBufferSource();
    run.node.buffer = buffer;
    run.node.connect(audioCtx.destination);
    run.node.start(0, from);
  }
  const began = performance.now();
  const tick = () => {
    show(from + (performance.now() - began) / 1000);
    if (time >= tl.duration) {
      pause();
      show(time); // redraw the last frame in fine mode
    } else run.raf = requestAnimationFrame(tick);
  };
  run.raf = requestAnimationFrame(tick);
}

$('play').addEventListener('click', () => {
  if (!playing) return play();
  pause();
  show(time);
});
$('seek').addEventListener('input', (e) => {
  pause();
  show(Number(e.target.value));
});

// ---- choosing an image ----

async function load(file) {
  if (!file || job) return;
  try {
    source = await createImageBitmap(file);
  } catch {
    $('filename').textContent = `Couldn't read ${file.name || 'that'} as an image. Try a JPEG, PNG or WebP.`;
    return;
  }
  name = (file.name || 'pasted').replace(/\.[^.]+$/, '');
  $('filename').textContent = file.name || 'Pasted image';
  pause();
  time = Infinity;
  rebuild();
}

$('file').addEventListener('change', (e) => load(e.target.files[0]));
addEventListener('paste', (e) => load([...e.clipboardData.files].find((f) => f.type.startsWith('image/'))));
addEventListener('dragover', (e) => {
  e.preventDefault();
  document.body.classList.add('dropping');
});
addEventListener('dragleave', (e) => e.relatedTarget || document.body.classList.remove('dropping'));
addEventListener('drop', (e) => {
  e.preventDefault();
  document.body.classList.remove('dropping');
  load(e.dataTransfer.files[0]);
});

form.addEventListener('input', (e) => {
  if (e.target.type === 'file') return;
  pause();
  if (e.target.name !== 'sound') rebuild();
});

// ---- export ----

function setBusy(busy) {
  for (const el of document.querySelectorAll('input, #play')) el.disabled = busy;
  $('export').textContent = busy ? 'Cancel' : 'Export MP4';
  $('progress').hidden = !busy;
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (job) return job.abort();
  pause();
  const o = options(); // read before the inputs are disabled
  const back = time;
  job = new AbortController();
  setBusy(true);
  $('status').textContent = 'Rendering…';
  try {
    const { blob, codec } = await exportVideo({
      stage, duration: tl.duration, fps: 60, signal: job.signal,
      audio: o.sound ? await soundtrack() : null,
      onProgress: (p) => ($('progress').value = p),
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${name}-sliced.mp4`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    document.body.dataset.codec = codec;
    const note = codec === 'avc' ? '' : ` This browser can't write H.264, so it used ${codec.toUpperCase()}; some sites may reject it.`;
    $('status').textContent = `Saved ${a.download} (${(blob.size / 1e6).toFixed(1)} MB).${note}`;
  } catch (err) {
    $('status').textContent = job.signal.aborted ? 'Export cancelled.' : `Export failed: ${err.message}`;
  } finally {
    job = null;
    setBusy(false);
    show(back);
  }
});

rebuild();
document.body.dataset.ready = 'true';
Object.assign(window, { sliceReveal: { show, get duration() { return tl.duration; } } });
