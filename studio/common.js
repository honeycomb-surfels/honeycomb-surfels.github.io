export const $ = id => document.getElementById(id);
export const format = number => number.toLocaleString('en-US');
export function size(bytes) {
  if (bytes < 1000) return bytes + ' B';
  if (bytes < 1e6) return (bytes/1000).toFixed(1) + ' KB';
  return (bytes/1e6).toFixed(2) + ' MB';
}
export function notice(message = '') {
  $('notice').textContent = message;
  $('notice').hidden = !message;
  if (message) $('notice').scrollIntoView({block:'nearest'});
}
export function download(name, blob) {
  const link = document.createElement('a');
  link.download = name;
  link.href = URL.createObjectURL(blob);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href),60000);
}
export function savePNG(canvas, name) {
  canvas.toBlob(blob => {
    if (blob) download(name + '.png',blob);
    else notice('Could not export the PNG on this device.');
  },'image/png');
}
export function fileInput(button, input, open) {
  $(button).onclick = () => $(input).click();
  $(input).onchange = () => {
    const file = $(input).files[0];
    $(input).value = '';
    if (file) open(file);
  };
}
export function installDrop(open) {
  let depth = 0;
  const hide = () => { $('dropOverlay').hidden = true; depth = 0; };
  window.addEventListener('dragenter',e => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    depth++;
    $('dropOverlay').hidden = false;
  });
  window.addEventListener('dragover',e => e.preventDefault());
  window.addEventListener('dragleave',() => { if (--depth <= 0) hide(); });
  window.addEventListener('drop',e => {
    e.preventDefault();
    hide();
    if (e.dataTransfer.files[0]) open(e.dataTransfer.files[0]);
  });
  window.addEventListener('paste',e => {
    if (e.clipboardData?.files[0]) open(e.clipboardData.files[0]);
  });
}
