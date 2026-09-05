
/* =========================================================
   STUDY PLANNER — MAIN SCRIPT
   Clean, no duplicates, all stages 1–7 implemented
========================================================= */


/* =========================================================
   FIREBASE INITIALIZATION (compat SDK)
========================================================= */

const firebaseConfig = {
    apiKey: "AIzaSyA6F4-fepngJVrQbBNBIX3LPPskx5F9yj8",
    authDomain: "study-planner-db627.firebaseapp.com",
    projectId: "study-planner-db627",
    storageBucket: "study-planner-db627.firebasestorage.app",
    messagingSenderId: "606495401869",
    appId: "1:606495401869:web:916e5da17fec4963d23fc4"
};

firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();

console.log("Firebase connected successfully!");


/* =========================================================
   FIREBASE CLOUD MESSAGING SETUP
========================================================= */

const VAPID_KEY = "BFi3UTxzXC9feXZT6092qGuYeUowPnLRyDUcruQhCDBD9PUZxTfU2QUgCwB6xDoLaZZ0Y5JA9NCYj8L_6xhK4WQ";
let messaging = null;
let fcmToken = null;

/** Register SW + initialise FCM + request permission */
async function initNotifications() {
    // Service workers need https:// or localhost
    console.log("Notification check:");
    console.log("Current URL:", window.location.href);
    console.log("Service Worker supported:", 'serviceWorker' in navigator);
    console.log("Notification supported:", 'Notification' in window);

    if (!('serviceWorker' in navigator)) {
        console.warn("Service Workers are not supported in this browser.");
        return;
    }

    if (!('Notification' in window)) {
        console.warn("Notifications are not supported in this browser.");
        return;
    }

    try {
        // 1️⃣ Register the Firebase Messaging Service Worker
        const swReg = await navigator.serviceWorker.register("./firebase-messaging-sw.js");
        console.log("[FCM] Service Worker registered:", swReg);

        // 2️⃣ Initialise Firebase Messaging
        messaging = firebase.messaging();

        // 3️⃣ Request notification permission
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
            console.warn("[FCM] Notification permission denied.");
            showToast("🔕 Notifications blocked. Enable them in browser settings.", "error", 5000);
            return;
        }

        // 4️⃣ Get FCM token
        try {
            fcmToken = await messaging.getToken({
                vapidKey: VAPID_KEY,
                serviceWorkerRegistration: swReg
            });

            console.log("[FCM] Token:", fcmToken);

        } catch (tokenError) {
            console.warn("[FCM] Push token unavailable:", tokenError.message);

            // Website आणि local reminders तरीही काम करतील
            fcmToken = null;
        }

        // 5️⃣ Save token to Firestore (so a Cloud Function can target this device)
        if (fcmToken) {
            await db.collection("fcmTokens").doc(fcmToken).set({
                token: fcmToken,
                createdAt: new Date().toISOString(),
                userAgent: navigator.userAgent
            });
            localStorage.setItem("fcmToken", fcmToken);
        }

        // 6️⃣ Handle foreground messages (site is open)
        messaging.onMessage((payload) => {
            console.log("[FCM] Foreground message:", payload);
            const title = payload.notification?.title || "📚 Study Reminder";
            const body = payload.notification?.body || "Time to study!";
            showToast(`🔔 ${title} — ${body}`, "success", 8000);
            // Also show native notification
            if (Notification.permission === "granted") {
                new Notification(title, { body, icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>📚</text></svg>" });
            }
        });

        showToast("🔔 Notifications enabled! You'll be reminded on time.", "success", 4000);
    } catch (err) {
        console.error("[FCM] Notification setup failed:", err);
    }
}


/* =========================================================
   LOCAL REMINDER SCHEDULER
   Fires every 60 seconds — triggers Notification API when
   site is open and it's exactly the reminder time.
========================================================= */

function scheduleLocalReminders() {
    // 1) Fire missed reminders immediately on load (device was off or browser was closed)
    fireMissedReminders();
    // 2) Run current-time check immediately
    checkAndFireReminders();
    // 3) Then keep checking every 30 seconds
    setInterval(checkAndFireReminders, 30 * 1000);
}


/**
 * MISSED REMINDERS — runs ONCE on page load.
 * Finds all tasks whose reminder date+time has ALREADY PASSED
 * but were never notified (notified !== true).
 * Fires them all immediately so user sees them when device wakes up.
 */
async function fireMissedReminders() {
    if (Notification.permission !== "granted") return;
    try {
        const snapshot = await db.collection("tasks").get();
        const allTasks = snapshot.docs.map(d => ({ ...d.data(), id: String(d.id) }));  // id AFTER spread to always override stored numeric id
        const now = new Date();
        let missedCount = 0;

        for (const task of allTasks) {
            if (!task.reminderTime || task.completed || task.notified === true) continue;

            // Build a Date from task.date + task.reminderTime
            const [rh, rm] = task.reminderTime.split(":").map(Number);
            const taskDateTime = new Date(task.date + "T00:00:00");
            taskDateTime.setHours(rh, rm, 0, 0);

            // If reminder time is in the past → it was MISSED
            if (taskDateTime < now) {
                // Prevent duplicates
                const notifKey = `notified_${task.id}_${task.reminderTime}`;
                if (localStorage.getItem(notifKey)) continue;
                localStorage.setItem(notifKey, "1");

                // Calculate how long ago it was missed
                const diffMs = now - taskDateTime;
                const diffMin = Math.floor(diffMs / 60000);
                let agoText = "";
                if (diffMin < 60) agoText = `${diffMin} min ago`;
                else if (diffMin < 1440) agoText = `${Math.floor(diffMin / 60)} hr ago`;
                else agoText = `${Math.floor(diffMin / 1440)} day(s) ago`;

                // Fire notification
                new Notification(`⏰ Missed Reminder: ${task.name}`, {
                    body: `📖 ${task.subject} | ⚡ ${task.priority}\nWas due ${agoText}. Time to study now!`,
                    icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>📚</text></svg>",
                    requireInteraction: true,
                    tag: `missed_${task.id}`
                });

                // Mark in Firestore
                db.collection("tasks").doc(String(task.id)).update({ notified: true }).catch(() => { });
                missedCount++;
            }
        }

        if (missedCount > 0) {
            showToast(`⏰ You have ${missedCount} missed reminder${missedCount > 1 ? "s" : ""}! Check your notifications.`, "error", 8000);
        }
    } catch (e) {
        console.warn("[MissedReminders] Error:", e);
    }
}


/**
 * LIVE REMINDER — runs every 30 seconds.
 * Checks if any task's reminder time matches RIGHT NOW.
 */
async function checkAndFireReminders() {
    // Always reload fresh tasks from Firestore
    try {
        const snapshot = await db.collection("tasks").get();
        const freshTasks = snapshot.docs.map(d => ({ ...d.data(), id: String(d.id) }));  // id AFTER spread to always override stored numeric id

        const now = new Date();
        const hh = String(now.getHours()).padStart(2, "0");
        const mm = String(now.getMinutes()).padStart(2, "0");
        const today = getLocalDateString(now);
        const currentTime = `${hh}:${mm}`;

        // Also check 1 minute ago (catches cases where page opened mid-minute)
        const prev = new Date(now - 60000);
        const prevTime = `${String(prev.getHours()).padStart(2, "0")}:${String(prev.getMinutes()).padStart(2, "0")}`;

        freshTasks.forEach(task => {
            if (!task.reminderTime || task.completed) return;

            const isNow = task.reminderTime === currentTime && task.date === today;
            const isPrev = task.reminderTime === prevTime && task.date === today;

            if (!isNow && !isPrev) return;

            // Prevent duplicate notifications using localStorage
            const notifKey = `notified_${task.id}_${task.reminderTime}`;
            if (localStorage.getItem(notifKey)) return;
            localStorage.setItem(notifKey, "1");

            // 🔊 Play alarm beep
            playAlarmSound();

            // 🔔 Show browser notification
            if (Notification.permission === "granted") {
                new Notification(`📚 Study Reminder: ${task.name}`, {
                    body: `📖 ${task.subject}  |  ⚡ Priority: ${task.priority}\nTime to start studying!`,
                    icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>📚</text></svg>",
                    requireInteraction: true,
                    tag: String(task.id)
                });
            }

            // 🍞 In-app toast
            showToast(`🔔 Reminder: "${task.name}" — time to study!`, "success", 10000);

            // Mark as notified in Firestore
            db.collection("tasks").doc(String(task.id)).update({ notified: true }).catch(() => { });
        });
    } catch (e) {
        console.warn("[Reminder] Could not check tasks:", e);
    }
}


/* =========================================================
   CONSTANTS
========================================================= */

const STUDENT_NAME = "Srushti";


/* =========================================================
   QUOTES DATA
========================================================= */

const quotes = [
    { text: "The secret of getting ahead is getting started.", author: "Mark Twain" },
    { text: "Success is the sum of small efforts, repeated day in and day out.", author: "Robert Collier" },
    { text: "Don't watch the clock; do what it does. Keep going.", author: "Sam Levenson" },
    { text: "The expert in anything was once a beginner.", author: "Helen Hayes" },
    { text: "Education is the most powerful weapon you can use to change the world.", author: "Nelson Mandela" },
    { text: "Believe you can and you're halfway there.", author: "Theodore Roosevelt" },
    { text: "It does not matter how slowly you go as long as you do not stop.", author: "Confucius" },
    { text: "Push yourself, because no one else is going to do it for you.", author: "" },
    { text: "Great things never come from comfort zones.", author: "" },
    { text: "Dream it. Wish it. Do it.", author: "" },
    { text: "The harder you work for something, the greater you'll feel when you achieve it.", author: "" },
    { text: "Don't stop when you're tired. Stop when you're done.", author: "" },
    { text: "Wake up with determination. Go to bed with satisfaction.", author: "" },
    { text: "It's going to be hard, but hard is not impossible.", author: "" },
    { text: "Don't wish it were easier; wish you were better.", author: "Jim Rohn" },
    { text: "The beautiful thing about learning is that nobody can take it away from you.", author: "B.B. King" },
    { text: "Strive for progress, not perfection.", author: "" },
    { text: "Consistency beats intensity. Show up every day.", author: "" },
    { text: "Small progress every day leads to big results.", author: "" },
    { text: "Your future is created by what you do today, not tomorrow.", author: "" }
];


/* =========================================================
   QUIZ DATA
========================================================= */

const quizData = {
    os: {
        title: "Operating System",
        icon: "💻",
        units: {
            1: {
                name: "Introduction to OS",
                easy: [
                    { q: "What is an Operating System?", options: ["A hardware device", "System software that manages hardware and software resources", "A programming language", "A web browser"], answer: 1 },
                    { q: "Which of the following is an OS?", options: ["Python", "Windows", "HTML", "MySQL"], answer: 1 },
                    { q: "What is the main purpose of an OS?", options: ["Gaming", "Resource management", "Web browsing", "Printing"], answer: 1 },
                    { q: "Which is a mobile operating system?", options: ["Windows XP", "Ubuntu", "Android", "MS-DOS"], answer: 2 },
                    { q: "OS acts as an interface between?", options: ["User and hardware", "Two computers", "Printer and scanner", "RAM and ROM"], answer: 0 }
                ],
                moderate: [
                    { q: "Which type of OS allows multiple users simultaneously?", options: ["Batch OS", "Single-user OS", "Time-sharing OS", "Embedded OS"], answer: 2 },
                    { q: "What is a kernel?", options: ["A type of virus", "Core part of OS that manages system resources", "A programming language", "An output device"], answer: 1 },
                    { q: "Which OS type is used in ATM machines?", options: ["Distributed OS", "Real-time OS", "Batch OS", "Network OS"], answer: 1 },
                    { q: "System calls provide an interface between?", options: ["User and OS", "Process and kernel", "CPU and memory", "Input and output"], answer: 1 },
                    { q: "Which is NOT a function of an OS?", options: ["Memory management", "Process management", "Compiling code", "File management"], answer: 2 }
                ],
                hard: [
                    { q: "In a microkernel architecture, which runs in user space?", options: ["Scheduler", "Device drivers", "Interrupt handler", "Memory manager"], answer: 1 },
                    { q: "Which system call is used to create a new process in Unix?", options: ["exec()", "fork()", "init()", "spawn()"], answer: 1 },
                    { q: "What is the difference between a monolithic and microkernel?", options: ["Monolithic is smaller", "Microkernel runs all services in kernel space", "Monolithic runs all services in kernel space", "No difference"], answer: 2 },
                    { q: "What is a hypervisor?", options: ["A type of virus", "Software that creates and manages virtual machines", "A CPU register", "A file system"], answer: 1 },
                    { q: "Which interrupt has highest priority?", options: ["Software interrupt", "I/O interrupt", "Power failure interrupt", "Timer interrupt"], answer: 2 }
                ]
            },
            2: {
                name: "Process Management",
                easy: [
                    { q: "What is a process?", options: ["A file on disk", "A program in execution", "A hardware component", "A folder"], answer: 1 },
                    { q: "Which is NOT a process state?", options: ["Ready", "Running", "Blocked", "Compiling"], answer: 3 },
                    { q: "What does CPU scheduling do?", options: ["Manages files", "Decides which process runs next", "Formats disk", "Manages network"], answer: 1 },
                    { q: "A process in 'Ready' state is waiting for?", options: ["I/O", "CPU", "Memory", "Disk space"], answer: 1 },
                    { q: "What is a PCB?", options: ["Process Control Block", "Program Code Block", "Primary Cache Buffer", "Parallel Computing Board"], answer: 0 }
                ],
                moderate: [
                    { q: "Which scheduling algorithm gives minimum average waiting time?", options: ["FCFS", "SJF", "Round Robin", "Priority"], answer: 1 },
                    { q: "What is context switching?", options: ["Switching between apps", "Saving/loading process state when switching CPU", "Changing OS", "Rebooting"], answer: 1 },
                    { q: "In Round Robin scheduling, what determines how long a process runs?", options: ["Priority", "Time quantum", "Arrival time", "Burst time"], answer: 1 },
                    { q: "What is starvation in CPU scheduling?", options: ["Process runs too long", "Process never gets CPU time", "CPU overheats", "Memory overflow"], answer: 1 },
                    { q: "What is a thread?", options: ["A lightweight process", "A heavy process", "A file type", "A CPU register"], answer: 0 }
                ],
                hard: [
                    { q: "What is the convoy effect in FCFS?", options: ["All processes finish at once", "Short processes wait behind a long process", "CPU becomes idle", "Processes run in parallel"], answer: 1 },
                    { q: "In multilevel feedback queue scheduling, a process can?", options: ["Only stay in one queue", "Move between queues based on behavior", "Only move up", "Never change priority"], answer: 1 },
                    { q: "What problem does aging solve?", options: ["Deadlock", "Starvation", "Thrashing", "Fragmentation"], answer: 1 },
                    { q: "What is the difference between preemptive and non-preemptive scheduling?", options: ["Preemptive can interrupt running processes", "Non-preemptive can interrupt running processes", "No difference", "Preemptive is always slower"], answer: 0 },
                    { q: "Calculate avg waiting time for SJF: P1=6, P2=8, P3=7, P4=3 (all arrive at 0)", options: ["7.0", "7.75", "6.25", "5.25"], answer: 2 }
                ]
            },
            3: {
                name: "Memory Management",
                easy: [
                    { q: "What is RAM?", options: ["Read Access Memory", "Random Access Memory", "Run Application Memory", "Real-time Active Module"], answer: 1 },
                    { q: "What is virtual memory?", options: ["Extra RAM", "Using disk space as memory extension", "Cloud storage", "Cache memory"], answer: 1 },
                    { q: "What is paging?", options: ["Dividing memory into fixed-size blocks", "Printing pages", "Reading books", "Scrolling screen"], answer: 0 },
                    { q: "What is fragmentation?", options: ["Breaking files", "Wasted memory space", "Disk formatting", "File deletion"], answer: 1 },
                    { q: "Which memory is fastest?", options: ["Hard disk", "RAM", "Cache", "SSD"], answer: 2 }
                ],
                moderate: [
                    { q: "What is the difference between internal and external fragmentation?", options: ["Internal: wasted space inside allocated block; External: scattered free space", "They are the same", "Internal is worse", "External only happens in paging"], answer: 0 },
                    { q: "Which page replacement algorithm is optimal?", options: ["FIFO", "LRU", "Optimal (OPT)", "Random"], answer: 2 },
                    { q: "What is a page fault?", options: ["A hardware error", "Requested page not in memory", "Page is corrupted", "Printer error"], answer: 1 },
                    { q: "What is segmentation?", options: ["Dividing memory into variable-size logical units", "Dividing memory into equal pages", "Compressing memory", "Formatting disk"], answer: 0 },
                    { q: "What is swapping?", options: ["Moving processes between main memory and disk", "Exchanging two files", "Trading data", "Switching users"], answer: 0 }
                ],
                hard: [
                    { q: "What is Belady's anomaly?", options: ["More frames cause fewer page faults", "More frames cause more page faults in FIFO", "LRU is always better", "OPT causes anomalies"], answer: 1 },
                    { q: "What is thrashing?", options: ["CPU is idle", "System spends more time paging than executing", "Memory overflow", "Disk failure"], answer: 1 },
                    { q: "In demand paging, pages are loaded?", options: ["All at once", "Only when needed (on page fault)", "Randomly", "In alphabetical order"], answer: 1 },
                    { q: "What is a TLB (Translation Lookaside Buffer)?", options: ["A type of RAM", "Cache for page table entries", "A CPU register", "A disk buffer"], answer: 1 },
                    { q: "Working set model helps prevent?", options: ["Deadlock", "Thrashing", "Starvation", "Fragmentation"], answer: 1 }
                ]
            },
            4: {
                name: "Memory Management",
                easy: [
                    { q: "What is partitioning in memory management?", options: ["Dividing memory into sections for processes", "Deleting files", "Formatting the hard drive", "Scheduling CPU tasks"], answer: 0 },
                    { q: "Which of the following is a free space management technique?", options: ["Linked List", "FIFO", "Round Robin", "SJF"], answer: 0 },
                    { q: "What is swapping?", options: ["Moving processes between main memory and disk", "Exchanging two files", "Trading data between users", "Switching monitors"], answer: 0 },
                    { q: "What is a Page Fault?", options: ["A hardware error", "When a requested page is not currently in memory", "When a page is corrupted", "A printer error"], answer: 1 },
                    { q: "Which is a Page Replacement Algorithm?", options: ["First In First Out (FIFO)", "Shortest Job First (SJF)", "Round Robin (RR)", "Banker's Algorithm"], answer: 0 }
                ],
                moderate: [
                    { q: "What is fragmentation?", options: ["Wasted memory space", "Breaking files into pieces", "Disk formatting process", "A type of virus"], answer: 0 },
                    { q: "Which partition allocation algorithm allocates the smallest hole that is big enough?", options: ["First fit", "Best fit", "Worst fit", "Next fit"], answer: 1 },
                    { q: "What is compaction used for?", options: ["To compress files", "To shuffle memory contents to place all free memory together in one large block", "To speed up the CPU", "To encrypt data"], answer: 1 },
                    { q: "Which is a non-contiguous memory management technique?", options: ["Fixed Partitioning", "Variable Partitioning", "Paging", "Single contiguous allocation"], answer: 2 },
                    { q: "What is demand paging in Virtual Memory?", options: ["Loading all pages of a process into memory at startup", "Loading pages into memory only when they are needed", "Paging out all memory to disk", "A way to demand more RAM from the OS"], answer: 1 }
                ],
                hard: [
                    { q: "How does a Bit map work in free space management?", options: ["Each block is represented by a bit (0 for free, 1 for allocated)", "It uses a map image to find free blocks", "It links free blocks together using pointers", "It counts the number of free blocks"], answer: 0 },
                    { q: "What is the main difference between Paging and Segmentation?", options: ["Paging divides memory into fixed-size blocks, Segmentation divides into variable-size logical blocks", "Paging is faster than Segmentation", "Segmentation causes internal fragmentation, Paging causes external", "There is no difference"], answer: 0 },
                    { q: "Which page replacement algorithm replaces the page that will not be used for the longest period of time?", options: ["FIFO", "LRU (Least Recently Used)", "Optimal", "LFU"], answer: 2 },
                    { q: "What is the Worst-fit allocation strategy?", options: ["Allocating the smallest hole", "Allocating the largest available hole", "Allocating the first available hole", "Randomly allocating a hole"], answer: 1 },
                    { q: "What causes Internal Fragmentation?", options: ["When total memory space exists to satisfy a request, but it is not contiguous", "When memory allocated to a process is slightly larger than requested memory", "When the CPU is too slow", "When swapping is disabled"], answer: 1 }
                ]
            },
            5: {
                name: "File Management",
                easy: [
                    { q: "What is a file attribute?", options: ["File content", "Information like name, size, type, and protection", "A file operation", "A type of storage device"], answer: 1 },
                    { q: "Which of the following is a basic file operation?", options: ["Read", "Compile", "Boot", "Format"], answer: 0 },
                    { q: "What is sequential access?", options: ["Accessing records in no particular order", "Accessing records one after another in order", "Accessing memory directly", "Accessing the internet"], answer: 1 },
                    { q: "Which is a common directory structure?", options: ["Tree structured", "Round Robin", "First in First out", "Star structured"], answer: 0 },
                    { q: "What does 'Direct Access' to a file mean?", options: ["Accessing via a network", "Reading and writing records rapidly in no particular order", "Reading files sequentially from beginning to end", "Directly changing file permissions"], answer: 1 }
                ],
                moderate: [
                    { q: "Which file allocation method requires contiguous blocks on the disk?", options: ["Linked allocation", "Indexed allocation", "Contiguous allocation", "Scattered allocation"], answer: 2 },
                    { q: "What is a major disadvantage of contiguous allocation?", options: ["It is very slow", "It suffers from external fragmentation", "It doesn't support sequential access", "It requires too much RAM"], answer: 1 },
                    { q: "How does linked allocation work?", options: ["Each file is a linked list of disk blocks, which can be scattered anywhere", "All blocks must be together", "It uses an index block to point to data blocks", "It only works on tape drives"], answer: 0 },
                    { q: "What is a Two-level directory structure?", options: ["A single directory for all users", "A separate directory for each user (UFD) under a master directory (MFD)", "An infinite tree of directories", "A directory that only holds two files"], answer: 1 },
                    { q: "Which access method is typically used for tapes?", options: ["Direct access", "Indexed access", "Sequential access", "Random access"], answer: 2 }
                ],
                hard: [
                    { q: "What problem does Indexed Allocation solve over Linked Allocation?", options: ["It reduces file size", "It supports efficient direct access by keeping all pointers in an index block", "It increases external fragmentation", "It requires less disk space"], answer: 1 },
                    { q: "In a Tree-Structured Directory, what is an absolute path name?", options: ["A path starting from the current directory", "A path starting from the root directory", "The shortest possible path", "A path containing only file names"], answer: 1 },
                    { q: "What happens during the 'Truncate' file operation?", options: ["The file is deleted completely", "The file's contents are erased but its attributes are kept", "The file is compressed", "The file is copied"], answer: 1 },
                    { q: "Why might a system use a File Allocation Table (FAT)?", options: ["To encrypt files", "To consolidate the pointers of linked allocation into one table in memory", "To compress the disk", "To create directories"], answer: 1 },
                    { q: "What is a significant drawback of Indexed Allocation?", options: ["Pointer overhead: the index block takes up space even for small files", "It doesn't support direct access", "It suffers from severe external fragmentation", "Files must be stored contiguously"], answer: 0 }
                ]
            }
        }
    },
    se: {
        title: "Software Engineering",
        icon: "⚙️",
        units: {
            1: {
                name: "Software Development Process",
                easy: [
                    { q: "What is Software Engineering?", options: ["Manufacturing hardware", "Systematic approach to software development, operation, and maintenance", "Writing code randomly", "Only testing software"], answer: 1 },
                    { q: "Which model is known as the classic life cycle model?", options: ["Agile", "Waterfall", "Spiral", "RAD"], answer: 1 },
                    { q: "What does RAD stand for?", options: ["Rapid Application Development", "Ready Application Deployment", "Random Access Data", "Requirement Analysis Design"], answer: 0 },
                    { q: "Which model uses risk analysis prominently?", options: ["Waterfall", "Prototyping", "Spiral", "Incremental"], answer: 2 },
                    { q: "Which is an Agile process model?", options: ["Waterfall", "Spiral", "Scrum", "V-Model"], answer: 2 }
                ],
                moderate: [
                    { q: "What are the three components of a layered technology in SE?", options: ["Code, Test, Deploy", "Process, Methods, Tools", "Hardware, Software, Network", "Planning, Designing, Coding"], answer: 1 },
                    { q: "What is the primary characteristic of the Prototyping model?", options: ["Extensive documentation", "Quickly building a working model to understand requirements", "Strict sequential phases", "High risk of failure"], answer: 1 },
                    { q: "Which agile methodology uses 'Sprints'?", options: ["Extreme Programming (XP)", "Scrum", "DSDM", "Crystal"], answer: 1 },
                    { q: "When is the Waterfall model most appropriate?", options: ["Requirements are unclear", "Requirements are well-understood and fixed", "Project is very large and complex", "Customer needs frequent changes"], answer: 1 },
                    { q: "(MSBTE Q) State any four characteristics of Software.", options: ["Does not wear out, Custom built, Intangible, Engineered", "Wears out, Manufactured, Tangible, Hard", "Breaks easily, Heavy, Expensive, Fixed", "None of these"], answer: 0 }
                ],
                hard: [
                    { q: "(MSBTE Q) Differentiate between Waterfall model and Agile model.", options: ["Agile is sequential; Waterfall is iterative", "Waterfall is rigid and sequential; Agile is flexible, iterative, and accommodates change", "Both are identical", "Waterfall involves customers daily"], answer: 1 },
                    { q: "What is Extreme Programming (XP) known for?", options: ["Pair programming, Test-driven development, and frequent releases", "Long documentation and no coding", "Strict project management", "Using only waterfall principles"], answer: 0 },
                    { q: "What is the DSDM Agile model?", options: ["Dynamic System Development Method, focusing on strict time and budget constraints", "Data System Design Model", "Document Standard Development Method", "Design System Data Management"], answer: 0 },
                    { q: "(MSBTE Q) Explain the Spiral model with its four sectors.", options: ["Planning, Risk Analysis, Engineering, Customer Evaluation", "Coding, Testing, Deploying, Maintaining", "Requirement, Design, Code, Test", "None of these"], answer: 0 },
                    { q: "What does 'Software doesn't wear out' mean?", options: ["Hardware breaks over time", "Software doesn't suffer from environmental factors like friction or heat; its failure rate curve flattens", "Software cannot be deleted", "Software is physical"], answer: 1 }
                ]
            },
            2: {
                name: "Software Requirement Engineering",
                easy: [
                    { q: "What is the first step in Requirement Engineering?", options: ["Requirement Elicitation/Gathering", "Coding", "Validation", "Negotiation"], answer: 0 },
                    { q: "What does SRS stand for?", options: ["System Review Standard", "Software Requirement Specification", "Standard Release Schedule", "Software Resource System"], answer: 1 },
                    { q: "Which of the following is a Functional Requirement?", options: ["System must process transaction in 1s", "System must be secure", "User can log in using email and password", "System should be written in Java"], answer: 2 },
                    { q: "What is a Use-Case?", options: ["A piece of code", "A description of how a user interacts with the system to achieve a goal", "A test case", "A database table"], answer: 1 },
                    { q: "Who provides the software requirements?", options: ["Developers", "Testers", "Stakeholders/Customers", "Project Manager"], answer: 2 }
                ],
                moderate: [
                    { q: "(MSBTE Q) State the need and importance of an SRS document.", options: ["Only for developers to read", "Serves as an agreement between customer and developer, and a blueprint for development", "Used only for testing", "It is optional"], answer: 1 },
                    { q: "What is Requirement Validation?", options: ["Gathering requirements from users", "Checking if the gathered requirements are complete, consistent, and accurate", "Writing the code", "Negotiating cost"], answer: 1 },
                    { q: "Which is a Non-Functional Requirement?", options: ["The system calculates tax", "The database stores user data", "The application must load within 2 seconds (Performance)", "The system generates a report"], answer: 2 },
                    { q: "What are the core principles of software engineering?", options: ["Divide and conquer, Abstraction, Modularity", "Code fast, test less", "No documentation", "Only use Agile"], answer: 0 },
                    { q: "What happens in the Requirement Negotiation phase?", options: ["Coding begins", "Conflicts in requirements among stakeholders are resolved to balance scope and cost", "Testing is finalized", "Software is deployed"], answer: 1 }
                ],
                hard: [
                    { q: "(MSBTE Q) What are the characteristics of a good SRS?", options: ["Long, complex, vague", "Correct, Unambiguous, Complete, Consistent, Verifiable, Modifiable", "Short, informal, incomplete", "Written only in code"], answer: 1 },
                    { q: "What is Eliciting Requirements?", options: ["Testing the software", "Techniques like interviews, surveys, and brainstorming to draw out requirements from users", "Writing the SRS", "Deploying the app"], answer: 1 },
                    { q: "What is the purpose of building requirement models?", options: ["To write code faster", "To represent requirements graphically/visually for better understanding before design", "To test the system", "To increase project cost"], answer: 1 },
                    { q: "(MSBTE Q) Differentiate between Functional and Non-functional requirements.", options: ["Functional defines 'What' the system does; Non-functional defines 'How well' (quality/performance)", "Functional is hardware; Non-functional is software", "No difference", "Non-functional is mandatory, functional is optional"], answer: 0 },
                    { q: "In Use-case development, what is an 'Actor'?", options: ["A developer", "An external entity (user or system) that interacts with the system", "A piece of hardware", "A database"], answer: 1 }
                ]
            },
            3: {
                name: "Software Modelling and Design",
                easy: [
                    { q: "What is Data Modeling?", options: ["Writing code", "Translating requirement models into design models representing data structures", "Testing software", "Designing UI"], answer: 1 },
                    { q: "What does DFD stand for?", options: ["Data Flow Diagram", "Data File Design", "Document Format Data", "Direct File Delivery"], answer: 0 },
                    { q: "What is Abstraction in design?", options: ["Hiding background details and focusing on essential features", "Writing long code", "Combining all modules into one", "Testing everything"], answer: 0 },
                    { q: "What is Black-box testing?", options: ["Testing internal code structure", "Testing functionality without knowing internal code/logic", "Testing hardware", "Testing only UI colors"], answer: 1 },
                    { q: "What is a Class Diagram in UML?", options: ["Shows user interactions", "Shows static structure of classes, attributes, and relationships", "Shows data flow", "Shows timelines"], answer: 1 }
                ],
                moderate: [
                    { q: "(MSBTE Q) Differentiate between Black-box and White-box testing.", options: ["Black-box: Internal logic unknown; White-box: Tests internal paths and logic", "Black-box is for hardware; White-box for software", "No difference", "White-box is done by customers"], answer: 0 },
                    { q: "What is Information Hiding?", options: ["Encrypting the whole app", "Concealing internal details of a module from other modules to reduce coupling", "Deleting documentation", "Hiding source code from users"], answer: 1 },
                    { q: "What is Modularity?", options: ["One giant program", "Dividing software into independent, interchangeable components/modules", "Testing strategy", "Data structure"], answer: 1 },
                    { q: "What is a Decision Table?", options: ["A database table", "A tabular method for showing complex logic and actions based on conditions", "A UI component", "A project schedule"], answer: 1 },
                    { q: "(MSBTE Q) Explain the V-Model of testing.", options: ["Testing only at the end", "Testing phases run parallel to development phases in a V-shape (Verification & Validation)", "Only coding matters", "It is an Agile framework"], answer: 1 }
                ],
                hard: [
                    { q: "(MSBTE Q) What are the fundamental design concepts?", options: ["Abstraction, Information hiding, Modularity, Concurrency", "Code, Compile, Run", "Test, Debug, Deploy", "None of these"], answer: 0 },
                    { q: "What is the difference between Static and Dynamic testing?", options: ["Static involves executing code; Dynamic does not", "Static: Reviews/Walkthroughs without executing code; Dynamic: Executing the code to find defects", "Static is faster", "Dynamic is only for UI"], answer: 1 },
                    { q: "What does a Sequence Diagram model?", options: ["Database tables", "The dynamic behavior and chronological sequence of messages between objects", "Class hierarchy", "Data flow"], answer: 1 },
                    { q: "What are the levels of testing?", options: ["Unit, Integration, System, Acceptance", "Alpha, Beta, Gamma", "Design, Code, Test", "Easy, Medium, Hard"], answer: 0 },
                    { q: "In DFD, what does a circle/bubble represent?", options: ["Data store", "External Entity", "A process that transforms data", "Data flow"], answer: 2 }
                ]
            },
            4: {
                name: "Software Project Cost Estimation",
                easy: [
                    { q: "What are the 4 P's of management spectrum?", options: ["People, Product, Process, Project", "Plan, Prepare, Produce, Publish", "Price, Product, Place, Promotion", "Program, Project, Process, Phase"], answer: 0 },
                    { q: "What is LoC in software metrics?", options: ["Lack of Code", "Lines of Code", "Level of Complexity", "List of Classes"], answer: 1 },
                    { q: "What does COCOMO stand for?", options: ["Computer Cost Model", "Constructive Cost Model", "Common Code Module", "Complex Cost Method"], answer: 1 },
                    { q: "What is a project risk?", options: ["A guaranteed failure", "An uncertain event that can have a negative impact on the project", "A bug in code", "A customer complaint"], answer: 1 },
                    { q: "What is Risk Mitigation?", options: ["Ignoring risks", "Steps taken to reduce the probability or impact of a risk", "Creating new risks", "Accepting all risks"], answer: 1 }
                ],
                moderate: [
                    { q: "(MSBTE Q) Explain the 4 P's of software project management.", options: ["People (team), Product (software), Process (framework), Project (the work itself)", "Marketing terms", "Testing terms", "Hardware components"], answer: 0 },
                    { q: "What is Function Point (FP) analysis used for?", options: ["Testing code", "Estimating software size based on functionality requested by the user", "Counting lines of code", "Scheduling tasks"], answer: 1 },
                    { q: "What are the three classes of COCOMO projects?", options: ["Organic, Semi-detached, Embedded", "Small, Medium, Large", "Simple, Average, Complex", "Basic, Intermediate, Advanced"], answer: 0 },
                    { q: "(MSBTE Q) What is Risk Identification and Risk Assessment?", options: ["Identifying: Finding potential risks; Assessment: Evaluating their probability and impact", "Just writing them down", "Ignoring them until they happen", "Deleting the code"], answer: 0 },
                    { q: "What is the RMMM plan?", options: ["Risk Mitigation, Monitoring, and Management plan", "Rapid Model Management Method", "Requirements, Maintenance, Modularity, Management", "Random Metric Measurement Model"], answer: 0 }
                ],
                hard: [
                    { q: "(MSBTE Q) Compare LoC and Function Points (FP).", options: ["LoC is language-independent; FP is language-dependent", "LoC is language-dependent and measures size by code lines; FP is language-independent and measures functionality", "They are identical", "LoC is only for Java"], answer: 1 },
                    { q: "In COCOMO, what is an 'Organic' project?", options: ["A complex, rigid project", "A small, simple project developed by a small team with good experience", "A project with mixed constraints", "A hardware project"], answer: 1 },
                    { q: "What is an Empirical Estimation approach?", options: ["Guessing", "Using mathematical models based on historical data (like COCOMO)", "Asking the customer", "Coding first, then measuring"], answer: 1 },
                    { q: "What does COCOMO II improve upon over basic COCOMO?", options: ["Nothing", "It accounts for modern practices like reuse, object-oriented approaches, and spiral models", "It only supports Assembly language", "It focuses on hardware"], answer: 1 },
                    { q: "What is Risk Refinement?", options: ["Adding more risks", "Breaking down a broad risk into more specific, manageable sub-risks", "Ignoring small risks", "Calculating cost"], answer: 1 }
                ]
            },
            5: {
                name: "Software Project Management",
                easy: [
                    { q: "What is Project Scheduling?", options: ["Writing code", "Creating a timeline that allocates tasks, resources, and deadlines", "Testing software", "Deploying software"], answer: 1 },
                    { q: "What does WBS stand for?", options: ["Web Based System", "Work Breakdown Structure", "Wide Band System", "Work Base Schedule"], answer: 1 },
                    { q: "What is a Gantt Chart?", options: ["A type of pie chart", "A horizontal bar chart showing project schedule and task duration", "A UML diagram", "A database schema"], answer: 1 },
                    { q: "What is a Timeline Chart used for?", options: ["Tracking project progress and task schedules", "Writing code", "Designing UI", "Testing"], answer: 0 },
                    { q: "What is CPM?", options: ["Critical Path Method", "Code Process Management", "Cost Per Module", "Control Program Monitor"], answer: 0 }
                ],
                moderate: [
                    { q: "(MSBTE Q) What is the Critical Path in CPM?", options: ["The shortest path in the network", "The longest path of dependent tasks that determines the shortest possible project duration", "The path with the most bugs", "The cheapest path"], answer: 1 },
                    { q: "What is PERT?", options: ["Program Evaluation Review Technique, used to handle uncertain task durations using 3 time estimates", "A programming language", "A testing tool", "A database"], answer: 0 },
                    { q: "(MSBTE Q) Explain Work Breakdown Structure (WBS).", options: ["Breaking down a project into smaller, manageable, and independent components/tasks", "A coding standard", "A deployment strategy", "A type of testing"], answer: 0 },
                    { q: "What is an Activity Network?", options: ["A social network for devs", "A graphical representation of logical sequence and dependencies of project tasks", "A LAN network", "A class diagram"], answer: 1 },
                    { q: "What is Earned Value Analysis (EVA)?", options: ["A technique for measuring project performance and progress by comparing planned vs actual cost and schedule", "Selling the software", "Calculating profit", "Testing technique"], answer: 0 }
                ],
                hard: [
                    { q: "(MSBTE Q) Differentiate between CPM and PERT.", options: ["CPM is for uncertain time; PERT is for certain time", "CPM is deterministic (fixed times); PERT is probabilistic (optimistic, pessimistic, most likely times)", "No difference", "CPM is only for hardware"], answer: 1 },
                    { q: "In PERT, what is the 'Expected Time' formula?", options: ["(Optimistic + 4*Most Likely + Pessimistic) / 6", "(Opt + Pess) / 2", "Most Likely * 2", "Opt + Pess + Most Likely"], answer: 0 },
                    { q: "What is 'Slack' or 'Float' in a network diagram?", options: ["Amount of time a task can be delayed without delaying the project deadline", "Time wasted by devs", "Extra budget", "Number of bugs"], answer: 0 },
                    { q: "Tasks on the Critical Path have a slack of?", options: ["Positive value", "Negative value", "Zero", "Infinite"], answer: 2 },
                    { q: "Why is Project Tracking essential?", options: ["To micromanage devs", "To compare actual progress against the plan and take corrective actions if deviations occur", "To write code faster", "To increase project cost"], answer: 1 }
                ]
            },
            6: {
                name: "Software Quality Assurance",
                easy: [
                    { q: "What does SQA stand for?", options: ["Software Quantity Assessment", "Software Quality Assurance", "System Quality Analysis", "Standard Quality Audit"], answer: 1 },
                    { q: "What is Software Quality Management?", options: ["Just testing", "The overarching process encompassing QA, QC, and quality planning to deliver good software", "Deleting bugs", "Writing code"], answer: 1 },
                    { q: "What is an SQA Audit?", options: ["Financial audit", "An independent review to check if project activities comply with defined processes", "A code compile", "A deployment"], answer: 1 },
                    { q: "What is Six Sigma?", options: ["A programming language", "A data-driven methodology for eliminating defects and improving quality (3.4 defects per million)", "A testing tool", "A database"], answer: 1 },
                    { q: "What does CMMI stand for?", options: ["Code Management Maturity Index", "Capability Maturity Model Integration", "Computer Model Management Interface", "Complex Maturity Model"], answer: 1 }
                ],
                moderate: [
                    { q: "(MSBTE Q) Differentiate between Software Quality Assurance (SQA) and Quality Control (QC).", options: ["SQA is process-focused and preventive; QC is product-focused and detective (finding bugs)", "QA and QC are identical", "QC prevents bugs; SQA finds them", "QA is for hardware"], answer: 0 },
                    { q: "What are the phases of SQA?", options: ["Only auditing", "Planning, Execution of Activities, Audits, and Formal Reviews", "Code, Test, Deploy", "Requirements, Design, Code"], answer: 1 },
                    { q: "(MSBTE Q) Explain the 5 levels of CMMI.", options: ["Initial, Managed, Defined, Quantitatively Managed, Optimizing", "Good, Better, Best, Excellent, Perfect", "Level 1 to 5", "Start, Process, Code, Test, End"], answer: 0 },
                    { q: "What is an SQA Review?", options: ["Reviewing code syntax only", "A formal meeting to evaluate a software product/document for quality and defects", "A customer feedback form", "Performance testing"], answer: 1 },
                    { q: "What is the goal of Six Sigma in SE?", options: ["Write more code", "Reduce process variation and defects to near-perfect levels", "Increase costs", "Eliminate all testing"], answer: 1 }
                ],
                hard: [
                    { q: "In CMMI, what happens at the 'Optimizing' (Level 5) stage?", options: ["Processes are unpredictable", "Focus is on continuous process improvement and innovation", "Processes are just documented", "Testing begins"], answer: 1 },
                    { q: "What is a 'Process Area' in CMMI?", options: ["A physical location", "A cluster of related practices that achieve a set of goals for process improvement", "A memory space", "A UI component"], answer: 1 },
                    { q: "How is Six Sigma calculated/measured?", options: ["By counting LoC", "Using DPMO (Defects Per Million Opportunities) where 6 sigma = 3.4 DPMO", "By customer surveys", "By project cost"], answer: 1 },
                    { q: "What is the role of an SQA group?", options: ["To write the software", "To serve as an independent body that monitors, audits, and reports on software quality", "To market the software", "To design the UI"], answer: 1 },
                    { q: "What is the difference between ISO 9001 and CMMI?", options: ["ISO is a broad quality standard for any industry; CMMI is a specific maturity model for software/systems engineering", "No difference", "ISO is only for hardware", "CMMI is older"], answer: 0 }
                ]
            }
        }
    },
    da: {
        title: "Data Analytics",
        icon: "📊",
        units: {
            1: {
                name: "Introduction to Data Analytics",
                easy: [
                    { q: "What is Data Analytics?", options: ["Building hardware", "Process of examining data sets to draw conclusions about the information they contain", "Writing SQL manually", "Internet browsing"], answer: 1 },
                    { q: "Which type of analytics answers 'What happened?'", options: ["Predictive Analysis", "Descriptive Analysis", "Prescriptive Analysis", "Diagnostic Analysis"], answer: 1 },
                    { q: "What is qualitative data?", options: ["Numerical data", "Categorical or descriptive data", "Only numbers", "Decimals"], answer: 1 },
                    { q: "What does the Central Limit Theorem state?", options: ["All data is linear", "The sampling distribution of the sample mean approaches a normal distribution as sample size gets larger", "Data is always skewed", "Analytics must use Excel"], answer: 1 },
                    { q: "What is a Confidence Interval?", options: ["A range of values that is likely to contain the population parameter", "A definite exact value", "A programming loop", "A type of chart"], answer: 0 }
                ],
                moderate: [
                    { q: "(MSBTE Q) Differentiate between Descriptive and Predictive Analysis.", options: ["Descriptive explains the past; Predictive forecasts the future using models", "Descriptive is for future; Predictive is for past", "Both are same", "Descriptive uses Python, Predictive uses Excel"], answer: 0 },
                    { q: "(MSBTE Q) What is Diagnostic Analysis?", options: ["Focuses on 'Why did it happen?' by identifying anomalies and causal relationships", "Focuses on 'What will happen?'", "Focuses on 'What should we do?'", "Visualizing data only"], answer: 0 },
                    { q: "What are the measures of central tendency?", options: ["Range, Variance, Standard Deviation", "Mean, Median, Mode", "Sine, Cosine, Tangent", "Lines, Bars, Pies"], answer: 1 },
                    { q: "What is sampling variation?", options: ["Differences between multiple samples drawn from the same population", "Changing the data manually", "Using different charts", "Deleting data"], answer: 0 },
                    { q: "(MSBTE Q) Explain the life cycle of Data Analytics.", options: ["Discovery, Data preparation, Model planning, Model building, Communicate results, Operationalize", "Code, Test, Deploy", "Start, Run, End", "Input, Process, Output"], answer: 0 }
                ],
                hard: [
                    { q: "What is Prescriptive Analysis?", options: ["Recommends actions you can take to affect outcomes ('What should we do?')", "Explains the past", "Draws charts", "Stores data"], answer: 0 },
                    { q: "In the sampling funnel, what is the 'sampling frame'?", options: ["A picture frame", "The actual list of individuals that the sample will be drawn from", "The entire universe", "The final sample only"], answer: 1 },
                    { q: "What does 'Quality of data' refer to in analytics?", options: ["How large the file size is", "Accuracy, completeness, reliability, and relevance of data", "The color of charts", "The speed of the computer"], answer: 1 },
                    { q: "What are measures of dispersion?", options: ["Mean, Median, Mode", "Range, Variance, Standard deviation, Interquartile range", "Descriptive, Diagnostic", "Graphs and Charts"], answer: 1 },
                    { q: "Why is the Central Limit Theorem important in analytics?", options: ["It allows us to use normal probability calculations to make inferences about population parameters even if the population is not normal", "It forces data to be a straight line", "It replaces the need for data cleaning", "It compresses data size"], answer: 0 }
                ]
            },
            2: {
                name: "Statistical Analysis",
                easy: [
                    { q: "What is a box plot used for?", options: ["Drawing boxes", "Displaying the distribution of data based on a five-number summary and showing outliers", "Making 3D charts", "Storing data"], answer: 1 },
                    { q: "What is skewness?", options: ["A measure of the asymmetry of the probability distribution", "The average of data", "The sum of all data", "A type of database"], answer: 0 },
                    { q: "What is data cleaning?", options: ["Deleting all data", "Detecting and correcting (or removing) corrupt or inaccurate records", "Sorting alphabetically", "Formatting as currency"], answer: 1 },
                    { q: "What is correlation?", options: ["A statistical technique that shows how strongly pairs of variables are related", "Cause and effect", "Predicting the future", "A data error"], answer: 0 },
                    { q: "What is a scatter diagram?", options: ["A line graph", "A graph in which the values of two variables are plotted along two axes, showing correlation", "A pie chart", "A box plot"], answer: 1 }
                ],
                moderate: [
                    { q: "(MSBTE Q) Explain Imputation Techniques.", options: ["The process of replacing missing data with substituted values (like mean, median, or zero)", "Deleting columns", "Creating charts", "Testing hypotheses"], answer: 0 },
                    { q: "What is Kurtosis?", options: ["A measure of the 'tailedness' of the probability distribution", "A database error", "A type of average", "A visualization tool"], answer: 0 },
                    { q: "(MSBTE Q) Differentiate between Correlation and Regression.", options: ["Correlation measures relationship strength; Regression predicts the value of a dependent variable based on independent variables", "No difference", "Regression is for charts only", "Correlation predicts future"], answer: 0 },
                    { q: "What is ANOVA?", options: ["A type of star", "Analysis of Variance, used to compare means of three or more groups", "A data type", "A programming language"], answer: 1 },
                    { q: "What is Hypothesis Testing?", options: ["Guessing the data", "A statistical method to test assumptions regarding a population parameter", "Cleaning data", "Drawing scatter plots"], answer: 1 }
                ],
                hard: [
                    { q: "(MSBTE Q) What is the Chi-Square test?", options: ["A statistical hypothesis test used to determine if there is a significant association between two categorical variables", "A test for continuous data only", "A chart type", "A machine learning model"], answer: 0 },
                    { q: "In hypothesis testing, what is the Null Hypothesis (H0)?", options: ["The statement that there is a significant difference", "The statement that there is NO effect or NO significant difference", "The final conclusion", "The p-value"], answer: 1 },
                    { q: "What is the difference between discrete and continuous probability distributions?", options: ["Discrete is for countable outcomes (e.g. Binomial); Continuous is for measurable outcomes (e.g. Normal)", "No difference", "Discrete is normal, Continuous is binomial", "Both are for text data"], answer: 0 },
                    { q: "What does an r-value of -0.9 indicate in correlation?", options: ["No correlation", "A strong negative linear relationship", "A weak positive linear relationship", "A perfect positive linear relationship"], answer: 1 },
                    { q: "What is standard error of estimation?", options: ["A measure of the accuracy of predictions made with a regression line", "The sum of all data", "A syntax error in code", "The median of a sample"], answer: 0 }
                ]
            },
            3: {
                name: "Data Analytics with Excel",
                easy: [
                    { q: "What is an Excel Dashboard?", options: ["A car part", "A visual interface that provides at-a-glance views of key performance indicators (KPIs)", "A database query", "A word document"], answer: 1 },
                    { q: "What is a Pivot Table?", options: ["A wooden table", "A tool to summarize, sort, reorganize, group, count, total or average data stored in a table", "A pie chart", "A macro function"], answer: 1 },
                    { q: "How do you specify data for a Pivot Table?", options: ["Select the cell range/table before inserting", "Type it manually in a text box", "Use a Python script", "You can't"], answer: 0 },
                    { q: "What is a Slicer in Excel?", options: ["A tool to cut rows", "A visual filter for Pivot Tables and Pivot Charts", "A formatting tool", "A formula"], answer: 1 },
                    { q: "What is Trend Analysis in Excel?", options: ["Making data look pretty", "Using historical data to predict future outcomes, often using trendlines", "Deleting old data", "Sorting A to Z"], answer: 1 }
                ],
                moderate: [
                    { q: "(MSBTE Q) What are the steps to create a Pivot Table in Excel?", options: ["Select Data -> Insert Tab -> PivotTable -> Choose placement -> Drag fields to Rows/Columns/Values", "File -> Save As", "Home -> Format", "Data -> Filter"], answer: 0 },
                    { q: "How do you update/refresh a Pivot Table when source data changes?", options: ["It updates instantly on its own", "Right-click inside the Pivot Table and select 'Refresh', or go to PivotTable Analyze tab -> Refresh", "Create a new table", "Restart the computer"], answer: 1 },
                    { q: "What is a Pivot Chart?", options: ["A standard chart", "A visual representation of a Pivot Table that updates as the table is filtered", "A Gantt chart", "A flowchart"], answer: 1 },
                    { q: "How can you group items in a Pivot Table?", options: ["Right-click the items (like dates) and select 'Group' (e.g., by Months, Quarters)", "Use the SUM formula", "You can't group items", "Delete the items"], answer: 0 },
                    { q: "What do Dynamic Filters and Controls do in a dashboard?", options: ["Change colors", "Allow users to interactively filter data (e.g. using Slicers, form controls) to update charts and metrics dynamically", "Delete data", "Lock the sheet"], answer: 1 }
                ],
                hard: [
                    { q: "(MSBTE Q) Explain how to format a Pivot Table using Slicers.", options: ["Insert Slicer from PivotTable Analyze tab -> Select fields -> Use Slicer Styles in Options tab to format colors and columns", "Draw a shape over it", "Use Conditional Formatting only", "Slicers cannot be formatted"], answer: 0 },
                    { q: "In a Pivot Table, what happens if you place a text field in the 'Values' area?", options: ["It sums the text", "It counts the number of text entries (Count)", "It gives an error", "It deletes the field"], answer: 1 },
                    { q: "What is the difference between a calculated field and a calculated item in a Pivot Table?", options: ["Field adds a new column based on other fields; Item adds a new row based on other items in a specific field", "They are identical", "Calculated item uses macros", "Calculated field changes source data"], answer: 0 },
                    { q: "For forecasting in Excel, what function can predict a future value based on linear trend?", options: ["VLOOKUP()", "FORECAST.LINEAR() or TREND()", "SUMIF()", "INDEX()"], answer: 1 },
                    { q: "How can you create a data grid on a dashboard?", options: ["Using Pivot Tables linked to Slicers, or formatting regular ranges as Tables (Ctrl+T)", "Using MS Word", "Using MS Paint", "Using the camera tool only"], answer: 0 }
                ]
            },
            4: {
                name: "Data Visualization",
                easy: [
                    { q: "What is the primary purpose of a chart in Excel?", options: ["To store data", "To visually represent data for easier understanding", "To calculate formulas", "To write text"], answer: 1 },
                    { q: "Which chart is best for showing proportions of a whole?", options: ["Line chart", "Bar chart", "Pie chart", "Scatter plot"], answer: 2 },
                    { q: "How do you chart non-adjacent cells in Excel?", options: ["You can't", "Hold the CTRL key while selecting the different ranges, then insert chart", "Press ALT + F4", "Type the cell names manually"], answer: 1 },
                    { q: "What is an embedded chart?", options: ["A chart saved as a separate file", "A chart placed directly on the worksheet alongside its data", "A chart in a PowerPoint", "A 3D chart"], answer: 1 },
                    { q: "What does the legend on a chart do?", options: ["Explains what each color/pattern represents", "Calculates the total", "Shows the chart title", "Deletes the chart"], answer: 0 }
                ],
                moderate: [
                    { q: "(MSBTE Q) How do you 'explode' a slice of a Pie Chart?", options: ["Right-click slice -> Format Data Point -> Point Explosion, or simply click and drag the slice outward", "Press Delete", "Change the color to red", "Use a formula"], answer: 0 },
                    { q: "How do you move a chart to its own sheet?", options: ["Right-click chart -> Move Chart -> Select 'New sheet'", "Copy and paste", "It's not possible", "Save as PDF"], answer: 0 },
                    { q: "How do you change the chart type of an existing chart?", options: ["Delete it and start over", "Right-click chart -> Change Chart Type", "Change the numbers in the cells", "Restart Excel"], answer: 1 },
                    { q: "What are data labels?", options: ["The title of the chart", "Text elements attached to data markers that display the actual data values or percentages", "The X-axis names", "The legend"], answer: 1 },
                    { q: "(MSBTE Q) Explain the steps to add Data Labels to a Pie Chart.", options: ["Click the chart -> Click the '+' (Chart Elements) button -> Check 'Data Labels'", "Use the insert text box tool", "Type them in adjacent cells", "They appear automatically always"], answer: 0 }
                ],
                hard: [
                    { q: "How can you change the way data is displayed (e.g. switch rows and columns)?", options: ["Manually retype the data", "Chart Design tab -> Switch Row/Column", "Change the chart type", "Use a VLOOKUP"], answer: 1 },
                    { q: "What is the 'Plot Area' of a chart?", options: ["The entire chart object", "The area bounded by the axes where the data is actually drawn/plotted", "The legend", "The title"], answer: 1 },
                    { q: "How do you format data markers (like points on a line chart)?", options: ["Right-click the line/marker -> Format Data Series -> Marker options (fill, border, built-in shapes)", "Format the cells in the worksheet", "Use the font color button", "It cannot be formatted"], answer: 0 },
                    { q: "In Excel charting, what does 'Formatting All Text' imply?", options: ["Changing font for entire Excel", "Selecting the chart area and changing font settings on the Home tab affects all text elements in the chart simultaneously", "Using WordArt", "Typing in all caps"], answer: 1 },
                    { q: "When modifying charts, how do you adjust number formatting on an axis?", options: ["Right-click axis -> Format Axis -> Number category -> specify format code (e.g. Currency, Percentage)", "Change the PC's region settings", "Use the ROUND formula", "You can't format axes"], answer: 0 }
                ]
            },
            5: {
                name: "Data Visualization using Python",
                easy: [
                    { q: "What is Matplotlib?", options: ["A snake", "A comprehensive library for creating static, animated, and interactive visualizations in Python", "A database", "An Excel add-in"], answer: 1 },
                    { q: "How do you install Matplotlib?", options: ["Download from Microsoft", "pip install matplotlib", "apt-get python", "It is built-in, no install needed"], answer: 1 },
                    { q: "Which function is used to plot a line chart in Matplotlib?", options: ["plt.bar()", "plt.scatter()", "plt.plot()", "plt.line()"], answer: 2 },
                    { q: "How do you add a title to a Matplotlib plot?", options: ["plt.title('My Title')", "plt.name('My Title')", "plt.heading('My Title')", "title='My Title'"], answer: 0 },
                    { q: "Which command actually displays the plot on screen?", options: ["plt.display()", "plt.show()", "plt.print()", "plt.render()"], answer: 1 }
                ],
                moderate: [
                    { q: "(MSBTE Q) Explain how to plot a scatter plot in Matplotlib.", options: ["Use plt.scatter(x_data, y_data) and then plt.show()", "Use plt.plot(type='scatter')", "Use plt.draw_scatter()", "It's not possible"], answer: 0 },
                    { q: "How do you add labels to the X and Y axes?", options: ["plt.xlabel('X') and plt.ylabel('Y')", "plt.xname() and plt.yname()", "plt.axis_label()", "plt.text()"], answer: 0 },
                    { q: "How do you change the figure size in Matplotlib?", options: ["plt.size(10,5)", "plt.figure(figsize=(10, 5))", "plt.resize(10,5)", "plt.window(10,5)"], answer: 1 },
                    { q: "What does plt.legend() do?", options: ["Creates a myth", "Displays the legend based on the 'label' parameters passed to plot functions", "Changes colors", "Saves the file"], answer: 1 },
                    { q: "How do you customize axis limits?", options: ["plt.xlim(min, max) and plt.ylim(min, max)", "plt.limits()", "plt.set_axis()", "plt.bounds()"], answer: 0 }
                ],
                hard: [
                    { q: "(MSBTE Q) How do you save a plot to a file like PNG or PDF in Matplotlib?", options: ["plt.save('file.png')", "plt.savefig('filename.png', dpi=300) before plt.show()", "File -> Save", "plt.export('file.pdf')"], answer: 1 },
                    { q: "How do you adjust the resolution and quality of saved plots?", options: ["Change monitor settings", "Use the 'dpi' (dots per inch) parameter in plt.savefig(), e.g., dpi=300", "Use a zip file", "Take a screenshot"], answer: 1 },
                    { q: "What is a Histogram used for, and how is it plotted in Matplotlib?", options: ["Shows frequency distribution of continuous data; plotted using plt.hist(data, bins=number)", "Shows lines; plt.plot()", "Shows pies; plt.pie()", "Shows tables; plt.table()"], answer: 0 },
                    { q: "How do you customize axis ticks (the specific markers on the axis)?", options: ["plt.xticks([locations], [labels]) and plt.yticks()", "plt.markers()", "plt.points()", "You can't"], answer: 0 },
                    { q: "How can you create interactive visualizations with Matplotlib?", options: ["Using matplotlib widgets (like matplotlib.widgets.Slider or Button) or using backends like %matplotlib notebook in Jupyter", "It is strictly static", "Using Excel", "Using CSS animations"], answer: 0 }
                ]
            }
        }
    }
};



/* =========================================================
   AI RESPONSE ENGINE
========================================================= */

const aiResponses = [
    {
        keywords: ["study plan", "plan for", "schedule for", "prepare for"],
        response: () =>
            `📋 <strong>Here's a 3-Day Study Plan:</strong><br><br>` +
            `<strong>Day 1 — Foundation</strong><br>` +
            `• Read all core concepts<br>• Make short notes<br>• Watch 1-2 video lectures<br><br>` +
            `<strong>Day 2 — Practice</strong><br>` +
            `• Solve practice problems<br>• Take the quiz on my Quizzes page<br>• Revise weak topics<br><br>` +
            `<strong>Day 3 — Revision</strong><br>` +
            `• Full topic revision<br>• Mock test / self-quiz<br>• Rest well before exam 💪<br><br>` +
            `Want me to add tasks to your planner? Just ask!`
    },
    {
        keywords: ["process", "process management"],
        response: () =>
            `🔄 <strong>Process in OS:</strong><br><br>` +
            `A <strong>process</strong> is a program in execution. It has:<br>` +
            `• Program counter (tracks next instruction)<br>` +
            `• Stack (function calls & local variables)<br>` +
            `• Heap (dynamic memory)<br>` +
            `• Data section (global variables)<br><br>` +
            `<strong>Process States:</strong><br>` +
            `New → Ready → Running → Waiting → Terminated`
    },
    {
        keywords: ["scheduling", "cpu scheduling", "fcfs", "sjf", "round robin"],
        response: () =>
            `⏱️ <strong>CPU Scheduling Algorithms:</strong><br><br>` +
            `• <strong>FCFS</strong> — First Come First Served (simple, no starvation)<br>` +
            `• <strong>SJF</strong> — Shortest Job First (min avg. waiting time, but starvation possible)<br>` +
            `• <strong>Round Robin</strong> — Time quantum based, fair for all processes<br>` +
            `• <strong>Priority</strong> — Higher priority runs first (starvation possible)<br><br>` +
            `SJF gives the minimum average waiting time! 🏆`
    },
    {
        keywords: ["deadlock"],
        response: () =>
            `🔒 <strong>Deadlock in OS:</strong><br><br>` +
            `A deadlock occurs when two or more processes are waiting indefinitely for resources held by each other.<br><br>` +
            `<strong>4 Conditions (Coffman):</strong><br>` +
            `1. Mutual Exclusion<br>2. Hold and Wait<br>3. No Preemption<br>4. Circular Wait<br><br>` +
            `<strong>Prevention:</strong> Break any one of the above conditions!`
    },
    {
        keywords: ["paging", "memory", "segmentation", "virtual memory"],
        response: () =>
            `💾 <strong>Memory Management:</strong><br><br>` +
            `• <strong>Paging</strong> — Divides memory into fixed-size pages. Avoids external fragmentation.<br>` +
            `• <strong>Segmentation</strong> — Divides memory based on logical units (code, data, stack).<br>` +
            `• <strong>Virtual Memory</strong> — Allows processes to use more memory than physically available.<br>` +
            `• <strong>Swapping</strong> — Moves entire process in/out of main memory.`
    },
    {
        keywords: ["sdlc", "software development", "waterfall", "agile", "spiral"],
        response: () =>
            `📋 <strong>SDLC — Software Development Life Cycle:</strong><br><br>` +
            `<strong>Phases:</strong><br>` +
            `1. Planning<br>2. Requirements Analysis<br>3. System Design<br>` +
            `4. Implementation (Coding)<br>5. Testing<br>6. Deployment<br>7. Maintenance<br><br>` +
            `<strong>Models:</strong><br>` +
            `• <strong>Waterfall</strong> — Linear, sequential<br>` +
            `• <strong>Agile</strong> — Iterative, flexible<br>` +
            `• <strong>Spiral</strong> — Risk-driven<br>` +
            `• <strong>Prototype</strong> — Build a demo first`
    },
    {
        keywords: ["testing", "unit test", "integration", "system testing"],
        response: () =>
            `🧪 <strong>Software Testing Types:</strong><br><br>` +
            `• <strong>Unit Testing</strong> — Tests individual modules/functions<br>` +
            `• <strong>Integration Testing</strong> — Tests how modules work together<br>` +
            `• <strong>System Testing</strong> — Tests the complete system<br>` +
            `• <strong>Acceptance Testing</strong> — Verifies software meets client requirements<br>` +
            `• <strong>Regression Testing</strong> — Re-tests after code changes`
    },
    {
        keywords: ["use case", "uml", "class diagram", "sequence diagram"],
        response: () =>
            `📐 <strong>UML Diagrams in SE:</strong><br><br>` +
            `• <strong>Use Case Diagram</strong> — Shows actors and system interactions<br>` +
            `• <strong>Class Diagram</strong> — Shows classes, attributes, methods & relationships<br>` +
            `• <strong>Sequence Diagram</strong> — Shows message flow over time<br>` +
            `• <strong>Activity Diagram</strong> — Shows workflow / flowchart<br>` +
            `• <strong>ER Diagram</strong> — Shows entity relationships (used in databases)`
    },
    {
        keywords: ["data analytics", "analytics", "what is da"],
        response: () =>
            `📊 <strong>Data Analytics Overview:</strong><br><br>` +
            `Data Analytics involves examining datasets to find patterns, draw conclusions, and make decisions.<br><br>` +
            `<strong>Types:</strong><br>` +
            `• <strong>Descriptive</strong> — What happened?<br>` +
            `• <strong>Diagnostic</strong> — Why did it happen?<br>` +
            `• <strong>Predictive</strong> — What will happen?<br>` +
            `• <strong>Prescriptive</strong> — What should we do?`
    },
    {
        keywords: ["pandas", "numpy", "matplotlib", "python", "library"],
        response: () =>
            `🐍 <strong>Python Libraries for Data Analytics:</strong><br><br>` +
            `• <strong>Pandas</strong> — DataFrames for data manipulation<br>` +
            `• <strong>NumPy</strong> — Numerical computations & arrays<br>` +
            `• <strong>Matplotlib</strong> — Basic charts & plots<br>` +
            `• <strong>Seaborn</strong> — Statistical data visualization<br>` +
            `• <strong>Scikit-learn</strong> — Machine learning models`
    },
    {
        keywords: ["mean", "median", "mode", "statistics", "average"],
        response: () =>
            `📈 <strong>Measures of Central Tendency:</strong><br><br>` +
            `• <strong>Mean</strong> — Sum of values ÷ count (affected by outliers)<br>` +
            `• <strong>Median</strong> — Middle value (not affected by outliers)<br>` +
            `• <strong>Mode</strong> — Most frequent value<br><br>` +
            `<strong>Example:</strong> [2, 4, 4, 6, 100]<br>` +
            `Mean = 23.2 &nbsp;|&nbsp; Median = 4 &nbsp;|&nbsp; Mode = 4`
    },
    {
        keywords: ["hello", "hi", "hey", "help"],
        response: () =>
            `👋 <strong>Hi ${STUDENT_NAME}!</strong><br><br>` +
            `I can help you with:<br>` +
            `• 💻 <strong>Operating System</strong> (OS) topics<br>` +
            `• ⚙️ <strong>Software Engineering</strong> (SE) topics<br>` +
            `• 📊 <strong>Data Analytics</strong> (DA) topics<br>` +
            `• 📋 Creating a <strong>study plan</strong><br><br>` +
            `Just ask me anything!`
    }
];

function getAIResponse(message) {
    const lower = message.toLowerCase();
    for (const entry of aiResponses) {
        if (entry.keywords.some(k => lower.includes(k))) {
            return entry.response();
        }
    }
    return (
        `🤔 I'm not sure about that specific question, but I can help with:<br><br>` +
        `• 💻 <strong>OS</strong>: processes, scheduling, deadlock, memory management<br>` +
        `• ⚙️ <strong>SE</strong>: SDLC, testing, UML diagrams, Agile<br>` +
        `• 📊 <strong>DA</strong>: Python libraries, statistics, ETL<br>` +
        `• 📋 <strong>Study Plans</strong>: ask me to create one!<br><br>` +
        `Try: "Explain deadlock" or "Create a study plan"`
    );
}


/* =========================================================
   TASK DATA
========================================================= */

let tasks = [];
let currentTaskFilter = "all";
async function loadTasks() {
    try {
        const snapshot = await db.collection("tasks").get();

        tasks = snapshot.docs.map(d => ({
            ...d.data(),
            id: String(d.id)   // AFTER spread — always overrides any old numeric id stored in doc data
        }));

        console.log("Tasks loaded from Firebase:", tasks);
    } catch (error) {
        console.error("Error loading tasks:", error);
    }
}

async function saveTasks() {
    try {
        for (const task of tasks) {
            // id is always a string (set in saveTask as String(Date.now()))
            const taskId = String(task.id);
            // Exclude id from stored data (it's the document key)
            const { id: _id, ...taskData } = task;
            await db.collection("tasks").doc(taskId).set(taskData);
        }
        console.log("Tasks saved to Firebase successfully!");
    } catch (error) {
        console.error("Error saving tasks:", error);
    }
}


/* =========================================================
   HELPERS
========================================================= */

function getLocalDateString(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}

function formatDisplayDate(dateString) {
    const date = new Date(dateString + "T00:00:00");
    return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function escapeHTML(text) {
    const div = document.createElement("div");
    div.textContent = text;
    return div.innerHTML;
}

function showToast(message, type = "info", duration = 3200) {
    const toast = document.getElementById("toast");
    toast.className = `toast toast-${type}`;
    toast.innerHTML = message;
    toast.classList.remove("hidden");
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => toast.classList.add("hidden"), duration);
}

/* ─── Alarm Sound (Web Audio API — no audio file needed) ─── */
function playAlarmSound() {
    try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();

        // Play 3 beeps
        const beepTimes = [0, 0.4, 0.8];
        beepTimes.forEach(startTime => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();

            osc.connect(gain);
            gain.connect(ctx.destination);

            osc.type = "sine";
            osc.frequency.setValueAtTime(880, ctx.currentTime + startTime);         // A5 note
            osc.frequency.setValueAtTime(1100, ctx.currentTime + startTime + 0.1);  // pitch up

            gain.gain.setValueAtTime(0.8, ctx.currentTime + startTime);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + startTime + 0.3);

            osc.start(ctx.currentTime + startTime);
            osc.stop(ctx.currentTime + startTime + 0.35);
        });

        // Auto-close context after alarm
        setTimeout(() => ctx.close(), 2000);
    } catch (e) {
        console.warn("[Alarm] Audio not supported:", e);
    }
}



