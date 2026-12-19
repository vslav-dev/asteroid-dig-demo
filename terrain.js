import { MathUtils, Vector3 } from "three";

// Fractal noise adapted from Hex Planet v2.
const { clamp } = MathUtils;
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NOISE = { octaves: 8, baseFreq: 2.8, lacunarity: 2.03, gain: 0.55 };

function makeNoise(seed) {
  const rnd = mulberry32(seed);
  const salt = Math.floor(rnd() * 4294967296) | 0;
  const offsets = Array.from({ length: NOISE.octaves }, () => [
    rnd() * 256,
    rnd() * 256,
    rnd() * 256,
  ]);

  const lattice = (x, y, z) => {
    let h = salt ^ Math.imul(x, 0x27d4eb2d);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) ^ Math.imul(y, 0x165667b1);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39) ^ Math.imul(z, 0x61c88647);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    return ((h ^ (h >>> 13)) >>> 0) / 2147483648 - 1;
  };
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a, b, t) => a + (b - a) * t;
  const value = (x, y, z) => {
    const ix = Math.floor(x),
      iy = Math.floor(y),
      iz = Math.floor(z);
    const u = fade(x - ix),
      v = fade(y - iy),
      w = fade(z - iz);
    return lerp(
      lerp(
        lerp(lattice(ix, iy, iz), lattice(ix + 1, iy, iz), u),
        lerp(lattice(ix, iy + 1, iz), lattice(ix + 1, iy + 1, iz), u),
        v,
      ),
      lerp(
        lerp(lattice(ix, iy, iz + 1), lattice(ix + 1, iy, iz + 1), u),
        lerp(lattice(ix, iy + 1, iz + 1), lattice(ix + 1, iy + 1, iz + 1), u),
        v,
      ),
      w,
    );
  };

  return (x, y, z) => {
    let sum = 0,
      norm = 0,
      amp = 1,
      freq = NOISE.baseFreq;
    for (const [ox, oy, oz] of offsets) {
      sum += amp * value(x * freq + ox, y * freq + oy, z * freq + oz);
      norm += amp;
      amp *= NOISE.gain;
      freq *= NOISE.lacunarity;
    }
    return clamp(0.5 + (0.9 * sum) / norm, 0, 1);
  };
}

// Negative samples are rock. Chunks own edges by their lower endpoint.
export const step = 2;
const size = 128,
  stride = size + 1,
  plane = stride * stride;
const chunk = 16,
  half = (size * step) / 2;
const axes = [1, stride, plane];
const index = (x, y, z) => x + y * stride + z * plane;
const corners = Array.from({ length: 8 }, (_, i) =>
  index(i & 1, (i >> 1) & 1, (i >> 2) & 1),
);
const edges = [];
for (let a = 0; a < 8; a++) {
  for (let axis = 0; axis < 3; axis++) {
    const b = a | (1 << axis);
    if (a !== b) edges.push([a, b]);
  }
}

