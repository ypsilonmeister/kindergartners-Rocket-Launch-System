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
  routineId: null, revision: 0, routineStatus: null, finishedAt: null, persisted: false,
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
  inspectRecovery();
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
  try { localStorage.setItem('asa_settings_v2', JSON.stringify({
    targetTime: state.targetTime, tasks: state.tasks,
  })); } catch { storageNotice('設定や途中の記録を保存できません。この画面では使えます。'); }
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
      <input type="text" class="ts-emoji-input" value="${escapeHtml(task.emoji)}" data-idx="${i}" maxlength="2" title="絵文字">
      <input type="text" class="ts-name-input" value="${escapeHtml(task.name)}" data-idx="${i}" placeholder="したくの名前">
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
  $('#back-btn').addEventListener('click', () => returnToSetup());

  // Retry button
  $('#retry-btn').addEventListener('click', () => returnToSetup());

  // Go stats from complete
  $('#go-stats-btn').addEventListener('click', () => { renderStats(); showScreen('stats-screen'); });

  // Sound toggle
  $('#sound-toggle').addEventListener('click', () => {
    state.voiceEnabled = !state.voiceEnabled;
    $('#sound-toggle').textContent = state.voiceEnabled ? '🔊' : '🔇';
    if (!state.voiceEnabled) { try { stopVoice(); } catch {} }
    if (state.routineStatus === 'running') persistRoutine();
  });

  $('#resume-btn').addEventListener('click', resumeSavedRoutine);
  $('#discard-resume-btn').addEventListener('click', discardSavedRoutine);
  $('#cancel-routine-btn').addEventListener('click', cancelRoutine);
  if (typeof window !== 'undefined') window.addEventListener('storage', e => {
    if (e.key !== ACTIVE_ROUTINE_KEY && e.key !== null) return;
    if (state.routineStatus === 'running' && state.persisted) canContinueRoutine();
    else if (state.routineStatus === null) inspectRecovery();
  });

  // Theme toggle
  $('#theme-btn-cute').addEventListener('click', () => setTheme('cute'));
  $('#theme-btn-space').addEventListener('click', () => setTheme('space'));
}

// ===== Restart-safe routine persistence =====
// One durable snapshot, written at each state transition, never on every timer tick.
// Wall-clock timestamps preserve the original departure deadline through reloads,
// background suspension and midnight. There is no automatic task completion.
const ACTIVE_ROUTINE_KEY = 'asa_active_routine_v1';
let recovery = null;
const warningKeys = ['w5','w3','w1','ot'];
const stamp = value => Number.isSafeInteger(value) && value >= 0 && value < 8640000000000000;
const timeValue = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const plainText = value => typeof value === 'string' && value.length > 0 && value.length <= 256;
function escapeHtml(value) {
  return String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
}

function validateRoutine(x) {
  if (!x || x.version !== 1 || !plainText(x.id) || !Number.isSafeInteger(x.revision) || x.revision < 1 ||
      !['running','completed'].includes(x.status) || !timeValue(x.targetTime) ||
      !stamp(x.startTimestamp) || !stamp(x.taskStartTimestamp) || !stamp(x.deadlineMs) ||
      x.taskStartTimestamp < x.startTimestamp || x.deadlineMs < x.startTimestamp ||
      !Array.isArray(x.tasks) || !x.tasks.length ||
      !Number.isInteger(x.currentTaskIdx) || x.currentTaskIdx < 0 || x.currentTaskIdx > x.tasks.length ||
      !Array.isArray(x.taskResults) || x.taskResults.length !== x.currentTaskIdx ||
      typeof x.voiceEnabled !== 'boolean' ||
      !x.spokenFlags || typeof x.spokenFlags !== 'object' || Array.isArray(x.spokenFlags) ||
      Object.entries(x.spokenFlags).some(([k,v]) => !warningKeys.includes(k) || typeof v !== 'boolean')) return null;
  if (x.status === 'running' ? x.currentTaskIdx >= x.tasks.length || x.finishedAt !== null
      : x.currentTaskIdx !== x.tasks.length || !stamp(x.finishedAt) || x.finishedAt < x.taskStartTimestamp) return null;
  const tasks = x.tasks.map(t => t && plainText(t.id) && plainText(t.name) && plainText(t.emoji) &&
    typeof t.color === 'string' && /^#[0-9a-f]{6}$/i.test(t.color) && Number.isSafeInteger(t.minutes) &&
    t.minutes >= 1 && t.minutes <= Math.floor(Number.MAX_SAFE_INTEGER/60) ?
    {id:t.id,name:t.name,emoji:t.emoji,color:t.color,minutes:t.minutes,defaultMin:t.minutes} : null);
  if (tasks.some(t=>!t) || new Set(tasks.map(t=>t.id)).size !== tasks.length) return null;
  const results = x.taskResults.map((r,i) => r && r.id === tasks[i].id && r.name === tasks[i].name &&
    r.emoji === tasks[i].emoji && r.planned === tasks[i].minutes*60 && Number.isSafeInteger(r.actual) && r.actual>=0 ?
    {id:r.id,name:r.name,emoji:r.emoji,planned:r.planned,actual:r.actual} : null);
  if (results.some(r=>!r)) return null;
  return {
    version:1,id:x.id,revision:x.revision,status:x.status,targetTime:x.targetTime,
    startTimestamp:x.startTimestamp,taskStartTimestamp:x.taskStartTimestamp,deadlineMs:x.deadlineMs,
    currentTaskIdx:x.currentTaskIdx,tasks,taskResults:results,voiceEnabled:x.voiceEnabled,
    spokenFlags:{...x.spokenFlags},finishedAt:x.finishedAt,
  };
}

