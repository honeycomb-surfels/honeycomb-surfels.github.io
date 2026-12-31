import {$,size,format,notice,download,savePNG,fileInput,installDrop} from './common.js';
import {openHxm} from './viewer.js';
import {byteSize} from './hxm.js';
import {targetCount} from './budget.js';
import {clearComparison, startComparison, showComparison} from './comparison.js?v=4';
import {testPattern} from './pattern.js';
import './offline.js';

const canvas = $('reconstruction');
const ctx = canvas.getContext('2d');
const original = $('original');
const timeline = $('timeline');
const count = $('count');
const engine = $('engine');
const localCUDA = location.hostname==='127.0.0.1' && document.querySelector('meta[name=local-cuda]');
const engineNames = {gpu:'WebGPU',quick:'CPU',cuda:'CUDA'};
if (!navigator.gpu) engine.querySelector('[value=gpu]').disabled = true;
if (!navigator.gpu || matchMedia('(pointer: coarse)').matches) engine.value = 'quick';
if (localCUDA) {
  $('researchPanel').hidden = false;
  $('privacy').textContent = 'Only Research Quality sends pixels to your GPU server.';
}
const profile = () => document.querySelector('input[name=profile]:checked').value === 'rich';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let photo, sampleKind = null, started = false, customCount = false, request = 0;
let worker, meta, result, gif, frames = [], animation, lastFrame;
let sampleFrame = false;
const basename = () => photo.name.replace(/\.[^.]+$/,'') + '-hexels';

function range(el) {
  el.style.setProperty('--percent',100*(el.value-el.min)/Math.max(1,el.max-el.min)+'%');
}
function compare(active) {
  $('pictureBox').classList.toggle('solo', !active);
  $('compare').setAttribute('aria-pressed',String(active));
}
function wipe() {
  $('pictureBox').style.setProperty('--split',$('wipe').value+'%');
}
$('wipe').oninput = wipe;
$('compare').onclick = () => {
  if ($('wipe').value === '0' || $('wipe').value === '100') {
    $('wipe').value = 50;
    wipe();
  }
  compare($('compare').getAttribute('aria-pressed') !== 'true');
};

function expand(on) {
  $('player').classList.toggle('expanded',on);
  const label = on ? 'Exit expanded preview' : 'Expand preview';
  $('expandPlayer').title = label;
  $('expandPlayer').setAttribute('aria-label',label);
  if (on) $('expandPlayer').focus();
}
$('expandPlayer').onclick = () => expand(!$('player').classList.contains('expanded'));
window.addEventListener('keydown',e => { if (e.key === 'Escape') expand(false); });

function frame(index) {
  if (index === lastFrame) return;
  lastFrame = index;
  const full = result && index === frames.length-1;
  const [w,h] = full ? [meta.width,meta.height] : meta.frameSize;
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  if (full) ctx.drawImage(result.output,0,0);
  else ctx.putImageData(new ImageData(frames[index],w,h),0,0);
  $('fitTag').textContent = full ? 'Hexels' : 'Fitting · ' + (index+1) + '/' + meta.frameCount;
  timeline.value = index+1;
  range(timeline);
  $('position').textContent = String(index+1).padStart(2,'0')+' / '+meta.frameCount;
}
function stop() {
  cancelAnimationFrame(animation);
  animation = null;
  $('playback').title = 'Play animation';
  $('playback').setAttribute('aria-label','Play animation');
  $('playback').querySelector('use').setAttribute('href','#play');
}
function play() {
  if (animation) return stop();
  const start = sampleFrame || lastFrame === frames.length-1 ? 0 : lastFrame;
  sampleFrame = false;
  $('playback').title = 'Pause animation';
  $('playback').setAttribute('aria-label','Pause animation');
  $('playback').querySelector('use').setAttribute('href','#pause');
  const t0 = performance.now();
  function tick(t) {
    const index = Math.min(frames.length-1,start+Math.floor(Math.max(0,t-t0)/50));
    frame(index);
    if (index === frames.length-1) stop();
    else animation = requestAnimationFrame(tick);
  }
  tick(t0);
}
$('playback').onclick = play;
timeline.oninput = () => {
  stop();
  sampleFrame = false;
  frame(Number(timeline.value)-1);
};

