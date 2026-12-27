// 2D HXIMG004, following hexels/scripts/image_compression_precision.py.
// In memory each row is [cx,cy,sx,sy,angle,r,g,b, dRGB/dx, dRGB/dy, sharpness].
// Distances are in original pixels. In the file, gradients multiply (center - pixel) * 0.1.
export const STRIDE = 15;
const MAGIC = 'HXIMG004';
const HEADER = 1024;
const fields = [
  // name, offset, components, bits for balanced, bits for mixed14
  ['positions', 0, 2, 16, 16],
  ['log_scales', 2, 2, 14, 14],
  ['rotations', 4, 1, 12, 12],
  ['features', 5, 3, 10, 12],
  ['color_gradients', 8, 6, 0, 14],
  ['softness', 14, 1, 0, 10],
];
export function byteSize(count, rich) {
  return fields.reduce((sum, f) => sum + Math.ceil(count * f[2] * f[rich ? 4 : 3] / 8), HEADER);
}

function toFile(value, k, width, height) {
  if (k <= 1) return value / (k === 0 ? width : height);
  if (k <= 3) return Math.log(value);
  if (k >= 8 && k < 14) return -10 * value;
  return value;
}

export function encode({width, height, count, rich, data}) {
  const file = new Uint8Array(byteSize(count, rich));
  const head = {width, height, count, rich, topk: 10, color_grad_scale: 0.1,
    default_softness: 10, fields: []};
  let pos = HEADER;
  for (const field of fields) {
    const [name, start, n] = field;
    const bits = field[rich ? 4 : 3];
    if (!bits) continue;
    let min = Infinity, max = -Infinity;
    const values = new Float32Array(n * count);
    for (let i = 0; i < count; i++) {
      for (let j = 0; j < n; j++) {
        const k = start + j;
        const v = Math.fround(toFile(data[i * STRIDE + k], k, width, height));
        min = Math.min(v, min);
        max = Math.max(v, max);
        values[i * n + j] = v;
      }
    }
    const limit = (1 << bits) - 1;
    const step = Math.max((max - min) / limit, 1e-8);
    if (!Number.isFinite(step)) throw new Error('Fit produced invalid parameters.');
    head.fields.push({name, bits, min, step});
    // Every field starts on a fresh byte. Codes are packed least significant bit first.
    let buf = 0, used = 0;
    for (const value of values) {
      const code = Math.min(limit, Math.round((value - min) / step));
      buf |= code << used;
      used += bits;
      while (used >= 8) {
        file[pos++] = buf & 255;
        buf >>>= 8;
        used -= 8;
      }
    }
    if (used) file[pos++] = buf;
  }
  const encoder = new TextEncoder();
  const metadata = encoder.encode(JSON.stringify(head));
  if (metadata.length > HEADER - 12 || pos !== file.length) throw new Error('Invalid HXM length.');
  file.set(encoder.encode(MAGIC));
  new DataView(file.buffer).setUint32(8, metadata.length, true);
  file.set(metadata, 12);
  return file;
}

export function validDimensions(w, h) {
  return Number.isInteger(w) && Number.isInteger(h) && Math.min(w, h) >= 1 &&
    Math.max(w, h) <= 8192 && w * h <= 16777216;
}

export function decode(file) {
  const decoder = new TextDecoder();
  if (file.length < HEADER || decoder.decode(file.subarray(0, 8)) !== MAGIC) {
    throw new Error('Choose a 2D .hxm file in the HXIMG004 format.');
  }
  const len = new DataView(file.buffer, file.byteOffset).getUint32(8, true);
  let h;
  try {
    if (len > HEADER - 12) throw new Error();
    h = JSON.parse(decoder.decode(file.subarray(12, 12 + len)));
  } catch {
    throw new Error('Damaged HXM header.');
  }
  const {width, height, count, rich} = h ?? {};
  if (!validDimensions(width, height) || !Number.isInteger(count) || count < 1 || count > 100000) {
    throw new Error('Invalid or oversized HXM. Limits are 16 MP, 8192 pixels per edge and 100,000 Hexels.');
  }
  if (typeof rich !== 'boolean' || h.topk !== 10 || h.color_grad_scale !== 0.1 ||
      h.default_softness !== 10 || !Array.isArray(h.fields) || h.fields.length !== (rich ? 6 : 4)) {
    throw new Error('Unsupported HXM layout.');
  }
  let expected = HEADER;
  h.fields.forEach((field, i) => {
    const {name, min, step, bits} = field ?? {};
    if (name !== fields[i][0] || !Number.isInteger(bits) || bits < 1 || bits > 16 ||
        !Number.isFinite(min) || !Number.isFinite(step) || step <= 0) {
      throw new Error('Invalid HXM field.');
    }
    expected += Math.ceil(count * fields[i][2] * bits / 8);
  });
  if (expected !== file.length) throw new Error('Damaged or incomplete HXM data.');
  const data = new Float32Array(count * STRIDE);
  let pos = HEADER;
  for (let i = 0; i < count; i++) data[i * STRIDE + 14] = 10;
  h.fields.forEach(({min, step, bits}, index) => {
    const [, start, n] = fields[index];
    let buf = 0, used = 0;
    for (let i = 0; i < count; i++) {
      for (let j = 0; j < n; j++) {
        while (used < bits) {
          buf |= file[pos++] << used;
          used += 8;
        }
        const code = buf & ((1 << bits) - 1);
        buf >>>= bits;
        used -= bits;
        const k = start + j;
        let v = Math.fround(Math.fround(code * Math.fround(step)) + Math.fround(min));
        if (k < 2) v *= k === 0 ? width : height;
        else if (k <= 3) v = Math.exp(v);
        else if (k >= 8 && k < 14) v *= -0.1;
        if (!Number.isFinite(v) || Math.abs(v) > 1e7 || ((k === 2 || k === 3 || k === 14) && v <= 0)) {
          throw new Error('Invalid Hexel geometry or color.');
        }
        data[i * STRIDE + k] = v;
      }
    }
  });
  return {width, height, count, rich, data};
}

