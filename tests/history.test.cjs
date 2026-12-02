const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const app = readFileSync(join(__dirname, '../app.js'), 'utf8');

function loadApp(now, history = []) {
  const storage = new Map([['asa_history', JSON.stringify(history)]]);
  const elements = new Map();
  const context = vm.createContext({
    Date: class extends Date {
      constructor(...args) {
        super(...(args.length ? args : [now]));
      }
      static now() {
        return new Date(now).getTime();
      }
    },
    document: {
      addEventListener() {},
      querySelector(selector) {
        if (!elements.has(selector)) elements.set(selector, {});
        return elements.get(selector);
      },
    },
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    clearInterval() {},
  });
  vm.runInContext(app, context);
  return context;
}

function record(date, onTime = true) {
  return { date, onTime, totalPlanned: 60, totalActual: 60, tasks: [] };
}

function streakDisplay(now, history) {
  const context = loadApp(now, history);
  return vm.runInContext("renderStats(); $('#streak-display').innerHTML", context);
}

test('finishRoutine saves the local completion date', () => {
  const context = loadApp(new Date(2026, 11, 2, 7));
  const date = vm.runInContext(`
    renderResultSummary = showScreen = createConfetti = speak = () => {};
    finishRoutine();
    getHistory()[0].date;
  `, context);
  assert.equal(date, '2026-12-02');
});

test('stats count unique consecutive dates and stop at a missing day', () => {
  const html = streakDisplay(new Date(2027, 0, 1, 8), [
    record('2026-12-29'),
    record('2026-12-31'),
    record('2027-01-01'),
    record('2027-01-01'),
  ]);
  assert.match(html, />2<\/span>/);
});

test('stats use the last attempt for each date', () => {
  const now = new Date(2026, 11, 2, 8);
  const history = [record('2026-12-01'), record('2026-12-02', false), record('2026-12-02')];
  assert.match(streakDisplay(now, history), />2<\/span>/);
  assert.equal(streakDisplay(now, [...history, record('2026-12-02', false)]), 'まだ連続成功はないよ');
  assert.match(streakDisplay(now, [
    record('2026-12-01'), record('2026-12-01', false), record('2026-12-02'),
  ]), />1<\/span>/);
});

test('yesterday counts before a run today, but an older streak expires', () => {
  const history = [record('2026-12-01'), record('2026-12-02')];
  assert.match(streakDisplay(new Date(2026, 11, 3, 8), history), />2<\/span>/);
  assert.equal(streakDisplay(new Date(2026, 11, 4, 8), history), 'まだ連続成功はないよ');
});

test('the spring DST change does not break consecutive calendar days', () => {
  const history = [record('2026-03-07'), record('2026-03-08'), record('2026-03-09')];
  assert.match(streakDisplay(new Date(2026, 2, 9, 0, 30), history), />3<\/span>/);
});

test('another success today preserves the streak at the history limit', () => {
  const context = loadApp(new Date(2026, 11, 2, 8));
  context.entries = Array.from({ length: 30 }, (_, index) => {
    const date = new Date(Date.UTC(2026, 10, 3 + index)).toISOString().slice(0, 10);
    return record(date);
  });
  const display = () => vm.runInContext("renderStats(); $('#streak-display').innerHTML", context);

  vm.runInContext('entries.forEach(saveHistory)', context);
  assert.match(display(), />30<\/span>/);

  vm.runInContext('saveHistory(entries.at(-1))', context);
  assert.equal(vm.runInContext('getHistory().length', context), 30);
  assert.match(display(), />30<\/span>/);
});