function recommendedCount(rich = profile()) {
  return meta && photo ? targetCount(meta.width, meta.height, rich, photo.size, meta.maxCount) : null;
}
function updateRecommendedUI() {
  const rec = recommendedCount();
  const btn = $('reset');
  const label = btn.querySelector('span');
  if (rec == null) {
    btn.disabled = true;
    btn.classList.remove('modified');
    label.textContent = 'Recommended detail';
    return;
  }
  const recPct = 100 * (rec - Number(count.min)) / Math.max(1, Number(count.max) - Number(count.min));
  count.style.setProperty('--rec-percent', Math.max(0, Math.min(100, recPct)) + '%');
  const differs = Number(count.value) !== rec;
  btn.classList.toggle('modified', differs);
  btn.disabled = !differs || $('options').disabled;
  label.textContent = differs
    ? `Reset to recommended (${format(rec)})`
    : `At recommended (${format(rec)})`;
}
function showSize() {
  const n = Number(count.value);
  const bytes = byteSize(n, profile());
  $('countLabel').textContent = format(n);
  $('newSize').textContent = size(bytes);
  const pct = 100*(1-bytes/Math.max(1,photo.size));
  $('delta').hidden = false;
  $('delta').classList.toggle('larger',pct < 0);
  const rounded = Math.abs(pct) >= 99.5 ? Math.abs(pct).toFixed(1) : Math.round(Math.abs(pct));
  $('delta').textContent = Math.abs(pct) < 0.5 ? 'Similar size' : rounded+(pct > 0 ? '% smaller' : '% larger');
  $('profileDescription').textContent = profile() ? 'Gradient color per Hexel' : 'Flat color per Hexel';
  range(count);
  updateRecommendedUI();
}

function enabled(active) {
  for (const id of ['playback','timeline','gif','png','hxm','inspect','compare']) $(id).disabled = !active;
}
function failure(message) {
  worker?.terminate();
  $('player').classList.remove('busy');
  $('progress').hidden = true;
  $('stopFit').hidden = true;
  $('options').disabled = !meta;
  updateRecommendedUI();
  $('example').hidden = false;
  if (result) {
    $('gif').lastChild.textContent = 'Save GIF';
    $('gif').disabled = false;
  } else {
    enabled(false);
    compare(true);
    $('wipe').value = 100;
    wipe();
  }
  notice(message);
}

