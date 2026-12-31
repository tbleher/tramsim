import test from 'node:test'
import assert from 'node:assert/strict'
import { findTrip, fromHash, nameTrip, toHash, type Moment } from '../src/model/report.ts'
import { dateOf, seasonOf, SEASONS, type Season } from '../src/model/seasons.ts'
import type { Timetable } from '../src/model/timetable.ts'

const moment: Moment = { file: 'line_X80_0b.json', day: 5, trip: { start: 90060, first: 3, last: 20 }, stand: 4, t: 123.45, view: 'outside', look: [-2.6, .17, 15.5], fov: 62, date: '2027-06-21', light: 17.5 }

test('the link of a report brings back the same moment', () => {
  assert.deepEqual(fromHash(toHash(moment)), moment)
  const { trip: _, stand: __, light: ___, ...plain } = moment
  assert.deepEqual(fromHash(toHash({ ...plain, t: 0, day: 0, stand: 0 })), { ...plain, t: 0, day: 0, stand: 0 })
  assert.deepEqual(fromHash(toHash(plain)), plain)
  assert.deepEqual(fromHash(toHash({ ...plain, modern: true })), { ...plain, modern: true })
})
test('other links are no reports', () => {
  for (const hash of ['', '#', '#line=10&t=600&date=2027-06-21&light=21.5', '#ride=../x&day=0&t=1&view=cab&look=0_0_1&fov=62', '#ride=line_19_0&view=cab'])
    assert.equal(fromHash(hash), null, hash)
})
test('trips are found again, also those of the night before', () => {
  const table: Timetable = { profiles: [[0, 0, 60, 70, 120, 120], [0, 0, 60, 60]], first: [0, 1], lists: [[[30000, 0], [30000, 1], [88000, 0]]], days: Array(8).fill(0) }
  for (const start of [30000, 88000, 1600]) assert.equal(findTrip(table, 2, { start, first: 0, last: 2 })?.start, start)
  assert.deepEqual(nameTrip(findTrip(table, 2, { start: 30000, first: 1, last: 2 })!), { start: 30000, first: 1, last: 2 })
  assert.equal(findTrip(table, 2, { start: 30001, first: 0, last: 2 }), undefined)
})
test('the date of a season names that season', () => {
  for (const s of Object.keys(SEASONS) as Season[]) assert.equal(seasonOf(dateOf(s, 2027)), s)
})
