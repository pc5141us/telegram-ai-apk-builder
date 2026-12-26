import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { resetState, state } from './mock-sdk.mjs';
import { uint8ArrayToBase64, base64ToUint8Array, detectImageMime } from '../tgcloud/lib/openrouter.js';
import { pcmToWav } from '../tgcloud/lib/media.js';
import { markdownToTelegramHtml, splitTelegramText } from '../tgcloud/lib/ui.js';
import { extractHtmlDocument } from '../tgcloud/lib/builders.js';
import messageHandler from '../tgcloud/handlers/message.js';
import callbackHandler from '../tgcloud/handlers/callback_query.js';
import generateVideoTask from '../tgcloud/tasks/generateVideo.js';
import aiWorkerTask from '../tgcloud/tasks/aiWorker.js';

async function sendAndDrain(msg) {
  await messageHandler(msg);
  while (state.enqueuedTasks.some((t) => t.name === 'aiWorker')) {
    const idx = state.enqueuedTasks.findIndex((t) => t.name === 'aiWorker');
    const [task] = state.enqueuedTasks.splice(idx, 1);
    await aiWorkerTask(task.input);
  }
}

function streamResponse(bytes, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    body: (async function* () {
      yield bytes.slice(0, Math.floor(bytes.length / 2));
      yield bytes.slice(Math.floor(bytes.length / 2));
    })(),
    async text() {
      return new TextDecoder().decode(bytes);
    },
  };
}

function jsonResponse(obj, status = 200) {
  const txt = JSON.stringify(obj);
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() { return txt; },
    async json() { return obj; },
  };
}

test('uint8ArrayToBase64, base64ToUint8Array, pcmToWav, detectImageMime & HTML escaping', () => {
  for (const len of [0, 1, 2, 3, 3071, 3072, 3073]) {
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i += 1) bytes[i] = (i * 37 + 13) & 0xff;
    const encoded = uint8ArrayToBase64(bytes);
    assert.equal(encoded, Buffer.from(bytes).toString('base64'));
    assert.deepEqual(base64ToUint8Array(encoded), bytes);
  }
  const wav = pcmToWav(new Uint8Array(100), 24000);
  assert.equal(wav.length, 144);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...wav.slice(8, 12)), 'WAVE');
  assert.equal(detectImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0])), 'image/png');
  assert.match(markdownToTelegramHtml('**bold** `a < b`'), /<b>bold<\/b> <code>a &lt; b<\/code>/);
  assert.ok(splitTelegramText('word '.repeat(1200), 1000).length > 4);
  assert.equal(
    extractHtmlDocument('```html\n<!DOCTYPE html><html><title>Hi</title></html>\n```'),
    '<!DOCTYPE html><html><title>Hi</title></html>'
  );
});

test('multi-session lifecycle with Google Gemini only: create, isolate history, switch, delete', async () => {
  resetState();
  state.kv.set('config:gemini_api_key', 'AIza_test_key');

  state.fetchHandler = async (url) => {
    assert.match(url, /generativelanguage\.googleapis\.com/);
    return jsonResponse({ choices: [{ message: { content: 'مرحباً من Google Gemini!' } }] });
  };

  await sendAndDrain({
    message_id: 1,
    chat: { id: 100, type: 'private' },
    from: { id: 555, is_bot: false },
    text: 'أهلاً في الجلسة الأولى',
  });
  const s1Id = state.tables.get('chat_settings').rows[0].activeSessionId;
  assert.equal(state.tables.get('messages').rows.filter((r) => r.sessionId === s1Id).length, 2);

  await sendAndDrain({
    message_id: 2,
    chat: { id: 100, type: 'private' },
    from: { id: 555, is_bot: false },
    text: '/new جلسة برمجة',
  });
  const s2Id = state.tables.get('chat_settings').rows[0].activeSessionId;
  assert.notEqual(s1Id, s2Id);

  await sendAndDrain({
    message_id: 3,
    chat: { id: 100, type: 'private' },
    from: { id: 555, is_bot: false },
    text: 'اكتب دالة جافاسكربت',
  });
  const body2 = JSON.parse(state.fetchCalls.at(-1).init.body);
  assert.equal(body2.messages.length, 2);
  assert.equal(body2.model, 'gemini-3.5-flash-lite');

  await callbackHandler({
    id: 'cb_sw',
    data: `s:${s1Id}`,
    message: { chat: { id: 100 }, message_id: 20 },
  });
  assert.equal(state.tables.get('chat_settings').rows[0].activeSessionId, s1Id);

  await callbackHandler({
    id: 'cb_del',
    data: 'act:del_sess',
    message: { chat: { id: 100 }, message_id: 20 },
  });
  assert.equal(state.tables.get('chat_settings').rows[0].activeSessionId, s2Id);
});

