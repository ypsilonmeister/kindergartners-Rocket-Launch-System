/* ============================================================
   あさのしたく タイマー — app.js
   Pure JS, no libraries. Voice announcements use pre-generated
   Gemini TTS clips (Aoede, in audio/); texts without a clip fall
   back to the Web Speech API.
   ============================================================ */

// ===== Task definitions =====
const TASKS = [
  { id: 'breakfast', name: '朝ごはん', emoji: '🍚', color: '#FF9A76', defaultMin: 15 },
  { id: 'teeth',     name: '歯みがき',   emoji: '🪥', color: '#6BCB77', defaultMin: 3  },
  { id: 'clothes',   name: '着がえ',     emoji: '👕', color: '#9B59B6', defaultMin: 5  },
  { id: 'prepare',   name: '準備',       emoji: '🎒', color: '#3498DB', defaultMin: 5  },
];

// ===== Voice messages =====
// Each scene has several variants; pickVoice() chooses one at random,
// avoiding an immediate repeat of the previous variant for that scene.
const VOICE = {
  taskStart: [
    '{name}の時間だよ！がんばろう！',
    'つぎは{name}。レッツゴー！',
    '{name}のミッション、スタート！',
    'さあ、{name}の時間だよ',
    '{name}、はじめようか',
  ],
  timeWarning5: [
    '全体の残り時間、あと5分！',
    'あと5分でリフトオフ。準備はすすんでる？',
    '残り5分。ラストスパートの時間だよ',
  ],
  timeWarning3: [
    'あと3分！もうすこしだよ！',
    '残り3分。カウントダウンに入ったよ',
    'あと3分、急ぎ足でいこう',
  ],
  timeWarning1: [
    'あと1分！急いで！',
    '残り1分、カウントダウン開始！',
    'あと1分だよ、ダッシュ！',
  ],
  taskDoneFast: [
    'すごい！早くできたね！',
    'ミッションクリア、最速記録かも！',
    '完璧なペース！その調子',
  ],
  taskDoneOk: [
    'よくできたね！次もがんばろう！',
    'クリア！次のミッションへ進もう',
    '時間どおり。いい感じだね',
  ],
  taskDoneSlow: [
    '終わったね！次はもうすこし早くやってみよう！',
    'クリアはクリア。次はもっと速くいけるよ',
    '時間はかかったけど、ちゃんと終わらせたね',
  ],
  allDoneOnTime: [
    'やったー！全部時間どおりにできたよ！すごいね！',
    '全ミッション完了。リフトオフ成功！',
    '全部できた！すごい朝だね',
  ],
  allDoneLate: [
    'おつかれさま！次はもうすこし早くできるよ！がんばろうね！',
    'おつかれさま！全部終わらせたのが大事だよ',
    '最後までやり切ったね。それが一番えらい',
  ],
  overtime: [
    '時間を過ぎちゃったけど、おちついて終わらせよう！',
    '大丈夫、まずは今のを終わらせよう',
    '予定より押してるけど、焦らなくて平気。一個ずついこう',
  ],
};

const lastVoiceIdx = {};
function pickVoice(key, task) {
  const variants = VOICE[key];
  let idx = 0;
  if (variants.length > 1) {
    do {
      idx = Math.floor(Math.random() * variants.length);
    } while (idx === lastVoiceIdx[key]);
  }
  lastVoiceIdx[key] = idx;
  const text = variants[idx];
  const resolved = task ? text.replaceAll('{name}', task.name) : text;
  return { text: resolved, clip: clipPathFor(key, idx, task) };
}

// ===== Pre-generated voice clips (Gemini TTS, Aoede) =====
// One MP3 per variant in audio/ (see audio/manifest.tsv). A clip is
// used only when it says exactly the text that would be spoken:
// task-start clips exist for the four built-in tasks under their
// default names, so a renamed or user-added task falls back to the
// Web Speech API instead of announcing the wrong name.
const CLIP_BASENAMES = {
  timeWarning5: 'time-warning-5',
  timeWarning3: 'time-warning-3',
  timeWarning1: 'time-warning-1',
  taskDoneFast: 'task-done-fast',
  taskDoneOk: 'task-done-ok',
  taskDoneSlow: 'task-done-slow',
  allDoneOnTime: 'all-done-on-time',
  allDoneLate: 'all-done-late',
  overtime: 'overtime',
};

