/* =========================================================
   روزبان — Web Push Scheduler & Telegram Bot Server
   REST API + VAPID Web Push + Cron Reminder Engine + Telegram
   ========================================================= */

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import webpush from 'web-push';
import { getLocalParts, timeToMinutes, toFaDigits } from './parser.js';
import { TelegramBot } from './telegram.js';

const PORT = Number(process.env.PORT || 8787);
const DATA_FILE = path.resolve(process.env.DATA_FILE || './data/store.json');
const SYNC_TOKEN = String(process.env.SYNC_TOKEN || '').trim();
const DEFAULT_TIMEZONE = process.env.DEFAULT_TIMEZONE || 'Asia/Tehran';
const PWA_URL = process.env.PWA_URL || '';
const PUBLIC_BASE_URL = String(process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');

// Ensure data directory exists
fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });

/* ---------- Store Persistence ---------- */
function defaultStore() {
  return {
    tasks: [],
    snoozes: {},
    subscriptions: [],
    reminderLog: {},
    timeZone: DEFAULT_TIMEZONE,
    telegramChatId: process.env.TELEGRAM_ALLOWED_CHAT_ID || '',
    settings: {
      preReminderMin: 10,
      morningPlanTime: '08:30',
      eveningReviewTime: '21:30',
      quietStart: '23:00',
      quietEnd: '07:30'
    }
  };
}

function loadStore() {
  try {
    if (!fs.existsSync(DATA_FILE)) return defaultStore();
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'));
    return {
      ...defaultStore(),
      ...raw,
      settings: { ...defaultStore().settings, ...(raw.settings || {}) }
    };
  } catch {
    return defaultStore();
  }
}

let store = loadStore();

function saveStore() {
  const tmp = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf-8');
  fs.renameSync(tmp, DATA_FILE);
}

/* ---------- VAPID Web Push Setup ---------- */
let vapidPublicKey = process.env.VAPID_PUBLIC_KEY || '';
let vapidPrivateKey = process.env.VAPID_PRIVATE_KEY || '';
const vapidSubject = process.env.VAPID_SUBJECT || 'mailto:roozban@example.com';

if (!vapidPublicKey || !vapidPrivateKey) {
  const keys = webpush.generateVAPIDKeys();
  vapidPublicKey = keys.publicKey;
  vapidPrivateKey = keys.privateKey;
  console.warn('⚠️  VAPID keys not set in env; generated ephemeral keys for this run.');
  console.warn('   Set VAPID_PUBLIC_KEY & VAPID_PRIVATE_KEY in production so subscriptions persist!');
}

webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

async function broadcastWebPush(payload) {
  if (!store.subscriptions.length) return 0;
  const enriched = {
    ...payload,
    url: PWA_URL || './index.html',
    actionUrl: PUBLIC_BASE_URL ? `${PUBLIC_BASE_URL}/api/action` : null,
    syncToken: SYNC_TOKEN || null
  };

  let sent = 0;
  const alive = [];

  for (const sub of store.subscriptions) {
    try {
      await webpush.sendNotification(sub, JSON.stringify(enriched));
      sent += 1;
      alive.push(sub);
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) {
        console.log('Removed expired push subscription');
      } else {
        alive.push(sub);
        console.error('Web Push send error:', err.statusCode || err.message);
      }
    }
  }

  if (alive.length !== store.subscriptions.length) {
    store.subscriptions = alive;
    saveStore();
  }
  return sent;
}

/* ---------- Telegram Bot Setup ---------- */
const bot = new TelegramBot({
  token: process.env.TELEGRAM_BOT_TOKEN || '',
  allowedChatId: process.env.TELEGRAM_ALLOWED_CHAT_ID || '',
  sttApiUrl: process.env.STT_API_URL || 'https://api.openai.com/v1/audio/transcriptions',
  sttApiKey: process.env.STT_API_KEY || '',
  sttModel: process.env.STT_MODEL || 'whisper-1',
  pwaUrl: PWA_URL,
  getStore: () => store,
  saveStore
});

/* ---------- Reminder Scheduler Engine ---------- */
function isQuietTime(nowMins, quietStart, quietEnd) {
  const qs = timeToMinutes(quietStart);
  const qe = timeToMinutes(quietEnd);
  if (qs === null || qe === null) return false;
  if (qs < qe) return nowMins >= qs && nowMins < qe;
  return nowMins >= qs || nowMins < qe;
}

