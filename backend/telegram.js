/* =========================================================
   روزبان — Companion Telegram Bot (Voice + Text + Reminders)
   Zero extra bot dependencies — uses native Node.js 20+ fetch!
   Supports Long Polling OR Webhook + optional Whisper STT
   ========================================================= */

import { parsePersianUtterance, toFaDigits, getLocalParts, timeToMinutes } from './parser.js';

export class TelegramBot {
  constructor({
    token,
    allowedChatId = '',
    sttApiUrl = 'https://api.openai.com/v1/audio/transcriptions',
    sttApiKey = '',
    sttModel = 'whisper-1',
    pwaUrl = '',
    getStore,
    saveStore,
    onTaskMutated
  }) {
    this.token = token;
    this.allowedChatId = allowedChatId ? String(allowedChatId).trim() : '';
    this.sttApiUrl = sttApiUrl;
    this.sttApiKey = sttApiKey;
    this.sttModel = sttModel;
    this.pwaUrl = pwaUrl;
    this.getStore = getStore;
    this.saveStore = saveStore;
    this.onTaskMutated = onTaskMutated;
    this.apiBase = `https://api.telegram.org/bot${token}`;
    this.offset = 0;
    this.polling = false;
  }

  isEnabled() {
    return Boolean(this.token);
  }

