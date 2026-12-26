import { api, InputFile, tasks } from 'sdk';
import { DEFAULT_SYSTEM_PROMPT, MAX_IMAGE_BYTES, MAX_VOICE_BYTES } from './config.js';
import { getKey } from './keys.js';
import {
  appendTurn,
  ensureActiveSession,
  getRecentHistory,
} from './memory.js';
import { synthesizeSpeech, transcribeVoice } from './media.js';
import { askOpenRouter, detectImageMime } from './openrouter.js';
import { escapeHtml, sendLongReply } from './ui.js';

function pickPhotoSize(photos) {
  for (let i = photos.length - 1; i >= 0; i -= 1) {
    if (!photos[i].file_size || photos[i].file_size <= MAX_IMAGE_BYTES) {
      return photos[i];
    }
  }
  return photos[0] ?? null;
}

export function formatError(err) {
  if (err?.code === 'SHARED_FREE_LIMIT') {
    return (
      '⚡ السيرفر المجاني بدون مفتاح وصل للحد المشترك على تليجرام.\n\n' +
      'للحصول على أعلى حد مجاني 100% بدون بطاقة بنكية (والتبديل التلقائي بينها):\n' +
      '1️⃣ Gemini مجاني: aistudio.google.com/apikey ← /setkey gemini AIza...\n' +
      '2️⃣ Cloudflare (10,000 نيورون يومياً): /setkey cf ACCOUNT_ID:TOKEN\n' +
      '3️⃣ Groq (دردشة + صوت عربي): console.groq.com/keys ← /setkey groq gsk_...\n' +
      '4️⃣ NVIDIA NIM: build.nvidia.com ← /setkey nvidia nvapi-...\n' +
      '5️⃣ OpenRouter: openrouter.ai/keys ← /setkey openrouter sk-or-...'
    );
  }
  if (err?.code === 'NEEDS_GROQ_KEY') {
    return '🔑 لتشغيل الرسائل الصوتية والرد بالصوت مجاناً، احصل على مفتاح Groq (console.groq.com/keys) واحفظه عبر:\n/setkey groq gsk_...';
  }
  if (err?.status === 401) return '🔑 مفتاح API غير صالح. حدّثه عبر /setkey.';
  if (err?.status === 402) return '💳 الرصيد غير كافٍ لهذا النموذج. أضف مفاتيح مجانية عبر /setkey gemini أو /setkey cf أو استخدم /model openrouter/free.';
  if (err?.status === 429) return '⏳ حد الطلبات المجاني ممتلئ مؤقتاً. أضف مزوّداً مجانياً إضافياً عبر /setkey (Gemini أو Cloudflare أو NVIDIA) للتبديل التلقائي!';
  if (err?.status === 400 || err?.status === 404) {
    return `⚠️ النموذج رفض الطلب (${err.message}). جرّب نموذجاً آخر عبر /model.`;
  }
  return `⚠️ حدث خطأ:\n${err?.message || 'خطأ غير متوقع'}`;
}

// Executed inside background task `tasks/aiWorker.js` so long AI/STT/TTS calls never hit the 3s webhook handler timer.
export async function processVoiceJob({ chatId, fileId, mimeType }) {
  const apiKey = await getKey('openrouter');
  try {
    await api.sendChatAction({ chat_id: chatId, action: 'record_voice' }).catch(() => {});

    const voiceBytes = await api.getFileContent(fileId);
    const { text: transcript } = await transcribeVoice(voiceBytes, mimeType || 'audio/ogg');

    const { settings, session } = await ensureActiveSession(chatId);
    const history = settings.memoryEnabled ? await getRecentHistory(chatId, session.id) : [];

    const voicePrompt =
      `${session.systemPrompt || DEFAULT_SYSTEM_PROMPT}\n` +
      'المستخدم أرسل رسالة صوتية وسنحول ردك لصوت، اجعل ردك طبيعياً وواضحاً ومختصراً في 2-4 جمل بدون رموز ماركداون.';

    const { reply } = await askOpenRouter({
      apiKey,
      model: settings.model,
      systemPrompt: voicePrompt,
      history,
      userText: transcript,
      maxTokens: 600,
    });

    if (settings.memoryEnabled) {
      await appendTurn(chatId, session.id, `[رسالة صوتية] ${transcript}`, reply, false);
    }

    try {
      await api.sendChatAction({ chat_id: chatId, action: 'upload_voice' }).catch(() => {});
      const audio = await synthesizeSpeech(reply, settings.voiceId || 'fahad');
      await api.sendAudio({
        chat_id: chatId,
        audio: new InputFile(audio.bytes, `reply.${audio.ext}`, { type: audio.mime }),
        title: 'رد المساعد الصوتي',
        performer: session.title,
        caption: `🎙 <i>سمعت:</i> ${escapeHtml(transcript.slice(0, 200))}`,
        parse_mode: 'HTML',
      });
    } catch (ttsErr) {
      console.warn('TTS skipped:', ttsErr?.message);
    }

    await sendLongReply(api, chatId, reply);
  } catch (err) {
    console.error('Voice handler error:', err);
    await api.sendMessage({ chat_id: chatId, text: formatError(err) }).catch(() => {});
  }
}

