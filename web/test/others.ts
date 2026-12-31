// Rides among all the other trams and buses, checked second by second. It takes minutes, so it is shared out: others1.test.ts and so on.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { dir, notAll } from './built.ts'
import { nextAt, planPlatforms } from '../src/model/departures.ts'
import { LightPlan } from '../src/model/lights.ts'
import { Ride, Track, type LineData } from '../src/model/ride.ts'
import { trips, withTrip } from '../src/model/timetable.ts'
import { lengthOf, planTraffic, Rail, touching, whereabouts } from '../src/model/traffic.ts'

/** The rides are shared out among `PARTS` test files, which node runs at the same time. */
const PARTS = 4
export const checkOthers = (part: number) => test(`other trams keep clear of ours and the lights know them, part ${part + 1} of ${PARTS}`, { skip: notAll }, () => {
  const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')), read = (f: string) => JSON.parse(readFileSync(new URL(f, dir), 'utf8'))
  const files = index.lines.map((l: { file: string; times: string }) => ({ data: read(l.file), table: read(l.times) }))
  const rails = files.map((f: { data: LineData }) => new Rail(new Track(f.data.path), f.data))
  const cells = new Map<number, number[]>(), cell = (x: number, y: number) => Math.floor(x / 5) * 100003 + Math.floor(y / 5)      // points of all tracks
  for (const rail of rails) for (let i = 0; i < rail.x.length; i++) {
    const key = cell(rail.x[i], rail.y[i]), list = cells.get(key)
    if (list) list.push(rail.x[i], rail.y[i]); else cells.set(key, [rail.x[i], rail.y[i]])
  }
  const onTrack = (x: number, y: number) => {
    for (const i of [-5, 0, 5]) for (const j of [-5, 0, 5]) {
      const p = cells.get(cell(x + i, y + j)) ?? []
      for (let k = 0; k < p.length; k += 2) if (Math.hypot(p[k] - x, p[k + 1] - y) <= 1.7) return true
    }
    return false
  }
  assert.ok(onTrack(rails[0].x[100] + 1, rails[0].y[100]), 'the search finds a track')
  const ofBus = (line: string, k: number) => index.lines.findIndex((l: { line: string }) => l.line === line) + k
  let trams = 0, dropped = 0
  for (const [mine, hour, day] of [[10, 17, 0], [1, 8, 4], [7, 17, 0], [14, 12, 5], [21, 17, 0], [24, 25, 6], [26, 25, 4], [29, 28, 5], [31, 28.6, 0], [32, 26, 7],
    [ofBus('100', 0), 17, 0], [ofBus('100', 1), 8, 4], [ofBus('54', 0), 12, 6], [ofBus('53', 0), 8, 1], [ofBus('62', 1), 17, 2], [ofBus('51', 1), 7.5, 3],
    [ofBus('163', 0), 16, 1], [ofBus('168', 1), 12, 5], [ofBus('N43', 0), 26, 4], [ofBus('135', 0), 12, 0], [ofBus('158', 0), 8, 1], [ofBus('162', 0), 17, 2], [ofBus('X36', 1), 8, 3], [ofBus('139', 0), 17, 0], [ofBus('181', 0), 8, 0]].filter((_, i) => i % PARTS === part)) {
    const list = trips(files[mine].table, day), trip = list.reduce((a, b) => Math.abs(b.start - hour * 3600) < Math.abs(a.start - hour * 3600) ? b : a)
    const r = new Ride(withTrip(files[mine].data, trip)), len = lengthOf(r.data), plan = planTraffic(files, mine, r, day), where = `${index.lines[mine].file}, ${hour} h`
    trams += plan.trams.length; dropped += plan.dropped
    const lights = r.data.lights!, lp = new LightPlan(lights, r, len, plan.passes)
    // departure displays: every stop of ours has one, it names our tram while it stands there, and no tram touches it
    const platforms = planPlatforms(files, mine, r, day, plan)
    r.data.stops.slice(0, -1).forEach((stop, k) => {
      const at = r.point(stop.s), dep = r.start + r.departures[k]
      const p = platforms.find(p => p.name === stop.name && Math.hypot(p.x - at.x, p.y - at.y) < 30 && p.next.some(n => n[1] === mine && Math.abs(n[0] - dep) < 2))
      assert.ok(p, `${where}: no display for our tram at ${stop.name}`)
      const row = nextAt(p, dep - 5, 9).find(x => x.line === mine)
      assert.equal(row?.minutes, 0, `${where}, ${stop.name}`)
    })
    for (const p of platforms) for (const [x, y] of [p.ahead, ...p.beside.map(b => b[0])].filter(x => x !== undefined))
      assert.ok(!onTrack(x, y), `${where}: display on the track at ${p.name}`)
    const before = plan.trams.map(() => NaN)
    // m/s between two places of a ride: buses may be faster than 50 km/h where the road allows it, or up to 80 between stops far apart if the map does not say
    const most = (d: LineData, from: number, to: number) => {
      const far = d.bus && d.stops.some((p, i) => i && p.s - d.stops[i - 1].s > 2000 && p.s > from && d.stops[i - 1].s < to)
      return Math.max(50, far ? 80 : 0, ...(d.fast ?? []).filter(([a, b]) => a <= to + 2 && b >= from - 2).map(f => f[2])) / 3.6 + .6
    }
    for (let t = 0; t < r.duration; t++) {
      const s = r.at(t).s
      plan.trams.forEach((o, i) => {
        const run = plan.runs[o.run], q = whereabouts(run, o.start, r.start + t, o.since)
        assert.ok(!(Math.abs(q - before[i]) > 14.4 && Math.abs(q - before[i]) > most(files[run.line].data, before[i], q)), `${where}: ${files[run.line].data.line} (${i}) jumps at ${t}`)
        before[i] = q
        assert.ok(Number.isNaN(q) || !touching(rails[run.line], q, rails[mine], s), `${where}: tram ${i} touches ours at ${t} s`)
      })
      lights.forEach((l, i) => { if (s + len / 2 > l.s + .1 && s - len / 2 < l.end - .1) assert.equal(lp.at(i, t).tram, 'go', `${where}: signal ${i} at ${t}`) })
    }
    lights.forEach((_, i) => {
      let old = lp.at(i, 0).cross
      for (let t = .5; t < r.duration; t += .5) {
        const p = lp.at(i, t)
        assert.ok(p.cross === 'red' || p.along === 'red', `${where}: both ways open at light ${i}, ${t} s`)
        if (p.cross !== old) assert.equal({ green: 'yellow', yellow: 'red', red: 'redyellow', redyellow: 'green' }[old], p.cross, `${where}: light ${i}, ${t} s`)
        old = p.cross
      }
    })
  }
  assert.ok(trams > 80 / PARTS && dropped <= trams * .03, `${dropped} of ${trams} left out`)
})
