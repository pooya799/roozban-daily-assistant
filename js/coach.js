/* =========================================================
   روزبان — Smart Task Breakdown & Execution Coach
   Instant offline Persian coaching + optional BYO LLM API support
   ========================================================= */

import { findNextOpenSlot } from './storage.js';
import { uid, formatTimeFa, toISODate } from './utils.js';

const STEP_TEMPLATES = {
  work: [
    'پیش‌نیازها و فایل مرتبط با «{title}» رو باز کن و بقیه تب‌ها رو ببند',
    'فقط ۲ دقیقه روی اولین بخش ساده کار کن تا مقاومت شروع بشکنه',
    'بدنه اصلی کار رو تا حد «قابل قبول» پیش ببر (نه کامل و بی‌نقص)',
    'نتیجه رو سریع مرور کن و اگر لازم بود ارسال یا ذخیره کن'
  ],
  meeting: [
    '۳ نکته یا سؤال اصلی که می‌خوای در «{title}» مطرح کنی بنویس',
    '۵ دقیقه قبل لینک/شماره تماس و صدا یا یادداشت‌ها رو آماده کن',
    'حین جلسه، کارهای بعدی (Next Actions) و مسئول هرکدوم رو یادداشت کن',
    'بلافاصله بعد جلسه یه خلاصه کوتاه برای خودت ثبت کن'
  ],
  health: [
    'لباس، آب یا وسایل لازم برای «{title}» رو همین الان آماده کن',
    'با ۵ دقیقه حرکت سبک و بدون فشار شروع کن',
    'تا پایان زمان تنظیم‌شده بدون چک کردن گوشی ادامه بده',
    'بعد از تموم شدن یک لیوان آب بخور و حس الانت رو ثبت کن'
  ],
  study: [
    'گوشی رو روی حالت بی‌صدا بذار و منبع «{title}» رو باز کن',
    'فقط یک بخش یا ۱۰ صفحه مشخص رو برای این نشست انتخاب کن',
    'نکات کلیدی رو به زبان خودت در ۲ خط یادداشت کن',
    'در پایان، ۲ سؤال از خودت بپرس تا مطلب ماندگار بشه'
  ],
  shopping: [
    'قبل از حرکت، لیست دقیق موارد ضروری «{title}» رو چک کن',
    'موارد واجب رو اول بردار تا اگر وقت کم اومد جا نمونن',
    'رسید یا هزینه رو سریع نگه دار و تیک انجام‌شده بزن'
  ],
  finance: [
    'اطلاعات حساب، قبض یا مدارک لازم برای «{title}» رو کنار دستت بذار',
    'مبلغ، تاریخ و جزئیات رو یک‌بار با دقت تطبیق بده',
    'انجام بده و شماره پیگیری یا رسید رو ذخیره کن'
  ],
  home: [
    'تایمر رو روی ۱۵ دقیقه بذار و یک گوشه مشخص از «{title}» رو انتخاب کن',
    'چیزهایی که جاشون اونجا نیست رو یکجا جمع کن',
    'کار اصلی رو با یک آهنگ یا پادکست سبک تموم کن'
  ],
  personal: [
    'یک نفس عمیق بکش و تصمیم بگیر «نسخه ساده» این کار چیه',
    'با کوچک‌ترین قدم ممکن (کمتر از ۲ دقیقه) شروع کن',
    'تا پایان زمان‌بندی فقط روی همین یک مورد بمون و بعد استراحت کن'
  ]
};

export function generateOfflineSteps(task) {
  const title = task.title || 'این کار';
  const list = STEP_TEMPLATES[task.category] || STEP_TEMPLATES.personal;
  return list.map((tpl) => ({
    id: uid('s'),
    text: tpl.replace('{title}', title),
    done: false
  }));
}