function readStoredRoutine() {
  let raw;
  try { raw=localStorage.getItem(ACTIVE_ROUTINE_KEY); }
  catch { return {kind:'unavailable'}; }
  if (raw === null || raw === undefined) return {kind:'none'};
  try {
    const saved=validateRoutine(JSON.parse(raw));
    return saved ? {kind:'valid',saved,raw} : {kind:'invalid',raw};
  } catch { return {kind:'invalid',raw}; }
}

function storageNotice(text) {
  for (const id of ['#setup-storage-notice','#routine-storage-notice','#result-storage-notice']) {
    const el=$(id);
    if(el) { el.textContent=text; el.hidden=!text; }
  }
}

function routineId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return 'routine-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
}

function makeSnapshot(revision) {
  return {
    version:1,id:state.routineId,revision,status:state.routineStatus,
    tasks:state.tasks.map(({id,name,emoji,color,minutes})=>({id,name,emoji,color,minutes})),
    targetTime:state.targetTime,currentTaskIdx:state.currentTaskIdx,
    startTimestamp:state.startTimestamp,taskStartTimestamp:state.taskStartTimestamp,deadlineMs:state.deadlineMs,
    taskResults:state.taskResults.map(r=>({...r})),voiceEnabled:state.voiceEnabled,
    spokenFlags:{...state.spokenFlags},finishedAt:state.finishedAt
  };
}

function ownsSavedRoutine(record=readStoredRoutine()) {
  return record.kind === 'valid' && record.saved.id === state.routineId && record.saved.revision === state.revision;
}
function canContinueRoutine() {
  if(!state.persisted)return true;
  const record=readStoredRoutine();
  if(record.kind==='unavailable') {
    storageNotice('途中の記録を保存できません。画面を閉じると続きから再開できないことがあります。');
    return true;
  }
  if(!ownsSavedRoutine(record)) {loseRoutineOwnership();return false;}
  return true;
}

function persistRoutine() {
  if (!state.routineId || !state.routineStatus) return false;
  const record=readStoredRoutine();
  if (record.kind === 'unavailable') {
    storageNotice('途中の記録を保存できません。画面を閉じると続きから再開できないことがあります。');
    return false;
  }
  if ((state.persisted && !ownsSavedRoutine(record)) || (!state.persisted && record.kind !== 'none')) {
    loseRoutineOwnership();
    return false;
  }
  const next=state.revision+1;
  try {
    const snapshot=makeSnapshot(next);
    if (!validateRoutine(snapshot)) throw Error('invalid routine snapshot');
    localStorage.setItem(ACTIVE_ROUTINE_KEY,JSON.stringify(snapshot));
    state.revision=next;state.persisted=true;storageNotice('');
    return true;
  } catch {
    storageNotice('途中の記録を保存できません。画面を閉じると続きから再開できないことがあります。');
    return false;
  }
}

