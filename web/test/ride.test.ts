import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { dir, noData, notAll } from './built.ts'
import { Sharpness } from '../src/model/sharpness.ts'
import { nextAt, planPlatforms, renumber } from '../src/model/departures.ts'
import { linesNear, BUS_LENGTH, MINI_LENGTH, SOLO_LENGTH, follows, lengthOf, planTraffic, Rail, touching, whereabouts } from '../src/model/traffic.ts'
import { arrival, departure, destination, isHoliday, lastStop, munichNow, nightOf, sameStops, serves, tripOf, trips, tripsAround, withTrip } from '../src/model/timetable.ts'
import { gunzipSync } from 'node:zlib'
import { parseChunk } from '../src/model/format.ts'
import { streetViewUrl, toLatLon } from '../src/model/geo.ts'
import { lightAt, sunAt, windowsAt } from '../src/model/daylight.ts'
import { LightPlan, type CarState } from '../src/model/lights.ts'
import { dateOf, GREENS, seasonOf, SEASONS, treeLook, type Season } from '../src/model/seasons.ts'
import { COSTS } from '../src/model/walk.ts'
import { Ride, Track, type LineData } from '../src/model/ride.ts'
import { DRAWBAR, HITCH, MINI_BASE, NOSE, SOLO_BASE, Trail, WHEELBASE } from '../src/model/trail.ts'

/** 300 m straight, a 25 m radius right-angle bend, 300 m straight. */
function bend(gap: number): LineData {
  const path: number[] = []
  for (let x = 0; x < 300; x += 2.5) path.push(x, 0, 0)
  for (let a = 0; a < Math.PI / 2; a += .1) path.push(300 + 25 * Math.sin(a), 25 - 25 * Math.cos(a), 0)
  for (let y = 25; y <= 325; y += 2.5) path.push(325, y, 0)
  return { line: 'T', color: '#000', headsign: 'B', step: 2.5, path,
    stops: [{ name: 'A', s: 50, arr: 1000, dep: 1000 }, { name: 'B', s: 600, arr: 1000 + gap, dep: 1000 + gap }] }
}

function check(ride: Ride) {
  let p = ride.at(0)
  for (let t = .1; t <= ride.duration; t += .1) {
    const q = ride.at(t)
    assert.ok(q.s >= p.s - 1e-6, `rolls backwards at ${t}`)
    // only buses may be faster than 50 km/h, where the road allows it, or between stops far apart if the map does not say
    const k = p.stop, far = ride.data.bus && ride.data.stops[k].s - ride.data.stops[k - 1]?.s > 2000       // stop: the next one
    const most = Math.max(50.4, far ? 80 : 0, ...(ride.data.fast ?? []).filter(([a, b]) => a <= q.s + 2 && b >= p.s - 2).map(f => f[2]))
    assert.ok(Math.abs(q.s - p.s) <= most / 3.6 * .1 + 1e-6, `${ride.data.line} jumps at ${t}`)
    assert.ok(Math.abs(q.v - p.v) <= .1 * 1.2 + 1e-6, `jerks at ${t}: ${p.v} to ${q.v}`)
    p = q
  }
  ride.data.stops.forEach((s, i) => {
    const st = ride.at(ride.arrivals[i] + .5)
    assert.equal(st.stop, i)
    assert.ok(st.standing && Math.abs(st.s - s.s) < .01, `stands at ${s.name}`)
  })
}

test('arrives in time for the planned departure', () => {
  const r = new Ride(bend(120))
  check(r)
  assert.ok(Math.abs(r.departures[1] - r.departures[0] - 120) < 1)
})
test('drives as fast as allowed when the timetable is impossible', () => {
  const r = new Ride(bend(30))
  check(r)
  assert.ok(r.arrivals[1] - r.departures[0] > 40)
})
test('a late bus is faster where the road allows it, and only there', () => {
  const path: number[] = []
  for (let x = 0; x <= 1700; x += 2.5) path.push(x, 0, 0)
  const line = (gap: number) => ({ line: 'T', color: '#000', headsign: 'B', step: 2.5, path, bus: true, fast: [[400, 1200, 80]] as [number, number, number][],
    stops: [{ name: 'A', s: 50, arr: 1000, dep: 1000 }, { name: 'B', s: 1650, arr: 1000 + gap, dep: 1000 + gap }] })
  const top = (r: Ride, a: number, b: number) => { let v = 0; for (let t = 0; t < r.duration; t += .2) { const q = r.at(t); if (q.s >= a && q.s <= b) v = Math.max(v, q.v) } return v * 3.6 }
  const late = new Ride(line(60)), early = new Ride(line(200))
  check(late)
  check(early)
  assert.ok(top(late, 400, 1200) > 78 && top(late, 0, 399) < 50.5 && top(late, 1201, 1700) < 50.5)
  assert.ok(top(early, 0, 1700) < 50.5)
})

test('slows down in the bend', () => {
  const r = new Ride(bend(60))
  let v = 99
  for (let t = 0; t < r.duration; t += .1) { const q = r.at(t); if (q.s > 310 && q.s < 330) v = Math.min(v, q.v) }
  assert.ok(v > 3.5 && v < 6, `${v} m/s`)
})

