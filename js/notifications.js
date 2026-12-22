/* =========================================================
   روزبان — Notification, Sound Chime & Periodic Reminder Engine
   Handles pre-start, start-time, repeated nudges, morning plan & evening review
   ========================================================= */

import { toISODate, timeToMinutes, formatTimeFa, toFaDigits } from './utils.js';
import { speakPersian } from './voice.js';

let audioCtx = null;

function ensureAudioContext() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playChime(type = 'reminder') {
  const ctx = ensureAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const notes =
    type === 'complete'
      ? [523.25, 659.25, 783.99]
      : type === 'focus'
        ? [392.0, 523.25]
        : [587.33, 739.99, 880.0];

  notes.forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now + idx * 0.13);

    gain.gain.setValueAtTime(0.0001, now + idx * 0.13);
    gain.gain.exponentialRampToValueAtTime(0.11, now + idx * 0.13 + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.13 + 0.42);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + idx * 0.13);
    osc.stop(now + idx * 0.13 + 0.45);
  });
}

export function getNotificationPermission() {
  if (!('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

export async function requestNotificationPermission() {
  if (!('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

function isQuietTime(now, quietStart, quietEnd) {
  const qs = timeToMinutes(quietStart);
  const qe = timeToMinutes(quietEnd);
  if (qs === null || qe === null) return false;
  const cur = now.getHours() * 60 + now.getMinutes();
  if (qs < qe) return cur >= qs && cur < qe;
  return cur >= qs || cur < qe;
}

export async function dispatchNotification({ title, body, taskId = null, kind = 'task', settings, onBanner }) {
  // Always trigger in-app visual banner so the user sees it even in restricted previews
  onBanner?.({ title, body, taskId, kind });

  if (settings?.soundEnabled) {
    playChime(kind === 'focus' ? 'focus' : 'reminder');
  }

  if (settings?.vibrateEnabled && navigator.vibrate) {
    navigator.vibrate([120, 60, 140]);
  }

  if (settings?.ttsEnabled) {
    speakPersian(`${title}. ${body}`, settings.voiceLang || 'fa-IR');
  }

  if (!settings?.notificationsEnabled) return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;

  const options = {
    body,
    icon: './icons/icon-192.png',
    badge: './icons/favicon-64.png',
    tag: taskId ? `roozban-${taskId}-${kind}` : `roozban-${kind}`,
    renotify: true,
    dir: 'rtl',
    lang: 'fa',
    vibrate: [120, 60, 140],
    data: { taskId, kind },
    actions: taskId
      ? [
          { action: 'done', title: 'انجام شد' },
          { action: 'snooze', title: '۱۰ دقیقه بعد' },
          { action: 'focus', title: 'شروع تمرکز' }
        ]
      : kind === 'review'
        ? [{ action: 'review', title: 'باز کردن مرور روز' }]
        : []
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && reg.showNotification) {
        await reg.showNotification(title, options);
        return;
      }
    }
    new Notification(title, options);
  } catch (err) {
    console.warn('Notification fallback to banner only:', err);
  }
}

export function checkDueReminders({ state, saveState, onBanner }) {
  const { settings, tasks, reminderLog, snoozes } = state;
  if (!settings?.notificationsEnabled) return;

  const now = new Date();
  if (isQuietTime(now, settings.quietStart, settings.quietEnd)) return;

  const today = toISODate(now);
  const nowTs = now.getTime();
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const preMin = Number(settings.preReminderMin ?? 10);
  let dirty = false;

  // 1) Daily morning planning ritual
  const morningMins = timeToMinutes(settings.morningPlanTime);
  if (morningMins !== null && nowMins === morningMins) {
    const key = `morning:${today}`;
    if (!reminderLog[key]) {
      reminderLog[key] = nowTs;
      dirty = true;
      dispatchNotification({
        title: 'وقت برنامه‌ریزی صوتی امروز',
        body: 'چند ثانیه وقت بذار و کارهای اصلی امروزت رو با صدا به روزبان بگو.',
        kind: 'morning',
        settings,
        onBanner
      });
    }
  }

  // 2) End-of-day review nudge
  const eveningMins = timeToMinutes(settings.eveningReviewTime);
  if (eveningMins !== null && nowMins === eveningMins) {
    const key = `evening:${today}`;
    if (!reminderLog[key]) {
      reminderLog[key] = nowTs;
      dirty = true;
      const pendingCount = tasks.filter((t) => t.date === today && !t.completed).length;
      dispatchNotification({
        title: 'مرور پایان روز',
        body:
          pendingCount > 0
            ? `${toFaDigits(pendingCount)} کار مونده؛ بیا مرورشون کنیم و برای فردا برنامه‌ریزی کنیم.`
            : 'دمت گرم! همه کارهای امروزت انجام شد. بیا یه یادداشت کوتاه ثبت کن.',
        kind: 'review',
        settings,
        onBanner
      });
    }
  }

  // 3) Per-task pre-start, start-time, and repeated periodic reminders
  for (const task of tasks) {
    if (task.completed || task.date !== today) continue;
    const taskMins = timeToMinutes(task.time);
    if (taskMins === null) continue;

    // Snooze check
    const snoozeUntil = snoozes[task.id];
    if (snoozeUntil && nowTs < snoozeUntil) continue;
    if (snoozeUntil && nowTs >= snoozeUntil) {
      delete snoozes[task.id];
      dirty = true;
      dispatchNotification({
        title: `پایان تعویق: ${task.title}`,
        body: '۱۰ دقیقه گذشت؛ آماده‌ای شروع کنی؟',
        taskId: task.id,
        kind: 'snooze',
        settings,
        onBanner
      });
      continue;
    }

    const diffFromStart = nowMins - taskMins;

    // Pre-reminder (e.g. 10 minutes before start)
    if (preMin > 0 && diffFromStart >= -preMin && diffFromStart < 0) {
      const key = `pre:${task.id}:${today}`;
      if (!reminderLog[key]) {
        reminderLog[key] = nowTs;
        dirty = true;
        dispatchNotification({
          title: `${toFaDigits(Math.abs(diffFromStart))} دقیقه تا شروع`,
          body: `«${task.title}» ساعت ${formatTimeFa(task.time)}`,
          taskId: task.id,
          kind: 'pre',
          settings,
          onBanner
        });
      }
      continue;
    }

    // Exact start reminder
    if (diffFromStart >= 0 && diffFromStart <= 2) {
      const key = `start:${task.id}:${today}`;
      if (!reminderLog[key]) {
        reminderLog[key] = nowTs;
        dirty = true;
        dispatchNotification({
          title: `الان وقتشه: ${task.title}`,
          body: 'بیا شروعش کنیم یا تایمر تمرکز رو بزن.',
          taskId: task.id,
          kind: 'start',
          settings,
          onBanner
        });
      }
      continue;
    }

    // Repeated periodic reminder throughout the day until completed
    const repeatEvery = Number(task.repeatEveryMin) || 0;
    if (repeatEvery >= 5 && diffFromStart >= repeatEvery) {
      const slotIndex = Math.floor(diffFromStart / repeatEvery);
      const key = `rep:${task.id}:${today}:${slotIndex}`;
      if (!reminderLog[key] && slotIndex <= 12) {
        reminderLog[key] = nowTs;
        dirty = true;
        dispatchNotification({
          title: `یادآوری مجدد: ${task.title}`,
          body: `هنوز تیک انجام‌شد نخورده (برنامه‌ریزی: ${formatTimeFa(task.time)}). کمک می‌خوای؟`,
          taskId: task.id,
          kind: 'repeat',
          settings,
          onBanner
        });
      }
    }
  }

  // Prune reminder log older than 3 days
  const cutoff = nowTs - 3 * 24 * 60 * 60 * 1000;
  for (const k of Object.keys(reminderLog)) {
    if (reminderLog[k] < cutoff) {
      delete reminderLog[k];
      dirty = true;
    }
  }

  if (dirty) saveState(state);
}
