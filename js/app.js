/* =========================================================
   روزبان (Roozban) — Main Application Controller
   ========================================================= */

import {
  CATEGORIES,
  PRIORITIES,
  uid,
  toFaDigits,
  toISODate,
  addDays,
  formatJalaliFull,
  getJalaliDayName,
  getJalaliDayNumber,
  getGreeting,
  timeToMinutes,
  formatTimeFa,
  formatDurationFa,
  escapeHTML,
  relativeDayLabel
} from './utils.js';

import {
  loadState,
  saveState,
  sortTasksByTime,
  buildSampleTasks,
  findNextOpenSlot
} from './storage.js';

import { parsePersianUtterance } from './parser.js';
import {
  generateOfflineSteps,
  generateStepsWithOptionalAI,
  getCoachAdvice,
  askCoachQuestion
} from './coach.js';
import { buildGoogleCalendarUrl, downloadICS } from './calendar.js';
import {
  hasValidGCalToken,
  connectGoogleCalendar,
  disconnectGoogleCalendar,
  syncTaskToGCal,
  removeTaskFromGCal,
  importEventsFromGCal
} from './gcal-sync.js';
import {
  getNotificationPermission,
  requestNotificationPermission,
  dispatchNotification,
  checkDueReminders,
  playChime
} from './notifications.js';
import {
  isPushSupported,
  getActivePushSubscription,
  subscribeWebPush,
  unsubscribeWebPush,
  syncTasksToServer,
  pullTasksFromServer,
  triggerServerTestPush
} from './push.js';
import { VoiceController, speakPersian } from './voice.js';
import { FocusTimer } from './focus.js';

/* ---------- App State ---------- */
let state = loadState();
let selectedDate = toISODate();
let activeFilter = 'all';
let activeView = 'Today';
let pendingParsedTasks = [];
let activeCoachTaskId = null;
let selectedFocusTaskId = null;
let voiceTarget = 'quick'; // 'quick' | 'review'
let deferredInstallPrompt = null;
let bannerTimeout = null;
let toastTimeout = null;

/* ---------- Helpers ---------- */
const $ = (id) => document.getElementById(id);

function showToast(msg, duration = 2800) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => el.classList.remove('show'), duration);
}

function openSheet(id) {
  $(id)?.classList.add('open');
}

function closeSheet(id) {
  $(id)?.classList.remove('open');
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme === 'dark' ? 'dark' : 'light');
  state.settings.theme = theme === 'dark' ? 'dark' : 'light';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#171512' : '#1D6A5F');
  saveState(state);
}

function getTaskById(id) {
  return state.tasks.find((t) => t.id === id) || null;
}

/* ---------- Reminder Banner ---------- */
function showReminderBanner({ title, body, taskId, kind }) {
  $('bannerTitle').textContent = title;
  $('bannerDesc').textContent = body;
  const actionsEl = $('bannerActions');
  actionsEl.innerHTML = '';

  if (taskId) {
    const btnDone = document.createElement('button');
    btnDone.className = 'btn-primary btn-sm';
    btnDone.textContent = 'انجام شد ✓';
    btnDone.onclick = () => {
      toggleTaskComplete(taskId, true);
      hideReminderBanner();
    };

    const btnSnooze = document.createElement('button');
    btnSnooze.className = 'btn-secondary btn-sm';
    btnSnooze.textContent = '۱۰ دقیقه تعویق';
    btnSnooze.onclick = () => {
      state.snoozes[taskId] = Date.now() + 10 * 60 * 1000;
      persistAndSync();
      showToast('یادآوری ۱۰ دقیقه به تعویق افتاد.');
      hideReminderBanner();
    };

    const btnFocus = document.createElement('button');
    btnFocus.className = 'btn-accent btn-sm';
    btnFocus.textContent = 'شروع تمرکز';
    btnFocus.onclick = () => {
      startFocusForTask(taskId);
      hideReminderBanner();
    };

    actionsEl.append(btnDone, btnSnooze, btnFocus);
  } else if (kind === 'review') {
    const btnRev = document.createElement('button');
    btnRev.className = 'btn-primary btn-sm';
    btnRev.textContent = 'رفتن به مرور روز';
    btnRev.onclick = () => {
      switchView('Review');
      hideReminderBanner();
    };
    actionsEl.append(btnRev);
  } else if (kind === 'morning') {
    const btnVoice = document.createElement('button');
    btnVoice.className = 'btn-primary btn-sm';
    btnVoice.textContent = 'ثبت صوتی امروز';
    btnVoice.onclick = () => {
      switchView('Today');
      triggerVoiceCapture('quick');
      hideReminderBanner();
    };
    actionsEl.append(btnVoice);
  }

  $('reminderBanner').classList.add('show');
  clearTimeout(bannerTimeout);
  bannerTimeout = setTimeout(hideReminderBanner, 18000);
}

function hideReminderBanner() {
  $('reminderBanner').classList.remove('show');
}

/* ---------- Navigation ---------- */
function switchView(viewName) {
  activeView = viewName;
  document.querySelectorAll('.view-panel').forEach((p) => p.classList.remove('active'));
  $(`view${viewName}`)?.classList.add('active');

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });

  // Hide floating voice button on Focus/Settings for cleaner UX
  $('fabVoice').style.display = viewName === 'Today' ? 'inline-flex' : 'none';

  if (viewName === 'Focus') renderFocusView();
  if (viewName === 'Review') renderReviewView();
  if (viewName === 'Settings') renderSettingsView();
  if (viewName === 'Today') renderTodayView();
}

/* ---------- Voice Controller ---------- */
const voice = new VoiceController({
  lang: state.settings.voiceLang || 'fa-IR',
  onStart() {
    $('btnVoiceInline').classList.add('listening');
    $('fabVoice').classList.add('listening');
    $('listeningStrip').classList.add('active');
    $('listeningText').textContent =
      voiceTarget === 'review' ? 'دارم گوش می‌دم… یادداشت پایان روزت رو بگو' : 'دارم گوش می‌دم… کارهای امروزت رو بگو';
  },
  onResult({ combined }) {
    if (voiceTarget === 'review') {
      $('reviewNote').value = combined;
    } else {
      $('quickTaskInput').value = combined;
    }
    $('listeningText').textContent = combined || 'دارم گوش می‌دم…';
  },
  onError(msg) {
    $('btnVoiceInline').classList.remove('listening');
    $('fabVoice').classList.remove('listening');
    $('listeningStrip').classList.remove('active');
    showToast(msg, 3600);
  },
  onEnd(finalText) {
    $('btnVoiceInline').classList.remove('listening');
    $('fabVoice').classList.remove('listening');
    $('listeningStrip').classList.remove('active');
    const text = (voiceTarget === 'review' ? $('reviewNote').value : $('quickTaskInput').value || finalText).trim();
    if (voiceTarget === 'quick' && text.length >= 3) {
      handleParseAndPreview(text);
    } else if (voiceTarget === 'review' && text.length >= 2) {
      saveCurrentReview();
    }
  }
});

function triggerVoiceCapture(target = 'quick') {
  voiceTarget = target;
  voice.setLang(state.settings.voiceLang || 'fa-IR');
  voice.toggle();
}

