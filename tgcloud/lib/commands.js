import { api, InputFile, tasks } from 'sdk';
import { getModelLabel } from './config.js';
import { getKey, getKeysStatus, setKeyForOwner } from './keys.js';
import {
  clearSessionHistory,
  countSessionMessages,
  createSession,
  ensureActiveSession,
  listSessions,
  setChatModel,
  setSessionPrompt,
} from './memory.js';
import { generateImage } from './media.js';
import { buildAndroidApp, buildWebsite, triggerGitHubApkBuild } from './builders.js';
import {
  buildMainView,
  buildModelsView,
  buildSessionsView,
  buildSettingsView,
  buildToolsView,
  buildVoicesView,
  escapeHtml,
} from './ui.js';

export function parseCommand(text) {
  const m = text.match(/^\/([a-zA-Z0-9_]+)(?:@[a-zA-Z0-9_]+)?(?:\s+([\s\S]*))?$/);
  return m ? { command: m[1].toLowerCase(), args: (m[2] ?? '').trim() } : null;
}

const send = (chatId, text, extra = {}) =>
  api.sendMessage({ chat_id: chatId, text, ...extra });

async function handleSetKey(message, args) {
  const chatId = message.chat.id;
  const userId = message.from?.id;

  try {
    await api.deleteMessage({ chat_id: chatId, message_id: message.message_id });
  } catch {}

  if (message.chat.type !== 'private') {
    return send(chatId, '🔒 أرسل مفاتيح API في المحادثة الخاصة مع البوت فقط.');
  }

  const parts = args.split(/\s+/).filter(Boolean);
  let service = 'openrouter';
  let value = '';

  if (parts.length === 1) {
    value = parts[0];
  } else if (parts.length >= 2) {
    service = parts[0].toLowerCase();
    value = parts.slice(1).join(' ');
  }

  const aliases = {
    gemini: 'gemini',
    google: 'gemini',
    cloudflare: 'cloudflare',
    cf: 'cloudflare',
    nvidia: 'nvidia',
    nim: 'nvidia',
    openrouter: 'openrouter',
    or: 'openrouter',
    groq: 'groq',
    pollinations: 'pollinations',
    polli: 'pollinations',
  };
  const target = aliases[service];

  if (!target || !value) {
    return send(
      chatId,
      '🔑 <b>إضافة المفاتيح المجانية (تقدر تضيف أكثر من مزوّد للتبديل التلقائي!):</b>\n' +
        '• <code>/setkey gemini AIza...</code> (الأعلى مجاناً + صور)\n' +
        '• <code>/setkey cf ACCOUNT_ID:TOKEN</code> (10,000 نيورون يومياً)\n' +
        '• <code>/setkey groq gsk_...</code> (دردشة سريعة + صوت عربي)\n' +
        '• <code>/setkey nvidia nvapi-...</code> (نماذج NVIDIA المجانية)\n' +
        '• <code>/setkey openrouter sk-or-...</code> (openrouter/free)\n' +
        '• <code>/setkey pollinations sk_...</code> (فيديو + صور HD)\n\n' +
        '💡 يمكنك أيضاً وضع أكثر من مفتاح لنفس المزوّد مفصولة بفاصلة <code>key1,key2</code> لمضاعفة الحد!',
      { parse_mode: 'HTML' }
    );
  }

  const res = await setKeyForOwner(userId, target, value);
  if (!res.ok) {
    return send(chatId, res.reason === 'NOT_OWNER' ? '⛔ هذا الأمر لمالك البوت فقط.' : '❌ قيمة غير صالحة.');
  }

  return send(
    chatId,
    `✅ تم حفظ مفتاح <b>${escapeHtml(target)}</b> بأمان وحذف رسالتك.${res.claimedOwner ? '\n👤 تم تسجيلك كمالك للبوت.' : ''}`,
    { parse_mode: 'HTML' }
  );
}

