import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pieces, scaleLength, type Part } from '../src/ui/minimap.ts'
import { placeLabels, type Label } from '../src/ui/labels.ts'
import { fitInto, keyStops, nearest } from '../src/ui/routemap.ts'
import { Track } from '../src/model/ride.ts'

test('the large map shows the whole route in a window of any shape', () => {
  const route = [{ x: -1000, y: 0 }, { x: 3000, y: 6000 }, { x: 2000, y: 500 }]
  for (const [w, h] of [[1500, 800], [360, 640], [300, 300]]) {
    const { x, y, k } = fitInto(route, w, h, 26)
    for (const p of route) {
      assert.ok(Math.abs(p.x - x) * k <= w / 2 - 25.9 && Math.abs(p.y - y) * k <= h / 2 - 25.9)
    }
  }
  assert.ok(fitInto([{ x: 0, y: 0 }, { x: 10, y: 0 }], 800, 600, 26).k < 1)       // a very short way is not blown up
})
test('names cover neither each other nor the route', () => {
  const one = (x: number, y: number, more: Partial<Label> = {}): Label => ({ x, y, w: 60, h: 14, gap: 6, ...more })
  const route = Array.from({ length: 80 }, (_, i) => [5 * i, 100] as const)
  const labels = [one(100, 100, { must: true }), one(120, 100), one(130, 100), one(140, 100), one(150, 100), one(200, 100, { gap: 0 }), one(399, 100, { must: true })]
  const spots = placeLabels(labels, route, 400, 200), shown = spots.flatMap((s, i) => s ? [{ ...s, w: labels[i].w, h: labels[i].h }] : [])
  assert.ok(spots[0] && spots[6] && spots[5])
  assert.ok(shown.length < labels.length)                       // there is not room for all
  shown.forEach((a, i) => {
    assert.ok(a.x >= 0 && a.x + a.w <= 400 && a.y >= 0 && a.y + a.h <= 200)
    assert.ok(!route.some(([x, y]) => x > a.x && x < a.x + a.w && y > a.y && y < a.y + a.h))
    for (const b of shown.slice(i + 1)) assert.ok(a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h)
  })
  assert.equal(placeLabels([one(50, 50, { must: true }), one(50, 50, { must: true, gap: 0 })], [], 60, 60).filter(Boolean).length, 2)      // these always
})
test('start, changes and destination are named, each once', () => {
  const track = new Track([0, 0, 0, 100, 0, 0]), part = (...names: string[]): Part => ({ track, from: 0, to: 100, line: '1', color: '', stops: names.map((_, i) => 100 * i / (names.length - 1)), names })
  assert.deepEqual(keyStops([part('A', 'B', 'C')]).map(k => k.name), ['A', 'C'])
  assert.deepEqual(keyStops([part('A', 'B'), part('B', 'C', 'D'), part('E', 'F')]).map(k => k.name), ['A', 'B', 'D', 'E', 'F'])
})
test('the scale has a round length', () => {
  assert.deepEqual([900, 5000, 14000, 20000].map(scaleLength), [200, 1000, 2000, 5000])
})
test('a part of the route begins and ends at its stops', () => {
  const p = pieces({ track: new Track([0, 0, 0, 100, 0, 0, 100, 100, 0]), from: 50, to: 150, line: '', color: '', stops: [], names: [] }, 30)
  assert.deepEqual([p[0], p.at(-1)].map(q => [q!.x, q!.y]), [[50, 0], [100, 50]])
})
test('a click finds the nearest stop, also on another part of the way', () => {
  const stops: [number, number][][] = [[[10, 10], [30, 10]], [[100, 100]]]
  assert.deepEqual(nearest(stops, 22, 12, 20), { part: 0, stop: 1 })
  assert.deepEqual(nearest(stops, 95, 110, 20), { part: 1, stop: 0 })
  assert.equal(nearest(stops, 60, 60, 20), null)
})
