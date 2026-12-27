import {decode,render} from './hxm.js';

self.onmessage = async ({data:file}) => {
  try {
    const model = decode(new Uint8Array(await file.arrayBuffer()));
    const {width,height,count,rich} = model;
    const pixels = render(model);
    postMessage({width,height,count,rich,pixels},[pixels.buffer]);
  } catch (err) {
    postMessage({error:err.message || 'Could not open this HXM file.'});
  }
};