async function handleSetGitHub(message, args) {
  const chatId = message.chat.id;
  const userId = message.from?.id;

  try {
    await api.deleteMessage({ chat_id: chatId, message_id: message.message_id });
  } catch {}

  if (message.chat.type !== 'private') {
    return send(chatId, '🔒 أرسل /setgithub في المحادثة الخاصة فقط.');
  }

  const [repo, token] = args.split(/\s+/).filter(Boolean);
  if (!repo || !repo.includes('/') || !token) {
    return send(
      chatId,
      '🐙 <b>الاستخدام:</b>\n<code>/setgithub username/repo ghp_your_token</code>\n(سيتم حذف رسالتك تلقائياً وحفظ البيانات بأمان).',
      { parse_mode: 'HTML' }
    );
  }

  const r1 = await setKeyForOwner(userId, 'githubRepo', repo);
  if (!r1.ok) return send(chatId, '⛔ هذا الأمر لمالك البوت فقط.');
  await setKeyForOwner(userId, 'githubToken', token);

  return send(
    chatId,
    `✅ تم ربط GitHub بنجاح بـ <code>${escapeHtml(repo)}</code> لبناء ملفات APK مجاناً عبر GitHub Actions!`,
    { parse_mode: 'HTML' }
  );
}

export async function processImgJob({ chatId, prompt }) {
  await api.sendChatAction({ chat_id: chatId, action: 'upload_photo' }).catch(() => {});
  try {
    const { bytes, mime, ext } = await generateImage(prompt);
    await api.sendPhoto({
      chat_id: chatId,
      photo: new InputFile(bytes, `image.${ext}`, { type: mime }),
      caption: `🎨 ${prompt.slice(0, 950)}`,
    });
  } catch (err) {
    console.error('generateImage error:', err);
    await send(chatId, `⚠️ تعذّر توليد الصورة (${err?.message || 'حاول بعد لحظات'}).`).catch(() => {});
  }
}

export async function processSiteJob({ chatId, prompt }) {
  const apiKey = await getKey('openrouter');
  await api.sendChatAction({ chat_id: chatId, action: 'upload_document' }).catch(() => {});
  try {
    const { settings } = await ensureActiveSession(chatId);
    const site = await buildWebsite({ apiKey, model: settings.model, prompt });
    await api.sendDocument({
      chat_id: chatId,
      document: new InputFile(site.bytes, site.filename, { type: 'text/html' }),
      caption: `🌐 <b>${escapeHtml(site.title)}</b>\nافتح الملف مباشرة في المتصفح لمعاينة الموقع!`,
      parse_mode: 'HTML',
    });
  } catch (err) {
    console.error('buildWebsite error:', err);
    const msg =
      err?.code === 'SHARED_FREE_LIMIT'
        ? '⚡ السيرفر المجاني بدون مفتاح مشغول حالياً. أضف مفتاحاً مجانياً عبر /setkey gemini AIza... أو /setkey cf ACCOUNT_ID:TOKEN أو /setkey groq gsk_...'
        : `⚠️ تعذّر بناء الموقع: ${err?.message || 'خطأ غير متوقع'}`;
    await send(chatId, msg).catch(() => {});
  }
}

