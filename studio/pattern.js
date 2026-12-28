// Lossless input with known edge geometry, independent of either encoder.
export function testPattern() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 768;
  const ctx = canvas.getContext('2d');
  const ink = '#142334', paper = '#fff9e8', gold = '#ffbf29', teal = '#00848c';
  function ramp(...colors) {
    const gradient = ctx.createLinearGradient(0,0,512,384);
    colors.forEach((color,i) => gradient.addColorStop(i/(colors.length-1),color));
    return gradient;
  }
  function quadrant(x,y,fill) {
    ctx.restore();
    ctx.save();
    ctx.translate(x,y);
    ctx.beginPath();
    ctx.rect(0,0,512,384);
    ctx.clip();
    ctx.fillStyle = fill;
    ctx.fillRect(0,0,512,384);
  }
  ctx.save();
  quadrant(0,0,ramp('#fff7b9',gold,'#eb4a26'));
  ctx.translate(256,192);
  ctx.rotate(-0.42);
  ctx.fillStyle = ink;
  for (let i = -13; i <= 13; i++) ctx.fillRect(25*i,-340,14+i*0.8,680);

  quadrant(512,0,ramp(ink,teal,'#8af6d9'));
  ctx.fillStyle = paper;
  for (let i = 0; i < 48; i++) {
    ctx.beginPath();
    ctx.moveTo(256,192);
    ctx.arc(256,192,169,Math.PI*i/24,Math.PI*(i+0.5)/24);
    ctx.fill();
  }

  quadrant(0,384,ramp(ink,'#543475','#f77c66'));
  ctx.strokeStyle = gold;
  for (let i = 1; i <= 15; i++) {
    ctx.lineWidth = i;
    ctx.beginPath();
    ctx.arc(256,192,i*i*1.6,0,2*Math.PI);
    ctx.stroke();
  }

  quadrant(512,384,ramp('#ee4734','#ffaa45','#fef1a6'));
  ctx.fillStyle = ramp('#69ede4',teal,ink);
  ctx.beginPath();
  ctx.moveTo(0,20);
  ctx.lineTo(512,364);
  ctx.lineTo(0,384);
  ctx.fill();
  ctx.restore();
  return new Promise((resolve,reject) => canvas.toBlob(blob => {
    if (blob) resolve(new File([blob],'edge-chart.png',{type:'image/png'}));
    else reject(new Error('Unable to create the test chart.'));
  },'image/png'));
}
