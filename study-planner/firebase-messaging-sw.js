/* =========================================================
   FIREBASE MESSAGING SERVICE WORKER
   Receives FCM background pushes and shows notifications
   even when the site is completely closed.
   ========================================================= */

importScripts("https://www.gstatic.com/firebasejs/10.12.0/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/10.12.0/firebase-messaging-compat.js");

firebase.initializeApp({
    apiKey:            "AIzaSyA6F4-fepngJVrQbBNBIX3LPPskx5F9yj8",
    authDomain:        "study-planner-db627.firebaseapp.com",
    projectId:         "study-planner-db627",
    storageBucket:     "study-planner-db627.firebasestorage.app",
    messagingSenderId: "606495401869",
    appId:             "1:606495401869:web:916e5da17fec4963d23fc4"
});

const messaging = firebase.messaging();

/* ── Background message handler ──────────────────────────── */
messaging.onBackgroundMessage((payload) => {
    console.log("[SW] Background push received:", payload);

    const title = payload.notification?.title
        || `⏰ Study Reminder: ${payload.data?.taskName || "Task"}`;
    const body  = payload.notification?.body
        || `📖 ${payload.data?.subject || "Study"} | ⚡ ${payload.data?.priority || "Medium"} Priority`;

    /* Show the notification with full alarm-style options */
    self.registration.showNotification(title, {
        body,
        icon:               "/icon.png",
        badge:              "/icon.png",
        tag:                payload.data?.taskId ? `reminder_${payload.data.taskId}` : "study-reminder",
        requireInteraction: true,          // stays on screen until user acts
        vibrate:            [300, 100, 300, 100, 300, 100, 300],
        silent:             false,         // plays device default notification sound
        data: {
            url:       payload.data?.clickUrl || "https://study-planner-db627.web.app",
            taskId:    payload.data?.taskId   || "",
            playAlarm: payload.data?.playAlarm === "true"
        },
        actions: [
            { action: "open",    title: "📖 Open App"  },
            { action: "dismiss", title: "✖  Dismiss"   }
        ]
    });
});

/* ── Notification click handler ─────────────────────────── */
self.addEventListener("notificationclick", (event) => {
    event.notification.close();

    if (event.action === "dismiss") return;

    const targetUrl = event.notification.data?.url
        || "https://study-planner-db627.web.app";

    event.waitUntil(
        clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
            /* If app is already open, focus it */
            for (const client of clientList) {
                if (client.url.startsWith("https://study-planner-db627.web.app") && "focus" in client) {
                    /* Post message so the open tab plays the alarm sound */
                    client.postMessage({ type: "PLAY_ALARM", taskId: event.notification.data?.taskId });
                    return client.focus();
                }
            }
            /* Otherwise open a new tab */
            return clients.openWindow(targetUrl + "?alarm=1");
        })
    );
});
