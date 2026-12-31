import {$, download, size, format} from './common.js';

const quality = $('quality');
const locator = $('locator');
const score = value => Number.isFinite(value) ? value.toFixed(2)+' dB' : 'Exact';
let state, metrics, center, region, span, busy, sequence = 0;
let formatKey = 'jpeg';
const codecLabel = () => formatKey === 'webp' ? 'WebP' : 'JPEG';

function syncCodecLabels() {
  const label = codecLabel();
  $('compareHeading').textContent = `${label} vs. Hexels`;
  $('qualityTitle').textContent = `${label} quality`;
  $('codecName').textContent = label;
  $('saveJPEG').querySelector('span').textContent = `Save ${label}`;
  $('jpegCrop').setAttribute('aria-label', `Decoded ${label} crop`);
}

async function detectWebpSupport() {
  if (typeof OffscreenCanvas === 'undefined') return;
  try {
    const canvas = new OffscreenCanvas(2, 2);
    canvas.getContext('2d');
    const blob = await canvas.convertToBlob({type: 'image/webp', quality: 0.8});
    if (blob.type === 'image/webp') {
      $('codecSwitch').hidden = false;
      $('jumpComparison').querySelector('span').textContent = 'Compare with JPEG / WebP ↓';
    }
  } catch {
    // Keep WebP toggle hidden when the browser cannot encode WebP.
  }
}
detectWebpSupport();

function toggle(active) {
  busy = active;
  for (const id of ['saveJPEG','quality','matchSize']) $(id).disabled = active;
  document.querySelectorAll('input[name=codec]').forEach(el => { el.disabled = active; });
  $('comparisonBody').inert = active;
  $('comparisonBody').setAttribute('aria-busy',String(active));
}

export function clearComparison() {
  state = metrics = center = null;
  $('comparisonBody').hidden = true;
  $('compareStatus').textContent = 'Ready after fitting completes.';
  $('jpegSize').textContent = '—';
  toggle(true);
}

export function startComparison(worker, file, meta, bytes) {
  state = {worker, file, width:meta.width, height:meta.height, bytes,
    resized:meta.w !== meta.width || meta.h !== meta.height};
  span = matchMedia('(max-width: 570px)').matches ? 32 : 64;
  const factor = Math.min(320/meta.width,200/meta.height);
  locator.width = Math.max(1,Math.round(meta.width*factor));
  locator.height = Math.max(1,Math.round(meta.height*factor));
  analyze();
}

function analyze(value) {
  sequence++;
  toggle(true);
  const label = codecLabel();
  $('compareStatus').textContent = value
    ? `Encoding ${label}…`
    : `Matching .hxm file size (${label})…`;
  state.worker.postMessage({type:'jpeg', quality:value, format:formatKey});
}

function requestCrop() {
  state.worker.postMessage({type:'crop',x:center.x,y:center.y,span,sequence:++sequence});
}

function select(index) {
  const n = metrics.regions.length;
  region = (index+n)%n;
  center = metrics.regions[region];
  requestCrop();
}

function manual(x,y) {
  if (busy || !metrics) return;
  region = -1;
  center = {x:Math.max(0,Math.min(state.width-1,x)), y:Math.max(0,Math.min(state.height-1,y)),label:'Custom crop'};
  requestCrop();
}

function fileSize(id,bytes) {
  $(id).textContent = size(bytes);
  $(id).title = format(bytes)+' bytes';
}

function qualityLabel() {
  $('qualityLabel').textContent = quality.value;
  quality.style.setProperty('--percent',100*(quality.value-1)/99+'%');
}

