/** Timers that keep time in a hidden tab, where the page's own timers can slow to one tick a minute. */
let worker: Worker | null = null, next = 1
const waiting = new Map<number, () => void>()
export function sleep(ms: number): Promise<void> {
  if (!worker) {
    worker = new Worker(URL.createObjectURL(new Blob(['onmessage=e=>setTimeout(()=>postMessage(e.data[0]),e.data[1])'], { type: 'text/javascript' })))
    worker.onmessage = e => { const f = waiting.get(e.data); waiting.delete(e.data); f?.() }
  }
  return new Promise(r => { const id = next++; waiting.set(id, r); worker!.postMessage([id, ms]) })
}
