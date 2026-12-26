# المساعد الذكي الشامل على Telegram Serverless (مجاني 100%)

بوت تليجرام متكامل يعمل على **Telegram Serverless (`tgcloud`)** بدون أي سيرفر مدفوع وبدون دفع أي رسوم:
- **جلسات محادثة متعددة** محفوظة في SQLite (`sdk/db`) مع التبديل والحذف بالأزرار (`/sessions`، `/new`).
- **دردشة وتحليل صور مجاناً** عبر **OpenRouter Free** (`openrouter/free`).
- **توليد صور مجاناً** (`/img`) — يعمل فوراً بدون مفتاح عبر Pollinations Classic أو بدقة أعلى بمفتاح مجاني.
- **توليد فيديوهات مجاناً** (`/video`) عبر مهمة خلفية (`tgcloud/tasks/generateVideo.js`).
- **الرد بالصوت على الصوت** — يستمع للرسائل الصوتية عبر **Groq Whisper** المجاني ويرد بصوت عربي عبر **Groq Orpheus Arabic** المجاني.
- **بناء مواقع ويب كاملة** (`/site`) وإرسالها كملف `.html` جاهز للفتح فوراً.
- **بناء تطبيقات أندرويد APK حقيقية** (`/android`) عبر **GitHub Actions** (مجاني) وإرسال ملف `.apk` مباشرة داخل تليجرام.

## هيكل المشروع

```text
telegram-ai-bot/
├─ tgcloud/
│  ├─ schema.js                  # SQLite: chat_settings, sessions, messages
│  ├─ handlers/
│  │  ├─ message.js              # نقطة دخول الرسائل
│  │  └─ callback_query.js       # الأزرار التفاعلية (جلسات/نماذج/أصوات/إعدادات)
│  ├─ tasks/
│  │  └─ generateVideo.js        # مهمة خلفية لتوليد الفيديو بدون timeout
│  └─ lib/
│     ├─ config.js               # الإعدادات والنماذج والأصوات المجانية
│     ├─ keys.js                 # حفظ المفاتيح بأمان في sdk/kv (للمالك فقط)
│     ├─ memory.js               # إدارة الجلسات وسجل المحادثات في SQLite
│     ├─ openrouter.js           # الاتصال بـ OpenRouter + Base64 بدون Buffer
│     ├─ media.js                # توليد الصور والفيديو + STT و TTS المجاني
│     ├─ builders.js             # بناء المواقع + تطبيقات أندرويد + GitHub API
│     ├─ commands.js             # معالجة جميع الأوامر
│     ├─ chat.js                 # الدردشة النصية وتحليل الصور والرد الصوتي
│     └─ ui.js                   # تنسيق HTML وتقسيم الرسائل والقوائم
├─ android-builder/              # مشروع Android Gradle خفيف لبناء APK
├─ .github/workflows/
│  └─ build-apk.yml              # GitHub Action مجاني يجمّع APK ويرسله لتليجرام
└─ test/                         # اختبارات محلية شاملة بدون مفاتيح أو إنترنت
```

## خطوات التشغيل السريع

### 1. رفع البوت على Telegram Serverless
```bash
npm install
npx tgcloud login     # أدخل CLI Access Token من @BotFather → Serverless → CLI Access
npx tgcloud push      # رفع جميع الملفات + مهمة الفيديو
npx tgcloud migrate   # إنشاء جداول SQLite (chat_settings, sessions, messages)
```

### 2. إعداد GitHub المجاني لتجميع APK
1. ارفع هذا المستودع (بما فيه `android-builder/` و `.github/workflows/build-apk.yml`) إلى حسابك في GitHub (الفرع `main`).
2. في إعدادات المستودع على GitHub: **Settings → Secrets and variables → Actions → New repository secret**:
   - الاسم: `TELEGRAM_BOT_TOKEN`
   - القيمة: توكن البوت من `@BotFather`.
3. أنشئ Token من GitHub (`Settings → Developer settings → Personal access tokens`) بصلاحية `Contents (Read & Write)` و `Actions (Read & Write)`.

### 3. تفعيل المفاتيح المجانية داخل البوت (في المحادثة الخاصة)
أرسل هذه الأوامر في الخاص مع البوت (سيحذف رسائلك تلقائياً ويحفظها بأمان في `sdk/kv`):
```text
/setkey openrouter sk-or-v1-...      # مجاني من openrouter.ai/keys
/setkey groq gsk_...                 # مجاني من console.groq.com/keys (للرد الصوتي)
/setkey pollinations sk_...          # مجاني من enter.pollinations.ai (للفيديو والصور HD)
/setgithub username/repo ghp_...     # مجاني لبناء وإرسال APK تلقائياً
```

## الاختبار المحلي
```bash
npm test
```