/* ---------- Parse & Preview Sheet ---------- */
function handleParseAndPreview(rawText) {
  const text = String(rawText || '').trim();
  if (!text) {
    showToast('اول یه کار بگو یا بنویس.');
    return;
  }
  pendingParsedTasks = parsePersianUtterance(text, {
    existingTasks: state.tasks,
    defaultDate: selectedDate,
    defaultRepeatMin: Number(state.settings.defaultRepeatMin) || 0
  });

  if (!pendingParsedTasks.length) {
    showToast('متوجه نشدم؛ مثلاً بگو «ساعت ۱۰ صبح جلسه با علی».');
    return;
  }

  const list = $('parsedPreviewList');
  list.innerHTML = pendingParsedTasks
    .map((item) => {
      const cat = CATEGORIES[item.category] || CATEGORIES.personal;
      const prio = PRIORITIES[item.priority] || PRIORITIES.medium;
      return `
        <div class="parsed-item">
          <div class="parsed-item-title">${cat.icon} ${escapeHTML(item.title)}</div>
          <div class="parsed-badges">
            <span class="task-time-badge tabular">${relativeDayLabel(item.date)} • ${formatTimeFa(item.time)}${item.timeWasInferred ? ' (پیشنهادی)' : ''}</span>
            <span class="task-tag">${formatDurationFa(item.duration)}</span>
            <span class="task-tag ${item.priority === 'high' ? 'priority-high' : ''}">${prio.short}</span>
            ${item.repeatEveryMin > 0 ? `<span class="task-tag repeat-tag">هر ${toFaDigits(item.repeatEveryMin)} دقیقه یادآوری</span>` : ''}
          </div>
        </div>
      `;
    })
    .join('');

  $('sheetParseTitle').textContent =
    pendingParsedTasks.length > 1
      ? `${toFaDigits(pendingParsedTasks.length)} کار در برنامه چیده شد`
      : 'برنامه پیشنهادی روزبان';

  const gcalConnected = hasValidGCalToken(state.settings);
  const hint = $('parseGcalHint');
  const openBtn = $('btnConfirmAndOpenGcal');
  if (hint) {
    hint.innerHTML = gcalConnected && state.settings.gcalAutoSync !== false
      ? '<strong>متصل به Google Calendar ✓</strong> این کارها خودکار با آلارم واقعی اندروید در تقویمت ثبت می‌شن.'
      : 'اگر ساعت یا جزئیاتش نیاز به تغییر داره، بعد از تأیید روی هر کار بزن و ویرایشش کن. برای آلارم واقعی اندروید می‌تونی از دکمه <strong>+ تقویم گوگل</strong> استفاده کنی.';
  }
  if (openBtn) {
    openBtn.style.display = !gcalConnected && pendingParsedTasks.length === 1 ? 'inline-flex' : 'none';
  }

  openSheet('sheetParse');
}

async function syncOneToGCalIfConnected(task, { silent = true } = {}) {
  if (!task || state.settings.gcalAutoSync === false) return false;
  if (!hasValidGCalToken(state.settings)) return false;
  try {
    await syncTaskToGCal(task, state.settings);
    saveState(state);
    renderTodayView();
    if (!silent) showToast('در Google Calendar با آلارم واقعی ثبت شد ✓');
    return true;
  } catch (err) {
    if (err.code === 'AUTH_EXPIRED') {
      state.settings.gcalAccessToken = '';
      state.settings.gcalTokenExpiresAt = 0;
      saveState(state);
      if (activeView === 'Settings') refreshGCalStatusUI();
      showToast('اتصال Google Calendar منقضی شده؛ از تب تنظیمات تمدید کن.', 4000);
    } else if (!silent) {
      showToast(err.message || 'خطا در ثبت روی تقویم گوگل', 3600);
    }
    return false;
  }
}

function confirmParsedTasks(openFirstInGcal = false) {
  if (!pendingParsedTasks.length) return;
  let firstDate = selectedDate;
  const createdTasks = [];
  pendingParsedTasks.forEach((p, idx) => {
    const newTask = {
      id: uid('task'),
      title: p.title,
      date: p.date,
      time: p.time,
      duration: p.duration,
      priority: p.priority,
      category: p.category,
      repeatEveryMin: p.repeatEveryMin || 0,
      completed: false,
      completedAt: null,
      focusedMinutes: 0,
      notes: '',
      steps: generateOfflineSteps(p)
    };
    if (idx === 0) firstDate = newTask.date;
    state.tasks.push(newTask);
    createdTasks.push(newTask);
  });

  persistAndSync();
  $('quickTaskInput').value = '';
  selectedDate = firstDate;
  closeSheet('sheetParse');
  renderTodayView();

  if (hasValidGCalToken(state.settings) && state.settings.gcalAutoSync !== false) {
    Promise.all(createdTasks.map((t) => syncOneToGCalIfConnected(t, { silent: true }))).then((res) => {
      const okCount = res.filter(Boolean).length;
      if (okCount > 0) {
        showToast(`${toFaDigits(okCount)} کار با آلارم واقعی در تقویم گوگل ثبت شد ✓`);
      }
    });
  } else if (openFirstInGcal && createdTasks[0]) {
    window.open(buildGoogleCalendarUrl(createdTasks[0]), '_blank', 'noopener,noreferrer');
  }

  showToast(
    createdTasks.length > 1
      ? `${toFaDigits(createdTasks.length)} کار با موفقیت برنامه‌ریزی شد!`
      : 'کار ثبت شد و یادآوری فعال است!'
  );
  pendingParsedTasks = [];
}

/* ---------- Today View Rendering ---------- */
function renderHeader() {
  $('headerDate').textContent = formatJalaliFull(selectedDate);
  const name = state.settings.userName ? ` ${state.settings.userName}` : '';
  $('greetingText').textContent = `${getGreeting()}${name}!`;
}

function renderDateStrip() {
  const today = toISODate();
  const strip = $('dateStrip');
  const days = [];
  for (let i = -1; i <= 5; i++) {
    days.push(addDays(today, i));
  }

  strip.innerHTML = days
    .map((iso) => {
      const hasTasks = state.tasks.some((t) => t.date === iso && !t.completed);
      const isActive = iso === selectedDate;
      return `
        <button class="date-pill ${isActive ? 'active' : ''} ${hasTasks ? 'has-tasks' : ''}" data-date="${iso}" role="tab" aria-selected="${isActive}">
          <span class="dp-day">${getJalaliDayName(iso)}</span>
          <span class="dp-num tabular">${getJalaliDayNumber(iso)}</span>
          <span class="dp-dot"></span>
        </button>
      `;
    })
    .join('');

  strip.querySelectorAll('.date-pill').forEach((btn) => {
    btn.onclick = () => {
      selectedDate = btn.dataset.date;
      renderTodayView();
    };
  });
}

