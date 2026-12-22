/* =========================================================
   روزبان — Natural Language Persian Voice & Text Parser
   Parses single or multiple casual Persian tasks into structured schedule items
   ========================================================= */

import { toEnDigits, toISODate, addDays, minutesToTime } from './utils.js';
import { findNextOpenSlot } from './storage.js';

const PERSIAN_WORDS = [
  ['دوازده', 12],
  ['یازده', 11],
  ['ده', 10],
  ['نه', 9],
  ['هشت', 8],
  ['هفت', 7],
  ['شش', 6],
  ['شیش', 6],
  ['پنج', 5],
  ['چهار', 4],
  ['سه', 3],
  ['دو', 2],
  ['یک', 1],
  ['یه', 1],
  ['بیست', 20],
  ['سی', 30],
  ['چهل', 40],
  ['پنجاه', 50],
  ['شصت', 60]
];

const WEEKDAY_MAP = [
  { key: 'پنج‌شنبه', jsDay: 4 },
  { key: 'پنجشنبه', jsDay: 4 },
  { key: 'چهارشنبه', jsDay: 3 },
  { key: 'سه‌شنبه', jsDay: 2 },
  { key: 'سه شنبه', jsDay: 2 },
  { key: 'دوشنبه', jsDay: 1 },
  { key: 'یک‌شنبه', jsDay: 0 },
  { key: 'یکشنبه', jsDay: 0 },
  { key: 'شنبه', jsDay: 6 },
  { key: 'جمعه', jsDay: 5 }
];

const CATEGORY_RULES = [
  { id: 'meeting', words: ['جلسه', 'میتینگ', 'تماس', 'زنگ', 'زوم', 'گوگل میت', 'مصاحبه', 'هماهنگی'] },
  { id: 'health', words: ['ورزش', 'باشگاه', 'پیاده‌روی', 'پیاده روی', 'دویدن', 'آب', 'دارو', 'قرص', 'دکتر', 'پزشک', 'خواب', 'مدیتیشن', 'یوگا'] },
  { id: 'shopping', words: ['خرید', 'بخرم', 'سوپر', 'نان', 'نون', 'میوه', 'سبزی', 'داروخانه', 'بازار'] },
  { id: 'study', words: ['مطالعه', 'درس', 'کتاب', 'آموزش', 'دوره', 'تمرین زبان', 'زبان', 'یادگیری', 'مقاله'] },
  { id: 'finance', words: ['پرداخت', 'قبض', 'قسط', 'بانک', 'حساب', 'مالیات', 'کارت', 'واریز', 'بیمه', 'فاکتور'] },
  { id: 'home', words: ['تمیز', 'جارو', 'شستن', 'آشپزی', 'غذا', 'شام', 'ناهار', 'صبحانه', 'اتاق', 'لباس', 'تعمیر'] },
  { id: 'work', words: ['گزارش', 'پروژه', 'ایمیل', 'کد', 'کدنویسی', 'طراحی', 'ارائه', 'فایل', 'مستند', 'دیباگ', 'تست', 'مشتری', 'تسک', 'برنامه'] }
];

function normalizeText(text) {
  return toEnDigits(String(text || ''))
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/‌/g, ' ') // zero-width non-joiner -> space for easier regex matching
    .replace(/\s+/g, ' ')
    .trim();
}

function wordToNumber(str) {
  const s = normalizeText(str);
  if (/^\d+$/.test(s)) return Number(s);
  if (s === 'ربع') return 15;
  if (s === 'نیم') return 30;
  let total = 0;
  let matched = false;
  for (const [w, v] of PERSIAN_WORDS) {
    const re = new RegExp(`(^|\\s)${w}(\\s|$)`, 'g');
    if (re.test(s)) {
      total += v;
      matched = true;
    }
  }
  return matched ? total : null;
}

function detectCategory(text) {
  const low = normalizeText(text);
  for (const rule of CATEGORY_RULES) {
    if (rule.words.some((w) => low.includes(normalizeText(w)))) {
      return rule.id;
    }
  }
  return 'personal';
}