function clipPathFor(key, idx, task) {
  if (key === 'taskStart') {
    if (!task) return null;
    const builtin = TASKS.find(t => t.id === task.id);
    if (!builtin || builtin.name !== task.name) return null;
    return `audio/task-start-${task.id}-${idx + 1}.mp3`;
  }
  const base = CLIP_BASENAMES[key];
  return base ? `audio/${base}-${idx + 1}.mp3` : null;
}

// ===== State =====
const state = {
  tasks: TASKS.map(t => ({ ...t, minutes: t.defaultMin })),
  targetTime: '07:30',
  currentTaskIdx: 0,
  deadlineMs: null,
  startTimestamp: null,     // Date when routine started
  taskStartTimestamp: null, // Date when current task started
  taskResults: [],          // { id, planned, actual }
  timerInterval: null,
  voiceEnabled: true,
  spokenFlags: {},          // track which warnings were spoken
  theme: 'cute',            // 'cute' or 'space'
};

// ===== DOM cache =====
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

// ===== Circumference for SVG timer =====
const TIMER_R = 140;
const TIMER_C = 2 * Math.PI * TIMER_R;

// ===== Init =====
function init() {
  loadSettings();
  loadTheme();
  renderTaskSettings();
  updateTotalMinutes();
  bindEvents();
  $('#timer-progress-circle').setAttribute('stroke-dasharray', TIMER_C);
  $('#timer-progress-circle').setAttribute('stroke-dashoffset', '0');
}

// ===== Settings persistence =====
function loadSettings() {
  try {
    const saved = localStorage.getItem('asa_settings_v2');
    if (saved) {
      const s = JSON.parse(saved);
      state.targetTime = s.targetTime || '07:30';
      if (s.tasks) {
        state.tasks = s.tasks;
      }
    } else {
      // 旧バージョンからの移行
      const oldSaved = localStorage.getItem('asa_settings');
      if (oldSaved) {
        const s = JSON.parse(oldSaved);
        state.targetTime = s.targetTime || '07:30';
        if (s.taskMinutes) {
          state.tasks = TASKS.map(t => ({
            ...t,
            minutes: s.taskMinutes[t.id] != null ? s.taskMinutes[t.id] : t.defaultMin
          }));
        }
      } else {
        state.tasks = TASKS.map(t => ({ ...t, minutes: t.defaultMin }));
      }
    }
  } catch (e) {
    state.tasks = TASKS.map(t => ({ ...t, minutes: t.defaultMin }));
  }
  $('#target-time').value = state.targetTime;
}

function saveSettings() {
  localStorage.setItem('asa_settings_v2', JSON.stringify({
    targetTime: state.targetTime,
    tasks: state.tasks,
  }));
}

// ===== Render task settings on setup screen =====
function renderTaskSettings() {
  const list = $('#task-settings-list');
  list.innerHTML = '';
  state.tasks.forEach((task, i) => {
    const row = document.createElement('div');
    row.className = 'task-setting-row';
    row.setAttribute('data-idx', i);

    const isFirst = i === 0;
    const isLast = i === state.tasks.length - 1;
    const canDelete = state.tasks.length > 1;

    row.innerHTML = `
      <div class="ts-reorder">
        <button class="ts-reorder-btn ts-up" data-idx="${i}" ${isFirst ? 'disabled' : ''} aria-label="上へ">▲</button>
        <button class="ts-reorder-btn ts-down" data-idx="${i}" ${isLast ? 'disabled' : ''} aria-label="下へ">▼</button>
      </div>
      <input type="text" class="ts-emoji-input" value="${task.emoji}" data-idx="${i}" maxlength="2" title="絵文字">
      <input type="text" class="ts-name-input" value="${task.name}" data-idx="${i}" placeholder="したくの名前">
      <div class="ts-controls">
        <button class="ts-btn ts-min-btn" data-idx="${i}" data-dir="-1" aria-label="へらす">−</button>
        <span class="ts-minutes" id="ts-min-${i}">${task.minutes}分</span>
        <button class="ts-btn ts-min-btn" data-idx="${i}" data-dir="1" aria-label="ふやす">＋</button>
      </div>
      <button class="ts-delete-btn" data-idx="${i}" ${canDelete ? '' : 'disabled'} aria-label="削除">🗑️</button>
    `;
    list.appendChild(row);
  });
}

