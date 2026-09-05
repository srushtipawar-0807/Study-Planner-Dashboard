/**
 * STUDY PLANNER — REMINDER SENDER (Free, GitHub Actions)
 * -------------------------------------------------------
 * Reads tasks from Firestore, finds ones due "right now"
 * (within a 5-min window), sends FCM push notifications.
 *
 * Runs every 5 minutes via GitHub Actions (100% free).
 */

const admin = require("firebase-admin");

/* ── 1. Init Firebase from GitHub Secret ─────────────────── */
const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);

admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    projectId:  serviceAccount.project_id
});

const db  = admin.firestore();
const fcm = admin.messaging();

/* ── 2. Get current IST time ─────────────────────────────── */
function getISTDateTime() {
    const now = new Date();
    const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);

    const yyyy = ist.getUTCFullYear();
    const mo   = String(ist.getUTCMonth() + 1).padStart(2, "0");
    const dd   = String(ist.getUTCDate()).padStart(2, "0");
    const hh   = String(ist.getUTCHours()).padStart(2, "0");
    const mm   = String(ist.getUTCMinutes()).padStart(2, "0");

    return {
        date: `${yyyy}-${mo}-${dd}`,
        time: `${hh}:${mm}`
    };
}

/* ── 3. Build list of times to check (current + past 4 min) ─
   Because the cron runs every 5 min, we check a 5-min window
   so no reminder is ever missed.                              */
function getTimeWindow() {
    const times = [];
    const now = new Date();
    const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);

    for (let i = 0; i < 5; i++) {
        const t = new Date(ist.getTime() - i * 60 * 1000);
        const hh = String(t.getUTCHours()).padStart(2, "0");
        const mm = String(t.getUTCMinutes()).padStart(2, "0");
        times.push(`${hh}:${mm}`);
    }
    return times;
}

/* ── 4. Main ─────────────────────────────────────────────── */
async function main() {
    const { date, time } = getISTDateTime();
    const timeWindow = getTimeWindow();

    console.log(`[Reminders] Checking for ${date}, times: ${timeWindow.join(", ")}`);

    try {
        /* Get all FCM tokens */
        const tokensSnap = await db.collection("fcmTokens").get();
        if (tokensSnap.empty) {
            console.log("[Reminders] No device tokens registered. Done.");
            process.exit(0);
        }

        const tokens = tokensSnap.docs.map(d => d.data().token).filter(Boolean);
        if (tokens.length === 0) {
            console.log("[Reminders] Token list empty. Done.");
            process.exit(0);
        }

        console.log(`[Reminders] Found ${tokens.length} device token(s).`);

        /* Get all tasks for today that are not done and not yet notified */
        const tasksSnap = await db.collection("tasks")
            .where("date",      "==", date)
            .where("completed", "==", false)
            .where("notified",  "==", false)
            .get();

        if (tasksSnap.empty) {
            console.log("[Reminders] No pending tasks for today.");
            process.exit(0);
        }

        let sent = 0;

        for (const taskDoc of tasksSnap.docs) {
            const task   = taskDoc.data();
            const taskId = taskDoc.id;

            /* Only fire if reminder time is in our 5-min window */
            if (!task.reminderTime || !timeWindow.includes(task.reminderTime)) continue;

            /* Prevent duplicate: check localStorage equivalent in Firestore */
            console.log(`[Reminders] Sending reminder for: "${task.name}" at ${task.reminderTime}`);

            const multicastMsg = {
                tokens,
                notification: {
                    title: `⏰ Study Reminder: ${task.name}`,
                    body:  `📖 ${task.subject || "Study"}  |  ⚡ ${task.priority || "Medium"} Priority\nTime to start studying now!`
                },
                data: {
                    taskId:       taskId,
                    taskName:     String(task.name     || ""),
                    subject:      String(task.subject  || ""),
                    priority:     String(task.priority || "Medium"),
                    reminderTime: String(task.reminderTime),
                    playAlarm:    "true",
                    clickUrl:     "https://study-planner-db627.web.app"
                },
                android: {
                    priority: "high",
                    notification: { sound: "default", channelId: "study_reminders" }
                },
                apns: {
                    payload: { aps: { sound: "default", badge: 1 } }
                },
                webpush: {
                    headers: { Urgency: "high" },
                    notification: {
                        requireInteraction: true,
                        vibrate:  [300, 100, 300, 100, 300],
                        tag:      `reminder_${taskId}`,
                        actions:  [
                            { action: "open",    title: "📖 Open App" },
                            { action: "dismiss", title: "✖ Dismiss"  }
                        ]
                    },
                    fcmOptions: { link: "https://study-planner-db627.web.app" }
                }
            };

            /* Send FCM multicast */
            const response = await fcm.sendEachForMulticast(multicastMsg);
            console.log(`[Reminders] "${task.name}": ${response.successCount} ok, ${response.failureCount} failed`);

            /* Remove invalid tokens */
            const cleanup = [];
            response.responses.forEach((resp, idx) => {
                if (!resp.success) {
                    const code = resp.error?.code;
                    if (
                        code === "messaging/invalid-registration-token" ||
                        code === "messaging/registration-token-not-registered"
                    ) {
                        cleanup.push(db.collection("fcmTokens").doc(tokens[idx]).delete());
                    }
                }
            });
            if (cleanup.length) await Promise.all(cleanup);

            /* Mark task as notified so it doesn't fire again */
            await db.collection("tasks").doc(taskId).update({ notified: true });
            sent++;
        }

        console.log(`[Reminders] Done. ${sent} reminder(s) sent.`);

    } catch (err) {
        console.error("[Reminders] Error:", err);
        process.exit(1);
    }

    process.exit(0);
}

main();