function renderTodayView() {
  renderHeader();
  renderDateStrip();

  const dayTasks = state.tasks.filter((t) => t.date === selectedDate);
  const total = dayTasks.length;
  const doneCount = dayTasks.filter((t) => t.completed).length;
  const pct = total ? Math.round((doneCount / total) * 100) : 0;
  const focusedMin = dayTasks.reduce((sum, t) => sum + (Number(t.focusedMinutes) || 0), 0);
  const repeatingCount = dayTasks.filter((t) => !t.completed && Number(t.repeatEveryMin) > 0).length;

  // Progress Ring (circumference 2 * pi * 26 = 163.36)
  const circumference = 163.36;
  $('todayRingValue').style.strokeDashoffset = String(circumference * (1 - pct / 100));
  $('todayRingLabel').innerHTML = `${toFaDigits(pct)}٪<span>انجام</span>`;

  $('statDone').textContent = `${toFaDigits(doneCount)} / ${toFaDigits(total)}`;
  $('statFocused').textContent = `${toFaDigits(focusedMin)} د`;
  $('statReminders').textContent = toFaDigits(repeatingCount);

  // Next upcoming task message
  const sortedAll = sortTasksByTime(dayTasks);
  const nextPending = sortedAll.find((t) => !t.completed);
  const nextLine = $('nextUpLine');
  if (!total) {
    nextLine.textContent = 'هنوز کاری برای این روز ثبت نشده؛ با صدا شروع کن!';
  } else if (!nextPending) {
    nextLine.innerHTML = 'همه کارهای این روز تموم شد! <strong>آفرین</strong>';
  } else {
    nextLine.innerHTML = `کار بعدی: <strong>${escapeHTML(nextPending.title)}</strong> (${formatTimeFa(nextPending.time)})`;
  }

  $('scheduleHeading').textContent = `برنامه ${relativeDayLabel(selectedDate)}`;

  // Apply filter
  let filtered = sortedAll;
  if (activeFilter === 'pending') filtered = sortedAll.filter((t) => !t.completed);
  else if (activeFilter === 'high') filtered = sortedAll.filter((t) => t.priority === 'high');
  else if (activeFilter === 'repeating') filtered = sortedAll.filter((t) => Number(t.repeatEveryMin) > 0);
  else if (activeFilter === 'done') filtered = sortedAll.filter((t) => t.completed);

  $('scheduleCount').textContent = toFaDigits(filtered.length);

  const list = $('taskList');
  if (!filtered.length) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/></svg>
        </div>
        <div class="empty-title">${total ? 'موردی با این فیلتر پیدا نشد' : 'برنامه این روز هنوز خالیه'}</div>
        <div class="empty-desc">دکمه میکروفون پایین صفحه رو بزن و خیلی راحت کارهایی که می‌خوای انجام بدی رو بگو.</div>
      </div>
    `;
    return;
  }

  const now = new Date();
  const isToday = selectedDate === toISODate(now);
  const nowMins = now.getHours() * 60 + now.getMinutes();

  list.innerHTML = filtered
    .map((task) => {
      const cat = CATEGORIES[task.category] || CATEGORIES.personal;
      const tMins = timeToMinutes(task.time);
      const isOverdue = isToday && !task.completed && tMins !== null && tMins + (Number(task.duration) || 30) < nowMins;
      const isCurrent = isToday && !task.completed && tMins !== null && nowMins >= tMins && nowMins <= tMins + (Number(task.duration) || 30);
      const steps = Array.isArray(task.steps) ? task.steps : [];
      const stepsDone = steps.filter((s) => s.done).length;
      const stepPct = steps.length ? Math.round((stepsDone / steps.length) * 100) : 0;

      return `
        <article class="task-card ${task.completed ? 'is-done' : ''} ${isOverdue ? 'is-overdue' : ''} ${isCurrent ? 'is-current' : ''}" data-id="${task.id}">
          <div class="task-main-row">
            <button class="check-btn" data-action="toggle" aria-label="علامت انجام">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
            </button>
            <div class="task-body" data-action="coach">
              <div class="task-meta-top">
                <span class="task-time-badge tabular">${formatTimeFa(task.time)}${isOverdue ? ' • عقب‌افتاده' : isCurrent ? ' • الان' : ''}</span>
                <span class="task-tag">${cat.icon} ${cat.label}</span>
                ${task.priority === 'high' ? '<span class="task-tag priority-high">مهم</span>' : ''}
                ${Number(task.repeatEveryMin) > 0 ? `<span class="task-tag repeat-tag">هر ${toFaDigits(task.repeatEveryMin)} د</span>` : ''}
                ${task.gcalEventId ? '<span class="task-tag gcal-tag">📅 در تقویم</span>' : ''}
              </div>
              <div class="task-title">${escapeHTML(task.title)}</div>
              <div class="task-subinfo">
                <span class="tabular">⏱ ${formatDurationFa(task.duration)}</span>
                ${
                  steps.length
                    ? `<span class="steps-progress"><span class="mini-bar"><i style="width:${stepPct}%"></i></span><span class="tabular">${toFaDigits(stepsDone)}/${toFaDigits(steps.length)} قدم</span></span>`
                    : ''
                }
                ${task.focusedMinutes > 0 ? `<span class="tabular">🎯 ${toFaDigits(task.focusedMinutes)} د تمرکز</span>` : ''}
              </div>
            </div>
          </div>

          <div class="task-actions-row">
            <div class="task-action-group">
              <button class="chip-action" data-action="coach">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
                قدم‌ها و کمک
              </button>
              <button class="chip-action accent" data-action="focus">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"/></svg>
                تمرکز
              </button>
            </div>
            <div class="task-action-group">
              <a class="chip-action" href="${buildGoogleCalendarUrl(task)}" target="_blank" rel="noopener noreferrer" title="افزودن به تقویم گوگل" style="text-decoration:none;">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                تقویم
              </a>
              <button class="chip-action" data-action="edit" title="ویرایش">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
              </button>
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  list.querySelectorAll('.task-card').forEach((card) => {
    const id = card.dataset.id;
    card.querySelectorAll('[data-action]').forEach((el) => {
      el.onclick = (e) => {
        e.stopPropagation();
        const act = el.dataset.action;
        if (act === 'toggle') toggleTaskComplete(id);
        if (act === 'coach') openCoachSheet(id);
        if (act === 'focus') startFocusForTask(id);
        if (act === 'edit') openTaskFormSheet(id);
      };
    });
  });
}

function toggleTaskComplete(id, forceState = null) {
  const task = getTaskById(id);
  if (!task) return;
  task.completed = forceState !== null ? forceState : !task.completed;
  task.completedAt = task.completed ? Date.now() : null;
  if (task.completed) {
    delete state.snoozes[id];
    if (state.settings.soundEnabled) playChime('complete');
    showToast('آفرین! یک قدم جلوتر رفتی ✓');
  }
  persistAndSync();
  syncOneToGCalIfConnected(task, { silent: true });
  renderTodayView();
  if (activeView === 'Focus') renderFocusView();
  if (activeView === 'Review') renderReviewView();
}

/* ---------- Task Form Sheet ---------- */
function openTaskFormSheet(taskId = null) {
  const form = $('taskForm');
  form.reset();
  if (taskId) {
    const t = getTaskById(taskId);
    if (!t) return;
    $('sheetTaskFormTitle').textContent = 'ویرایش کار';
    $('tfId').value = t.id;
    $('tfTitle').value = t.title;
    $('tfDate').value = t.date;
    $('tfTime').value = t.time || '';
    $('tfDuration').value = t.duration || 30;
    $('tfRepeat').value = t.repeatEveryMin || 0;
    $('tfPriority').value = t.priority || 'medium';
    $('tfCategory').value = t.category || 'work';
    $('tfNotes').value = t.notes || '';
    $('btnDeleteTask').style.display = 'inline-flex';
  } else {
    $('sheetTaskFormTitle').textContent = 'افزودن کار جدید';
    $('tfId').value = '';
    $('tfDate').value = selectedDate;
    $('tfTime').value = findNextOpenSlot(state.tasks, selectedDate, 30);
    $('tfDuration').value = 30;
    $('tfRepeat').value = Number(state.settings.defaultRepeatMin) || 0;
    $('tfPriority').value = 'medium';
    $('tfCategory').value = 'work';
    $('tfNotes').value = '';
    $('btnDeleteTask').style.display = 'none';
  }
  openSheet('sheetTaskForm');
}

function handleSaveTaskForm(e) {
  e.preventDefault();
  const id = $('tfId').value;
  const payload = {
    title: $('tfTitle').value.trim(),
    date: $('tfDate').value || selectedDate,
    time: $('tfTime').value || findNextOpenSlot(state.tasks, selectedDate, 30),
    duration: Math.max(5, Number($('tfDuration').value) || 30),
    repeatEveryMin: Math.max(0, Number($('tfRepeat').value) || 0),
    priority: $('tfPriority').value,
    category: $('tfCategory').value,
    notes: $('tfNotes').value.trim()
  };

  if (!payload.title) return;

  let savedTask = null;
  if (id) {
    const existing = getTaskById(id);
    if (existing) {
      Object.assign(existing, payload);
      savedTask = existing;
    }
    showToast('تغییرات ذخیره شد.');
  } else {
    savedTask = {
      id: uid('task'),
      ...payload,
      completed: false,
      completedAt: null,
      focusedMinutes: 0,
      steps: generateOfflineSteps(payload)
    };
    state.tasks.push(savedTask);
    selectedDate = payload.date;
    showToast('کار جدید به برنامه اضافه شد!');
  }

  persistAndSync();
  if (savedTask) syncOneToGCalIfConnected(savedTask, { silent: false });
  closeSheet('sheetTaskForm');
  renderTodayView();
}