function updateTotalMinutes() {
  const total = state.tasks.reduce((s, t) => s + t.minutes, 0);
  $('#total-minutes').textContent = total;
}

// ===== Screen navigation =====
function showScreen(id) {
  $$('.screen').forEach(s => s.classList.remove('active'));
  $(`#${id}`).classList.add('active');
}

// ===== Bind events =====
function bindEvents() {
  // Task settings list event delegation (buttons)
  $('#task-settings-list').addEventListener('click', (e) => {
    // 時間調整ボタン
    const minBtn = e.target.closest('.ts-min-btn');
    if (minBtn) {
      const idx = parseInt(minBtn.dataset.idx);
      const dir = parseInt(minBtn.dataset.dir);
      state.tasks[idx].minutes = Math.max(1, state.tasks[idx].minutes + dir);
      $(`#ts-min-${idx}`).textContent = state.tasks[idx].minutes + '分';
      updateTotalMinutes();
      saveSettings();
      return;
    }

    // 上へボタン
    const upBtn = e.target.closest('.ts-up');
    if (upBtn) {
      const idx = parseInt(upBtn.dataset.idx);
      if (idx > 0) {
        const temp = state.tasks[idx];
        state.tasks[idx] = state.tasks[idx - 1];
        state.tasks[idx - 1] = temp;
        renderTaskSettings();
        updateTotalMinutes();
        saveSettings();
      }
      return;
    }

    // 下へボタン
    const downBtn = e.target.closest('.ts-down');
    if (downBtn) {
      const idx = parseInt(downBtn.dataset.idx);
      if (idx < state.tasks.length - 1) {
        const temp = state.tasks[idx];
        state.tasks[idx] = state.tasks[idx + 1];
        state.tasks[idx + 1] = temp;
        renderTaskSettings();
        updateTotalMinutes();
        saveSettings();
      }
      return;
    }

    // 削除ボタン
    const deleteBtn = e.target.closest('.ts-delete-btn');
    if (deleteBtn) {
      const idx = parseInt(deleteBtn.dataset.idx);
      if (state.tasks.length > 1) {
        state.tasks.splice(idx, 1);
        renderTaskSettings();
        updateTotalMinutes();
        saveSettings();
      }
      return;
    }
  });

  // Task input fields change (save automatically)
  $('#task-settings-list').addEventListener('change', (e) => {
    const emojiInput = e.target.closest('.ts-emoji-input');
    if (emojiInput) {
      const idx = parseInt(emojiInput.dataset.idx);
      state.tasks[idx].emoji = emojiInput.value || '✨';
      saveSettings();
      return;
    }

    const nameInput = e.target.closest('.ts-name-input');
    if (nameInput) {
      const idx = parseInt(nameInput.dataset.idx);
      state.tasks[idx].name = nameInput.value || 'したく';
      saveSettings();
      return;
    }
  });

  // 「やることを追加」ボタン
  $('#add-task-btn').addEventListener('click', () => {
    addNewTask();
  });

  // Target time change
  $('#target-time').addEventListener('change', (e) => {
    if (!e.target.validity.valid) return;
    state.targetTime = e.target.value;
    saveSettings();
  });

  // Start button
  $('#start-btn').addEventListener('click', () => startRoutine());

  // Done button
  $('#done-btn').addEventListener('click', () => completeCurrentTask());

  // Stats button
  $('#stats-btn').addEventListener('click', () => { renderStats(); showScreen('stats-screen'); });

  // Back button (stats)
  $('#back-btn').addEventListener('click', () => showScreen('setup-screen'));

  // Retry button
  $('#retry-btn').addEventListener('click', () => { resetRoutine(); showScreen('setup-screen'); });

  // Go stats from complete
  $('#go-stats-btn').addEventListener('click', () => { renderStats(); showScreen('stats-screen'); });

  // Sound toggle
  $('#sound-toggle').addEventListener('click', () => {
    state.voiceEnabled = !state.voiceEnabled;
    $('#sound-toggle').textContent = state.voiceEnabled ? '🔊' : '🔇';
  });

  // Theme toggle
  $('#theme-btn-cute').addEventListener('click', () => setTheme('cute'));
  $('#theme-btn-space').addEventListener('click', () => setTheme('space'));
}