test('the rear of a bus cuts the corner and comes back into line', () => {
  const track = new Track(bend(60).path), trail = new Trail(track)
  let cut = 0
  for (let s = 20; s < track.length - 20; s += 1) {
    const { front, middle, rear } = trail.axles(s, BUS_LENGTH), k = HITCH / WHEELBASE
    assert.ok(Math.abs(Math.hypot(front.x - middle.x, front.y - middle.y) - WHEELBASE) < .02)
    const joint = [middle.x - (front.x - middle.x) * k, middle.y - (front.y - middle.y) * k]
    assert.ok(Math.abs(Math.hypot(joint[0] - rear.x, joint[1] - rear.y) - DRAWBAR) < .02)
    const own = track.point(s + BUS_LENGTH / 2 - NOSE)
    assert.deepEqual([front.x, front.y], [own.x, own.y])
    cut = Math.max(cut, 25 - Math.hypot(rear.x - 300, rear.y - 25) * (rear.x > 300 && rear.y < 25 ? 1 : 99))
  }
  assert.ok(cut > .5 && cut < 2.5, `${cut} m`)
  const end = trail.axles(track.length - 40, BUS_LENGTH)
  assert.ok(Math.abs(end.rear.x - 325) < .05)
})

test('the shorter buses have their rear axle behind the front one and swing out less', () => {
  for (const [base, length, least] of [[SOLO_BASE, SOLO_LENGTH, .3], [MINI_BASE, MINI_LENGTH, .1]]) {
    const track = new Track(bend(60).path), trail = new Trail(track, base)
    let cut = 0
    for (let s = 20; s < track.length - 20; s += 1) {
      const { front, middle } = trail.axles(s, length)
      assert.ok(Math.abs(Math.hypot(front.x - middle.x, front.y - middle.y) - base) < .02)
      if (middle.x > 300 && middle.y < 25) cut = Math.max(cut, 25 - Math.hypot(middle.x - 300, middle.y - 25))
    }
    assert.ok(cut > least && cut < 1.2, `${cut} m`)
  }
})

test('map positions convert to latitude and longitude', () => {
  // reference values from PROJ
  for (const [e, n, lat, lon, north] of [[690000, 5334000, 48.1308697, 11.5536267, 1.9022], [693000, 5335500, 48.1434487, 11.5945842, 1.9331], [682500, 5334900, 48.1411543, 11.453309, 1.8277]]) {
    const p = toLatLon(e, n)
    assert.ok(Math.abs(p.lat - lat) < 2e-7 && Math.abs(p.lon - lon) < 2e-7 && Math.abs(p.north - north) < .001, JSON.stringify(p))
  }
  const q = new URL(streetViewUrl(690000, 5334000, -1, 0)).searchParams
  assert.equal(q.get('viewpoint'), '48.130870,11.553627')
  assert.equal(q.get('heading'), '-88')               // west on the grid
})

test('the start page knows the day and time in Munich', () => {
  const clock = (d: Date) => { const n = munichNow(d); return [n.day, n.time] }
  assert.deepEqual(clock(new Date('2027-02-02T07:30:00Z')), [1, 8.5 * 3600])
  assert.deepEqual(clock(new Date('2027-07-06T07:30:00Z')), [1, 9.5 * 3600])       // summer time
  assert.deepEqual(clock(new Date('2027-02-07T00:15:00Z')), [5, 25.25 * 3600])     // Sunday 1:15 is still Saturday night
  assert.deepEqual(clock(new Date('2027-02-06T03:20:00Z')), [4, 28 * 3600 + 1200])   // the last night trams
  assert.deepEqual(clock(new Date('2027-02-06T03:40:00Z')), [5, 4 * 3600 + 2400])
  assert.equal(nightOf(25 * 3600, 4), 'Nacht auf Samstag')
  assert.equal(nightOf(25 * 3600, 6), 'Nacht auf Montag')
  assert.equal(nightOf(23 * 3600, 6), '')
  assert.equal(munichNow(new Date('2026-12-25T12:00:00Z')).day, 7)
  const holidays = (y: number) => Array.from({ length: 365 }, (_, i) => new Date(Date.UTC(y, 0, i + 1))).filter(isHoliday).map(d => d.toISOString().slice(5, 10))
  assert.deepEqual(holidays(2027), ['01-01', '01-06', '03-26', '03-29', '05-01', '05-06', '05-17', '05-27', '08-15', '10-03', '11-01', '12-25', '12-26'])
})

test('trams of the night before and the next morning are known', () => {
  const h = 3600, table = { profiles: [[0, 0, 60, 60]], lists: [[[5 * h, 0], [25 * h, 0]], [[6 * h, 0], [26 * h, 0]]] as [number, number][][], days: [0, 0, 0, 0, 1, 0, 0, 1] }
  const hours = (day: number) => tripsAround(table, day).map(t => t.start / h)
  assert.deepEqual(hours(4), [1, 6, 26, 29, 49])      // Friday
  assert.deepEqual(hours(5), [2, 5, 25, 29, 49])      // Saturday, after the later night
  assert.deepEqual(hours(7), [1, 6, 26, 29, 49])
})

