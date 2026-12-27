/* 叠Buff 虚拟币 K 线 · iPhone PWA Web Push Service Worker */

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: '🔔 叠Buff 信号提醒', body: event.data ? event.data.text() : '' };
  }
  const title = data.title || '🔔 叠Buff 虚拟币信号';
  const options = {
    body: data.body || '点击查看最新 4H/1H/15m 图表与进场详情',
    icon: '/icon-crypto-192.png',
    badge: '/icon-crypto-192.png',
    tag: data.tag || 'buff-crypto-signal',
    renotify: true,
    requireInteraction: false,
    data: {
      url: data.url || '/m',
      symbol: data.symbol || '',
      tradeId: data.tradeId || '',
    },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = event.notification?.data?.url || '/m';
  const targetUrl = new URL(rawUrl, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.includes('/m') && 'focus' in client) {
          return client.navigate(targetUrl).then(() => client.focus()).catch(() => client.focus());
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