// Executed inside background task `tasks/aiWorker.js` so long AI replies never hit the 3s webhook handler timer.
export async function processChatJob({ chatId, userText = '', imageFileId = null, imageMime = null }) {
  const apiKey = await getKey('openrouter');
  try {
    await api.sendChatAction({ chat_id: chatId, action: 'typing' }).catch(() => {});

    const { settings, session } = await ensureActiveSession(chatId);
    const history = settings.memoryEnabled ? await getRecentHistory(chatId, session.id) : [];

    let imageBytes = null;
    let resolvedMime = imageMime;
    if (imageFileId) {
      imageBytes = await api.getFileContent(imageFileId);
      if (imageBytes.length > MAX_IMAGE_BYTES) {
        await api.sendMessage({ chat_id: chatId, text: '⚠️ حجم الصورة أكبر من 8 ميجابايت.' });
        return;
      }
      resolvedMime = resolvedMime || detectImageMime(imageBytes);
    }

    const { reply } = await askOpenRouter({
      apiKey,
      model: settings.model,
      systemPrompt: session.systemPrompt || settings.systemPrompt,
      history,
      userText,
      imageBytes,
      imageMime: resolvedMime,
    });

    if (settings.memoryEnabled) {
      const saved = imageBytes ? `[صورة مرفقة] ${userText || 'تحليل صورة'}` : userText;
      await appendTurn(chatId, session.id, saved, reply, Boolean(imageBytes));
    }

    await sendLongReply(api, chatId, reply);
  } catch (err) {
    console.error('AI handler error:', err);
    await api.sendMessage({ chat_id: chatId, text: formatError(err) }).catch(() => {});
  }
}

export async function handleChatMessage(message) {
  const chatId = message.chat.id;
  const text = (message.text ?? '').trim();
  const caption = (message.caption ?? '').trim();

  // 1. Voice-to-Voice path -> offload to background task immediately.
  if (message.voice || message.audio) {
    const voiceObj = message.voice || message.audio;
    if (voiceObj.file_size && voiceObj.file_size > MAX_VOICE_BYTES) {
      await api.sendMessage({ chat_id: chatId, text: '⚠️ حجم الملف الصوتي أكبر من 10 ميجابايت.' });
      return;
    }
    await api.sendChatAction({ chat_id: chatId, action: 'record_voice' }).catch(() => {});
    const payload = {
      job: 'voice',
      chatId,
      fileId: voiceObj.file_id,
      mimeType: voiceObj.mime_type || 'audio/ogg',
    };
    try {
      await tasks.enqueue('aiWorker', payload);
    } catch {
      await processVoiceJob(payload);
    }
    return;
  }

  // 2. Detect text or image input.
  let imageFileId = null;
  let imageMime = null;

  if (Array.isArray(message.photo) && message.photo.length > 0) {
    imageFileId = pickPhotoSize(message.photo)?.file_id ?? null;
  } else if (message.document?.mime_type?.startsWith('image/')) {
    if (message.document.file_size && message.document.file_size > MAX_IMAGE_BYTES) {
      await api.sendMessage({ chat_id: chatId, text: '⚠️ حجم الصورة أكبر من 8 ميجابايت.' });
      return;
    }
    imageFileId = message.document.file_id;
    imageMime = message.document.mime_type;
  }

  const userText = imageFileId ? caption : text;
  if (!userText && !imageFileId) {
    if (message.video || message.document || message.sticker) {
      await api.sendMessage({
        chat_id: chatId,
        text: 'ℹ️ أرسل نصاً، صورة، أو رسالة صوتية — أو جرّب /tools لعرض أدوات الصور والفيديو والمواقع وAPK.',
      });
    }
    return;
  }

  // Offload AI call to background task so Telegram Serverless's 3s webhook wall timer is never exceeded.
  await api.sendChatAction({ chat_id: chatId, action: 'typing' }).catch(() => {});
  const payload = {
    job: 'chat',
    chatId,
    userText,
    imageFileId,
    imageMime,
  };
  try {
    await tasks.enqueue('aiWorker', payload);
  } catch {
    await processChatJob(payload);
  }
}