test('the sun rises and sets when it should', () => {
  // published times for Munich, within a few minutes: the upper edge of the sun is at the horizon at -0.83 degrees
  for (const [day, clock] of [['2026-12-21', 8 + 1 / 60], ['2026-12-21', 16 + 22 / 60], ['2027-06-21', 5 + 13 / 60], ['2027-06-21', 21 + 17 / 60]] as const)
    assert.ok(Math.abs(sunAt(new Date(day), clock * 3600).elevation + .83) < .7, `${day} ${clock}: ${sunAt(new Date(day), clock * 3600).elevation}`)
  const noon = sunAt(new Date('2027-06-21'), 13.25 * 3600)
  assert.ok(Math.abs(noon.elevation - 65.3) < .3 && Math.abs(noon.azimuth - 180) < 3)
  assert.ok(sunAt(new Date('2027-06-21'), 8 * 3600).azimuth < 100)
  for (let h = 0; h < 27; h += .1) {                  // light changes smoothly all day
    assert.ok(Math.abs(windowsAt(h * 3600) - windowsAt((h + .1) * 3600)) < .05)
    const e = -20 + h * 3, a = lightAt(e), b = lightAt(e + .1)
    assert.ok(Math.abs(a.ambient - b.ambient) < .1 && Math.abs(a.strength - b.strength) < .1 && Math.abs(a.low[0] - b.low[0]) < 5)
  }
})

