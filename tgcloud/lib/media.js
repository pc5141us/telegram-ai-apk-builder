import { fetch, FormData, InputFile } from 'sdk';
import {
  GROQ_STT_MODEL,
  GROQ_STT_URL,
  GROQ_TTS_ARABIC_MODEL,
  GROQ_TTS_ENGLISH_MODEL,
  GROQ_TTS_URL,
  POLLINATIONS_FREE_IMAGE_BASE,
  POLLINATIONS_GEN_BASE,
} from './config.js';
import { getKey, getKeysList } from './keys.js';
import { base64ToUint8Array, detectImageMime, readResponseBytes } from './openrouter.js';

function randomSeed() {
  return Math.floor(Math.random() * 1_000_000_000);
}

// Strip markdown symbols so spoken TTS sounds natural.
export function cleanTextForSpeech(text, maxChars = 600) {
  return String(text ?? '')
    .replace(/```[\s\S]*?```/g, ' كود برمجي ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[*_~#>\[\]]/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxChars);
}

// 1. Free Image Generation: Cloudflare Workers AI FLUX (free 10K Neurons/day) -> Pollinations (keyed or classic).
export async function generateImage(prompt) {
  const cleanPrompt = (prompt ?? '').trim();
  if (!cleanPrompt) throw new Error('اكتب وصفاً للصورة المطلوبة.');

  const cfKeys = await getKeysList('cloudflare');
  for (const pair of cfKeys) {
    const idx = pair.indexOf(':');
    if (idx <= 0) continue;
    const accountId = pair.slice(0, idx).trim();
    const cfToken = pair.slice(idx + 1).trim();
    if (!accountId || !cfToken) continue;
    try {
      const cfUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/black-forest-labs/flux-1-schnell`;
      const cfRes = await fetch(cfUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ prompt: cleanPrompt, num_steps: 4 }),
      });
      if (cfRes.ok) {
        const data = await cfRes.json().catch(() => null);
        const b64 = data?.result?.image;
        if (b64) {
          const bytes = base64ToUint8Array(b64);
          if (bytes.length >= 500) {
            const mime = detectImageMime(bytes, 'image/jpeg');
            const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
            return { bytes, mime, ext };
          }
        }
      }
    } catch (cfErr) {
      console.warn('Cloudflare FLUX fallback:', cfErr?.message);
    }
  }

  const polliKey = await getKey('pollinations');
  const encoded = encodeURIComponent(cleanPrompt);
  const seed = randomSeed();

  let url;
  const headers = {};
  if (polliKey) {
    url = `${POLLINATIONS_GEN_BASE}/image/${encoded}?model=flux&width=1024&height=1024&seed=${seed}`;
    headers.Authorization = `Bearer ${polliKey}`;
  } else {
    url = `${POLLINATIONS_FREE_IMAGE_BASE}${encoded}?width=768&height=768&nologo=true&seed=${seed}`;
  }

  const res = await fetch(url, { method: 'GET', headers });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(body.slice(0, 200) || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }

  const bytes = await readResponseBytes(res);
  if (!bytes || bytes.length < 500) {
    throw new Error('لم يتم استلام بيانات صورة صالحة.');
  }

  const mime = detectImageMime(bytes, 'image/jpeg');
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  return { bytes, mime, ext };
}

// 2. Free Video Generation (Pollinations Video API — runs inside background task tasks/generateVideo.js).
export async function generateVideo(prompt, duration = 4) {
  const cleanPrompt = (prompt ?? '').trim();
  if (!cleanPrompt) throw new Error('اكتب وصفاً للفيديو المطلوب.');

  const polliKey = await getKey('pollinations');
  if (!polliKey) {
    const err = new Error('NEEDS_POLLINATIONS_KEY');
    err.code = 'NEEDS_POLLINATIONS_KEY';
    throw err;
  }

  const encoded = encodeURIComponent(cleanPrompt);
  const url = `${POLLINATIONS_GEN_BASE}/video/${encoded}?model=wan&duration=${duration}&seed=${randomSeed()}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${polliKey}` },
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(body.slice(0, 200) || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }

  const bytes = await readResponseBytes(res);
  if (!bytes || bytes.length < 2000) {
    throw new Error('لم يتم استلام ملف فيديو صالح.');
  }

  return { bytes, mime: 'video/mp4', ext: 'mp4' };
}

// 3. Free Speech-to-Text via Groq Whisper Large V3 Turbo (no credit card required).
export async function transcribeVoice(voiceBytes, mime = 'audio/ogg') {
  const groqKey = await getKey('groq');
  if (!groqKey) {
    const err = new Error('NEEDS_GROQ_KEY');
    err.code = 'NEEDS_GROQ_KEY';
    throw err;
  }

  const form = new FormData();
  form.append('file', new InputFile(voiceBytes, 'voice.ogg', { type: mime }));
  form.append('model', GROQ_STT_MODEL);
  form.append('response_format', 'json');

  const res = await fetch(GROQ_STT_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${groqKey}` },
    body: form,
  });

  const raw = await res.text();
  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {}

  if (!res.ok) {
    const err = new Error(data?.error?.message || `Groq STT HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }

  const text = (data?.text ?? '').trim();
  if (!text) throw new Error('لم أتمكن من تمييز الكلام في الرسالة الصوتية.');
  return { text };
}

// 4. Free Text-to-Speech via Groq Orpheus (Arabic Saudi + English) or Pollinations fallback.
export async function synthesizeSpeech(rawText, voiceId = 'fahad') {
  const spoken = cleanTextForSpeech(rawText);
  if (!spoken) throw new Error('لا يوجد نص لتحويله لصوت.');

  const isArabic = /[\u0600-\u06FF]/.test(spoken);
  const groqKey = await getKey('groq');

  if (groqKey) {
    const model = isArabic ? GROQ_TTS_ARABIC_MODEL : GROQ_TTS_ENGLISH_MODEL;
    const voice = isArabic ? voiceId || 'fahad' : 'troy';

    const res = await fetch(GROQ_TTS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${groqKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        input: spoken,
        voice,
        response_format: 'wav',
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const err = new Error(body.slice(0, 200) || `Groq TTS HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }

    const bytes = await readResponseBytes(res);
    return { bytes, mime: 'audio/wav', ext: 'wav' };
  }

  const polliKey = await getKey('pollinations');
  if (polliKey) {
    const encoded = encodeURIComponent(spoken);
    const res = await fetch(`${POLLINATIONS_GEN_BASE}/audio/${encoded}?voice=nova`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${polliKey}` },
    });
    if (!res.ok) {
      throw new Error(`Pollinations TTS HTTP ${res.status}`);
    }
    const bytes = await readResponseBytes(res);
    return { bytes, mime: 'audio/mpeg', ext: 'mp3' };
  }

  const err = new Error('NEEDS_TTS_KEY');
  err.code = 'NEEDS_TTS_KEY';
  throw err;
}