function run(file, kind, n, method=engine.value) {
  stop();
  const isBuiltInSample = kind === 'vector' || kind === 'honeybee';
  const start = performance.now();
  worker?.terminate();
  clearComparison();
  result?.output.close();
  result = gif = lastFrame = null;
  frames = [];
  notice();
  if (photo !== file) {
    if (original.src) URL.revokeObjectURL(original.src);
    original.src = URL.createObjectURL(file);
    photo = file;
    customCount = false;
    $('wipe').value = 59;
    wipe();
    compare(isBuiltInSample);
  }
  sampleKind = kind;
  enabled(false);
  meta = null;
  $('engineNote').hidden = true;
  $('stopFit').hidden = method==='quick';
  $('options').disabled = true;
  $('progress').hidden = false;
  $('progress').textContent = method==='cuda' ? 'Starting CUDA…' : 'Fitting image…';
  $('fileName').textContent = file.name;
  $('oldSize').textContent = size(file.size);
  $('fitTime').textContent = '';
  $('dimensions').textContent = '';
  $('example').hidden = kind === 'vector';
  $('credit').hidden = kind !== 'honeybee';
  $('openPhotoSample').hidden = kind === 'honeybee';
  $('openPattern').hidden = file === chart;
  $('player').classList.add('busy');
  $('gif').lastChild.textContent = 'Save GIF';
  worker = new Worker('worker.js?v=4',{type:'module'});
  function fallback() {
    engine.value = 'quick';
    run(file,kind,n);
    $('engineNote').hidden = false;
    $('engineNote').textContent = 'WebGPU unavailable — running Quick (CPU) instead.';
  }
  worker.onerror = ({target}) => {
    if (target !== worker) return;
    if (method==='gpu' && !result) return fallback();
    failure('The image worker could not start. Try a recent browser or a smaller file.');
  };
  worker.onmessage = ({data, target}) => {
    if (target !== worker) return;
    if (data.type === 'fallback') return fallback();
    if (data.type === 'error') return failure(data.message);
    if (data.type === 'start') {
      meta = data;
      const {width,height,w,h,maxCount} = data;
      $('pictureBox').style.setProperty('--ratio',width/height);
      $('dimensions').textContent = (w===width && height===h ? '' : 'Resized to ') + width + ' × ' + height;
      count.max = maxCount;
      count.min = Math.min(32,maxCount);
      count.value = data.count;
      timeline.max = data.frameCount;
      if (localCUDA) {
        const ok = Math.min(width,height)>=64 && Math.max(width,height)<=4096 && width*height<=4194304;
        $('researchFit').disabled = !ok;
        $('researchNote').textContent = ok
          ? 'Sends the image to your local CUDA server. May take several minutes.'
          : 'CUDA requires 64–4,096 px per side and at most 4.19 MP total.';
      }
      showSize();
    } else if (data.type === 'frame') {
      frames.push(data.pixels);
      if (!reducedMotion.matches || frames.length === 1) frame(frames.length-1);
      $('progress').textContent = 'Fitting ' + format(data.n) + ' Hexels…';
    } else if (data.type === 'progress') {
      $('progress').textContent = engineNames[method]+' · Step '+format(data.step)+' / '+format(data.steps);
      if (method==='cuda' && data.step===500) $('progress').textContent = 'CUDA · Preparing pruning…';
    } else if (data.type === 'ready') {
      result = data;
      lastFrame = null;
      sampleFrame = (sampleKind === 'vector' || sampleKind === 'honeybee') && !n;
      frame(sampleFrame ? 2 : frames.length-1);
      $('player').classList.remove('busy');
      $('fitTime').textContent = engineNames[method]+' · '+((performance.now()-start)/1000).toFixed(2)+' s';
      $('stopFit').hidden = true;
      $('progress').hidden = true;
      $('options').disabled = false;
      updateRecommendedUI();
      $('newSize').textContent = size(result.packed.byteLength);
      enabled(true);
      startComparison(worker, file, meta, result.packed.byteLength);
    } else if (data.type === 'gif') {
      gif = new Blob([data.bytes],{type:'image/gif'});
      $('gif').lastChild.textContent = 'Save GIF';
      $('gif').disabled = false;
      download(basename()+'.gif',gif);
    } else showComparison(data);
  };
  worker.postMessage({file, rich:profile(), count:n, engine:method});
}
function refresh() {
  if (photo) run(photo,sampleKind,Number(count.value));
}
function changeProfile() {
  if (!photo) return;
  const rec = recommendedCount();
  const next = !customCount && rec != null ? rec : Number(count.value);
  count.value = next;
  run(photo, sampleKind, next);
}
document.querySelectorAll('input[name=profile]').forEach(el => { el.onchange = changeProfile; });
engine.onchange = refresh;
$('stopFit').onclick = () => {
  engine.value = 'quick';
  run(photo,sampleKind,meta?.count);
};
if (localCUDA) $('researchFit').onclick = () => run(photo,sampleKind,Number(count.value),'cuda');
count.oninput = () => {
  const rec = recommendedCount();
  if (rec != null) customCount = Number(count.value) !== rec;
  showSize();
};
count.onchange = refresh;
$('reset').onclick = () => {
  if (!photo) return;
  customCount = false;
  const rec = recommendedCount();
  if (rec != null) {
    count.value = rec;
    run(photo, sampleKind, rec);
  } else {
    run(photo, sampleKind);
  }
};
$('hxm').onclick = () => download(basename()+'.hxm',new Blob([result.packed],{type:'application/octet-stream'}));
$('png').onclick = () => {
  const png = document.createElement('canvas');
  png.width = meta.width;
  png.height = meta.height;
  png.getContext('2d').drawImage(result.output,0,0);
  savePNG(png,basename());
};
$('gif').onclick = () => {
  if (gif) return download(basename()+'.gif',gif);
  $('gif').disabled = true;
  $('gif').lastChild.textContent = 'Encoding…';
  const [width,height] = meta.frameSize;
  worker.postMessage({type:'gif',frames,width,height});
};
$('inspect').onclick = () => openFile(new File([result.packed],basename()+'.hxm'));

