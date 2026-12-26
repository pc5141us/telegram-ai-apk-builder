import { BotApiError } from 'sdk';
import { ARABIC_VOICES, PRESET_MODELS, getModelLabel } from './config.js';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function markdownToTelegramHtml(input) {
  const codeBlocks = [];
  const inlineCodes = [];

  let text = String(input ?? '').replace(
    /```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g,
    (_, lang, code) => {
      const idx = codeBlocks.length;
      const safeCode = escapeHtml(code.replace(/\n$/, ''));
      const cls = lang ? ` class="language-${escapeHtml(lang)}"` : '';
      codeBlocks.push(`<pre><code${cls}>${safeCode}</code></pre>`);
      return `\u0000CODEBLOCK${idx}\u0000`;
    }
  );

  text = text.replace(/`([^`\n]+)`/g, (_, code) => {
    const idx = inlineCodes.length;
    inlineCodes.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000INLINECODE${idx}\u0000`;
  });

  text = escapeHtml(text);
  text = text.replace(/^#{1,6}\s+(.+)$/gm, '<b>$1</b>');
  text = text.replace(/\*\*([^\n*][\s\S]*?[^\n*]?)\*\*/g, '<b>$1</b>');
  text = text.replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s).,!?:;])/g, '$1<i>$2</i>');
  text = text.replace(/\u0000INLINECODE(\d+)\u0000/g, (_, i) => inlineCodes[Number(i)]);
  text = text.replace(/\u0000CODEBLOCK(\d+)\u0000/g, (_, i) => codeBlocks[Number(i)]);

  return text;
}

export function splitTelegramText(text, maxLen = 3900) {
  const str = String(text ?? '').trim();
  if (!str) return ['(رد فارغ)'];
  if (str.length <= maxLen) return [str];

  const parts = [];
  let rest = str;
  while (rest.length > maxLen) {
    let cut = rest.lastIndexOf('\n\n', maxLen);
    if (cut < maxLen * 0.4) cut = rest.lastIndexOf('\n', maxLen);
    if (cut < maxLen * 0.4) cut = rest.lastIndexOf(' ', maxLen);
    if (cut < maxLen * 0.4) cut = maxLen;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

export async function sendLongReply(api, chatId, rawMarkdown, extra = {}) {
  const chunks = splitTelegramText(rawMarkdown);
  for (let i = 0; i < chunks.length; i += 1) {
    const isLast = i === chunks.length - 1;
    const chunk = chunks[i];
    const params = {
      chat_id: chatId,
      text: markdownToTelegramHtml(chunk),
      parse_mode: 'HTML',
      ...(isLast ? extra : {}),
    };
    try {
      await api.sendMessage(params);
    } catch (err) {
      if (err instanceof BotApiError && err.code === 400) {
        await api.sendMessage({
          chat_id: chatId,
          text: chunk.slice(0, 4090),
          ...(isLast ? extra : {}),
        });
      } else {
        throw err;
      }
    }
  }
}

export function buildMainView(settings, session, messageCount, keys) {
  const activeProviders = [
    keys.gemini && 'Gemini',
    keys.cloudflare && 'Cloudflare',
    keys.groq && 'Groq',
    keys.nvidia && 'NVIDIA',
    keys.openrouter && 'OpenRouter',
  ].filter(Boolean);

  const aiStatus =
    activeProviders.length > 0
      ? `✅ تبديل تلقائي (${activeProviders.join(' + ')})`
      : '🆓 وضع تجريبي (أضف Gemini أو Cloudflare أو Groq لمضاعفة الحدود مجاناً)';

  const text =
    '🤖 <b>المساعد الذكي الشامل (مجاني 100%)</b>\n\n' +
    `📂 <b>الجلسة النشطة:</b> ${escapeHtml(session.title)} (${messageCount} رسالة)\n` +
    `🧠 <b>المزوّدات:</b> ${escapeHtml(aiStatus)}\n` +
    `🎙 <b>الصوت:</b> ${escapeHtml(settings.voiceId || 'fahad')}\n\n` +
    'أرسل <b>نصاً</b>، <b>صورة</b>، أو <b>رسالة صوتية</b> مباشرة، أو استخدم الأوامر:\n' +
    '• <code>/img وصف</code> — توليد صورة مجاناً\n' +
    '• <code>/video وصف</code> — توليد فيديو\n' +
    '• <code>/site وصف</code> — بناء موقع ويب كامل\n' +
    '• <code>/android وصف</code> — بناء تطبيق أندرويد APK';

  return {
    text,
    reply_markup: {
      inline_keyboard: [
        [
          { text: '📂 الجلسات', callback_data: 'ui:sessions' },
          { text: '➕ جلسة جديدة', callback_data: 'act:new_sess' },
        ],
        [
          { text: '🤖 النموذج', callback_data: 'ui:models' },
          { text: '🎙 الصوت', callback_data: 'ui:voices' },
        ],
        [
          { text: '🧰 الأدوات', callback_data: 'ui:tools' },
          { text: '⚙️ الإعدادات', callback_data: 'ui:settings' },
        ],
      ],
    },
  };
}

export function buildSessionsView(list, activeId) {
  const rows = list.map((s) => [
    {
      text: `${s.id === activeId ? '✅ ' : '💬 '}${s.title}`,
      callback_data: `s:${s.id}`,
    },
  ]);
  rows.push([
    { text: '➕ جلسة جديدة', callback_data: 'act:new_sess' },
    { text: '🗑 حذف الحالية', callback_data: 'act:del_sess' },
  ]);
  rows.push([{ text: '⬅️ رجوع', callback_data: 'ui:main' }]);

  return {
    text:
      '📂 <b>إدارة جلسات المحادثة</b>\n\n' +
      'اختر جلسة للتبديل إليها، أو افتح جلسة باسم مخصص عبر:\n' +
      '<code>/new اسم الجلسة</code>',
    reply_markup: { inline_keyboard: rows },
  };
}

export function buildModelsView(currentModel) {
  const rows = PRESET_MODELS.map((m) => [
    { text: `${m.id === currentModel ? '✅ ' : ''}${m.label}`, callback_data: `m:${m.key}` },
  ]);
  rows.push([{ text: '⬅️ رجوع', callback_data: 'ui:main' }]);

  return {
    text:
      '🤖 <b>اختر نموذج الذكاء الاصطناعي</b>\n\n' +
      `الحالي: <code>${escapeHtml(currentModel)}</code>\n` +
      'أو حدد أي نموذج عبر: <code>/model provider/name</code>',
    reply_markup: { inline_keyboard: rows },
  };
}

export function buildVoicesView(currentVoice) {
  const rows = ARABIC_VOICES.map((v) => [
    { text: `${v.id === currentVoice ? '✅ ' : ''}${v.label}`, callback_data: `v:${v.id}` },
  ]);
  rows.push([{ text: '⬅️ رجوع', callback_data: 'ui:main' }]);

  return {
    text: '🎙 <b>اختر صوت الرد التلقائي (العربي)</b>\nعند إرسال رسالة صوتية، يرد البوت بصوت عبر Groq المجاني.',
    reply_markup: { inline_keyboard: rows },
  };
}

export function buildToolsView(keys) {
  const ok = (v) => (v ? '✅ جاهز' : '🔑 مفتاح مجاني');
  return {
    text:
      '🧰 <b>أدوات ومزوّدات المساعد الشامل (مجانية 100%)</b>\n\n' +
      `• <b>Gemini Free:</b> ${ok(keys.gemini)} (الأعلى مجاناً + صور)\n` +
      `• <b>Cloudflare AI:</b> ${ok(keys.cloudflare)} (10,000 نيورون يومياً)\n` +
      `• <b>Groq Free:</b> ${ok(keys.groq)} (300/يوم + رد صوتي عربي)\n` +
      `• <b>NVIDIA NIM:</b> ${ok(keys.nvidia)} (نماذج DGX مجانية)\n` +
      `• <b>OpenRouter Free:</b> ${ok(keys.openrouter)} (50/يوم + صور)\n` +
      `• <b>الفيديو:</b> ${ok(keys.pollinations)} (<code>/video وصف</code>)\n` +
      `• <b>أندرويد APK:</b> ${keys.github ? `✅ <code>${escapeHtml(keys.githubRepo)}</code>` : '🔑 <code>/setgithub</code>'}\n\n` +
      '💡 أضف أكثر من مزوّد (أو أكثر من مفتاح بفاصلة <code>k1,k2</code>) وسيتبدّل البوت تلقائياً بينهم بحدود ضخمة!',
    reply_markup: {
      inline_keyboard: [[{ text: '⬅️ رجوع', callback_data: 'ui:main' }]],
    },
  };
}

export function buildSettingsView(settings, session, messageCount, keys) {
  const flag = (v) => (v ? '✅' : '❌');
  const text =
    '⚙️ <b>الإعدادات وحالة التبديل التلقائي المجاني</b>\n\n' +
    `• <b>الجلسة:</b> ${escapeHtml(session.title)} (${messageCount} رسالة)\n` +
    `• <b>الذاكرة:</b> ${settings.memoryEnabled ? '✅ مفعّلة' : '⏸ معطّلة'}\n` +
    `• <b>Gemini:</b> ${flag(keys.gemini)} | <b>Cloudflare:</b> ${flag(keys.cloudflare)} | <b>Groq:</b> ${flag(keys.groq)}\n` +
    `• <b>NVIDIA:</b> ${flag(keys.nvidia)} | <b>OpenRouter:</b> ${flag(keys.openrouter)}\n` +
    `• <b>Pollinations:</b> ${flag(keys.pollinations)} | <b>GitHub APK:</b> ${flag(keys.github)}`;

  return {
    text,
    reply_markup: {
      inline_keyboard: [
        [
          { text: settings.memoryEnabled ? '⏸ إيقاف الذاكرة' : '▶️ تفعيل الذاكرة', callback_data: 'act:mem' },
          { text: '🗑 مسح الجلسة', callback_data: 'act:clear' },
        ],
        [
          { text: '📂 الجلسات', callback_data: 'ui:sessions' },
          { text: '⬅️ الرئيسية', callback_data: 'ui:main' },
        ],
      ],
    },
  };
}
