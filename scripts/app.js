// Util
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
$('#year').textContent = new Date().getFullYear();

// Presets
$$('.preset').forEach(btn => btn.addEventListener('click', () => {
  const t = $('#stylePrompt');
  t.value = (t.value ? t.value + '\n' : '') + btn.dataset.preset;
}));

// Canvas masking
let drawing = false, erasing = false, last = null;
const imgEl = $('#baseImage');
const canvas = $('#maskCanvas');
const ctx = canvas.getContext('2d');
const brush = $('#brushSize');
const dpr = Math.max(1, window.devicePixelRatio || 1);

function resizeCanvas() {
  const box = canvas.getBoundingClientRect();
  canvas.width = Math.floor(box.width * dpr);
  canvas.height = Math.floor(box.height * dpr);
  ctx.scale(dpr, dpr);
  ctx.clearRect(0,0,canvas.width,canvas.height);
  // keep mask when resizing? Simple reset for now
}

window.addEventListener('resize', resizeCanvas);

$('#uploadInput').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const url = URL.createObjectURL(file);
  imgEl.src = url;
  imgEl.onload = () => resizeCanvas();
});

$('#toggleErase').addEventListener('click', (e) => {
  erasing = !erasing;
  e.currentTarget.textContent = erasing ? 'Paint' : 'Erase';
});
$('#clearMask').addEventListener('click', () => ctx.clearRect(0,0,canvas.width,canvas.height));

canvas.addEventListener('pointerdown', (e) => { drawing = true; last = e; });
canvas.addEventListener('pointerup', () => { drawing = false; last = null; });
canvas.addEventListener('pointerleave', () => { drawing = false; last = null; });
canvas.addEventListener('pointermove', (e) => {
  if (!drawing) return;
  const rect = canvas.getBoundingClientRect();
  const x = e.clientX - rect.left; const y = e.clientY - rect.top;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.globalCompositeOperation = erasing ? 'destination-out' : 'source-over';
  ctx.strokeStyle = 'rgba(0,0,0,1)';
  ctx.lineWidth = +brush.value;
  ctx.beginPath();
  if (last) ctx.moveTo(last.clientX - rect.left, last.clientY - rect.top);
  ctx.lineTo(x, y); ctx.stroke();
  last = e;
});

function canvasToPNGDataURL() {
  return canvas.toDataURL('image/png'); // black=paint, transparent=keep; model expects black/white; server converts
}

// Generate flow
async function uploadAndRender(file, prompt, maskDataUrl) {
  const form = new FormData();
  form.append('photo', file);
  form.append('maskDataUrl', maskDataUrl);

  const upRes = await fetch('/api/upload', { method: 'POST', body: form });
  if (!upRes.ok) throw new Error('Upload failed');
  const { imageUrl, maskUrl } = await upRes.json();

  const renderRes = await fetch('/api/render', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageUrl, maskUrl, prompt })
  });
  if (!renderRes.ok) throw new Error('Render failed');
  const { renderedUrl } = await renderRes.json();
  return renderedUrl;
}

async function handleGenerate() {
  const file = $('#uploadInput').files[0];
  const prompt = $('#stylePrompt').value.trim();
  if (!file) return alert('Upload a photo first');
  if (!prompt) return alert('Describe the style to generate');

  $('#genStatus').textContent = 'Uploading…';
  $('#avatarPreview').src = '/assets/loading.gif';
  try {
    const url = await uploadAndRender(file, prompt, canvasToPNGDataURL());
    $('#genStatus').textContent = 'Done';
    $('#avatarPreview').src = url;
  } catch (e) {
    console.error(e);
    $('#genStatus').textContent = 'Something went wrong';
    alert(e.message);
  }
}

$('#generateBtn').addEventListener('click', handleGenerate);

// Booking (Calendly). If API Event Type URI is configured, server returns a single-use link. Otherwise, opens your public link w/ prefill.
async function openBooking() {
  const name = prompt('Your name'); if (!name) return;
  const email = prompt('Your email'); if (!email) return;
  const res = await fetch('/api/book-url', { method: 'POST', headers: { 'Content-Type':'application/json' }, body: JSON.stringify({ name, email }) });
  const data = await res.json();
  if (data.url) window.open(data.url, '_blank'); else alert('Could not create booking link');
}
$('#bookBtn').addEventListener('click', openBooking);
$('#bookBtn2').addEventListener('click', openBooking);