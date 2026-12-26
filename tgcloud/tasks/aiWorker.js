import { processChatJob, processVoiceJob } from '../lib/chat.js';
import { processAndroidJob, processImgJob, processSiteJob } from '../lib/commands.js';

// Background AI worker task — avoids Telegram Serverless's 3-second webhook handler wall timer.
export default async function (input) {
  const job = input?.job;
  if (!job || !input?.chatId) return;

  if (job === 'chat') return processChatJob(input);
  if (job === 'voice') return processVoiceJob(input);
  if (job === 'img') return processImgJob(input);
  if (job === 'site') return processSiteJob(input);
  if (job === 'android') return processAndroidJob(input);
}