// Surface Nets: one vertex per mixed cell, averaged over edge crossings.
// A one-cell halo reproduces identical vertices on both sides of a seam.
function polygonize(field, x0, y0, z0) {
  const positions = [],
    indices = [];
  const side = chunk + 1;
  const offsets = [1, side, side * side];
  const ids = new Uint32Array(side ** 3);
  let cell = -1;
  for (let z = z0 - 1; z < z0 + chunk; z++) {
    for (let y = y0 - 1; y < y0 + chunk; y++) {
      for (let x = x0 - 1; x < x0 + chunk; x++) {
        cell++;
        if (x < 0 || y < 0 || z < 0) continue;
        const i = index(x, y, z);
        let mask = 0;
        for (let k = 0; k < 8; k++)
          if (field[i + corners[k]] < 0) mask |= 1 << k;
        if (!mask || mask === 255) continue;

        let sx = 0,
          sy = 0,
          sz = 0,
          count = 0;
        for (const [a, b] of edges) {
          if (((mask >> a) & 1) === ((mask >> b) & 1)) continue;
          const va = field[i + corners[a]],
            vb = field[i + corners[b]];
          const t = va / (va - vb);
          sx += (a & 1) + ((a ^ b) === 1 ? t : 0);
          sy += ((a >> 1) & 1) + ((a ^ b) === 2 ? t : 0);
          sz += (a >> 2) + ((a ^ b) === 4 ? t : 0);
          count++;
        }
        const id = (ids[cell] = positions.length / 3);
        positions.push(
          (x + sx / count) * step - half,
          (y + sy / count) * step - half,
          (z + sz / count) * step - half,
        );
        if (x < x0 || y < y0 || z < z0) continue;
        for (let axis = 0; axis < 3; axis++) {
          if (field[i] < 0 === field[i + axes[axis]] < 0) continue;
          const u = offsets[(axis + 1) % 3],
            v = offsets[(axis + 2) % 3];
          const b = ids[cell - u],
            c = ids[cell - u - v],
            d = ids[cell - v];
          if (field[i] < 0) indices.push(id, b, c, id, c, d);
          else indices.push(id, d, c, id, c, b);
        }
      }
    }
  }
  return {
    positions: new Float32Array(positions),
    indices: new Uint16Array(indices),
  };
}

function generate() {
  const noise = makeNoise(714);
  const field = new Float32Array(stride ** 3);
  let i = 0;
  for (let z = -half; z <= half; z += step) {
    for (let y = -half; y <= half; y += step) {
      for (let x = -half; x <= half; x += step) {
        const r = Math.sqrt(x * x + y * y + z * z);
        let radius = 100;
        if (r > 76 && r < 126) {
          radius +=
            (10 * x * x - 6 * y * y) / (r * r) +
            26 * (noise(x / r, y / r, z / r) - 0.5) +
            3 * (noise(x * 0.12, y * 0.12, z * 0.12) - 0.5);
        }
        field[i++] = clamp(r - radius, -step, step);
      }
    }
  }
  return field;
}

const neighbors = [];
for (let z = -1; z <= 1; z++) {
  for (let y = -1; y <= 1; y++) {
    for (let x = -1; x <= 1; x++) {
      const length = Math.hypot(x, y, z);
      if (length) neighbors.push({ x, y, z, length, offset: index(x, y, z) });
    }
  }
}

const fill = (d) => clamp(0.5 - d / step, 0, 1);
const coordinates = (i) => [
  i % stride,
  Math.floor(i / stride) % stride,
  Math.floor(i / plane),
];

// A stable grain needs a face-connected path inward. Even near a grid
// diagonal, an unsupported grain must drop until it finds that support.
function destination(field, i, center) {
  const x = (i % stride) - size / 2 - center.x;
  const y = (Math.floor(i / stride) % stride) - size / 2 - center.y;
  const z = Math.floor(i / plane) - size / 2 - center.z;
  const r = Math.sqrt(x * x + y * y + z * z);
  let best = 0.56 * r,
    target = i,
    support = false,
    fallback = i,
    steepest = 0;
  for (const n of neighbors) {
    const drop = -(x * n.x + y * n.y + z * n.z);
    if (2 * drop <= n.length * n.length) continue;
    const j = i + n.offset;
    if (n.length === 1) {
      if (field[j] < 0) support = true;
      else if (drop > steepest) {
        steepest = drop;
        fallback = j;
      }
    }
    if (drop > best * n.length && field[j] >= 0) {
      best = drop / n.length;
      target = j;
    }
  }
  return target === i && !support ? fallback : target;
}

