const CACHE_NAME = 'roozban-v3.0.0';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css',
  './js/utils.js',
  './js/storage.js',
  './js/parser.js',
  './js/coach.js',
  './js/calendar.js',
  './js/gcal-sync.js',
  './js/notifications.js',
  './js/push.js',
  './js/voice.js',
  './js/focus.js',
  './js/app.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-64.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(APP_SHELL).catch(() => {});
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== location.origin) return;

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => caches.match('./index.html'));
    })
  );
});

/* ---------- Real Web Push Event (works when Chrome is closed!) ---------- */
self.addEventListener('push', (event) => {
  let payload = {
    title: 'یادآوری روزبان',
    body: 'وقت بررسی برنامه امروزت هست!',
    taskId: null,
    kind: 'task',
    url: './index.html',
    actionUrl: null,
    syncToken: null
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  const actions = payload.taskId
    ? [
        { action: 'done', title: 'انجام شد' },
        { action: 'snooze', title: '۱۰ دقیقه بعد' },
        { action: 'focus', title: 'شروع تمرکز' }
      ]
    : payload.kind === 'review'
      ? [{ action: 'review', title: 'باز کردن مرور روز' }]
      : payload.kind === 'morning'
        ? [{ action: 'voice', title: 'ثبت صوتی امروز' }]
        : [];

  const options = {
    body: payload.body,
    icon: './icons/icon-192.png',
    badge: './icons/favicon-64.png',
    tag: payload.taskId ? `roozban-${payload.taskId}-${payload.kind}` : `roozban-${payload.kind}`,
    renotify: true,
    requireInteraction: payload.kind === 'start' || payload.kind === 'repeat',
    dir: 'rtl',
    lang: 'fa',
    vibrate: [160, 70, 160, 70, 220],
    data: {
      taskId: payload.taskId,
      kind: payload.kind,
      url: payload.url || './index.html',
      actionUrl: payload.actionUrl || null,
      syncToken: payload.syncToken || null
    },
    actions
  };

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

/* ---------- Notification Click & Direct Background Actions ---------- */
self.addEventListener('notificationclick', (event) => {
  const action = event.action || 'open';
  const data = event.notification.data || {};
  event.notification.close();

  const backgroundTaskAction =
    (action === 'done' || action === 'snooze') && data.actionUrl && data.taskId
      ? fetch(data.actionUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(data.syncToken ? { 'x-sync-token': data.syncToken } : {})
          },
          body: JSON.stringify({ action, taskId: data.taskId })
        }).catch(() => {})
      : Promise.resolve();

  event.waitUntil(
    Promise.all([
      backgroundTaskAction,
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
        const targetClient = clients.find((c) => 'focus' in c);
        if (targetClient) {
          targetClient.postMessage({
            type: 'NOTIFICATION_ACTION',
            action,
            taskId: data.taskId || null,
            kind: data.kind || 'task'
          });
          if (action === 'done' || action === 'snooze') return null;
          return targetClient.focus();
        }
        if (action === 'done' || action === 'snooze') return null;
        if (self.clients.openWindow) {
          const hash =
            action === 'focus'
              ? '#focus'
              : action === 'review'
                ? '#review'
                : action === 'voice'
                  ? '#voice'
                  : '';
          return self.clients.openWindow(`./index.html${hash}`);
        }
      })
    ])
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SHOW_NOTIFICATION') {
    const { title, options } = event.data;
    self.registration.showNotification(title, options);
  }
});