// ===== Add new task =====
const PALETTE = ['#FF9A76', '#6BCB77', '#9B59B6', '#3498DB', '#F1C40F', '#E74C3C', '#1ABC9C', '#FD79A8'];

function addNewTask() {
  const color = PALETTE[state.tasks.length % PALETTE.length];
  const newTask = {
    id: 'task_' + Date.now(),
    name: '新しいしたく',
    emoji: '✨',
    color: color,
    minutes: 5
  };
  state.tasks.push(newTask);
  renderTaskSettings();
  updateTotalMinutes();
  saveSettings();
}

// ===== Start routine =====
function startRoutine() {
  const targetInput = $('#target-time');
  if (!targetInput.reportValidity()) return;
  state.targetTime = targetInput.value;
  saveSettings();
  state.currentTaskIdx = 0;
  state.taskResults = [];
  state.spokenFlags = {};
  state.startTimestamp = Date.now();
  state.taskStartTimestamp = state.startTimestamp;

  const [hh, mm] = state.targetTime.split(':').map(Number);
  const deadline = new Date(state.startTimestamp);
  deadline.setHours(hh, mm, 0, 0);
  // A time already passed at start means the next local calendar day.
  if (deadline.getTime() < state.startTimestamp) {
    deadline.setDate(deadline.getDate() + 1);
    deadline.setHours(hh, mm, 0, 0);
  }
  state.deadlineMs = deadline.getTime();

  renderTaskProgress();
  updateCurrentTaskDisplay();
  showScreen('main-screen');

  // Start timer loop
  if (state.timerInterval) clearInterval(state.timerInterval);
  state.timerInterval = setInterval(updateTimerDisplay, 250);
  updateTimerDisplay();

  // Announce first task
  speak(pickVoice('taskStart', state.tasks[0]));
}

// ===== Render progress dots =====
function renderTaskProgress() {
  const container = $('#task-progress');
  container.innerHTML = '';
  state.tasks.forEach((task, i) => {
    const dot = document.createElement('div');
    dot.className = 'progress-dot';
    dot.style.color = task.color;
    dot.textContent = task.emoji;
    dot.id = `dot-${i}`;
    if (i < state.currentTaskIdx) dot.classList.add('done');
    if (i === state.currentTaskIdx) dot.classList.add('current');
    container.appendChild(dot);
  });
}

// ===== Update current task display =====
function updateCurrentTaskDisplay() {
  const task = state.tasks[state.currentTaskIdx];
  $('#task-emoji-display').textContent = task.emoji;
  $('#task-name-display').textContent = task.name;
  $('#task-allocated-time').textContent = formatMS(task.minutes * 60);

  // Update background tint (only in cute theme)
  if (state.theme !== 'space') {
    document.body.style.setProperty('--bg-start', lightenColor(task.color, 0.85));
    document.body.style.setProperty('--bg-end', lightenColor(task.color, 0.7));
  }

  // Update gradient
  $('#grad-stop1').setAttribute('stop-color', task.color);
  $('#grad-stop2').setAttribute('stop-color', darkenColor(task.color, 0.8));
}

