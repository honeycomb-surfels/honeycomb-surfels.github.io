import test from 'node:test';
import assert from 'node:assert/strict';
import {packState, prune, schedule} from './webgpu.js';
import {initialize, snapshot} from './fit.js';
import {STRIDE} from './hxm.js';

test('GPU layout, removal scores and Adam moments stay aligned across repeated pruning',()=>{
  const data = Float32Array.from({length:5*STRIDE},(_,i)=>i);
  const state = packState({count:5,data});
  assert.deepEqual([...state.subarray(0,16)],[0,1,2,3,5,6,7,4,8,9,10,14,11,12,13,0]);
  for (let i=0; i<5; i++) {
    state[48*i+15] = [1,6,-1,5,8][i];
    state.fill(i+1,i*48+16,i*48+48);
  }
  const kept = prune(state,3);
  assert.deepEqual([kept[0],kept[48],kept[96]],[15,45,60]);
  const final = prune(kept,2);
  assert.equal(final.length,96);
  assert.deepEqual([...final.subarray(16,48)],Array(32).fill(2));
  assert.deepEqual([...final.subarray(64)],Array(32).fill(5));
  assert.equal(final[48],60);
});

test('sampling spans cover every phase, fit standard buffer limits and finish dense at 2K',()=>{
  for (const [width,height] of [[2048,2048],[1280,958],[8192,2045],[411,731],[1,1]]) {
    const {buffer,spans} = schedule(width,height,true);
    assert.equal(spans.length,360);
    const phases = new Set();
    let prevRate = Infinity;
    for (let i=0; i<spans.length; i++) {
      const [w,h,s,pitch,ox,oy,rich,step] = new Uint32Array(buffer,i*256,8);
      assert.deepEqual([w,h,rich,step],[width,height,1,i+1]);
      assert.equal(pitch,Math.ceil(w/s));
      assert.equal(spans[i],16*pitch*Math.ceil(h/s));
      assert.ok(spans[i]<=128*1024*1024);
      assert.ok(ox<s && oy<s);
      const [rate,bias] = new Float32Array(buffer,i*256+32,2);
      assert.ok(rate<=prevRate && rate>0 && bias>0);
      prevRate=rate;
      if (i>=324) phases.add(oy*s+ox);
      if (w*h<=2048*2048 && i>=324) assert.equal(s,1);
      if (i===359) assert.equal(phases.size,s*s);
    }
  }
});

test('refined preview uses the same pixel grid as its source including odd sizes',()=>{
  const width=53, height=79, count=128;
  const image={width,height,pixels:new Uint8ClampedArray(width*height*4).fill(127)};
  const model={width,height,count,rich:true};
  const sizes=[];
  const frame=initialize(model,image,[34,50],(pixels,n)=>{
    assert.equal(pixels.length,34*50*4);
    sizes.push(n);
  },19);
  assert.equal(sizes.length,19);
  assert.equal(sizes.at(-1),count);
  assert.equal(snapshot(model,frame).length,34*50*4);
  assert.ok(model.data.every(Number.isFinite));
});
