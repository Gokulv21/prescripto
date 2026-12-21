// Custom Web Push & Notification Click handlers imported by Workbox SW
self.addEventListener('push', function (event) {
  var payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (e) {
    payload = { body: event.data ? event.data.text() : 'New update in PreScripto' };
  }

  var base = (self.registration && self.registration.scope) ? self.registration.scope : '/prescripto/';
  var title = payload.title || 'PreScripto';
  var options = {
    body: payload.body || 'You have a new clinic notification.',
    icon: payload.icon || (base + 'logo.png'),
    badge: payload.badge || (base + 'badge-icon.png'),
    tag: payload.tag || ('prescripto-push-' + Date.now()),
    renotify: true,
    vibrate: [200, 100, 200],
    data: {
      url: payload.url || base,
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var base = (self.registration && self.registration.scope) ? self.registration.scope : '/prescripto/';
  var targetUrl = (event.notification.data && event.notification.data.url) || base;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (var i = 0; i < clientList.length; i++) {
        var client = clientList[i];
        if ('focus' in client) {
          client.focus();
          if ('navigate' in client && targetUrl) {
            return client.navigate(targetUrl);
          }
          return client;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
