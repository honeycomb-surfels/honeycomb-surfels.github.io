// One workgroup per Hexel. Field layout is shared with webgpu.js.
// xyz of base, dx and dy are linear RGB coefficients in pixel coordinates.
// The fourth components store rotation, sharpness and estimated removal cost.
struct Field {
  box: vec4f,
  base: vec4f,
  dx: vec4f,
  dy: vec4f,
}
struct State { p: Field, m: Field, v: Field }
struct Pass {
  size: vec2u, stride: u32, pitch: u32,
  offset: vec2u, rich: u32, step: u32,
  rate: f32, bias: f32, robust: f32, score: f32,
}
struct Sums { r: atomic<i32>, g: atomic<i32>, b: atomic<i32>, w: atomic<i32> }
@group(0) @binding(0) var<storage,read_write> states: array<State>;
@group(0) @binding(1) var<storage,read> rgb: array<u32>;
@group(0) @binding(2) var<storage,read_write> blend: array<Sums>;
@group(0) @binding(3) var<uniform> opt: Pass;
var<workgroup> partial: array<Field,64>;

// Fixed-point accumulation makes the splats independent of dispatch order.
// Each channel is bounded and the normalizer matches the HXM renderer.
const unit = 262144.0;
const h = 0.8660254;
fn accumulate(i: u32, lane: u32, backward: bool) -> Field {
  let p = states[i].p;
  let center = p.box.xy;
  let scale = p.box.zw;
  let c = cos(p.base.w);
  let s = sin(p.base.w);
  let sharp = p.dx.w;
  let radius = (1.0 + 9.0/sharp) * (abs(vec2f(c,s))*scale.x/h + abs(vec2f(s,c))*scale.y);
  let origin = vec2f(opt.offset);
  let stride = f32(opt.stride);
  let lo = vec2u(max(ceil((center-radius-origin)/stride),vec2f(0)));
  let hi = vec2u(max(ceil((min(center+radius,vec2f(opt.size))-origin)/stride),vec2f(lo)));
  let extent = hi-lo;
  var grad: Field;
  for (var j=lane; j<extent.x*extent.y; j+=64u) {
    let xy = lo + vec2u(j%extent.x,j/extent.x);
    let pixel = xy*opt.stride + opt.offset;
    let d = vec2f(pixel)-center;
    let uv = vec2f(dot(d,vec2f(c,s)),dot(d,vec2f(-s,c)))/scale;
    let side = dot(abs(uv),vec2f(h,0.5));
    let dist = max(abs(uv.y),side)-1.0;
    let z = sharp*dist;
    if (z>9.0) { continue; }
    let w = 1.0/(1.0+exp(z));
    let color = p.base.xyz + d.x*p.dx.xyz + d.y*p.dy.xyz;
    let idx = xy.y*opt.pitch+xy.x;
    if (!backward) {
      let add = vec4i(round(vec4f(clamp(color,vec3f(-4),vec3f(4)),1)*w*unit));
      atomicAdd(&blend[idx].r,add.x);
      atomicAdd(&blend[idx].g,add.y);
      atomicAdd(&blend[idx].b,add.z);
      atomicAdd(&blend[idx].w,add.w);
      continue;
    }
    let mass = f32(atomicLoad(&blend[idx].w))/unit+0.0001;
    let pred = vec3f(f32(atomicLoad(&blend[idx].r)),f32(atomicLoad(&blend[idx].g)),
                     f32(atomicLoad(&blend[idx].b)))/(mass*unit);
    let actual = unpack4x8unorm(rgb[pixel.y*opt.size.x+pixel.x]).xyz;
    let residual = actual-pred;
    let err = residual * inverseSqrt(residual*residual + vec3f(opt.robust));
    let dc = (w/mass)*err;
    let q = (1.0-w)*sharp*dot(dc,color-pred);
    let n = sign(uv)*select(vec2f(h,0.5),vec2f(0,1),abs(uv.y)>side);
    let g = q*n/scale;
    let pos = vec2f(c*g.x-s*g.y,s*g.x+c*g.y);
    let angle = g.y*uv.x*scale.x - g.x*uv.y*scale.y;
    grad.box += vec4f(pos,q*n*uv);
    grad.base += vec4f(dc,angle);
    grad.dx += vec4f(dc*d.x,-q*dist/sharp);
    // Estimate the increase in squared error if this contributor disappears.
    let removed = (pred*mass-w*color)/max(0.0001,mass-w);
    let diff = actual-clamp(removed,vec3f(0),vec3f(1));
    let cost = dot(diff,diff)-dot(residual,residual);
    grad.dy += vec4f(dc*d.y,cost);
  }
  return grad;
}