  async call(method, body = {}) {
    if (!this.token) return null;
    try {
      const resp = await fetch(`${this.apiBase}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      return await resp.json();
    } catch (err) {
      console.error(`Telegram API error (${method}):`, err.message);
      return null;
    }
  }

  async sendMessage(chatId, text, replyMarkup = null) {
    const payload = {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true
    };
    if (replyMarkup) payload.reply_markup = replyMarkup;
    return this.call('sendMessage', payload);
  }

  async sendTaskReminder(task, titleText, bodyText) {
    const store = this.getStore();
    const chatId = this.allowedChatId || store.telegramChatId;
    if (!chatId || !this.token) return false;

    const keyboard = {
      inline_keyboard: [
        [
          { text: '✅ انجام شد', callback_data: `done:${task.id}` },
          { text: '⏰ ۱۰ دقیقه تعویق', callback_data: `snooze:${task.id}` }
        ],
        [
          { text: '💡 قدم بعدی', callback_data: `tip:${task.id}` },
          ...(this.pwaUrl ? [{ text: '📱 باز کردن روزبان', url: this.pwaUrl }] : [])
        ]
      ]
    };

    const msg = `<b>${titleText}</b>\n${bodyText}\n\n⏱ ساعت: <b>${toFaDigits(task.time || '--:--')}</b> • مدت: ${toFaDigits(task.duration || 30)} دقیقه`;
    await this.sendMessage(chatId, msg, keyboard);
    return true;
  }

  async sendSimpleAlert(titleText, bodyText) {
    const store = this.getStore();
    const chatId = this.allowedChatId || store.telegramChatId;
    if (!chatId || !this.token) return false;
    const kb = this.pwaUrl
      ? { inline_keyboard: [[{ text: '📱 باز کردن روزبان', url: this.pwaUrl }]] }
      : null;
    await this.sendMessage(chatId, `<b>${titleText}</b>\n${bodyText}`, kb);
    return true;
  }

  async transcribeVoice(fileId) {
    if (!this.sttApiKey) {
      return {
        ok: false,
        reason: 'NO_STT_KEY'
      };
    }

    const fileInfo = await this.call('getFile', { file_id: fileId });
    const filePath = fileInfo?.result?.file_path;
    if (!filePath) return { ok: false, reason: 'FILE_ERROR' };

    const audioResp = await fetch(`https://api.telegram.org/file/bot${this.token}/${filePath}`);
    if (!audioResp.ok) return { ok: false, reason: 'DOWNLOAD_ERROR' };

    const arrayBuffer = await audioResp.arrayBuffer();
    const form = new FormData();
    form.append('file', new Blob([arrayBuffer], { type: 'audio/ogg' }), 'voice.ogg');
    form.append('model', this.sttModel || 'whisper-1');
    form.append('language', 'fa');

    const sttResp = await fetch(this.sttApiUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.sttApiKey}` },
      body: form
    });

    if (!sttResp.ok) return { ok: false, reason: 'STT_FAILED' };
    const data = await sttResp.json();
    const text = String(data?.text || '').trim();
    if (!text) return { ok: false, reason: 'EMPTY_TRANSCRIPT' };
    return { ok: true, text };
  }

  formatDayList(tasks, dateISO, heading) {
    const items = tasks
      .filter((t) => t.date === dateISO)
      .sort((a, b) => {
        if (a.completed !== b.completed) return a.completed ? 1 : -1;
        return (timeToMinutes(a.time) ?? 9999) - (timeToMinutes(b.time) ?? 9999);
      });

    if (!items.length) {
      return `<b>${heading}</b>\nهنوز کاری ثبت نشده. یه جمله صوتی یا متنی بفرست تا برنامه‌ریزی کنم!`;
    }

    const lines = [`<b>${heading}</b>`];
    items.forEach((t, i) => {
      const icon = t.completed ? '✅' : t.priority === 'high' ? '🔥' : '▫️';
      const rep = t.repeatEveryMin > 0 ? ` (تکرار هر ${toFaDigits(t.repeatEveryMin)} د)` : '';
      lines.push(`${icon} ${toFaDigits(i + 1)}. <b>${toFaDigits(t.time || '--:--')}</b> — ${t.title}${rep}`);
    });
    return lines.join('\n');
  }

  async scheduleFromText(chatId, text, prefix = '') {
    const store = this.getStore();
    const tz = store.timeZone || 'Asia/Tehran';
    const created = parsePersianUtterance(text, { existingTasks: store.tasks, timeZone: tz });

    if (!created.length) {
      await this.sendMessage(chatId, 'متوجه کار مشخصی نشدم؛ مثلاً بگو:\n<code>ساعت ۱۰ صبح جلسه با علی ۴۵ دقیقه مهم هر ۱۵ دقیقه یادآوری کن</code>');
      return;
    }

    store.tasks.push(...created);
    this.saveStore();
    this.onTaskMutated?.();

    const lines = [prefix || `✨ <b>${toFaDigits(created.length)} کار در برنامه ثبت شد:</b>`];
    created.forEach((t) => {
      const rep = t.repeatEveryMin > 0 ? ` • یادآوری هر ${toFaDigits(t.repeatEveryMin)} د` : '';
      lines.push(`• <b>${t.title}</b> — ${t.date} ساعت <b>${toFaDigits(t.time)}</b> (${toFaDigits(t.duration)} د${rep})`);
    });
    lines.push('\nسر ساعت هم این‌جا در تلگرام و هم با Web Push روی اندروید یادآوری می‌کنم.');

    const keyboard = created.length === 1
      ? {
          inline_keyboard: [
            [
              { text: '✅ انجام شد', callback_data: `done:${created[0].id}` },
              { text: '🗑 حذف', callback_data: `del:${created[0].id}` }
            ]
          ]
        }
      : null;

    await this.sendMessage(chatId, lines.join('\n'), keyboard);
  }

  async handleCallbackQuery(cb) {
    const chatId = String(cb.message?.chat?.id || '');
    if (this.allowedChatId && chatId !== this.allowedChatId) {
      await this.call('answerCallbackQuery', { callback_query_id: cb.id, text: 'دسترسی غیرمجاز' });
      return;
    }

    const [action, taskId] = String(cb.data || '').split(':');
    const store = this.getStore();
    const task = store.tasks.find((t) => t.id === taskId);

    if (!task) {
      await this.call('answerCallbackQuery', { callback_query_id: cb.id, text: 'این کار پیدا نشد.' });
      return;
    }

    if (action === 'done') {
      task.completed = true;
      task.completedAt = Date.now();
      delete store.snoozes[task.id];
      this.saveStore();
      this.onTaskMutated?.();
      await this.call('answerCallbackQuery', { callback_query_id: cb.id, text: 'آفرین! ثبت شد ✓' });
      await this.sendMessage(chatId, `✅ <b>«${task.title}»</b> انجام شد. دمت گرم!`);
    } else if (action === 'snooze') {
      store.snoozes[task.id] = Date.now() + 10 * 60 * 1000;
      this.saveStore();
      await this.call('answerCallbackQuery', { callback_query_id: cb.id, text: '۱۰ دقیقه تعویق خورد.' });
      await this.sendMessage(chatId, `⏰ یادآوری «${task.title}» ۱۰ دقیقه به تعویق افتاد.`);
    } else if (action === 'del') {
      store.tasks = store.tasks.filter((t) => t.id !== taskId);
      delete store.snoozes[taskId];
      this.saveStore();
      this.onTaskMutated?.();
      await this.call('answerCallbackQuery', { callback_query_id: cb.id, text: 'حذف شد.' });
      await this.sendMessage(chatId, `🗑 «${task.title}» حذف شد.`);
    } else if (action === 'tip') {
      const nextStep = (task.steps || []).find((s) => !s.done);
      const tip = nextStep
        ? `کوچک‌ترین قدم الان: «${nextStep.text}»`
        : 'فقط ۲ دقیقه با ساده‌ترین بخش کار شروع کن تا مقاومت اولیه بشکنه!';
      await this.call('answerCallbackQuery', { callback_query_id: cb.id, text: 'پیشنهاد ارسال شد' });
      await this.sendMessage(chatId, `💡 <b>قدم بعدی برای «${task.title}»:</b>\n${tip}`);
    }
  }

  async handleUpdate(update) {
    if (update.callback_query) {
      return this.handleCallbackQuery(update.callback_query);
    }
    const msg = update.message;
    if (!msg) return;

    const chatId = String(msg.chat.id);
    if (this.allowedChatId && chatId !== this.allowedChatId) {
      await this.sendMessage(chatId, `این ربات شخصی است.\nآیدی چت شما: <code>${chatId}</code>`);
      return;
    }

    const store = this.getStore();
    if (!store.telegramChatId) {
      store.telegramChatId = chatId;
      this.saveStore();
    }

    // Handle Voice Message
    if (msg.voice) {
      await this.sendMessage(chatId, '🎙 ویست رسید؛ دارم تبدیل به متن و برنامه‌ریزی می‌کنم…');
      const res = await this.transcribeVoice(msg.voice.file_id);
      if (!res.ok) {
        if (res.reason === 'NO_STT_KEY') {
          await this.sendMessage(
            chatId,
            'برای تبدیل خودکار ویس تلگرام به متن فارسی، کلید <code>STT_API_KEY</code> (سازگار با Whisper API) رو روی سرور ست کن.\nالان می‌تونی با میکروفون کیبورد گوشی حرف بزنی تا مستقیم متن بیاد و برنامه‌ریزیش کنم!'
          );
        } else {
          await this.sendMessage(chatId, 'تبدیل ویس ناموفق بود؛ لطفاً دوباره بفرست یا متنش رو تایپ کن.');
        }
        return;
      }
      await this.scheduleFromText(chatId, res.text, `🎙 <b>شنیدم:</b> «${res.text}»\n`);
      return;
    }

    const text = String(msg.text || '').trim();
    if (!text) return;

    const tz = store.timeZone || 'Asia/Tehran';
    const local = getLocalParts(tz);

    if (text === '/start' || text === '/help') {
      const reply = [
        'سلام! من <b>ربات مکمل روزبان</b> هستم.',
        '',
        'خیلی راحت کارهای روزانه‌ات رو همین‌جا <b>تایپ یا ویس</b> کن:',
        '• <code>ساعت ۱۰ صبح جلسه با علی ۴۵ دقیقه مهم هر ۱۵ دقیقه یادآوری کن</code>',
        '• <code>ساعت ۱۲ ورزش، بعد ساعت ۴ گزارش پروژه، ساعت ۷ خرید نان</code>',
        '',
        '<b>دستورها:</b>',
        '/today — برنامه امروز',
        '/tomorrow — برنامه فردا',
        '/review — آمار و مرور پایان روز',
        '/sync — وضعیت اتصال به اپ روزبان',
        '/done 1 — تیک انجام‌شد روی شماره ۱ امروز'
      ].join('\n');
      const kb = this.pwaUrl ? { inline_keyboard: [[{ text: '📱 باز کردن وب‌اپ روزبان', url: this.pwaUrl }]] } : null;
      await this.sendMessage(chatId, reply, kb);
      return;
    }

    if (text === '/today') {
      await this.sendMessage(chatId, this.formatDayList(store.tasks, local.date, '📅 برنامه امروز'));
      return;
    }

    if (text === '/tomorrow') {
      const [y, m, d] = local.date.split('-').map(Number);
      const tmr = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
      await this.sendMessage(chatId, this.formatDayList(store.tasks, tmr, '🌅 برنامه فردا'));
      return;
    }

    if (text === '/review') {
      const todayTasks = store.tasks.filter((t) => t.date === local.date);
      const done = todayTasks.filter((t) => t.completed).length;
      const pct = todayTasks.length ? Math.round((done / todayTasks.length) * 100) : 0;
      await this.sendMessage(
        chatId,
        `📊 <b>مرور امروز</b>\nانجام‌شده: ${toFaDigits(done)} از ${toFaDigits(todayTasks.length)} (${toFaDigits(pct)}٪)\nباقی‌مانده: ${toFaDigits(todayTasks.length - done)} کار`
      );
      return;
    }

    if (text === '/sync') {
      await this.sendMessage(
        chatId,
        `🔄 <b>وضعیت همگام‌سازی</b>\nتعداد کل کارها روی سرور: <b>${toFaDigits(store.tasks.length)}</b>\nاشتراک‌های فعال Web Push: <b>${toFaDigits(store.subscriptions.length)}</b>\nمنطقه زمانی: <code>${tz}</code>\nآیدی چت: <code>${chatId}</code>`
      );
      return;
    }

    const doneMatch = text.match(/^\/done\s+(\d+|[۰-۹]+)$/);
    if (doneMatch) {
      const idx = Number(doneMatch[1].replace(/[۰-۹]/g, (ch) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(ch))) - 1;
      const todaySorted = store.tasks
        .filter((t) => t.date === local.date)
        .sort((a, b) => {
          if (a.completed !== b.completed) return a.completed ? 1 : -1;
          return (timeToMinutes(a.time) ?? 9999) - (timeToMinutes(b.time) ?? 9999);
        });
      const target = todaySorted[idx];
      if (!target) {
        await this.sendMessage(chatId, 'شماره کار پیدا نشد. با /today لیست رو ببین.');
        return;
      }
      target.completed = true;
      target.completedAt = Date.now();
      delete store.snoozes[target.id];
      this.saveStore();
      this.onTaskMutated?.();
      await this.sendMessage(chatId, `✅ <b>«${target.title}»</b> تیک انجام‌شد خورد!`);
      return;
    }

    const cleanInput = text.replace(/^\/add\s+/, '');
    await this.scheduleFromText(chatId, cleanInput);
  }

  async setWebhook(webhookUrl) {
    if (!this.token || !webhookUrl) return;
    await this.call('setWebhook', { url: webhookUrl });
  }

  async startPolling() {
    if (!this.token || this.polling) return;
    this.polling = true;
    // Clear any leftover webhook so polling works immediately
    await this.call('deleteWebhook', { drop_pending_updates: false });
    console.log('🤖 Telegram bot started in long-polling mode');

    while (this.polling) {
      try {
        const res = await this.call('getUpdates', {
          offset: this.offset,
          timeout: 25,
          allowed_updates: ['message', 'callback_query']
        });
        if (res?.ok && Array.isArray(res.result)) {
          for (const upd of res.result) {
            this.offset = upd.update_id + 1;
            await this.handleUpdate(upd);
          }
        } else {
          await new Promise((r) => setTimeout(r, 3000));
        }
      } catch {
        await new Promise((r) => setTimeout(r, 4000));
      }
    }
  }
}
