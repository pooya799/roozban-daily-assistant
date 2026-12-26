/* =========================================================
   روزبان — Local Persistence & Sample Day Seeder
   ========================================================= */

import { toISODate, addDays, uid, minutesToTime, timeToMinutes } from './utils.js';

const STORAGE_KEY = 'roozban_state_v1';

export function getDefaultSettings() {
  return {
    userName: '',
    theme: 'light',
    preReminderMin: 10,
    defaultRepeatMin: 25,
    quietStart: '23:00',
    quietEnd: '07:30',
    morningPlanTime: '08:30',
    eveningReviewTime: '21:30',
    voiceLang: 'fa-IR',
    soundEnabled: true,
    vibrateEnabled: true,
    ttsEnabled: false,
    notificationsEnabled: true,
    aiEndpoint: '',
    aiApiKey: '',
    aiModel: 'gpt-4o-mini',
    focusMinutes: 25,
    breakMinutes: 5,
    pushServerUrl: '',
    syncToken: '',
    autoSyncEnabled: true,
    gcalClientId: '',
    gcalCalendarId: 'primary',
    gcalAutoSync: true,
    gcalRepeatAlarms: true,
    gcalAccessToken: '',
    gcalTokenExpiresAt: 0
  };
}

export function buildSampleTasks() {
  const today = toISODate();
  const now = new Date();
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const nextSlot = (offset) => {
    const m = Math.min(Math.max(Math.ceil(nowMins / 15) * 15 + offset, 8 * 60), 22 * 60 + 30);
    return minutesToTime(m);
  };

  const t1 = nextSlot(-60);
  const t2 = nextSlot(15);
  const t3 = nextSlot(90);
  const t4 = nextSlot(180);

  return [
    {
      id: uid('task'),
      title: 'بررسی ایمیل‌ها و تعیین اولویت‌های امروز',
      date: today,
      time: t1,
      duration: 25,
      priority: 'medium',
      category: 'work',
      repeatEveryMin: 0,
      completed: true,
      completedAt: Date.now() - 20 * 60 * 1000,
      focusedMinutes: 25,
      notes: 'ایمیل‌های فوری مشتریان و پیام‌های تیم رو اول جواب بده.',
      steps: [
        { id: uid('s'), text: 'صندوق ورودی رو سریع اسکن کن و موارد فوری رو علامت بزن', done: true },
        { id: uid('s'), text: 'به ۳ پیام اصلی پاسخ کوتاه و روشن بده', done: true },
        { id: uid('s'), text: 'کارهای باقی‌مونده رو برای عصر زمان‌بندی کن', done: true }
      ]
    },
    {
      id: uid('task'),
      title: 'آماده‌سازی گزارش پیشرفت پروژه',
      date: today,
      time: t2,
      duration: 45,
      priority: 'high',
      category: 'work',
      repeatEveryMin: 20,
      completed: false,
      completedAt: null,
      focusedMinutes: 10,
      notes: 'تمرکز روی خلاصه نتایج، چالش‌ها و برنامه هفته بعد.',
      steps: [
        { id: uid('s'), text: 'فایل گزارش و یادداشت‌های جلسه قبل رو باز کن', done: true },
        { id: uid('s'), text: '۳ دستاورد مهم این هفته رو به‌صورت تیتروار بنویس', done: false },
        { id: uid('s'), text: 'اقدام‌های بعدی و زمان‌بندی‌شون رو اضافه کن', done: false },
        { id: uid('s'), text: 'یک‌بار مرور سریع کن و ارسال کن', done: false }
      ]
    },
    {
      id: uid('task'),
      title: 'پیاده‌روی سریع و نوشیدن آب',
      date: today,
      time: t3,
      duration: 20,
      priority: 'medium',
      category: 'health',
      repeatEveryMin: 30,
      completed: false,
      completedAt: null,
      focusedMinutes: 0,
      notes: 'یه استراحت سبک دور از صفحه گوشی و لپ‌تاپ.',
      steps: [
        { id: uid('s'), text: 'یک لیوان آب بخور و از پشت میز بلند شو', done: false },
        { id: uid('s'), text: '۱۵ تا ۲۰ دقیقه قدم بزن', done: false },
        { id: uid('s'), text: 'چند حرکت کششی شانه و گردن انجام بده', done: false }
      ]
    },
    {
      id: uid('task'),
      title: 'خرید میوه و وسایل خانه',
      date: today,
      time: t4,
      duration: 30,
      priority: 'low',
      category: 'shopping',
      repeatEveryMin: 0,
      completed: false,
      completedAt: null,
      focusedMinutes: 0,
      notes: 'سیب، موز، نان، شیر و چای.',
      steps: [
        { id: uid('s'), text: 'لیست خرید رو قبل از خروج چک کن', done: false },
        { id: uid('s'), text: 'موارد ضروری یخچال رو اول بردار', done: false },
        { id: uid('s'), text: 'بعد از خرید تیک انجام‌شد بزن', done: false }
      ]
    },
    {
      id: uid('task'),
      title: 'برنامه‌ریزی صوتی صبح فردا',
      date: addDays(today, 1),
      time: '09:00',
      duration: 15,
      priority: 'medium',
      category: 'personal',
      repeatEveryMin: 0,
      completed: false,
      completedAt: null,
      focusedMinutes: 0,
      notes: 'با دکمه میکروفون ۳ کار اصلی فردا رو بگو.',
      steps: [
        { id: uid('s'), text: 'سه اولویت مهم روز رو با صدا ثبت کن', done: false },
        { id: uid('s'), text: 'ساعت و یادآوری مکرر براشون تنظیم کن', done: false }
      ]
    }
  ];
}

