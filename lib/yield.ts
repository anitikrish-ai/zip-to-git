// Cooperative scheduling: long loops hand control back to the browser every few milliseconds,
// so a 120 Hz screen (8.3 ms per frame) never has to wait for our work.
let ch: MessageChannel | null = null;
const q: (() => void)[] = [];
export function tick(): Promise<void> {
  const s = (globalThis as any).scheduler;
  if (s?.yield) return s.yield();
  if (typeof MessageChannel === 'undefined') return new Promise((r) => setTimeout(r));
  if (!ch) { ch = new MessageChannel(); ch.port1.onmessage = () => q.shift()?.(); }
  return new Promise<void>((r) => { q.push(r); ch!.port2.postMessage(0); });
}
/** Returns a function to call inside a loop: it yields only when `ms` milliseconds have been used. */
export function budget(ms = 5) {
  let t = performance.now();
  return async () => { if (performance.now() - t > ms) { await tick(); t = performance.now(); } };
}
