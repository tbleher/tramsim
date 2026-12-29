import test from 'node:test'
import assert from 'node:assert/strict'
import { Bends, between, cues, fading, levels, revs } from '../src/model/sounds.ts'
import { Ride, Track, type LineData } from '../src/model/ride.ts'

const straight = (length: number) => Array.from({ length: length + 1 }, (_, i) => [i, 0, 0]).flat()
const line = (more: Partial<LineData> = {}): LineData => ({ line: '1', color: '#000000', headsign: '', step: 1, path: straight(900),
  stops: [{ name: 'A', s: 20, arr: 0, dep: 0 }, { name: 'B', s: 400, arr: 60, dep: 80 }, { name: 'C', s: 800, arr: 140, dep: 140 }], ...more })

test('a standing tram is silent, a standing bus idles', () => {
  assert.deepEqual([levels(false, 0, 0).motor, levels(false, 0, 0).rolling, levels(false, 0, 0, 1).squeal], [0, 0, 0])
  assert.ok(levels(true, 0, 0).motor > .1)
})
test('the hum rises with the speed, the bus changes gear', () => {
  assert.ok(levels(false, 10, 0).pitch > 2 * levels(false, 4, 0).pitch)
  assert.ok(revs(24 / 3.6) < revs(22 / 3.6), 'changed up')
  for (let v = 0; v < 25; v += .1) assert.ok(revs(v) >= 600 && revs(v) <= 1900)
})
test('only tight bends squeal, as long as a part of the tram is in them', () => {
  const bend = (radius: number) => {
    const p = [0, 0, 0]; let x = 0, y = 0, a = 0
    for (let i = 0; i < 300; i++) { if (i >= 150 && i < 150 + radius * 1.5) a += 1 / radius; p.push(x += Math.cos(a), y += Math.sin(a), 0) }
    return new Bends(new Track(p), 30)
  }
  assert.ok(bend(20).at(160) > .8)
  assert.ok(bend(20).at(140) > .5, 'the front is in the bend')
  assert.equal(bend(20).at(100), 0)
  assert.equal(bend(80).at(180), 0)
})
test('doors open after the arrival and close before the departure', () => {
  const r = new Ride(line()), list = cues(r)
  assert.ok(list.every((c, i) => !i || c.t >= list[i - 1].t), 'in order')
  assert.deepEqual(list.map(c => c.cue), ['chime', 'close', 'bell', 'announce', 'open', 'chime', 'close', 'announce', 'open'])
  for (const c of list) assert.equal(r.at(c.t).standing, c.cue !== 'announce', c.cue)
  assert.deepEqual(list.filter(c => c.cue === 'announce').map(c => c.stop), [1, 2])
  assert.ok(cues(new Ride(line({ bus: true }))).every(c => c.cue !== 'bell'))
})
test('each moment is heard once, and none after a jump', () => {
  const list = [{ t: 1, cue: 'open' as const }, { t: 2, cue: 'close' as const }]
  assert.deepEqual([between(list, .9, 1).length, between(list, 1, 1.1).length, between(list, 0, 60).length, between(list, 60, 0).length], [1, 0, 0, 0])
})
test('what is far away is quiet', () => { assert.equal(fading(-1), 1); assert.ok(fading(100) < .05) })
