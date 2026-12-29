import assert from 'node:assert/strict'
import { test } from 'node:test'
import { facades, FINE } from '../src/model/facades.ts'

// two walls of a house, 10.8 m and 1 m wide, 9.6 m high, its foot at 5 m; then a garage wall
const quad = (x0: number, x1: number, z: number, y0: number, y1: number) => [x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z]
const pos = new Float32Array([...quad(0, 10.8, 0, 5, 14.6), ...quad(20, 21, 0, 5, 14.6), ...quad(30, 36, 0, 5, 7)])
const normal = new Float32Array(pos.length).map((_, i) => i % 3 === 2 ? 1 : 0), idx = new Uint32Array([0, 1, 2].flatMap(k => [0, 1, 2, 0, 2, 3].map(i => i + 4 * k)))
const rooms = facades(pos, normal, idx, () => true, new Int16Array([8, 5 * 64, 320, 3, 4, 5 * 64, 310, 0]), 64)

test('a wall has whole windows from end to end, and a row per storey', () => {
  const at = [0, 1, 2, 3].map(i => [...rooms.subarray(4 * i, 4 * i + 3)].map(Math.round))
  assert.deepEqual(at.map(a => a[0]).sort((a, b) => a - b), [0, 0, 4 * FINE, 4 * FINE])
  assert.deepEqual(at.map(a => a[1]), [0, 0, 3 * FINE, 3 * FINE])
  assert.ok(at.every(a => a[2] === 3))
})
test('narrow walls and buildings without storeys have none', () => {
  assert.ok(rooms.subarray(16).every(v => v === 0))
})