test('seasons change the sun, the trees and the grass', () => {
  assert.deepEqual(['2026-12-26', '2027-02-10', '2027-04-20', '2027-07-01', '2027-10-15', '2027-11-30'].map(d => seasonOf(new Date(d))),
    ['winter', 'winter', 'spring', 'summer', 'autumn', 'winter'])
  const all = Object.keys(SEASONS) as Season[], dice = Array.from({ length: 1000 }, (_, i) => i / 1000)
  for (const s of all) {
    assert.equal(seasonOf(dateOf(s, 2027)), s)
    for (const c of Object.values(GREENS[s])) assert.match(c, /^#[0-9a-f]{6}$/)
    for (const d of [...dice, 1]) assert.match(treeLook(s, d).color ?? '#000000', /^#[0-9a-f]{6}$/)
  }
  // what grows on the fields looks different in every season, and one can walk there
  for (const crop of ['wheat', 'barley', 'maize', 'rape', 'clover', 'heath', 'orchard']) {
    assert.equal(new Set(all.map(s => GREENS[s][crop])).size, 4, crop)
    assert.ok(COSTS[crop] > COSTS.path, crop)
  }
  const up = (s: Season) => sunAt(dateOf(s, 2027), 19 * 3600).elevation > 0
  assert.deepEqual(all.map(up), [true, true, false, false])
  // evergreens are the same trees in all seasons, and the only green ones in winter
  const green = dice.filter(d => !treeLook('winter', d).bare)
  assert.ok(green.length > 50 && green.length < 200)
  for (const d of green) assert.equal(treeLook('autumn', d).color, treeLook('winter', d).color)
})

test('the resolution follows the speed of the computer', () => {
  // ms per frame = base + pixels * share^2; returns the values over time, one per second
  const drive = (q: Sharpness, seconds: number, cost: (share: number, t: number) => number) => {
    const seen: number[] = []
    let changes = 0
    for (let t = 0, next = 0; t < seconds * 1000;) {
      const ms = Math.max(16.7, cost(q.value, t))
      t += ms
      if (q.frame(ms)) changes++
      if (t >= next) { seen.push(q.value); next += 1000 }
    }
    return { seen, changes, last: q.value }
  }
  const pc = (base: number, pixels: number) => (v: number) => base + pixels * v * v
  // slow while loading, fast afterwards: nothing happens
  assert.equal(drive(new Sharpness(), 60, (v, t) => t < 4500 ? 60 : pc(5, 10)(v)).changes, 0)
  // a fast computer that was busy for a while gets its pixels back
  const busy = drive(new Sharpness(), 120, (v, t) => t > 10000 && t < 25000 ? 45 : pc(5, 10)(v))
  assert.ok(Math.min(...busy.seen) < 1 && busy.last === 1)
  // the measured laptop settles at 85 % and stays there
  const laptop = drive(new Sharpness(), 300, pc(15.7, 12.4))
  assert.ok(laptop.last === .85 && laptop.changes === 1, JSON.stringify(laptop))
  // a very slow one goes to the bottom and does not keep trying
  const old = drive(new Sharpness(), 600, pc(20, 60))
  assert.ok(old.last === .6 && old.changes === 3)
  // one where the next level is always too much: tries become rare
  const edge = drive(new Sharpness(), 1200, v => v > .7 ? 30 : 20)
  assert.ok(edge.changes < 20 && edge.seen.filter(v => v === .7).length > 1100, `${edge.changes} changes`)
})

test('built lines run to time and stay on the ground', { skip: noData }, () => {
  const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8'))
  for (const l of index.lines) {
    const r = new Ride(JSON.parse(readFileSync(new URL(l.file, dir), 'utf8')))
    check(r)
    const late = r.departures.map((d, i) => d + r.start - r.data.stops[i].dep)
    assert.ok(Math.max(...late) < (['N80', 'N81'].includes(l.line) ? 660 : ['704', '721', '725'].includes(l.line) ? 500 : l.bus && l.line.startsWith('N') || ['265', '266'].includes(l.line) ? 205 : l.bus ? 165 : 60), `${l.file}: late by ${late.map(Math.round)}`)
    for (let s = 5; s < r.length - 5; s += 5) {
      const slope = (r.point(s + 5).z - r.point(s - 5).z) / 10
      assert.ok(Math.abs(slope) < (['135', '271', '725'].includes(l.line) ? .11 : .095), `${l.file}: slope ${slope} at ${s}`)
    }
  }
})
test('a trip can serve a part of the route', () => {
  const data = { ...bend(120), headsign: 'D', turn: 640, stops: ['A', 'B', 'C', 'D'].map((name, i) => ({ name, s: 50 + 150 * i, arr: 0, dep: 0 })) }
  const line = { headsign: 'D', stops: ['A', 'B', 'C', 'D'] }
  const table = { profiles: [[0, 0, 60, 60, 120, 120, 180, 180], [0, 0, 60, 70], [0, 0, 60, 60, 120, 125]], first: [0, 1, 0], beyond: [0, 0, 'Z'], lists: [[[1000, 0], [1100, 1], [1200, 2]] as [number, number][]], days: [0, 0, 0, 0, 0, 0, 0, 0] }
  const [full, short, onward] = trips(table, 0)
  assert.deepEqual([full, short, onward].map(t => destination(line, t)), ['D', 'C', 'Z'])
  assert.deepEqual([0, 1, 2, 3].map(k => serves(short, k)), [false, true, true, false])
  assert.deepEqual([departure(short, 1), arrival(short, 2), departure(short, 2)], [1100, 1160, 1170])
  const ride = withTrip(data, short)
  assert.deepEqual(ride.stops.map(s => [s.name, s.s, s.arr]), [['B', 200, 1100], ['C', 350, 1160]])
  assert.equal(ride.turn, undefined)                    // only whole trips go round the loop
  assert.equal(withTrip(data, full).turn, 640)
  assert.ok(withTrip(data, onward).beyond)
  check(new Ride(ride))
  assert.deepEqual(tripOf({ ...table, first: undefined, beyond: undefined }, 0, 5), { start: 5, times: table.profiles[0], first: 0, beyond: undefined })
})
test('every departure of the week can be driven', { skip: notAll }, () => {
  const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8'))
  const usual = new Map<string, string[]>()              // the first ride of a direction has all stops, variants fewer
  const daily = new Map<string, number[]>()              // departures of a direction, with all variants and branches
  for (const l of index.lines) {
    const ride = l.file.replace(/b+\.json$/, '.json'), way = l.file.replace(/^line_(.+)_(\d).*/, '$1 direction $2'), all = usual.get(ride) ?? l.stops
    usual.set(ride, all)
    assert.deepEqual(sameStops(all, l.stops).filter(k => k >= 0), l.stops.map((_: string, k: number) => k), `${l.file}: not a part of the usual stops`)
    const data = JSON.parse(readFileSync(new URL(l.file, dir), 'utf8')), table = JSON.parse(readFileSync(new URL(l.times, dir), 'utf8'))
    assert.equal(table.days.length, 8)
    const seen = new Set<number[]>()
    for (let day = 0; day < 8; day++) {
      const list = trips(table, day)
      const night = l.line.startsWith('N'), sums = daily.get(way) ?? Array(8).fill(0)
      sums[day] += list.length
      daily.set(way, sums)
      if (night && (day === 4 || day === 5)) assert.ok(list.length > trips(table, 0).length, `${l.file}: more trams at the weekend`)
      for (const t of list) {
        assert.ok(night ? t.start > (l.regional ? 24 : 24.5) * 3600 && t.start < (l.regional ? 31.5 : 29.5) * 3600 : t.start > 4 * 3600 && t.start < 28 * 3600, `${l.file}: leaves at ${t.start / 3600} h`)
        assert.ok(t.first >= 0 && lastStop(t) < data.stops.length && t.times.length >= 4, `${l.file}: stops of a trip`)
        if (seen.has(t.times)) continue               // same running times, other hour
        seen.add(t.times)
        const r = new Ride(withTrip(data, t)), late = r.departures.map((d, i) => d + r.start - r.data.stops[i].dep)
        // the timetable is too tight for many buses: 1.9 km in 90 s on line 150, 560 m in 30 s on line 135, night buses with 30 s from stop to stop (N79), and 853 has 0 s for 274 m;
        // the first trips of 265 and 266 have a minute from stop to stop all the way;
        // N80 and N81 have 54 and 58 minutes for 29 km and over 50 stops, really they only stop on request
        assert.ok(Math.max(...late) < (['N80', 'N81'].includes(l.line) ? 660 : ['704', '721', '725'].includes(l.line) ? 500 : l.bus && night || ['265', '266'].includes(l.line) ? 205 : l.bus ? 165 : 90), `${l.file}: late by ${Math.max(...late)} s`)
      }
    }
  }
  // some only run from Monday to Friday, some not on Sundays, some night buses only in the nights to Saturday and Sunday
  const workdays = '133 149 150 151 167 186 189 264 269 295 725 853 855 856 X200'.split(' '), noSunday = '136 158 170 191 233 294 704 719 721 851 857 906 X204 X205 X206 X208 X36'.split(' '), weekend = 'N71 N75 N76 N77 N78 N79'.split(' ')
  const few: Record<string, number> = { 157: 5, 271: 4, 704: 4, 721: 3, X732: 5, 853: 4, 856: 4, N80: 0, N81: 0 }         // more trips than this on every day
  for (const [way, sums] of daily) {
    const line = way.split(' ')[0]
    if (line === '159' || line === 'O7') { assert.ok(sums[line === 'O7' ? 6 : 0] > 10, `${way}: trips per day ${sums}`); continue }      // 159 has one trip on Sundays, O7 runs on some Sundays
    const runs = sums.map((_, d) => weekend.includes(line) ? d === 4 || d === 5 : workdays.includes(line) ? d < 5 : noSunday.includes(line) ? d < 6 : true)
    sums.forEach((n, d) => assert.ok(runs[d] ? n > (few[line] ?? (line.startsWith('N') ? 2 : 10)) : n === 0, `${way}: trips per day ${sums}`))
  }
})
test('all chunk files are intact', { skip: noData }, () => {
  const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8'))
  const n = index.chunk / index.grid + 1
  for (const [cx, cy, size] of index.chunks) {
    const raw = readFileSync(new URL(`c_${cx}_${cy}.bin`, dir))
    assert.equal(raw.length, size)
    const b = gunzipSync(raw), c = parseChunk(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer)
    assert.equal(c.i16('terrain').length, n * n)
    const verts = c.i16('bpos').length / 3
    assert.ok(c.u32('bidx').every(i => i < verts))
    assert.equal(c.head.runs.reduce((a, x) => a + x, 0) * 3, c.i16('rail').length)
  }
})
test('every tram stays on the rails', { skip: noData }, () => {
  const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')), cells = new Map<string, number[][]>(), wrong: string[] = []
  for (const [cx, cy] of index.chunks) {
    const b = gunzipSync(readFileSync(new URL(`c_${cx}_${cy}.bin`, dir)))
    const c = parseChunk(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer), v = c.i16('rail')
    if (!v.length) continue
    const P = (i: number) => [v[3 * i] / index.q + cx * index.chunk, v[3 * i + 1] / index.q + cy * index.chunk]
    let at = 0
    for (const n of c.head.runs) {
      for (let i = at + 1; i < at + n; i++) {
        const [x0, y0] = P(i - 1), [x1, y1] = P(i), parts = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 4) || 1
        for (const key of new Set(Array.from({ length: parts + 1 }, (_, k) => `${Math.floor((x0 + (x1 - x0) * k / parts) / 10)}_${Math.floor((y0 + (y1 - y0) * k / parts) / 10)}`))) {
          if (!cells.has(key)) cells.set(key, [])
          cells.get(key)!.push([x0, y0, x1, y1])
        }
      }
      at += n
    }
  }
  for (const l of index.lines) {
    if (l.bus) continue
    const { path, step } = JSON.parse(readFileSync(new URL(l.file, dir), 'utf8')) as LineData
    let off = 0
    for (let i = 0; i < path.length; i += 3) {
      const x = path[i], y = path[i + 1], gx = Math.floor(x / 10), gy = Math.floor(y / 10)
      let near = 9
      for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (const [x0, y0, x1, y1] of cells.get(`${gx + a}_${gy + b}`) ?? []) {
        const dx = x1 - x0, dy = y1 - y0, k = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy || 1)))
        near = Math.min(near, Math.hypot(x - x0 - k * dx, y - y0 - k * dy))
      }
      if (near > 1) off += step
    }
    if (off > 10) wrong.push(`${l.file}: ${off} m`)
  }
  assert.deepEqual(wrong, [])
})
test('nothing stands in the way of the tram', { skip: noData }, () => {
  const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8'))
  // The path at 1 m and 3 m above the rails, as segments sorted into 25 m cells.
  type Seg = [number, number, number, number, number, number, string]
  const cells = new Map<string, Seg[]>()
  for (const l of index.lines) {
    const p: number[] = JSON.parse(readFileSync(new URL(l.file, dir), 'utf8')).path
    for (let i = 3; i < p.length; i += 3) for (const h of [1, 3]) {
      const key = `${Math.floor(p[i] / 25)}_${Math.floor(p[i + 1] / 25)}`
      if (!cells.has(key)) cells.set(key, [])
      cells.get(key)!.push([p[i - 3], p[i - 2], p[i - 1] + h, p[i], p[i + 1], p[i + 2] + h, `${l.file} ${Math.round(i / 3 * 2.5)} m`])
    }
  }
  const hits = new Set<string>()
  for (const [cx, cy] of index.chunks) {
    const b = gunzipSync(readFileSync(new URL(`c_${cx}_${cy}.bin`, dir)))
    const c = parseChunk(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer), v = c.i16('bpos'), t = c.u32('bidx')
    const P = (i: number) => [v[3 * i] / index.q + cx * index.chunk, v[3 * i + 1] / index.q + cy * index.chunk, v[3 * i + 2] / index.q + c.head.base]
    for (let k = 0; k < t.length; k += 3) {
      const A = P(t[k]), B = P(t[k + 1]), C = P(t[k + 2])
      const lo = [0, 1].map(d => Math.floor((Math.min(A[d], B[d], C[d]) - 3) / 25)), hi = [0, 1].map(d => Math.floor((Math.max(A[d], B[d], C[d]) + 3) / 25))
      for (let gx = lo[0]; gx <= hi[0]; gx++) for (let gy = lo[1]; gy <= hi[1]; gy++)
        for (const s of cells.get(`${gx}_${gy}`) ?? []) if (crosses(s, A, B, C)) hits.add(s[6])
    }
  }
  assert.deepEqual([...hits].slice(0, 20), [])
})
test('colours of buildings are in the list, and some buildings have one', { skip: noData }, () => {
  const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')), { colours } = index
  assert.ok(colours.length > 20 && colours.length < 256 && colours.every((c: string) => /^#[0-9a-f]{6}$/.test(c)))
  let known = 0, all = 0, highest = 0
  for (const [cx, cy] of index.chunks) {
    const b = gunzipSync(readFileSync(new URL(`c_${cx}_${cy}.bin`, dir)))
    const c = parseChunk(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer)
    if (!('battr' in c.head.sections)) continue
    const a = c.u8('battr')
    for (let i = 3; i < a.length; i += 4) { all++; if (a[i]) known++; if (a[i] > highest) highest = a[i] }
  }
  assert.ok(highest <= colours.length)
  assert.ok(known > .02 * all && known < .6 * all, `${known} of ${all}`)
})
test('hedges, fences and walls leave the lanes free', { skip: noData }, () => {
  const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')), cells = new Map<string, number[][]>(), wrong: string[] = []
  for (const l of index.lines) {
    const p: number[] = JSON.parse(readFileSync(new URL(l.file, dir), 'utf8')).path
    for (let i = 0; i < p.length; i += 3) {
      const key = `${Math.floor(p[i] / 10)}_${Math.floor(p[i + 1] / 10)}`
      if (!cells.has(key)) cells.set(key, [])
      cells.get(key)!.push([p[i], p[i + 1]])
    }
  }
  let count = 0
  for (const [cx, cy] of index.chunks) {
    const b = gunzipSync(readFileSync(new URL(`c_${cx}_${cy}.bin`, dir)))
    const c = parseChunk(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer), runs = c.head.barriers
    if (!runs) continue
    const v = c.i16('barriers'), P = (i: number) => [v[3 * i] / index.q + cx * index.chunk, v[3 * i + 1] / index.q + cy * index.chunk]
    let at = 0
    for (let r = 0; r < runs.length; r += 4) {
      for (let i = at + 1; i < at + runs[r]; i++) {
        const [ax, ay] = P(i - 1), [bx, by] = P(i), dx = bx - ax, dy = by - ay, n = dx * dx + dy * dy || 1, x = Math.floor((ax + bx) / 20), y = Math.floor((ay + by) / 20), room = 1.4 + runs[r + 3] / 200
        count++
        for (let gx = x - 1; gx <= x + 1; gx++) for (let gy = y - 1; gy <= y + 1; gy++) for (const [px, py] of cells.get(`${gx}_${gy}`) ?? []) {
          const k = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / n))
          if (Math.hypot(px - ax - k * dx, py - ay - k * dy) < room) wrong.push(`kind ${runs[r + 1]} at ${Math.round(px)} ${Math.round(py)}`)
        }
      }
      at += runs[r]
    }
    assert.equal(3 * at, v.length)
  }
  assert.ok(count > 100)
  assert.deepEqual([wrong.length, ...wrong.slice(0, 20)], [0])
})
test('lamps, shelters and other things stand beside the lanes, and lamps along a ride above it', { skip: noData }, () => {
  const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')), cells = new Map<string, number[][]>(), wrong: string[] = []
  for (const l of index.lines) {
    const { path: p, lamps = [] }: { path: number[]; lamps?: number[] } = JSON.parse(readFileSync(new URL(l.file, dir), 'utf8'))
    for (let i = 3; i < p.length; i += 3) {
      const key = `${Math.floor(p[i] / 25)}_${Math.floor(p[i + 1] / 25)}`
      if (!cells.has(key)) cells.set(key, [])
      cells.get(key)!.push([p[i - 3], p[i - 2], p[i], p[i + 1], p[i + 2]])
    }
    for (let i = 0; i < lamps.length; i += 4) {
      const [s, x, y, z] = lamps.slice(i, i + 4), k = 3 * Math.round(s / 2.5), above = z - p[k + 2]
      if (i && s < lamps[i - 4] || Math.hypot(x - p[k], y - p[k + 1]) > 18 || above < 1 || above > 18) wrong.push(`${l.file}: lamp at ${s} m`)
    }
  }
  let count = 0
  for (const [cx, cy] of index.chunks) {
    const b = gunzipSync(readFileSync(new URL(`c_${cx}_${cy}.bin`, dir)))
    const c = parseChunk(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer)
    const t = c.i16('things'), all = Array.from({ length: t.length / 7 }, (_, i) => [t[7 * i] / index.q, t[7 * i + 1] / index.q, t[7 * i + 2] / index.q, ...t.subarray(7 * i + 3, 7 * i + 7)])
    // memorials and fountains as if they were shelters: the length lies across their direction
    for (const [x, y, z, , deg, long, wide] of c.head.landmarks ?? []) all.push([x, y, z, 2, deg, long * 10, wide * 10])
    for (const [lx, ly, lz, kind, deg, a, w] of all) {
      const x = lx + cx * index.chunk, y = ly + cy * index.chunk, z = lz + c.head.base
      count++
      if (kind === 1 || kind === 8) continue            // hangs high above
      const r = deg * Math.PI / 180, stairs = kind >= 9 && kind <= 11, along = kind === 7 || stairs ? a / 20 : 0, across = stairs ? w / 20 : kind === 2 || kind === 3 ? a / 20 : 0, deep = kind === 2 ? w / 20 : 0
      const corners = [[along + deep, across], [along + deep, -across], [-along - deep, across], [-along - deep, -across]]
        .map(([u, v]) => [x + u * Math.cos(r) - v * Math.sin(r), y + u * Math.sin(r) + v * Math.cos(r)])
      const near = [-1, 0, 1].flatMap(gx => [-1, 0, 1].flatMap(gy => cells.get(`${Math.floor(x / 25) + gx}_${Math.floor(y / 25) + gy}`) ?? []))
      for (const [px, py, qx, qy, h] of near) {
        if (Math.abs(h - z) > 3) continue
        const dx = qx - px, dy = qy - py, n = dx * dx + dy * dy || 1
        if (corners.some(([X, Y]) => { const k = Math.min(1, Math.max(0, ((X - px) * dx + (Y - py) * dy) / n)); return Math.hypot(X - px - k * dx, Y - py - k * dy) < 1.5 })) {
          wrong.push(`kind ${kind} at ${Math.round(x)} ${Math.round(y)}`)
          break
        }
      }
    }
  }
  assert.ok(count > 100)
  assert.deepEqual([wrong.length, ...wrong.slice(0, 20)], [0])
})
test('every corner of a building belongs to a record of storeys', { skip: noData }, () => {
  const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')), wrong: string[] = []
  let windows = 0
  for (const [cx, cy] of index.chunks) {
    const b = gunzipSync(readFileSync(new URL(`c_${cx}_${cy}.bin`, dir)))
    const c = parseChunk(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer), f = c.i16('bfloor')
    let corners = 0
    for (let i = 0; i < f.length; i += 4) {
      corners += f[i]
      if (f[i + 3]) windows++
      if (f[i] < 1 || f[i + 2] < 150 || f[i + 2] > 700 || f[i + 3] < 0 || f[i + 3] > 70) wrong.push(`${cx} ${cy}: ${f.subarray(i, i + 4)}`)
    }
    if (3 * corners !== c.i16('bpos').length) wrong.push(`${cx} ${cy}: ${corners} corners`)
  }
  assert.ok(windows > 100)
  assert.deepEqual([wrong.length, ...wrong.slice(0, 20)], [0])
})
test('trams drive through the turning loops to the next departure', { skip: notAll }, () => {
  const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8'))
  const files = index.lines.map((l: { file: string }) => ({ data: JSON.parse(readFileSync(new URL(l.file, dir), 'utf8')) }))
  const without: string[] = []
  files.forEach(({ data }: { data: LineData }, i: number) => {
    if (data.bus) return                              // buses do not turn round yet
    const last = data.stops[data.stops.length - 1], r = new Ride(data), end = r.at(r.duration)
    if (data.turn) {
      assert.ok(data.turn > last.s && data.turn - last.s < 700, `${index.lines[i].file}: loop of ${data.turn - last.s} m`)
      assert.ok(end.done && end.turning && Math.abs(end.s - data.turn) < .01)
      assert.ok(r.at(r.departures[data.stops.length - 1] + 1).v > 0, 'leaves the last stop')
    }
    if (follows(files, i) < 0) without.push(`${data.line} ${data.stops[0].name}`)
  })
  assert.deepEqual(without, ['20 Hochschule München', '25 Großhesseloher Brücke'])       // the first arrives on the other track, no ride ends at the second
})
test('traffic lights always let the tram pass and never jump', { skip: noData }, () => {
  const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8'))
  const next: Record<CarState, CarState[]> = { green: ['yellow'], yellow: ['red'], red: ['redyellow'], redyellow: ['green', 'yellow'] }
  for (const l of index.lines) for (const early of [false, true]) {
    const data = JSON.parse(readFileSync(new URL(l.file, dir), 'utf8')), table = JSON.parse(readFileSync(new URL(l.times, dir), 'utf8'))
    const r = new Ride(early ? withTrip(data, table.days.map((_: number, day: number) => trips(table, (day + 4) % 8)[0]).find(Boolean)) : data), LEN = lengthOf(data), lights = r.data.lights!, plan = new LightPlan(lights, r, LEN)
    assert.ok(lights.length > (r.length < 3000 ? 0 : l.line === '233' ? 1 : ['724', '855'].includes(l.line) ? 2 : ['906', '967'].includes(l.line) ? 1 : 3), l.file)        // 233 mostly takes the Föhringer Ring, 855 stays in Puchheim, 724 in Dachau, 906 in the woods, 967 in Krailling
    lights.forEach((x, i) => { if (i) assert.ok(x.s > lights[i - 1].s, `${l.file}: signals out of order`) })
    // a waiting tram has its signal ahead of it
    for (const x of lights) for (const s of r.data.stops) assert.ok(Math.abs(s.s + LEN / 2 - x.s) > 1, `${l.file}: signal at the front of the tram, ${s.name}`)
    let old: ReturnType<LightPlan['at']>[] = []
    for (let t = 0; t < r.duration; t += .5) {
      const s = r.at(t).s, now = lights.map((_, i) => plan.at(i, t))
      now.forEach((p, i) => {
        const x = lights[i], where = `${l.file}, signal at ${x.s} m, ${t} s`
        if (s + LEN / 2 > x.s + .1 && s - LEN / 2 < x.end - .1) assert.equal(p.tram, 'go', where)
        if (p.tram === 'go') assert.equal(p.cross, 'red', where)
        assert.ok(p.cross === 'red' || p.along === 'red', `${where}: both ways open`)
        for (const k of ['cross', 'along'] as const) if (old[i] && old[i][k] !== p[k]) assert.ok(next[old[i][k]].includes(p[k]), `${where}: ${old[i][k]} to ${p[k]}`)
      })
      old = now
    }
  }
})
test('planning with only the lines near the ride changes nothing', { skip: notAll }, () => {
  const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')), read = (f: string) => JSON.parse(readFileSync(new URL(f, dir), 'utf8'))
  const files = index.lines.map((l: { file: string; times: string }) => ({ data: read(l.file), table: read(l.times) }))
  const at = (line: string, k: number) => index.lines.findIndex((l: { line: string }) => l.line === line) + k
  for (const [mine, hour, day, waits] of [[at('19', 0), 17, 0], [at('100', 1), 8, 4], [at('172', 0), 12, 0], [at('N81', 0), 27, 5], [at('X80', 1), 16, 2], [at('185', 0), 8, 0, 1]]) {
    const list = trips(files[mine].table, day), trip = list.reduce((a, b) => Math.abs(b.start - hour * 3600) < Math.abs(a.start - hour * 3600) ? b : a)
    const r = new Ride(withTrip(files[mine].data, trip)), p = r.point(r.data.stops[0].s), stand = waits ? { x: p.x + 300, y: p.y + 200, until: 400 } : undefined
    const near = linesNear(index.lines, index.cell, mine, stand), some = near.map(i => files[i]), me = near.indexOf(mine)
    assert.ok(me >= 0 && near.length < files.length * .8, `${index.lines[mine].file}: ${near.length} lines`)
    const full = planTraffic(files, mine, r, day, stand), part = planTraffic(some, me, r, day, stand)
    const signs = planPlatforms(files, mine, r, day, full), fewer = planPlatforms(some, me, r, day, part)
    renumber(near, part, fewer)
    // the runs of lines far away are missing, so runs are compared where trams use them
    const plain = (t: typeof full) => ({ ...t, runs: 0, punctual: 0, trams: t.trams.map(o => ({ ...o, run: t.runs[o.run] })) })
    assert.deepEqual(plain(part), plain(full), index.lines[mine].file)
    assert.deepEqual(fewer, signs, index.lines[mine].file)
  }
})
test('street name signs, shop names and house numbers stand clear of the tram', { skip: notAll }, () => {
  const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')), glyphs = JSON.parse(readFileSync(new URL('../src/scene/signfont.json', import.meta.url), 'utf8')).glyphs
  const cells = new Map<string, number[]>()           // path points in 10 m cells
  for (const l of index.lines) {
    const p: number[] = JSON.parse(readFileSync(new URL(l.file, dir), 'utf8')).path
    for (let i = 0; i < p.length; i += 3) {
      const key = `${Math.floor(p[i] / 10)}_${Math.floor(p[i + 1] / 10)}`
      cells.set(key, [...cells.get(key) ?? [], p[i], p[i + 1]])
    }
  }
  let n = 0, boards = 0, plates = 0
  for (const [cx, cy] of index.chunks) {
    const b = gunzipSync(readFileSync(new URL(`c_${cx}_${cy}.bin`, dir)))
    const { head } = parseChunk(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer)
    for (const [sx, sy, , , width, name] of head.shops ?? []) {
      const x = cx * index.chunk + sx, y = cy * index.chunk + sy
      boards++
      assert.ok(width > .5 && width <= 10 && [...name].every(ch => ch in glyphs), name)
      const p = cells.get(`${Math.floor(x / 10)}_${Math.floor(y / 10)}`) ?? []
      for (let k = 0; k < p.length; k += 2) assert.ok(Math.hypot(p[k] - x, p[k + 1] - y) > 1.7, `${name} is on the track`)
    }
    for (const [sx, sy, sz, , number] of head.numbers ?? []) {
      const x = cx * index.chunk + sx, y = cy * index.chunk + sy
      plates++
      assert.ok(/\d/.test(number) && number.length <= 7 && [...number].every(ch => ch in glyphs) && sz > 1, `number ${number}`)
      const p = cells.get(`${Math.floor(x / 10)}_${Math.floor(y / 10)}`) ?? []
      for (let k = 0; k < p.length; k += 2) assert.ok(Math.hypot(p[k] - x, p[k + 1] - y) > 1.5, `number ${number} is on the track`)
    }
    for (const [sx, sy, , plates] of head.signs ?? []) {
      const x = cx * index.chunk + sx, y = cy * index.chunk + sy
      n++
      for (const [name] of plates) for (const ch of name) assert.ok(ch in glyphs, `no letter "${ch}" for ${name}`)
      for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) {
        const p = cells.get(`${Math.floor(x / 10) + i}_${Math.floor(y / 10) + j}`) ?? []
        for (let k = 0; k < p.length; k += 2) assert.ok(Math.hypot(p[k] - x, p[k + 1] - y) > 2, `${plates[0][0]} is on the track`)
      }
    }
  }
  assert.ok(n > 100, `only ${n} signs`)
  assert.ok(boards > 1000, `only ${boards} shop names`)
  assert.ok(plates > 50000, `only ${plates} house numbers`)
})
/** Does the segment pass through the triangle? (Möller-Trumbore) */
function crosses(s: ArrayLike<any>, A: number[], B: number[], C: number[]): boolean {
  const sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
  const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const o = [s[0], s[1], s[2]], d = [s[3] - s[0], s[4] - s[1], s[5] - s[2]], e = sub(B, A), f = sub(C, A), h = cross(d, f), a = dot(e, h)
  if (Math.abs(a) < 1e-9) return false
  const q = sub(o, A), u = dot(q, h) / a, r = cross(q, e), w = dot(d, r) / a, m = dot(f, r) / a
  return u >= 0 && w >= 0 && u + w <= 1 && m >= 0 && m <= 1
}
