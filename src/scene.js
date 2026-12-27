import * as THREE from 'three';
import { clamp01, cutsDone, gridAt, knifeAt } from './timeline.js';

const THICK = 0.22; // slab height; its longer side is 2
const LIGHT = new THREE.Vector3(-0.46, 1, -0.24).normalize();
const AMBIENT = new THREE.Color(0.42, 0.36, 0.36); // warm, so shadows go maroon

// ---- blocks ---------------------------------------------------------------

// Rounded box whose radius survives any block size: `position` holds only the
// corner (+-1), and the shader adds size and radius per instance.
function blockGeometry(bevelSteps) {
  const seg = bevelSteps * 2 + 1;
  const box = new THREE.BoxGeometry(1, 1, 1, seg, seg, seg);
  const pos = box.attributes.position;
  const nor = box.attributes.normal;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const corner = [Math.sign(v.x), Math.sign(v.y), Math.sign(v.z)];
    v.set(v.x - (corner[0] * 0.5) / seg, v.y - (corner[1] * 0.5) / seg, v.z - (corner[2] * 0.5) / seg).normalize();
    pos.setXYZ(i, ...corner);
    nor.setXYZ(i, v.x, v.y, v.z);
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = box.index;
  geo.setAttribute('position', pos);
  geo.setAttribute('normal', nor);
  return geo;
}

const BLOCK_VERTEX_HEAD = /* glsl */ `
  attribute vec4 iRect;   // centre x, centre z, width, depth
  attribute vec3 iColor;
  attribute vec2 iSway;
  uniform float uThick, uRadius, uSquash;
  varying vec3 vLocal, vHalf, vBlock, vObjNormal;
  varying float vRadius;
`;
const BLOCK_VERTEX = /* glsl */ `
  vHalf = vec3(iRect.z, uThick, iRect.w) * 0.5;
  vRadius = min(uRadius * min(iRect.z, iRect.w), uThick * 0.44);
  vLocal = position * (vHalf - vRadius) + normal * vRadius;
  vBlock = iColor;
  vObjNormal = normal;
  vec3 transformed = vLocal;
  transformed.y = (transformed.y + vHalf.y) * (1.0 - uSquash);
  transformed.xz *= 1.0 + uSquash * 0.12;
  transformed.xz += iRect.xy + iSway * (0.25 + transformed.y / uThick);
`;

function patchVertex(shader, uniforms) {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${BLOCK_VERTEX_HEAD}`)
    .replace('#include <begin_vertex>', BLOCK_VERTEX);
}

function blockMaterials(uniforms) {
  const material = new THREE.MeshLambertMaterial();
  material.onBeforeCompile = (shader) => {
    patchVertex(shader, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec3 vLocal, vHalf, vBlock, vObjNormal;
        varying float vRadius;
        uniform float uGloss;
        uniform vec3 uLight;
        float dash(vec2 p, vec2 centre, vec2 halfSize) {
          float r = min(halfSize.x, halfSize.y);
          vec2 d = abs(p - centre) - (halfSize - r);
          float s = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
          float w = max(fwidth(s), 1e-5);
          // Fade out rather than flicker once a dash is thinner than a pixel.
          return (1.0 - smoothstep(-w, w * 0.6, s)) * min(1.0, 2.0 * r / w);
        }`,
      )
      .replace('#include <color_fragment>', 'diffuseColor.rgb = vBlock;')
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
        vec3 n = normalize(vObjNormal);
        float bevel = 1.0 - smoothstep(0.9, 0.999, n.y);
        float height = clamp(vLocal.y / vHalf.y * 0.5 + 0.5, 0.0, 1.0);
        outgoingLight *= mix(1.0, mix(0.35, 1.0, height), bevel);
        // Soft sheen along the lit rims only, so flat tops keep the image colour.
        float sheen = pow(max(dot(n, normalize(uLight * vec3(1.6, 1.0, 1.6))), 0.0), 7.0);
        outgoingLight += vec3(0.17) * sheen * bevel * uGloss;
        outgoingLight *= 1.0 + 0.05 * (vLocal.x / vHalf.x - vLocal.z / vHalf.z) * uGloss * (1.0 - bevel);

        vec2 h = vHalf.xz;
        float r = vRadius;
        float top = smoothstep(0.25, 0.5, n.y);
        float g = dash(vLocal.xz, vec2(-h.x * 0.62, -h.y + r * 0.62), vec2(h.x * 0.22, r * 0.2));
        g = max(g, 0.75 * dash(vLocal.xz, vec2(-h.x + r * 0.85, -h.y + r * 0.62 + h.y * 0.22), vec2(r * 0.17, h.y * 0.1)));
        g = max(g, 0.4 * dash(vLocal.xz, vec2(h.x * 0.64, h.y - r * 0.8), vec2(h.x * 0.2, r * 0.12)));
        outgoingLight = mix(outgoingLight, vec3(0.9), g * top * 0.8 * uGloss);
        #include <opaque_fragment>`,
      );
  };
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = (shader) => patchVertex(shader, uniforms);
  return { material, depth };
}

