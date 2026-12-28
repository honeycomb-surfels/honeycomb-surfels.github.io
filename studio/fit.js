import {STRIDE as S} from './hxm.js';

// The browser fitter minimizes a sampled RGB error. It starts with staggered
// supports, splits the regions with most unexplained color, then differentiates
// through the soft, normalized hexagonal blend. All lengths are in source pixels.
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const SQ = Math.sqrt(3) / 2;
const sigmoid = new Float32Array(4097);
for (let i = 0; i < sigmoid.length; i++) sigmoid[i] = 1 / (1 + Math.exp(i/128 - 16));

function seed(model, image) {
  const {width, height, count, rich, data: p} = model;
  const {width: w, height: h, pixels} = image;
  const dx = width/w, dy = height/h;
  const cells = [];
  let size = 0;
  // Stagger alternate columns by half a cell, clipping boundary cells to the image.
  const initial = Math.min(160, Math.max(1, Math.floor(count/5)));
  const nx = clamp(Math.round(Math.sqrt(initial*w/h/SQ)), 1, Math.min(w, initial));
  const ny = clamp(Math.floor(initial/nx - 0.5), 1, h);
  function add(x0, y0, x1, y1, index) {
    if (x0 === x1 || y0 === y1) return;
    const a = x1-x0, b = y1-y0, n = a*b;
    const cx = (x0+x1-1)/2, cy = (y0+y1-1)/2;
    const k = index*S;
    let r = 0, g = 0, blue = 0, rr = 0;
    let rx = 0, gx = 0, bx = 0, ry = 0, gy = 0, by = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0, q = (y*w+x)*4; x < x1; x++, q+=4) {
        const u = pixels[q], v = pixels[q+1], z = pixels[q+2];
        r += u; g += v; blue += z; rr += u*u+v*v+z*z;
        rx += u*(x-cx); gx += v*(x-cx); bx += z*(x-cx);
        ry += u*(y-cy); gy += v*(y-cy); by += z*(y-cy);
      }
    }
    p[k] = (cx+0.5)*dx-0.5;
    p[k+1] = (cy+0.5)*dy-0.5;
    p[k+2] = a*dx*0.51;
    p[k+3] = b*dy*0.49;
    p[k+4] = 0;
    p[k+5] = r/(n*255);
    p[k+6] = g/(n*255);
    p[k+7] = blue/(n*255);
    p[k+14] = 10;
    let error = rr - (r*r+g*g+blue*blue)/n;
    if (rich) {
      // Least-squares RGB plane on the support, regularized for small regions.
      const xx = 12/(n*(a*a+1)), yy = 12/(n*(b*b+1));
      const sx = xx/(dx*255), sy = yy/(dy*255);
      p[k+8] = rx*sx; p[k+9] = gx*sx; p[k+10] = bx*sx;
      p[k+11] = ry*sy; p[k+12] = gy*sy; p[k+13] = by*sy;
      error -= xx*(rx*rx+gx*gx+bx*bx) + yy*(ry*ry+gy*gy+by*by);
    }
    // A small area penalty preserves coverage on smooth backgrounds.
    const score = n > 1 ? Math.max(0, error) + n*42 : -1;
    // Favor cuts across the stronger color change. Limit aspect ratios
    // so a thin edge cannot cause a cascade of ever narrower strips.
    const horizontal = rx*rx+gx*gx+bx*bx+1000*n*a*a;
    const vertical = ry*ry+gy*gy+by*by+1000*n*b*b;
    const cutX = b === 1 || (a > 1 && (a >= 2*b || (b < 2*a && horizontal >= vertical)));
    const cell = {x0, y0, x1, y1, index, score, cutX};
    let i = cells.length;
    while (i > 0) {
      const parent = (i-1)>>1;
      if (cells[parent].score >= score) break;
      cells[i] = cells[parent];
      i = parent;
    }
    cells[i] = cell;
  }
  for (let i = 0; i < nx; i++) {
    const x0 = Math.round(w*i/nx), x1 = Math.round(w*(i+1)/nx);
    const offset = (i%2 && ny < h) ? 0.5 : 0;
    let y0 = 0;
    for (let j = 1; y0 < h; j++) {
      const y1 = Math.min(h, Math.round((j-offset)*h/ny));
      if (y1 > y0) add(x0, y0, x1, y1, size++);
      y0 = y1;
    }
  }

  function grow(target) {
    while (size < target) {
      const {x0, y0, x1, y1, index, score, cutX} = cells[0];
      if (score < 0) throw new Error('Too few source pixels for this fit.');
      const last = cells.pop();
      if (cells.length) {
        let i = 0;
        while (2*i+1 < cells.length) {
          let next = 2*i+1;
          if (next+1 < cells.length && cells[next+1].score > cells[next].score) next++;
          if (last.score >= cells[next].score) break;
          cells[i] = cells[next];
          i = next;
        }
        cells[i] = last;
      }
      if (cutX) {
        const m = (x0+x1)>>1;
        add(x0,y0,m,y1,index);
        add(m,y0,x1,y1,size++);
      } else {
        const m = (y0+y1)>>1;
        add(x0,y0,x1,m,index);
        add(x0,m,x1,y1,size++);
      }
    }
    return size;
  }
  return {size, grow};
}

