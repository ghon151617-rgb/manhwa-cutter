const fileInput = document.getElementById('fileInput');
const filedrop = document.getElementById('filedrop');
const preview = document.getElementById('preview');
const statusEl = document.getElementById('status');
const runBtn = document.getElementById('runBtn');
const downloadBtn = document.getElementById('downloadBtn');
const progressContainer = document.getElementById('progressContainer');
const progressBar = document.getElementById('progressBar');
const progressText = document.getElementById('progressText');

const scanWidthInput = document.getElementById('scanWidth');
const contentThresholdInput = document.getElementById('contentThreshold');
const paddingInput = document.getElementById('padding');
const minGapInput = document.getElementById('minGap');

const origCanvas = document.createElement('canvas');
const scanCanvas = document.createElement('canvas');

let uploadedImages = [];
let results = [];

function setStatus(msg){ statusEl.textContent = msg; }
function updateProgress(pct, msg=''){
  progressContainer.style.display = 'block';
  progressBar.style.width = pct + '%';
  progressText.textContent = `${Math.round(pct)}%`;
  if(msg) setStatus(msg);
}

fileInput.addEventListener('change', e => handleFiles(e.target.files));
filedrop.addEventListener('dragover', e => e.preventDefault());
filedrop.addEventListener('drop', e => {
  e.preventDefault();
  handleFiles(e.dataTransfer.files);
});

function handleFiles(files){
  uploadedImages = [];
  results = [];
  preview.innerHTML = '';
  setStatus('Loading images...');
  const arr = [...files];
  Promise.all(arr.map(loadImage)).then(imgs=>{
    uploadedImages = imgs.filter(Boolean);
    setStatus(`${uploadedImages.length} image(s) loaded`);
    runBtn.disabled = uploadedImages.length === 0;
    downloadBtn.disabled = true;
  });
}

function loadImage(file){
  return new Promise(res=>{
    const img = new Image();
    img.onload = ()=>res(img);
    img.onerror = ()=>res(null);
    img.src = URL.createObjectURL(file);
  });
}

async function runCutter(){
  if(!uploadedImages.length) return;
  preview.innerHTML = '';
  results = [];
  runBtn.disabled = true;
  runBtn.textContent = "Processing...";
  downloadBtn.disabled = true;
  progressContainer.style.display = 'block';
  updateProgress(0,'Starting process...');

  const params = {
    scanWidth: parseInt(scanWidthInput.value),
    threshold: parseFloat(contentThresholdInput.value)/100,
    padding: parseInt(paddingInput.value),
    minGap: parseInt(minGapInput.value)
  };

  for(let i=0;i<uploadedImages.length;i++){
    const img = uploadedImages[i];
    const panels = await analyzeImage(img, params, true, i);
    results.push({img, panels});
    const progress = ((i+1)/uploadedImages.length)*100;
    updateProgress(progress,`Processed ${i+1}/${uploadedImages.length} image(s)...`);
    await new Promise(r => setTimeout(r, 200)); // allow DOM refresh
  }

  setStatus(`Done! Detected panels in ${results.length} image(s).`);
  progressContainer.style.display = 'none';
  runBtn.textContent = "Re-run Cutter";
  runBtn.disabled = false;
  downloadBtn.disabled = false;
}

async function analyzeImage(img, params, showPreview, index){
  const {scanWidth, threshold, padding, minGap} = params;
  const oW = img.width, oH = img.height;
  origCanvas.width = oW; origCanvas.height = oH;
  const oCtx = origCanvas.getContext('2d');
  oCtx.drawImage(img,0,0);

  const scale = oW<=scanWidth ? 1 : scanWidth/oW;
  const sW = Math.round(oW*scale), sH = Math.round(oH*scale);
  scanCanvas.width=sW;scanCanvas.height=sH;
  const sCtx=scanCanvas.getContext('2d');
  sCtx.drawImage(img,0,0,sW,sH);
  const data=sCtx.getImageData(0,0,sW,sH).data;

  const rowThreshold = Math.max(1, Math.floor(sW*threshold));
  const rows=new Uint16Array(sH);
  let offset=0;
  for(let y=0;y<sH;y++){
    let c=0;
    for(let x=0;x<sW;x++){
      const r=data[offset++],g=data[offset++],b=data[offset++],a=data[offset++];
      if(a>30 && (0.299*r+0.587*g+0.114*b)<245) c++;
    }
    rows[y]=c;
  }

  const segs=[];
  let inSeg=false,start=0,empty=0;
  for(let y=0;y<sH;y++){
    const cont=rows[y]>=rowThreshold;
    if(cont){ if(!inSeg){inSeg=true;start=y;} empty=0; }
    else if(inSeg){
      empty++;
      if(empty>=minGap){ segs.push({y1:start,y2:y-empty}); inSeg=false; empty=0; }
    }
  }
  if(inSeg) segs.push({y1:start,y2:sH-1});

  const mapped=segs.map(s=>({
    y1:Math.max(0,Math.round(s.y1/scale)-padding),
    y2:Math.min(oH-1,Math.round(s.y2/scale)+padding)
  }));

  if(showPreview){
    mapped.forEach((seg,j)=>{
      const h=seg.y2-seg.y1;
      const c=document.createElement('canvas');
      c.width=Math.min(600,oW);
      c.height=Math.round(c.width*(h/oW));
      const ctx=c.getContext('2d');
      ctx.drawImage(origCanvas,0,seg.y1,oW,h,0,0,c.width,c.height);
      const im=document.createElement('img');
      im.src=c.toDataURL();
      im.alt=`image${index+1}-panel${j+1}`;
      preview.appendChild(im);
    });
  }
  return mapped;
}

async function downloadAll(){
  if(!results.length){ setStatus('No results. Click Run Cutter first.'); return; }
  const zip=new JSZip();
  let totalPanels=0;
  updateProgress(0,'Preparing ZIP...');
  progressContainer.style.display='block';

  let processed=0;
  for(let i=0;i<results.length;i++){
    const {img,panels}=results[i];
    origCanvas.width=img.width;origCanvas.height=img.height;
    const ctx=origCanvas.getContext('2d');
    ctx.drawImage(img,0,0);
    for(let j=0;j<panels.length;j++){
      const seg=panels[j];
      const h=seg.y2-seg.y1;
      const c=document.createElement('canvas');
      c.width=img.width;c.height=h;
      const cc=c.getContext('2d');
      cc.drawImage(origCanvas,0,seg.y1,img.width,h,0,0,img.width,h);
      const blob=await new Promise(r=>c.toBlob(r,'image/png'));
      zip.file(`img${i+1}_panel${String(j+1).padStart(2,'0')}.png`,blob);
      totalPanels++;
    }
    processed++;
    updateProgress((processed/results.length)*100,`Zipping ${processed}/${results.length} image(s)...`);
    await new Promise(r => setTimeout(r, 100)); // force visible update
  }

  const blob=await zip.generateAsync({type:'blob'});
  saveAs(blob,'manhwa_panels.zip');
  setStatus(`ZIP ready — ${totalPanels} panels.`);
  progressContainer.style.display='none';
}

runBtn.onclick = ()=>runCutter();
downloadBtn.onclick = ()=>downloadAll();

setStatus('Select or drop one or more manhwa stripe images.');
