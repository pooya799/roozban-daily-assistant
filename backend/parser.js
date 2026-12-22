/* =========================================================
   روزبان — Shared Backend Persian NLP Parser (Node.js ESM)
   Mirrors the PWA parser so Telegram voice/text creates identical tasks
   ========================================================= */

export function uid(prefix = 't') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function toEnDigits(input) {
  return String(input)
    .replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
}

export function toFaDigits(input) {
  const map = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
  return String(input).replace(/\d/g, (d) => map[Number(d)]);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function getLocalParts(timeZone = 'Asia/Tehran', dateObj = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(dateObj);

  const pick = (type) => parts.find((p) => p.type === type)?.value || '00';
  const y = pick('year');
  const m = pick('month');
  const d = pick('day');
  const h = Number(pick('hour')) % 24;
  const min = Number(pick('minute'));
  return {
    date: `${y}-${m}-${d}`,
    hour: h,
    minute: min,
    nowMins: h * 60 + min,
    hhmm: `${pad2(h)}:${pad2(min)}`
  };
}

function addDaysISO(iso, delta) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function timeToMinutes(hhmm) {
  if (!hhmm || !hhmm.includes(':')) return null;
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

export function minutesToTime(totalMinutes) {
  const wrapped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(wrapped / 60))}:${pad2(wrapped % 60)}`;
}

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
  { key: 'پنج شنبه', jsDay: 4 },
  { key: 'چهارشنبه', jsDay: 3 },
  { key: 'سه شنبه', jsDay: 2 },
  { key: 'دوشنبه', jsDay: 1 },
  { key: 'یکشنبه', jsDay: 0 },
  { key: 'شنبه', jsDay: 6 },
  { key: 'جمعه', jsDay: 5 }
];

const CATEGORY_RULES = [
  { id: 'meeting', words: ['جلسه', 'میتینگ', 'تماس', 'زنگ', 'زوم', 'گوگل میت', 'مصاحبه', 'هماهنگی'] },
  { id: 'health', words: ['ورزش', 'باشگاه', 'پیاده روی', 'دویدن', 'آب', 'دارو', 'قرص', 'دکتر', 'پزشک', 'خواب', 'مدیتیشن', 'یوگا'] },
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
    .replace(/‌/g, ' ')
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
    if (rule.words.some((w) => low.includes(normalizeText(w)))) return rule.id;
  }
  return 'personal';
}

function detectPriority(text) {
  const low = normalizeText(text);
  if (/(مهم|فوری|ضروری|حیاتی|اولین اولویت|خیلی مهم|اورژانسی)/.test(low)) return 'high';
  if (/(سبک|کم اهمیت|غیرفوری|اگر وقت شد|آزاد)/.test(low)) return 'low';
  return 'medium';
}

function findNextSlot(tasks, date, duration, timeZone) {
  const local = getLocalParts(timeZone);
  const isToday = date === local.date;
  let cursor = isToday ? Math.ceil((local.nowMins + 10) / 15) * 15 : 9 * 60;
  cursor = Math.max(cursor, 7 * 60 + 30);

  const busy = tasks
    .filter((t) => t.date === date && !t.completed && timeToMinutes(t.time) !== null)
    .map((t) => {
      const s = timeToMinutes(t.time);
      return [s, s + (Number(t.duration) || 30)];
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

function extractDate(raw, todayISO) {
  let date = todayISO;
  let matchedSpan = '';

  if (/پس\s*فردا/.test(raw)) {
    date = addDaysISO(todayISO, 2);
    matchedSpan = 'پس فردا';
  } else if (/فردا/.test(raw)) {
    date = addDaysISO(todayISO, 1);
    matchedSpan = 'فردا';
  } else if (/امروز/.test(raw)) {
    date = todayISO;
    matchedSpan = 'امروز';
  } else {
    const [y, m, d] = todayISO.split('-').map(Number);
    const jsNowDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    for (const wd of WEEKDAY_MAP) {
      if (raw.includes(wd.key)) {
        let diff = (wd.jsDay - jsNowDay + 7) % 7;
        if (diff === 0) diff = 7;
        date = addDaysISO(todayISO, diff);
        matchedSpan = wd.key;
        break;
      }
    }
  }
  return { date, matchedSpan };
}

function extractRepeatReminder(raw) {
  let repeatEveryMin = null;
  let cleaned = raw;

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
    repeatEveryMin = 20;
    cleaned = cleaned.replace(/(مرتب یادآوری کن|چند بار یادآوری کن|مدام یادآوری کن|مرتب یادآوری|چند بار یادآوری|مدام یادآوری|تکرار یادآوری|هی یادآوری)/g, ' ');
  }

  return { repeatEveryMin, cleaned };
}

function extractDuration(raw) {
  let duration = null;
  let cleaned = raw;

  if (/(یک ساعت و نیم|یه ساعت و نیم|ساعت و نیم)/.test(cleaned)) {
    return { duration: 90, cleaned: cleaned.replace(/(یک ساعت و نیم|یه ساعت و نیم|ساعت و نیم)/g, ' ') };
  }
  if (/نیم\s*ساعت/.test(cleaned)) {
    return { duration: 30, cleaned: cleaned.replace(/نیم\s*ساعت/g, ' ') };
  }
  if (/ربع\s*ساعت/.test(cleaned)) {
    return { duration: 15, cleaned: cleaned.replace(/ربع\s*ساعت/g, ' ') };
  }

  const mHour = cleaned.match(/(?:به مدت\s*|حدود\s*)?(\d+|یک|یه|دو|سه|چهار)\s*ساعت(?:\s*و\s*(\d+|نیم|ربع)\s*(?:دقیقه)?)?/);
  if (mHour && !/هر\s*$/.test(cleaned.slice(0, mHour.index))) {
    const h = wordToNumber(mHour[1]);
    const extra = mHour[2] ? wordToNumber(mHour[2]) || 0 : 0;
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

  const mColon = cleaned.match(/(?:ساعت\s*|راس\s*|تا\s*)?(\d{1,2})\s*[:：]\s*(\d{2})\s*(صبح|ظهر|بعد از ظهر|بعدازظهر|عصر|شب|غروب)?/);
  if (mColon) {
    let h = Number(mColon[1]);
    const m = Number(mColon[2]);
    if (h <= 23 && m <= 59) {
      h = adjustPeriod(h, mColon[3]);
      return { time: minutesToTime(h * 60 + m), cleaned: cleaned.replace(mColon[0], ' ') };
    }
  }

  const mWord = cleaned.match(/(?:ساعت|راس|تا\s*ساعت)\s*(\d{1,2}|دوازده|یازده|ده|نه|هشت|هفت|شش|شیش|پنج|چهار|سه|دو|یک)(?:\s*و\s*(نیم|ربع|\d{1,2}))?\s*(صبح|ظهر|بعد از ظهر|بعدازظهر|عصر|شب|غروب)?/);
  if (mWord) {
    let h = wordToNumber(mWord[1]);
    const m = mWord[2] ? wordToNumber(mWord[2]) || 0 : 0;
    if (h !== null && h >= 0 && h <= 23 && m < 60) {
      if (!mWord[3] && h >= 1 && h <= 6) h += 12;
      else h = adjustPeriod(h, mWord[3]);
      return { time: minutesToTime(h * 60 + m), cleaned: cleaned.replace(mWord[0], ' ') };
    }
  }

  if (/(اول صبح|صبح زود)/.test(cleaned)) return { time: '08:00', cleaned: cleaned.replace(/(اول صبح|صبح زود)/g, ' ') };
  if (/ظهر/.test(cleaned)) return { time: '13:00', cleaned: cleaned.replace(/ظهر/g, ' ') };
  if (/(عصر|بعد از ظهر|بعدازظهر)/.test(cleaned)) return { time: '17:00', cleaned: cleaned.replace(/(عصر|بعد از ظهر|بعدازظهر)/g, ' ') };
  if (/(امشب|شب)/.test(cleaned)) return { time: '20:30', cleaned: cleaned.replace(/(امشب|شب)/g, ' ') };

  return { time, cleaned };
}

function cleanTitle(raw) {
  let out = ` ${raw} `;
  const fillers = [
    'برنامه ریزی کن',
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

export function buildStepsForCategory(title, category) {
  const map = {
    work: [
      `فایل یا ابزار مرتبط با «${title}» رو باز کن`,
      '۲ دقیقه فقط روی اولین بخش ساده شروع کن',
      'نسخه قابل قبول رو تموم کن و سریع مرور کن'
    ],
    meeting: [
      `۳ نکته یا سؤال اصلی برای «${title}» یادداشت کن`,
      '۵ دقیقه قبل لینک/صدا رو آماده کن',
      'بعد جلسه اقدام‌های بعدی رو ثبت کن'
    ],
    health: [
      'یک لیوان آب بخور و آماده شو',
      'با ۵ دقیقه شروع سبک ادامه بده',
      'بعد از پایان تیک انجام‌شده بزن'
    ],
    study: [
      'گوشی رو بی‌صدا کن و منبع رو باز کن',
      'روی یک بخش مشخص تمرکز کن',
      'خلاصه ۲ خطی یادداشت کن'
    ]
  };
  const items = map[category] || [
    `تصمیم بگیر نسخه ساده «${title}» چیه`,
    'با کوچک‌ترین قدم ۲ دقیقه‌ای شروع کن',
    'تمومش کن و تیک بزن'
  ];
  return items.map((text) => ({ id: uid('s'), text, done: false }));
}

export function parsePersianUtterance(text, { existingTasks = [], timeZone = 'Asia/Tehran' } = {}) {
  const normalized = String(text || '')
    .replace(/\r?\n+/g, ' | ')
    .replace(/[،؛;]+/g, ' | ')
    .replace(/\s+(?:و\s+بعد|بعدش|بعد\s+از\s+اون|سپس|همینطور|همین‌طور)\s+/g, ' | ')
    .replace(/\s+و\s+(?=(?:امروز|فردا|پس\s*فردا|ساعت|راس|تا\s*ساعت|هر\s+\d|هر\s+نیم))/g, ' | ');

  const segments = normalized
    .split('|')
    .map((s) => s.replace(/^(بعد\s+از\s+اون|بعدش|بعد|سپس|و)\s+/g, '').trim())
    .filter((s) => s.length >= 2);

  const todayISO = getLocalParts(timeZone).date;
  const virtualTasks = [...existingTasks];
  const results = [];
  let prevHour = null;

  for (const seg of segments) {
    const norm = normalizeText(seg);
    const category = detectCategory(norm);
    const priority = detectPriority(norm);
    const { date, matchedSpan } = extractDate(norm, todayISO);
    let working = matchedSpan ? norm.replace(matchedSpan, ' ') : norm;

    const rep = extractRepeatReminder(working);
    working = rep.cleaned;
    const dur = extractDuration(working);
    working = dur.cleaned;
    const tm = extractTime(working);
    working = tm.cleaned;

    let inferredTime = tm.time;
    const hasExplicitPeriod = /(صبح|ظهر|بعد از ظهر|بعدازظهر|عصر|شب|غروب)/.test(norm);
    if (inferredTime && !hasExplicitPeriod && prevHour !== null && prevHour >= 12) {
      const [hh, mm] = inferredTime.split(':').map(Number);
      if (hh < 12 && hh + 12 >= prevHour) {
        inferredTime = minutesToTime((hh + 12) * 60 + mm);
      }
    }

    const title = cleanTitle(working) || cleanTitle(norm) || seg;
    const duration = dur.duration || (category === 'meeting' ? 30 : category === 'health' ? 20 : 30);
    const time = inferredTime || findNextSlot(virtualTasks, date, duration, timeZone);

    const task = {
      id: uid('task'),
      title,
      date,
      time,
      duration,
      priority,
      category,
      repeatEveryMin: rep.repeatEveryMin !== null ? rep.repeatEveryMin : priority === 'high' ? 20 : 0,
      completed: false,
      completedAt: null,
      focusedMinutes: 0,
      notes: 'ثبت‌شده از طریق ربات تلگرام روزبان',
      steps: buildStepsForCategory(title, category)
    };
    results.push(task);
    virtualTasks.push(task);
    prevHour = Number(time.split(':')[0]);
  }

  return results;
}
