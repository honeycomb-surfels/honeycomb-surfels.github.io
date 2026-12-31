import {decode, encode, render, byteSize} from './hxm.js';
import {targetCount} from './budget.js';
import {comparison} from './jpeg.js?v=4';
import {fit} from './fit.js?v=3';

const FRAME_COUNT = 40;
const fitSize = (w, h, factor) => [Math.max(1, Math.round(w*factor)), Math.max(1, Math.round(h*factor))];
const shrink = (w, h, edge) => fitSize(w,h,Math.min(1, edge/Math.max(w,h)));

function sample(bitmap, width, height) {
  const canvas = new OffscreenCanvas(width,height);
  const ctx = canvas.getContext('2d',{willReadFrequently:true});
  ctx.fillStyle = '#fff';
  ctx.fillRect(0,0,width,height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap,0,0,width,height);
  return {width, height, pixels: ctx.getImageData(0,0,width,height).data};
}

let compare;

async function run({file, rich = false, count, engine='quick'}) {
  const start = performance.now();
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('Could not read this image. Try another JPEG, PNG or WebP.');
  }
  const w = bitmap.width, h = bitmap.height;
  const [width,height] = fitSize(w,h,Math.min(1,8192/Math.max(w,h),Math.sqrt(16760000/(w*h))));
  const [sw,sh] = shrink(width,height,1280);
  const maxCount = Math.min(16000, Math.max(1,Math.floor(sw*sh/4)));
  count = Math.min(maxCount, count || targetCount(width,height,rich,file.size,maxCount));
  const frameSize = shrink(width,height,448);
  postMessage({type:'start',width,height,w,h,count,rich,maxCount,frameSize,frameCount:FRAME_COUNT,
    bytes:byteSize(count,rich)});
  function sendFrame(pixels, n) {
    postMessage({type:'frame',pixels,n}, [pixels.buffer]);
  }
  const params = {width,height,count,rich};
  const progress = (step,steps)=>postMessage({type:'progress',step,steps});
  let packed;
  try {
    if (engine==='gpu') {
      const {gpuFit} = await import('./webgpu.js');
      const model = await gpuFit(params,sample(bitmap,width,height),frameSize,sendFrame,progress);
      packed = encode(model);
    } else if (engine==='cuda') {
      const {researchFit} = await import('./research.js');
      packed = await researchFit(params,sample(bitmap,width,height).pixels,frameSize,sendFrame,progress);
    } else {
      const source = sample(bitmap,sw,sh);
      const target = sample(bitmap,...fitSize(sw,sh,
        Math.min(1,Math.sqrt(Math.min(320000,Math.max(48000,count*54))/(sw*sh)))));
      packed = encode(fit(params,source,target,frameSize,sendFrame));
    }
  } finally {
    bitmap.close();
  }
  const fitted = performance.now();
  const decoded = decode(packed);
  if (decoded.count!==count || decoded.width!==width || decoded.height!==height || decoded.rich!==rich) {
    throw Error('Unexpected dimensions or profile in the fitted file.');
  }
  const pixels = render(decoded);
  const canvas = new OffscreenCanvas(width,height);
  canvas.getContext('2d').putImageData(new ImageData(pixels,width,height),0,0);
  sendFrame(sample(canvas,...frameSize).pixels,count);
  const output = canvas.transferToImageBitmap();
  compare = comparison(file,width,height,pixels,packed.length);
  postMessage({type:'ready',packed,output,fitMs:fitted-start,ms:performance.now()-start},
    [packed.buffer,output]);
}

async function makeGIF({frames, width, height}) {
  const {GIFEncoder, quantize, applyPalette} = await import('./vendor/gifenc.js');
  const gif = GIFEncoder();
  // Share one palette to keep still colors stable. Include the full final
  // render as well as a sample of the early, larger primitives.
  const samples = new Uint32Array(width*height + frames.length*1024);
  samples.set(new Uint32Array(frames[frames.length-1].buffer));
  let j = width*height;
  for (const frame of frames) {
    const rgba = new Uint32Array(frame.buffer);
    for (let i = 0; i < 1024; i++) samples[j++] = rgba[Math.floor(i*rgba.length/1024)];
  }
  const palette = quantize(new Uint8Array(samples.buffer),256);
  frames.forEach((pixels,i) => {
    gif.writeFrame(applyPalette(pixels,palette),width,height,
      {palette: i === 0 ? palette : undefined, repeat:-1, delay:50});
  });
  gif.finish();
  const bytes = gif.bytes();
  postMessage({type:'gif',bytes},[bytes.buffer]);
}

self.onmessage = async ({data}) => {
  try {
    if (data.type === 'gif') await makeGIF(data);
    else if (data.type === 'jpeg') postMessage(await compare.analyze(data.quality, data.format));
    else if (data.type === 'crop') postMessage(compare.crop(data));
    else await run(data);
  } catch (err) {
    const type = ['jpeg','crop'].includes(data.type) ? 'comparisonError'
      : data.engine==='gpu' ? 'fallback' : 'error';
    postMessage({type,message:err.message || 'Unable to process this file.'});
  }
};
