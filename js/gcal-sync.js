/* =========================================================
   روزبان — Direct Google Calendar OAuth Sync (API v3)
   Zero-backend client-side integration using Google Identity Services (GIS)
   Creates REAL Android popup alarms (pre-start, exact start & repeat nudges!)
   ========================================================= */

import { pad2, parseISODate, timeToMinutes, toISODate, minutesToTime } from './utils.js';
import { uid } from './utils.js';

const GIS_SRC = 'https://accounts.google.com/gsi/client';
const GCAL_API = 'https://www.googleapis.com/calendar/v3';
const GCAL_SCOPE = 'https://www.googleapis.com/auth/calendar.events';

let gisLoadPromise = null;
let tokenClient = null;
let tokenClientForId = '';

export function loadGoogleIdentityScript() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${GIS_SRC}"]`);
    if (existing) {
      existing.addEventListener('load', resolve, { once: true });
      existing.addEventListener('error', () => reject(new Error('بارگذاری اسکریپت گوگل ناموفق بود.')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = GIS_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error('اتصال به سرویس احراز هویت گوگل برقرار نشد (اینترنت را بررسی کن).'));
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

export function hasValidGCalToken(settings) {
  if (!settings?.gcalAccessToken) return false;
  const expiresAt = Number(settings.gcalTokenExpiresAt || 0);
  // 60-second safety margin
  return Date.now() < expiresAt - 60_000;
}

export async function connectGoogleCalendar(clientId, { prompt = 'consent' } = {}) {
  const cleanId = String(clientId || '').trim();
  if (!cleanId || !cleanId.includes('.apps.googleusercontent.com')) {
    throw new Error('Client ID معتبر نیست (باید به .apps.googleusercontent.com ختم شود).');
  }

  await loadGoogleIdentityScript();

  return new Promise((resolve, reject) => {
    try {
      if (!tokenClient || tokenClientForId !== cleanId) {
        tokenClient = window.google.accounts.oauth2.initTokenClient({
          client_id: cleanId,
          scope: GCAL_SCOPE,
          callback: () => {}
        });
        tokenClientForId = cleanId;
      }

      tokenClient.callback = (resp) => {
        if (resp?.error) {
          reject(
            new Error(
              resp.error === 'popup_closed_by_user'
                ? 'پنجره ورود گوگل بسته شد.'
                : `خطای ورود گوگل: ${resp.error}`
            )
          );
          return;
        }
        if (!resp?.access_token) {
          reject(new Error('توکن دسترسی از گوگل دریافت نشد.'));
          return;
        }
        const expiresInSec = Number(resp.expires_in || 3500);
        resolve({
          accessToken: resp.access_token,
          expiresAt: Date.now() + expiresInSec * 1000
        });
      };

      tokenClient.error_callback = (err) => {
        reject(
          new Error(
            err?.type === 'popup_closed'
              ? 'پنجره ورود گوگل بسته شد.'
              : 'پنجره احراز هویت گوگل باز نشد (پاپ‌آپ مرورگر را مجاز کن).'
          )
        );
      };

      tokenClient.requestAccessToken({ prompt });
    } catch (err) {
      reject(new Error(err?.message || 'راه‌اندازی Google OAuth ناموفق بود.'));
    }
  });
}

export function disconnectGoogleCalendar(accessToken) {
  try {
    if (accessToken && window.google?.accounts?.oauth2?.revoke) {
      window.google.accounts.oauth2.revoke(accessToken, () => {});
    }
  } catch {
    // ignore revoke errors
  }
}

function getTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Tehran';
  } catch {
    return 'Asia/Tehran';
  }
}

function formatLocalDateTimeNoOffset(dateObj) {
  return (
    `${dateObj.getFullYear()}-${pad2(dateObj.getMonth() + 1)}-${pad2(dateObj.getDate())}` +
    `T${pad2(dateObj.getHours())}:${pad2(dateObj.getMinutes())}:00`
  );
}

function buildDescription(task) {
  const lines = [];
  if (task.notes) lines.push(task.notes);
  if (Array.isArray(task.steps) && task.steps.length) {
    lines.push('', 'قدم‌های اجرایی:');
    task.steps.forEach((s, i) => {
      lines.push(`${s.done ? '✓' : '○'} ${i + 1}. ${s.text}`);
    });
  }
  lines.push('', 'ثبت‌شده با دستیار صوتی روزبان');
  return lines.join('\n');
}