// Fast finite-support splat for previews and fitting. The exact top-10 decoder
// in hxm.js renders the packed result, including the last animation frame.
function splat(model, count, grid, scale, update, rate) {
  const {width, height, data: p, rich} = model;
  const {width: w, height: h, sum, residual} = grid;
  const ex = width/w, ey = height/h;
  if (!update) sum.fill(0);
  for (let i = 0; i < count; i++) {
    const k = i*S, cx = p[k]+0.5, cy = p[k+1]+0.5;
    const sx = p[k+2]*scale, sy = p[k+3]*scale;
    const c = Math.cos(p[k+4]), s = Math.sin(p[k+4]), beta = p[k+14];
    const margin = 1 + (scale < 0.9 ? 13 : 7)/beta;
    const ax = (1.155*Math.abs(c)*sx + Math.abs(s)*sy)*margin;
    const ay = (1.155*Math.abs(s)*sx + Math.abs(c)*sy)*margin;
    const x0 = Math.max(0, Math.floor((cx-ax)/ex)), x1 = Math.min(w, Math.ceil((cx+ax)/ex));
    const y0 = Math.max(0, Math.floor((cy-ay)/ey)), y1 = Math.min(h, Math.ceil((cy+ay)/ey));
    const r = p[k+5], g = p[k+6], b = p[k+7];
    const color = Math.max(0, (scale-0.6)/0.4);
    const rx = color*p[k+8], gx = color*p[k+9], bx = color*p[k+10];
    const ry = color*p[k+11], gy = color*p[k+12], by = color*p[k+13];
    let mass = 0, dr = 0, dg = 0, db = 0;
    let drx = 0, dgx = 0, dbx = 0, dry = 0, dgy = 0, dby = 0;
    let mx = 0, my = 0, lx = 0, ly = 0, theta = 0, sharp = 0;
    for (let y = y0; y < y1; y++) {
      const dy = (y+0.5)*ey-cy;
      for (let x = x0, j = (y*w+x0)*4; x < x1; x++, j+=4) {
        const dx = (x+0.5)*ex-cx;
        const u = (dx*c+dy*s)/sx, v = (dy*c-dx*s)/sy;
        const av = Math.abs(v), slant = SQ*Math.abs(u)+av*0.5;
        const dist = Math.max(av,slant)-1;
        const z = beta*dist;
        if (z > 15) continue;
        const a = sigmoid[Math.max(0, (2048.5+128*z)|0)];
        const red = r+dx*rx+dy*ry, green = g+dx*gx+dy*gy, blue = b+dx*bx+dy*by;
        if (!update) {
          sum[j] += red*a;
          sum[j+1] += green*a;
          sum[j+2] += blue*a;
          sum[j+3] += a;
          continue;
        }
        const weight = a*sum[j+3];
        const er = weight*residual[j], eg = weight*residual[j+1], eb = weight*residual[j+2];
        mass += weight;
        dr += er; dg += eg; db += eb;
        if (rich) {
          drx += er*dx; dgx += eg*dx; dbx += eb*dx;
          dry += er*dy; dgy += eg*dy; dby += eb*dy;
        }
        // Derivative of the normalized blend, including its denominator.
        const q = (1-a)*beta*(er*(red-sum[j]) + eg*(green-sum[j+1]) + eb*(blue-sum[j+2]));
        const du = slant < av ? 0 : Math.sign(u)*SQ;
        const dv = Math.sign(v)*(slant < av ? 1 : 0.5);
        mx += q*(du*c/sx - dv*s/sy);
        my += q*(du*s/sx + dv*c/sy);
        lx += q*du*u;
        ly += q*dv*v;
        theta += q*(dv*u*sx/sy-du*v*sy/sx);
        sharp -= q*dist;
      }
    }
    if (!update) continue;
    const step = rate/(mass+0.5), geom = 12*step;
    const tx = sx*clamp(geom*mx*sx, -0.09, 0.09);
    const ty = sy*clamp(geom*my*sy, -0.09, 0.09);
    p[k] += tx; p[k+1] += ty;
    p[k+2] *= Math.exp(clamp(geom*lx,-0.065,0.065));
    p[k+3] *= Math.exp(clamp(geom*ly,-0.065,0.065));
    p[k+4] += clamp(geom*theta,-0.06,0.06);
    p[k+5] += step*dr+rx*tx+ry*ty;
    p[k+6] += step*dg+gx*tx+gy*ty;
    p[k+7] += step*db+bx*tx+by*ty;
    if (rich) {
      const fx = 1.6*step/(sx*sx), fy = 1.6*step/(sy*sy);
      p[k+8] += fx*drx; p[k+9] += fx*dgx; p[k+10] += fx*dbx;
      p[k+11] += fy*dry; p[k+12] += fy*dgy; p[k+13] += fy*dby;
      p[k+14] *= Math.exp(clamp(geom*sharp, -0.05, 0.05));
    }
  }
}