// ===== Timer display update (called every 250ms) =====
function updateTimerDisplay() {
  const now = Date.now();

  const remainingMs = state.deadlineMs - now;
  const remainingSec = Math.floor(remainingMs / 1000);

  // Progress (1 = full, 0 = time's up)
  const totalAvailMs = state.deadlineMs - state.startTimestamp;
  const progress = totalAvailMs > 0 ? Math.max(0, Math.min(1, remainingMs / totalAvailMs)) : 0;

  // Update SVG circle
  const offset = TIMER_C * (1 - progress);
  $('#timer-progress-circle').setAttribute('stroke-dashoffset', offset);

  // Update time text
  const timeEl = $('#timer-time');
  const labelEl = $('#timer-label');

  if (remainingSec >= 0) {
    timeEl.textContent = formatMS(remainingSec);
    labelEl.textContent = '残り時間';
    timeEl.classList.remove('overtime', 'pulse');

    // Color coding
    if (progress < 0.15) {
      timeEl.classList.add('pulse');
      updateTimerGradient('#e74c3c', '#c0392b');
    } else if (progress < 0.35) {
      timeEl.classList.add('warning');
      updateTimerGradient('#f39c12', '#e67e22');
    } else {
      timeEl.classList.remove('warning');
      const task = state.tasks[state.currentTaskIdx];
      updateTimerGradient(task.color, darkenColor(task.color, 0.8));
    }
  } else {
    timeEl.textContent = '-' + formatMS(Math.abs(remainingSec));
    labelEl.textContent = '過ぎちゃった！';
    timeEl.classList.add('overtime', 'pulse');
    updateTimerGradient('#e74c3c', '#c0392b');
  }

  // Per-task elapsed
  const taskElapsedSec = Math.floor((now - state.taskStartTimestamp) / 1000);
  $('#task-elapsed-time').textContent = formatMS(taskElapsedSec);

  // Voice warnings (overall remaining)
  checkVoiceWarnings(remainingSec);
}

function updateTimerGradient(c1, c2) {
  $('#grad-stop1').setAttribute('stop-color', c1);
  $('#grad-stop2').setAttribute('stop-color', c2);
}

function checkVoiceWarnings(remainingSec) {
  if (remainingSec === 300 && !state.spokenFlags.w5) {
    state.spokenFlags.w5 = true;
    speak(pickVoice('timeWarning5'));
  }
  if (remainingSec === 180 && !state.spokenFlags.w3) {
    state.spokenFlags.w3 = true;
    speak(pickVoice('timeWarning3'));
  }
  if (remainingSec === 60 && !state.spokenFlags.w1) {
    state.spokenFlags.w1 = true;
    speak(pickVoice('timeWarning1'));
  }
  if (remainingSec === 0 && !state.spokenFlags.ot) {
    state.spokenFlags.ot = true;
    speak(pickVoice('overtime'));
  }
}

// ===== Complete current task =====
function completeCurrentTask() {
  const now = Date.now();
  const task = state.tasks[state.currentTaskIdx];
  const actualSec = Math.floor((now - state.taskStartTimestamp) / 1000);
  const plannedSec = task.minutes * 60;

  state.taskResults.push({
    id: task.id,
    name: task.name,
    emoji: task.emoji,
    planned: plannedSec,
    actual: actualSec,
  });

  // Voice feedback
  const ratio = actualSec / plannedSec;
  if (ratio <= 0.8) speak(pickVoice('taskDoneFast'));
  else if (ratio <= 1.1) speak(pickVoice('taskDoneOk'));
  else speak(pickVoice('taskDoneSlow'));

  // Star burst effect
  createStarBurst();

  // Button animation
  const btn = $('#done-btn');
  btn.classList.add('celebrate');
  setTimeout(() => btn.classList.remove('celebrate'), 500);

  // Mark progress dot as done
  const dot = $(`#dot-${state.currentTaskIdx}`);
  if (dot) { dot.classList.remove('current'); dot.classList.add('done'); }

  state.currentTaskIdx++;

  if (state.currentTaskIdx >= state.tasks.length) {
    // All done!
    finishRoutine(now);
  } else {
    // Next task
    state.taskStartTimestamp = Date.now();
    const nextDot = $(`#dot-${state.currentTaskIdx}`);
    if (nextDot) nextDot.classList.add('current');
    updateCurrentTaskDisplay();
    speak(pickVoice('taskStart', state.tasks[state.currentTaskIdx]));
  }
}

// ===== Finish routine =====
function finishRoutine(now) {
  clearInterval(state.timerInterval);
  state.timerInterval = null;

  const onTime = now <= state.deadlineMs;
  const totalActual = state.taskResults.reduce((s, r) => s + r.actual, 0);
  const totalPlanned = state.taskResults.reduce((s, r) => s + r.planned, 0);

  // Save stats
  saveHistory({ date: localDateKey(new Date(now)), targetTime: state.targetTime, tasks: state.taskResults, totalPlanned, totalActual, onTime });

  // Update completion screen
  $('#result-emoji').textContent = onTime ? '🎉' : '💪';
  $('#result-title').textContent = onTime ? 'やったね！' : 'おつかれさま！';
  $('#result-message').textContent = onTime
    ? `全部時間どおりにできたよ！\n今日も一日がんばろう！`
    : `次はもうすこし早くできるよ！\nまた明日がんばろうね！`;

  // Summary table
  renderResultSummary(totalPlanned, totalActual);

  showScreen('complete-screen');

  // Confetti
  if (onTime) createConfetti();

  // Voice
  speak(pickVoice(onTime ? 'allDoneOnTime' : 'allDoneLate'));
}