/* =========================================================
   GREETING & DATE
========================================================= */

function setGreeting() {
    const hour = new Date().getHours();
    let greeting = "Good Morning";
    if (hour >= 12 && hour < 17) greeting = "Good Afternoon";
    else if (hour >= 17) greeting = "Good Evening";
    document.getElementById("greeting").textContent = `${greeting}, ${STUDENT_NAME} 👋`;
}

function setTodayDate() {
    const now = new Date();
    const options = { day: "numeric", month: "long", year: "numeric" };
    document.getElementById("todayDate").textContent = now.toLocaleDateString("en-IN", options);
}


/* =========================================================
   NAVIGATION
========================================================= */

function showSection(sectionId) {
    document.querySelectorAll(".page-section").forEach(s => s.classList.add("hidden"));
    document.getElementById(sectionId).classList.remove("hidden");

    document.querySelectorAll(".nav-item").forEach(btn => btn.classList.remove("active"));
    const activeBtn = document.getElementById("nav-" + sectionId);
    if (activeBtn) activeBtn.classList.add("active");

    // Section-specific logic
    if (sectionId === "calendar") renderCalendar();
    if (sectionId === "tasks") renderTasks();
    if (sectionId === "quiz") renderQuizHistory();
    if (sectionId === "motivation") renderQuoteGrid();
    if (sectionId === "profile") renderProfile();
    if (sectionId === "dashboard") {
        renderTodayTasks();
        renderUpcomingTasks();
        updateStats();
        updateProgress();
    }
}