function detectPriority(text) {
  const low = normalizeText(text);
  if (/(مهم|فوری|ضروری|حیاتی|اولین اولویت|خیلی مهم|اورژانسی)/.test(low)) return 'high';
  if (/(سبک|کم اهمیت|غیرفوری|اگر وقت شد|آزاد)/.test(low)) return 'low';
  return 'medium';
}

function extractDate(raw, defaultDate) {
  let date = defaultDate || toISODate();
  const today = toISODate();
  let matchedSpan = '';

  if (/پس\s*فردا/.test(raw)) {
    date = addDays(today, 2);
    matchedSpan = 'پس فردا';
  } else if (/فردا/.test(raw)) {
    date = addDays(today, 1);
    matchedSpan = 'فردا';
  } else if (/امروز/.test(raw)) {
    date = today;
    matchedSpan = 'امروز';
  } else {
    for (const wd of WEEKDAY_MAP) {
      const key = normalizeText(wd.key);
      if (raw.includes(key)) {
        const now = new Date();
        let diff = (wd.jsDay - now.getDay() + 7) % 7;
        if (diff === 0) diff = 7;
        date = addDays(today, diff);
        matchedSpan = key;
        break;
      }
    }
  }
  return { date, matchedSpan };
}

function extractRepeatReminder(raw, defaultRepeatMin) {
  let repeatEveryMin = null;
  let cleaned = raw;

  // Match "هر 15 دقیقه" or "هر ۲ ساعت" or "هر نیم ساعت"
  const mMin = cleaned.match(/هر\s*(\d+|نیم|یک|یه|ده|پانزده|بیست|سی|چهل و پنج)\s*دقیقه(\s*(?:یه بار|یک بار|یادآوری کن|یادآوری|بگو))?/);
  if (mMin) {
    const val = wordToNumber(mMin[1]);
    if (val && val >= 5 && val <= 240) repeatEveryMin = val;
    cleaned = cleaned.replace(mMin[0], ' ');
  }

  const mHour = cleaned.match(/هر\s*(\d+|نیم|یک|یه|دو|سه|چهار)?\s*ساعت(\s*(?:یه بار|یک بار|یادآوری کن|یادآوری|بگو))?/);
  if (mHour && repeatEveryMin === null) {
    const val = mHour[1] ? wordToNumber(mHour[1]) : 1;
    if (val === 30) repeatEveryMin = 30;
    else if (val && val >= 1 && val <= 8) repeatEveryMin = val * 60;
    cleaned = cleaned.replace(mHour[0], ' ');
  }

  if (repeatEveryMin === null && /(مرتب یادآوری|چند بار یادآوری|مدام یادآوری|تکرار یادآوری|هی یادآوری)/.test(cleaned)) {
    repeatEveryMin = defaultRepeatMin > 0 ? defaultRepeatMin : 20;
    cleaned = cleaned.replace(/(مرتب یادآوری کن|چند بار یادآوری کن|مدام یادآوری کن|مرتب یادآوری|چند بار یادآوری|مدام یادآوری|تکرار یادآوری|هی یادآوری)/g, ' ');
  }

  return { repeatEveryMin, cleaned };
}

function extractDuration(raw) {
  let duration = null;
  let cleaned = raw;

  if (/(یک ساعت و نیم|یه ساعت و نیم|ساعت و نیم)/.test(cleaned)) {
    duration = 90;
    cleaned = cleaned.replace(/(یک ساعت و نیم|یه ساعت و نیم|ساعت و نیم)/g, ' ');
    return { duration, cleaned };
  }
  if (/نیم\s*ساعت/.test(cleaned)) {
    duration = 30;
    cleaned = cleaned.replace(/نیم\s*ساعت/g, ' ');
    return { duration, cleaned };
  }
  if (/ربع\s*ساعت/.test(cleaned)) {
    duration = 15;
    cleaned = cleaned.replace(/ربع\s*ساعت/g, ' ');
    return { duration, cleaned };
  }

  const mHour = cleaned.match(/(?:به مدت\s*|حدود\s*)?(\d+|یک|یه|دو|سه|چهار)\s*ساعت(?:\s*و\s*(\d+|نیم|ربع)\s*(?:دقیقه)?)?/);
  if (mHour && !/هر\s*$/.test(cleaned.slice(0, mHour.index))) {
    const h = wordToNumber(mHour[1]);
    let extra = 0;
    if (mHour[2]) {
      const ex = wordToNumber(mHour[2]);
      if (ex) extra = ex;
    }
    if (h && h >= 1 && h <= 8) {
      duration = h * 60 + extra;
      cleaned = cleaned.replace(mHour[0], ' ');
    }
  }

  const mMin = cleaned.match(/(?:به مدت\s*|حدود\s*)?(\d+|ده|پانزده|بیست|سی|چهل و پنج|چهل|پنجاه|شصت)\s*دقیقه/);
  if (mMin && duration === null) {
    const m = wordToNumber(mMin[1]);
    if (m && m >= 5 && m <= 360) {
      duration = m;
      cleaned = cleaned.replace(mMin[0], ' ');
    }
  }

  return { duration, cleaned };
}

