import assert from 'node:assert/strict'
import { test } from 'node:test'
import { distance, freedom, thingsInTheWay, waitingSpot, type Obstacle } from '../src/model/waiting.ts'

// the track runs north along x = 0, the vehicle comes from the south
const place = (along: number, beside: number) => ({ x: 3.1 + beside, y: along }), to = { x: 0, y: -45 }
test('with nothing in the way one waits at the usual spot', () => {
  assert.deepEqual(waitingSpot(place, to, []), place(0, 0))
  assert.deepEqual(waitingSpot(place, to, [[5.5, -20, 5.5, 20, .4]]), place(0, 0))        // a hedge behind the platform
})
test('nobody waits in a hedge, or with a shelter before the eyes', () => {
  for (const o of [[3, -1, 6, 3, .4], [3.5, -4, 3.5, -1.5, .8]] as Obstacle[]) {
    assert.ok(freedom(place(0, 0), to, [o]) < 1)
    const p = waitingSpot(place, to, [o])
    assert.ok(freedom(p, to, [o]) >= 1 && distance(o, p.x, p.y) >= 1, JSON.stringify(p))
  }
})
test('where nothing is free, it is the best spot', () => {
  const all: Obstacle[] = [[3.1, -30, 3.1, 30, .1]], p = waitingSpot(place, to, all)
  assert.ok(freedom(p, to, all) > freedom(place(0, 0), to, all))
})
test('shelters lie along their direction, hung lamps are in nobody\'s way', () => {
  const [o, ...more] = thingsInTheWay([10, 0, -20, 2, 0, 4, 1.5, 0, 0, 0, 1, 0, 7, 5])
  assert.equal(more.length, 0)
  assert.deepEqual(o.map(v => Math.round(v * 100) / 100), [10, -22, 10, -18, .75])
})