/* ---------- Coach & Steps Sheet ---------- */
function openCoachSheet(taskId) {
  const task = getTaskById(taskId);
  if (!task) return;
  activeCoachTaskId = taskId;

  $('coachTaskTitle').textContent = task.title;
  const cat = CATEGORIES[task.category] || CATEGORIES.personal;
  $('coachTaskMeta').textContent = `${cat.icon} ${cat.label} • ${relativeDayLabel(task.date)} ساعت ${formatTimeFa(task.time)} • ${formatDurationFa(task.duration)}`;
  $('btnCoachGCal').href = buildGoogleCalendarUrl(task);

  renderCoachSteps();
  const openStep = (task.steps || []).find((s) => !s.done);
  $('coachAdviceText').textContent = openStep
    ? `قدم بعدی پیشنهادی: «${openStep.text}». اگر سخته شروع کنی، روی یکی از دکمه‌های بالا بزن.`
    : 'همه قدم‌ها تموم شده یا هنوز قدمی ثبت نشده. روی «شکستن خودکار» بزن تا برات بسازم!';
  $('coachAdviceActionWrap').innerHTML = '';

  openSheet('sheetCoach');
}

function renderCoachSteps() {
  const task = getTaskById(activeCoachTaskId);
  const el = $('coachStepsList');
  if (!task) return;
  const steps = Array.isArray(task.steps) ? task.steps : [];

  if (!steps.length) {
    el.innerHTML = `<div style="font-size:0.82rem;color:var(--text-muted);text-align:center;padding:8px;">هنوز قدمی ثبت نشده. «شکستن خودکار» رو بزن!</div>`;
    return;
  }

  el.innerHTML = steps
    .map(
      (s) => `
      <div class="step-item ${s.done ? 'done' : ''}" data-step-id="${s.id}">
        <button class="step-check" data-step-act="toggle" aria-label="انجام قدم">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
        </button>
        <span class="step-text">${escapeHTML(s.text)}</span>
        <button class="step-del" data-step-act="del" aria-label="حذف قدم">✕</button>
      </div>
    `
    )
    .join('');

  el.querySelectorAll('.step-item').forEach((row) => {
    const sid = row.dataset.stepId;
    row.querySelector('[data-step-act="toggle"]').onclick = () => {
      const st = task.steps.find((x) => x.id === sid);
      if (st) st.done = !st.done;
      persistAndSync();
      renderCoachSteps();
      renderTodayView();
      if (activeView === 'Focus') renderFocusView();
    };
    row.querySelector('[data-step-act="del"]').onclick = () => {
      task.steps = task.steps.filter((x) => x.id !== sid);
      persistAndSync();
      renderCoachSteps();
      renderTodayView();
    };
  });
}

async function handleAutoBreakdown(taskId) {
  const task = getTaskById(taskId);
  if (!task) return;
  showToast('در حال خرد کردن کار به قدم‌های کوچک…');
  const { steps, source } = await generateStepsWithOptionalAI(task, state.settings);
  task.steps = steps;
  persistAndSync();
  renderCoachSteps();
  renderTodayView();
  if (activeView === 'Focus') renderFocusView();
  showToast(source === 'ai' ? 'قدم‌ها با هوش مصنوعی ساخته شد!' : 'قدم‌های اجرایی آماده شد!');
}

function showCoachAdvice(blocker) {
  const task = getTaskById(activeCoachTaskId);
  if (!task) return;
  const advice = getCoachAdvice(blocker, task, state.tasks);
  $('coachAdviceBox').querySelector('strong').textContent = advice.heading;
  $('coachAdviceText').textContent = advice.message;

  const wrap = $('coachAdviceActionWrap');
  wrap.innerHTML = '';
  const btn = document.createElement('button');
  btn.className = 'btn-primary btn-sm';
  btn.textContent = advice.actionLabel;
  btn.onclick = () => {
    if (advice.actionType === 'focus-short') {
      closeSheet('sheetCoach');
      startFocusForTask(task.id, 15, 'short');
    } else if (advice.actionType === 'focus-now') {
      closeSheet('sheetCoach');
      startFocusForTask(task.id, 25, 'focus');
    } else if (advice.actionType === 'reschedule' && advice.newTime) {
      task.time = advice.newTime;
      persistAndSync();
      renderTodayView();
      closeSheet('sheetCoach');
      showToast(`ساعت کار به ${formatTimeFa(advice.newTime)} منتقل شد.`);
    } else if (advice.actionType === 'breakdown') {
      handleAutoBreakdown(task.id);
    }
  };
  wrap.appendChild(btn);

  if (state.settings.ttsEnabled) {
    speakPersian(`${advice.heading}. ${advice.message}`, state.settings.voiceLang);
  }
}

/* ---------- Focus Timer View ---------- */
const focusTimer = new FocusTimer({
  onTick({ mode, running, remainingSec, progress }) {
    const mins = Math.floor(remainingSec / 60);
    const secs = remainingSec % 60;
    $('timerDigits').textContent = `${toFaDigits(String(mins).padStart(2, '0'))}:${toFaDigits(String(secs).padStart(2, '0'))}`;
    const circ = 640.88; // 2 * pi * 102
    $('timerProgressCircle').style.strokeDashoffset = String(circ * (1 - progress));
    $('timerRingBox').classList.toggle('is-break', mode === 'break');
    $('timerStateText').textContent = running
      ? mode === 'break'
        ? 'زمان استراحت و تنفس'
        : 'در حال تمرکز عمیق…'
      : 'آماده برای شروع';

    const toggleBtn = $('btnTimerToggle');
    toggleBtn.querySelector('span').textContent = running ? 'توقف موقت' : 'شروع تمرکز';
    toggleBtn.querySelector('svg').innerHTML = running
      ? '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>'
      : '<polygon points="6 4 20 12 6 20 6 4"/>';
  },
  onComplete({ mode, loggedMinutes }) {
    if (mode !== 'break' && selectedFocusTaskId) {
      const task = getTaskById(selectedFocusTaskId);
      if (task) {
        task.focusedMinutes = (Number(task.focusedMinutes) || 0) + loggedMinutes;
        persistAndSync();
      }
    }
    dispatchNotification({
      title: mode === 'break' ? 'استراحت تموم شد!' : 'نشست تمرکز تموم شد!',
      body:
        mode === 'break'
          ? 'آماده‌ای برگردیم سراغ کار بعدی؟'
          : `دمت گرم! ${toFaDigits(loggedMinutes)} دقیقه تمرکز ثبت شد. یه استراحت ۵ دقیقه‌ای بگیر.`,
      taskId: selectedFocusTaskId,
      kind: 'focus',
      settings: state.settings,
      onBanner: showReminderBanner
    });
    renderFocusView();
  }
});

function startFocusForTask(taskId, minutes = null, mode = 'focus') {
  selectedFocusTaskId = taskId;
  switchView('Focus');
  if (minutes) {
    focusTimer.setMode(mode, minutes);
    document.querySelectorAll('.focus-mode-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === mode);
    });
  }
  focusTimer.start();
}