test('voice-to-voice powered 100% by Google Gemini native STT + Gemini TTS (WAV)', async () => {
  resetState();
  state.kv.set('config:gemini_api_key', 'AIza_test_key');
  state.fileContents.set('voice_1', new Uint8Array([1, 2, 3, 4, 5]));

  const fakePcm = new Uint8Array(600).fill(0x22);

  state.fetchHandler = async (url) => {
    if (url.includes('tts:generateContent')) {
      return jsonResponse({
        candidates: [
          {
            content: {
              parts: [
                {
                  inlineData: {
                    mimeType: 'audio/L16;codec=pcm;rate=24000',
                    data: uint8ArrayToBase64(fakePcm),
                  },
                },
              ],
            },
          },
        ],
      });
    }
    if (url.includes(':generateContent')) {
      return jsonResponse({
        candidates: [{ content: { parts: [{ text: 'ما هو الطقس اليوم في القاهرة؟' }] } }],
      });
    }
    if (url.includes('/openai/chat/completions')) {
      return jsonResponse({ choices: [{ message: { content: 'الجو مشمس ولطيف اليوم في القاهرة.' } }] });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  await sendAndDrain({
    message_id: 10,
    chat: { id: 100, type: 'private' },
    from: { id: 555, is_bot: false },
    voice: { file_id: 'voice_1', file_size: 500, mime_type: 'audio/ogg' },
  });

  const audioCall = state.apiCalls.find((c) => c.method === 'sendAudio');
  assert.ok(audioCall, 'Expected bot to reply with Gemini TTS audio');
  assert.equal(audioCall.params.audio.filename, 'reply.wav');
  assert.equal(String.fromCharCode(...audioCall.params.audio.bytes.slice(0, 4)), 'RIFF');
});

test('Google Gemini model cascade & multi-key rotation + image generation', async () => {
  resetState();
  await sendAndDrain({
    message_id: 40,
    chat: { id: 100, type: 'private' },
    from: { id: 555, is_bot: false },
    text: '/setkey AIza_key1,AIza_key2',
  });

  const fakePng = new Uint8Array(800);
  fakePng.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

  state.fetchHandler = async (url, init) => {
    if (url.includes('/openai/chat/completions')) {
      const body = JSON.parse(init.body);
      if (body.model === 'gemini-3.5-flash-lite') {
        return jsonResponse({ error: { message: 'quota exceeded' } }, 429);
      }
      return jsonResponse({ choices: [{ message: { content: 'رد ناجح من Gemini 3.1 Flash-Lite!' } }] });
    }
    if (url.includes('-image:generateContent')) {
      return jsonResponse({
        candidates: [
          {
            content: {
              parts: [{ inlineData: { mimeType: 'image/png', data: uint8ArrayToBase64(fakePng) } }],
            },
          },
        ],
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  await sendAndDrain({
    message_id: 42,
    chat: { id: 100, type: 'private' },
    from: { id: 555, is_bot: false },
    text: 'اختبار التبديل بين نماذج جوجل',
  });
  const replyMsg = state.apiCalls.filter((c) => c.method === 'sendMessage').at(-1);
  assert.match(replyMsg.params.text, /Gemini 3\.1/);

  await sendAndDrain({
    message_id: 43,
    chat: { id: 100, type: 'private' },
    from: { id: 555, is_bot: false },
    text: '/img sunset pyramid',
  });
  const photoCall = state.apiCalls.find((c) => c.method === 'sendPhoto');
  assert.ok(photoCall);
  assert.equal(photoCall.params.photo.type, 'image/png');
});

test('background video generation (/video + task)', async () => {
  resetState();
  state.kv.set('config:pollinations_api_key', 'sk_polli_test');
  const fakeMp4 = new Uint8Array(3000).fill(0x41);
  state.fetchHandler = async (url) => {
    if (url.includes('/video/')) return streamResponse(fakeMp4);
    throw new Error(`Unexpected URL: ${url}`);
  };

  await messageHandler({
    message_id: 21,
    chat: { id: 100, type: 'private' },
    from: { id: 555, is_bot: false },
    text: '/video sunset over pyramids',
  });
  assert.equal(state.enqueuedTasks.length, 1);
  await generateVideoTask(state.enqueuedTasks[0].input);
  const videoCall = state.apiCalls.find((c) => c.method === 'sendVideo');
  assert.ok(videoCall);
  assert.equal(videoCall.params.video.type, 'video/mp4');
});

test('website builder (/site), Android APK pipeline via Gemini, and friendly GitHub 403 error', async () => {
  resetState();
  state.kv.set('config:gemini_api_key', 'AIza_test_key');
  state.kv.set('config:github_repo', 'myuser/my-apk-repo');
  state.kv.set('config:github_token', 'ghp_test_token');

  state.fetchHandler = async (url, init) => {
    if (url.includes('generativelanguage.googleapis.com')) {
      return jsonResponse({
        choices: [
          {
            message: {
              content: '```html\n<!DOCTYPE html><html><head><title>TaskPro</title></head><body><h1>Hi</h1></body></html>\n```',
            },
          },
        ],
      });
    }
    if (url.includes('api.github.com') && url.includes('/contents/') && init.method === 'GET') {
      return jsonResponse({ sha: 'oldsha123' });
    }
    if (url.includes('api.github.com') && url.includes('/contents/') && init.method === 'PUT') {
      return jsonResponse({ commit: { sha: 'newsha456' } }, 200);
    }
    if (url.includes('api.github.com') && url.includes('/dispatches')) {
      return { ok: true, status: 204, async text() { return ''; } };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  await sendAndDrain({
    message_id: 30,
    chat: { id: 100, type: 'private' },
    from: { id: 555, is_bot: false },
    text: '/site متجر إلكتروني بسيط',
  });
  const siteDoc = state.apiCalls.find((c) => c.method === 'sendDocument');
  assert.ok(siteDoc);
  assert.equal(siteDoc.params.document.filename, 'taskpro.html');

  await sendAndDrain({
    message_id: 31,
    chat: { id: 100, type: 'private' },
    from: { id: 555, is_bot: false },
    text: '/android تطبيق مهام يومية',
  });
  const ghPut = state.fetchCalls.find((c) => c.url.includes('/contents/') && c.init.method === 'PUT');
  const ghDispatch = state.fetchCalls.find((c) => c.url.includes('/dispatches'));
  assert.ok(ghPut);
  assert.ok(ghDispatch);

  state.fetchHandler = async (url, init) => {
    if (url.includes('generativelanguage.googleapis.com')) {
      return jsonResponse({
        choices: [{ message: { content: '<!DOCTYPE html><html><title>TestApp</title></html>' } }],
      });
    }
    if (url.includes('/contents/') && init.method === 'GET') {
      return jsonResponse({ sha: 'oldsha' });
    }
    if (url.includes('/contents/') && init.method === 'PUT') {
      return jsonResponse({ message: 'Resource not accessible by personal access token' }, 403);
    }
    throw new Error(`Unexpected URL: ${url}`);
  };
  await sendAndDrain({
    message_id: 32,
    chat: { id: 100, type: 'private' },
    from: { id: 555, is_bot: false },
    text: '/android تطبيق اختبار',
  });
  const errMsg = state.apiCalls.filter((c) => c.method === 'sendMessage').at(-1);
  assert.match(errMsg.params.text, /repo \+ workflow/);
});

test('tgcloud modules strictly obey V8 isolate runtime constraints', () => {
  const forbidden = /\b(Buffer|btoa|atob|setTimeout|setInterval|process\.env|require\()\b/;
  const tgcloudDir = path.resolve('tgcloud');

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith('.js')) {
        const src = fs.readFileSync(full, 'utf8');
        const noComments = src.replace(/\/\/.*$/gm, '');
        assert.equal(forbidden.test(noComments), false, `Forbidden global in ${full}`);
        for (const m of src.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
          const spec = m[1];
          if (spec.startsWith('.')) {
            assert.ok(spec.endsWith('.js'), `Relative import missing .js in ${full}: ${spec}`);
          } else {
            assert.ok(spec === 'sdk' || spec.startsWith('sdk/'), `Non-SDK bare import in ${full}: ${spec}`);
          }
        }
      }
    }
  }

  walk(tgcloudDir);
});
