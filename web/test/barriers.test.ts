import assert from 'node:assert/strict'
import { test } from 'node:test'
import { barriers, HEDGE, MESH, RETAINING } from '../src/model/barriers.ts'

const q = 64, points = new Int16Array([0, 0, 0, 5, 0, 0, 5, 5, 1, 20, 0, 0, 24, 0, 0].map(v => v * q))
test('a hedge has its height and thickness, a wire fence goes into the see-through mesh', () => {
  const { solid, fence } = barriers(points, [3, HEDGE, 160, 80, 2, MESH, 150, 5], q, 'summer')
  const y = solid!.pos.filter((_, i) => i % 3 === 1)
  assert.ok(Math.max(...y) > 2.4 && Math.max(...y) < 2.8)           // the last point lies 1 m higher
  assert.ok([...solid!.pos, ...solid!.normal, ...solid!.color].every(Number.isFinite))
  assert.equal(fence!.pos.length, 18)
  assert.ok(Math.min(...fence!.pos.filter((_, i) => i % 3 === 0)) === 20)
  assert.equal(fence!.uv.length, 12)
})
test('hedges change with the season, retaining walls reach down', () => {
  const a = barriers(points, [3, HEDGE, 160, 80], q, 'summer').solid!, b = barriers(points, [3, HEDGE, 160, 80], q, 'winter').solid!
  assert.deepEqual(a.pos, b.pos)
  assert.notDeepEqual(a.color, b.color)
  assert.ok(Math.min(...barriers(points, [3, RETAINING, 15, 30], q, 'summer').solid!.pos.filter((_, i) => i % 3 === 1)) < -2.9)
})