function extractTime(raw) {
  let time = null;
  let cleaned = raw;

  const adjustPeriod = (hour, periodText) => {
    const p = periodText || '';
    if (/(بعد از ظهر|بعدازظهر|عصر|شب|غروب)/.test(p) && hour < 12) return hour + 12;
    if (/ظهر/.test(p) && hour >= 1 && hour < 11) return hour + 12;
    if (/صبح/.test(p) && hour === 12) return 0;
    if (/(نصف شب|نیمه شب)/.test(p)) return 23;
    return hour;
  };

  // Pattern 1: ساعت 10:30 صبح / 14:15
  const mColon = cleaned.match(/(?:ساعت\s*|راس\s*|تا\s*)?(\d{1,2})\s*[:：]\s*(\d{2})\s*(صبح|ظهر|بعد از ظهر|بعدازظهر|عصر|شب|غروب)?/);
  if (mColon) {
    let h = Number(mColon[1]);
    const m = Number(mColon[2]);
    if (h <= 23 && m <= 59) {
      h = adjustPeriod(h, mColon[3]);
      time = minutesToTime(h * 60 + m);
      cleaned = cleaned.replace(mColon[0], ' ');
      return { time, cleaned };
    }
  }

  // Pattern 2: ساعت ۱۰ و نیم / ساعت سه و ربع بعدازظهر / ساعت ۹ صبح
  const mWord = cleaned.match(/(?:ساعت|راس|تا\s*ساعت)\s*(\d{1,2}|دوازده|یازده|ده|نه|هشت|هفت|شش|شیش|پنج|چهار|سه|دو|یک)(?:\s*و\s*(نیم|ربع|\d{1,2}))?\s*(صبح|ظهر|بعد از ظهر|بعدازظهر|عصر|شب|غروب)?/);
  if (mWord) {
    let h = wordToNumber(mWord[1]);
    let m = 0;
    if (mWord[2]) {
      const parsedMin = wordToNumber(mWord[2]);
      if (parsedMin !== null && parsedMin < 60) m = parsedMin;
    }
    if (h !== null && h >= 0 && h <= 23) {
      // Heuristic: if ambiguous hour 1..6 with no period, assume afternoon (13..18) if current time is past morning
      if (!mWord[3] && h >= 1 && h <= 6) {
        h += 12;
      } else {
        h = adjustPeriod(h, mWord[3]);
      }
      time = minutesToTime(h * 60 + m);
      cleaned = cleaned.replace(mWord[0], ' ');
      return { time, cleaned };
    }
  }

  // Pattern 3: vague daypart without explicit hour
  if (/(اول صبح|صبح زود)/.test(cleaned)) {
    time = '08:00';
    cleaned = cleaned.replace(/(اول صبح|صبح زود)/g, ' ');
  } else if (/ظهر/.test(cleaned)) {
    time = '13:00';
    cleaned = cleaned.replace(/ظهر/g, ' ');
  } else if (/(عصر|بعد از ظهر|بعدازظهر)/.test(cleaned)) {
    time = '17:00';
    cleaned = cleaned.replace(/(عصر|بعد از ظهر|بعدازظهر)/g, ' ');
  } else if (/(امشب|شب)/.test(cleaned)) {
    time = '20:30';
    cleaned = cleaned.replace(/(امشب|شب)/g, ' ');
  }

  return { time, cleaned };
}

