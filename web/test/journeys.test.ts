import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { Index } from '../src/format.ts'
import { Network, stopNamed, walkTime, type Journey } from '../src/journeys.ts'
import { Ride, Track } from '../src/ride.ts'
import { arrival, departure, serves, trips, withTrip, type Timetable } from '../src/timetable.ts'
import { planTraffic, Rail, touching, whereabouts, type LineFiles } from '../src/traffic.ts'

type Line = Index['lines'][number]
const line = (name: string, stops: [string, number, number][]): Line => ({ line: name, color: '#000000', headsign: stops.at(-1)![0], file: '', times: '',
  from: '', to: '', minutes: 0, stops: stops.map(s => s[0]), at: stops.map(s => [s[1], s[2]]) })
/** Runs every `gap` seconds from `first`, 120 s from stop to stop. */
const table = (stops: number, first: number, gap: number, runs: number): Timetable => ({
  profiles: [Array.from({ length: stops }, (_, i) => [i * 120, i * 120]).flat()], lists: [Array.from({ length: runs }, (_, i) => [first + i * gap, 0])], days: Array(8).fill(0) })

test('finds the change, with time for the walk', () => {
  const lines = [line('1', [['A', 0, 0], ['B', 1000, 0], ['C', 2000, 0]]), line('2', [['B', 1000, 120], ['D', 1000, 1000]])]
  const net = new Network(lines, [table(3, 36000, 600, 3), table(2, 36060, 60, 60)])
  const [j] = net.find('A', 'D', 0, 35900)
  assert.deepEqual(j.legs.map(l => [l.line, l.from, l.to, l.walk]), [[0, 0, 1, 0], [1, 0, 1, 156]])
  assert.equal(departure(j.legs[1].trip, 0), 36360)            // 36120 + 60 to change + 130 on foot, then the next one
  assert.equal(j.arrive, 36480)
  assert.deepEqual(net.find('D', 'A', 0, 35900), [])
  assert.deepEqual(net.find('A', 'D', 0, 90000), [])
})
test('a shorter trip does not hide the one that goes further', () => {
  const t: Timetable = { profiles: [[0, 0, 120, 120, 240, 240], [0, 0, 120, 120], [0, 0, 120, 120]], first: [0, 0, 1], beyond: [0, 0, 0], lists: [[[36000, 1], [36300, 0], [36360, 2]]], days: Array(8).fill(0) }
  const net = new Network([line('1', [['A', 0, 0], ['B', 1000, 0], ['C', 2000, 0]])], [t])
  assert.deepEqual(net.find('A', 'C', 0, 35900).map(j => [j.leave, j.arrive]), [[36300, 36540]])
  assert.deepEqual(net.find('A', 'B', 0, 35900).map(j => j.leave), [36000, 36300])
  assert.deepEqual(net.find('B', 'C', 0, 35900).map(j => j.legs[0].trip.first), [1, 0])     // the short one passes B first
})
test('understands what is typed for a stop', () => {
  const names = ['Am Münchner Tor', 'Fürstenrieder Straße', 'Max-Weber-Platz', 'Münchner Freiheit', 'Pasing', 'Rathaus Pasing']
  for (const [typed, name] of [['pasing', 'Pasing'], ['max weber', 'Max-Weber-Platz'], ['Muenchner', 'Münchner Freiheit'], ['fürstenrieder str.', 'Fürstenrieder Straße'], ['tor', 'Am Münchner Tor'], ['Hamburg', undefined], [' ', undefined]] as const)
    assert.equal(stopNamed(names, typed), name)
})

const dir = new URL('../public/data/', import.meta.url), skip = !existsSync(new URL('index.json', dir))
const read = <T>(f: string): T => JSON.parse(readFileSync(new URL(f, dir), 'utf8'))
const real = () => {
  const { lines } = read<Index>('index.json')
  return { lines, tables: lines.map(l => read<Timetable>(l.times)) }
}
const HOUR = 3600
const ASKED: [string, string, number, number][] = [['Pasing', 'Ostbahnhof', 0, 8], ['Moosach', 'Klinikum Harlaching', 0, 17], ['Hasenbergl', 'Grünwald, Parkplatz', 1, 9],
  ['Marienplatz', 'Neuperlach Zentrum', 6, 20], ['Karlsplatz (Stachus)', 'Pasing', 4, 25], ['Max-Weber-Platz', 'Nordbad', 5, 12], ['Freiham', 'Arabellapark', 7, 14]]