function renderResultSummary(totalPlanned, totalActual) {
  const container = $('#result-summary');
  container.innerHTML = '';
  state.taskResults.forEach(r => {
    const fast = r.actual <= r.planned;
    const row = document.createElement('div');
    row.className = 'summary-row';
    row.innerHTML = `
      <span class="sr-name">${r.emoji} ${r.name}</span>
      <span class="sr-time ${fast ? 'sr-fast' : 'sr-slow'}">${formatMS(r.actual)} / ${formatMS(r.planned)}</span>
    `;
    container.appendChild(row);
  });
  // Total row
  const totalRow = document.createElement('div');
  totalRow.className = 'summary-row';
  const fast = totalActual <= totalPlanned;
  totalRow.innerHTML = `
    <span class="sr-name">⏱️ 合計</span>
    <span class="sr-time ${fast ? 'sr-fast' : 'sr-slow'}">${formatMS(totalActual)} / ${formatMS(totalPlanned)}</span>
  `;
  container.appendChild(totalRow);
}

// ===== Reset =====
function resetRoutine() {
  clearInterval(state.timerInterval);
  state.timerInterval = null;
  state.deadlineMs = null;
  state.currentTaskIdx = 0;
  state.taskResults = [];
  state.spokenFlags = {};
  // Restore default background
  if (state.theme !== 'space') {
    document.body.style.setProperty('--bg-start', '#ffecd2');
    document.body.style.setProperty('--bg-end', '#fcb69f');
  }
}

// ===== Voice (pre-generated clips, Web Speech API fallback) =====
let jaVoice = null;
let currentAudio = null;

function initVoice() {
  if (!('speechSynthesis' in window)) return;
  const loadVoices = () => {
    const voices = speechSynthesis.getVoices();
    jaVoice = voices.find(v => v.lang.startsWith('ja')) || null;
  };
  loadVoices();
  speechSynthesis.addEventListener('voiceschanged', loadVoices);
}

function stopVoice() {
  if (currentAudio) {
    currentAudio.pause();
    currentAudio = null;
  }
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}

// Accepts the { text, clip } object from pickVoice() (a plain string
// is treated as text-only). Plays the pre-generated clip when there
// is one; any clip failure falls back to synthesized speech so an
// announcement is never lost.
function speak(voice) {
  if (!state.voiceEnabled) return;
  const { text, clip } = typeof voice === 'string' ? { text: voice, clip: null } : voice;

  stopVoice();

  if (clip && typeof Audio !== 'undefined') {
    const audio = new Audio(clip);
    currentAudio = audio;
    let fellBack = false;
    const fallback = () => {
      if (fellBack) return;
      fellBack = true;
      if (currentAudio === audio) currentAudio = null;
      speakText(text);
    };
    audio.addEventListener('error', fallback);
    const played = audio.play();
    if (played && typeof played.catch === 'function') played.catch(fallback);
    return;
  }
  speakText(text);
}

function speakText(text) {
  if (!text || !('speechSynthesis' in window)) return;

  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = 'ja-JP';
  utter.rate = 0.9;
  utter.pitch = 1.15;
  if (jaVoice) utter.voice = jaVoice;
  speechSynthesis.speak(utter);
}

// ===== History / Stats =====
function localDateKey(date) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function getArchivedOutcomes() {
  try {
    return new Map(JSON.parse(localStorage.getItem('asa_daily_outcomes') || '[]'));
  } catch { return new Map(); }
}