// ---- set ------------------------------------------------------------------

function woodTexture() {
  const s = 1024;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const lattice = Float32Array.from({ length: 4096 }, rnd);
  const noise = (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const at = (a, b) => lattice[(a * 157 + b * 1031 + 40960) & 4095];
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    return (at(xi, yi) * (1 - sx) + at(xi + 1, yi) * sx) * (1 - sy) + (at(xi, yi + 1) * (1 - sx) + at(xi + 1, yi + 1) * sx) * sy;
  };
  const canvas = new OffscreenCanvas(s, s);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(s, s);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const bend = noise(x / 90, y / 420) * 14;
      const broad = noise((x + bend) / 46, y / 900);
      const grain = noise((x + bend) / 7, y / 260);
      const fibre = noise(x / 1.6, y / 70);
      const m = 0.5 * broad + 0.33 * grain + 0.17 * fibre;
      const i = (y * s + x) * 4;
      img.data[i] = 203 + 34 * m;
      img.data[i + 1] = 170 + 42 * m;
      img.data[i + 2] = 122 + 50 * m;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.MirroredRepeatWrapping;
  tex.repeat.set(3, 3);
  tex.anisotropy = 8;
  return tex;
}

function makeKnife() {
  const knife = new THREE.Group();
  const H = 0.42;
  const L = 5;
  // Local +x is the handle end; the heel of the blade sits at x = 0.
  const shape = new THREE.Shape([
    new THREE.Vector2(-L, 0),
    new THREE.Vector2(-0.06, 0),
    new THREE.Vector2(0, H),
    new THREE.Vector2(-L, H),
  ]);
  const T = 0.014;
  const bladeGeo = new THREE.ExtrudeGeometry(shape, { depth: T, bevelEnabled: false }).translate(0, 0, -T / 2);
  const strip = new OffscreenCanvas(512, 1);
  const g = strip.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 512, 0);
  [['#a6aaa6', 0], ['#b9bdb8', 0.2], ['#979b97', 0.42], ['#b4b8b3', 0.63], ['#9da19d', 0.8], ['#a6aaa6', 1]].forEach(([c, o]) =>
    grad.addColorStop(o, c),
  );
  g.fillStyle = grad;
  g.fillRect(0, 0, 512, 1);
  const steel = new THREE.CanvasTexture(strip);
  steel.colorSpace = THREE.SRGBColorSpace;
  steel.wrapS = THREE.RepeatWrapping;
  steel.repeat.set(0.4, 1); // extrude UVs are in world units
  const face = new THREE.MeshBasicMaterial({ map: steel });
  const spine = new THREE.MeshBasicMaterial({ color: '#e6e8e5' });
  const blade = new THREE.Mesh(bladeGeo, [face, spine]);

  const metal = new THREE.MeshStandardMaterial({ color: '#d9dcd8', roughness: 0.4 });
  const green = new THREE.MeshStandardMaterial({ color: '#178a50', roughness: 0.35 });
  const bolster = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.095, 0.26, 24), metal);
  bolster.rotation.z = Math.PI / 2;
  bolster.position.set(0.1, H - 0.12, 0);
  const handle = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 1.1, 8, 24), green);
  handle.rotation.z = Math.PI / 2;
  handle.position.set(0.76, H - 0.12, 0);
  for (const m of [blade, bolster, handle]) m.castShadow = true;
  knife.add(blade, bolster, handle);
  return knife;
}

