// This adapter is only offered by the loopback CUDA launcher. New files and
// slider changes always run in the browser until the visitor opts in again.
function bytes(encoded) {
  const text = atob(encoded);
  return Uint8Array.from(text,c=>c.charCodeAt(0));
}

export async function researchFit(params,rgba,frameSize,onFrame,onProgress) {
  const {width,height,count,rich} = params;
  if (location.hostname!=='127.0.0.1') throw Error('Use the private CUDA launcher.');
  const response = await fetch('/fit',{
    method:'POST',redirect:'error',credentials:'omit',
    headers:{'Content-Type':'application/octet-stream',
      'X-Hexel-Fit':[width,height,count,Number(rich)].join(',')},
    body:rgba
  });
  if (response.status===409) throw Error('The GPU is busy. Wait a moment and try again.');
  if (!response.ok) throw Error('The CUDA launcher could not start the fit.');
  const ctx = new OffscreenCanvas(...frameSize).getContext('2d',{willReadFrequently:true});
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '', packed, frames=0;
  for (;;) {
    const {value,done} = await reader.read();
    if (done) break;
    pending += value;
    const lines = pending.split('\n');
    pending = lines.pop();
    for (const line of lines) {
      const event = JSON.parse(line);
      if (event.error) throw Error(event.error);
      if (event.frame) {
        const image = await createImageBitmap(new Blob([bytes(event.frame)],{type:'image/png'}));
        ctx.drawImage(image,0,0,...frameSize);
        image.close();
        onFrame(ctx.getImageData(0,0,...frameSize).data,event.count);
        frames++;
      }
      if (event.step) onProgress(event.step,event.steps);
      if (event.hxm) packed = bytes(event.hxm);
    }
  }
  if (!packed || frames!==39) throw Error('Incomplete CUDA fit. Check the GPU terminal.');
  return packed;
}