function cleanTitle(raw) {
  let out = ` ${raw} `;
  const fillers = [
    'برنامه ریزی کن',
    'برنامه‌ریزی کن',
    'بهم یادآوری کن',
    'یادآوری کن',
    'یادم بنداز',
    'اضافه کن',
    'ثبت کن',
    'یادآوری',
    'خیلی مهم',
    'اولین اولویت',
    'مهم',
    'فوری',
    'ضروری',
    'حیاتی',
    'سبک',
    'لطفاً',
    'لطفا'
  ];
  for (const f of fillers) {
    out = out.replace(new RegExp(`(^|\\s)${f}(?=\\s|$)`, 'g'), ' ');
  }
  return out
    .replace(/^[،,.\-–—\s]+|[،,.\-–—\s]+$/g, '')
    .replace(/^(بعد\s+از\s+اون|بعدش|بعد|سپس|و)\s+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitUtteranceIntoSegments(text) {
  const normalized = String(text || '')
    .replace(/\r?\n+/g, ' | ')
    .replace(/[،؛;]+/g, ' | ')
    .replace(/\s+(?:و\s+بعد|بعدش|بعد\s+از\s+اون|سپس|همینطور|همین‌طور)\s+/g, ' | ')
    .replace(/\s+و\s+(?=(?:امروز|فردا|پس\s*فردا|ساعت|راس|تا\s*ساعت|هر\s+\d|هر\s+نیم))/g, ' | ');

  return normalized
    .split('|')
    .map((s) => s.replace(/^(بعد\s+از\s+اون|بعدش|بعد|سپس|و)\s+/g, '').trim())
    .filter((s) => s.length >= 2);
}

export function parseSingleTask(segment, context = {}) {
  const { existingTasks = [], defaultDate = toISODate(), defaultRepeatMin = 0, prevHour = null } = context;
  const original = String(segment || '').trim();
  const norm = normalizeText(original);

  const category = detectCategory(norm);
  const priority = detectPriority(norm);
  const { date, matchedSpan: dateSpan } = extractDate(norm, defaultDate);
  let working = dateSpan ? norm.replace(dateSpan, ' ') : norm;

  const rep = extractRepeatReminder(working, defaultRepeatMin);
  working = rep.cleaned;

  const dur = extractDuration(working);
  working = dur.cleaned;

  const tm = extractTime(working);
  working = tm.cleaned;

  // If no explicit period (صبح/عصر/...) was given and the previous segment in the same utterance
  // was in the afternoon/evening, advance ambiguous hours 1..11 to PM (e.g. "ساعت ۴ عصر ... ساعت ۷ خرید نان" -> 19:00)
  let inferredTime = tm.time;
  const hasExplicitPeriod = /(صبح|ظهر|بعد از ظهر|بعدازظهر|عصر|شب|غروب)/.test(norm);
  if (inferredTime && !hasExplicitPeriod && prevHour !== null && prevHour >= 12) {
    const [hh, mm] = inferredTime.split(':').map(Number);
    if (hh < 12 && hh + 12 >= prevHour) {
      inferredTime = minutesToTime((hh + 12) * 60 + mm);
    }
  }

  let title = cleanTitle(working);
  if (title.length < 2) {
    title = cleanTitle(norm) || original;
  }

  const duration = dur.duration || (category === 'meeting' ? 30 : category === 'health' ? 20 : 30);
  const time = inferredTime || findNextOpenSlot(existingTasks, date, duration);

  return {
    title,
    date,
    time,
    duration,
    priority,
    category,
    repeatEveryMin: rep.repeatEveryMin !== null ? rep.repeatEveryMin : (priority === 'high' ? 20 : 0),
    timeWasInferred: !tm.time
  };
}

export function parsePersianUtterance(text, context = {}) {
  const segments = splitUtteranceIntoSegments(text);
  const virtualTasks = [...(context.existingTasks || [])];
  const results = [];
  let prevHour = null;

  for (const seg of segments) {
    const parsed = parseSingleTask(seg, { ...context, existingTasks: virtualTasks, prevHour });
    if (parsed.title && parsed.title.length >= 2) {
      results.push(parsed);
      virtualTasks.push({ ...parsed, completed: false });
      prevHour = Number(parsed.time.split(':')[0]);
    }
  }

  return results;
}
