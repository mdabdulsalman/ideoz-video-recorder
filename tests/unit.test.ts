import test from 'node:test'
import assert from 'node:assert/strict'
import { clipsFromCuts, insertAt, isUntouched, mapSegments, outputToSource, remapTime, removeRange, removeSource, restoreSource, sourceToOutput, splitAt, totalLength } from '../shared/edl.ts'
import { clock, parseSrt, parseTime, spokenLength, toSrt, toVtt } from '../shared/format.ts'

const A = 'a', B = 'b'
test('cuts become clips, whatever their order or overlap', () => {
  assert.deepEqual(clipsFromCuts(A, 10, [{ start: 6, end: 8 }, { start: 2, end: 4 }, { start: 3, end: 5 }]),
    [{ src: A, start: 0, end: 2 }, { src: A, start: 5, end: 6 }, { src: A, start: 8, end: 10 }])
  assert.deepEqual(clipsFromCuts(A, 10, [{ start: 0, end: 10 }]), [])
  assert.deepEqual(clipsFromCuts(A, 10, [{ start: 7, end: 99 }]), [{ src: A, start: 0, end: 7 }])
})
test('times convert both ways across a cut', () => {
  const clips = clipsFromCuts(A, 10, [{ start: 2, end: 5 }])
  assert.equal(totalLength(clips), 7)
  assert.equal(sourceToOutput(clips, A, 6), 3)
  assert.equal(sourceToOutput(clips, A, 3), null)
  assert.deepEqual(outputToSource(clips, 3), { index: 1, src: A, t: 6 })
})
test('a comment keeps its moment, or moves to the nearest one left', () => {
  const full = [{ src: A, start: 0, end: 10 }], cut = clipsFromCuts(A, 10, [{ start: 2, end: 5 }])
  assert.equal(remapTime(full, cut, 8), 5)
  assert.equal(remapTime(full, cut, 4.9), 2)
  assert.equal(remapTime(cut, full, 5), 8)
})
test('remove, split and insert', () => {
  const full = [{ src: A, start: 0, end: 10 }]
  const cut = removeRange(full, 2, 5)
  assert.deepEqual(cut, [{ src: A, start: 0, end: 2 }, { src: A, start: 5, end: 10 }])
  assert.deepEqual(removeRange(cut, 1, 3), [{ src: A, start: 0, end: 1 }, { src: A, start: 6, end: 10 }])
  assert.equal(splitAt(full, 4).length, 2)
  assert.equal(splitAt(full, 0).length, 1)
  const b = [{ src: B, start: 0, end: 3 }]
  assert.deepEqual(insertAt(full, b, 4).map(c => c.src), [A, B, A])
  assert.deepEqual(insertAt(full, b, 0).map(c => c.src), [B, A])
  assert.deepEqual(insertAt(full, b, 10).map(c => c.src), [A, B])
  assert.ok(isUntouched(full, A, 10.02) && !isUntouched(cut, A, 10))
})
test('transcript follows the edit', () => {
  const segs = { [A]: [{ start: 0, end: 2, text: 'one' }, { start: 2, end: 5, text: 'two' }, { start: 5, end: 8, text: 'three' }] }
  assert.deepEqual(mapSegments(clipsFromCuts(A, 10, [{ start: 2, end: 5 }]), segs), [{ start: 0, end: 2, text: 'one' }, { start: 2, end: 5, text: 'three' }])
})
test('formats', () => {
  assert.equal(clock(65), '1:05'); assert.equal(clock(3661), '1:01:01'); assert.equal(clock(NaN), '0:00'); assert.equal(clock(5.27, true), '0:05.2')
  assert.equal(spokenLength(135), '2 min 15 sec')
  assert.equal(parseTime('1m20s'), 80); assert.equal(parseTime('80s'), 80); assert.equal(parseTime('80'), 80); assert.equal(parseTime('nope'), 0)
  const lines = [{ start: 0.5, end: 61.25, text: 'Hello <b>' }]
  assert.deepEqual(parseSrt(toSrt(lines)), lines)
  assert.match(toVtt(lines), /00:01:01\.250\nHello &lt;b>/)
})
test('removing and restoring a stretch by transcript line', () => {
  const full = [{ src: A, start: 0, end: 10 }]
  const cut = removeSource(full, A, 3, 5)
  assert.deepEqual(cut, [{ src: A, start: 0, end: 3 }, { src: A, start: 5, end: 10 }])
  assert.deepEqual(restoreSource(cut, A, 3, 5), full)
  // Restoring at either end, and only half of what was cut.
  assert.deepEqual(restoreSource(removeSource(full, A, 0, 2), A, 0, 2), full)
  assert.deepEqual(restoreSource(removeSource(full, A, 8, 10), A, 8, 10), full)
  assert.deepEqual(restoreSource(cut, A, 3, 4), [{ src: A, start: 0, end: 4 }, { src: A, start: 5, end: 10 }])
  // A clip from another video in between stays where it is.
  const mixed = [{ src: A, start: 0, end: 3 }, { src: B, start: 0, end: 4 }, { src: A, start: 5, end: 10 }]
  assert.deepEqual(removeSource(mixed, B, 0, 4), [mixed[0], mixed[2]])
  assert.deepEqual(restoreSource(mixed, A, 3, 5), [{ src: A, start: 0, end: 5 }, mixed[1], mixed[2]])
  assert.deepEqual(removeSource(full, A, 0, 10), [])
  assert.deepEqual(restoreSource([], A, 2, 4), [{ src: A, start: 2, end: 4 }])
})
