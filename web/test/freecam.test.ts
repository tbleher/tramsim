import test from 'node:test'
import assert from 'node:assert/strict'
import { bearing, eyeFromText, eyeToText, fly, places, type Eye } from '../src/model/freecam.ts'

const eye: Eye = { x: 10, y: 20, z: 530, heading: 0, pitch: 0 }, close = (a: Eye, b: Partial<Eye>) => { for (const k in b) assert.ok(Math.abs(a[k as keyof Eye] - b[k as keyof Eye]!) < 1e-6, `${k}: ${a[k as keyof Eye]}`) }

test('one flies where one looks', () => {
  close(fly(eye, ['KeyW'], 5), { x: 10, y: 25, z: 530 })
  close(fly(eye, ['KeyD'], 5), { x: 15, y: 20 })
  close(fly({ ...eye, heading: Math.PI / 2 }, ['KeyW'], 5), { x: 5, y: 20 })                // to the left of north is west
  close(fly({ ...eye, pitch: Math.PI / 2 }, ['KeyW'], 5), { x: 10, y: 20, z: 535 })
  close(fly({ ...eye, pitch: -.5 }, ['KeyE'], 5), { x: 10, y: 20, z: 535 })
  close(fly(eye, ['KeyW', 'KeyD'], 5), { x: 10 + 5 / Math.SQRT2, y: 20 + 5 / Math.SQRT2 })     // not faster across
  assert.equal(fly(eye, ['KeyW', 'KeyS'], 5), eye)
  assert.equal(fly(eye, ['ShiftLeft'], 5), eye)
})
test('the address brings back the view, also with another origin', () => {
  const e = { x: 1234.56, y: -987.65, z: 541.2, heading: -2, pitch: -.3 }, text = eyeToText(e, [685000, 5336000]), back = eyeFromText(text, [684000, 5335000])!
  assert.ok(Math.abs(back.x - e.x - 1000) < .01 && Math.abs(back.y - e.y - 1000) < .01 && Math.abs(back.z - e.z) < .01)
  assert.ok(Math.abs(bearing(back.heading) - bearing(e.heading)) < .1 && Math.abs(back.pitch - e.pitch) < .001)
  for (const bad of [null, '', '1_2_3', 'a_b_c_d_e', '1_2__4_5']) assert.equal(eyeFromText(bad, [0, 0]), null)
})
test('a line or a stop is found by what one types', () => {
  const lines = [{ line: '19', stops: ['Pasing', 'Stachus', 'Berg am Laim'] }, { line: '19', stops: ['Berg am Laim', 'Stachus', 'Pasing'] }, { line: 'X80', stops: ['Moosach', 'Stachus Nord', 'Puchheim'] }]
  assert.deepEqual(places(lines, ' Tram 19 '), [{ ride: 0, stop: 0 }, { ride: 1, stop: 0 }])
  assert.deepEqual(places(lines, 'x80'), [{ ride: 2, stop: 0 }])
  assert.deepEqual(places(lines, 'stachus'), [{ ride: 0, stop: 1 }, { ride: 1, stop: 1 }])
  assert.deepEqual(places(lines, 'laim'), [{ ride: 1, stop: 0 }])                         // nothing leaves from the end
  assert.deepEqual(places(lines, 'xyz'), [])
  assert.deepEqual(places(lines, ''), [])
})
