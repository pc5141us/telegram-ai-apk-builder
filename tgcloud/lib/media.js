import { fetch } from 'sdk';
import {
  GEMINI_NATIVE_BASE,
  POLLINATIONS_FREE_IMAGE_BASE,
  POLLINATIONS_GEN_BASE,
} from './config.js';
import { getKey, getKeysList } from './keys.js';
import {
  base64ToUint8Array,
  detectImageMime,
  readResponseBytes,
  uint8ArrayToBase64,
} from './openrouter.js';

const GEMINI_STT_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3-flash-preview'];
const GEMINI_TTS_MODELS = [
  'gemini-2.5-flash-preview-tts',
  'gemini-3.1-flash-tts-preview',
  'gemini-3.8-flash-lite-tts',
];
const GEMINI_IMAGE_MODELS = ['gemini-3.1-flash-lite-image', 'gemini-2.5-flash-image'];
const VALID_GEMINI_VOICES = new Set(['Puck', 'Charon', 'Kore', 'Aoede', 'Zephyr', 'Fenrir']);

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

// Wrap raw 16-bit mono PCM (from Gemini TTS audio/L16) in a standard 44-byte WAV header.
export function pcmToWav(pcmBytes, sampleRate = 24000, channels = 1, bitsPerSample = 16) {
  const byteRate = (sampleRate * channels * bitsPerSample) >> 3;
  const blockAlign = (channels * bitsPerSample) >> 3;
  const dataSize = pcmBytes.length;
  const wav = new Uint8Array(44 + dataSize);
  const view = new DataView(wav.buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i += 1) wav[offset + i] = str.charCodeAt(i);
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
  wav.set(pcmBytes, 44);
  return wav;
}

// 1. Image Generation: tries Google Gemini Image first, falls back to free Pollinations if Gemini free tier has 0 image quota.
export async function generateImage(prompt) {
  const cleanPrompt = (prompt ?? '').trim();
  if (!cleanPrompt) throw new Error('اكتب وصفاً للصورة المطلوبة.');

  const geminiKeys = await getKeysList('gemini');
  for (const key of geminiKeys) {
    for (const model of GEMINI_IMAGE_MODELS) {
      try {
        const res = await fetch(`${GEMINI_NATIVE_BASE}/${model}:generateContent`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': key,
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: cleanPrompt }] }],
            generationConfig: { responseModalities: ['IMAGE'] },
          }),
        });
        if (!res.ok) continue;
        const data = await res.json().catch(() => null);
        const parts = data?.candidates?.[0]?.content?.parts || [];
        const imgPart = parts.find((p) => p?.inlineData?.data);
        if (imgPart) {
          const bytes = base64ToUint8Array(imgPart.inlineData.data);
          if (bytes.length >= 500) {
            const mime = imgPart.inlineData.mimeType || detectImageMime(bytes, 'image/png');
            const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
            return { bytes, mime, ext };
          }
        }
      } catch (e) {
        console.warn(`Gemini image ${model} skipped:`, e?.message);
      }
    }
  }

  // Fallback to free Pollinations when Gemini free tier doesn't include image generation.
  const polliKey = await getKey('pollinations');
  const encoded = encodeURIComponent(cleanPrompt);
  const seed = randomSeed();
  const url = polliKey
    ? `${POLLINATIONS_GEN_BASE}/image/${encoded}?model=flux&width=1024&height=1024&seed=${seed}`
    : `${POLLINATIONS_FREE_IMAGE_BASE}${encoded}?width=768&height=768&nologo=true&seed=${seed}`;
  const headers = polliKey ? { Authorization: `Bearer ${polliKey}` } : {};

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

// 2. Video Generation (Pollinations Video API — runs inside background task tasks/generateVideo.js).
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