async function notifyAllChannels({ title, body, task = null, kind = 'task' }) {
  const payload = { title, body, taskId: task?.id || null, kind };
  await broadcastWebPush(payload);
  if (bot.isEnabled()) {
    if (task) await bot.sendTaskReminder(task, title, body);
    else await bot.sendSimpleAlert(title, body);
  }
}

async function runReminderTick() {
  const tz = store.timeZone || DEFAULT_TIMEZONE;
  const local = getLocalParts(tz);
  const { settings, tasks, reminderLog, snoozes } = store;

  if (isQuietTime(local.nowMins, settings.quietStart, settings.quietEnd)) return;

  const nowTs = Date.now();
  const preMin = Number(settings.preReminderMin ?? 10);
  let dirty = false;

  // Morning planning ritual
  const morningMins = timeToMinutes(settings.morningPlanTime);
  if (morningMins !== null && local.nowMins === morningMins) {
    const key = `morning:${local.date}`;
    if (!reminderLog[key]) {
      reminderLog[key] = nowTs;
      dirty = true;
      await notifyAllChannels({
        title: 'وقت برنامه‌ریزی صوتی امروز',
        body: 'کارهای مهم امروزت رو با صدا به روزبان (یا همین‌جا در تلگرام) بگو!',
        kind: 'morning'
      });
    }
  }

  // Evening review nudge
  const eveningMins = timeToMinutes(settings.eveningReviewTime);
  if (eveningMins !== null && local.nowMins === eveningMins) {
    const key = `evening:${local.date}`;
    if (!reminderLog[key]) {
      reminderLog[key] = nowTs;
      dirty = true;
      const pending = tasks.filter((t) => t.date === local.date && !t.completed).length;
      await notifyAllChannels({
        title: 'مرور پایان روز',
        body: pending > 0
          ? `${toFaDigits(pending)} کار مونده؛ بیا مرورشون کنیم و منتقلشون کنیم به فردا.`
          : 'آفرین! همه کارهای امروزت انجام شد.',
        kind: 'review'
      });
    }
  }

  // Per-task pre-start, start, snooze & repeated reminders
  for (const task of tasks) {
    if (task.completed || task.date !== local.date) continue;
    const taskMins = timeToMinutes(task.time);
    if (taskMins === null) continue;

    // Snooze check
    const snoozeUntil = snoozes[task.id];
    if (snoozeUntil && nowTs < snoozeUntil) continue;
    if (snoozeUntil && nowTs >= snoozeUntil) {
      delete snoozes[task.id];
      dirty = true;
      await notifyAllChannels({
        title: `پایان تعویق: ${task.title}`,
        body: '۱۰ دقیقه گذشت؛ آماده‌ای شروع کنی؟',
        task,
        kind: 'snooze'
      });
      continue;
    }

    const diff = local.nowMins - taskMins;

    if (preMin > 0 && diff >= -preMin && diff < 0) {
      const key = `pre:${task.id}:${local.date}`;
      if (!reminderLog[key]) {
        reminderLog[key] = nowTs;
        dirty = true;
        await notifyAllChannels({
          title: `${toFaDigits(Math.abs(diff))} دقیقه تا شروع`,
          body: `«${task.title}» ساعت ${toFaDigits(task.time)}`,
          task,
          kind: 'pre'
        });
      }
      continue;
    }

    if (diff >= 0 && diff <= 2) {
      const key = `start:${task.id}:${local.date}`;
      if (!reminderLog[key]) {
        reminderLog[key] = nowTs;
        dirty = true;
        await notifyAllChannels({
          title: `الان وقتشه: ${task.title}`,
          body: 'بیا شروعش کنیم یا تایمر تمرکز رو بزن.',
          task,
          kind: 'start'
        });
      }
      continue;
    }

    const repeatEvery = Number(task.repeatEveryMin) || 0;
    if (repeatEvery >= 5 && diff >= repeatEvery) {
      const slotIndex = Math.floor(diff / repeatEvery);
      const key = `rep:${task.id}:${local.date}:${slotIndex}`;
      if (!reminderLog[key] && slotIndex <= 12) {
        reminderLog[key] = nowTs;
        dirty = true;
        await notifyAllChannels({
          title: `یادآوری مجدد: ${task.title}`,
          body: `هنوز تیک انجام‌شد نخورده (برنامه ساعت ${toFaDigits(task.time)}).`,
          task,
          kind: 'repeat'
        });
      }
    }
  }

  // Prune old reminder logs (> 3 days)
  const cutoff = nowTs - 3 * 24 * 60 * 60 * 1000;
  for (const k of Object.keys(reminderLog)) {
    if (reminderLog[k] < cutoff) {
      delete reminderLog[k];
      dirty = true;
    }
  }

  if (dirty) saveStore();
}