function renderFocusView() {
  const select = $('focusTaskSelect');
  const candidates = sortTasksByTime(state.tasks.filter((t) => !t.completed));
  if (!candidates.length) {
    select.innerHTML = `<option value="">کاری برای تمرکز باقی نمونده 🎉</option>`;
    $('focusStepsList').innerHTML = '';
    $('focusTaskCoachBox').style.display = 'none';
    return;
  }

  if (!selectedFocusTaskId || !candidates.some((t) => t.id === selectedFocusTaskId)) {
    selectedFocusTaskId = candidates[0].id;
  }

  select.innerHTML = candidates
    .map(
      (t) =>
        `<option value="${t.id}" ${t.id === selectedFocusTaskId ? 'selected' : ''}>${escapeHTML(t.title)} (${formatTimeFa(t.time)})</option>`
    )
    .join('');

  const task = getTaskById(selectedFocusTaskId);
  const stepsEl = $('focusStepsList');
  const coachBox = $('focusTaskCoachBox');

  if (task) {
    const openStep = (task.steps || []).find((s) => !s.done);
    if (openStep) {
      coachBox.style.display = 'block';
      coachBox.innerHTML = `<strong>تمرکز الان روی:</strong>${escapeHTML(openStep.text)}`;
    } else {
      coachBox.style.display = 'none';
    }

    const steps = task.steps || [];
    stepsEl.innerHTML = steps.length
      ? steps
          .map(
            (s) => `
          <div class="step-item ${s.done ? 'done' : ''}" data-sid="${s.id}">
            <button class="step-check" aria-label="انجام قدم">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
            </button>
            <span class="step-text">${escapeHTML(s.text)}</span>
          </div>`
          )
          .join('')
      : `<div style="font-size:0.82rem;color:var(--text-muted);">هنوز قدمی ثبت نشده؛ روی «شکستن خودکار» بزن.</div>`;

    stepsEl.querySelectorAll('.step-item').forEach((row) => {
      row.querySelector('.step-check').onclick = () => {
        const st = task.steps.find((x) => x.id === row.dataset.sid);
        if (st) st.done = !st.done;
        persistAndSync();
        renderFocusView();
        renderTodayView();
      };
    });
  }
}

/* ---------- End-of-Day Review View ---------- */
function renderReviewView() {
  const today = toISODate();
  const todayTasks = state.tasks.filter((t) => t.date === today);
  const doneToday = todayTasks.filter((t) => t.completed).length;
  const rate = todayTasks.length ? Math.round((doneToday / todayTasks.length) * 100) : 0;
  const focusSum = todayTasks.reduce((sum, t) => sum + (Number(t.focusedMinutes) || 0), 0);
  const pendingToday = todayTasks.filter((t) => !t.completed);

  $('kpiRate').textContent = `${toFaDigits(rate)}٪`;
  $('kpiStreak').textContent = `${toFaDigits(state.meta.streak || 0)} روز`;
  $('kpiFocusTotal').textContent = `${toFaDigits(focusSum)} دقیقه`;
  $('kpiCarryCount').textContent = `${toFaDigits(pendingToday.length)} کار`;

  // 7-day completion chart
  const chart = $('weekChart');
  const bars = [];
  for (let i = 6; i >= 0; i--) {
    const iso = addDays(today, -i);
    const list = state.tasks.filter((t) => t.date === iso);
    const pct = list.length ? Math.round((list.filter((t) => t.completed).length / list.length) * 100) : i === 0 ? rate : 0;
    bars.push({ iso, pct, isToday: i === 0 });
  }
  chart.innerHTML = bars
    .map(
      (b) => `
      <div class="chart-col">
        <div class="chart-bar-wrap">
          <div class="chart-bar ${b.isToday ? 'today' : ''}" style="height:${Math.max(b.pct, 4)}%"></div>
        </div>
        <span class="chart-day">${getJalaliDayName(b.iso)}</span>
      </div>`
    )
    .join('');

  // Carry-over unfinished list
  const carryEl = $('carryoverList');
  if (!pendingToday.length) {
    carryEl.innerHTML = `<div style="font-size:0.84rem;color:var(--success);font-weight:700;text-align:center;padding:8px;">دمت گرم! همه کارهای امروزت انجام شده 🎉</div>`;
    $('btnCarryAllTomorrow').style.display = 'none';
  } else {
    $('btnCarryAllTomorrow').style.display = 'inline-flex';
    carryEl.innerHTML = pendingToday
      .map(
        (t) => `
        <div class="carryover-item">
          <div class="carryover-item-info">
            <div class="carryover-item-title">${escapeHTML(t.title)}</div>
            <div class="carryover-item-time tabular">ساعت ${formatTimeFa(t.time)} • ${formatDurationFa(t.duration)}</div>
          </div>
          <button class="btn-secondary btn-sm" data-carry-id="${t.id}">انتقال به فردا</button>
        </div>`
      )
      .join('');

    carryEl.querySelectorAll('[data-carry-id]').forEach((btn) => {
      btn.onclick = () => moveTaskToTomorrow(btn.dataset.carryId);
    });
  }

  // Review note & mood
  const rev = state.reviews[today] || { mood: '', note: '' };
  $('reviewNote').value = rev.note || '';
  document.querySelectorAll('.mood-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.mood === rev.mood);
  });
}

function moveTaskToTomorrow(taskId) {
  const t = getTaskById(taskId);
  if (!t) return;
  const tomorrow = addDays(toISODate(), 1);
  t.date = tomorrow;
  t.time = findNextOpenSlot(state.tasks, tomorrow, Number(t.duration) || 30);
  persistAndSync();
  syncOneToGCalIfConnected(t, { silent: true });
  renderReviewView();
  renderTodayView();
  showToast(`«${t.title}» به فردا ساعت ${formatTimeFa(t.time)} منتقل شد.`);
}

function saveCurrentReview() {
  const today = toISODate();
  const activeMoodBtn = document.querySelector('.mood-btn.active');
  state.reviews[today] = {
    mood: activeMoodBtn ? activeMoodBtn.dataset.mood : '',
    note: $('reviewNote').value.trim(),
    updatedAt: Date.now()
  };
  persistAndSync();
  showToast('مرور پایان روز ذخیره شد ✨');
}

function refreshGCalStatusUI() {
  const pill = $('gcalStatusPill');
  const btnConn = $('btnConnectGcal');
  const btnDisc = $('btnDisconnectGcal');
  const originEl = $('gcalOriginText');
  if (originEl && location.origin && location.origin.startsWith('http')) {
    originEl.textContent = location.origin;
  }
  if (!pill || !btnConn) return;

  const valid = hasValidGCalToken(state.settings);
  if (valid) {
    pill.textContent = 'متصل و فعال ✓';
    pill.className = 'status-pill ok';
    btnConn.textContent = 'تمدید اتصال تقویم';
    if (btnDisc) btnDisc.style.display = 'inline-flex';
  } else if (state.settings.gcalClientId) {
    pill.textContent = 'نیاز به اتصال / تمدید';
    pill.className = 'status-pill warn';
    btnConn.textContent = 'اتصال به Google Calendar';
    if (btnDisc) btnDisc.style.display = 'none';
  } else {
    pill.textContent = 'متصل نشده';
    pill.className = 'status-pill warn';
    btnConn.textContent = 'اتصال به Google Calendar';
    if (btnDisc) btnDisc.style.display = 'none';
  }
}

let autoSyncTimer = null;
function scheduleAutoSync() {
  if (!state.settings.autoSyncEnabled || !state.settings.pushServerUrl) return;
  clearTimeout(autoSyncTimer);
  autoSyncTimer = setTimeout(() => {
    syncTasksToServer({
      serverUrl: state.settings.pushServerUrl,
      syncToken: state.settings.syncToken,
      state
    }).catch(() => {});
  }, 1500);
}

function persistAndSync() {
  saveState(state);
  scheduleAutoSync();
}