/* =========================================================
   DARK MODE
========================================================= */

function toggleDark() {
    document.body.classList.toggle("dark");
    const isDark = document.body.classList.contains("dark");
    localStorage.setItem("darkMode", isDark);
    document.getElementById("darkToggle").textContent = isDark ? "☀️" : "🌙";
}

function loadDarkMode() {
    if (localStorage.getItem("darkMode") === "true") {
        document.body.classList.add("dark");
        document.getElementById("darkToggle").textContent = "☀️";
    }
}


/* =========================================================
   TASK MODAL
========================================================= */

function openTaskModal(date = null) {
    document.getElementById("taskModal").classList.remove("hidden");

    const dateInput = document.getElementById("taskDate");
    dateInput.value = date || getLocalDateString();

    setTimeout(() => document.getElementById("taskInput").focus(), 100);
}

function closeTaskModal() {
    document.getElementById("taskModal").classList.add("hidden");
    document.getElementById("taskInput").value = "";
    document.getElementById("taskReminderTime").value = "";
}

function saveTask() {
    const name = document.getElementById("taskInput").value.trim();
    const subject = document.getElementById("taskSubject").value;
    const date = document.getElementById("taskDate").value;
    const priority = document.getElementById("taskPriority").value;
    const reminderTime = document.getElementById("taskReminderTime").value; // e.g. "09:30"

    if (!name) {
        showToast("⚠️ Please enter a task name!", "error");
        document.getElementById("taskInput").focus();
        return;
    }
    if (!date) {
        showToast("⚠️ Please select a date!", "error");
        return;
    }

    const task = {
        id: String(Date.now()),   // MUST be a string — Firestore .doc() requires a string path
        name,
        subject,
        date,
        priority,
        reminderTime: reminderTime || null,
        notified: false,
        completed: false,
        createdAt: new Date().toISOString()
    };

    tasks.push(task);
    saveTasks();
    closeTaskModal();

    renderTodayTasks();
    renderUpcomingTasks();
    updateStats();
    updateProgress();
    updateStreak();

    // If tasks page is visible, refresh it
    if (!document.getElementById("tasks").classList.contains("hidden")) {
        renderTasks();
    }
    if (!document.getElementById("calendar").classList.contains("hidden")) {
        renderCalendar();
    }

    const reminderMsg = reminderTime
        ? ` 🔔 Reminder set for ${reminderTime}.`
        : "";
    showToast(`✅ Task added: "${escapeHTML(name)}"${reminderMsg}`, "success");
}


