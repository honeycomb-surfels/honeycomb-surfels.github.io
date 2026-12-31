// The JPEG encoder exposes a quality setting, not a byte target. Search the
// integer settings and retain the closest actual file, including endpoint cases.
export async function matchJPEG(target, encode) {
  let low = 1, high = 100, best;
  while (low <= high) {
    const quality = (low + high) >> 1;
    const blob = await encode(quality);
    const gap = Math.abs(blob.size - target);
    if (!best || gap < best.gap || (gap === best.gap && quality > best.quality)) {
      best = {quality, blob, gap};
    }
    if (blob.size < target) low = quality + 1;
    else if (blob.size > target) high = quality - 1;
    else break;
  }
  return best;
}

export function squaredError(a, b, offset = 0) {
  let sum = 0;
  for (let j = 0; j < a.length; j += 4) {
    for (let c = 0; c < 3; c++) {
      const diff = a[j+c] - b[j+c+offset];
      sum += diff * diff;
    }
  }
  return sum;
}

export function psnr(error, pixels) {
  return 10 * Math.log10(255 * 255 * 3 * pixels / error);
}

// Relative luminance changes only. An edge already in the source should not
// trigger a block report simply because it happens to lie on an 8-pixel grid.
function jump(src, jpg, i, d) {
  const edge = Math.abs(jpg[i] - jpg[i-d]);
  const before = Math.abs(src[i] - src[i-d]);
  const nearby = (Math.abs(jpg[i+d] - jpg[i]) + Math.abs(jpg[i-d] - jpg[i-2*d])) / 2;
  return Math.min(32, Math.max(0, edge - Math.max(before, nearby) - 2));
}

// Scan in strips with a two-row halo. Decisions use only the input and decoded
// JPEG. Hexel output never participates in candidate selection or ranking.
export function detector(width, height, codec = 'JPEG') {
  const cols = Math.ceil(width / 8);
  const cells = cols * Math.ceil(height / 8);
  const blocks = new Float32Array(cells), steps = new Float32Array(cells);
  const errors = new Float64Array(cells);
  let sse = 0;
  function scan(y0, rows, input, jpeg) {
    const n = width * (rows + 4);
    const src = new Float32Array(n), jpg = new Float32Array(n);
    for (let i = 0, k = 0; i < n; i++, k += 4) {
      src[i] = 0.299*input[k] + 0.587*input[k+1] + 0.114*input[k+2];
      jpg[i] = 0.299*jpeg[k] + 0.587*jpeg[k+1] + 0.114*jpeg[k+2];
    }
    for (let by = 0; by < rows; by += 8) {
      for (let bx = 0; bx < width; bx += 8) {
        let energy = 0, dx = 0, dy = 0, nx = 0, ny = 0, horizontal = 0, vertical = 0;
        let cross = 0, strength = 0;
        for (let y = by; y < Math.min(by+8, rows); y++) {
          for (let x = bx; x < Math.min(bx+8, width); x++) {
            const i = (y+2)*width + x, k = i*4;
            const r = jpeg[k]-input[k], g = jpeg[k+1]-input[k+1], b = jpeg[k+2]-input[k+2];
            energy += r*r + g*g + b*b;
            if (x === bx && x >= 2 && x+1 < width) {
              const excess = jump(src,jpg,i,1);
              dx += excess;
              if (excess > 0) nx++;
            }
            if (y === by && y0+y >= 2 && y0+y+1 < height) {
              const excess = jump(src,jpg,i,width);
              dy += excess;
              if (excess > 0) ny++;
            }
            if (!x || x+1 >= width || !(y0+y) || y0+y+1 >= height) continue;
            // Look for alternating axis-aligned steps where the original edge
            // was oblique. Require evidence in both directions within the block.
            const gx = src[i+1]-src[i-1], gy = src[i+width]-src[i-width];
            cross += 2*gx*gy;
            strength += gx*gx+gy*gy;
            const sx = Math.abs(gx), sy = Math.abs(gy);
            if (Math.min(sx,sy) < Math.max(6, 0.25*Math.max(sx,sy))) continue;
            const jx = Math.abs(jpg[i+1]-jpg[i-1]), jy = Math.abs(jpg[i+width]-jpg[i-width]);
            const major = Math.max(jx,jy), minor = Math.min(jx,jy);
            if (major < 14 || minor > 0.25*major) continue;
            const change = Math.min(sx,sy)/Math.max(sx,sy) - minor/major;
            if (change < 0.24) continue;
            if (jx > jy) horizontal += change;
            else vertical += change;
          }
        }
        const cell = ((by+y0) >> 3)*cols + (bx >> 3);
        blocks[cell] = Math.max(nx >= 4 ? dx : 0, ny >= 4 ? dy : 0);
        // Suppress texture that happens to have both kinds of steps but
        // lacks a consistent diagonal direction in the source.
        const oblique = Math.abs(cross) / (strength + 1);
        if (oblique > 0.55) steps[cell] = oblique * Math.min(horizontal,vertical);
        errors[cell] = energy;
        sse += energy;
      }
    }
  }

  function result() {
    const regions = [];
    function pick(scores, threshold, label) {
      let best = threshold, region;
      for (let i = 0; i < scores.length; i++) {
        if (scores[i] <= best) continue;
        const x = Math.min(width-1, (i%cols)*8+4);
        const y = Math.min(height-1, Math.floor(i/cols)*8+4);
        if (regions.some(p => Math.abs(p.x-x) < 48 && Math.abs(p.y-y) < 36)) continue;
        best = scores[i];
        region = {x,y,label};
      }
      if (region) regions.push(region);
    }
    pick(blocks, 20, `${codec} block edge`);
    pick(steps, 1.0, `${codec} stair-stepping`);
    pick(errors, 3*64*4, `Largest ${codec} error`);
    if (!regions.length) regions.push({x:width>>1, y:height>>1, label:'Center (no strong signal)'});
    return {regions, jpegPSNR:psnr(sse,width*height)};
  }
  return {scan,result};
}

export function cropRect(width,height,x,y,span) {
  const w = Math.min(span,width);
  const h = Math.min(Math.round(span*0.75),height);
  return {x:Math.max(0, Math.min(width-w, Math.round(x-w/2))),
    y:Math.max(0, Math.min(height-h, Math.round(y-h/2))), w,h};
}
