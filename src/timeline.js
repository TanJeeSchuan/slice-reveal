// Pure timing: which cut happens when, and where the knife is at time t.
// Nothing here touches the DOM or WebGL, so any frame can be computed on its own.

// Seconds between cuts inside a pass, by number of cuts in that pass.
const CUT_INTERVAL = { 1: 0, 2: 0.515, 4: 0.35, 8: 0.22, 16: 0.139, 32: 0.07, 64: 0.038 };
// Pause after pass k, before the first cut of pass k + 1.
const PASS_GAP = [1.07, 0.925, 0.84, 0.745, 0.715, 0.61, 0.595, 0.505, 0.475, 0.43, 0.415, 0.385];
const FIRST_CUT = 1.715;

export const clamp01 = (x) => Math.min(1, Math.max(0, x));
const easeOut = (x) => 1 - (1 - clamp01(x)) ** 3;
const easeInOut = (x) => ((x = clamp01(x)), x * x * (3 - 2 * x));
const mix = (a, b, m) => a + (b - a) * m;

/** aspect = slab width / height. */
export function buildTimeline({ aspect = 1, passes = 13, speed = 1, hasTitle = true }) {
  let rows = 1;
  let cols = 1;
  let t = FIRST_CUT;
  const passList = [];
  const cuts = [];

  for (let k = 0; k < passes; k++) {
    // Always halve the longer side of a cell. Ties go to horizontal cuts.
    const axis = 1 / rows >= (aspect / cols) * 0.999 ? 'h' : 'v';
    const n = axis === 'h' ? rows : cols;
    const step = (CUT_INTERVAL[n] ?? 2.45 / n) / speed;
    const pass = { axis, n, rows, cols, first: cuts.length };
    for (let j = 0; j < n; j++) {
      // Horizontal passes run bottom to top, vertical ones left to right.
      const pos = axis === 'h' ? 1 - (j + 0.5) / n : (j + 0.5) / n;
      cuts.push({ t: t + j * step, axis, n, pos, pass: k });
    }
    passList.push(pass);
    t += (n - 1) * step + (PASS_GAP[k] ?? 0.36) / speed;
    if (axis === 'h') rows *= 2;
    else cols *= 2;
  }

  const lastCut = cuts.at(-1).t;
  return {
    passes: passList,
    cuts,
    rows,
    cols,
    lastCut,
    titleAt: lastCut + 1.4,
    duration: lastCut + (hasTitle ? 5.2 : 3),
  };
}

/** Number of cuts made at or before t. */
export function cutsDone(tl, t) {
  let lo = 0;
  let hi = tl.cuts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tl.cuts[mid].t <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Every cut spans the whole slab, so the blocks are always rows x columns. */
export function gridAt(tl, done) {
  if (done === tl.cuts.length) return { rows: even(tl.rows), cols: even(tl.cols) };
  const pass = tl.passes[tl.cuts[done].pass];
  const inPass = done - pass.first;
  const rows = even(pass.rows);
  const cols = even(pass.cols);
  if (pass.axis === 'h') return { rows: splitSome(rows, (i) => i >= pass.n - inPass), cols };
  return { rows, cols: splitSome(cols, (i) => i < inPass) };
}

const even = (n) => Array.from({ length: n }, (_, i) => [i / n, (i + 1) / n]);
const splitSome = (spans, isCut) =>
  spans.flatMap(([a, b], i) => (isCut(i) ? [[a, (a + b) / 2], [(a + b) / 2, b]] : [[a, b]]));

/** Knife pose. x/z are in slab units (-0.5..0.5), y is blade height, turn is 0 (across) to 1 (toward camera). */
export function knifeAt(tl, t) {
  const place = (cut) =>
    cut.axis === 'h' ? { x: 0, z: cut.pos - 0.5, turn: 0 } : { x: cut.pos - 0.5, z: 0, turn: 1 };
  const next = cutsDone(tl, t);

  if (next === 0) {
    const cut = tl.cuts[0];
    const p = place(cut);
    const left = cut.t - t;
    const arrive = easeOut(1 - (left - 0.35) / 0.8);
    const away = (1 - arrive) * -2.6;
    const y = left > 0.13 ? mix(1.1, 0.6, arrive) : 0.6 * (1 - (1 - left / 0.13) ** 2);
    return { ...p, [cut.axis === 'h' ? 'z' : 'x']: (cut.axis === 'h' ? p.z : p.x) + away, y, visible: left < 1.15 };
  }

  const prev = tl.cuts[next - 1];
  const from = place(prev);
  const u = t - prev.t;

  if (next === tl.cuts.length) {
    const m = clamp01((u - 0.2) / 0.75);
    const slide = m * m * 3;
    return {
      ...from,
      z: from.z - (prev.axis === 'h' ? slide : 0),
      x: from.x + (prev.axis === 'v' ? slide : 0),
      y: easeOut(m * 1.5) * 0.8,
      visible: m < 1,
    };
  }

  const cut = tl.cuts[next];
  const to = place(cut);
  const gap = cut.t - prev.t;
  const hold = gap * 0.26;
  const drop = Math.min(0.12, gap * 0.3);
  const lift = Math.min(0.62, Math.max(0.1, gap * 1.25));
  const m = easeInOut((u - hold) / (gap - drop - hold));
  let y = 0;
  if (u > gap - drop) y = lift * (1 - ((u - gap + drop) / drop) ** 2);
  else if (u > hold) y = lift * easeOut((u - hold) / ((gap - drop - hold) * 0.7));
  return { x: mix(from.x, to.x, m), z: mix(from.z, to.z, m), turn: mix(from.turn, to.turn, m), y, visible: true };
}
