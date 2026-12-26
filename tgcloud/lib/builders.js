import { fetch } from 'sdk';
import { getKey } from './keys.js';
import { askOpenRouter, uint8ArrayToBase64 } from './openrouter.js';

const WEBSITE_SYSTEM_PROMPT =
  'You are an expert front-end web developer. Generate ONE complete, self-contained, ' +
  'production-quality HTML5 file (inline <style> and <script>, zero external dependencies). ' +
  'Use modern responsive CSS, clean typography, rich interactivity, and dir="rtl" when the request is in Arabic. ' +
  'Output ONLY the raw HTML starting with <!DOCTYPE html> and ending with </html>.';

const ANDROID_SYSTEM_PROMPT =
  'You are an expert mobile app developer building an offline Android WebView application. ' +
  'Generate ONE complete, self-contained HTML5 mobile app (inline <style> and <script>, zero external dependencies). ' +
  'Design it like a native Android app: viewport meta with user-scalable=no, top app bar, touch-friendly buttons, ' +
  'localStorage persistence, smooth transitions, and dir="rtl" when the request is in Arabic. ' +
  'Include a short, clear <title> for the app name. Output ONLY raw HTML starting with <!DOCTYPE html>.';

export function extractHtmlDocument(raw) {
  const text = String(raw ?? '').trim();
  const fenced = text.match(/```(?:html)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : text).trim();

  const docStart = candidate.search(/<!doctype\s+html|<html/i);
  if (docStart >= 0) {
    const docEnd = candidate.toLowerCase().lastIndexOf('</html>');
    return docEnd >= 0 ? candidate.slice(docStart, docEnd + 7) : candidate.slice(docStart);
  }

  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>App</title></head><body>${candidate}</body></html>`;
}

export function extractAppMeta(html, fallbackName = 'MyApp') {
  const m = String(html).match(/<title[^>]*>([^<]+)<\/title>/i);
  const appName = (m ? m[1] : fallbackName).trim().slice(0, 40) || fallbackName;
  const ascii = appName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const slug = ascii || 'my-app';
  return { appName, slug };
}

export async function buildWebsite({ apiKey, model, prompt }) {
  const { reply } = await askOpenRouter({
    apiKey,
    model,
    systemPrompt: WEBSITE_SYSTEM_PROMPT,
    userText: `أنشئ موقع ويب كامل واحترافي حسب الوصف التالي:\n${prompt}`,
    maxTokens: 4096,
  });

  const html = extractHtmlDocument(reply);
  const { appName, slug } = extractAppMeta(html, 'Website');
  const bytes = new TextEncoder().encode(html);
  return { title: appName, filename: `${slug}.html`, html, bytes };
}

export async function buildAndroidApp({ apiKey, model, prompt }) {
  const { reply } = await askOpenRouter({
    apiKey,
    model,
    systemPrompt: ANDROID_SYSTEM_PROMPT,
    userText: `أنشئ تطبيق أندرويد كامل وتفاعلي حسب الوصف التالي:\n${prompt}`,
    maxTokens: 4096,
  });

  const html = extractHtmlDocument(reply);
  const { appName, slug } = extractAppMeta(html, 'MyAndroidApp');
  const bytes = new TextEncoder().encode(html);
  return { appName, slug, filename: `${slug}-android-preview.html`, html, bytes };
}

// Push generated app HTML to GitHub and dispatch the free GitHub Actions APK build workflow.
export async function triggerGitHubApkBuild({ chatId, appName, slug, html }) {
  const [repo, token] = await Promise.all([getKey('githubRepo'), getKey('githubToken')]);
  if (!repo || !token) {
    return { dispatched: false, reason: 'NOT_CONFIGURED' };
  }

  const ghHeaders = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'User-Agent': 'telegram-serverless-apk-bot',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  const filePath = 'android-builder/app/src/main/assets/index.html';
  const contentsUrl = `https://api.github.com/repos/${repo}/contents/${filePath}`;

  // 1. Read existing file SHA if present (required by GitHub Contents API for updates).
  let sha = undefined;
  const getRes = await fetch(contentsUrl, { method: 'GET', headers: ghHeaders });
  if (getRes.ok) {
    const meta = await getRes.json().catch(() => null);
    if (meta?.sha) sha = meta.sha;
  }

  // 2. Commit the newly generated app HTML into the repo.
  const b64Content = uint8ArrayToBase64(new TextEncoder().encode(html));
  const putRes = await fetch(contentsUrl, {
    method: 'PUT',
    headers: ghHeaders,
    body: JSON.stringify({
      message: `Build Android app: ${appName}`,
      content: b64Content,
      ...(sha ? { sha } : {}),
    }),
  });

  if (!putRes.ok) {
    if (putRes.status === 403) {
      throw new Error(
        'توكن GitHub ينقصه صلاحية الكتابة (403).\n' +
          'أنشئ Classic Token بصلاحيتي repo + workflow (أو Fine-grained Token بصلاحيتي Contents: Read & write و Actions: Read & write على هذا المستودع)، ثم أعد ربطه عبر:\n' +
          `/setgithub ${repo} ghp_...`
      );
    }
    if (putRes.status === 401) {
      throw new Error(`توكن GitHub غير صالح أو منتهي الصلاحية (401). أعد ربطه عبر:\n/setgithub ${repo} ghp_...`);
    }
    const errText = await putRes.text().catch(() => '');
    throw new Error(`GitHub commit failed (${putRes.status}): ${errText.slice(0, 180)}`);
  }

  // 3. Trigger .github/workflows/build-apk.yml via workflow_dispatch.
  const dispatchUrl = `https://api.github.com/repos/${repo}/actions/workflows/build-apk.yml/dispatches`;
  const dispRes = await fetch(dispatchUrl, {
    method: 'POST',
    headers: ghHeaders,
    body: JSON.stringify({
      ref: 'main',
      inputs: {
        app_name: appName,
        app_slug: slug,
        chat_id: String(chatId),
      },
    }),
  });

  if (!dispRes.ok) {
    if (dispRes.status === 403) {
      throw new Error(
        'توكن GitHub ينقصه صلاحية تشغيل GitHub Actions (403).\n' +
          'فعّل صلاحية workflow (في Classic Token) أو Actions: Read and write (في Fine-grained Token)، ثم أعد الربط عبر:\n' +
          `/setgithub ${repo} ghp_...`
      );
    }
    const errText = await dispRes.text().catch(() => '');
    throw new Error(`GitHub Actions dispatch failed (${dispRes.status}): ${errText.slice(0, 180)}`);
  }

  return {
    dispatched: true,
    repo,
    actionsUrl: `https://github.com/${repo}/actions`,
  };
}