/* =========================================================
   TASK LIST
========================================================= */

function renderTasks() {
    const container = document.getElementById("taskList");
    let visible = tasks;

    if (currentTaskFilter === "completed") visible = tasks.filter(t => t.completed);
    if (currentTaskFilter === "pending") visible = tasks.filter(t => !t.completed);

    if (visible.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">📚</div>
                <p>No tasks found.</p>
            </div>`;
        return;
    }

    container.innerHTML = visible.map(task => `
        <div class="task-item">
            <input type="checkbox" class="task-check"
                ${task.completed ? "checked" : ""}
                onchange="toggleTask(${task.id})">
            <div class="task-info">
                <h3 class="${task.completed ? "completed-task" : ""}">${escapeHTML(task.name)}</h3>
                <span>${task.subject} • ${formatDisplayDate(task.date)} • <span class="priority-badge priority-${(task.priority || 'Medium').toLowerCase()}">${task.priority || 'Medium'}</span></span>
            </div>
            <button class="delete-task" onclick="deleteTask(${task.id})" title="Delete task">🗑</button>
        </div>`).join("");
}

function setTaskFilter(filter) {
    currentTaskFilter = filter;

    document.querySelectorAll(".filter-button").forEach(btn => btn.classList.remove("active-filter"));
    const activeBtn = document.getElementById("filter-" + filter);
    if (activeBtn) activeBtn.classList.add("active-filter");

    renderTasks();
}

function openTaskFilter(filter) {
    showSection("tasks");
    setTaskFilter(filter);
}


/* =========================================================
   TOGGLE / DELETE TASK
========================================================= */

function toggleTask(id) {
    const sid = String(id);  // ensure string comparison
    tasks = tasks.map(task => {
        if (String(task.id) === sid) task.completed = !task.completed;
        return task;
    });
    saveTasks();
    renderTasks();
    renderTodayTasks();
    renderUpcomingTasks();
    updateStats();
    updateProgress();
}

let pendingDeleteId = null;

function deleteTask(id) {
    pendingDeleteId = id;
    document.getElementById("confirmTitle").textContent = "Delete Task?";
    document.getElementById("confirmMessage").textContent = "This action cannot be undone.";
    document.getElementById("confirmModal").classList.remove("hidden");
}

function confirmDelete() {
    if (pendingDeleteId === null) return;

    const sid = String(pendingDeleteId);  // ensure string comparison
    // Also delete from Firestore
    db.collection("tasks").doc(sid).delete().catch(e => console.warn("[Delete] Firestore error:", e));

    tasks = tasks.filter(t => String(t.id) !== sid);
    saveTasks();
    renderTasks();
    renderTodayTasks();
    renderUpcomingTasks();
    updateStats();
    updateProgress();
    renderCalendar();
    closeDayModal();
    closeConfirmModal();
    showToast("🗑️ Task deleted.", "info");
    pendingDeleteId = null;
}

function closeConfirmModal() {
    document.getElementById("confirmModal").classList.add("hidden");
    pendingDeleteId = null;
}


/* =========================================================
   TODAY'S TASKS
========================================================= */

function renderTodayTasks() {
    const container = document.getElementById("todayTasks");
    const today = getLocalDateString();
    const todayTasks = tasks.filter(t => t.date === today);

    if (todayTasks.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">🎉</div>
                <p>No tasks for today. Add one!</p>
            </div>`;
        return;
    }

    container.innerHTML = todayTasks.map(task => `
        <div class="task-item">
            <input type="checkbox" class="task-check"
                ${task.completed ? "checked" : ""}
                onchange="toggleTask(${task.id})">
            <div class="task-info">
                <h3 class="${task.completed ? "completed-task" : ""}">${escapeHTML(task.name)}</h3>
                <span>${task.subject}</span>
            </div>
            <span class="priority-badge priority-${task.priority.toLowerCase()}">${task.priority}</span>
        </div>`).join("");
}