function showMetrics(data) {
  if (data.format && data.format !== formatKey) return;
  metrics = data;
  syncCodecLabels();
  const label = codecLabel();
  const {bytes,width,height,resized,file} = state;
  const diff = (data.blob.size-bytes)/bytes*100;
  const relative = diff === 0 ? 'same size as .hxm' :
    (Math.abs(diff) < 0.05 ? '<0.1' : Math.abs(diff).toFixed(1))+'% '+(diff < 0 ? 'smaller' : 'larger')+' than .hxm';
  const modeLabel = data.auto ? 'Size-matched' : `${label} quality ${data.quality}`;
  $('compareStatus').textContent = modeLabel+' at '+width+' × '+height+
    (resized ? ' (resized)' : '')+` — ${label} is `+relative+'.';
  quality.value = data.quality;
  qualityLabel();
  fileSize('jpegSize',data.blob.size);
  fileSize('inputBytes',file.size);
  fileSize('jpegBytes',data.blob.size);
  fileSize('hexelBytes',bytes);
  $('jpegFull').textContent = score(data.jpegPSNR);
  $('hexelFull').textContent = score(data.hexelPSNR);
  select(0);
}

function draw(data) {
  const {x,y,w,h} = data.rect;
  for (const [id,pixels] of [['inputCrop',data.input],['jpegCrop',data.compressed],['hexelCrop',data.fit]]) {
    const canvas = $(id);
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').putImageData(new ImageData(pixels,w,h),0,0);
  }
  $('jpegLocal').textContent = score(data.jpegPSNR);
  $('hexelLocal').textContent = score(data.hexelPSNR);
  $('regionLabel').textContent = center.label;
  $('regionIndex').textContent = region < 0 ? 'Custom' : (region+1)+' / '+metrics.regions.length;
  for (const id of ['previousRegion','nextRegion']) $(id).disabled = region >= 0 && metrics.regions.length < 2;
  $('cropDimensions').textContent = w+' × '+h+' px';
  $('zoomOut').disabled = span >= 128 || (w === state.width && h === state.height);
  $('zoomIn').disabled = span <= 16 || (state.width <= span/2 && state.height <= span*3/8);
  const ctx = locator.getContext('2d');
  const sx = locator.width/state.width, sy = locator.height/state.height;
  ctx.fillStyle = 'white';
  ctx.fillRect(0,0,locator.width,locator.height);
  ctx.drawImage($('original'),0,0,locator.width,locator.height);
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#13130d';
  ctx.strokeRect(x*sx,y*sy,w*sx,h*sy);
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#ffc12e';
  ctx.strokeRect(x*sx,y*sy,w*sx,h*sy);
  $('comparisonBody').hidden = false;
  toggle(false);
}

export function showComparison(data) {
  if (!state) return;
  if (data.type === 'metrics') showMetrics(data);
  if (data.type === 'crop' && data.sequence === sequence) draw(data);
  if (data.type === 'comparisonError') {
    const label = codecLabel();
    clearComparison();
    $('compareStatus').textContent = `${label} comparison unavailable. Your Hexel exports are still ready.`;
  }
}

document.querySelectorAll('input[name=codec]').forEach(el => {
  el.onchange = () => {
    formatKey = el.value === 'webp' ? 'webp' : 'jpeg';
    syncCodecLabels();
    if (state) analyze();
  };
});
$('jumpComparison').onclick = () => {
  $('comparisonTitle').focus({preventScroll:true});
  $('comparison').scrollIntoView({block:'start'});
};
quality.oninput = qualityLabel;
quality.onchange = () => analyze(Number(quality.value));
$('matchSize').onclick = () => analyze();
$('saveJPEG').onclick = () => {
  const name = state.file.name.replace(/\.[^.]+$/,'');
  const ext = formatKey === 'webp' ? 'webp' : 'jpg';
  download(`${name}-q${metrics.quality}.${ext}`,metrics.blob);
};
$('nextRegion').onclick = () => select(region+1);
$('previousRegion').onclick = () => select(region < 0 ? -1 : region-1);
$('zoomIn').onclick = () => { span = Math.max(16,span/2); requestCrop(); };
$('zoomOut').onclick = () => { span = Math.min(128,span*2); requestCrop(); };
locator.onclick = e => {
  const r = locator.getBoundingClientRect();
  manual((e.clientX-r.left)*state.width/r.width,(e.clientY-r.top)*state.height/r.height);
};
locator.onkeydown = e => {
  if (busy || !center) return;
  const move = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
  if (!move) return;
  e.preventDefault();
  manual(center.x+move[0]*span/4,center.y+move[1]*span/4);
};