function getSuccessStreak(history) {
  const outcomes = getArchivedOutcomes();
  // Retained attempts are newer than archived attempts for the same date.
  for (const entry of history) {
    outcomes.set(entry.date, entry.onTime);
  }

  // Use a UTC date to step through calendar labels independently of DST.
  const today = localDateKey(new Date());
  const day = new Date(today);
  if (!outcomes.has(today)) day.setUTCDate(day.getUTCDate() - 1);

  let streak = 0;
  while (outcomes.get(day.toISOString().slice(0, 10))) {
    streak++;
    day.setUTCDate(day.getUTCDate() - 1);
  }
  return streak;
}

function getHistory() {
  try {
    return JSON.parse(localStorage.getItem('asa_history') || '[]');
  } catch { return []; }
}

function saveHistory(entry) {
  const hist = getHistory();
  hist.push(entry);
  if (hist.length > 30) {
    const outcomes = getArchivedOutcomes();
    for (const { date, onTime } of hist.splice(0, hist.length - 30)) {
      outcomes.set(date, onTime);
    }
    // Archive before dropping details so an interrupted save can be retried.
    localStorage.setItem('asa_daily_outcomes', JSON.stringify([...outcomes]));
  }
  localStorage.setItem('asa_history', JSON.stringify(hist));
}

function renderStats() {
  const hist = getHistory();
  const noData = $('#no-data-msg');
  const chartArea = $('#chart-area');
  const avgArea = $('#averages-area');
  const streakArea = $('#streak-display');

  if (hist.length === 0) {
    noData.classList.remove('hidden');
    chartArea.innerHTML = '';
    chartArea.appendChild(noData);
    avgArea.innerHTML = '';
    streakArea.innerHTML = '';
    return;
  }

  // === Streak ===
  const streak = getSuccessStreak(hist);
  streakArea.innerHTML = streak > 0
    ? `🔥 <span class="streak-number">${streak}</span> 日連続成功！`
    : 'まだ連続成功はないよ';

  // === Chart (last 7 days) ===
  const recent = hist.slice(-7);
  const maxPlanned = Math.max(...recent.map(h => h.totalPlanned));
  const maxVal = Math.max(maxPlanned, ...recent.map(h => h.totalActual)) * 1.15;

  let chartHTML = '<div class="chart-bars">';

  // Target line
  const targetPct = (maxPlanned / maxVal) * 100;
  chartHTML += `<div class="chart-target-line" style="bottom:${targetPct}%">
    <span class="chart-target-label">目標</span></div>`;

  recent.forEach(h => {
    const pct = (h.totalActual / maxVal) * 100;
    const dateLabel = h.date.slice(5).replace('-', '/');
    const cls = h.onTime ? 'on-time' : 'over-time';
    chartHTML += `
      <div class="chart-col">
        <div class="chart-bar-wrap">
          <div class="chart-bar ${cls}" style="height:${pct}%">
            <span class="chart-bar-label">${formatMS(h.totalActual)}</span>
          </div>
        </div>
        <span class="chart-date">${dateLabel}</span>
      </div>`;
  });
  chartHTML += '</div>';
  chartArea.innerHTML = chartHTML;

  // === Averages ===
  const avgByTask = {};
  state.tasks.forEach(t => avgByTask[t.id] = { sum: 0, count: 0, emoji: t.emoji, name: t.name, color: t.color });
  hist.forEach(h => {
    (h.tasks || []).forEach(tr => {
      if (avgByTask[tr.id]) {
        avgByTask[tr.id].sum += tr.actual;
        avgByTask[tr.id].count++;
      }
    });
  });

  const maxAvg = Math.max(...Object.values(avgByTask).map(a => a.count > 0 ? a.sum / a.count : 0), 1);

  let avgHTML = '<div class="avg-title">平均時間</div>';
  Object.values(avgByTask).forEach(a => {
    if (a.count === 0) return;
    const avg = a.sum / a.count;
    const pct = (avg / maxAvg) * 100;
    avgHTML += `
      <div class="avg-row">
        <span class="avg-emoji">${a.emoji}</span>
        <span class="avg-name">${a.name}</span>
        <div class="avg-bar-bg">
          <div class="avg-bar-fill" style="width:${pct}%;background:${a.color}"></div>
        </div>
        <span class="avg-time">${formatMS(Math.round(avg))}</span>
      </div>`;
  });
  avgArea.innerHTML = avgHTML;
}

