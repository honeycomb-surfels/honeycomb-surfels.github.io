import {cropRect, detector, matchJPEG, psnr, squaredError} from './analysis.js?v=4';

const FORMATS = {
  jpeg: {mime: 'image/jpeg', label: 'JPEG'},
  webp: {mime: 'image/webp', label: 'WebP'},
};

function context(w,h) {
  const ctx = new OffscreenCanvas(w,h).getContext('2d',{willReadFrequently:true});
  ctx.fillStyle = 'white';
  ctx.fillRect(0,0,w,h);
  return ctx;
}

// One instance per completed fit. Reuse the exact final HXM pixels when the
// visitor changes codec or quality. No reads from the animation preview.
export function comparison(file, width, height, hexels, bytes) {
  let ref, encoded, hexelPSNR;
  const strip = context(width,132);
  const patch = context(128,96);
  async function encode(quality, format) {
    const spec = FORMATS[format] || FORMATS.jpeg;
    const blob = await ref.canvas.convertToBlob({type:spec.mime,quality:quality/100});
    if (blob.type !== spec.mime) throw new Error(`This browser cannot encode ${spec.label}.`);
    return blob;
  }

  async function analyze(quality, format = 'jpeg') {
    const spec = FORMATS[format] || FORMATS.jpeg;
    const normalized = spec.mime === 'image/webp' ? 'webp' : 'jpeg';
    if (!ref) {
      const source = await createImageBitmap(file);
      ref = context(width,height);
      ref.imageSmoothingQuality = 'high';
      ref.drawImage(source,0,0,width,height);
      source.close();
    }
    const match = quality
      ? {quality,blob:await encode(quality,normalized)}
      : await matchJPEG(bytes, q => encode(q,normalized));
    encoded?.close();
    encoded = await createImageBitmap(match.blob);
    if (encoded.width !== width || encoded.height !== height) throw new Error(`${spec.label} dimensions changed.`);
    const scan = detector(width,height,spec.label);
    let error = 0;
    // Read only a band at a time to limit scratch space on large uploads.
    for (let y = 0; y < height; y += 128) {
      const rows = Math.min(128,height-y);
      const pixels = ref.getImageData(0,y-2,width,rows+4).data;
      strip.drawImage(encoded,0,2-y);
      scan.scan(y,rows,pixels,strip.getImageData(0,0,width,rows+4).data);
      if (hexelPSNR == null) {
        error += squaredError(pixels.subarray(width*8,width*(rows+2)*4),hexels,y*width*4);
      }
    }
    hexelPSNR ??= psnr(error,width*height);
    return {type:'metrics', ...scan.result(), hexelPSNR, blob:match.blob, quality:match.quality, auto:!quality, format:normalized};
  }

  function crop({x,y,span,sequence}) {
    const rect = cropRect(width,height,x,y,span);
    const {x:left,y:top,w,h} = rect;
    const input = ref.getImageData(left,top,w,h).data;
    patch.drawImage(encoded,-left,-top);
    const compressed = patch.getImageData(0,0,w,h).data;
    const fit = new Uint8ClampedArray(input.length);
    for (let row = 0; row < h; row++) {
      const start = ((top+row)*width+left)*4;
      fit.set(hexels.subarray(start,start+w*4),row*w*4);
    }
    return {type:'crop',sequence,rect,input,compressed,fit,
      jpegPSNR:psnr(squaredError(input,compressed),w*h),
      hexelPSNR:psnr(squaredError(input,fit),w*h)};
  }
  return {analyze,crop};
}