function clearOwnedRoutine() {
  if (!state.persisted || !ownsSavedRoutine()) return false;
  try { localStorage.removeItem(ACTIVE_ROUTINE_KEY); state.persisted=false; return true; }
  catch { storageNotice('途中の記録を消せませんでした。次の起動時に確認します。'); return false; }
}

function loseRoutineOwnership() {
  resetRoutine();
  loadSettings();renderTaskSettings();updateTotalMinutes();
  showScreen('setup-screen');inspectRecovery();
  storageNotice('ほかの画面で支度が更新されました。最新の記録から再開してください。');
}

function dateLabel(ms) {
  const d=new Date(ms);
  return (d.getMonth()+1)+'/'+d.getDate()+' '+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');
}

function showRecoveryCard() {
  const card=$('#resume-card');
  if (!card) return;
  card.hidden=!recovery;
  $('#start-btn').disabled=!!recovery;
  if(!recovery)return;
  const valid=recovery.kind==='valid', completed=recovery.kind==='completed_pending';
  const s=recovery.saved;
  $('#resume-btn').hidden=!valid&&!completed;
  $('#resume-btn').textContent=completed?'完了記録の保存を再試行':'つづきから 🚀';
  $('#discard-resume-btn').hidden=completed;
  $('#discard-resume-btn').textContent=valid?'前の途中記録を取り消す':'読み込めない途中記録を取り消す';
  $('#resume-heading').textContent=completed?'完了記録の保存待ち':valid?'前回の続きから':'途中の記録を読み込めません';
  $('#resume-summary').textContent=completed?'前回はすべて完了しています。保存をもう一度試してください。':valid
    ? dateLabel(s.startTimestamp)+' 開始 ／ '+s.currentTaskIdx+'/'+s.tasks.length+' できた・'+s.tasks[s.currentTaskIdx].name+'の途中'
    : '設定や完了した記録はそのままです。';
  $('#resume-deadline').textContent=completed?'保存を確認するまでは途中記録を残します。':valid
    ? '家を出る時間 '+dateLabel(s.deadlineMs)+'（閉じていた時間も進みます）'
    : '取り消すと新しく始められます。';
}

function inspectRecovery() {
  recovery=null;
  const read=readStoredRoutine();
  if (read.kind==='valid' && read.saved.status==='completed') {
    // A crash may occur after marking the session finished but before saving
    // history (or after writing history and before clearing the checkpoint).
    try {
      const s=read.saved;
      saveHistory(historyEntry(s,s.finishedAt));
      if (readStoredRoutine().raw===read.raw) localStorage.removeItem(ACTIVE_ROUTINE_KEY);
      storageNotice('前回の完了記録を復元しました。');
    } catch {
      recovery={kind:'completed_pending',raw:read.raw,saved:read.saved};
      storageNotice('前回の完了記録を保存できません。再読み込みしてもう一度試してください。');
    }
  } else if(read.kind==='valid'||read.kind==='invalid') recovery=read;
  else if(read.kind==='unavailable') storageNotice('保存機能を使えません。画面を閉じると続きから再開できません。');
  showRecoveryCard();
}

function restoreSnapshot(s) {
  state.routineId=s.id;state.revision=s.revision;state.persisted=true;
  state.routineStatus='running';state.finishedAt=null;
  state.tasks=s.tasks.map(t=>({...t}));
  state.targetTime=s.targetTime;state.startTimestamp=s.startTimestamp;
  state.taskStartTimestamp=s.taskStartTimestamp;state.deadlineMs=s.deadlineMs;
  state.currentTaskIdx=s.currentTaskIdx;state.taskResults=s.taskResults.map(r=>({...r}));
  state.voiceEnabled=s.voiceEnabled;state.spokenFlags={...s.spokenFlags};
}

function resumeSavedRoutine() {
  const record=readStoredRoutine();
  if (record.kind==='valid'&&record.saved.status==='completed') {inspectRecovery();return;}
  if (record.kind!=='valid'||record.saved.status!=='running') { inspectRecovery();return; }
  if (recovery?.raw!==record.raw) { inspectRecovery();return; }
  restoreSnapshot(record.saved);
  // On return, don't repeat warnings for times already passed while closed.
  const rem=Math.floor((state.deadlineMs-Date.now())/1000);
  for(const [key,limit] of Object.entries({w5:300,w3:180,w1:60,ot:0})) if(rem<=limit)state.spokenFlags[key]=true;
  if (!persistRoutine() && state.routineStatus!=='running') return;
  recovery=null;showRecoveryCard();
  $('#sound-toggle').textContent=state.voiceEnabled?'🔊':'🔇';
  renderTaskProgress();updateCurrentTaskDisplay();showScreen('main-screen');
  startTimerLoop();
  // A user can see the same task; don't replay the start announcement.
}

