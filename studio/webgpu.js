import {initialize, snapshot} from './fit.js?v=3';
import {STRIDE} from './hxm.js';

const ROW = 48; // 16 parameters plus first and second moments
const STEPS = 360;
const CHUNK = 18;
const ORDER = [0,1,2,3,5,6,7,4,8,9,10,14,11,12,13];

export function packState(model) {
  const state = new Float32Array(ROW*model.count);
  for (let i=0; i<model.count; i++) {
    for (let j=0; j<ORDER.length; j++) state[i*ROW+j] = model.data[i*STRIDE+ORDER[j]];
  }
  return state;
}

function unpack(model,state) {
  model.count = state.length/ROW;
  for (let i=0; i<model.count; i++) {
    for (let j=0; j<ORDER.length; j++) model.data[i*STRIDE+ORDER[j]] = state[i*ROW+j];
  }
}

// Move the entire row so that survivors keep their Adam history.
export function prune(state,n) {
  const order = Array.from({length:state.length/ROW},(_,i)=>i);
  order.sort((a,b)=>state[b*ROW+15]-state[a*ROW+15]);
  const keep = order.slice(0,n).sort((a,b)=>a-b);
  for (let j=0; j<n; j++) state.copyWithin(j*ROW,keep[j]*ROW,keep[j]*ROW+ROW);
  return state.subarray(0,n*ROW);
}

// Vary the sampling phase on the original grid. Finish at full resolution
// through 2048 square. Larger images rotate through full-resolution subsets.
export function schedule(width,height,rich) {
  const buffer = new ArrayBuffer(STEPS*256);
  const spans = [];
  for (let i=0; i<STEPS; i++) {
    const u = new Uint32Array(buffer,i*256,8);
    const f = new Float32Array(buffer,i*256+32,4);
    const limit = i<216 ? 520000 : i<324 ? 1350000 : 4194304;
    const s = Math.ceil(Math.sqrt(width*height/limit));
    const pitch = Math.ceil(width/s);
    u.set([width,height,s,pitch,i%s,Math.floor(i/s)%s,Number(rich),i+1]);
    const anneal = (i+1)/STEPS;
    const rate = 0.055+0.945*(0.5+0.5*Math.cos(anneal*Math.PI));
    const correction = Math.sqrt(1-0.99**(i+1))/(1-0.9**(i+1));
    f.set([rate, correction, i<252 ? 0.0004 : 0.0144, i===0 ? 1 : 0.2]);
    spans.push(16*pitch*Math.ceil(height/s));
  }
  return {buffer,spans};
}

async function setup(device) {
  const source = await fetch(new URL('refine.wgsl',import.meta.url));
  if (!source.ok) throw Error('Could not load the WebGPU shaders.');
  const module = device.createShaderModule({code:await source.text()});
  const messages = (await module.getCompilationInfo()).messages.filter(m=>m.type==='error');
  if (messages.length) throw Error(messages.map(m=>m.lineNum+': '+m.message).join('\n'));
  const bindings = device.createBindGroupLayout({
    entries:['storage','read-only-storage','storage','uniform'].map((type,binding)=>({
      binding,visibility:GPUShaderStage.COMPUTE,buffer:{type,hasDynamicOffset:binding===3}
    }))
  });
  const layout = device.createPipelineLayout({bindGroupLayouts:[bindings]});
  const stages = await Promise.all(['raster','refine'].map(entryPoint=>
    device.createComputePipelineAsync({layout,compute:{module,entryPoint}})));
  return {bindings,stages};
}

export async function gpuFit(model,image,frameSize,onFrame,onProgress) {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter || adapter.info?.isFallbackAdapter) throw Error('No hardware WebGPU adapter.');
  const device = await adapter.requestDevice();
  const {width,height,count,rich} = model;
  let fault;
  device.onuncapturederror = e=>{fault = e.error;};
  device.lost.then(()=>{fault = Error('WebGPU device lost.');});
  try {
    const {bindings,stages} = await setup(device);
    const {buffer,spans} = schedule(width,height,rich);
    const initial = Math.max(count, Math.min(count*2,Math.floor(width*height/2)));
    const current = {...model,count:initial};
    const frame = initialize(current,image,frameSize,onFrame,19);
    const U = GPUBufferUsage;
    const storage = U.STORAGE|U.COPY_DST;
    function create(size,usage,contents) {
      const gpuBuffer = device.createBuffer({size,usage});
      if (contents) device.queue.writeBuffer(gpuBuffer,0,contents);
      return gpuBuffer;
    }
    const state = packState(current);
    const fields = create(state.byteLength,storage|U.COPY_SRC,state);
    const target = create(image.pixels.byteLength,storage,image.pixels);
    const sums = create(Math.max(...spans),storage);
    const options = create(buffer.byteLength,U.UNIFORM|U.COPY_DST,buffer);
    const readback = create(state.byteLength,U.COPY_DST|U.MAP_READ);
    const group = device.createBindGroup({layout:bindings,
      entries:[fields,target,sums,options].map((b,binding)=>({
        binding,resource:{buffer:b,size:binding===3 ? 48 : b.size}
      }))});
    for (let t=0; t<STEPS; t+=CHUNK) {
      const encoder = device.createCommandEncoder();
      for (let i=t; i<t+CHUNK; i++) {
        encoder.clearBuffer(sums,0,spans[i]);
        const pass = encoder.beginComputePass();
        pass.setBindGroup(0,group,[i*256]);
        for (const stage of stages) {
          pass.setPipeline(stage);
          pass.dispatchWorkgroups(current.count);
        }
        pass.end();
      }
      const bytes = current.count*ROW*4;
      encoder.copyBufferToBuffer(fields,0,readback,0,bytes);
      device.queue.submit([encoder.finish()]);
      await readback.mapAsync(GPUMapMode.READ,0,bytes);
      if (fault) throw fault;
      let rows = new Float32Array(readback.getMappedRange(0,bytes));
      const step = t+CHUNK;
      const n = initial-Math.round((initial-count)*Math.max(0,Math.min(1,(step-36)/180)));
      if (current.count>n) {
        rows = prune(rows,n);
        device.queue.writeBuffer(fields,0,rows);
      }
      unpack(current,rows);
      readback.unmap();
      onFrame(snapshot(current,frame),current.count);
      onProgress(step,STEPS);
    }
    return {...model,data:current.data.slice(0,count*STRIDE)};
  } finally {
    device.destroy();
  }
}