function buildEventResource(task, settings) {
  const tz = getTimeZone();
  const baseDate = parseISODate(task.date || toISODate());
  const startMins = timeToMinutes(task.time) ?? 9 * 60;
  const duration = Math.max(5, Number(task.duration) || 30);

  const start = new Date(baseDate);
  start.setHours(Math.floor(startMins / 60), startMins % 60, 0, 0);
  const end = new Date(start.getTime() + duration * 60 * 1000);

  const preMin = Number(settings?.preReminderMin ?? 10);
  const overrides = [];
  if (!task.completed) {
    if (preMin > 0) overrides.push({ method: 'popup', minutes: preMin });
    overrides.push({ method: 'popup', minutes: 0 });
  }

  return {
    summary: task.completed ? `✅ ${task.title}` : task.title,
    description: buildDescription(task),
    start: { dateTime: formatLocalDateTimeNoOffset(start), timeZone: tz },
    end: { dateTime: formatLocalDateTimeNoOffset(end), timeZone: tz },
    reminders: {
      useDefault: false,
      overrides
    },
    extendedProperties: {
      private: {
        roozbanTaskId: task.id,
        roozbanKind: 'main'
      }
    }
  };
}

function buildRepeatNudgeResource(task, offsetMin) {
  const tz = getTimeZone();
  const baseDate = parseISODate(task.date || toISODate());
  const startMins = timeToMinutes(task.time) ?? 9 * 60;

  const start = new Date(baseDate);
  start.setHours(Math.floor(startMins / 60), startMins % 60, 0, 0);
  const nudgeStart = new Date(start.getTime() + offsetMin * 60 * 1000);
  const nudgeEnd = new Date(nudgeStart.getTime() + 10 * 60 * 1000);

  return {
    summary: `⏰ یادآوری مجدد: ${task.title}`,
    description: `این کار هنوز در روزبان تیک انجام‌شد نخورده است.\n\n${buildDescription(task)}`,
    start: { dateTime: formatLocalDateTimeNoOffset(nudgeStart), timeZone: tz },
    end: { dateTime: formatLocalDateTimeNoOffset(nudgeEnd), timeZone: tz },
    reminders: {
      useDefault: false,
      overrides: [{ method: 'popup', minutes: 0 }]
    },
    extendedProperties: {
      private: {
        roozbanTaskId: task.id,
        roozbanKind: 'nudge'
      }
    }
  };
}

async function gcalFetch(path, accessToken, options = {}) {
  const resp = await fetch(`${GCAL_API}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });

  if (resp.status === 401) {
    const err = new Error('نشست گوگل منقضی شده؛ دوباره روی «تمدید اتصال» بزن.');
    err.code = 'AUTH_EXPIRED';
    throw err;
  }

  if (resp.status === 204) return null;

  const data = await resp.json().catch(() => null);
  if (!resp.ok) {
    const msg = data?.error?.message || `خطای Google Calendar (${resp.status})`;
    const err = new Error(msg);
    err.status = resp.status;
    throw err;
  }
  return data;
}

export async function deleteGCalEventById(eventId, accessToken, calendarId = 'primary') {
  if (!eventId || !accessToken) return;
  try {
    await gcalFetch(
      `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
      accessToken,
      { method: 'DELETE' }
    );
  } catch (err) {
    if (err.code === 'AUTH_EXPIRED') throw err;
    // Ignore 404/410 (already deleted on Google Calendar)
  }
}

