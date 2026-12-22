/* =========================================================
   روزبان — Web Push Subscription & Backend Sync Client
   Connects the PWA to the optional Roozban Node.js backend
   for OS-level Android background reminders & Telegram sync
   ========================================================= */

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function normalizeServerUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function buildHeaders(syncToken) {
  const headers = { 'Content-Type': 'application/json' };
  if (syncToken && syncToken.trim()) {
    headers['x-sync-token'] = syncToken.trim();
  }
  return headers;
}

export function isPushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export async function getActivePushSubscription() {
  if (!isPushSupported()) return null;
  try {
    const reg = await navigator.serviceWorker.ready;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function checkBackendHealth(serverUrl) {
  const base = normalizeServerUrl(serverUrl);
  if (!base) return { ok: false, error: 'آدرس سرور وارد نشده.' };
  try {
    const resp = await fetch(`${base}/api/health`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return await resp.json();
  } catch (err) {
    return { ok: false, error: err.message || 'اتصال به سرور برقرار نشد.' };
  }
}

export async function subscribeWebPush({ serverUrl, syncToken, state }) {
  const base = normalizeServerUrl(serverUrl);
  if (!base) throw new Error('ابتدا آدرس سرور بک‌اند را وارد کن.');
  if (!isPushSupported()) throw new Error('این مرورگر از Web Push پشتیبانی نمی‌کند.');

  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('مجوز نوتیفیکیشن داده نشد.');

  const keyResp = await fetch(`${base}/api/vapid-public-key`);
  if (!keyResp.ok) throw new Error('دریافت کلید VAPID از سرور ناموفق بود.');
  const { publicKey } = await keyResp.json();
  if (!publicKey) throw new Error('کلید عمومی VAPID روی سرور تنظیم نشده.');

  const reg = await navigator.serviceWorker.ready;
  let subscription = await reg.pushManager.getSubscription();
  if (!subscription) {
    subscription = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey)
    });
  }

  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Tehran';

  const saveResp = await fetch(`${base}/api/subscribe`, {
    method: 'POST',
    headers: buildHeaders(syncToken),
    body: JSON.stringify({
      subscription,
      timeZone,
      settings: {
        preReminderMin: state.settings.preReminderMin,
        morningPlanTime: state.settings.morningPlanTime,
        eveningReviewTime: state.settings.eveningReviewTime,
        quietStart: state.settings.quietStart,
        quietEnd: state.settings.quietEnd
      }
    })
  });

  if (!saveResp.ok) {
    const errBody = await saveResp.json().catch(() => ({}));
    throw new Error(errBody.error || 'ثبت اشتراک پوش روی سرور ناموفق بود.');
  }

  return subscription;
}

export async function unsubscribeWebPush({ serverUrl, syncToken }) {
  const sub = await getActivePushSubscription();
  if (!sub) return false;
  const endpoint = sub.endpoint;
  await sub.unsubscribe().catch(() => {});

  const base = normalizeServerUrl(serverUrl);
  if (base) {
    await fetch(`${base}/api/unsubscribe`, {
      method: 'POST',
      headers: buildHeaders(syncToken),
      body: JSON.stringify({ endpoint })
    }).catch(() => {});
  }
  return true;
}

export async function syncTasksToServer({ serverUrl, syncToken, state }) {
  const base = normalizeServerUrl(serverUrl);
  if (!base) return { ok: false, skipped: true };
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Tehran';

  const resp = await fetch(`${base}/api/sync`, {
    method: 'POST',
    headers: buildHeaders(syncToken),
    body: JSON.stringify({
      tasks: state.tasks,
      snoozes: state.snoozes,
      timeZone,
      settings: {
        preReminderMin: state.settings.preReminderMin,
        morningPlanTime: state.settings.morningPlanTime,
        eveningReviewTime: state.settings.eveningReviewTime,
        quietStart: state.settings.quietStart,
        quietEnd: state.settings.quietEnd
      }
    })
  });

  if (!resp.ok) {
    const errBody = await resp.json().catch(() => ({}));
    throw new Error(errBody.error || 'همگام‌سازی ناموفق بود.');
  }
  return await resp.json();
}

export async function pullTasksFromServer({ serverUrl, syncToken }) {
  const base = normalizeServerUrl(serverUrl);
  if (!base) return { ok: false, skipped: true };

  const resp = await fetch(`${base}/api/tasks`, {
    method: 'GET',
    headers: buildHeaders(syncToken)
  });

  if (!resp.ok) {
    const errBody = await resp.json().catch(() => ({}));
    throw new Error(errBody.error || 'دریافت کارها از سرور ناموفق بود.');
  }
  return await resp.json();
}

export async function triggerServerTestPush({ serverUrl, syncToken }) {
  const base = normalizeServerUrl(serverUrl);
  if (!base) throw new Error('ابتدا آدرس سرور بک‌اند را وارد کن.');

  const resp = await fetch(`${base}/api/push-test`, {
    method: 'POST',
    headers: buildHeaders(syncToken)
  });

  if (!resp.ok) {
    const errBody = await resp.json().catch(() => ({}));
    throw new Error(errBody.error || 'ارسال پوش تستی ناموفق بود.');
  }
  return await resp.json();
}