/* =========================================================
   UPCOMING TASKS
========================================================= */

function renderUpcomingTasks() {
    const container = document.getElementById("upcomingTasks");
    const today = getLocalDateString();
    const upcoming = tasks
        .filter(t => t.date > today && !t.completed)
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(0, 5);

    if (upcoming.length === 0) {
        container.innerHTML = `<div class="empty-state"><p>No upcoming tasks. Plan ahead! 📅</p></div>`;
        return;
    }

    container.innerHTML = upcoming.map(t => {
        const d = new Date(t.date + "T00:00:00");
        const day = d.toLocaleDateString("en-IN", { weekday: "short" });
        const num = d.getDate();
        const mon = d.toLocaleDateString("en-IN", { month: "short" });
        return `
            <div class="upcoming-item">
                <div class="upcoming-date">
                    <div class="up-day">${day}</div>
                    <div class="up-num">${num}</div>
                    <div class="up-mon">${mon}</div>
                </div>
                <div class="upcoming-info">
                    <strong>${escapeHTML(t.name)}</strong>
                    <span>${t.subject} • ${t.priority} Priority</span>
                </div>
                <span class="priority-badge priority-${(t.priority || 'Medium').toLowerCase()}">${t.priority || 'Medium'}</span>
            </div>`;
    }).join("");
}