// 3. Speech-to-Text via Google Gemini Native Audio Understanding (supports Telegram OGG directly!).
export async function transcribeVoice(voiceBytes, mime = 'audio/ogg') {
  const keys = await getKeysList('gemini');
  if (keys.length === 0) {
    const err = new Error('NEEDS_GEMINI_KEY');
    err.code = 'NEEDS_GEMINI_KEY';
    throw err;
  }

  const audioB64 = uint8ArrayToBase64(voiceBytes);
  let lastErr = null;

  for (const key of keys) {
    for (const model of GEMINI_STT_MODELS) {
      try {
        const res = await fetch(`${GEMINI_NATIVE_BASE}/${model}:generateContent`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': key,
          },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: 'استمع للتسجيل الصوتي واكتب النص المنطوق فقط بدقة وبنفس اللغة بدون أي تعليق أو شرح إضافي.',
                  },
                  {
                    inlineData: {
                      mimeType: mime || 'audio/ogg',
                      data: audioB64,
                    },
                  },
                ],
              },
            ],
            generationConfig: { maxOutputTokens: 1024 },
          }),
        });

        const raw = await res.text();
        let data = null;
        try {
          data = JSON.parse(raw);
        } catch {}

        if (!res.ok) {
          const err = new Error(data?.error?.message || `Gemini STT HTTP ${res.status}`);
          err.status = res.status;
          throw err;
        }

        const parts = data?.candidates?.[0]?.content?.parts || [];
        const text = parts
          .map((p) => p?.text ?? '')
          .join('')
          .trim();
        if (text) return { text };
      } catch (err) {
        console.warn(`Gemini STT ${model} failed:`, err?.message);
        lastErr = err;
      }
    }
  }

  throw lastErr || new Error('لم أتمكن من تمييز الكلام في الرسالة الصوتية.');
}

// 4. Text-to-Speech via Google Gemini Native TTS (free tier, Arabic & English, WAV output).
export async function synthesizeSpeech(rawText, voiceId = 'Puck') {
  const spoken = cleanTextForSpeech(rawText);
  if (!spoken) throw new Error('لا يوجد نص لتحويله لصوت.');

  const keys = await getKeysList('gemini');
  if (keys.length === 0) {
    const err = new Error('NEEDS_GEMINI_KEY');
    err.code = 'NEEDS_GEMINI_KEY';
    throw err;
  }

  const voiceName = VALID_GEMINI_VOICES.has(voiceId) ? voiceId : 'Puck';
  let lastErr = null;

  for (const key of keys) {
    for (const model of GEMINI_TTS_MODELS) {
      try {
        const res = await fetch(`${GEMINI_NATIVE_BASE}/${model}:generateContent`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': key,
          },
          body: JSON.stringify({
            contents: [
              {
                parts: [{ text: `Read aloud clearly and naturally:\n${spoken}` }],
              },
            ],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
            },
          }),
        });

        const raw = await res.text();
        let data = null;
        try {
          data = JSON.parse(raw);
        } catch {}

        if (!res.ok) {
          const err = new Error(data?.error?.message || `Gemini TTS HTTP ${res.status}`);
          err.status = res.status;
          throw err;
        }

        const parts = data?.candidates?.[0]?.content?.parts || [];
        const audioPart = parts.find((p) => p?.inlineData?.data);
        if (!audioPart) continue;

        const audioBytes = base64ToUint8Array(audioPart.inlineData.data);
        const mimeType = String(audioPart.inlineData.mimeType || 'audio/L16;rate=24000');

        if (/L16|pcm/i.test(mimeType)) {
          const rateMatch = mimeType.match(/rate=(\d+)/i);
          const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
          return { bytes: pcmToWav(audioBytes, sampleRate), mime: 'audio/wav', ext: 'wav' };
        }
        if (/mpeg|mp3/i.test(mimeType)) {
          return { bytes: audioBytes, mime: 'audio/mpeg', ext: 'mp3' };
        }
        return { bytes: audioBytes, mime: 'audio/wav', ext: 'wav' };
      } catch (err) {
        console.warn(`Gemini TTS ${model} failed:`, err?.message);
        lastErr = err;
      }
    }
  }

  throw lastErr || new Error('تعذّر تحويل الرد إلى صوت عبر Google Gemini.');
}