export async function processAndroidJob({ chatId, prompt }) {
  const apiKey = await getKey('openrouter');
  await api.sendChatAction({ chat_id: chatId, action: 'upload_document' }).catch(() => {});
  try {
    const { settings } = await ensureActiveSession(chatId);
    const app = await buildAndroidApp({ apiKey, model: settings.model, prompt });

    await api.sendDocument({
      chat_id: chatId,
      document: new InputFile(app.bytes, app.filename, { type: 'text/html' }),
      caption: `📱 <b>${escapeHtml(app.appName)}</b> — معاينة فورية للتطبيق`,
      parse_mode: 'HTML',
    });

    const gh = await triggerGitHubApkBuild({
      chatId,
      appName: app.appName,
      slug: app.slug,
      html: app.html,
    });

    if (gh.dispatched) {
      await send(
        chatId,
        `🚀 <b>بدأ تجميع ملف APK الحقيقي على GitHub Actions مجاناً!</b>\n` +
          `سيصلك ملف <code>${escapeHtml(app.slug)}.apk</code> هنا في الشات خلال ~2-3 دقائق.\n` +
          `متابعة البناء: ${gh.actionsUrl}`,
        { parse_mode: 'HTML' }
      );
    } else {
      await send(
        chatId,
        '💡 لتجميع ملف <b>APK حقيقي</b> وإرساله هنا تلقائياً مجاناً عبر GitHub Actions، اربط مستودعك بالأمر:\n' +
          '<code>/setgithub username/repo ghp_token</code>\n' +
          '(تأكد أن التوكن يملك صلاحيتي <b>repo + workflow</b> أو <b>Contents + Actions: Read &amp; write</b>).',
        { parse_mode: 'HTML' }
      );
    }
  } catch (err) {
    console.error('buildAndroidApp error:', err);
    const msg =
      err?.code === 'SHARED_FREE_LIMIT'
        ? '⚡ السيرفر المجاني بدون مفتاح مشغول حالياً. أضف مفتاحاً مجانياً عبر /setkey gemini AIza... أو /setkey cf ACCOUNT_ID:TOKEN أو /setkey groq gsk_...'
        : `⚠️ تعذّر بناء التطبيق: ${err?.message || 'خطأ غير متوقع'}`;
    await send(chatId, msg).catch(() => {});
  }
}