function grid(width,height) {
  return {width, height, sum: new Float32Array(width*height*4)};
}

function preview(model, count, frame, scale) {
  splat(model,count,frame,scale,false,0);
  const pixels = new Uint8ClampedArray(frame.sum.length);
  for (let i = 0; i < pixels.length; i+=4) {
    const v = 255/(frame.sum[i+3]+0.0001);
    pixels[i] = v*frame.sum[i];
    pixels[i+1] = v*frame.sum[i+1];
    pixels[i+2] = v*frame.sum[i+2];
    pixels[i+3] = 255;
  }
  return pixels;
}

export function initialize(model, image, frameSize, onFrame, steps) {
  model.data = new Float32Array(model.count*S);
  const population = seed(model,image);
  const frame = grid(...frameSize);
  const intro = Math.floor(steps/4);
  for (let i = 0; i < steps; i++) {
    const t = Math.max(0,(i-intro)/(steps-1-intro));
    const n = population.grow(Math.round(population.size*(model.count/population.size)**t));
    const scale = Math.min(1, 0.34+0.66*i/intro);
    onFrame(preview(model,n,frame,scale),n);
  }
  return frame;
}

export function snapshot(model,frame) {
  return preview(model,model.count,frame,1);
}

export function fit(model, image, target, frameSize, onFrame) {
  const frame = initialize(model,image,frameSize,onFrame,30);
  const train = grid(target.width,target.height);
  const sum = train.sum;
  train.residual = new Float32Array(sum.length);
  const {count} = model;
  for (let step = 0; step < 15; step++) {
    splat(model,count,train,1,false,0);
    for (let i = 0; i < sum.length; i+=4) {
      const inv = 1/(sum[i+3]+0.0001);
      for (let c = 0; c < 3; c++) {
        sum[i+c] *= inv;
        train.residual[i+c] = target.pixels[i+c]/255 - sum[i+c];
      }
      sum[i+3] = inv;
    }
    splat(model,count,train,1,true,step < 12 ? 0.95 : 0.55);
    if (step < 3 || step % 2 === 0) onFrame(preview(model,count,frame,1),count);
  }
  return model;
}