async function refreshPushStatusUI() {
  const pill = $('pushStatusPill');
  const btn = $('btnSubscribePush');
  if (!pill || !btn) return;
  if (!isPushSupported()) {
    pill.textContent = 'پشتیبانی نمی‌شود';
    pill.className = 'status-pill';
    return;
  }
  const sub = await getActivePushSubscription();
  if (sub && state.settings.pushServerUrl) {
    pill.textContent = 'فعال روی سرور';
    pill.className = 'status-pill ok';
    btn.textContent = 'قطع اتصال Web Push';
  } else if (state.settings.pushServerUrl) {
    pill.textContent = 'آماده فعال‌سازی';
    pill.className = 'status-pill warn';
    btn.textContent = 'فعال‌سازی Web Push';
  } else {
    pill.textContent = 'غیرفعال';
    pill.className = 'status-pill';
    btn.textContent = 'فعال‌سازی Web Push';
  }
}

/* ---------- Settings View ---------- */
function renderSettingsView() {
  const perm = getNotificationPermission();
  const pill = $('notifStatusPill');
  if (perm === 'granted') {
    pill.textContent = 'فعال';
    pill.className = 'status-pill ok';
  } else if (perm === 'denied') {
    pill.textContent = 'مسدود در مرورگر';
    pill.className = 'status-pill warn';
  } else if (perm === 'unsupported') {
    pill.textContent = 'فقط داخل اپ';
    pill.className = 'status-pill';
  } else {
    pill.textContent = 'نیاز به اجازه';
    pill.className = 'status-pill warn';
  }

  const s = state.settings;
  $('setGcalClientId').value = s.gcalClientId || '';
  $('setGcalAutoSync').checked = s.gcalAutoSync !== false;
  $('setGcalRepeatAlarms').checked = s.gcalRepeatAlarms !== false;
  $('setSoundEnabled').checked = Boolean(s.soundEnabled);
  $('setVibrateEnabled').checked = Boolean(s.vibrateEnabled);
  $('setTtsEnabled').checked = Boolean(s.ttsEnabled);
  $('setPreReminder').value = s.preReminderMin ?? 10;
  $('setDefaultRepeat').value = s.defaultRepeatMin ?? 25;
  $('setMorningTime').value = s.morningPlanTime || '08:30';
  $('setEveningTime').value = s.eveningReviewTime || '21:30';
  $('setQuietStart').value = s.quietStart || '23:00';
  $('setQuietEnd').value = s.quietEnd || '07:30';
  $('setUserName').value = s.userName || '';
  $('setAiEndpoint').value = s.aiEndpoint || '';
  $('setAiModel').value = s.aiModel || 'gpt-4o-mini';
  $('setAiKey').value = s.aiApiKey || '';
  $('setPushServerUrl').value = s.pushServerUrl || '';
  $('setSyncToken').value = s.syncToken || '';
  $('setAutoSyncEnabled').checked = s.autoSyncEnabled !== false;
  refreshGCalStatusUI();
  refreshPushStatusUI();
}

function saveSettingsFromUI() {
  state.settings = {
    ...state.settings,
    gcalClientId: $('setGcalClientId').value.trim(),
    gcalAutoSync: $('setGcalAutoSync').checked,
    gcalRepeatAlarms: $('setGcalRepeatAlarms').checked,
    soundEnabled: $('setSoundEnabled').checked,
    vibrateEnabled: $('setVibrateEnabled').checked,
    ttsEnabled: $('setTtsEnabled').checked,
    preReminderMin: Math.max(0, Number($('setPreReminder').value) || 0),
    defaultRepeatMin: Math.max(0, Number($('setDefaultRepeat').value) || 0),
    morningPlanTime: $('setMorningTime').value || '08:30',
    eveningReviewTime: $('setEveningTime').value || '21:30',
    quietStart: $('setQuietStart').value || '23:00',
    quietEnd: $('setQuietEnd').value || '07:30',
    userName: $('setUserName').value.trim(),
    aiEndpoint: $('setAiEndpoint').value.trim(),
    aiModel: $('setAiModel').value.trim() || 'gpt-4o-mini',
    aiApiKey: $('setAiKey').value.trim(),
    pushServerUrl: $('setPushServerUrl').value.trim().replace(/\/+$/, ''),
    syncToken: $('setSyncToken').value.trim(),
    autoSyncEnabled: $('setAutoSyncEnabled').checked
  };
  persistAndSync();
  renderHeader();
  refreshGCalStatusUI();
  refreshPushStatusUI();
  showToast('تنظیمات ذخیره شد!');
}