/* =========================================================
   STATISTICS
========================================================= */

function updateStats() {
    const total = tasks.length;
    const completed = tasks.filter(t => t.completed).length;
    const pending = total - completed;

    document.getElementById("totalTasks").textContent = total;
    document.getElementById("completedTasks").textContent = completed;
    document.getElementById("pendingTasks").textContent = pending;

    // Profile page stats
    const profileTotal = document.getElementById("profileTotal");
    const profileDone = document.getElementById("profileDone");
    if (profileTotal) profileTotal.textContent = total;
    if (profileDone) profileDone.textContent = completed;

    // Best quiz score
    const best = localStorage.getItem("bestQuizScore") || "0";
    const quizScoreEl = document.getElementById("quizScore");
    const bestScoreEl = document.getElementById("bestScore");
    if (quizScoreEl) quizScoreEl.textContent = best + "%";
    if (bestScoreEl) bestScoreEl.textContent = best + "%";
}


/* =========================================================
   PROGRESS
========================================================= */

function updateProgress() {
    const today = getLocalDateString();
    const todayTasks = tasks.filter(t => t.date === today);
    const done = todayTasks.filter(t => t.completed).length;
    const total = todayTasks.length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;

    const fillEl = document.getElementById("progressFill");
    const labelEl = document.getElementById("progressLabel");
    const pctEl = document.getElementById("progressPercent");

    if (fillEl) fillEl.style.width = pct + "%";
    if (labelEl) labelEl.textContent = `${done} / ${total} tasks`;
    if (pctEl) pctEl.textContent = `${pct}% Complete`;
}