/* ---------- Express API ---------- */
const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

function requireAuth(req, res, next) {
  if (!SYNC_TOKEN) return next();
  const provided = String(req.headers['x-sync-token'] || '');
  if (provided !== SYNC_TOKEN) {
    return res.status(401).json({ ok: false, error: 'توکن همگام‌سازی نامعتبر است.' });
  }
  next();
}

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'roozban-backend',
    timeZone: store.timeZone,
    tasks: store.tasks.length,
    pushSubscriptions: store.subscriptions.length,
    telegramEnabled: bot.isEnabled()
  });
});

app.get('/api/vapid-public-key', (req, res) => {
  res.json({ publicKey: vapidPublicKey });
});

app.post('/api/subscribe', requireAuth, (req, res) => {
  const { subscription, timeZone, settings } = req.body || {};
  if (!subscription?.endpoint) {
    return res.status(400).json({ ok: false, error: 'اشتراک Web Push نامعتبر است.' });
  }
  const exists = store.subscriptions.some((s) => s.endpoint === subscription.endpoint);
  if (!exists) store.subscriptions.push(subscription);
  if (timeZone) store.timeZone = timeZone;
  if (settings && typeof settings === 'object') {
    store.settings = { ...store.settings, ...settings };
  }
  saveStore();
  res.json({ ok: true, totalSubscriptions: store.subscriptions.length });
});

app.post('/api/unsubscribe', requireAuth, (req, res) => {
  const { endpoint } = req.body || {};
  store.subscriptions = store.subscriptions.filter((s) => s.endpoint !== endpoint);
  saveStore();
  res.json({ ok: true });
});

app.post('/api/sync', requireAuth, (req, res) => {
  const { tasks, snoozes, timeZone, settings } = req.body || {};
  if (Array.isArray(tasks)) store.tasks = tasks;
  if (snoozes && typeof snoozes === 'object') store.snoozes = snoozes;
  if (timeZone) store.timeZone = timeZone;
  if (settings && typeof settings === 'object') {
    store.settings = { ...store.settings, ...settings };
  }
  saveStore();
  res.json({ ok: true, count: store.tasks.length });
});

app.get('/api/tasks', requireAuth, (req, res) => {
  res.json({
    ok: true,
    tasks: store.tasks,
    snoozes: store.snoozes,
    timeZone: store.timeZone
  });
});

app.post('/api/action', requireAuth, (req, res) => {
  const { action, taskId } = req.body || {};
  const task = store.tasks.find((t) => t.id === taskId);
  if (!task) return res.status(404).json({ ok: false, error: 'Task not found' });

  if (action === 'done') {
    task.completed = true;
    task.completedAt = Date.now();
    delete store.snoozes[task.id];
  } else if (action === 'snooze') {
    store.snoozes[task.id] = Date.now() + 10 * 60 * 1000;
  }
  saveStore();
  res.json({ ok: true, task });
});

app.post('/api/push-test', requireAuth, async (req, res) => {
  const sent = await broadcastWebPush({
    title: 'تست زنده Web Push روزبان',
    body: 'اگر این اعلان رو روی اندروید می‌بینی، یادآوری‌های پس‌زمینه کاملاً آماده‌ان!',
    kind: 'test'
  });
  res.json({ ok: true, sent });
});

// Telegram Webhook Endpoint (optional alternative to polling)
app.post('/api/telegram/webhook', async (req, res) => {
  res.sendStatus(200);
  if (bot.isEnabled()) {
    await bot.handleUpdate(req.body);
  }
});

app.listen(PORT, () => {
  console.log(`🚀 Roozban backend running on port ${PORT} (TZ: ${store.timeZone})`);
  if (bot.isEnabled()) {
    if (process.env.TELEGRAM_WEBHOOK_URL) {
      bot.setWebhook(process.env.TELEGRAM_WEBHOOK_URL);
      console.log('🤖 Telegram bot configured in webhook mode');
    } else {
      bot.startPolling();
    }
  } else {
    console.log('ℹ️  Telegram bot disabled (set TELEGRAM_BOT_TOKEN to enable)');
  }

  // Run reminder loop every 30s
  runReminderTick().catch((err) => console.error('Reminder tick error:', err));
  setInterval(() => {
    runReminderTick().catch((err) => console.error('Reminder tick error:', err));
  }, 30 * 1000);
});