function discardSavedRoutine() {
  if(!recovery||recovery.kind==='completed_pending')return;
  if (!window.confirm('前の途中記録を取り消しますか？ 完了した記録は残ります。')) return;
  const read=readStoredRoutine();
  if(read.raw!==recovery.raw) {inspectRecovery();return;}
  try { localStorage.removeItem(ACTIVE_ROUTINE_KEY); recovery=null; storageNotice(''); }
  catch { storageNotice('取り消せませんでした。再読み込みして試してください。'); }
  inspectRecovery();
}

function cancelRoutine() {
  if(state.routineStatus!=='running'||!window.confirm('今回の支度を中止しますか？ 完了記録には追加しません。'))return;
  if(!canContinueRoutine())return;
  if(state.persisted && !clearOwnedRoutine()) return;
  returnToSetup();
}

function startTimerLoop() {
  if(state.timerInterval)clearInterval(state.timerInterval);
  state.timerInterval=setInterval(updateTimerDisplay,250);updateTimerDisplay();
}

function returnToSetup() {
  resetRoutine();loadSettings();renderTaskSettings();updateTotalMinutes();
  showScreen('setup-screen');inspectRecovery();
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
  if (state.routineStatus==='running') return;
  const record=readStoredRoutine();
  if(record.kind==='valid'||record.kind==='invalid') {inspectRecovery();return;}
  const targetInput = $('#target-time');
  if (!targetInput.reportValidity()||!timeValue(targetInput.value)) return;
  state.targetTime = targetInput.value;
  saveSettings();
  state.currentTaskIdx = 0;
  state.taskResults = [];
  state.spokenFlags = {};
  state.startTimestamp = Date.now();
  state.taskStartTimestamp = state.startTimestamp;
  state.routineId=routineId();state.revision=0;state.routineStatus='running';state.finishedAt=null;state.persisted=false;

  const [hh, mm] = state.targetTime.split(':').map(Number);
  const deadline = new Date(state.startTimestamp);
  deadline.setHours(hh, mm, 0, 0);
  // A time already passed at start means the next local calendar day.
  if (deadline.getTime() < state.startTimestamp) {
    deadline.setDate(deadline.getDate() + 1);
    deadline.setHours(hh, mm, 0, 0);
  }
  state.deadlineMs = deadline.getTime();
  if (!persistRoutine() && state.routineStatus!=='running') return;
  $('#sound-toggle').textContent=state.voiceEnabled?'🔊':'🔇';

  renderTaskProgress();
  updateCurrentTaskDisplay();
  showScreen('main-screen');

  // Start timer loop
  startTimerLoop();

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
  const taskElapsedSec = Math.max(0,Math.floor((now - state.taskStartTimestamp) / 1000));
  $('#task-elapsed-time').textContent = formatMS(taskElapsedSec);
  $('#total-elapsed-time').textContent = formatMS(Math.max(0,Math.floor((now-state.startTimestamp)/1000)));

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
    if(state.routineStatus==='running'&&!persistRoutine()&&state.routineStatus!=='running')return;
    speak(pickVoice('timeWarning5'));
  }
  if (remainingSec === 180 && !state.spokenFlags.w3) {
    state.spokenFlags.w3 = true;
    if(state.routineStatus==='running'&&!persistRoutine()&&state.routineStatus!=='running')return;
    speak(pickVoice('timeWarning3'));
  }
  if (remainingSec === 60 && !state.spokenFlags.w1) {
    state.spokenFlags.w1 = true;
    if(state.routineStatus==='running'&&!persistRoutine()&&state.routineStatus!=='running')return;
    speak(pickVoice('timeWarning1'));
  }
  if (remainingSec === 0 && !state.spokenFlags.ot) {
    state.spokenFlags.ot = true;
    if(state.routineStatus==='running'&&!persistRoutine()&&state.routineStatus!=='running')return;
    speak(pickVoice('overtime'));
  }
}

