import test from 'node:test'
import assert from 'node:assert/strict'
import { Indicators, lit, turns } from '../src/model/indicators.ts'
import { Track } from '../src/model/ride.ts'

/** A way of straight pieces and bends: [length, degrees to the left]. */
function way(...parts: [number, number][]) {
  const path = [0, 0, 0]
  let x = 0, y = 0, a = 0
  for (const [length, deg] of parts) for (let i = 0; i < length; i++) {
    a += deg / length * Math.PI / 180
    path.push(x += Math.cos(a), y += Math.sin(a), 0)
  }
  return new Track(path)
}
const sides = (t: Track) => turns(t).map(x => x.side)

test('turns are told from winding roads', () => {
  assert.deepEqual(sides(way([100, 0], [20, 90], [100, 0], [16, -80], [100, 0])), [1, -1])
  assert.deepEqual(sides(way([100, 0], [90, 80], [100, 0])), [], 'a wide bend')
  assert.deepEqual(sides(way([100, 0], [8, 20], [30, 0], [8, -20], [100, 0])), [], 'around an obstacle')
  assert.deepEqual(sides(way([100, 0], [12, -45], [40, 180], [14, -55], [100, 0])), [-1], 'a roundabout: only when leaving')
})
test('a slight bend at a traffic light counts if the light says so', () => {
  const light = { s: 100, end: 120, at: [0, 0, 0] as [number, number, number], cars: [] }, t = way([100, 0], [40, 25], [100, 0])
  assert.deepEqual([turns(t, [{ ...light, turn: 1 }]).length, turns(t, [{ ...light, turn: 0 }]).length], [1, 0])
})
test('a bus signals into the stop, out of it and at turns', () => {
  const ind = new Indicators(way([200, 0], [20, 90], [200, 0]), 12, [50, 300])
  assert.equal(ind.at(5, 20), 0)
  assert.equal(ind.at(30, 45), -1, 'pulling in')
  assert.equal(ind.at(50, 50), 0, 'doors open')
  assert.equal(ind.at(50, 53), 1, 'about to pull out')
  assert.equal(ind.at(58, 80), 1)
  assert.equal(ind.at(100, 130), 0)
  assert.equal(ind.at(175, 190), 1, 'before the turn')
  assert.equal(ind.at(210, 220), 1)
  assert.equal(ind.at(240, 250), 0)
  assert.equal(ind.at(300, NaN), 0, 'end of the trip')
})
test('a tram does not signal at stops, and lamps go on and off', () => {
  const ind = new Indicators(way([300, 0]), 33)
  for (let s = 0; s < 300; s += 5) assert.equal(ind.at(s, s + 10), 0)
  assert.deepEqual([lit(0), lit(.5), lit(.7)], [true, false, true])
})