// Tile and weight conventions match gsplat_hexels.py and hexels_forward.cu.
// Bin once, then keep at most ten contributors per pixel in a reusable 16x16 tile.
export function render({width, height, count, data: p}) {
  const cols = Math.ceil(width / 16), rows = Math.ceil(height / 16);
  const tiles = new Array(cols * rows);
  const matrix = new Float32Array(count * 4);
  let visits = 0;
  for (let i = 0, k = 0; i < count; i++, k += STRIDE) {
    const x = p[k], y = p[k+1], sx = p[k+2], sy = p[k+3];
    const c = Math.cos(p[k+4]), s = Math.sin(p[k+4]);
    matrix[4*i] = c / sx;
    matrix[4*i+1] = s / sx;
    matrix[4*i+2] = -s / sy;
    matrix[4*i+3] = c / sy;
    const r = Math.ceil(1.15470054 * Math.max(sx, sy) * (1 + 4.5 / p[k+14]));
    const left = Math.max(0, Math.floor((x-r)/16)), right = Math.min(cols, Math.floor((x+r)/16)+1);
    const top = Math.max(0, Math.floor((y-r)/16)), bottom = Math.min(rows, Math.floor((y+r)/16)+1);
    visits += Math.max(0, right-left) * Math.max(0, bottom-top);
    if (visits > 5000000) throw new Error('Too many overlapping Hexels to render here.');
    for (let ty = top; ty < bottom; ty++) {
      for (let tx = left; tx < right; tx++) (tiles[ty*cols+tx] ??= []).push(i);
    }
  }

  const pixels = new Uint8ClampedArray(width * height * 4);
  const ids = new Int32Array(256 * 10), scores = new Float32Array(256 * 10);
  const lengths = new Uint8Array(256);
  for (let t = 0; t < tiles.length; t++) {
    const x0 = t % cols * 16, y0 = Math.floor(t / cols) * 16;
    const tw = Math.min(width-x0,16), th = Math.min(height-y0,16);
    lengths.fill(0);
    for (const i of tiles[t] || []) {
      const k = i * STRIDE, beta = p[k+14];
      const cx = p[k]-x0, cy = p[k+1]-y0;
      const a = matrix[4*i], b = matrix[4*i+1], c = matrix[4*i+2], d = matrix[4*i+3];
      for (let y = 0; y < th; y++) {
        const u = a*cx + b*(cy-y), v = c*cx + d*(cy-y);
        for (let x = 0; x < tw; x++) {
          const av = Math.abs(v-c*x);
          const z = beta * (Math.max(av, 0.8660254*Math.abs(u-a*x) + 0.5*av) - 1);
          if (z > 24) continue; // weight < 4e-11, even before the 1e-4 denominator floor
          const j = y*16+x, first = j*10;
          let last = lengths[j];
          if (last === 10 && z >= scores[first+9]) continue;
          if (last < 10) lengths[j]++;
          else last--;
          let l = first+last;
          while (l > first && z < scores[l-1]) {
            scores[l] = scores[l-1];
            ids[l] = ids[l-1];
            l--;
          }
          scores[l] = z;
          ids[l] = k;
        }
      }
    }
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < tw; x++) {
        const j = y*16+x, px = x0+x, py = y0+y;
        let r = 0, g = 0, b = 0, total = 1e-4;
        for (let l = j*10, end = l + lengths[j]; l < end; l++) {
          const k = ids[l], w = 1 / (1 + Math.exp(scores[l]));
          const dx = px-p[k], dy = py-p[k+1];
          total += w;
          r += w * (p[k+5] + dx*p[k+8] + dy*p[k+11]);
          g += w * (p[k+6] + dx*p[k+9] + dy*p[k+12]);
          b += w * (p[k+7] + dx*p[k+10] + dy*p[k+13]);
        }
        const off = (py*width+px)*4, scale = 255 / total;
        pixels[off] = r*scale;
        pixels[off+1] = g*scale;
        pixels[off+2] = b*scale;
        pixels[off+3] = 255;
      }
    }
  }
  return pixels;
}