// ===== Complete current task =====
function completeCurrentTask() {
  if (state.routineStatus!=='running') return;
  if (!canContinueRoutine())return;
  const now = Math.max(Date.now(),state.taskStartTimestamp);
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

  // Commit the checkpoint before animations or voice output. The final
  // completed checkpoint is committed before history, making retry idempotent.
  state.currentTaskIdx++;
  if (state.currentTaskIdx >= state.tasks.length) {
    finishRoutine(now);
    return;
  }
  state.taskStartTimestamp=now;
  if (!persistRoutine() && state.routineStatus!=='running') return;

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
  const dot = $(`#dot-${state.currentTaskIdx-1}`);
  if (dot) { dot.classList.remove('current'); dot.classList.add('done'); }

  const nextDot = $(`#dot-${state.currentTaskIdx}`);
  if (nextDot) nextDot.classList.add('current');
  updateCurrentTaskDisplay();
  updateTimerDisplay();
  speak(pickVoice('taskStart', state.tasks[state.currentTaskIdx]));
}

// ===== Finish routine =====
function historyEntry(s,now) {
  return {
    ...(s.routineId||s.id?{routineId:s.routineId||s.id}:{}),
    date:localDateKey(new Date(now)),targetTime:s.targetTime,
    tasks:s.taskResults,totalPlanned:s.taskResults.reduce((n,r)=>n+r.planned,0),
    totalActual:s.taskResults.reduce((n,r)=>n+r.actual,0),onTime:now<=s.deadlineMs,
  };
}

function finishRoutine(now=Date.now()) {
  clearInterval(state.timerInterval);
  state.timerInterval = null;

  const onTime = now <= state.deadlineMs;
  const totalActual = state.taskResults.reduce((s, r) => s + r.actual, 0);
  const totalPlanned = state.taskResults.reduce((s, r) => s + r.planned, 0);

  // Save the complete state first. If saving history is interrupted, the same
  // routine id will be retried at startup without recording it twice.
  let completedSaved=false;
  if(state.routineId && state.currentTaskIdx===state.tasks.length) {
    state.routineStatus='completed';state.finishedAt=now;
    completedSaved=persistRoutine();
    if (!completedSaved && state.routineStatus!=='completed') return;
  }
  try {
    saveHistory(historyEntry(state,now));
    if(state.routineStatus==='completed'&&state.persisted)clearOwnedRoutine();
  } catch {
    storageNotice(completedSaved?'完了記録を保存できません。再読み込み時に保存を再試行します。':'完了記録を保存できません。画面を閉じると今回の完了記録が失われることがあります。');
  }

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
      <span class="sr-name">${escapeHtml(r.emoji)} ${escapeHtml(r.name)}</span>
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
  state.deadlineMs = null;state.startTimestamp=null;state.taskStartTimestamp=null;
  state.routineId=null;state.revision=0;state.routineStatus=null;state.finishedAt=null;state.persisted=false;
  state.currentTaskIdx = 0;
  state.taskResults = [];
  state.spokenFlags = {};
  if(typeof window!=='undefined')try{stopVoice();}catch{}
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
      if (fellBack || currentAudio !== audio || !state.voiceEnabled) return;
      fellBack = true;
      currentAudio = null;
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
    const h=JSON.parse(localStorage.getItem('asa_history') || '[]');return Array.isArray(h)?h:[];
  } catch { return []; }
}

function saveHistory(entry) {
  // A failed read or corrupt history is not an empty history. Refuse to overwrite it.
  const hist = JSON.parse(localStorage.getItem('asa_history') || '[]');
  if(!Array.isArray(hist))throw Error('invalid history');
  if(entry.routineId && hist.some(e=>e.routineId===entry.routineId))return;
  hist.push(entry);
  if (hist.length > 30) {
    const outcomes = new Map(JSON.parse(localStorage.getItem('asa_daily_outcomes') || '[]'));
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
  const avgByTask = Object.create(null);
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
        <span class="avg-emoji">${escapeHtml(a.emoji)}</span>
        <span class="avg-name">${escapeHtml(a.name)}</span>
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
  try { localStorage.setItem('asa_theme', theme); } catch { storageNotice('設定を保存できません。'); }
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