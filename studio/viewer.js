import {$,size,format,notice,savePNG,fileInput,installDrop} from './common.js';

const decoded = $('decoded');
const embedded = $('embeddedDecoder');
const localWorker = embedded && URL.createObjectURL(new Blob([embedded.textContent],{type:'text/javascript'}));
let reader;
let modelName;
let request = 0;

function zoom(actual) {
  decoded.classList.toggle('actual',actual);
  $('zoom').textContent = actual ? 'Fit to window' : 'Actual size';
  if (actual) {
    const view = $('viewport');
    view.scrollLeft = (view.scrollWidth-view.clientWidth)/2;
    view.scrollTop = (view.scrollHeight-view.clientHeight)/2;
  }
}

export function openHxm(file) {
  request++;
  reader?.terminate();
  notice();
  $('openHxm').disabled = false;
  $('openHxm').lastChild.textContent = 'Open .hxm';
  if (file.size > 4000000 || !/\.hxm$/i.test(file.name)) {
    notice('Choose a 2D .hxm file up to 4 MB.');
    return;
  }
  reader = embedded ? new Worker(localWorker) : new Worker('decode-worker.js',{type:'module'});
  $('openHxm').disabled = true;
  $('openHxm').lastChild.textContent = 'Opening…';
  function finish() {
    reader.terminate();
    $('openHxm').disabled = false;
    $('openHxm').lastChild.textContent = 'Open .hxm';
  }
  reader.onerror = () => {
    finish();
    notice('Could not run the decoder. Try a current browser.');
  };
  reader.onmessage = ({data}) => {
    finish();
    if (data.error) return notice(data.error);
    const {width,height,count,rich,pixels} = data;
    decoded.width = width;
    decoded.height = height;
    decoded.getContext('2d').putImageData(new ImageData(pixels,width,height),0,0);
    $('prompt').hidden = true;
    $('viewerTools').hidden = false;
    decoded.hidden = false;
    modelName = file.name.replace(/\.hxm$/i,'');
    $('modelName').textContent = file.name;
    $('modelInfo').textContent = [width+' × '+height, format(count)+' Hexels',
      rich ? 'Detailed' : 'Compact', size(file.size)].join(' · ');
    zoom(false);
  };
  reader.postMessage(file);
}
fileInput('openHxm','hxmFile',openHxm);
$('browseHxm').onclick = () => $('hxmFile').click();
$('saveDecoded').onclick = () => savePNG(decoded,modelName);
$('zoom').onclick = () => zoom(!decoded.classList.contains('actual'));
if (embedded) {
  installDrop(openHxm);
} else {
  $('openSample').onclick = async () => {
    const id = ++request;
    try {
      const response = await fetch('honeybee.hxm');
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      if (id === request) openHxm(new File([blob],'honeybee.hxm'));
    } catch {
      if (id === request) notice('Could not load honeybee.hxm. Open a local .hxm file instead.');
    }
  };
}