export function asteroid() {
  const field = generate();
  const chunks = new Map();
  const dirty = new Set();
  let active = new Set();
  let mined = 0;
  const history = [];
  const updated = new Set();

  // Uniform density. Track first moments in grid units, including partial cells.
  let mass = 0,
    secondMoment = 0;
  let collapsing = false;
  const moment = new Vector3();
  const center = new Vector3();
  const lastScan = new Vector3();
  function account(i, delta) {
    mass += delta;
    const x = (i % stride) - size / 2,
      y = (Math.floor(i / stride) % stride) - size / 2,
      z = Math.floor(i / plane) - size / 2;
    moment.x += delta * x;
    moment.y += delta * y;
    moment.z += delta * z;
    secondMoment += delta * (x * x + y * y + z * z);
  }

  function updateCenter(force = false) {
    if (mass < 1e-8) {
      collapsing = false;
      center.setScalar(0);
      active.clear();
      return;
    }
    center.copy(moment).divideScalar(mass);
    // Local grains always use the latest centre. Recheck distant slopes
    // after half a cell of cumulative drift, once local motion subsides.
    if (!force && (active.size || center.distanceToSquared(lastScan) < 0.25))
      return;
    lastScan.copy(center);
    for (let i = 0; i < field.length; i++) {
      if (field[i] >= 0) continue;
      if (
        field[i - 1] < 0 &&
        field[i + 1] < 0 &&
        field[i - stride] < 0 &&
        field[i + stride] < 0 &&
        field[i - plane] < 0 &&
        field[i + plane] < 0
      )
        continue;
      if (destination(field, i, center) !== i) active.add(i);
    }
  }

  function snapshot() {
    return {
      mass,
      secondMoment,
      collapsing,
      moment: moment.clone(),
      lastScan: lastScan.clone(),
    };
  }

  function load(snapshot) {
    mass = snapshot.mass;
    secondMoment = snapshot.secondMoment;
    collapsing = snapshot.collapsing;
    moment.copy(snapshot.moment);
    lastScan.copy(snapshot.lastScan);
    center.copy(moment).divideScalar(mass);
  }

  function mark(i) {
    const [x, y, z] = coordinates(i);
    const start = (v) => Math.floor((v - 1) / chunk) * chunk;
    for (let k = start(z); k <= z + 1; k += chunk) {
      for (let j = start(y); j <= y + 1; j += chunk) {
        for (let h = start(x); h <= x + 1; h += chunk)
          updated.add(index(h, j, k));
      }
    }
  }

  function rebuild() {
    for (const key of updated) {
      const mesh = polygonize(field, ...coordinates(key));
      if (mesh.indices.length) chunks.set(key, mesh);
      else chunks.delete(key);
      dirty.add(key);
    }
    updated.clear();
  }

  function wake(i) {
    for (const n of neighbors) {
      const j = i + n.offset;
      if (field[j] < 0) active.add(j);
    }
  }

  function write(i, value) {
    const undo = history.at(-1)?.samples;
    if (undo && !undo.has(i)) undo.set(i, field[i]);
    account(i, fill(value) - fill(field[i]));
    field[i] = value;
    mark(i);
  }

  function move(i, j) {
    const grain = field[i];
    write(i, field[j]);
    write(j, grain);
    wake(i);
    active.add(j);
  }

  // Move one exposed layer per frame. Exchange whole samples so a
  // large slide uses the same mass accounting and undo as a local fall.
  function collapseLayer() {
    const radius = Math.cbrt((3 * mass) / (4 * Math.PI));
    const band = Math.max(1, 0.14 * radius);
    const peaks = [],
      hollows = [];
    for (let i = 0; i < field.length; i++) {
      const solid = field[i] < 0;
      if (
        field[i - 1] < 0 === solid &&
        field[i + 1] < 0 === solid &&
        field[i - stride] < 0 === solid &&
        field[i + stride] < 0 === solid &&
        field[i - plane] < 0 === solid &&
        field[i + plane] < 0 === solid
      )
        continue;
      const x = i % stride,
        y = Math.floor(i / stride) % stride,
        z = Math.floor(i / plane);
      if (Math.min(x, y, z) < 2 || Math.max(x, y, z) > size - 2) continue;
      const r = Math.hypot(
        x - size / 2 - center.x,
        y - size / 2 - center.y,
        z - size / 2 - center.z,
      );
      if (solid && r > radius) peaks.push({ i, r });
      if (!solid && r < radius) hollows.push({ i, r });
    }
    peaks.sort((a, b) => b.r - a.r);
    hollows.sort((a, b) => a.r - b.r);
    const count = Math.min(peaks.length, hollows.length);
    let moved = 0;
    while (moved < count && peaks[moved].r - hollows[moved].r > band) {
      const i = peaks[moved].i,
        j = hollows[moved].i;
      move(i, j);
      moved++;
    }
    collapsing = moved > 0;
  }

  function tick() {
    if (collapsing) collapseLayer();
    const current = active;
    active = new Set();
    for (const i of current) {
      if (field[i] >= 0) continue;
      const j = destination(field, i, center);
      if (j === i) continue;
      move(i, j);
      current.delete(j);
    }
    updateCenter();
  }

  // Settle the initial surface once, so a scoop cannot trigger unrelated slides.
  for (let i = 0; i < field.length; i++) {
    if (field[i] < step / 2) account(i, fill(field[i]));
  }
  updateCenter(true);
  while (active.size || collapsing) tick();
  const original = field.slice();
  const initial = snapshot();

  function reset() {
    active.clear();
    history.length = 0;
    field.set(original);
    load(initial);
    mined = 0;
    for (let z = 0; z < size; z += chunk) {
      for (let y = 0; y < size; y += chunk) {
        for (let x = 0; x < size; x += chunk) updated.add(index(x, y, z));
      }
    }
    rebuild();
  }
  reset();

  function settle(animated = false) {
    if (animated) tick();
    else while (active.size || collapsing) tick();
    rebuild();
  }

  function dig(point, radius, animated = false) {
    const reach = radius + step;
    const pointCoords = point.toArray();
    const lo = pointCoords.map((v) =>
      Math.max(0, Math.floor((v - reach + half) / step)),
    );
    const hi = pointCoords.map((v) =>
      Math.min(size, Math.ceil((v + reach + half) / step)),
    );
    const change = {
      gravity: snapshot(),
      before: mined,
      pending: Uint32Array.from(active),
      samples: new Map(),
    };
    history.push(change);
    for (let z = lo[2]; z <= hi[2]; z++) {
      for (let y = lo[1]; y <= hi[1]; y++) {
        for (let x = lo[0]; x <= hi[0]; x++) {
          const i = index(x, y, z);
          const old = field[i];
          if (old >= step) continue;
          const dx = x * step - half - point.x,
            dy = y * step - half - point.y,
            dz = z * step - half - point.z;
          const cut = Math.fround(
            Math.min(step, radius - Math.sqrt(dx * dx + dy * dy + dz * dz)),
          );
          if (cut <= old) continue;
          write(i, cut);
          mined += (fill(old) - fill(cut)) * step ** 3;
          if (old < 0 && cut >= 0) wake(i);
        }
      }
    }
    if (!change.samples.size) {
      history.pop();
      return false;
    }
    updateCenter();
    // A uniform sphere has mean squared radius 0.6 R². Trigger only
    // on large distortions, then finish the slide with a narrower tolerance.
    const equivalentRadius = Math.cbrt((3 * mass) / (4 * Math.PI));
    const spread = mass > 0 ? secondMoment / mass - center.lengthSq() : 0;
    if (
      equivalentRadius > 4 &&
      spread > 0.635 * equivalentRadius * equivalentRadius
    )
      collapsing = true;
    if (animated) rebuild();
    else settle();
    return true;
  }

  function restore() {
    const change = history.pop();
    if (!change) return;
    active = new Set(change.pending);
    for (const [i, value] of change.samples) {
      field[i] = value;
      mark(i);
    }
    load(change.gravity);
    mined = change.before;
    rebuild();
  }

  function volume() {
    let total = 0;
    for (const value of field) total += fill(value);
    return total * step ** 3;
  }

  return {
    chunks,
    dirty,
    dig,
    settle,
    restore,
    reset,
    volume,
    get center() {
      return center.clone().multiplyScalar(step);
    },
    get mined() {
      return mined;
    },
    get moving() {
      return active.size > 0 || collapsing;
    },
    get canUndo() {
      return history.length > 0;
    },
  };
}