/* ---------- Event Wiring ---------- */
function bindEvents() {
  // Bottom Nav
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.onclick = () => switchView(btn.dataset.view);
  });

  // Theme Toggle
  $('btnThemeToggle').onclick = () => {
    applyTheme(state.settings.theme === 'dark' ? 'light' : 'dark');
  };

  // Header Quick Calendar Export
  $('btnQuickCalendar').onclick = () => {
    const dayTasks = state.tasks.filter((t) => t.date === selectedDate);
    if (!dayTasks.length) {
      showToast('کاری برای خروجی گرفتن در این روز نیست.');
      return;
    }
    downloadICS(dayTasks, `roozban-${selectedDate}.ics`, {
      preReminderMin: state.settings.preReminderMin
    });
    showToast('فایل تقویم (.ics) با یادآوری‌ها دانلود شد!');
  };

  // Voice buttons
  $('btnVoiceInline').onclick = () => triggerVoiceCapture('quick');
  $('fabVoice').onclick = () => triggerVoiceCapture('quick');
  $('btnVoiceReview').onclick = () => triggerVoiceCapture('review');

  // Quick Parse
  $('btnQuickParse').onclick = () => handleParseAndPreview($('quickTaskInput').value);
  $('quickTaskInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleParseAndPreview($('quickTaskInput').value);
    }
  });

  // Sample Hint Chips
  document.querySelectorAll('.hint-chip').forEach((chip) => {
    chip.onclick = () => {
      $('quickTaskInput').value = chip.dataset.sample;
      handleParseAndPreview(chip.dataset.sample);
    };
  });

  // Confirm Parsed Tasks
  $('btnConfirmParsed').onclick = () => confirmParsedTasks(false);
  const btnOpenGcal = $('btnConfirmAndOpenGcal');
  if (btnOpenGcal) btnOpenGcal.onclick = () => confirmParsedTasks(true);

  // Filters
  document.querySelectorAll('.filter-pill').forEach((pill) => {
    pill.onclick = () => {
      activeFilter = pill.dataset.filter;
      document.querySelectorAll('.filter-pill').forEach((p) => p.classList.toggle('active', p === pill));
      renderTodayView();
    };
  });

  // Manual Task Form
  $('btnOpenManualTask').onclick = () => openTaskFormSheet(null);
  $('taskForm').onsubmit = handleSaveTaskForm;
  $('btnDeleteTask').onclick = () => {
    const id = $('tfId').value;
    if (!id) return;
    const doomed = getTaskById(id);
    if (doomed && hasValidGCalToken(state.settings)) {
      removeTaskFromGCal(doomed, state.settings).catch(() => {});
    }
    state.tasks = state.tasks.filter((t) => t.id !== id);
    delete state.snoozes[id];
    persistAndSync();
    closeSheet('sheetTaskForm');
    renderTodayView();
    showToast('کار حذف شد.');
  };

  // Close Sheets
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.onclick = () => closeSheet(btn.dataset.close);
  });
  document.querySelectorAll('.sheet-backdrop').forEach((bd) => {
    bd.onclick = (e) => {
      if (e.target === bd) bd.classList.remove('open');
    };
  });

  // Banner Close
  $('bannerClose').onclick = hideReminderBanner;

  // Coach Sheet Controls
  $('btnAutoBreakdown').onclick = () => handleAutoBreakdown(activeCoachTaskId);
  $('btnAddStep').onclick = () => {
    const txt = $('newStepInput').value.trim();
    const task = getTaskById(activeCoachTaskId);
    if (!txt || !task) return;
    task.steps = Array.isArray(task.steps) ? task.steps : [];
    task.steps.push({ id: uid('s'), text: txt, done: false });
    $('newStepInput').value = '';
    persistAndSync();
    renderCoachSteps();
    renderTodayView();
  };
  document.querySelectorAll('.coach-chip').forEach((ch) => {
    ch.onclick = () => showCoachAdvice(ch.dataset.blocker);
  });
  $('btnAskCoach').onclick = async () => {
    const q = $('coachQuestionInput').value.trim();
    const task = getTaskById(activeCoachTaskId);
    if (!q || !task) return;
    $('coachAdviceBox').querySelector('strong').textContent = 'پاسخ روزبان';
    $('coachAdviceText').textContent = 'در حال بررسی…';
    const ans = await askCoachQuestion(q, task, state.settings);
    $('coachAdviceText').textContent = ans;
    $('coachQuestionInput').value = '';
  };
  $('btnCoachStartFocus').onclick = () => {
    closeSheet('sheetCoach');
    startFocusForTask(activeCoachTaskId);
  };
  $('btnCoachEdit').onclick = () => {
    closeSheet('sheetCoach');
    openTaskFormSheet(activeCoachTaskId);
  };

  // Focus View Controls
  document.querySelectorAll('.focus-mode-btn').forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll('.focus-mode-btn').forEach((b) => b.classList.toggle('active', b === btn));
      focusTimer.setMode(btn.dataset.mode, Number(btn.dataset.min));
    };
  });
  $('btnTimerToggle').onclick = () => {
    if (focusTimer.running) focusTimer.pause();
    else focusTimer.start();
  };
  $('btnTimerReset').onclick = () => focusTimer.reset();
  document.querySelectorAll('.ambient-chip').forEach((ch) => {
    ch.onclick = () => {
      document.querySelectorAll('.ambient-chip').forEach((c) => c.classList.toggle('active', c === ch));
      focusTimer.setAmbient(ch.dataset.ambient);
    };
  });
  $('focusTaskSelect').onchange = (e) => {
    selectedFocusTaskId = e.target.value;
    renderFocusView();
  };
  $('btnFocusBreakdown').onclick = () => {
    if (selectedFocusTaskId) handleAutoBreakdown(selectedFocusTaskId);
  };
  $('btnFocusMarkDone').onclick = () => {
    if (selectedFocusTaskId) toggleTaskComplete(selectedFocusTaskId, true);
  };
  $('btnFocusOpenCoach').onclick = () => {
    if (selectedFocusTaskId) openCoachSheet(selectedFocusTaskId);
  };

  // Review View Controls
  $('btnCarryAllTomorrow').onclick = () => {
    const today = toISODate();
    const pending = state.tasks.filter((t) => t.date === today && !t.completed);
    const tomorrow = addDays(today, 1);
    pending.forEach((t) => {
      t.date = tomorrow;
      t.time = findNextOpenSlot(state.tasks, tomorrow, Number(t.duration) || 30);
    });
    persistAndSync();
    if (hasValidGCalToken(state.settings) && state.settings.gcalAutoSync !== false) {
      pending.forEach((t) => syncOneToGCalIfConnected(t, { silent: true }));
    }
    renderReviewView();
    renderTodayView();
    showToast(`${toFaDigits(pending.length)} کار به برنامه فردا منتقل شد!`);
  };
  document.querySelectorAll('.mood-btn').forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll('.mood-btn').forEach((b) => b.classList.toggle('active', b === btn));
    };
  });
  $('btnSaveReview').onclick = saveCurrentReview;

  // Direct Google Calendar OAuth Controls
  $('btnCopyGcalOrigin').onclick = async () => {
    const origin = $('gcalOriginText').textContent.trim();
    try {
      await navigator.clipboard.writeText(origin);
      showToast('آدرس Origin کپی شد ✓');
    } catch {
      showToast(origin, 4000);
    }
  };

  $('btnConnectGcal').onclick = async () => {
    const clientId = $('setGcalClientId').value.trim();
    state.settings.gcalClientId = clientId;
    saveState(state);
    if (!clientId) {
      showToast('اول Google OAuth Client ID رو وارد کن (راهنمای پایین رو ببین).', 3800);
      return;
    }
    try {
      showToast('در حال باز کردن ورود امن گوگل…');
      const { accessToken, expiresAt } = await connectGoogleCalendar(clientId);
      state.settings.gcalAccessToken = accessToken;
      state.settings.gcalTokenExpiresAt = expiresAt;
      state.settings.gcalAutoSync = true;
      saveState(state);
      $('setGcalAutoSync').checked = true;
      refreshGCalStatusUI();
      showToast('با موفقیت به Google Calendar وصل شد! 🎉');
    } catch (err) {
      showToast(err.message || 'اتصال به Google Calendar ناموفق بود.', 4000);
    }
  };

  $('btnDisconnectGcal').onclick = () => {
    disconnectGoogleCalendar(state.settings.gcalAccessToken);
    state.settings.gcalAccessToken = '';
    state.settings.gcalTokenExpiresAt = 0;
    saveState(state);
    refreshGCalStatusUI();
    showToast('اتصال Google Calendar قطع شد.');
  };

  $('btnGcalSyncAll').onclick = async () => {
    if (!hasValidGCalToken(state.settings)) {
      showToast('ابتدا به Google Calendar متصل شو.', 3500);
      return;
    }
    const openTasks = state.tasks.filter((t) => !t.completed);
    if (!openTasks.length) {
      showToast('کار انجام‌نشده‌ای برای ثبت در تقویم نیست.');
      return;
    }
    showToast(`در حال ثبت ${toFaDigits(openTasks.length)} کار با آلارم واقعی در تقویم…`);
    let okCount = 0;
    for (const t of openTasks) {
      const ok = await syncOneToGCalIfConnected(t, { silent: true });
      if (ok) okCount += 1;
    }
    renderTodayView();
    showToast(`${toFaDigits(okCount)} کار با آلارم واقعی در Google Calendar ثبت شد ✓`);
  };

  $('btnGcalImport').onclick = async () => {
    if (!hasValidGCalToken(state.settings)) {
      showToast('ابتدا به Google Calendar متصل شو.', 3500);
      return;
    }
    try {
      showToast('در حال دریافت رویدادهای تقویم گوگل…');
      const imported = await importEventsFromGCal(state.settings, state.tasks, 3);
      if (!imported.length) {
        showToast('رویداد جدیدی برای اضافه کردن پیدا نشد.');
        return;
      }
      state.tasks.push(...imported);
      persistAndSync();
      renderTodayView();
      showToast(`${toFaDigits(imported.length)} رویداد از Google Calendar دریافت شد ✓`);
    } catch (err) {
      if (err.code === 'AUTH_EXPIRED') {
        state.settings.gcalAccessToken = '';
        state.settings.gcalTokenExpiresAt = 0;
        saveState(state);
        refreshGCalStatusUI();
      }
      showToast(err.message || 'دریافت از تقویم گوگل ناموفق بود.', 3600);
    }
  };

  // Settings View Controls
  $('btnRequestNotif').onclick = async () => {
    const perm = await requestNotificationPermission();
    renderSettingsView();
    if (perm === 'granted') showToast('اعلان‌ها فعال شد! 🎉');
    else if (perm === 'denied') showToast('اجازه اعلان مسدود شده؛ از تنظیمات مرورگر فعالش کن.');
    else showToast('از اعلان داخل اپ استفاده میشه.');
  };
  $('btnTestNotif').onclick = () => {
    const sampleTask = state.tasks.find((t) => !t.completed) || null;
    dispatchNotification({
      title: 'تست زنده یادآوری روزبان',
      body: sampleTask ? `الان وقتشه: «${sampleTask.title}»` : 'نوتیفیکیشن، زنگ ملایم و لرزش با موفقیت کار می‌کنن!',
      taskId: sampleTask?.id || null,
      kind: 'test',
      settings: state.settings,
      onBanner: showReminderBanner
    });
  };
  $('btnSaveSettings').onclick = saveSettingsFromUI;
  ['setSoundEnabled', 'setVibrateEnabled', 'setTtsEnabled', 'setAutoSyncEnabled', 'setGcalAutoSync', 'setGcalRepeatAlarms'].forEach((id) => {
    $(id).onchange = saveSettingsFromUI;
  });

  // Web Push & Telegram Backend Sync Controls
  $('btnSubscribePush').onclick = async () => {
    const serverUrl = $('setPushServerUrl').value.trim().replace(/\/+$/, '');
    const syncToken = $('setSyncToken').value.trim();
    state.settings.pushServerUrl = serverUrl;
    state.settings.syncToken = syncToken;
    saveState(state);

    const existing = await getActivePushSubscription();
    if (existing && serverUrl) {
      await unsubscribeWebPush({ serverUrl, syncToken });
      await refreshPushStatusUI();
      showToast('اتصال Web Push قطع شد.');
      return;
    }

    if (!serverUrl) {
      showToast('ابتدا آدرس سرور بک‌اند (HTTPS) رو وارد کن.');
      return;
    }

    try {
      showToast('در حال فعال‌سازی نوتیفیکیشن پس‌زمینه…');
      await subscribeWebPush({ serverUrl, syncToken, state });
      await syncTasksToServer({ serverUrl, syncToken, state });
      await refreshPushStatusUI();
      showToast('Web Push فعال شد و کارها همگام شدند! 🎉');
    } catch (err) {
      showToast(err.message || 'خطا در فعال‌سازی Web Push', 3800);
    }
  };

  $('btnTestPush').onclick = async () => {
    const serverUrl = $('setPushServerUrl').value.trim().replace(/\/+$/, '');
    const syncToken = $('setSyncToken').value.trim();
    if (!serverUrl) return showToast('ابتدا آدرس سرور بک‌اند رو وارد کن.');
    try {
      await triggerServerTestPush({ serverUrl, syncToken });
      showToast('اعلان پوش تستی از سرور ارسال شد!');
    } catch (err) {
      showToast(err.message || 'ارسال پوش تستی ناموفق بود.', 3600);
    }
  };

  $('btnSyncUp').onclick = async () => {
    const serverUrl = $('setPushServerUrl').value.trim().replace(/\/+$/, '');
    const syncToken = $('setSyncToken').value.trim();
    state.settings.pushServerUrl = serverUrl;
    state.settings.syncToken = syncToken;
    saveState(state);
    if (!serverUrl) return showToast('ابتدا آدرس سرور بک‌اند رو وارد کن.');
    try {
      await syncTasksToServer({ serverUrl, syncToken, state });
      showToast('کارها با سرور و ربات تلگرام همگام شد ↑');
    } catch (err) {
      showToast(err.message || 'خطا در ارسال به سرور', 3500);
    }
  };

  $('btnSyncDown').onclick = async () => {
    const serverUrl = $('setPushServerUrl').value.trim().replace(/\/+$/, '');
    const syncToken = $('setSyncToken').value.trim();
    state.settings.pushServerUrl = serverUrl;
    state.settings.syncToken = syncToken;
    saveState(state);
    if (!serverUrl) return showToast('ابتدا آدرس سرور بک‌اند رو وارد کن.');
    try {
      const res = await pullTasksFromServer({ serverUrl, syncToken });
      if (Array.isArray(res.tasks)) {
        state.tasks = res.tasks;
        if (res.snoozes && typeof res.snoozes === 'object') state.snoozes = res.snoozes;
        saveState(state);
        renderTodayView();
        if (activeView === 'Review') renderReviewView();
        showToast(`${toFaDigits(res.tasks.length)} کار از سرور دریافت شد ↓`);
      }
    } catch (err) {
      showToast(err.message || 'خطا در دریافت از سرور', 3500);
    }
  };

  // Google Calendar Exports
  $('btnExportTodayICS').onclick = () => {
    const list = state.tasks.filter((t) => t.date === toISODate());
    if (!list.length) return showToast('کاری برای امروز ثبت نشده.');
    downloadICS(list, `roozban-today-${toISODate()}.ics`, { preReminderMin: state.settings.preReminderMin });
    showToast('فایل تقویم امروز دانلود شد!');
  };
  $('btnExportAllICS').onclick = () => {
    if (!state.tasks.length) return showToast('هنوز هیچ کاری ثبت نشده.');
    downloadICS(state.tasks, 'roozban-all-tasks.ics', { preReminderMin: state.settings.preReminderMin });
    showToast('فایل کامل تقویم دانلود شد!');
  };

  // Backup / Restore
  $('btnBackupJson').onclick = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `roozban-backup-${toISODate()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('بکاپ JSON ذخیره شد.');
  };
  $('inputRestoreJson').onchange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!Array.isArray(parsed.tasks)) throw new Error('Invalid format');
        state = { ...state, ...parsed };
        persistAndSync();
        renderTodayView();
        renderSettingsView();
        showToast('بکاپ با موفقیت بازیابی شد!');
      } catch {
        showToast('فایل بکاپ معتبر نیست.');
      }
    };
    reader.readAsText(file);
  };
  $('btnLoadSamples').onclick = () => {
    state.tasks = [...state.tasks, ...buildSampleTasks()];
    persistAndSync();
    renderTodayView();
    showToast('برنامه نمونه اضافه شد.');
  };
  $('btnClearData').onclick = () => {
    if (confirm('مطمئنی می‌خوای همه کارها و یادداشت‌ها پاک بشن؟')) {
      state.tasks = [];
      state.reviews = {};
      state.reminderLog = {};
      state.snoozes = {};
      persistAndSync();
      renderTodayView();
      renderReviewView();
      showToast('همه داده‌ها پاک شد.');
    }
  };

  // PWA Install Prompt (Android Chrome)
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    $('btnInstallPwa').style.display = 'inline-flex';
  });
  $('btnInstallPwa').onclick = async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    if (outcome === 'accepted') {
      $('btnInstallPwa').style.display = 'none';
      showToast('روزبان به صفحه اصلی گوشی اضافه شد!');
    }
    deferredInstallPrompt = null;
  };

  // Service Worker message handler (Notification Actions)
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      const data = event.data;
      if (!data || data.type !== 'NOTIFICATION_ACTION') return;
      if (data.action === 'done' && data.taskId) toggleTaskComplete(data.taskId, true);
      else if (data.action === 'snooze' && data.taskId) {
        state.snoozes[data.taskId] = Date.now() + 10 * 60 * 1000;
        persistAndSync();
        showToast('۱۰ دقیقه تعویق ثبت شد.');
      } else if (data.action === 'focus' && data.taskId) {
        startFocusForTask(data.taskId);
      } else if (data.action === 'review') {
        switchView('Review');
      }
    });
  }
}

/* ---------- Boot ---------- */
function init() {
  applyTheme(state.settings.theme || 'light');
  bindEvents();
  renderTodayView();

  // Register Service Worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // Handle URL shortcuts
  const hash = location.hash.replace('#', '');
  if (hash === 'focus') switchView('Focus');
  else if (hash === 'review') switchView('Review');
  else if (hash === 'voice') setTimeout(() => triggerVoiceCapture('quick'), 500);

  // Start periodic reminder engine every 15s
  checkDueReminders({ state, saveState, onBanner: showReminderBanner });
  setInterval(() => {
    checkDueReminders({ state, saveState, onBanner: showReminderBanner });
  }, 15000);
}

init();