/* =========================================================
   STREAK
========================================================= */

function updateStreak() {
    const lastDate = localStorage.getItem("lastActiveDate");
    let streak = parseInt(localStorage.getItem("streak") || "0");
    const today = getLocalDateString();

    if (lastDate !== today) {
        const yesterday = new Date();
        yesterday.setDate(yesterday.getDate() - 1);
        const yStr = getLocalDateString(yesterday);
        streak = (lastDate === yStr) ? streak + 1 : 1;
        localStorage.setItem("streak", streak);
        localStorage.setItem("lastActiveDate", today);
    }

    const streakEl = document.getElementById("streakCount");
    const profileEl = document.getElementById("profileStreak");
    if (streakEl) streakEl.textContent = `${streak} Day Streak`;
    if (profileEl) profileEl.textContent = streak;
}


/* =========================================================
   CALENDAR
========================================================= */

let calendarDate = new Date();
let selectedCalendarDate = null;

function previousMonth() {
    calendarDate.setMonth(calendarDate.getMonth() - 1);
    renderCalendar();
}

function nextMonth() {
    calendarDate.setMonth(calendarDate.getMonth() + 1);
    renderCalendar();
}

function renderCalendar() {
    const year = calendarDate.getFullYear();
    const month = calendarDate.getMonth();
    const today = new Date();

    document.getElementById("monthYear").textContent =
        new Date(year, month, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });

    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const container = document.getElementById("calendarDays");
    container.innerHTML = "";

    // Empty cells
    for (let i = 0; i < firstDay; i++) {
        container.innerHTML += `<div style="cursor:default;"></div>`;
    }

    // Day cells
    for (let day = 1; day <= daysInMonth; day++) {
        const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        const isToday = (day === today.getDate() && month === today.getMonth() && year === today.getFullYear());
        const hasTasks = tasks.some(t => t.date === dateStr);

        const cell = document.createElement("div");
        cell.textContent = day;
        if (isToday) cell.classList.add("calendar-today");
        if (hasTasks) cell.classList.add("has-task");
        cell.onclick = () => openDayModal(dateStr);
        container.appendChild(cell);
    }
}


/* =========================================================
   DAY MODAL (CALENDAR POPUP)
========================================================= */