export function createInitialState() {
  return {
    tasks: buildSampleTasks(),
    reviews: {},
    settings: getDefaultSettings(),
    reminderLog: {}, // { key: timestamp }
    snoozes: {},     // { taskId: timestamp }
    meta: {
      streak: 3,
      seeded: true,
      lastUpdated: Date.now()
    }
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const initial = createInitialState();
      saveState(initial);
      return initial;
    }
    const parsed = JSON.parse(raw);
    return {
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      reviews: parsed.reviews && typeof parsed.reviews === 'object' ? parsed.reviews : {},
      settings: { ...getDefaultSettings(), ...(parsed.settings || {}) },
      reminderLog: parsed.reminderLog && typeof parsed.reminderLog === 'object' ? parsed.reminderLog : {},
      snoozes: parsed.snoozes && typeof parsed.snoozes === 'object' ? parsed.snoozes : {},
      meta: { streak: 0, ...(parsed.meta || {}) }
    };
  } catch {
    return createInitialState();
  }
}

export function saveState(state) {
  try {
    state.meta.lastUpdated = Date.now();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.warn('Could not save state:', err);
  }
}

export function sortTasksByTime(tasks) {
  return [...tasks].sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    const ta = timeToMinutes(a.time);
    const tb = timeToMinutes(b.time);
    if (ta === null && tb === null) return 0;
    if (ta === null) return 1;
    if (tb === null) return -1;
    return ta - tb;
  });
}

export function findNextOpenSlot(tasks, date, duration = 30) {
  const now = new Date();
  const isToday = date === toISODate(now);
  let cursor = isToday ? Math.ceil((now.getHours() * 60 + now.getMinutes() + 10) / 15) * 15 : 9 * 60;
  cursor = Math.max(cursor, 7 * 60 + 30);

  const busy = tasks
    .filter((t) => t.date === date && !t.completed && timeToMinutes(t.time) !== null)
    .map((t) => {
      const start = timeToMinutes(t.time);
      return [start, start + (Number(t.duration) || 30)];
    })
    .sort((a, b) => a[0] - b[0]);

  for (let i = 0; i < 60; i++) {
    const end = cursor + duration;
    if (end > 23 * 60 + 30) break;
    const overlap = busy.find(([s, e]) => cursor < e && end > s);
    if (!overlap) return minutesToTime(cursor);
    cursor = Math.ceil((overlap[1] + 5) / 15) * 15;
  }
  return minutesToTime(Math.min(cursor, 22 * 60));
}
