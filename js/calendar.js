/* =========================================================
   روزبان — Google Calendar URL Builder & RFC 5545 .ics Exporter
   Exports events WITH VALARM pre-reminders & repeated nudges
   so Android Google Calendar wakes your phone reliably!
   ========================================================= */

import { pad2, timeToMinutes, parseISODate, toISODate } from './utils.js';

function escapeICS(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function formatLocalICSDateTime(dateObj) {
  return (
    `${dateObj.getFullYear()}` +
    `${pad2(dateObj.getMonth() + 1)}` +
    `${pad2(dateObj.getDate())}` +
    `T${pad2(dateObj.getHours())}${pad2(dateObj.getMinutes())}00`
  );
}

function formatUTCStamp(dateObj = new Date()) {
  return (
    `${dateObj.getUTCFullYear()}` +
    `${pad2(dateObj.getUTCMonth() + 1)}` +
    `${pad2(dateObj.getUTCDate())}` +
    `T${pad2(dateObj.getUTCHours())}${pad2(dateObj.getUTCMinutes())}${pad2(dateObj.getUTCSeconds())}Z`
  );
}

function buildDescription(task) {
  const lines = [];
  if (task.notes) lines.push(task.notes);
  if (Array.isArray(task.steps) && task.steps.length) {
    lines.push('', 'قدم‌های اجرایی:');
    task.steps.forEach((s, idx) => {
      lines.push(`${s.done ? '✓' : '○'} ${idx + 1}. ${s.text}`);
    });
  }
  lines.push('', 'ثبت‌شده با دستیار صوتی روزبان');
  return lines.join('\n');
}

export function buildGoogleCalendarUrl(task) {
  const baseDate = parseISODate(task.date || toISODate());
  const startMins = timeToMinutes(task.time) ?? 9 * 60;
  const duration = Number(task.duration) || 30;

  const start = new Date(baseDate);
  start.setHours(Math.floor(startMins / 60), startMins % 60, 0, 0);
  const end = new Date(start.getTime() + duration * 60 * 1000);

  const dates = `${formatLocalICSDateTime(start)}/${formatLocalICSDateTime(end)}`;
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: task.title,
    dates,
    details: buildDescription(task)
  });

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function generateICS(tasks, options = {}) {
  const preReminderMin = Number(options.preReminderMin ?? 10);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Roozban//Persian Daily Assistant PWA//FA',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:برنامه روزانه روزبان'
  ];

  const stamp = formatUTCStamp();

  tasks.forEach((task) => {
    if (!task.date) return;
    const baseDate = parseISODate(task.date);
    const startMins = timeToMinutes(task.time) ?? 9 * 60;
    const duration = Number(task.duration) || 30;

    const start = new Date(baseDate);
    start.setHours(Math.floor(startMins / 60), startMins % 60, 0, 0);
    const end = new Date(start.getTime() + duration * 60 * 1000);

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${task.id}@roozban.app`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`DTSTART:${formatLocalICSDateTime(start)}`);
    lines.push(`DTEND:${formatLocalICSDateTime(end)}`);
    lines.push(`SUMMARY:${escapeICS(task.title)}`);
    lines.push(`DESCRIPTION:${escapeICS(buildDescription(task))}`);
    lines.push(`STATUS:${task.completed ? 'COMPLETED' : 'CONFIRMED'}`);

    // Pre-start alarm
    if (preReminderMin > 0) {
      lines.push(
        'BEGIN:VALARM',
        `TRIGGER:-PT${preReminderMin}M`,
        'ACTION:DISPLAY',
        `DESCRIPTION:${escapeICS(`تا ${preReminderMin} دقیقه دیگر: ${task.title}`)}`,
        'END:VALARM'
      );
    }

    // Start-time alarm
    lines.push(
      'BEGIN:VALARM',
      'TRIGGER:PT0M',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeICS(`زمان شروع: ${task.title}`)}`,
      'END:VALARM'
    );

    // Optional repeated nudge inside the event window
    if (Number(task.repeatEveryMin) > 0) {
      lines.push(
        'BEGIN:VALARM',
        `TRIGGER:PT${Number(task.repeatEveryMin)}M`,
        'ACTION:DISPLAY',
        `DESCRIPTION:${escapeICS(`یادآوری مجدد: ${task.title}`)}`,
        'END:VALARM'
      );
    }

    lines.push('END:VEVENT');
  });

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

export function downloadICS(tasks, filename = 'roozban-schedule.ics', options = {}) {
  const content = generateICS(tasks, options);
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