export async function generateStepsWithOptionalAI(task, settings) {
  if (!settings?.aiEndpoint || !settings?.aiApiKey) {
    return { steps: generateOfflineSteps(task), source: 'local' };
  }

  try {
    const endpoint = settings.aiEndpoint.trim().replace(/\/+$/, '');
    const url = endpoint.endsWith('/chat/completions') ? endpoint : `${endpoint}/chat/completions`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.aiApiKey.trim()}`
      },
      body: JSON.stringify({
        model: settings.aiModel || 'gpt-4o-mini',
        temperature: 0.4,
        messages: [
          {
            role: 'system',
            content: 'تو یک دستیار برنامه‌ریزی فارسی هستی. کار کاربر را به ۳ تا ۵ قدم کوتاه، عملی و قابل اجرا بشکن. فقط هر قدم را در یک خط بدون شماره اضافی یا توضیح اضافه برگردان.'
          },
          {
            role: 'user',
            content: `عنوان کار: ${task.title}\nمدت: ${task.duration || 30} دقیقه\nیادداشت: ${task.notes || 'ندارد'}`
          }
        ]
      })
    });

    if (!resp.ok) throw new Error('AI API error');
    const data = await resp.json();
    const content = data?.choices?.[0]?.message?.content || '';
    const lines = content
      .split('\n')
      .map((l) => l.replace(/^[\d۰-۹.\-*•\s]+/, '').trim())
      .filter((l) => l.length > 3)
      .slice(0, 5);

    if (lines.length >= 2) {
      return {
        steps: lines.map((text) => ({ id: uid('s'), text, done: false })),
        source: 'ai'
      };
    }
  } catch (err) {
    console.warn('Fallback to offline coach:', err);
  }
  return { steps: generateOfflineSteps(task), source: 'local' };
}

export function getCoachAdvice(blocker, task, allTasks = []) {
  const openStep = (task.steps || []).find((s) => !s.done);
  const nextSlot = findNextOpenSlot(allTasks, task.date || toISODate(), 20);

  switch (blocker) {
    case 'start':
      return {
        heading: 'قانون ۲ دقیقه: فقط شروع کن',
        message: openStep
          ? `لازم نیست کل «${task.title}» رو الان تموم کنی. فقط ۲ دقیقه روی قدم «${openStep.text}» کار کن؛ بعدش مجاز هستی متوقف بشی (ولی معمولاً مغزت خودش ادامه میده!).`
          : `فقط فایل یا ابزار مربوط به «${task.title}» رو باز کن و اولین خط/حرکت رو بزن. تایمر تمرکز کمک می‌کنه ذهنت آروم شروع کنه.`,
        actionLabel: 'شروع تایمر کوتاه (۱۵ دقیقه)',
        actionType: 'focus-short'
      };
    case 'time':
      return {
        heading: 'نسخه جمع‌وجور (MVP) رو اجرا کن',
        message: `وقتی زمان کمه، ۸۰٪ نتیجه رو با ۲۰٪ تلاش بگیر. کل زمان کار رو بیار روی ۱۵ دقیقه یا اگر واقعاً الان نمی‌رسی، مستقیم منتقلش کن به اولین ساعت خالی (${formatTimeFa(nextSlot)}).`,
        actionLabel: `جابه‌جایی به ساعت ${formatTimeFa(nextSlot)}`,
        actionType: 'reschedule',
        newTime: nextSlot
      };
    case 'focus':
      return {
        heading: 'محیط رو برای ۱۵ دقیقه قفل کن',
        message: 'گوشی رو روی سکوت بذار و نوتیفیکیشن بقیه اپ‌ها رو ببند. در تب «تمرکز» یه صدای پس‌زمینه آرام (مثل باران نرم یا نویز قهوه‌ای) روشن کن و فقط روی همین یک قدم بمون.',
        actionLabel: 'ورود به حالت تمرکز با صدا',
        actionType: 'focus-now'
      };
    case 'big':
      return {
        heading: 'بیا کار رو کوچک‌تر بشکنیم',
        message: `«${task.title}» وقتی بزرگ به نظر میاد که همه اجزاش رو همزمان می‌بینی. بذار قدم‌های عملیاتی و دقیق براش بسازم تا فقط تیک یکی‌یکی رو بزنی.`,
        actionLabel: 'ساخت قدم‌های کوچک خودکار',
        actionType: 'breakdown'
      };
    case 'tired':
      return {
        heading: 'اول شارژ انرژی، بعد ادامه کار',
        message: 'فشار آوردن در حالت خستگی فقط کیفیت رو میاره پایین. یک لیوان آب بخور، ۵ دقیقه چشمات رو از صفحه بردار و اگر کار فوری نیست، ساعتش رو بنداز کمی جلوتر.',
        actionLabel: `تعویق به ${formatTimeFa(nextSlot)}`,
        actionType: 'reschedule',
        newTime: nextSlot
      };
    default:
      return {
        heading: 'قدم بعدی پیشنهاد‌شده',
        message: openStep
          ? `بهترین حرکت الان اینه: «${openStep.text}». اگر تموم شد تیکش رو بزن تا با هم بریم سراغ قدم بعد!`
          : 'همه قدم‌ها آماده است! یه تایمر تمرکز بزن و با خیال راحت اجراش کن.',
        actionLabel: 'شروع تمرکز',
        actionType: 'focus-now'
      };
  }
}

export async function askCoachQuestion(question, task, settings) {
  if (settings?.aiEndpoint && settings?.aiApiKey) {
    try {
      const endpoint = settings.aiEndpoint.trim().replace(/\/+$/, '');
      const url = endpoint.endsWith('/chat/completions') ? endpoint : `${endpoint}/chat/completions`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.aiApiKey.trim()}`
        },
        body: JSON.stringify({
          model: settings.aiModel || 'gpt-4o-mini',
          temperature: 0.5,
          messages: [
            {
              role: 'system',
              content: 'تو روزبان هستی؛ دستیار گرم، کوتاه‌گو و عملی به زبان فارسی که در لحظه به کاربر کمک می‌کند کار روزانه‌اش را انجام دهد. پاسخ را حداکثر در ۴ خط و با قدم عملی بنویس.'
            },
            {
              role: 'user',
              content: `کار فعلی: ${task.title}\nیادداشت: ${task.notes || '-'}\nسؤال کاربر: ${question}`
            }
          ]
        })
      });
      if (resp.ok) {
        const data = await resp.json();
        const text = data?.choices?.[0]?.message?.content?.trim();
        if (text) return text;
      }
    } catch (err) {
      console.warn('Coach AI fallback:', err);
    }
  }

  // Smart offline Persian heuristic response
  const q = String(question || '');
  if (/شروع|نمیدونم|نمی‌دونم|کجا/.test(q)) {
    return getCoachAdvice('start', task).message;
  }
  if (/وقت|زمان|دیر|عجله/.test(q)) {
    return 'الان فقط مهم‌ترین بخش «' + task.title + '» رو انجام بده و بقیه جزئیات رو بگذار برای دور دوم. می‌تونی تایمر ۱۵ دقیقه‌ای بزنی تا سرعتت چند برابر بشه.';
  }
  if (/خسته|حوصله|انرژی/.test(q)) {
    return getCoachAdvice('tired', task).message;
  }
  if (/بزرگ|سخت|پیچیده|چجوری/.test(q)) {
    return 'این کار رو به ۳ مرحله ۱۵ دقیقه‌ای تقسیم کن: ۱) آماده‌سازی ابزار، ۲) انجام نسخه پیش‌نویس، ۳) جمع‌بندی و بررسی نهایی. از دکمه «شکستن خودکار به قدم‌ها» هم می‌تونی استفاده کنی.';
  }
  return `برای «${task.title}» بهترین راه الان اینه که یک خروجی کوچیک و مشخص برای ۱۵ دقیقه آینده تعیین کنی (مثلاً تموم کردن یک بخش یا نوشتن یک یادداشت خلاصه) و از دکمه «شروع تمرکز» کمک بگیری.`;
}