// ===== Effects =====
function createConfetti() {
  const box = $('#confetti-box');
  box.innerHTML = '';
  const colors = ['#e74c3c','#3498db','#2ecc71','#f39c12','#9b59b6','#1abc9c','#e91e63','#ff9800'];
  for (let i = 0; i < 60; i++) {
    const piece = document.createElement('div');
    piece.className = 'confetti-piece';
    piece.style.left = Math.random() * 100 + '%';
    piece.style.backgroundColor = colors[Math.floor(Math.random() * colors.length)];
    piece.style.animationDuration = (2 + Math.random() * 2) + 's';
    piece.style.animationDelay = Math.random() * 1.5 + 's';
    piece.style.width = (6 + Math.random() * 8) + 'px';
    piece.style.height = (8 + Math.random() * 10) + 'px';
    piece.style.borderRadius = Math.random() > 0.5 ? '50%' : '2px';
    box.appendChild(piece);
  }
  // Clean up after animation
  setTimeout(() => { box.innerHTML = ''; }, 5000);
}

function createStarBurst() {
  const burst = document.createElement('div');
  burst.className = 'star-burst';
  const rect = $('#done-btn').getBoundingClientRect();
  burst.style.left = (rect.left + rect.width / 2) + 'px';
  burst.style.top = (rect.top + rect.height / 2) + 'px';

  const stars = ['⭐','🌟','✨','💫','🎀'];
  for (let i = 0; i < 8; i++) {
    const star = document.createElement('span');
    star.className = 'star';
    star.textContent = stars[Math.floor(Math.random() * stars.length)];
    const angle = (Math.PI * 2 * i) / 8;
    const dist = 50 + Math.random() * 40;
    star.style.setProperty('--sx', Math.cos(angle) * dist + 'px');
    star.style.setProperty('--sy', Math.sin(angle) * dist + 'px');
    burst.appendChild(star);
  }
  document.body.appendChild(burst);
  setTimeout(() => burst.remove(), 1000);
}

// ===== Utility =====
function formatMS(totalSeconds) {
  const m = Math.floor(Math.abs(totalSeconds) / 60);
  const s = Math.abs(totalSeconds) % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function lightenColor(hex, factor) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const lr = Math.round(r + (255 - r) * factor);
  const lg = Math.round(g + (255 - g) * factor);
  const lb = Math.round(b + (255 - b) * factor);
  return `rgb(${lr},${lg},${lb})`;
}

function darkenColor(hex, factor) {
  const r = Math.round(parseInt(hex.slice(1, 3), 16) * factor);
  const g = Math.round(parseInt(hex.slice(3, 5), 16) * factor);
  const b = Math.round(parseInt(hex.slice(5, 7), 16) * factor);
  return `rgb(${r},${g},${b})`;
}

// ===== Theme =====
function loadTheme() {
  try {
    const saved = localStorage.getItem('asa_theme');
    if (saved === 'space' || saved === 'cute') state.theme = saved;
  } catch (e) { /* ignore */ }
  applyTheme(state.theme);
}

function setTheme(theme) {
  state.theme = theme;
  localStorage.setItem('asa_theme', theme);
  applyTheme(theme);
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);

  // Update toggle buttons
  $$('.theme-btn').forEach(b => b.classList.remove('active'));
  const activeBtn = $(`#theme-btn-${theme}`);
  if (activeBtn) activeBtn.classList.add('active');

  // Generate or clear stars
  const starsContainer = $('#stars-bg');
  if (theme === 'space') {
    generateStars(starsContainer);
  } else {
    starsContainer.innerHTML = '';
  }
}

function generateStars(container) {
  if (container.children.length > 0) return; // already generated
  for (let i = 0; i < 120; i++) {
    const star = document.createElement('div');
    const size = 1 + Math.random() * 2;
    star.style.cssText = `
      position:absolute;
      width:${size}px;height:${size}px;
      background:white;
      border-radius:50%;
      left:${Math.random()*100}%;
      top:${Math.random()*100}%;
      opacity:${0.15+Math.random()*0.5};
      animation:starTwinkle ${2+Math.random()*5}s ${Math.random()*3}s infinite alternate;
    `;
    container.appendChild(star);
  }
}

// ===== Boot =====
document.addEventListener('DOMContentLoaded', () => {
  init();
  initVoice();
});