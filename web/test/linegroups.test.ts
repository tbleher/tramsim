import test from 'node:test'
import assert from 'node:assert/strict'
import { findLines, groupOf } from '../src/model/linegroups.ts'

test('every kind of line has its group', () => {
  assert.deepEqual([['19'], ['N19'], ['50', true], ['X80', true], ['100', true], ['O7', true], ['710', true], ['X850', true], ['N272', true], ['N40', true]].map(([l, bus]) => groupOf(l as string, !!bus)),
    ['Tram', 'Nacht', 'Metrobus', 'Metrobus', 'Stadtbus', 'Stadtbus', 'Regional', 'Regional', 'Nacht', 'Nacht'])
})
test('lines are found by what is typed', () => {
  const names = ['17', '18', 'N17', '50', '180', '185', 'X80', 'N40']
  assert.deepEqual(findLines(names, '18'), ['18', '180', '185'])
  assert.deepEqual(findLines(names, '185'), ['185'])
  assert.deepEqual(findLines(names, ' n 4'), ['N40'])
  assert.deepEqual(findLines(names, '17'), ['17', 'N17'])
  assert.deepEqual(findLines(names, '8'), ['X80'])
  assert.deepEqual([findLines(names, ''), findLines(names, '99')], [[], []])
})