export async function syncTaskToGCal(task, settings) {
  if (!hasValidGCalToken(settings)) {
    const err = new Error('ابتدا به Google Calendar متصل شو.');
    err.code = 'AUTH_EXPIRED';
    throw err;
  }
  const token = settings.gcalAccessToken;
  const calId = encodeURIComponent(settings.gcalCalendarId || 'primary');
  const body = buildEventResource(task, settings);

  // Create or update primary event
  let mainEvent;
  if (task.gcalEventId) {
    try {
      mainEvent = await gcalFetch(`/calendars/${calId}/events/${encodeURIComponent(task.gcalEventId)}`, token, {
        method: 'PUT',
        body: JSON.stringify(body)
      });
    } catch (err) {
      if (err.status === 404 || err.status === 410) {
        mainEvent = await gcalFetch(`/calendars/${calId}/events`, token, {
          method: 'POST',
          body: JSON.stringify(body)
        });
      } else {
        throw err;
      }
    }
  } else {
    mainEvent = await gcalFetch(`/calendars/${calId}/events`, token, {
      method: 'POST',
      body: JSON.stringify(body)
    });
  }

  task.gcalEventId = mainEvent?.id || task.gcalEventId;

  // Clean up previous follow-up nudge events
  const oldExtras = Array.isArray(task.gcalExtraIds) ? task.gcalExtraIds : [];
  for (const extraId of oldExtras) {
    await deleteGCalEventById(extraId, token, settings.gcalCalendarId || 'primary');
  }
  task.gcalExtraIds = [];

  // Create up to 2 follow-up alarm nudges after start when task is unfinished and repeatEveryMin >= 5
  const repeatEvery = Number(task.repeatEveryMin) || 0;
  if (!task.completed && settings.gcalRepeatAlarms !== false && repeatEvery >= 5) {
    for (let k = 1; k <= 2; k++) {
      const nudgeBody = buildRepeatNudgeResource(task, repeatEvery * k);
      const created = await gcalFetch(`/calendars/${calId}/events`, token, {
        method: 'POST',
        body: JSON.stringify(nudgeBody)
      });
      if (created?.id) task.gcalExtraIds.push(created.id);
    }
  }

  task.gcalSyncedAt = Date.now();
  return task;
}

export async function removeTaskFromGCal(task, settings) {
  if (!hasValidGCalToken(settings)) return;
  const token = settings.gcalAccessToken;
  const calId = settings.gcalCalendarId || 'primary';
  if (task.gcalEventId) {
    await deleteGCalEventById(task.gcalEventId, token, calId);
  }
  for (const extraId of task.gcalExtraIds || []) {
    await deleteGCalEventById(extraId, token, calId);
  }
}

export async function importEventsFromGCal(settings, existingTasks = [], daysAhead = 2) {
  if (!hasValidGCalToken(settings)) {
    const err = new Error('ابتدا به Google Calendar متصل شو.');
    err.code = 'AUTH_EXPIRED';
    throw err;
  }

  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const end = new Date(now);
  end.setDate(end.getDate() + daysAhead);
  end.setHours(23, 59, 59, 999);

  const calId = encodeURIComponent(settings.gcalCalendarId || 'primary');
  const params = new URLSearchParams({
    timeMin: now.toISOString(),
    timeMax: end.toISOString(),
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '40'
  });

  const data = await gcalFetch(`/calendars/${calId}/events?${params.toString()}`, settings.gcalAccessToken);
  const items = Array.isArray(data?.items) ? data.items : [];
  const existingIds = new Set(existingTasks.map((t) => t.gcalEventId).filter(Boolean));
  const imported = [];

  for (const ev of items) {
    if (!ev.id || ev.status === 'cancelled') continue;
    // Skip Roozban's own follow-up nudge events
    if (ev.extendedProperties?.private?.roozbanKind === 'nudge') continue;
    if (existingIds.has(ev.id)) continue;
    if (!ev.start?.dateTime) continue; // skip all-day banners

    const startDt = new Date(ev.start.dateTime);
    const endDt = ev.end?.dateTime ? new Date(ev.end.dateTime) : new Date(startDt.getTime() + 30 * 60 * 1000);
    const duration = Math.max(10, Math.round((endDt - startDt) / 60000));
    const dateISO = toISODate(startDt);
    const timeStr = minutesToTime(startDt.getHours() * 60 + startDt.getMinutes());
    const rawTitle = String(ev.summary || 'رویداد تقویم').replace(/^✅\s*/, '');

    imported.push({
      id: uid('task'),
      title: rawTitle,
      date: dateISO,
      time: timeStr,
      duration,
      priority: 'medium',
      category: 'meeting',
      repeatEveryMin: 0,
      completed: String(ev.summary || '').startsWith('✅'),
      completedAt: null,
      focusedMinutes: 0,
      notes: String(ev.description || '').replace(/\n*ثبت‌شده با دستیار صوتی روزبان\s*$/, '').trim(),
      steps: [],
      gcalEventId: ev.id,
      gcalExtraIds: [],
      gcalSyncedAt: Date.now()
    });
  }

  return imported;
}
