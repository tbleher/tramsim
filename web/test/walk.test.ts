import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findWay, turned, walkSeconds, WALL, Way, type Ground } from '../src/model/walk.ts'

const field = (w: number, h: number, at: (x: number, y: number) => number): Ground => {
  const cost = new Uint8Array(w * h)
  for (let r = 0; r < h; r++) for (let x = 0; x < w; x++) cost[r * w + x] = at(x, h - 1 - r)
  return { cost, w, h, x0: 100, y1: 200 + h }
}
const from = { x: 110.5, y: 220.5 }, to = { x: 190.5, y: 260.5 }
test('across an empty square one walks straight', () => {
  const w = new Way(findWay(field(100, 80, () => 4), from, to))
  assert.ok(w.length < Math.hypot(80, 40) * 1.01)
  assert.deepEqual([w.point(0), w.point(1e4)], [from, to])
})
test('the way goes round a house, and crosses the road at the crossing', () => {
  const house = new Way(findWay(field(100, 80, (x, y) => x > 30 && x < 60 && y > 5 && y < 75 ? WALL : 4), from, to))
  for (let s = 0; s < house.length; s++) { const p = house.point(s); assert.ok(!(p.x > 131.5 && p.x < 159.5 && p.y > 207 && p.y < 274), `${p.x} ${p.y}`) }
  const road = new Way(findWay(field(100, 80, (x, y) => x > 45 && x < 56 ? y > 28 && y < 34 ? 5 : 60 : 4), from, to))
  for (let s = 0; s < road.length; s++) { const p = road.point(s); if (p.x > 147 && p.x < 155) assert.ok(p.y > 227 && p.y < 235, `${p.x} ${p.y}`) }
})
test('there is a way even out of a closed yard', () => {
  assert.ok(new Way(findWay(field(100, 80, (x, y) => Math.abs(x - 10) === 5 || Math.abs(y - 20) === 5 ? WALL : 4), from, to)).length > 80)
})
test('one looks where one goes, and hurries only when late', () => {
  const w = new Way([{ x: 0, y: 0 }, { x: 0, y: 50 }])
  assert.ok(Math.abs(w.heading(20)) < 1e-9)
  assert.ok(Math.abs(new Way([{ x: 0, y: 0 }, { x: -50, y: 0 }]).heading(20) - Math.PI / 2) < 1e-9)
  assert.equal(walkSeconds(140, 500), 100)
  assert.equal(walkSeconds(140, 70), 70)
  assert.ok(walkSeconds(140, -5) < 40)
  assert.ok(Math.abs(turned(3, -3, 1) - (2 * Math.PI - 3)) < 1e-9)
})
