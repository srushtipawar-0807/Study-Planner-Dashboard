// Quiz Questions for Each Subject
const quizzes = {
  os: [
    { q: "Which scheduling algorithm may cause starvation?", options: ["FCFS", "SJF", "Round Robin"], answer: "SJF" },
    { q: "Which OS is open-source?", options: ["Windows", "Linux", "MacOS"], answer: "Linux" },
    { q: "Which memory management technique uses paging?", options: ["Segmentation", "Paging", "Swapping"], answer: "Paging" }
  ],
  se: [
    { q: "Which model is known as the 'classic' software development model?", options: ["Waterfall", "Agile", "Spiral"], answer: "Waterfall" },
    { q: "Which diagram shows system interactions?", options: ["Use Case Diagram", "ER Diagram", "Class Diagram"], answer: "Use Case Diagram" },
    { q: "Which testing ensures modules work together?", options: ["Unit Testing", "Integration Testing", "System Testing"], answer: "Integration Testing" }
  ],
  da: [
    { q: "Which language is widely used for data analytics?", options: ["C", "Python", "Assembly"], answer: "Python" },
    { q: "Which visualization library is used in Python?", options: ["Matplotlib", "NumPy", "Pandas"], answer: "Matplotlib" },
    { q: "Which type of data is categorical?", options: ["Height", "Weight", "Gender"], answer: "Gender" }
  ]
};

let current = 0, score = 0, activeQuiz = [];

function startQuiz(subject) {
  activeQuiz = quizzes[subject];
  current = 0; score = 0;
  document.getElementById("quiz-area").innerHTML = "";
  showQuestion();
}

function showQuestion() {
  if (current < activeQuiz.length) {
    const q = activeQuiz[current];
    let html = `<p>${q.q}</p>`;
    q.options.forEach(opt => {
      html += `<button onclick="checkAnswer('${opt}')">${opt}</button>`;
    });
    document.getElementById("quiz-area").innerHTML = html;
  } else {
    showResult();
  }
}

function checkAnswer(selected) {
  if (selected === activeQuiz[current].answer) score++;
  current++;
  updateProgress();
  showQuestion();
}

function updateProgress() {
  const percent = Math.round((score / activeQuiz.length) * 100);
  document.getElementById("progress-bar").innerHTML =
    `<div id="progress-fill" style="width:${percent}%"></div>`;
}

function showResult() {
  document.getElementById("quiz-area").innerHTML =
    `<h3>You scored ${score}/${activeQuiz.length}</h3>`;
  const quotes = [
    "Great job! Keep pushing toward your exams!",
    "Consistency beats intensity — keep studying!",
    "You’re building success one answer at a time!"
  ];
  document.getElementById("motivational-quote").innerText =
    quotes[Math.floor(Math.random() * quotes.length)];
}
document.addEventListener('DOMContentLoaded', function() {
  const calendarEl = document.getElementById('calendar-container');
  const savedEvents = JSON.parse(localStorage.getItem("studyEvents")) || [];
  const defaultEvents = [
    { title: 'Operating System Exam', start: '2026-09-10' },
    { title: 'Software Engineering Project Deadline', start: '2026-09-15' },
    { title: 'Data Analytics Exam', start: '2026-09-20' }
  ];

  const calendar = new FullCalendar.Calendar(calendarEl, {
    initialView: 'dayGridMonth',
    events: defaultEvents.concat(savedEvents),
    dateClick: function(info) {
      const task = prompt('Enter study task for ' + info.dateStr);
      if (task) {
        calendar.addEvent({ title: task, start: info.dateStr, color: 'green' });
        let stored = JSON.parse(localStorage.getItem("studyEvents")) || [];
        stored.push({ title: task, start: info.dateStr, color: 'green' });
        localStorage.setItem("studyEvents", JSON.stringify(stored));
      }
    },
    eventClick: function(info) {
      if (confirm('Delete task: "' + info.event.title + '"?')) {
        info.event.remove();
        let stored = JSON.parse(localStorage.getItem("studyEvents")) || [];
        stored = stored.filter(function(e) {
          return !(e.title === info.event.title && e.start === info.event.startStr);
        });
        localStorage.setItem("studyEvents", JSON.stringify(stored));
      }
    }
  });
  calendar.render();
});
// Reminder check function
function checkReminders() {
  const today = new Date().toISOString().split("T")[0]; // current date in YYYY-MM-DD
  const savedEvents = JSON.parse(localStorage.getItem("studyEvents")) || [];

  savedEvents.forEach(event => {
    // Check if event is today or tomorrow
    const eventDate = new Date(event.start);
    const todayDate = new Date(today);
    const diffDays = Math.floor((eventDate - todayDate) / (1000 * 60 * 60 * 24));

    if (diffDays === 0) {
      alert(`📢 Reminder: "${event.title}" is TODAY!`);
    } else if (diffDays === 1) {
      alert(`📢 Reminder: "${event.title}" is TOMORROW!`);
    }
  });
}

// Run reminder check when page loads
document.addEventListener("DOMContentLoaded", checkReminders);

