import assert from 'node:assert/strict'
import { test } from 'node:test'
import { APPROACH, before, nextArrival } from '../src/model/jump.ts'

const arrivals = [0, 60, 130, 134, 200]
test('pressed again and again, "next stop" goes on stop by stop and never back', () => {
  const seen: number[] = []
  for (let t: number | null = 0; (t = nextArrival(arrivals, t, 4)) !== null;) seen.push(t)
  assert.deepEqual(seen, [54, 124, 128, 194])
  for (let t = 0; t < 210; t += .5) assert.ok((nextArrival(arrivals, t, 4) ?? Infinity) > t)
})
test('"next stop" does not go beyond the stop where one gets off', () => {
  assert.equal(nextArrival(arrivals, 0, 1), 60 - APPROACH)
  assert.equal(nextArrival(arrivals, 57, 1), null)
})
test('back means ten seconds of the player, but not before the beginning', () => {
  assert.equal(before(100, 1, 0), 90)
  assert.equal(before(100, 5, 0), 50)
  assert.equal(before(4, 1, 0), 0)
  assert.equal(before(100, 1, 95), 95)
  assert.equal(before(80, 1, 95), 80)        // never forward
})
