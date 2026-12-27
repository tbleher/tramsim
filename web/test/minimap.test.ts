import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AROUND, fit, pieces, scaleLength } from '../src/ui/minimap.ts'
import { Track } from '../src/model/ride.ts'

test('the map shows the whole route', () => {
  const f = fit([{ x: -1000, y: 0 }, { x: 3000, y: 500 }])
  assert.deepEqual([f.x, f.y], [1000, 250])
  assert.ok(f.width > 4000 && f.width < 5000)
  assert.equal(fit([{ x: 0, y: 0 }, { x: 100, y: 0 }]).width, AROUND)       // not closer than the surroundings
})
test('the scale has a round length', () => {
  assert.deepEqual([900, 5000, 14000, 20000].map(scaleLength), [200, 1000, 2000, 5000])
})
test('a part of the route begins and ends at its stops', () => {
  const p = pieces({ track: new Track([0, 0, 0, 100, 0, 0, 100, 100, 0]), from: 50, to: 150, color: '', stops: [] }, 30)
  assert.deepEqual([p[0], p.at(-1)].map(q => [q!.x, q!.y]), [[50, 0], [100, 50]])
})
