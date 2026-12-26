import { api, InputFile } from 'sdk';
import { generateVideo } from '../lib/media.js';

// Background task for async video generation (triggered via tasks.enqueue('generateVideo', ...)).
export default async function (input) {
  const { chatId, prompt, duration = 4 } = input ?? {};
  if (!chatId || !prompt) return;

  try {
    await api.sendChatAction({ chat_id: chatId, action: 'upload_video' }).catch(() => {});
    const { bytes, mime, ext } = await generateVideo(prompt, duration);

    await api.sendVideo({
      chat_id: chatId,
      video: new InputFile(bytes, `video.${ext}`, { type: mime }),
      caption: `🎬 تم توليد الفيديو:\n${prompt.slice(0, 900)}`,
    });
  } catch (err) {
    console.error('generateVideo task error:', err);
    const msg =
      err?.code === 'NEEDS_POLLINATIONS_KEY'
        ? '🔑 لتوليد الفيديو مجاناً، احفظ مفتاح Pollinations (enter.pollinations.ai) عبر:\n/setkey pollinations sk_...'
        : `⚠️ تعذّر توليد الفيديو:\n${err?.message || 'خطأ غير متوقع'}`;

    await api.sendMessage({ chat_id: chatId, text: msg }).catch(() => {});
  }
}
