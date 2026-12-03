const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function harness() {
  const listeners = {};
  const windowListeners = {};
  const frames = new Map();
  let nextFrame = 0;
  let now = 0;
  class Element {
    constructor(options = {}) {
      Object.assign(this, {
        scrollLeft: 0, scrollTop: 0, clientWidth: 100, clientHeight: 100,
        scrollWidth: 100, scrollHeight: 1000, isConnected: true, control: false,
        style: { overflowX: 'auto', overflowY: 'auto', direction: 'ltr', lineHeight: '20px' },
      }, options);
      const classes = new Set();
      this.classList = { add: (name) => classes.add(name), remove: (name) => classes.delete(name), contains: (name) => classes.has(name) };
    }
    matches() { return this.control; }
    scrollTo({ left, top }) {
      const maxX = Math.max(0, this.scrollWidth - this.clientWidth);
      const rtl = this.style.direction === 'rtl';
      this.scrollLeft = Math.round(Math.max(rtl ? -maxX : 0, Math.min(rtl ? 0 : maxX, left)));
      this.scrollTop = Math.round(Math.max(0, Math.min(this.scrollHeight - this.clientHeight, top)));
    }
  }
  const root = new Element();
  const media = { matches: false, addEventListener: (_, handler) => { media.change = handler; } };
  const { outputText } = ts.transpileModule(readFileSync('src/smooth-scroll.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  vm.runInNewContext(outputText, {
    exports: {}, require: () => ({}), Element, HTMLElement: Element,
    document: { scrollingElement: root, addEventListener: (name, handler) => { listeners[name] = handler; } },
    window: { innerHeight: 600, matchMedia: () => media, addEventListener: (name, handler) => { windowListeners[name] = handler; } },
    performance: { now: () => now }, getComputedStyle: (element) => element.style,
    requestAnimationFrame: (callback) => { frames.set(++nextFrame, callback); return nextFrame; },
    cancelAnimationFrame: (id) => frames.delete(id),
  });
  function wheel(path, options = {}) {
    const event = {
      deltaX: 0, deltaY: 100, deltaMode: 0, cancelable: true, defaultPrevented: false,
      composedPath: () => path, preventDefault() { this.defaultPrevented = true; }, ...options,
    };
    listeners.wheel(event);
    return event;
  }
  function tick(step = 8) {
    now += step;
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach((callback) => callback(now));
  }
  function settle() {
    for (let index = 0; index < 500 && frames.size; index++) tick();
    assert.equal(frames.size, 0, 'animation must finish, including with integer scroll positions');
  }
  return { Element, root, media, wheel, tick, settle, listeners, windowListeners, frames };
}

test('nested panels ease to the target without moving the page', () => {
  const h = harness();
  const panel = new h.Element();
  assert.equal(h.wheel([panel, h.root]).defaultPrevented, true);
  assert.equal(panel.scrollTop, 0);
  h.tick();
  assert.ok(panel.scrollTop > 0 && panel.scrollTop < 100);
  h.wheel([panel, h.root], { deltaY: 50 });
  h.settle();
  assert.equal(panel.scrollTop, 150);
  assert.equal(h.root.scrollTop, 0);
  assert.equal(panel.classList.contains('is-wheel-scrolling'), false);
});

test('a panel at its boundary passes scrolling to its parent', () => {
  const h = harness();
  const panel = new h.Element({ scrollTop: 900 });
  h.wheel([panel, h.root]);
  h.settle();
  assert.equal(panel.scrollTop, 900);
  assert.equal(h.root.scrollTop, 100);
  panel.style.overscrollBehaviorY = 'contain';
  assert.equal(h.wheel([panel, h.root]).defaultPrevented, false);
});

test('horizontal, shift-wheel, and diagonal scrolling use the right axes', () => {
  const h = harness();
  const table = new h.Element({ scrollWidth: 1000 });
  h.wheel([table, h.root], { deltaX: 80, deltaY: 40 });
  h.settle();
  assert.equal(table.scrollLeft, 80);
  assert.equal(table.scrollTop, 40);
  h.wheel([table, h.root], { shiftKey: true, deltaY: 50 });
  h.settle();
  assert.equal(table.scrollLeft, 130);
  assert.equal(table.scrollTop, 40);
});

test('line and page wheel units are normalized', () => {
  const h = harness();
  h.wheel([h.root], { deltaY: 3, deltaMode: 1 });
  h.settle();
  assert.equal(h.root.scrollTop, 60);
  h.wheel([h.root], { deltaY: 1, deltaMode: 2 });
  h.settle();
  assert.equal(h.root.scrollTop, 660);
});

test('reduced motion bypasses easing and changing the preference cancels inertia', () => {
  const h = harness();
  h.media.matches = true;
  assert.equal(h.wheel([h.root]).defaultPrevented, false);
  assert.equal(h.frames.size, 0);
  h.media.matches = false;
  h.wheel([h.root]);
  h.tick();
  h.media.matches = true;
  h.media.change();
  assert.equal(h.frames.size, 0);
  assert.equal(h.root.classList.contains('is-wheel-scrolling'), false);
});

test('native controls, zoom, and already handled wheel events are preserved', () => {
  const h = harness();
  const control = new h.Element({ control: true });
  assert.equal(h.wheel([control, h.root]).defaultPrevented, false);
  assert.equal(h.wheel([h.root], { ctrlKey: true }).defaultPrevented, false);
  assert.equal(h.wheel([h.root], { metaKey: true }).defaultPrevented, false);
  assert.equal(h.wheel([h.root], { cancelable: false }).defaultPrevented, false);
  h.wheel([h.root], { defaultPrevented: true });
  assert.equal(h.frames.size, 0);
});

test('keyboard, touch, scrollbar interactions, and page exit cancel animation', () => {
  const h = harness();
  for (const cancel of [
    () => h.listeners.keydown({ key: 'PageDown' }),
    h.listeners.touchstart, h.listeners.pointerdown, h.windowListeners.blur, h.windowListeners.pagehide,
  ]) {
    h.wheel([h.root]);
    cancel();
    assert.equal(h.frames.size, 0);
    assert.equal(h.root.classList.contains('is-wheel-scrolling'), false);
  }
});

test('direction can reverse before the first animation frame', () => {
  const h = harness();
  h.wheel([h.root], { deltaY: 100 });
  h.wheel([h.root], { deltaY: -100 });
  h.settle();
  assert.equal(h.root.scrollTop, 0);
});

test('content resizing, removal, and external scroll changes do not leave animation running', () => {
  const h = harness();
  h.wheel([h.root], { deltaY: 2000 });
  h.tick();
  h.root.scrollHeight = 200;
  h.root.scrollTop = Math.min(h.root.scrollTop, 100);
  h.settle();
  assert.ok(h.root.scrollTop <= 100);
  h.root.scrollHeight = 1000;
  h.wheel([h.root]);
  h.root.scrollTop = 300;
  h.settle();
  assert.equal(h.root.scrollTop, 300);
  h.wheel([h.root]);
  h.root.isConnected = false;
  h.settle();
});

test('right-to-left tables support negative horizontal scroll positions', () => {
  const h = harness();
  const table = new h.Element({ scrollWidth: 1000 });
  table.style.direction = 'rtl';
  h.wheel([table, h.root], { deltaX: -100, deltaY: 0 });
  h.settle();
  assert.equal(table.scrollLeft, -100);
});

test('every built page loads the shared scrolling module', () => {
  for (const file of ['index.html', 'app.html', 'reset-password.html']) {
    assert.match(readFileSync(file, 'utf8'), /type="module" src="\/src\/smooth-scroll\.ts"/);
  }
});