// ---- stage ----------------------------------------------------------------

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.autoClear = false;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(26, 1, 0.1, 40);

    // Ambient plus sun add up to exactly 1 on a flat, unshadowed top, so the
    // finished slab shows the picture's real colours.
    this.scene.add(new THREE.AmbientLight(AMBIENT, Math.PI));
    const sun = new THREE.DirectionalLight(
      new THREE.Color(1 - AMBIENT.r, 1 - AMBIENT.g, 1 - AMBIENT.b),
      Math.PI / LIGHT.y,
    );
    sun.position.copy(LIGHT).multiplyScalar(8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 2, far: 14 });
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.012;
    this.scene.add(sun);

    const board = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), new THREE.MeshLambertMaterial({ map: woodTexture() }));
    board.rotation.x = -Math.PI / 2;
    board.receiveShadow = true;
    this.scene.add(board);

    // Dark sheet under the slab, seen only through the gaps.
    this.under = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: '#2a1a1e' }));
    this.under.rotation.x = -Math.PI / 2;
    this.under.position.y = 0.012;
    this.scene.add(this.under);

    this.uniforms = {
      uThick: { value: THICK },
      uRadius: { value: 0.17 },
      uSquash: { value: 0 },
      uGloss: { value: 1 },
      uLight: { value: LIGHT },
    };
    const { material, depth } = blockMaterials(this.uniforms);
    this.lods = [[8, 600], [3, 5000], [1, Infinity]].map(([bevel, upTo]) => ({ geo: blockGeometry(bevel), upTo }));
    this.blocks = new THREE.Mesh(this.lods[0].geo, material);
    this.blocks.customDepthMaterial = depth;
    this.blocks.castShadow = this.blocks.receiveShadow = true;
    this.blocks.frustumCulled = false;
    this.scene.add(this.blocks);

    this.knife = makeKnife();
    this.scene.add(this.knife);

    this.overlay = new THREE.Scene();
    this.overlayCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
    this.title = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.MeshBasicMaterial({ transparent: true, premultipliedAlpha: true, depthTest: false }),
    );
    this.overlay.add(this.title);

    // Double-size buffer for the fine mode; linear filtering averages each 2x2 block.
    this.big = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: 2 });
    this.shrink = new THREE.Scene();
    this.shrink.add(
      new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ map: this.big.texture, depthTest: false })),
    );
  }

  configure({ image, timeline, title, width, height }) {
    this.image = image;
    this.tl = timeline;
    this.renderer.setSize(width, height, false);
    this.big.setSize(width * 2, height * 2);
    this.camera.aspect = width / height;
    this.w = image.aspect >= 1 ? 2 : 2 * image.aspect;
    this.d = image.aspect >= 1 ? 2 / image.aspect : 2;
    this.under.scale.set(this.w - 0.1, this.d - 0.1, 1);

    const max = timeline.rows * timeline.cols;
    this.rects = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    this.colors = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.sways = new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2);
    for (const a of [this.rects, this.colors, this.sways]) a.setUsage(THREE.DynamicDrawUsage);
    for (const { geo } of this.lods) {
      geo.dispose();
      geo.setAttribute('iRect', this.rects);
      geo.setAttribute('iColor', this.colors);
      geo.setAttribute('iSway', this.sways);
    }
    this.gridKey = -1;
    this.fitCamera();
    this.drawTitle(title, width, height);
  }

  // Back the camera off until every slab corner is inside the frame.
  fitCamera() {
    const dir = new THREE.Vector3(0, Math.cos(0.29), Math.sin(0.29));
    this.aim = new THREE.Vector3(0, 0, 0.03);
    const p = new THREE.Vector3();
    let lo = 2;
    let hi = 20;
    for (let i = 0; i < 24; i++) {
      const dist = (lo + hi) / 2;
      this.camera.position.copy(dir).multiplyScalar(dist).add(this.aim);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this.aim);
      this.camera.updateProjectionMatrix();
      this.camera.updateMatrixWorld();
      let far = 0;
      for (const x of [-1, 1]) for (const z of [-1, 1]) for (const y of [0, THICK]) {
        p.set((x * this.w) / 2, y, (z * this.d) / 2).project(this.camera);
        far = Math.max(far, Math.abs(p.x), Math.abs(p.y));
      }
      if (far > 0.87) lo = dist;
      else hi = dist;
    }
    this.camHome = this.camera.position.clone();
  }

  drawTitle(text, width, height) {
    this.title.material.map?.dispose();
    this.title.visible = this.hasTitle = Boolean(text.trim());
    if (!this.hasTitle) return;
    const c = new OffscreenCanvas(width, height);
    const g = c.getContext('2d');
    const font = (px) => `600 ${px}px Inter, "Helvetica Neue", Arial, sans-serif`;
    const base = Math.min(width, height) * 0.16;
    g.font = font(base);
    const size = Math.min(base, (base * width * 0.86) / g.measureText(text).width);
    g.font = font(size);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.shadowColor = '#3a0f0a';
    for (const blur of [0.32, 0.16, 0.07]) {
      g.shadowBlur = size * blur;
      g.fillStyle = '#f7f4ef';
      g.fillText(text, width / 2, height / 2);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.title.material.map = tex;
    this.title.material.needsUpdate = true;
  }

  layoutBlocks(done) {
    if (this.gridKey === done) return;
    this.gridKey = done;
    const { rows, cols } = gridAt(this.tl, done);
    this.grid = { rows, cols };
    const rect = this.rects.array;
    const color = this.colors.array;
    const { w, d } = this;
    let i = 0;
    for (const [v0, v1] of rows) {
      for (const [u0, u1] of cols) {
        const bw = (u1 - u0) * w;
        const bd = (v1 - v0) * d;
        const gap = Math.min(bw, bd) * 0.018;
        rect[i * 4] = ((u0 + u1) / 2 - 0.5) * w;
        rect[i * 4 + 1] = ((v0 + v1) / 2 - 0.5) * d;
        rect[i * 4 + 2] = bw - gap;
        rect[i * 4 + 3] = bd - gap;
        this.image.average(u0, u1, v0, v1, color, i * 3);
        i++;
      }
    }
    const { geo } = this.lods.find((l) => i <= l.upTo);
    geo.instanceCount = i;
    this.blocks.geometry = geo;
    this.rects.needsUpdate = this.colors.needsUpdate = true;
    // Tiny blocks lose some bevel and shine so the picture stays readable.
    const fine = clamp01((Math.log2(i) - 8) / 5);
    this.uniforms.uRadius.value = 0.17 - 0.05 * fine;
    this.uniforms.uGloss.value = 1 - 0.55 * fine;
  }

  // Each cut sends a damped wobble outward from its line.
  wobble(done, t) {
    const { rows, cols } = this.grid;
    const swayOf = (spans, axis, length) =>
      spans.map(([a, b]) => {
        let s = 0;
        for (let i = done - 1; i >= 0 && t - this.tl.cuts[i].t < 0.7; i--) {
          const cut = this.tl.cuts[i];
          if (cut.axis !== axis) continue;
          const dt = t - cut.t;
          const away = (a + b) / 2 - cut.pos;
          s += Math.sign(away) * Math.exp(-Math.abs(away) * length * 2.2) * (0.05 / cut.n ** 0.75) *
            Math.exp(-dt * 8) * Math.cos(dt * 34);
        }
        return s;
      });
    const sz = swayOf(rows, 'h', this.d);
    const sx = swayOf(cols, 'v', this.w);
    const out = this.sways.array;
    let i = 0;
    for (const z of sz) for (const x of sx) {
      out[i++] = x;
      out[i++] = z;
    }
    this.sways.needsUpdate = true;

    let squash = 0;
    for (let i = done - 1; i >= 0 && t - this.tl.cuts[i].t < 0.7; i--) {
      const dt = t - this.tl.cuts[i].t;
      squash += (0.1 / this.tl.cuts[i].n ** 0.8) * Math.exp(-dt * 9) * Math.cos(dt * 30);
    }
    this.uniforms.uSquash.value = squash;
    return squash;
  }

  /**
   * Draw the frame at time t. Depends on nothing but t, so export is exact.
   * `fine` draws at double size and scales down, which keeps the hairline gaps
   * between tiny blocks even; live playback skips it for speed.
   */
  render(t, fine = true) {
    const done = cutsDone(this.tl, t);
    this.layoutBlocks(done);
    const jolt = this.wobble(done, t);

    const k = knifeAt(this.tl, t);
    this.knife.visible = k.visible;
    const reach = (this.w * (1 - k.turn) + this.d * k.turn) / 2 + 0.16;
    const angle = (-Math.PI / 2) * k.turn;
    this.knife.position.set(k.x * this.w + Math.cos(angle) * reach, k.y, k.z * this.d - Math.sin(angle) * reach);
    this.knife.rotation.set(-0.1 * (1 - k.turn), angle, 0, 'YXZ');

    const p = t / this.tl.duration;
    const roll = 0.024 - 0.048 * p + 0.004 * Math.sin(t * 0.9);
    this.camera.position.copy(this.camHome);
    this.camera.position.x += 0.03 * Math.sin(t * 0.5);
    this.camera.position.y += jolt * 0.12;
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.aim);
    this.camera.rotateZ(roll);

    this.renderer.setRenderTarget(fine ? this.big : null);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if (fine) {
      this.renderer.setRenderTarget(null);
      this.renderer.clear();
      this.renderer.render(this.shrink, this.overlayCamera);
    }
    const shown = clamp01((t - this.tl.titleAt) / 0.45);
    if (this.hasTitle && shown > 0) {
      this.title.material.opacity = shown;
      const s = 0.94 + 0.06 * (1 - (1 - shown) ** 3);
      this.title.scale.set(s, s, 1);
      this.renderer.render(this.overlay, this.overlayCamera);
    }
  }
}
