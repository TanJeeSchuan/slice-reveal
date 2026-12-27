// The "average by two, played backwards" part. A summed-area table gives the
// mean colour of any rectangle in constant time, whatever the block layout.

const MAX_SIDE = 1024;
const TO_LINEAR = Float64Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

/** source: anything drawImage takes. crop: 'square' or 'whole'. */
export function prepareImage(source, crop) {
  const sw = source.width;
  const sh = source.height;
  const side = Math.min(sw, sh);
  // Very long images would make a sliver of a slab, so keep them within 2:1.
  const cw = crop === 'square' ? side : Math.min(sw, sh * 2);
  const ch = crop === 'square' ? side : Math.min(sh, sw * 2);
  const scale = MAX_SIDE / Math.max(cw, ch);
  const w = Math.max(1, Math.round(cw * scale));
  const h = Math.max(1, Math.round(ch * scale));

  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff'; // transparent areas read as white
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, (sw - cw) / 2, (sh - ch) / 2, cw, ch, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;

  const stride = (w + 1) * 3;
  const sum = new Float64Array(stride * (h + 1));
  for (let y = 0; y < h; y++) {
    const run = [0, 0, 0];
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        run[c] += TO_LINEAR[px[(y * w + x) * 4 + c]];
        sum[(y + 1) * stride + (x + 1) * 3 + c] = sum[y * stride + (x + 1) * 3 + c] + run[c];
      }
    }
  }

  return {
    aspect: w / h,
    /** Mean linear RGB of the area u0..u1, v0..v1 (0..1, v down), written to out[at..at+2]. */
    average(u0, u1, v0, v1, out, at) {
      const x0 = Math.min(w - 1, Math.round(u0 * w));
      const x1 = Math.max(x0 + 1, Math.round(u1 * w));
      const y0 = Math.min(h - 1, Math.round(v0 * h));
      const y1 = Math.max(y0 + 1, Math.round(v1 * h));
      const area = (x1 - x0) * (y1 - y0);
      for (let c = 0; c < 3; c++) {
        out[at + c] =
          (sum[y1 * stride + x1 * 3 + c] - sum[y0 * stride + x1 * 3 + c] -
            sum[y1 * stride + x0 * 3 + c] + sum[y0 * stride + x0 * 3 + c]) / area;
      }
    },
  };
}

/** Something to look at before the first image is chosen. */
export function sampleImage() {
  const s = 1024;
  const c = new OffscreenCanvas(s, s);
  const g = c.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 0, 640);
  sky.addColorStop(0, '#2b3a67');
  sky.addColorStop(0.55, '#e0736a');
  sky.addColorStop(1, '#ffd08a');
  g.fillStyle = sky;
  g.fillRect(0, 0, s, s);
  g.fillStyle = '#fff1c9';
  g.beginPath();
  g.arc(640, 470, 130, 0, 7);
  g.fill();
  const ridge = (color, base, amp, f, p) => {
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(0, s);
    for (let x = 0; x <= s; x += 8) g.lineTo(x, base - amp * (Math.sin(x * f + p) + 0.5 * Math.sin(x * f * 2.3 + p * 2)));
    g.lineTo(s, s);
    g.fill();
  };
  ridge('#8d4a6b', 600, 60, 0.008, 1);
  ridge('#4d2f55', 720, 55, 0.006, 3.4);
  ridge('#1f1a38', 860, 45, 0.009, 0.3);
  return c;
}
