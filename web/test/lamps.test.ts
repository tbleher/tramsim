import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lampsAlong } from '../src/model/lamps.ts'

const point = (s: number) => ({ x: s, y: 0, z: 7 })
const gaps = (l: { s: number }[], length: number) => [0, ...l.map(x => x.s), length].slice(1).map((s, i) => s - [0, ...l.map(x => x.s)][i])
test('without mapped lamps the whole way has invented ones', () => {
  const l = lampsAlong(1000, [], point)
  assert.ok(l.length > 28 && l.length < 34 && l.every(x => !x.real))
})
test('mapped lamps are used, and invented ones only fill the gaps', () => {
  const mapped = [300, 330, 335, 370, 410, 900].flatMap(s => [s, s, 5, 8]), l = lampsAlong(1000, mapped, point)
  assert.deepEqual(l.filter(x => x.real).map(x => x.s), [300, 330, 370, 410, 900])
  assert.ok(l.every((x, i) => !i || x.s > l[i - 1].s))
  assert.ok(!l.some(x => !x.real && x.s > 300 && x.s < 410))
  assert.ok(gaps(l, 1000).every(g => g < 53))
})
