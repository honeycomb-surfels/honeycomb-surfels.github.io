import test from 'node:test';
import assert from 'node:assert/strict';
import {targetCount} from './budget.js';
import {byteSize} from './hxm.js';
import {cropRect, detector, matchJPEG, psnr, squaredError} from './analysis.js';

test('area rule matches the paper anchor, floor, compression and browser caps', () => {
  const count = (w,h) => targetCount(w,h,true,5e6,16000);
  assert.equal(count(2048,2048),10000);
  assert.equal(count(1024,1024),3536);
  assert.equal(count(512,512),1250);
  assert.equal(count(1000,1000),3412);
  assert.equal(count(2048,512),count(1024,1024));
  assert.equal(count(4096,4096),16000);
  assert.equal(count(18,18),64);
  assert.equal(targetCount(5,5,true,99,6),6);
  for (const rich of [true,false]) {
    const n = targetCount(2048,2048,rich,117800,16000);
    assert.ok(byteSize(n,rich) <= 117800*0.7);
    assert.ok(byteSize(n+1,rich) > 117800*0.7);
  }
});

test('JPEG search keeps the closer encoding and handles unreachable targets', async () => {
  const encoder = async q => ({size: 1000 + q*20});
  for (const [target,q] of [[100,1],[1385,19],[1399,20],[2480,74],[5000,100]]) {
    const found = await matchJPEG(target,encoder);
    assert.equal(found.quality,q);
    assert.equal(found.blob.size,1000+20*q);
  }
});

// Feed two-pixel halo strips, including a final partial block.
function detect(src, jpeg, width=115, height=173, codec) {
  const scanner = detector(width,height,codec);
  function pixels(f,y0,rows) {
    const rgba = new Uint8ClampedArray(width*(rows+4)*4);
    for (let i=0; i<rgba.length; i+=4) {
      const v = f((i/4)%width,Math.floor(i/4/width)+y0-2);
      rgba.fill(v,i,i+3);
    }
    return rgba;
  }
  for (let y=0; y<height; y+=128) {
    const rows = Math.min(height-y,128);
    scanner.scan(y,rows,pixels(src,y,rows),pixels(jpeg,y,rows));
  }
  return scanner.result();
}

test('identical input edges on an 8-pixel boundary are not treated as artifacts', () => {
  const edge = x => x>=32 ? 245 : 55;
  const {regions,jpegPSNR} = detect(edge,edge);
  assert.equal(jpegPSNR,Infinity);
  assert.match(regions[0].label,/no strong signal/);
});

test('detects an introduced block across a strip boundary', () => {
  const {regions} = detect(()=>112,(x,y)=>y>=128 && y<136 && x>=64 && x<72 ? 130 : 112);
  assert.match(regions[0].label,/block/);
  assert.equal(regions[0].x,68);
  assert.equal(regions[0].y,132);
});

test('detects alternating axis-aligned steps on an oblique ramp', () => {
  const src = (x,y) => 128+(x-y)*15;
  const jpg = (x,y) => src(4*Math.floor(x/4),4*Math.floor(y/4));
  assert.ok(detect(src,jpg).regions.some(p=>p.label.includes('stair')));
  assert.ok(!detect(src,src).regions.some(p=>p.label.includes('stair')));
});

test('RGB scores ignore alpha, normalize by pixels and permit offset bands', () => {
  const a = Uint8Array.of(10,0,0,255,0,10,0,255);
  const b = Uint8Array.of(0,0,0,0,10,0,0,0,0,0,0,0);
  assert.equal(squaredError(a,b,4),100);
  assert.equal(psnr(3*255*255,1),0);
  assert.equal(psnr(0,2),Infinity);
});

test('detector labels adapt to the active comparison codec', () => {
  const {regions} = detect(()=>112,(x,y)=>y>=128 && y<136 && x>=64 && x<72 ? 130 : 112, 115, 173, 'WebP');
  assert.equal(regions[0].label,'WebP block edge');
});

test('zoom preserves common crop bounds even for narrow or tiny inputs', () => {
  assert.deepEqual(cropRect(200,90,199,89,64),{x:136,y:42,w:64,h:48});
  assert.deepEqual(cropRect(15,8,2,2,16),{x:0,y:0,w:15,h:8});
});
