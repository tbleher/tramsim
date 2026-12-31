import test from 'node:test'
import assert from 'node:assert/strict'
import { BOGIES, LENGTH } from '../src/model/avenio.ts'
import { GAP, TRAM_LENGTH } from '../src/model/traffic.ts'

test('the modern tram has the dimensions of its data sheet', () => {
  assert.ok(Math.abs(LENGTH - 36.85) < .001, `${LENGTH} m long`)
  assert.deepEqual(BOGIES.map(b => Number(b.toFixed(3))), [5.235, 13.835, 23.015, 31.615])
})
test('it fits into the room that the traffic keeps for a tram', () => {
  assert.ok((LENGTH - TRAM_LENGTH) / 2 < GAP - 2)
})
