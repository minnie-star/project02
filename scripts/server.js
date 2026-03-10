import express from 'express';
import multer from 'multer';
import fetch from 'node-fetch';
import dotenv from 'dotenv';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import crypto from 'crypto';

dotenv.config();
const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(express.static('public'));

// ===== AWS S3 =====
const s3 = new S3Client({
  region: process.env.AWS_REGION,
  credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY }
});
const BUCKET = process.env.S3_BUCKET;

async function putS3(key, contentType, bodyBuffer) {
  await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: bodyBuffer, ContentType: contentType, ACL: 'private' }));
  const signed = await getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key: key }), { expiresIn: 3600 });
  return { key, signedUrl: signed, httpUrl: `https://${BUCKET}.s3.${process.env.AWS_REGION}.amazonaws.com/${key}` };
}

// ===== Upload (photo + optional mask data URL) =====
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
app.post('/api/upload', upload.single('photo'), async (req, res) => {
  try {
    const file = req.file;
    if (!file) return res.status(400).json({ error: 'No file' });

    const imgKey = `uploads/${Date.now()}_${crypto.randomUUID()}.jpg`;
    const { httpUrl: imageUrl, signedUrl: imageSigned } = await putS3(imgKey, file.mimetype, file.buffer);

    let maskUrl = null;
    if (req.body.maskDataUrl) {
      const b64 = req.body.maskDataUrl.split(',')[1];
      const buf = Buffer.from(b64, 'base64');
      const { httpUrl } = await putS3(`masks/${Date.now()}_${crypto.randomUUID()}.png`, 'image/png', buf);
      maskUrl = httpUrl;
    }
    res.json({ imageUrl, imageSigned, maskUrl });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Upload failed' });
  }
});

// ===== Replicate Inpainting =====
// Official model: black-forest-labs/flux-fill-dev (inpainting). Inputs: image, mask, prompt, strength, num_inference_steps
// Docs: https://replicate.com/black-forest-labs/flux-fill-dev/api
const REPLICATE_TOKEN = process.env.REPLICATE_API_KEY;

async function runReplicateInpaint({ imageUrl, maskUrl, prompt }) {
  // Per Replicate HTTP API: use POST /v1/models/{owner}/{model}/predictions for official models
  // Ref: HTTP API docs
  const create = await fetch('https://api.replicate.com/v1/models/black-forest-labs/flux-fill-dev/predictions', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${REPLICATE_TOKEN}`, 'Content-Type': 'application/json', 'Prefer': 'wait=60' },
    body: JSON.stringify({ input: { image: imageUrl, mask: maskUrl, prompt, strength: 0.85, num_inference_steps: 30 } })
  });
  if (!create.ok) throw new Error('Replicate create failed');
  const prediction = await create.json();
  // If it didn’t finish in 60s, poll
  let pred = prediction;
  while (pred.status && !['succeeded','failed','canceled'].includes(pred.status)) {
    await new Promise(r => setTimeout(r, 1200));
    const r = await fetch(`https://api.replicate.com/v1/predictions/${pred.id}`, { headers: { 'Authorization': `Bearer ${REPLICATE_TOKEN}` } });
    pred = await r.json();
  }
  if (pred.status !== 'succeeded') throw new Error('Replicate failed');
  const out = Array.isArray(pred.output) ? pred.output[0] : pred.output;
  return out;
}

app.post('/api/render', async (req, res) => {
  try {
    const { imageUrl, maskUrl, prompt } = req.body;
    if (!imageUrl || !prompt) return res.status(400).json({ error: 'Missing input' });
    const renderedUrl = await runReplicateInpaint({ imageUrl, maskUrl, prompt });
    res.json({ renderedUrl });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message || 'Render failed' });
  }
});

// ===== Calendly booking =====
// If EVENT_TYPE_API_URI is set (format: https://api.calendly.com/event_types/UUID), we create a single-use link.
// Else we use PUBLIC_EVENT_LINK and prefill name/email.
app.post('/api/book-url', async (req, res) => {
  const { name, email } = req.body || {};
  if (!name || !email) return res.status(400).json({ error: 'Missing name/email' });
  const token = process.env.CALENDLY_TOKEN;
  const eventApiUri = process.env.EVENT_TYPE_API_URI; // API event type
  const publicEventUrl = process.env.PUBLIC_EVENT_LINK; // e.g., https://calendly.com/username/30min

  try {
    if (eventApiUri && eventApiUri.startsWith('https://api.calendly.com/event_types/')) {
      const r = await fetch('https://api.calendly.com/scheduling_links', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ max_event_count: 1, owner: eventApiUri, owner_type: 'EventType' })
      });
      const data = await r.json();
      const url = data?.resource?.scheduling_link || data?.data?.resource?.booking_url; // tolerate API shape
      if (url) return res.json({ url });
    }
    // Fallback: public link with prefill
    if (!publicEventUrl) throw new Error('No Calendly link configured');
    const u = new URL(publicEventUrl);
    u.searchParams.set('name', name);
    u.searchParams.set('email', email);
    return res.json({ url: u.toString() });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Calendly error' });
  }
});

app.listen(4000, () => console.log('Server running on http://localhost:4000'));