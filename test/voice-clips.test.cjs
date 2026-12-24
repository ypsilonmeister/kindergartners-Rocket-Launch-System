const assert = require('node:assert/strict');
const { existsSync, readFileSync, statSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { createContext, runInContext } = require('node:vm');

const root = join(__dirname, '..');
const app = readFileSync(join(root, 'app.js'), 'utf8');
const sw = readFileSync(join(root, 'sw.js'), 'utf8');

function loadApp() {
  const elements = new Map();
  const context = createContext({
    document: {
      addEventListener() {},
      querySelector(selector) {
        if (!elements.has(selector)) elements.set(selector, {});
        return elements.get(selector);
      },
    },
    localStorage: { getItem: () => null, setItem() {} },
    clearInterval() {},
  });
  runInContext(app, context);
  return context;
}

test('task-start clips exist only for built-in tasks under their default names', () => {
  const context = loadApp();
  const run = (code) => runInContext(code, context);
  assert.equal(run("clipPathFor('taskStart', 0, TASKS[0])"), 'audio/task-start-breakfast-1.mp3');
  assert.equal(run("clipPathFor('taskStart', 4, TASKS[3])"), 'audio/task-start-prepare-5.mp3');
  assert.equal(run("clipPathFor('taskStart', 0, { ...TASKS[0], name: 'あさごはん' })"), null);
  assert.equal(run("clipPathFor('taskStart', 0, { id: 'task_1', name: '新しいしたく' })"), null);
});

test('fixed scenes map to their clip files', () => {
  const context = loadApp();
  const run = (code) => runInContext(code, context);
  assert.equal(run("clipPathFor('timeWarning5', 2)"), 'audio/time-warning-5-3.mp3');
  assert.equal(run("clipPathFor('allDoneLate', 0)"), 'audio/all-done-late-1.mp3');
  assert.equal(run("clipPathFor('overtime', 1)"), 'audio/overtime-2.mp3');
});

test('all 47 clips are on disk, precached by the service worker, and listed in the manifest', () => {
  const manifestLines = readFileSync(join(root, 'audio', 'manifest.tsv'), 'utf8')
    .trim().split('\n').slice(1);
  assert.equal(manifestLines.length, 47);

  const swClips = [...sw.matchAll(/'([a-z0-9-]+\.mp3)'/g)].map((m) => m[1]);
  assert.equal(swClips.length, 47);

  for (const line of manifestLines) {
    const file = line.split('\t')[0];
    const path = join(root, 'audio', file);
    assert.ok(existsSync(path), `${file} missing`);
    assert.ok(statSync(path).size > 1000, `${file} suspiciously small`);
    assert.ok(swClips.includes(file), `${file} not precached in sw.js`);
  }
});

test('manifest texts match the VOICE table in app.js', () => {
  const context = loadApp();
  const run = (code) => runInContext(code, context);
  const rows = readFileSync(join(root, 'audio', 'manifest.tsv'), 'utf8')
    .trim().split('\n').slice(1)
    .map((line) => line.split('\t'));

  const byFile = new Map(rows.map(([file, text]) => [file, text]));
  const sceneKeys = {
    'time-warning-5': 'timeWarning5', 'time-warning-3': 'timeWarning3', 'time-warning-1': 'timeWarning1',
    'task-done-fast': 'taskDoneFast', 'task-done-ok': 'taskDoneOk', 'task-done-slow': 'taskDoneSlow',
    'all-done-on-time': 'allDoneOnTime', 'all-done-late': 'allDoneLate', 'overtime': 'overtime',
  };
  for (const [base, key] of Object.entries(sceneKeys)) {
    const variants = run(`VOICE.${key}`);
    variants.forEach((text, i) => assert.equal(byFile.get(`${base}-${i + 1}.mp3`), text));
  }
  const tasks = run('TASKS');
  const starts = run('VOICE.taskStart');
  for (const task of tasks) {
    starts.forEach((tpl, i) => {
      assert.equal(
        byFile.get(`task-start-${task.id}-${i + 1}.mp3`),
        tpl.replaceAll('{name}', task.name),
      );
    });
  }
});