test('connections in the real network are possible and as early as can be', { skip }, () => {
  const { lines, tables } = real(), net = new Network(lines, tables)
  for (const [from, to, day, hour] of ASKED) {
    const found = net.find(from, to, day, hour * HOUR), what = `${from} to ${to}`
    assert.ok(found.length, `${what}: nothing found`)
    for (const j of found) {
      assert.ok(j.leave >= hour * HOUR - 1e-6 && j.arrive > j.leave && j.legs.length <= 4, what)
      let name = from, ready = j.leave, spot: [number, number] | null = null
      j.legs.forEach((l, i) => {
        const stops = lines[l.line].stops, at = lines[l.line].at[l.from]
        assert.ok(l.from < l.to && trips(tables[l.line], day).some(t => t.start === l.trip.start), `${what}: ride ${i}`)
        if (!l.walk && !spot) assert.equal(stops[l.from], name)
        if (spot) assert.ok(Math.hypot(at[0] - spot[0], at[1] - spot[1]) <= Math.max(5, l.walk), `${what}: walk ${i} is too short`)
        assert.ok(departure(l.trip, l.from) >= ready + walkTime(l.walk) + (i ? 60 : 0) - 1e-6, `${what}: change ${i} is missed`)
        name = stops[l.to]; ready = arrival(l.trip, l.to); spot = lines[l.line].at[l.to]
      })
      if (!j.walk) assert.equal(name, to)
    }
    assert.ok(Math.abs(Math.min(...found.map(j => j.arrive)) - plainly(lines, tables, from, to, day, hour * HOUR)) <= 3 * 180, what)
  }
})
/** Earliest arrival with up to four vehicles, by trying every trip in every round. */
function plainly(lines: Line[], tables: Timetable[], from: string, to: string, day: number, time: number): number {
  const spots = lines.flatMap((l, line) => l.stops.map((name, stop) => ({ line, stop, name, x: l.at[stop][0], y: l.at[stop][1] })))
  const base = lines.map((_, i) => lines.slice(0, i).reduce((sum, l) => sum + l.stops.length, 0))
  const foot = (a: typeof spots[0], b: typeof spots[0]) => { const d = Math.hypot(a.x - b.x, a.y - b.y); return d < 5 && a.name === b.name ? 0 : d < (a.name === b.name ? 450 : 300) ? walkTime(Math.round(d * 1.3)) : Infinity }
  let ready = spots.map(s => s.name === from ? time : Math.min(...spots.filter(o => o.name === from).map(o => time + foot(o, s)))), best = Infinity
  for (let round = 0; round < 4; round++) {
    const reached = spots.map(() => Infinity)
    lines.forEach((l, line) => {
      for (const t of trips(tables[line], day)) {
        let on = false
        l.stops.forEach((_, stop) => {
          const k = base[line] + stop
          if (!serves(t, stop)) return
          if (on) reached[k] = Math.min(reached[k], arrival(t, stop))
          if (departure(t, stop) >= ready[k] + (round ? 60 : 0)) on = true
        })
      }
    })
    ready = spots.map(s => Math.min(...spots.map((o, i) => reached[i] === Infinity ? Infinity : reached[i] + foot(o, s))))
    best = Math.min(best, ...ready.filter((_, i) => spots[i].name === to))
  }
  return best
}

test('the passenger is on the platform before the next vehicle leaves', { skip }, () => {
  const { lines, tables } = real(), net = new Network(lines, tables), data = new Map<number, LineFiles['data']>()
  const ride = (l: Journey['legs'][number]) => {
    if (!data.has(l.line)) data.set(l.line, read(lines[l.line].file))
    return new Ride(withTrip(data.get(l.line)!, l.trip))
  }
  let changes = 0
  for (const [from, to, day, hour] of ASKED) for (const j of net.find(from, to, day, hour * HOUR)) for (let i = 1; i < j.legs.length; i++) {
    const [a, b] = [ride(j.legs[i - 1]), ride(j.legs[i])]
    const there = a.start + a.arrivals[j.legs[i - 1].to - j.legs[i - 1].trip.first] + 6 + walkTime(j.legs[i].walk), leaves = b.start + b.departures[j.legs[i].from - j.legs[i].trip.first]
    assert.ok(there < leaves, `${from} to ${to}, change ${i}: ${Math.round(there - leaves)} s late`)
    changes++
  }
  assert.ok(changes > 20)
})

test('traffic is also planned around a waiting passenger', { skip }, () => {
  const { lines, tables } = real(), files = lines.map((l, i) => ({ data: read<LineFiles['data']>(l.file), table: tables[i] }))
  const mine = lines.findIndex(l => l.line === '27'), stop = lines[mine].stops.indexOf('Karlsplatz (Stachus)'), [x, y] = lines[mine].at[stop]
  const trip = trips(tables[mine], 0).find(t => departure(t, stop) > 12 * HOUR)!, ride = new Ride(withTrip(files[mine].data, trip)), until = ride.arrivals[stop - trip.first] + 3
  const rails = files.map(f => new Rail(new Track(f.data.path), f.data.bus))
  const seen = (stand?: { x: number; y: number; until: number }) => {
    const { trams, runs } = planTraffic(files, mine, ride, 0, stand)
    let near = 0
    for (let t = 0; t < until; t += 5) for (const o of trams) {
      const run = runs[o.run], s = whereabouts(run, o.start, ride.start + t, o.since)
      if (Number.isNaN(s)) continue
      const r = rails[run.line], i = r.index(s)
      if (Math.hypot(r.x[i] - x, r.y[i] - y) < 100) near++
      assert.ok(!touching(r, s, rails[mine], ride.at(t).s), `touched by ${lines[run.line].line} at ${t}`)
    }
    return near
  }
  const [without, with_] = [seen(), seen({ x, y, until })]
  assert.ok(with_ > without * 1.2, `${with_} sightings, ${without} without the platform`)
})
