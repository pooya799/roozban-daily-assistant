/* =========================================================
   روزبان — Utilities (Persian Digits, Jalali Dates, IDs)
   ========================================================= */

export const CATEGORIES = {
  work: { label: 'کاری', icon: '💼' },
  personal: { label: 'شخصی', icon: '🌿' },
  health: { label: 'سلامتی و ورزش', icon: '🏃' },
  study: { label: 'یادگیری', icon: '📚' },
  shopping: { label: 'خرید', icon: '🛒' },
  finance: { label: 'مالی و اداری', icon: '🧾' },
  home: { label: 'خانه', icon: '🏠' },
  meeting: { label: 'جلسه و تماس', icon: '📞' }
};

export const PRIORITIES = {
  high: { label: 'مهم و فوری', short: 'مهم' },
  medium: { label: 'متوسط', short: 'متوسط' },
  low: { label: 'سبک', short: 'سبک' }
};

export function uid(prefix = 't') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function toFaDigits(input) {
  const map = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
  return String(input).replace(/\d/g, (d) => map[Number(d)]);
}

export function toEnDigits(input) {
  return String(input)
    .replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
}

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function toISODate(date = new Date()) {
  const y = date.getFullYear();
  const m = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  return `${y}-${m}-${d}`;
}

export function parseISODate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(iso, delta) {
  const d = parseISODate(iso);
  d.setDate(d.getDate() + delta);
  return toISODate(d);
}

export function formatJalaliFull(iso) {
  try {
    const d = parseISODate(iso);
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    }).format(d);
  } catch {
    return iso;
  }
}

export function formatJalaliShort(iso) {
  try {
    const d = parseISODate(iso);
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      weekday: 'short',
      day: 'numeric',
      month: 'short'
    }).format(d);
  } catch {
    return iso;
  }
}

export function getJalaliDayName(iso) {
  try {
    const d = parseISODate(iso);
    const map = ['ی', 'د', 'س', 'چ', 'پ', 'ج', 'ش']; // 0=Sun..6=Sat
    return map[d.getDay()] || '';
  } catch {
    return '';
  }
}

export function getJalaliDayNumber(iso) {
  try {
    const d = parseISODate(iso);
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', { day: 'numeric' }).format(d);
  } catch {
    return '';
  }
}

export function getGreeting() {
  const h = new Date().getHours();
  if (h < 5) return 'شب‌بخیر';
  if (h < 12) return 'صبح‌بخیر';
  if (h < 16) return 'ظهر‌بخیر';
  if (h < 19) return 'عصر‌بخیر';
  return 'شب‌بخیر';
}

export function timeToMinutes(hhmm) {
  if (!hhmm || !hhmm.includes(':')) return null;
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

export function minutesToTime(totalMinutes) {
  const wrapped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${pad2(h)}:${pad2(m)}`;
}

export function formatTimeFa(hhmm) {
  if (!hhmm) return 'بدون ساعت';
  return toFaDigits(hhmm);
}

export function formatDurationFa(mins) {
  const n = Number(mins) || 0;
  if (n < 60) return `${toFaDigits(n)} دقیقه`;
  const h = Math.floor(n / 60);
  const m = n % 60;
  if (m === 0) return `${toFaDigits(h)} ساعت`;
  return `${toFaDigits(h)} ساعت و ${toFaDigits(m)} دقیقه`;
}

export function escapeHTML(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function relativeDayLabel(iso) {
  const today = toISODate();
  if (iso === today) return 'امروز';
  if (iso === addDays(today, 1)) return 'فردا';
  if (iso === addDays(today, -1)) return 'دیروز';
  return formatJalaliShort(iso);
}

export function getTaskStartDate(task) {
  const d = parseISODate(task.date);
  const mins = timeToMinutes(task.time);
  if (mins === null) return null;
  d.setHours(Math.floor(mins / 60), mins % 60, 0, 0);
  return d;
}

export function roundUpToSlot(date = new Date(), step = 15) {
  const mins = date.getHours() * 60 + date.getMinutes();
  const rounded = Math.ceil((mins + 5) / step) * step;
  return minutesToTime(Math.min(rounded, 23 * 60 + 45));
}