function openDayModal(dateStr) {
    selectedCalendarDate = dateStr;

    const dateObj = new Date(dateStr + "T00:00:00");
    document.getElementById("selectedDateTitle").textContent =
        dateObj.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

    const dayTasks = tasks.filter(t => t.date === dateStr);
    const container = document.getElementById("selectedDateTasks");

    if (dayTasks.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">📚</div>
                <p>No study tasks for this date.</p>
            </div>`;
    } else {
        container.innerHTML = dayTasks.map(task => `
            <div class="selected-task">
                <div>
                    <strong>${escapeHTML(task.name)}</strong>
                    <br>
                    <small>${task.subject} • <span class="priority-badge priority-${task.priority.toLowerCase()}">${task.priority}</span></small>
                </div>
                <input type="checkbox" class="task-check"
                    ${task.completed ? "checked" : ""}
                    onchange="toggleTask(${task.id}); openDayModal('${dateStr}')">
            </div>`).join("");
    }

    document.getElementById("dayModal").classList.remove("hidden");
}

function closeDayModal() {
    document.getElementById("dayModal").classList.add("hidden");
}

function addTaskForSelectedDate() {
    closeDayModal();
    openTaskModal(selectedCalendarDate);
}


/* =========================================================
   QUIZ ENGINE
========================================================= */
let currentQuiz = [];
let currentQ = 0;
let quizScoreNum = 0;
let activeSubject = "";
let selectedUnit = null;
let selectedDifficulty = "easy";
let selectedQuestionCount = 5;

/* QUIZ SETUP FLOW */

function showQuizSetup(subject) {
    if (!quizData[subject]) return;
    activeSubject = subject;
    selectedUnit = null;

    // Hide subject cards, show setup
    document.getElementById("quizSubjects").classList.add("hidden");
    document.getElementById("quizArea").classList.add("hidden");
    const setup = document.getElementById("quizSetup");
    setup.classList.remove("hidden");

    // Set title
    document.getElementById("setupSubjectTitle").textContent =
        quizData[subject].icon + " " + quizData[subject].title;

    // Render unit buttons
    const unitContainer = document.getElementById("unitButtons");
    const units = quizData[subject].units;
    unitContainer.innerHTML = Object.keys(units).map(num => `
        <button class="unit-btn" onclick="selectUnit(${num}, this)">
            <span class="unit-num">Unit ${num}</span>
            <span class="unit-name">${units[num].name}</span>
        </button>
    `).join("");
}

function selectUnit(unitNum, btn) {
    selectedUnit = unitNum;
    document.querySelectorAll(".unit-btn").forEach(b => b.classList.remove("active-unit"));
    btn.classList.add("active-unit");
}

function setDifficulty(diff, btn) {
    selectedDifficulty = diff;
    document.querySelectorAll(".diff-btn").forEach(b => b.classList.remove("active-diff"));
    btn.classList.add("active-diff");
}

let currentQuizCount = 10; // Default is now 10

function setQuestionCount(count, btn) {
    currentQuizCount = parseInt(count, 10); // always a true integer
    console.log('✅ setQuestionCount called — currentQuizCount set to:', currentQuizCount);

    // Clear the custom input box when a button is clicked
    document.getElementById('customQuestionCount').value = '';

    // Update active button styling
    document.querySelectorAll('.count-btn').forEach(b => b.classList.remove('active-count'));
    if (btn) {
        btn.classList.add('active-count');
    }
}

// Function to handle the custom typing box with a limit of 70
function setCustomQuestionCount(value) {
    let num = parseInt(value);

    // If the number entered is greater than 70, force it to 70
    if (num > 70) {
        num = 70;
        document.getElementById('customQuestionCount').value = 70;
    }

    if (num && num > 0) {
        currentQuizCount = num;

        // Remove active class from all buttons because user typed a custom number
        document.querySelectorAll('.count-btn').forEach(b => b.classList.remove('active-count'));
    } else {
        // If they clear the box, default back to 10
        currentQuizCount = 10;

        // Add active class back to the 10 button
        const buttons = document.querySelectorAll('.count-btn');
        if (buttons.length > 0) {
            buttons[0].classList.add('active-count');
        }
    }
}


function backToSubjects() {
    document.getElementById("quizSetup").classList.add("hidden");
    document.getElementById("quizArea").classList.add("hidden");
    document.getElementById("quizSubjects").classList.remove("hidden");
}

function launchQuiz() {
    const requestedCount = parseInt(currentQuizCount, 10);
    console.log("🎯 launchQuiz — requestedCount:", requestedCount, "| difficulty:", selectedDifficulty, "| unit:", selectedUnit);

    if (selectedUnit === null) {
        showToast("⚠️ Please select a unit first!", "error");
        return;
    }

    const unitData = quizData[activeSubject].units[selectedUnit];
    if (!unitData) {
        showToast("⚠️ Unit data not found!", "error");
        return;
    }

    let questions = [...(unitData[selectedDifficulty] || [])];
    console.log("📦 Questions in chosen difficulty:", questions.length);

    if (questions.length === 0) {
        showToast("⚠️ No questions for this difficulty!", "error");
        return;
    }

    // Pool from other difficulties if we need more questions
    if (requestedCount > questions.length) {
        ["easy", "moderate", "hard"].forEach(diff => {
            if (diff !== selectedDifficulty && unitData[diff]) {
                questions = questions.concat(unitData[diff]);
            }
        });
        console.log("🔄 After pooling all difficulties:", questions.length, "questions available");
    }

    // Shuffle and slice to exact requested count
    questions = questions.sort(() => Math.random() - 0.5).slice(0, requestedCount);
    console.log("✂️ Final questions after slice:", questions.length);

    currentQuiz = questions;
    currentQ = 0;
    quizScoreNum = 0;

    document.getElementById("quizSetup").classList.add("hidden");
    document.getElementById("quizArea").classList.remove("hidden");
    document.getElementById("quizArea").scrollIntoView({ behavior: "smooth", block: "start" });

    renderQuizQuestion();
}


/* QUIZ RENDERING */

function renderQuizQuestion() {
    const area = document.getElementById("quizArea");

    if (currentQ >= currentQuiz.length) {
        finishQuiz();
        return;
    }

    const q = currentQuiz[currentQ];
    const pct = Math.round((currentQ / currentQuiz.length) * 100);
    const unitName = quizData[activeSubject].units[selectedUnit].name;
    const diffLabel = selectedDifficulty.charAt(0).toUpperCase() + selectedDifficulty.slice(1);

    area.innerHTML = `
        <div class="quiz-q-num">
            ${quizData[activeSubject].icon} ${quizData[activeSubject].title} — Unit ${selectedUnit}: ${unitName}
            <span style="float:right; color: var(--text-3);">${diffLabel} • Q${currentQ + 1} of ${currentQuiz.length}</span>
        </div>

        <h2 id="quizQuestion">${escapeHTML(q.q)}</h2>

        <div id="quizOptions">
            ${q.options.map((opt, i) =>
        `<button class="quiz-option" id="qopt-${i}" onclick="answerQuiz(${i})">${escapeHTML(opt)}</button>`
    ).join("")}
        </div>

        <div class="quiz-progress-bar-wrap">
            <div class="quiz-progress-bar" style="width:${pct}%"></div>
        </div>
    `;
}

function answerQuiz(index) {
    const q = currentQuiz[currentQ];
    const buttons = document.querySelectorAll(".quiz-option");

    buttons.forEach((btn, i) => {
        btn.disabled = true;
        btn.onclick = null;
        if (i === q.answer) btn.classList.add("correct");
        else if (i === index) btn.classList.add("wrong");
    });

    if (index === q.answer) quizScoreNum++;
    currentQ++;
    setTimeout(() => renderQuizQuestion(), 1200);
}

function finishQuiz() {
    const pct = Math.round((quizScoreNum / currentQuiz.length) * 100);

    // Save history
    const history = JSON.parse(localStorage.getItem("quizHistory") || "[]");
    const unitName = quizData[activeSubject].units[selectedUnit].name;
    history.unshift({
        subject: activeSubject,
        unit: `Unit ${selectedUnit}: ${unitName}`,
        difficulty: selectedDifficulty,
        score: quizScoreNum,
        total: currentQuiz.length,
        pct,
        date: new Date().toLocaleDateString("en-IN")
    });
    localStorage.setItem("quizHistory", JSON.stringify(history.slice(0, 20)));

    // Best score
    const oldBest = parseInt(localStorage.getItem("bestQuizScore") || "0");
    if (pct > oldBest) localStorage.setItem("bestQuizScore", String(pct));

    updateStats();

    // 1. Determine the emoji based on score
    const emoji = pct === 100 ? "🌟" : pct >= 80 ? "🏆" : pct >= 50 ? "👍" : "💪";

    // 2. Define motivational quotes based on performance tiers
    const perfectionQuotes = [
        "Flawless victory! You're a master at this. 🚀",
        "A perfect score! Your hard work is paying off. ✨",
        "Incredible! You absolutely crushed it. 💯"
    ];
    const excellentQuotes = [
        "Excellent work! You're so close to perfection. 🔥",
        "Brilliant job! Keep up the great momentum.",
        "You're doing amazing! Just a tiny bit more to go."
    ];
    const goodQuotes = [
        "Good job! You're getting the hang of this. 📈",
        "Solid effort! Review your mistakes and try again.",
        "Not bad at all! Keep studying, you're improving."
    ];
    const tryHarderQuotes = [
        "Every master was once a beginner. Keep trying! 🌱",
        "Don't give up! Mistakes are proof that you are trying.",
        "Keep studying — you'll get there! Consistency is key. 🧠"
    ];

    // 3. Select the right array of quotes based on the score percentage (pct)
    let quotesArray;
    if (pct === 100) {
        quotesArray = perfectionQuotes;
    } else if (pct >= 80) {
        quotesArray = excellentQuotes;
    } else if (pct >= 50) {
        quotesArray = goodQuotes;
    } else {
        quotesArray = tryHarderQuotes;
    }

    // 4. Pick a random quote from the selected array
    const msg = quotesArray[Math.floor(Math.random() * quotesArray.length)];


    document.getElementById("quizArea").innerHTML = `
        <div class="quiz-result">
            <div class="result-emoji">${emoji}</div>
            <h2>${pct}%</h2>
            <p>${msg}</p>
            <p style="font-size:14px; color: var(--text-3);">${quizScoreNum} / ${currentQuiz.length} correct • ${selectedDifficulty.charAt(0).toUpperCase() + selectedDifficulty.slice(1)}</p>
            <div style="margin-top:20px; display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">
                <button class="primary-button" onclick="showQuizSetup('${activeSubject}')">Try Again</button>
                <button class="cancel-button" onclick="backToSubjects()">Back to Subjects</button>
            </div>
        </div>`;

    renderQuizHistory();
}

function renderQuizHistory() {
    const history = JSON.parse(localStorage.getItem("quizHistory") || "[]");
    const container = document.getElementById("quizHistory");
    if (!container) return;

    if (history.length === 0) {
        container.innerHTML = `<div class="empty-state"><div class="empty-icon">📝</div><p>No quizzes taken yet.</p></div>`;
        return;
    }

    container.innerHTML = history.slice(0, 10).map(h => {
        const icon = quizData[h.subject]?.icon || "📝";
        const pctColor = h.pct >= 80 ? "var(--green)" : h.pct >= 60 ? "var(--orange)" : "var(--red)";
        const diffBadge = h.difficulty ? ` • ${h.difficulty.charAt(0).toUpperCase() + h.difficulty.slice(1)}` : "";
        const unitInfo = h.unit ? ` • ${h.unit}` : "";
        return `
            <div class="task-item">
                <div style="font-size:24px;">${icon}</div>
                <div class="task-info">
                    <h3>${quizData[h.subject]?.title || h.subject}${unitInfo}</h3>
                    <span>${h.date} • ${h.score}/${h.total}${diffBadge}</span>
                </div>
                <strong style="color:${pctColor}; font-size:18px;">${h.pct}%</strong>
            </div>`;
    }).join("");
}



/* =========================================================
   MOTIVATION
========================================================= */

function newQuote() {
    const q = quotes[Math.floor(Math.random() * quotes.length)];
    document.getElementById("largeQuote").textContent = q.text;
    document.getElementById("quoteAuthor").textContent = q.author ? `— ${q.author}` : "";
    document.getElementById("dashboardQuote").textContent = q.text;
}

function setDailyQuote() {
    // Pick a quote based on the day of year (consistent within a day)
    const dayOfYear = Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 0)) / 86400000);
    const q = quotes[dayOfYear % quotes.length];
    document.getElementById("largeQuote").textContent = q.text;
    document.getElementById("quoteAuthor").textContent = q.author ? `— ${q.author}` : "";
    document.getElementById("dashboardQuote").textContent = q.text;
}

function renderQuoteGrid() {
    const grid = document.getElementById("quoteGrid");
    if (!grid) return;

    const shuffled = [...quotes].sort(() => 0.5 - Math.random()).slice(0, 6);
    grid.innerHTML = shuffled.map((q, i) => `
        <div class="quote-card" style="animation-delay:${i * 0.05}s">
            <p>"${escapeHTML(q.text)}"</p>
            ${q.author ? `<span>— ${escapeHTML(q.author)}</span>` : ""}
        </div>`).join("");
}


/* =========================================================
   AI CHAT
========================================================= */

function sendChat() {
    const input = document.getElementById("chatInput");
    const msg = input.value.trim();
    if (!msg) return;
    input.value = "";

    appendChatMessage(escapeHTML(msg), "user");

    const typingId = appendTyping();
    setTimeout(() => {
        removeTyping(typingId);
        const reply = getAIResponse(msg);
        appendChatMessage(reply, "bot");
    }, 700 + Math.random() * 500);
}

function sendQuickPrompt(text) {
    document.getElementById("chatInput").value = text;
    sendChat();
}

function clearChat() {
    const container = document.getElementById("chatMessages");
    container.innerHTML = `
        <div class="chat-msg bot-msg">
            <div class="bot-avatar">🤖</div>
            <div class="chat-bubble">
                Chat cleared! Ask me anything about your studies, ${STUDENT_NAME}! 😊
            </div>
        </div>`;
}

function appendChatMessage(text, sender) {
    const container = document.getElementById("chatMessages");
    const div = document.createElement("div");
    div.className = `chat-msg ${sender === "bot" ? "bot-msg" : "user-msg"}`;

    if (sender === "bot") {
        div.innerHTML = `<div class="bot-avatar">🤖</div><div class="chat-bubble">${text}</div>`;
    } else {
        div.innerHTML = `<div class="chat-bubble">${text}</div>`;
    }

    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
}

function appendTyping() {
    const uid = "typing-" + Date.now();
    const container = document.getElementById("chatMessages");
    const div = document.createElement("div");
    div.id = uid;
    div.className = "chat-msg bot-msg";
    div.innerHTML = `
        <div class="bot-avatar">🤖</div>
        <div class="chat-bubble">
            <div class="typing-bubble">
                <span></span><span></span><span></span>
            </div>
        </div>`;
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
    return uid;
}

function removeTyping(id) {
    const el = document.getElementById(id);
    if (el) el.remove();
}


/* =========================================================
   PROFILE
========================================================= */

function renderProfile() {
    const total = tasks.length;
    const completed = tasks.filter(t => t.completed).length;
    const best = localStorage.getItem("bestQuizScore") || "0";
    const streak = localStorage.getItem("streak") || "0";

    const profileTotal = document.getElementById("profileTotal");
    const profileDone = document.getElementById("profileDone");
    const profileBest = document.getElementById("profileBest");
    const profileStreak = document.getElementById("profileStreak");

    if (profileTotal) profileTotal.textContent = total;
    if (profileDone) profileDone.textContent = completed;
    if (profileBest) profileBest.textContent = best + "%";
    if (profileStreak) profileStreak.textContent = streak;

    renderAchievements(total, completed, parseInt(best), parseInt(streak));
}

function renderAchievements(total, completed, best, streak) {
    const list = document.getElementById("achievementList");
    if (!list) return;

    const achievements = [
        { icon: "🎯", title: "First Task", desc: "Added your first task", unlocked: total >= 1 },
        { icon: "✅", title: "Task Master", desc: "Completed 5 tasks", unlocked: completed >= 5 },
        { icon: "📚", title: "Planner Pro", desc: "Added 10+ tasks", unlocked: total >= 10 },
        { icon: "🧠", title: "Quiz Taker", desc: "Took your first quiz", unlocked: best > 0 },
        { icon: "🏆", title: "High Scorer", desc: "Scored 80%+ in a quiz", unlocked: best >= 80 },
        { icon: "🔥", title: "On Fire", desc: "Maintained a 3-day streak", unlocked: streak >= 3 },
        { icon: "⭐", title: "Study Star", desc: "7-day study streak", unlocked: streak >= 7 },
        { icon: "💎", title: "Perfect Score", desc: "Scored 100% in a quiz", unlocked: best >= 100 }
    ];

    list.innerHTML = achievements.map(a => `
        <div class="achievement-badge ${a.unlocked ? "" : "locked"}">
            <div class="ach-icon">${a.icon}</div>
            <strong>${a.title}</strong>
            <small>${a.desc}</small>
        </div>`).join("");
}


/* =========================================================
   INITIAL LOAD
========================================================= */

document.addEventListener("DOMContentLoaded", () => {
    // Load data
    loadTasks();
    loadDarkMode();

    // Set greeting & date
    setGreeting();
    setTodayDate();

    // Set daily quote
    setDailyQuote();

    // Render dashboard
    renderTodayTasks();
    renderUpcomingTasks();
    updateStats();
    updateProgress();
    updateStreak();
    renderCalendar();
    renderQuizHistory();

    // 🔔 Initialise push notifications + service worker
    initNotifications();

    // ⏰ Start local reminder checker (fires every 30 seconds)
    scheduleLocalReminders();

    // 🔊 Listen for PLAY_ALARM messages from service worker (background push click)
    if ("serviceWorker" in navigator) {
        navigator.serviceWorker.addEventListener("message", (event) => {
            if (event.data?.type === "PLAY_ALARM") {
                playAlarmSound();
                const taskId = event.data.taskId;
                showToast(`⏰ Study Reminder! Task: ${taskId ? "check your tasks" : "Time to study!"}`, "success", 10000);
            }
        });
    }

    // 🔊 If opened via notification click (?alarm=1 in URL), play alarm
    if (new URLSearchParams(window.location.search).get("alarm") === "1") {
        setTimeout(playAlarmSound, 800);
        // Clean URL without reloading
        window.history.replaceState({}, "", window.location.pathname);
    }
});

/* =========================================================
   WELCOME SCREEN
========================================================= */

function dismissWelcome() {
    const screen = document.getElementById("welcomeScreen");
    screen.classList.add("hide");

    // Remove from DOM after animation finishes
    setTimeout(() => {
        screen.remove();
    }, 700);
}

// Auto-dismiss after 10 seconds if user doesn't click
// (remove these 3 lines if you don't want auto-dismiss)
setTimeout(() => {
    if (document.getElementById("welcomeScreen")) {
        dismissWelcome();
    }
}, 10000);

screen.classList.add("hide");

// Remove from DOM after animation finishes
setTimeout(() => {
    screen.remove();
}, 700);
}

// Auto-dismiss after 10 seconds if user doesn't click
// (remove these 3 lines if you don't want auto-dismiss)
setTimeout(() => {
    if (document.getElementById("welcomeScreen")) {
        dismissWelcome();
    }
}, 10000);