@compute @workgroup_size(64)
fn raster(@builtin(workgroup_id) id:vec3u, @builtin(local_invocation_index) lane:u32) {
  _ = accumulate(id.x,lane,false);
}

struct Update { delta:vec4f, m:vec4f, v:vec4f }
fn adam(g:vec4f, prevM:vec4f, prevV:vec4f) -> Update {
  let m = mix(g,prevM,0.9);
  let v = mix(g*g,prevV,0.99);
  return Update(opt.rate*opt.bias*m*inverseSqrt(v+vec4f(1e-14)),m,v);
}

@compute @workgroup_size(64)
fn refine(@builtin(workgroup_id) id:vec3u, @builtin(local_invocation_index) lane:u32) {
  let i = id.x;
  partial[lane] = accumulate(i,lane,true);
  storageBarrier();
  workgroupBarrier();
  for (var offset=32u; offset>0u; offset/=2u) {
    if (lane<offset) {
      let b = partial[lane+offset];
      partial[lane].box += b.box;
      partial[lane].base += b.base;
      partial[lane].dx += b.dx;
      partial[lane].dy += b.dy;
    }
    workgroupBarrier();
  }
  if (lane!=0u) { return; }
  var state = states[i];
  var p = state.p;
  let g = partial[0];
  let geomStep = adam(g.box,state.m.box,state.v.box);
  let geom = geomStep.delta;
  state.m.box = geomStep.m;
  state.v.box = geomStep.v;
  let rgbAngleStep = adam(g.base,state.m.base,state.v.base);
  let rgbAngle = rgbAngleStep.delta;
  state.m.base = rgbAngleStep.m;
  state.v.base = rgbAngleStep.v;
  let dxStep = adam(g.dx,state.m.dx,state.v.dx);
  let dx = dxStep.delta;
  state.m.dx = dxStep.m;
  state.v.dx = dxStep.v;
  let dyStep = adam(g.dy,state.m.dy,state.v.dy);
  let dy = dyStep.delta;
  state.m.dy = dyStep.m;
  state.v.dy = dyStep.v;
  let scale = p.box.zw;
  let shift = geom.xy*clamp(scale*0.052,vec2f(0.06),vec2f(0.8));
  let pos = clamp(p.box.xy+shift,vec2f(0),vec2f(opt.size)-1.0);
  let sizes = clamp(scale*exp(geom.zw*0.04),vec2f(0.38),vec2f(opt.size));
  p.box = vec4f(pos,sizes);
  let base = p.base.xyz + 0.017*rgbAngle.xyz + p.dx.xyz*shift.x + p.dy.xyz*shift.y;
  p.base = vec4f(clamp(base,vec3f(-0.25),vec3f(1.25)),p.base.w+rgbAngle.w*0.042);
  if (opt.rich!=0u) {
    p.dx = vec4f(clamp(p.dx.xyz+dx.xyz*(0.008/scale.x),vec3f(-1),vec3f(1)),clamp(p.dx.w+dx.w*0.18,4.0,48.0));
    p.dy = vec4f(clamp(p.dy.xyz+dy.xyz*(0.008/scale.y),vec3f(-1),vec3f(1)),p.dy.w);
  }
  p.dy.w = mix(p.dy.w,g.dy.w,opt.score);
  state.p = p;
  states[i] = state;
}
