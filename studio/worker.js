import {decode, encode, render, byteSize} from './hxm.js';
import {fit} from './fit.js';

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

function targetCount(width, height, rich, size, maxCount) {
  // Aim below 70% of source bytes, including the header. The cap keeps
  // fitting interactive. Tiny or already-optimized inputs can still grow.
  const budget = Math.floor((0.7*size-1024)*8/(rich ? 202 : 102));
  const count = Math.max(64, Math.min(Math.round(width*height/115),budget));
  return Math.min(maxCount,count);
}

async function run({file, rich = false, count}) {
  const start = performance.now();
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('Could not read this image. Try another JPEG, PNG or WebP.');
  }
  const w = bitmap.width, h = bitmap.height;
  const [width,height] = fitSize(w,h,Math.min(1,8192/Math.max(w,h),Math.sqrt(16760000/(w*h))));
  const source = sample(bitmap,...shrink(width,height,1280));
  const maxCount = Math.min(16000, Math.max(1,Math.floor(source.width*source.height/4)));
  count = Math.min(maxCount, count || targetCount(width,height,rich,file.size,maxCount));
  const frameSize = shrink(width,height,448);
  const target = sample(bitmap,...fitSize(source.width,source.height,
    Math.min(1,Math.sqrt(Math.min(320000,Math.max(48000,count*54))/(source.width*source.height)))));
  bitmap.close();
  postMessage({type:'start',width,height,w,h,count,rich,maxCount,frameSize,frameCount:FRAME_COUNT,
    bytes:byteSize(count,rich)});
  function sendFrame(pixels, n) {
    postMessage({type:'frame',pixels,n}, [pixels.buffer]);
  }
  const model = fit({width,height,count,rich},source,target,frameSize,sendFrame);
  const packed = encode(model);
  const fitted = performance.now();
  const pixels = render(decode(packed));
  const canvas = new OffscreenCanvas(width,height);
  canvas.getContext('2d').putImageData(new ImageData(pixels,width,height),0,0);
  sendFrame(sample(canvas,...frameSize).pixels,count);
  const output = canvas.transferToImageBitmap();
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
    else await run(data);
  } catch (err) {
    postMessage({type:'error',message:err.message || 'Unable to process this file.'});
  }
};
