import {$,download,notice} from './common.js';

// Assemble the optional offline reader from the same source files as the web
// reader. Fetch the pristine template so no filename or pixels enter the copy.
async function source(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Missing viewer resource');
  return response.text();
}
const withoutImports = text => text.replace(/^import .+;$/gm,'');

$('saveViewer').onclick = async () => {
  $('saveViewer').disabled = true;
  try {
    const [html,style,logo,common,viewer,hxm,decoder,siteLicense,codecLicense,kernelLicense] = await Promise.all([
      'index.html','studio.css','../static/images/logo.svg','common.js','viewer.js','hxm.js','decode-worker.js',
      '../LICENSE','vendor/codec.LICENSE','vendor/hexels.LICENSE'
    ].map(source));
    const doc = new DOMParser().parseFromString(html,'text/html');
    doc.querySelectorAll('#studio, .online, nav, #explain, dialog, script, link, meta[name=description]').forEach(n => n.remove());
    doc.getElementById('viewer').hidden = false;
    doc.title = 'HXM Viewer · Offline';
    const brand = doc.querySelector('.brand');
    brand.href = 'https://honeycomb-surfels.github.io/';
    brand.querySelector('img').src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(logo);
    const css = doc.createElement('style');
    css.textContent = style;
    doc.head.append(css);
    const worker = doc.createElement('script');
    worker.type = 'text/plain';
    worker.id = 'embeddedDecoder';
    worker.textContent = hxm.replace(/^export /gm,'') + '\n' + withoutImports(decoder);
    const app = doc.createElement('script');
    app.type = 'module';
    app.textContent = common + '\n' + withoutImports(viewer);
    doc.body.append(worker,app);
    doc.body.append(doc.createComment([siteLicense,codecLicense,kernelLicense].join('\n')));
    download('HXM-Viewer.html',new Blob(['<!doctype html>\n',doc.documentElement.outerHTML],{type:'text/html'}));
  } catch {
    notice('Could not build the offline viewer. Check your connection and try again.');
  } finally {
    $('saveViewer').disabled = false;
  }
};