async function example() {
  const id = ++request;
  started = true;
  try {
    const response = await fetch('honeycomb-art.png');
    if (!response.ok) throw new Error();
    const blob = await response.blob();
    if (id === request) run(new File([blob],'honeycomb-art.png',{type:'image/png'}),'vector');
  } catch {
    if (id === request) failure('Could not load the example. Try opening a photo.');
  }
}
async function honeybeeSample() {
  const id = ++request;
  started = true;
  try {
    const response = await fetch('honeybee.jpg');
    if (!response.ok) throw new Error();
    const blob = await response.blob();
    if (id === request) {
      window.scrollTo(0,0);
      run(new File([blob],'honeybee.jpg',{type:'image/jpeg'}),'honeybee');
    }
  } catch {
    if (id === request) failure('Could not load honeybee.jpg. Try opening a local photo.');
  }
}
function openFile(file) {
  request++;
  notice();
  if (/\.hxm$/i.test(file.name)) {
    location.hash = 'viewer';
    route();
    openHxm(file);
    return;
  }
  if (!/^image\/(jpeg|png|webp)$/i.test(file.type) || file.size > 50e6) {
    return notice('Open one JPEG, PNG or WebP up to 50 MB, or a .hxm file.');
  }
  started = true;
  if (location.hash === '#viewer') location.hash = 'studio';
  route();
  run(file,null);
}
fileInput('openPhoto','photo',openFile);
installDrop(openFile);
$('example').onclick = () => { window.scrollTo(0,0); example(); };
$('openPhotoSample').onclick = honeybeeSample;
let chart;
$('openPattern').onclick = async () => {
  const id = ++request;
  try {
    chart ??= await testPattern();
    if (id === request) openFile(chart);
  } catch (error) {
    if (id === request) notice(error.message);
  }
};

function route() {
  const viewer = location.hash === '#viewer';
  $('studio').hidden = viewer;
  $('viewer').hidden = !viewer;
  document.title = (viewer ? 'HXM Viewer' : 'Hexel Studio')+' · Honeycomb Surfels';
  document.querySelectorAll('nav a').forEach(a => {
    if (a.hash === (viewer ? '#viewer' : '#studio')) a.setAttribute('aria-current','page');
    else a.removeAttribute('aria-current');
  });
  stop();
  expand(false);
  $('instructions').close();
  window.scrollTo(0,0);
  if (!viewer && !started) example();
}
$('explain').onclick = () => $('instructions').showModal();
$('instructions').querySelector('.close').onclick = () => $('instructions').close();
for (const link of $('instructions').querySelectorAll('a[href^="#"]')) {
  link.onclick = () => $('instructions').close();
}
window.addEventListener('hashchange',() => { notice(); route(); });
route();
