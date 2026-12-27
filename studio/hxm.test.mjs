// Run with Node 22.18+ or node --experimental-default-type=module --test studio/hxm.test.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {byteSize, encode, decode, render, STRIDE} from './hxm.js';
import {fit} from './fit.js';

test('paper file sizes at 10k Hexels', () => {
  assert.equal(byteSize(10000, false),128524);
  assert.equal(byteSize(10000, true),253524);
});

for (const rich of [false,true]) {
  test('unaligned bit fields and independent integer stream, rich=' + rich, () => {
    const count = 7;
    const data = new Float32Array(STRIDE*count);
    for (let i = 0; i < count; i++) {
      data.set([i*2,6-i,i+1,i+2,0.3,0.3,i/7,0.9,0,0.04,0.01,-0.02,0.02,0.03,10], i*STRIDE);
    }
    const file = encode({width:15,height:7,rich,count,data});
    const h = JSON.parse(new TextDecoder().decode(file.subarray(12, 12+new DataView(file.buffer).getUint32(8,true))));
    assert.equal(new TextDecoder().decode(file.subarray(0,8)),'HXIMG004');
    assert.deepEqual(h.fields.map(f => f.bits), rich ? [16,14,12,12,14,10] : [16,14,12,10]);
    let offset = 1024;
    for (let j = 0; j < h.fields.length; j++) {
      const {bits,min,step} = h.fields[j];
      const start = [0,2,4,5,8,14][j], n = [2,2,1,3,6,1][j];
      const bytes = Math.ceil(n*count*bits/8);
      let buf = 0n;
      for (let b = bytes-1; b >= 0; b--) buf = 256n*buf + BigInt(file[offset+b]);
      for (let i = 0; i < count*n; i++) {
        const code = Number(buf & ((1n<<BigInt(bits))-1n));
        buf >>= BigInt(bits);
        const k = start+i%n;
        const v = data[Math.floor(i/n)*STRIDE + k];
        const actual = j===0 ? v/(k===0 ? 15 : 7) : j===1 ? Math.log(v) : j===4 ? -10*v : v;
        assert.ok(Math.abs(code*step+min-actual) < step/2+1e-6);
      }
      offset += bytes;
    }
    assert.equal(offset,file.length);
    const model = decode(file);
    assert.ok(model.data.every((v,i) => Math.abs(v-(!rich && i%STRIDE >= 8 && i%STRIDE < 14 ? 0 : data[i])) < 0.001));
    assert.throws(() => decode(file.subarray(0,-1)));
    assert.throws(() => decode(new Uint8Array([...file,0])));
    file.fill(255,8,12);
    assert.throws(() => decode(file));
  });
}

test('a positive x slope in memory increases red to the right', () => {
  const data = Float32Array.of(1,0,2,2,0,0.5,0,0,0.25,0,0,0,0,0,10);
  const pixels = render(decode(encode({width:3,height:1,rich:true,count:1,data})));
  assert.deepEqual([...pixels],[64,0,0,255,127,0,0,255,191,0,0,255]);
});

test('fitting a non-square field reduces pixel error', () => {
  const width = 72, height = 41;
  const pixels = Uint8ClampedArray.from({length:width*height*4},(_,i) =>
    i%4 === 3 ? 255 : i%4 === 0 ? (i>>2)%width*3 : Math.floor((i>>2)/width)*5);
  const image = {width,height,pixels};
  const mse = p => p.reduce((acc,v,i) => acc+(v-pixels[i])**2,0)/p.length;
  for (const rich of [false,true]) {
    const frames = [];
    const fitResult = fit({width,height,rich,count:97},image,image,[width,height],p => frames.push(p));
    const result = render(decode(encode(fitResult)));
    assert.equal(frames.length,39); // worker adds the decoded result as frame 40
    assert.ok(mse(result) < mse(frames[0])*0.1);
  }
});

test('the viewer can decode the shipped example', () => {
  const file = readFileSync(new URL('./honeybee.hxm', import.meta.url));
  const model = decode(file);
  assert.equal(model.width,1280);
  assert.equal(model.height,958);
  assert.equal(model.rich,true);
});
