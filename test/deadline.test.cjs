const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { createContext, runInContext } = require('node:vm');

const app = readFileSync(join(__dirname, '..', 'app.js'), 'utf8');

function setup(start) {
  let now = start.getTime();
  const elements = new Map();
  const storage = new Map();

  function element(selector) {
    if (!elements.has(selector)) {
      elements.set(selector, {
        value: '07:30',
        handlers: {},
        classList: { add() {}, remove() {} },
        attributes: {},
        get validity() { return { valid: this.value !== '' }; },
        addEventListener(type, handler) { this.handlers[type] = handler; },
        setAttribute(name, value) { this.attributes[name] = value; },
        reportValidity() {
          this.validationReported = true;
          return this.validity.valid;
        },
      });
    }
    return elements.get(selector);
  }

  const context = createContext({
    document: { addEventListener() {}, querySelector: element },
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return now; }
    },
    setInterval: () => 1,
    clearInterval() {},
  });
  const run = code => runInContext(code, context);
  run(app);
  run(`
    showScreen = id => { globalThis.screen = id; };
    renderTaskProgress = updateCurrentTaskDisplay = renderResultSummary = createConfetti = speak = () => {};
    bindEvents();
  `);

  const input = element('#target-time');
  return {
    element, input, run,
    change(value) {
      input.value = value;
      input.handlers.change({ target: input });
    },
    start() { element('#start-btn').handlers.click(); },
    tick(date) {
      now = date.getTime();
      run('updateTimerDisplay()');
    },
    finish() {
      run('finishRoutine(Date.now())');
      return JSON.parse(storage.get('asa_history')).at(-1);
    },
    get settings() { return JSON.parse(storage.get('asa_settings_v2')); },
  };
}

test('clearing the departure time preserves saved settings and blocks start until corrected', () => {
  const app = setup(new Date(2026, 11, 2, 7));
  app.change('07:30');
  app.change('');
  assert.equal(app.settings.targetTime, '07:30');
  app.start();
  assert.equal(app.input.validationReported, true);
  assert.equal(app.run('state.startTimestamp'), null);
  assert.equal(app.run('state.timerInterval'), null);
  app.change('08:00');
  app.start();
  assert.equal(app.run('screen'), 'main-screen');
  assert.equal(app.settings.targetTime, '08:00');
});

test('one millisecond after the departure deadline shows overtime and records a late finish', () => {
  const app = setup(new Date(2026, 11, 2, 7, 29));
  app.start();
  app.tick(new Date(2026, 11, 2, 7, 30, 0, 1));
  assert.equal(app.element('#timer-label').textContent, '過ぎちゃった！');
  assert.equal(app.element('#timer-time').textContent, '-0:01');
  assert.equal(app.finish().onTime, false);
});

test('starting and finishing exactly at the deadline is on time and renders an empty ring', () => {
  const app = setup(new Date(2026, 11, 2, 7, 30));
  app.start();
  assert.equal(app.element('#timer-time').textContent, '0:00');
  assert.equal(app.element('#timer-progress-circle').attributes['stroke-dashoffset'], app.run('TIMER_C'));
  assert.equal(app.finish().onTime, true);
});

test('crossing midnight keeps counting down to the deadline chosen at start', () => {
  const app = setup(new Date(2026, 11, 2, 23, 59));
  app.change('00:05');
  app.start();
  assert.equal(app.element('#timer-time').textContent, '6:00');
  app.tick(new Date(2026, 11, 3, 0, 1));
  assert.equal(app.element('#timer-time').textContent, '4:00');
  app.tick(new Date(2026, 11, 3, 0, 5));
  assert.equal(app.finish().onTime, true);
});

test('a same-day deadline stays expired after midnight', () => {
  const app = setup(new Date(2026, 11, 2, 23, 50));
  app.change('23:59');
  app.start();
  app.tick(new Date(2026, 11, 3, 0, 1));
  assert.equal(app.element('#timer-time').textContent, '-2:00');
  assert.equal(app.finish().onTime, false);
});