export async function handleCommand(message, command, args) {
  const chatId = message.chat.id;

  if (command === 'setkey') return handleSetKey(message, args);
  if (command === 'setgithub') return handleSetGitHub(message, args);

  if (command === 'start' || command === 'settings') {
    const [{ settings, session }, keys] = await Promise.all([
      ensureActiveSession(chatId),
      getKeysStatus(),
    ]);
    const total = await countSessionMessages(chatId, session.id);
    const view =
      command === 'start'
        ? buildMainView(settings, session, total, keys)
        : buildSettingsView(settings, session, total, keys);
    return send(chatId, view.text, { parse_mode: 'HTML', reply_markup: view.reply_markup });
  }

  if (command === 'tools' || command === 'help') {
    const keys = await getKeysStatus();
    const view = buildToolsView(keys);
    return send(chatId, view.text, { parse_mode: 'HTML', reply_markup: view.reply_markup });
  }

  if (command === 'sessions') {
    const [{ session }, list] = await Promise.all([
      ensureActiveSession(chatId),
      listSessions(chatId),
    ]);
    const view = buildSessionsView(list, session.id);
    return send(chatId, view.text, { parse_mode: 'HTML', reply_markup: view.reply_markup });
  }

  if (command === 'new') {
    const title = args || `جلسة ${new Date().toISOString().slice(11, 16)}`;
    const { session } = await createSession(chatId, title);
    return send(
      chatId,
      `✅ تم فتح جلسة جديدة والتبديل إليها:\n📂 <b>${escapeHtml(session.title)}</b>`,
      { parse_mode: 'HTML' }
    );
  }

  if (command === 'clear') {
    const { session } = await ensureActiveSession(chatId);
    const n = await clearSessionHistory(chatId, session.id);
    return send(
      chatId,
      n > 0 ? `🗑 تم مسح ${n} رسالة من جلسة "${session.title}".` : '🗑 هذه الجلسة فارغة بالفعل.'
    );
  }

  if (command === 'voice') {
    const { settings } = await ensureActiveSession(chatId);
    const view = buildVoicesView(settings.voiceId || 'fahad');
    return send(chatId, view.text, { parse_mode: 'HTML', reply_markup: view.reply_markup });
  }

  if (command === 'model') {
    if (args) {
      if (!args.includes('/') || /\s/.test(args)) {
        return send(chatId, '❌ مثال: <code>/model openrouter/free</code>', { parse_mode: 'HTML' });
      }
      await setChatModel(chatId, args);
      return send(
        chatId,
        `✅ النموذج الآن: <b>${escapeHtml(getModelLabel(args))}</b>\n<code>${escapeHtml(args)}</code>`,
        { parse_mode: 'HTML' }
      );
    }
    const { settings } = await ensureActiveSession(chatId);
    const view = buildModelsView(settings.model);
    return send(chatId, view.text, { parse_mode: 'HTML', reply_markup: view.reply_markup });
  }

  if (command === 'prompt') {
    const { session } = await ensureActiveSession(chatId);
    if (!args) {
      const cur = session.systemPrompt ? `<code>${escapeHtml(session.systemPrompt)}</code>` : 'الافتراضية';
      return send(
        chatId,
        `🎭 شخصية جلسة <b>${escapeHtml(session.title)}</b>:\n${cur}\n\n<code>/prompt نص</code> أو <code>/prompt reset</code>`,
        { parse_mode: 'HTML' }
      );
    }
    const reset = args.toLowerCase() === 'reset' || args === 'افتراضي';
    await setSessionPrompt(chatId, session.id, reset ? null : args);
    return send(chatId, reset ? '✅ تم إرجاع شخصية الجلسة للافتراضي.' : '✅ تم حفظ شخصية الجلسة.');
  }

  if (command === 'img') {
    if (!args) {
      return send(chatId, '🎨 اكتب وصف الصورة بعد الأمر:\n<code>/img رائد فضاء يشرب قهوة على القمر</code>', {
        parse_mode: 'HTML',
      });
    }
    await api.sendChatAction({ chat_id: chatId, action: 'upload_photo' }).catch(() => {});
    const payload = { job: 'img', chatId, prompt: args };
    try {
      await tasks.enqueue('aiWorker', payload);
    } catch {
      await processImgJob(payload);
    }
    return;
  }

  if (command === 'video') {
    if (!args) {
      return send(chatId, '🎬 اكتب وصف الفيديو بعد الأمر:\n<code>/video غروب الشمس على أهرامات الجيزة</code>', {
        parse_mode: 'HTML',
      });
    }
    const polliKey = await getKey('pollinations');
    if (!polliKey) {
      return send(
        chatId,
        '🔑 لتوليد الفيديو مجاناً، سجّل مجاناً في enter.pollinations.ai واحفظ مفتاحك عبر:\n<code>/setkey pollinations sk_...</code>',
        { parse_mode: 'HTML' }
      );
    }
    try {
      await tasks.enqueue('generateVideo', { chatId, prompt: args, duration: 4 });
      return send(chatId, '🎬 جارٍ توليد الفيديو في الخلفية… سيصلك هنا فور اكتماله خلال ثوانٍ.');
    } catch (err) {
      console.error('enqueue generateVideo error:', err);
      return send(chatId, `⚠️ تعذّر تشغيل مهمة الفيديو (${err?.description || err?.message}). تأكد من نشر tasks/generateVideo.js.`);
    }
  }

  if (command === 'site') {
    if (!args) {
      return send(chatId, '🌐 اكتب وصف الموقع:\n<code>/site صفحة هبوط لمطعم عربي بقائمة طعام وحجز</code>', {
        parse_mode: 'HTML',
      });
    }
    await api.sendChatAction({ chat_id: chatId, action: 'upload_document' }).catch(() => {});
    await send(chatId, '🌐 جارٍ تصميم وبناء الموقع… سيصلك الملف خلال ثوانٍ.');
    const payload = { job: 'site', chatId, prompt: args };
    try {
      await tasks.enqueue('aiWorker', payload);
    } catch {
      await processSiteJob(payload);
    }
    return;
  }

  if (command === 'android') {
    if (!args) {
      return send(chatId, '📱 اكتب وصف تطبيق الأندرويد:\n<code>/android تطبيق مهام يومية وأذكار بتصميم عصري</code>', {
        parse_mode: 'HTML',
      });
    }
    await api.sendChatAction({ chat_id: chatId, action: 'upload_document' }).catch(() => {});
    await send(chatId, '📱 جارٍ برمجة تطبيق الأندرويد وتجهيزه… ستصلك المعاينة ورابط بناء APK خلال ثوانٍ.');
    const payload = { job: 'android', chatId, prompt: args };
    try {
      await tasks.enqueue('aiWorker', payload);
    } catch {
      await processAndroidJob(payload);
    }
    return;
  }

  return send(chatId, '❓ أمر غير معروف. أرسل /help لعرض جميع الأدوات والأوامر.');
}
