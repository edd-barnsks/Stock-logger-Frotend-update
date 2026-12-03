import './smooth-scroll.css';

type ScrollState = { x: number; y: number; valueX: number; valueY: number; lastX: number; lastY: number };
const active = new Map<HTMLElement, ScrollState>();
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let frame = 0;
let lastTime = 0;

function finish(element: HTMLElement) {
  element.classList.remove('is-wheel-scrolling');
  active.delete(element);
}

function cancelScrolling() {
  cancelAnimationFrame(frame);
  frame = 0;
  active.forEach((_, element) => finish(element));
}

function animate(time: number) {
  const amount = 1 - Math.exp(-Math.min(time - lastTime, 64) / 65);
  lastTime = time;
  active.forEach((state, element) => {
    // Yield if focus, a script, or a native interaction moved the scroll position.
    if (!element.isConnected || Math.abs(element.scrollLeft - state.lastX) > 2 || Math.abs(element.scrollTop - state.lastY) > 2) {
      finish(element);
      return;
    }
    const maxX = Math.max(0, element.scrollWidth - element.clientWidth);
    const rtl = getComputedStyle(element).direction === 'rtl';
    state.x = Math.max(rtl ? -maxX : 0, Math.min(rtl ? 0 : maxX, state.x));
    state.y = Math.max(0, Math.min(element.scrollHeight - element.clientHeight, state.y));
    const done = Math.abs(state.x - state.valueX) < 0.5 && Math.abs(state.y - state.valueY) < 0.5;
    state.valueX = done ? state.x : state.valueX + (state.x - state.valueX) * amount;
    state.valueY = done ? state.y : state.valueY + (state.y - state.valueY) * amount;
    element.scrollTo({
      left: state.valueX,
      top: state.valueY,
      behavior: 'instant',
    });
    state.lastX = element.scrollLeft;
    state.lastY = element.scrollTop;
    if (done) finish(element);
  });
  frame = active.size ? requestAnimationFrame(animate) : 0;
}

function findScroller(path: EventTarget[], horizontal: boolean, delta: number) {
  for (const node of path) {
    if (!(node instanceof HTMLElement)) continue;
    const root = node === document.scrollingElement;
    const style = getComputedStyle(node);
    const overflow = horizontal ? style.overflowX : style.overflowY;
    if (!(/^(auto|scroll|overlay)$/.test(overflow) || (root && overflow === 'visible'))) continue;
    const max = horizontal ? node.scrollWidth - node.clientWidth : node.scrollHeight - node.clientHeight;
    const position = horizontal ? node.scrollLeft : node.scrollTop;
    const rtl = horizontal && style.direction === 'rtl';
    const min = rtl ? -max : 0;
    const end = rtl ? 0 : max;
    const pending = active.get(node);
    const pendingPosition = pending ? (horizontal ? pending.x : pending.y) : position;
    if (max > 0 && ((delta > 0 ? position < end - 1 : position > min + 1) || (pendingPosition - position) * delta < 0)) return node;
    const overscroll = horizontal ? style.overscrollBehaviorX : style.overscrollBehaviorY;
    if (overscroll === 'contain' || overscroll === 'none') return;
  }
}

document.addEventListener('wheel', (event) => {
  if (reducedMotion.matches || event.defaultPrevented || !event.cancelable || event.ctrlKey || event.metaKey) return;
  const path = event.composedPath();
  // Preserve controls that use the wheel for zooming, editing, or native selection.
  if (path.some((node) => node instanceof Element && node.matches('canvas, input, select, textarea, [contenteditable]:not([contenteditable="false"]), [data-native-scroll]'))) return;

  const target = path.find((node): node is HTMLElement => node instanceof HTMLElement);
  const unit = event.deltaMode === 1 ? parseFloat(target ? getComputedStyle(target).lineHeight : '') || 16 : event.deltaMode === 2 ? window.innerHeight : 1;
  const dx = (event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX) * unit;
  const dy = (event.shiftKey && !event.deltaX ? 0 : event.deltaY) * unit;
  let handled = false;
  for (const [horizontal, delta] of [[true, dx], [false, dy]] as const) {
    if (!delta) continue;
    const element = findScroller(path, horizontal, delta);
    if (!element) continue;
    let state = active.get(element);
    if (!state) {
      state = { x: element.scrollLeft, y: element.scrollTop, valueX: element.scrollLeft, valueY: element.scrollTop, lastX: element.scrollLeft, lastY: element.scrollTop };
      active.set(element, state);
      element.classList.add('is-wheel-scrolling');
    }
    if (horizontal) state.x += delta;
    else state.y += delta;
    handled = true;
  }
  if (!handled) return;
  event.preventDefault();
  if (!frame) {
    lastTime = performance.now();
    frame = requestAnimationFrame(animate);
  }
}, { passive: false });

// Native keyboard, touch, and scrollbar interactions take over immediately.
document.addEventListener('pointerdown', cancelScrolling, { passive: true, capture: true });
document.addEventListener('touchstart', cancelScrolling, { passive: true, capture: true });
document.addEventListener('keydown', (event) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) cancelScrolling();
});
reducedMotion.addEventListener('change', cancelScrolling);
window.addEventListener('blur', cancelScrolling);
window.addEventListener('pagehide', cancelScrolling);
