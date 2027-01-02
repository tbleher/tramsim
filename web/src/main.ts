import * as THREE from 'three'
import { Atmosphere } from './scene/atmosphere.ts'
import { Displays } from './scene/displays.ts'
import type { Index } from './model/format.ts'
import { streetViewUrl, toLatLon } from './model/geo.ts'
import { findTrip, fromHash, nameTrip, toHash, type Moment } from './model/report.ts'
import { Ride, Track, type LineData, type State } from './model/ride.ts'
import { TrafficLights } from './scene/lightposts.ts'
import { Indicators, lit, SOON } from './model/indicators.ts'
import { Bends, between, cues, levels, type Timed } from './model/sounds.ts'
import { announcement, clip } from './model/announcements.ts'
import { Sound, type Heard } from './scene/sound.ts'
import { pixels } from './scene/wires.ts'
import { OtherTrams } from './scene/others.ts'
import { dateOf, seasonOf, SEASONS, type Season } from './model/seasons.ts'
import { Sharpness } from './model/sharpness.ts'
import { disposeSigns, makeSigns } from './scene/signs.ts'
import { Bus } from './vehicles/bus.ts'
import { Avenio } from './vehicles/avenio.ts'
import { Tram, type Vehicle } from './vehicles/tram.ts'
import { walkTime, type Journey, type Leg } from './model/journeys.ts'
import { findLines, groupOf, GROUPS, type Group } from './model/linegroups.ts'
import { offerInstall, watchVersion } from './ui/app.ts'
import { metres, Planner } from './ui/planner.ts'
import { copyOf, openReport, reporting } from './ui/report.ts'
import { BEHIND_TRAM, findWay, turned, WALL, walkSeconds, Way } from './model/walk.ts'
import { bearing, eyeFromText, eyeToText, FAST, fly, KEYS, places, SPEEDS, type Eye } from './model/freecam.ts'
import type { FreePanel } from './ui/free.ts'
import { APPROACH, before, nextArrival } from './model/jump.ts'
import { Minimap, type Part } from './ui/minimap.ts'
import { RouteMap } from './ui/routemap.ts'
import { lengthOf, sizeOf } from './model/traffic.ts'
import { DAYS, departure, destination, lastStop, munichNow, nightOf, sameStops, serves, trips, withTrip, type Timetable, type Trip } from './model/timetable.ts'
import { waitingSpot } from './model/waiting.ts'
import { AHEAD, World } from './scene/world.ts'

type View = 'cab' | 'seat' | 'outside'
const DATA: string = import.meta.env.VITE_DATA ?? 'data/'        // each published version has a folder of its own, see tools/deploy_web.sh
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const params = new URLSearchParams(location.hash.slice(1))    // #line=0&t=120&view=seat starts a ride directly

// phones show the credits in one line; a tap opens and closes them, one anywhere else closes them
const sources = $('sources'), showCredits = (on: boolean) => sources.setAttribute('aria-expanded', String(on))
sources.onclick = () => showCredits(sources.getAttribute('aria-expanded') !== 'true')
addEventListener('pointerdown', e => { if (!$('credits').contains(e.target as Node)) showCredits(false) }, true)

offerInstall($('install'))
$('fresh').querySelector('button')!.onclick = () => location.reload()
watchVersion(() => {                                          // loading it would end the ride, so the button is only on the start page
  $('fresh').hidden = false
  $('news').hidden = false
  setTimeout(() => { $('news').hidden = true }, 8000)
})

// ---------------------------------------------------------------- scene
const canvas = $<HTMLCanvasElement>('view')
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFShadowMap
renderer.shadowMap.autoUpdate = false                  // every other frame is enough, see frame()
const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(62, 1, .15, 1500)

const tram = new Tram()
tram.root.visible = false
scene.add(tram.root)
let modern = false, avenio: Avenio | undefined         // which tram the passenger wants; the modern one is built when it is first needed
const buses: Record<string, Bus> = {}
let vehicle: Vehicle = tram        // a bus is built for the first ride with one
// #date=2027-06-21 takes the place of today for sun and trees; the start page offers the seasons.
const today = munichNow(), asked = new Date(params.get('date') ?? NaN), natural = isNaN(asked.getTime()) ? today.date : asked
let season = seasonOf(natural), date = natural                  // date: that of sun and trees
const air = new Atmosphere(scene, tram, natural)
let fixed = Number(params.get('light')) || 0           // #light=17.5 keeps the light of 17:30, for pictures
air.setTime(today.time)
scene.add(air.root)

// ---------------------------------------------------------------- state
let index: Index, world: World, others: OtherTrams, displays: Displays, map: Minimap, routeMap: RouteMap
let boarded = 0                       // when, for the wait below
let ride: Ride | null = null, signs: THREE.Group | null = null
let lights: TrafficLights | null = null
let indicators: Indicators | null = null, beat = 0           // beat: seconds, not faster with the ride
let bends: Bends | null = null, planned: Timed[] = [], heard = 0          // for the sounds; heard: until when their moments have been played
let t = 0, rate = 1, paused = false, waiting = true, view: View = 'cab'
let yaw = 0, pitch = 0, zoom = 15
// A connection with changes: the leg on which the passenger is, and the platform while waiting for its vehicle.
let tour: { journey: Journey; day: number; leg: number } | null = null
type Platform = { eye: THREE.Vector3; heading: number; stop: number; usual: { x: number; y: number } }     // usual: the same whatever is loaded, for the traffic
let platform: Platform | null = null, stood: Platform | null = null      // stood: the platform where this ride began
let first = 0                         // the earliest moment of this ride to go back to
let taken: Pick<Moment, 'file' | 'day' | 'trip' | 'stand'> | null = null        // what was boarded, for error reports
// On foot to the next platform; meanwhile the ride before goes on without the passenger.
let walk: { way: Way; t0: number; go: number; t1: number; to: Platform; y: number } | null = null
// The free camera, a tool for debugging, only if the address has #frei; the ride goes on without it.
const freeing = params.has('frei')
let free: Eye | null = null, panel: FreePanel | null = null, speed = 15, told = 0
const held = new Set<string>()        // keys
const DOORS = 3, ALIGHT = 6           // s after the arrival until the passenger is on, or off

/** Beside the doors at the front, or where hedges and shelters leave room; looking to where the vehicle comes from. */
function platformAt(r: Ride, stop: number): Platform {
  const front = r.data.stops[stop].s + lengthOf(r.data) / 2 + 1
  const place = (along: number, beside: number) => {
    const s = front + along, p = r.point(s), q = r.point(s - 1), l = Math.hypot(p.x - q.x, p.y - q.y) || 1, off = PLATFORM + beside
    return { x: p.x + (p.y - q.y) / l * off, y: p.y - (p.x - q.x) / l * off, z: p.z, s }
  }
  const usual = place(0, 0), { x, y, z, s } = waitingSpot(place, r.point(front - 45), world.obstacles(usual.x, usual.y)), back = r.point(s - 45)
  return { eye: new THREE.Vector3(x, z + 1.75, -y), heading: Math.atan2(x - back.x, back.y - y), stop, usual }
}
const PLATFORM = 3.1                  // m from the middle of the track
const EYES = 1.65                     // m above the ground when walking
const steady = matchMedia('(prefers-reduced-motion: reduce)').matches
/** How far the passenger has walked. */
const walked = () => walk ? walk.way.length * Math.min(1, Math.max(0, (t - walk.go) / (walk.t1 - walk.go))) : 0
/** Where the passenger is when not on board. */
function onFoot(): { eye: THREE.Vector3; heading: number } | null {
  if (!walk) return platform
  const { way, to } = walk, s = walked(), p = way.point(s), left = way.length - s
  // ground heights change in small steps; the eyes follow gently, and at the end they are where the waiting begins
  const ground = (world.height(p.x, p.y, walk.y - EYES) ?? walk.y - EYES) + EYES, near = Math.max(0, 1 - left / 5)
  walk.y += (ground - walk.y) * (Math.abs(ground - walk.y) > 3 ? 1 : .15)
  const step = steady || paused ? 0 : .018 * Math.sin(s * 2 * Math.PI / .75) * Math.min(1, s, left)
  return { eye: new THREE.Vector3(p.x, walk.y + (to.eye.y - walk.y) * near + step, -p.y), heading: turned(way.heading(s), to.heading, Math.min(1, Math.max(0, 1 - left / 4))) }
}
/** Off the vehicle and on the way to the platform of the next one; if anything goes wrong, one is there at once as before. */
async function setOff() {
  if (boarding || !ride || !tour) return
  boarding = true
  const plan = tour, old = ride, next = plan.journey.legs[plan.leg + 1]
  try {
    const data = await getJson<LineData>(index.lines[next.line].file, `?v=${index.version}`), r = new Ride(withTrip(data, next.trip))
    const from = platformAt(old, placeOff(plan.journey.legs[plan.leg])), stop = next.from - next.trip.first, to = platformAt(r, stop)
    const a = { x: from.eye.x, y: -from.eye.z }, b = { x: to.eye.x, y: -to.eye.z }
    if (Math.hypot(a.x - b.x, a.y - b.y) > 5) {
      const ground = await world.ground(a, b), t0 = t, left = r.start + r.arrivals[stop] - 10 - (old.start + t0)
      if (tour !== plan || ride !== old) return
      const free = new Way(findWay(ground, a, b))
      // not through the vehicle that stands there, nor right in front of it; or wait until it has gone, if that is quicker
      const s = old.data.stops[from.stop].s, half = lengthOf(old.data) / 2
      for (let d = -half - 1; d < half + 22; d += .5) {
        const p = old.point(s + d)
        for (let x = -2; x <= 2; x++) for (let y = -2; y <= 2; y++) {
          const i = Math.floor(ground.y1 - p.y + y) * ground.w + Math.floor(p.x + x - ground.x0)
          if (Math.hypot(x, y) < 2.3 && ground.cost[i] !== undefined) ground.cost[i] = Math.max(ground.cost[i], d < half + 1 ? WALL : BEHIND_TRAM)
        }
      }
      const round = new Way(findWay(ground, a, b))
      let gone = 0
      while (gone < 60 && old.at(t0 + gone).s < s + 2 * half + 6) gone++
      const wait = free.length < round.length - 2 && gone < 60 && gone + walkSeconds(free.length, left - gone) < walkSeconds(round.length, left), way = wait ? free : round, go = t0 + (wait ? gone : 0)
      walk = { way, t0, go, t1: go + walkSeconds(way.length, left - (go - t0)), to, y: from.eye.y }
      fade()
      setView(view)
      shown = ''
    }
  } catch (e) { console.warn('no way on foot:', e) } finally { boarding = false }
  if (!walk && tour === plan && ride === old) change()
}
/** A moment of darkness where the picture would jump. */
function fade() { const e = $('fade'); e.classList.remove('on'); void e.offsetWidth; e.classList.add('on') }

function setView(v: View) {
  view = v
  ;[yaw, pitch] = platform || walk ? [0, 0] : v === 'outside' ? [-2.6, .17] : vehicle.views[v].look
  showView()
}
function showView() {
  vehicle.driver.visible = view !== 'cab' || !!platform || !!walk || !!free       // in the cab the passenger sits there
  for (const b of document.querySelectorAll<HTMLButtonElement>('#views button')) {
    b.setAttribute('aria-pressed', String(!free && b.dataset.view === view))
    b.disabled = !!platform || !!walk
  }
  $('skip').textContent = walk ? 'Weg über\u00adspringen' : platform ? 'Nicht warten' : 'Nächster Halt'
}
function setPaused(p: boolean) { paused = p; $('pause').classList.toggle('paused', p); $('pause').title = p ? 'Weiter (Leertaste)' : 'Pause (Leertaste)'; $('pause').setAttribute('aria-label', p ? 'Weiter' : 'Pause') }
function setRate(r: number) { rate = r; $('rate').textContent = `${r}×` }

async function getJson<T>(file: string, query = ''): Promise<T> {
  const res = await fetch(DATA + file + query)
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`)
  return res.json()
}

let boarding = false
/** clock: when the passenger comes to the platform for the next leg of the tour; without it the ride starts on board. */
async function board(i: number, at = 0, stop = 0, trip?: Trip, day = 0, clock?: number, part?: number) {
  if (boarding) return
  boarding = true
  const plan = tour
  const info = index.lines[i]
  try {
    $('message').textContent = 'Einsteigen …'
    const data = await getJson<LineData>(info.file, `?v=${index.version}`)
    if (tour !== plan) return                            // got off meanwhile
    if (signs) { scene.remove(signs); disposeSigns(signs) }
    if (walk) fade()
    walk = null
    ride = new Ride(trip ? withTrip(data, trip) : data)
    taken = { file: info.file, day, trip: trip && nameTrip(trip), stand: clock === undefined ? undefined : stop }
    stop -= trip?.first ?? 0                              // from here on among the stops of the ride
    signs = makeSigns(ride)
    if (lights) { scene.remove(lights.root); lights.dispose() }
    lights = new TrafficLights(ride)
    indicators = new Indicators(ride, lengthOf(data), data.bus ? ride.data.stops.map(s => s.s) : [], data.lights)
    bends = data.bus ? null : new Bends(ride, lengthOf(data))
    planned = cues(ride)
    scene.add(signs, lights.root)
    air.setRide(ride)
    showRoute(ride)
    world.setSeason(season)
    displays.set([])
    if (tour) tour.leg = part ?? tour.leg + (clock === undefined ? 0 : 1)          // only now, as the display goes by the ride and the leg
    platform = stood = clock === undefined ? null : platformAt(ride, stop)
    others.start(i, trip, day, platform ? { ...platform.usual, until: ride.arrivals[stop] + DOORS } : undefined)
    boarded = performance.now()
    vehicle.root.visible = false
    const next = data.bus ? buses[`${sizeOf(data)} ${!!data.regional}`] ??= new Bus(sizeOf(data), data.regional) : modern ? avenio ??= new Avenio() : tram
    if (next !== vehicle) {
      vehicle = next
      scene.add(vehicle.root)
      air.setVehicle(vehicle)
    }
    setView(view)
    document.querySelector('#views [data-view="cab"] span')!.textContent = data.bus ? 'platz' : 'stand'
    vehicle.setLine(data.line, ride.data.headsign)
    vehicle.root.visible = true
    t = clock === undefined ? Math.min(Math.max(0, stop ? ride.arrivals[stop] : at), ride.duration - 1)
      : Math.min(Math.max(0, clock - ride.start), ride.arrivals[stop] - 8)      // the last seconds of the arrival are always seen
    const leg = tour?.journey.legs[tour.leg]
    first = platform ? t : leg ? ride.arrivals[leg.from - leg.trip.first] : 0
    waiting = true
    shown = ''
    setPaused(false)
    setRate(1)
    $('badge').textContent = data.line
    paintBadge($('badge'), data.color)
    $('start').hidden = true
    $('hud').hidden = false
    $('message').textContent = ''
    $('hint').style.opacity = '1'
  } catch (e) {
    if (tour) leave()
    $('message').textContent = `Die Linie konnte nicht geladen werden (${(e as Error).message}). Bitte noch einmal versuchen.`
  } finally { boarding = false }
}
/** The route on both maps: the line, or all parts of the connection. */
async function showRoute(r: Ride) {
  const { stops, turn, color, line } = r.data, plan = tour, set = (parts: Part[]) => { map.setParts(parts); routeMap.setParts(parts) }
  set([{ track: r, from: stops[0].s, to: turn ?? stops[stops.length - 1].s, line, color, stops: stops.map(s => s.s), names: stops.map(s => s.name) }])
  if (!plan) return
  try {
    const parts = await Promise.all(plan.journey.legs.map(async ({ line, from, to }): Promise<Part> => {
      const data = await getJson<LineData>(index.lines[line].file, `?v=${index.version}`), on = data.stops.slice(from, to + 1), s = on.map(s => s.s)
      return { track: new Track(data.path), from: s[0], to: s[s.length - 1], line: data.line, color: data.color, stops: s, names: on.map(s => s.name) }
    }))
    if (ride === r) set(parts)
  } catch { /* the line alone will do */ }
}
/** Where to get off, among the stops of the ride. */
const placeOff = (l: Leg) => l.to - l.trip.first
function startTour(journey: Journey, day: number) {
  if (boarding) return
  tour = { journey, day, leg: 0 }
  const { line, from, trip } = journey.legs[0]
  board(line, 0, from, trip, day)
}
/** Off the vehicle and over to the platform of the next one. */
function change() {
  const clock = ride!.start + t, { line, from, trip, walk } = tour!.journey.legs[tour!.leg + 1]
  board(line, 0, from, trip, tour!.day, clock + walkTime(walk))
}
function aboard() {
  platform = null
  shown = ''
  setView(view)
}
function leave() {
  showMore(false)
  ride = taken = null
  setFree(null)
  if (freeing) { panel?.show(null, false); history.replaceState(null, '', '#frei') }
  tour = platform = stood = walk = null
  others.clear()
  $('hud').hidden = true
  $('start').hidden = false
  $($('start').dataset.mode === 'route' ? 'journeys' : 'rides').querySelector<HTMLButtonElement>('button')?.focus()
}
/** To another moment of this ride, forwards or back; the ride goes on once the city is there. */
function goTo(v: number) {
  t = Math.min(walk?.t1 ?? ride!.duration, Math.max(Math.min(t, first), v))
  if (walk && t < walk.t0) {                             // back on board
    walk = null
    fade()
    setView(view)
  }
  if (stood && !platform && t < ride!.arrivals[stood.stop] + DOORS) {          // back to where one waited for this vehicle
    platform = stood
    setView(view)
  }
  shown = ''
  boarded = performance.now()
  waiting = true
  sharpness.settle()
}
function skip() {
  if (!ride || boarding) return
  if (walk) return goTo(walk.t1)
  if (platform) {
    const arrives = ride.arrivals[platform.stop]
    return goTo(t < arrives - 10 ? arrives - 10 : arrives + DOORS)             // pressed again: get on at once
  }
  const last = tour ? placeOff(tour.journey.legs[tour.leg]) : ride.data.stops.length - 1, next = nextArrival(ride.arrivals, t, last)
  if (next !== null) goTo(next)
  else if (tour?.journey.legs[tour.leg + 1]) goTo(ride.arrivals[last] + ALIGHT)            // off to the next vehicle
  else if (ride.at(t).turning) t = ride.duration
}
function back() { if (ride && !boarding) goTo(before(t, rate, first)) }
/** To a stop on the large map; on a connection it may belong to another vehicle. */
function jump({ part, stop }: { part: number; stop: number }) {
  if (!ride || boarding) return
  const leg = tour?.journey.legs[part]
  if (!tour || !leg) goTo(ride.arrivals[stop] - APPROACH)
  else if (part === tour.leg) goTo(ride.arrivals[leg.from - leg.trip.first + stop] - APPROACH)
  else board(leg.line, 0, leg.from + stop, leg.trip, tour.day, undefined, part)
}

// ---------------------------------------------------------------- display
const clock = (s: number, withSeconds = false) => {
  s = Math.floor(s) % 86400
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}` + (withSeconds ? `:${p(s % 60)}` : '')
}
let shown = ''
function updateHud(r: Ride) {
  const st = r.at(t), stops = r.data.stops
  const now = clock(r.start + t, true), [minutes, seconds] = $('clock').children
  minutes.textContent = now.slice(0, -3)
  seconds.textContent = now.slice(-3)                   // not shown on phones
  $('speed').textContent = walk ? 'zu Fuß' : platform ? 'Haltestelle' : `${Math.round(st.v * 3.6)} km/h`
  const key = `${st.stop}${st.standing}${st.turning}${st.done}${waiting}${tour?.leg}${!!platform}${walk && Math.round((walk.way.length - walked()) / 10)}`
  if (key === shown) return
  shown = key
  if (tour) return showTour(r, tour.journey, tour.leg, st)
  $('label').textContent = waiting ? 'Umgebung wird geladen' : st.done || st.standing && st.stop === stops.length - 1 ? r.data.beyond ? 'Hier endet die Fahrt im Spiel' : 'Endstation dieser Fahrt' : st.turning ? 'Wendeschleife' : st.standing ? 'Aktueller Halt' : 'Nächster Halt'
  $('next').textContent = stops[st.stop].name
  $('upcoming').replaceChildren(...stops.slice(st.stop + 1, st.stop + 4).map((s, i) => {
    const li = document.createElement('li'), a = document.createElement('span'), b = document.createElement('time')
    a.textContent = s.name
    b.textContent = clock(r.start + r.arrivals[st.stop + 1 + i])
    li.append(a, b)
    return li
  }))
}

const vehicleName = ({ line, trip }: Leg) => { const l = index.lines[line]; return `${l.bus ? 'Bus' : 'Tram'} ${l.line} Richtung ${destination(l, trip)}` }
/** The same board for a connection: it ends where the passenger gets off and names the next vehicle. */
function showTour(r: Ride, { legs, walk: after }: Journey, k: number, st: State) {
  const from = legs[k].from - legs[k].trip.first, to = placeOff(legs[k]), next = legs[k + 1], stops = r.data.stops
  const row = (text: string, time?: number, then = false) => {
    const li = document.createElement('li'), a = document.createElement('span'), b = document.createElement('time')
    a.textContent = text
    b.textContent = time === undefined ? '' : clock(time)
    if (then) li.className = 'then'
    li.append(a, b)
    return li
  }
  if (walk) {
    $('label').textContent = waiting ? 'Umgebung wird geladen' : 'Umsteigen, zu Fuß zu'
    $('next').textContent = vehicleName(next)
    $('upcoming').replaceChildren(row(`Abfahrt ${index.lines[next.line].stops[next.from]}`, departure(next.trip, next.from), true), row(`noch ${metres(walk.way.length - walked())}`))
    return
  }
  if (platform) {
    $('label').textContent = waiting ? 'Umgebung wird geladen' : 'Umsteigen, warten auf'
    $('next').textContent = vehicleName(legs[k])
    $('upcoming').replaceChildren(row(`Abfahrt ${stops[from].name}`, r.start + r.departures[from], true), ...legs[k].walk > 20 ? [row(`nach ${metres(legs[k].walk)} zu Fuß`)] : [])
    return
  }
  const off = st.stop >= to
  $('label').textContent = waiting ? 'Umgebung wird geladen' : off ? st.standing ? next ? 'Umsteigen' : after ? 'Aussteigen' : 'Ziel erreicht' : `Nächster Halt, hier ${next ? 'umsteigen' : 'aussteigen'}`
    : st.standing ? 'Aktueller Halt' : 'Nächster Halt'
  $('next').textContent = stops[st.stop].name
  $('upcoming').replaceChildren(...stops.slice(st.stop + 1, Math.min(st.stop + 4, to + 1)).map((s, i) => row(s.name, r.start + r.arrivals[st.stop + 1 + i])),
    ...next ? [row(`${stops[to].name}: umsteigen in ${vehicleName(next)}`, departure(next.trip, next.from), true)]
      : [row(`${stops[to].name}: aussteigen${after ? `, dann ${metres(after)} zu Fuß` : ''}`, r.start + r.arrivals[to], true)])
}

// ---------------------------------------------------------------- frame
const eye = new THREE.Vector3(), aim = new THREE.Vector3(), turn = new THREE.Quaternion(), euler = new THREE.Euler(0, 0, 0, 'YXZ')
function placeCamera() {
  if (free) {
    camera.position.set(free.x, free.z, -free.y)
    camera.quaternion.setFromEuler(euler.set(free.pitch, free.heading, 0))
    return
  }
  const foot = onFoot()
  if (foot) {
    camera.position.copy(foot.eye)
    camera.quaternion.setFromEuler(euler.set(pitch, foot.heading + yaw, 0))
    return
  }
  if (view === 'outside') {
    const mid = vehicle.sections[0]
    euler.setFromQuaternion(mid.quaternion)
    const a = euler.y + yaw, p = Math.max(.04, Math.min(1.4, pitch))
    aim.copy(mid.position).add(eye.set(0, 2, 0))
    camera.position.set(Math.sin(a) * Math.cos(p), Math.sin(p), Math.cos(a) * Math.cos(p)).multiplyScalar(zoom).add(aim)
    camera.lookAt(aim)
    return
  }
  const place = vehicle.views[view], g = vehicle.sections[place.section]
  eye.set(...place.eye)
  camera.position.copy(eye.applyQuaternion(g.quaternion)).add(g.position)
  camera.quaternion.copy(g.quaternion).multiply(turn.setFromEuler(euler.set(pitch, yaw, 0)))
}

const sharpness = new Sharpness()
let kept = 0                          // share of the resolution fixed from the console, for measuring
function resize() {
  const w = innerWidth, h = innerHeight
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75) * (kept || sharpness.value))
  renderer.setSize(w, h, false)
  pixels.value = renderer.domElement.height
  camera.aspect = w / h
  camera.updateProjectionMatrix()
}
addEventListener('resize', resize)

// The small map. The choice is remembered, if the browser allows it.
const MAP_MS = 80                     // between two pictures
let drawn = 0
function setMap(on: boolean) {
  $('map').hidden = !on
  $('maps').setAttribute('aria-pressed', String(on))
  if (world) world.mapped = on
  drawn = 0
}
function toggleMap() {
  const on = !!$('map').hidden
  setMap(on)
  try { localStorage.setItem('karte', on ? '1' : '') } catch { /* then not */ }
}
$('maps').onclick = toggleMap
// The large map lies above everything, while the ride goes on; a click on a stop jumps there, one anywhere else closes it, and so does Esc.
const large = $<HTMLDialogElement>('large')
$('map').onclick = () => { drawn = 0; large.showModal() }
large.onclick = e => {
  const stop = e.target instanceof HTMLCanvasElement && routeMap.stopAt(e.offsetX, e.offsetY)
  large.close()
  if (stop) jump(stop)
}
large.onpointermove = e => { if (e.pointerType === 'mouse') large.classList.toggle('stop', routeMap.point(e.target instanceof HTMLCanvasElement ? routeMap.stopAt(e.offsetX, e.offsetY) : null)) }
function drawMap(r: Ride, s: number, now: number) {
  if ($('map').hidden && !large.open || now - drawn < MAP_MS) return
  drawn = now
  const a = r.point(s - 3), b = r.point(s + 3)
  const here = { vehicle: r.point(s), heading: Math.atan2(b.y - a.y, b.x - a.x), me: free ? { x: free.x, y: free.y } : walk ? walk.way.point(walked()) : platform ? { x: platform.eye.x, y: -platform.eye.z } : undefined, way: walk?.way.rest(walked()) }
  for (const e of [$('map'), large]) e.classList.toggle('night', !air.shadows)
  if (large.open) routeMap.draw(here); else map.draw(here)
}

// Sound. Browsers allow it only after a click or a key, so it is made then. The choice is remembered like that of the map.
let sound: Sound | null = null, loud = true
function wake() { if (!sound && loud) try { sound = new Sound(new AudioContext()) } catch { loud = false } }
for (const n of ['click', 'keydown'] as const) addEventListener(n, wake)
function setSound(on: boolean) { loud = on; $('sound').setAttribute('aria-pressed', String(on)) }
function toggleSound() {
  setSound(!loud)
  try { localStorage.setItem('ton', loud ? '1' : '') } catch { /* then not */ }
}
$('sound').onclick = toggleSound
document.addEventListener('visibilitychange', () => { if (document.hidden) { sound?.play(false); sound?.hush() } })
const ear = new THREE.Vector3(), right = new THREE.Vector3()
function hear(r: Ride, st: State, signal: number) {
  const on = loud && !paused && !waiting && !document.hidden, from = heard
  heard = t
  if (!sound) return
  sound.play(on)
  if (!on) return sound.hush()
  right.set(1, 0, 0).applyQuaternion(camera.quaternion)
  const seen = (x: number, y: number, z: number) => { ear.set(x, y, z).sub(camera.position); const distance = ear.length(); return { distance: distance - 2, pan: distance ? .8 * ear.dot(right) / Math.max(distance, 8) : 0 } }
  const bus = !!r.data.bus, half = lengthOf(r.data) / 2, inside = view !== 'outside' && !platform && !walk && !free
  const own = [-half, -half / 2, 0, half / 2, half].map(u => { const p = r.point(st.s + u); return seen(p.x, p.z + 1, -p.y) }).reduce((a, b) => b.distance < a.distance ? b : a)
  const a = st.standing ? 0 : (r.at(t + .3).v - r.at(Math.max(0, t - .3)).v) / .6
  const rest: Heard[] = others.audible.map(o => ({ ...o, ...seen(o.x, camera.position.y, -o.y) }))
  sound.update({ id: 'own', bus, levels: levels(bus, st.v, a, bends?.at(st.s)), ...own }, rest, inside ? 'inside' : 'outside', signal !== 0)
  if (!inside) sound.hush()
  for (const c of between(planned, from, t)) if (c.cue !== 'announce') sound.cue(c.cue, bus); else if (inside) announce(r, c.stop!)
}
/** Only heard in the vehicle. On a connection the voice also says where to change, unlike in reality. */
function announce(r: Ride, stop: number) {
  const leg = tour?.journey.legs[tour.leg], next = tour?.journey.legs[tour.leg + 1], off = leg && stop === placeOff(leg)
  if (leg && stop > placeOff(leg)) return
  sound!.say(announcement(r.data.stops[stop].name, { end: stop === r.data.stops.length - 1 && !r.data.beyond, there: off && !next,
    change: off && next ? { line: index.lines[next.line].line, to: destination(index.lines[next.line], next.trip) } : undefined }).map(s => `voice/${clip(s)}`))
}

let last = performance.now(), odd = false, pace = 16      // pace: ms per frame, smoothed
const dist = Array.from({ length: AHEAD / 50 }, (_, i) => 50 * (i + 1))
function frame(now: number) {
  const dt = Math.min(.1, (now - last) / 1000)          // a hidden tab must not jump ahead
  if (ride && !waiting && !paused && now - last < 200 && sharpness.frame(now - last)) resize()
  pace += (Math.min(1000, now - last) - pace) * .05
  last = now
  if (ride && world) {
    const end = walk ? walk.t1 : tour && !platform ? ride.arrivals[placeOff(tour.journey.legs[tour.leg])] + ALIGHT : ride.duration
    if (!paused && !waiting) t = Math.min(end, t + dt * rate)
    if (platform && t >= ride.arrivals[platform.stop] + DOORS) aboard()
    else if (tour && !platform && !waiting && !boarding && t >= end && tour.journey.legs[tour.leg + 1]) walk ? change() : setOff()
    if (free && held.size) free = fly(free, held, speed * dt * (held.has('ShiftLeft') || held.has('ShiftRight') ? FAST : 1))
    const st = ride.at(t), s = platform ? ride.data.stops[platform.stop].s : st.s, here = free ? { x: free.x, y: free.y } : walk ? walk.way.point(walked()) : platform ? { x: platform.eye.x, y: -platform.eye.z } : ride.point(s)
    const ahead = free ? [] : dist.map(d => ride!.point(Math.min(s + d, ride!.length)))
    world.update(here, ahead)
    if (waiting && world.progress(here) === 1 && (others.ready || performance.now() - boarded > 5000)) {
      waiting = false
      if (platform && platform === stood) platform = stood = platformAt(ride, platform.stop)      // now that one knows what stands there
      sharpness.settle()
      air.prepare(renderer, scene, camera, ride.start + t, ride.start + ride.duration)
    }
    if (!paused) beat += dt
    vehicle.place(ride, st.s)
    const signal = lit(beat) ? indicators!.at(st.s, ride.at(t + SOON).s) : 0
    vehicle.signal(signal)
    others.update(ride.start + t, here, beat)
    displays.update(ride.start + t, here)
    lights?.update(t)
    placeCamera()
    hear(ride, st, signal)
    air.setTime(fixed ? fixed * 3600 : ride.start + t)
    if ((odd = !odd) || !air.shadows) {
      if (walk || free) air.around(here.x, here.y, air.shadows ? [] : world.lamps(here.x, here.y, 90)); else air.follow(s)
      renderer.shadowMap.needsUpdate = air.shadows
    }
    updateHud(ride)
    drawMap(ride, st.s, now)
    if (freeing) tellFree(now)
  } else { sound?.play(false); sound?.hush() }
  air.centre(camera)
  renderer.render(scene, camera)
  requestAnimationFrame(frame)
}

// ---------------------------------------------------------------- input
let drag: { x: number; y: number } | null = null
canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId) })
canvas.addEventListener('pointermove', e => {
  if (!drag) return
  const k = view === 'outside' && !free ? .006 : .0035, dir = view === 'outside' ? -1 : 1
  if (free) free = { ...free, heading: free.heading + (e.clientX - drag.x) * k, pitch: Math.max(-1.55, Math.min(1.55, free.pitch + (e.clientY - drag.y) * k)) }
  else {
    yaw += (e.clientX - drag.x) * k * dir
    pitch = Math.max(-1.2, Math.min(1.4, pitch + (e.clientY - drag.y) * k))
  }
  drag = { x: e.clientX, y: e.clientY }
  $('hint').style.opacity = '0'
})
for (const n of ['pointerup', 'pointercancel'] as const) canvas.addEventListener(n, () => { drag = null })
canvas.addEventListener('wheel', e => {
  e.preventDefault()
  if (free) speed = Math.max(SPEEDS[0], Math.min(SPEEDS[1], speed * Math.exp(-e.deltaY * .002)))
  else if (view === 'outside') zoom = Math.max(8, Math.min(160, zoom * Math.exp(e.deltaY * .001)))
  else { camera.fov = Math.max(25, Math.min(80, camera.fov + e.deltaY * .02)); camera.updateProjectionMatrix() }
}, { passive: false })
for (const b of document.querySelectorAll<HTMLButtonElement>('#views button')) b.onclick = () => { free = null; setView(b.dataset.view as View) }
const more = $('more'), showMore = (on: boolean) => more.setAttribute('aria-expanded', String(on))          // the rarer buttons, on phones only
more.onclick = () => showMore(more.getAttribute('aria-expanded') !== 'true')
for (const id of ['streetview', 'bug']) $(id).addEventListener('click', () => showMore(false))
addEventListener('pointerdown', e => { if (!(e.target as Element).closest?.('#more, #extra')) showMore(false) }, true)
addEventListener('keydown', e => { if (e.key === 'Escape') showMore(false) })
$('pause').onclick = () => setPaused(!paused)
$('rate').onclick = () => setRate({ 1: 2, 2: 5, 5: 1 }[rate] ?? 1)
$('skip').onclick = skip
$('back').onclick = back
$('leave').onclick = leave

// Street View at the front of the tram, looking the same way as the passenger. Google is only contacted on a click.
const streetView = $<HTMLAnchorElement>('streetview'), gaze = new THREE.Vector3()
function aimStreetView() {
  if (!ride) return
  if (platform || walk || free) {
    camera.getWorldDirection(gaze)
    streetView.href = streetViewUrl(index.origin[0] + camera.position.x, index.origin[1] - camera.position.z, gaze.x, -gaze.z)
    return
  }
  const s = ride.at(t).s + lengthOf(ride.data) / 2, p = ride.point(s), q = ride.point(s - 5)
  if (view === 'outside') gaze.set(p.x - q.x, 0, q.y - p.y); else camera.getWorldDirection(gaze)
  streetView.href = streetViewUrl(index.origin[0] + p.x, index.origin[1] + p.y, gaze.x, -gaze.z)
}
for (const n of ['pointerenter', 'pointerdown', 'focus'] as const) streetView.addEventListener(n, aimStreetView)
streetView.addEventListener('click', () => { aimStreetView(); setPaused(true) })

// ---------------------------------------------------------------- error reports
const momentNow = (): Moment => ({ ...taken!, t, view, look: [yaw, pitch, zoom], fov: camera.fov, date: date.toISOString().slice(0, 10), light: fixed || undefined, ...modern ? { modern } : {} })
/** The link to what is on the screen now, with the place of the free camera. */
const linkNow = () => toHash(momentNow()) + (free ? `&frei=${eyeToText(free, index.origin)}` : '')
/** Everything needed to see this moment again, and what else may explain it. */
function describe(r: Ride): string {
  const st = r.at(t), stops = r.data.stops, i = index.lines.find(l => l.file === taken!.file)!, [ox, oy] = index.origin
  const place = (x: number, y: number) => { const p = toLatLon(ox + x, oy + y); return `${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}` }
  const at = r.point(st.s), look = camera.getWorldDirection(gaze), gl = renderer.getContext(), gpu = gl.getExtension('WEBGL_debug_renderer_info')
  const moment = momentNow()
  const towards = Math.round((Math.atan2(look.x, -look.z) * 180 / Math.PI + 360) % 360)
  aimStreetView()
  return [
    `Dieselbe Stelle im Spiel: ${location.origin}${location.pathname}${linkNow()}`,
    `Street View: ${streetView.href}`,
    '',
    `Fahrt: ${i.bus ? 'Bus' : modern ? 'Tram (Avenio)' : 'Tram'} ${i.line} Richtung ${r.data.headsign} (${taken!.file}), Fahrplan ${DAYS[taken!.day]}`,
    `Uhrzeit im Spiel: ${clock(r.start + t, true)}, ${t.toFixed(1)} s nach der Abfahrt`,
    `Ort: ${walk ? `zu Fuß beim Umsteigen, noch ${Math.round(walk.way.length - walked())} m (der Link führt zum Fahrzeug davor)` : platform ? `wartet an ${stops[platform.stop].name}` : `${st.turning ? 'Wendeschleife nach' : st.standing ? 'hält an' : 'vor'} ${stops[st.stop].name}, ${Math.round(st.v * 3.6)} km/h`}${waiting ? ', Umgebung lädt noch' : ''}`,
    `Fahrzeug: ${place(at.x, at.y)}, ${st.s.toFixed(1)} m ab Beginn der Strecke`,
    `Kamera: ${place(camera.position.x, -camera.position.z)}, ${camera.position.y.toFixed(1)} m hoch, Blick nach ${towards}°, Ansicht ${free ? 'frei' : view}`,
    `Jahreszeit: ${SEASONS[season].name} (${moment.date})${fixed ? `, Licht von ${fixed} Uhr` : ''}`,
    ...tour ? [`Verbindung, Teil ${tour.leg + 1}: ${tour.journey.legs.map(l => `${vehicleName(l)} (${index.lines[l.line].stops[l.from]} bis ${index.lines[l.line].stops[l.to]})`).join(', dann ')}`] : [],
    `Zeitraffer: ${rate}×, Karte: ${$('map').hidden ? 'aus' : 'an'}`,
    '',
    `Stadtdaten: ${DATA} ${index.version}, Nullpunkt ${index.origin.join(', ')}`,
    `Bild: ${canvas.width} × ${canvas.height}, Fenster ${innerWidth} × ${innerHeight} (${devicePixelRatio}×), Schärfe ${Math.round(sharpness.value * 100)} %, ${pace.toFixed(0)} ms je Bild`,
    `Grafik: ${gl.getParameter(gpu ? gpu.UNMASKED_RENDERER_WEBGL : gl.RENDERER)}`,
    `Browser: ${navigator.userAgent}`,
    `Gemeldet: ${new Date().toISOString()}`,
  ].join('\n')
}
$('bug').onclick = () => {
  if (!ride) return
  const was = paused
  setPaused(true)
  const info = describe(ride)
  renderer.render(scene, camera)                         // the browser empties the canvas after showing it
  openReport({ info, view: copyOf(canvas), map: $('map').hidden ? undefined : copyOf($('map').querySelector('canvas')!) }, () => { if (ride) setPaused(was) })
}
/** Goes back to the moment of a report and stops there. */
async function revisit(m: Moment) {
  const i = index.lines.findIndex(l => l.file === m.file)
  let trip: Trip | undefined
  if (i >= 0 && m.trip) try { trip = findTrip(await getTimes(index.lines[i].times), m.day, m.trip) } catch { /* the same message will do */ }
  if (i < 0 || m.trip && !trip) { $('message').textContent = 'Diese Fahrt gibt es im Fahrplan nicht mehr.'; return }
  modern = !!m.modern                                    // for this visit only, the choice on the start page stays
  $<HTMLSelectElement>('tram').value = modern ? 'avenio' : 'p'
  await board(i, 0, m.stand ?? 0, trip, m.day, m.stand === undefined ? undefined : 0)
  if (!ride) return
  t = Math.min(m.t, ride.duration)
  if (platform && t >= ride.arrivals[platform.stop] + DOORS) aboard()
  setView(m.view)
  ;[yaw, pitch, zoom] = m.look
  camera.fov = m.fov
  camera.updateProjectionMatrix()
  setPaused(true)
}

addEventListener('keydown', e => {
  if (!ride || reporting() || e.ctrlKey || e.metaKey || e.altKey || e.target instanceof HTMLInputElement) return
  if (free && (KEYS[e.code] || e.key === 'Shift')) { held.add(e.code); return }
  if (freeing && e.key.toLowerCase() === 'f' && !e.repeat) return setFree(free ? null : eyeNow())
  if ('123'.includes(e.key) && (platform || walk) && !free) return
  if ('123'.includes(e.key)) free = null
  if (e.key === '1') setView('cab')
  else if (e.key === '2') setView('seat')
  else if (e.key === '3') setView('outside')
  else if (e.key === 'n') skip()
  else if (e.key === 'ArrowLeft') { e.preventDefault(); back() }
  else if (e.key === 'm') { if (large.open) large.close(); else toggleMap() }
  else if (e.key === 't') toggleSound()
  else if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); setPaused(!paused) }
})

// ---------------------------------------------------------------- free camera
addEventListener('keyup', e => held.delete(e.code))
addEventListener('blur', () => held.clear())
if (freeing) addEventListener('hashchange', () => location.reload())          // another link in the same tab
else addEventListener('hashchange', () => { if (new URLSearchParams(location.hash.slice(1)).has('frei')) location.reload() })
function eyeNow(): Eye {
  euler.setFromQuaternion(camera.quaternion)
  return { x: camera.position.x, y: -camera.position.z, z: camera.position.y, heading: euler.y, pitch: euler.x }
}
function setFree(e: Eye | null) {
  free = e
  held.clear()
  showView()
  told = 0
}
/** The panel and the address, twice a second. */
function tellFree(now: number) {
  if (!panel || !taken || now - told < 500) return
  told = now
  const { lat, lon } = toLatLon(index.origin[0] + (free?.x ?? 0), index.origin[1] + (free?.y ?? 0)), ground = free && world.height(free.x, free.y, free.z)
  panel.show(free && { lat, lon, z: free.z, above: ground == null ? undefined : free.z - ground, bearing: bearing(free.heading), ...world.square(free.x, free.y), speed, pace }, true)
  history.replaceState(null, '', free ? linkNow() : `${linkNow()}&frei`)
}
/** To a line or a stop, with the ride that leaves there next. */
async function visit(text: string): Promise<string> {
  const now = munichNow(), found = places(index.lines, text)
  if (!found.length) return `„${text}“ gibt es nicht.`
  if (boarding) return 'Noch einen Moment bitte.'
  try {
    const all = (await Promise.all(found.slice(0, 30).map(async ({ ride, stop }) => trips(await getTimes(index.lines[ride].times), now.day)
      .filter(t => serves(t, stop) && stop < lastStop(t)).map(trip => ({ ride, stop, trip, time: departure(trip, stop) }))))).flat().sort((a, b) => a.time - b.time)
    const c = all.find(c => c.time >= now.time + 20) ?? all[0]
    if (!c) return 'Hier fährt heute nichts.'
    tour = null
    await board(c.ride, 0, c.stop, c.trip, now.day)
    if (!ride) return 'Das hat nicht geklappt.'
    const s = ride.data.stops[c.stop - c.trip.first].s, p = ride.point(s), q = ride.point(s - 2), l = Math.hypot(p.x - q.x, p.y - q.y) || 1, dx = (p.x - q.x) / l, dy = (p.y - q.y) / l
    // to the right of the vehicle, ahead of it and higher, looking back at it
    const x = p.x + 28 * dx + 14 * dy, y = p.y + 28 * dy - 14 * dx
    setFree({ x, y, z: p.z + 9, heading: Math.atan2(x - p.x, p.y - y), pitch: -.22 })
    const { line, stops } = index.lines[c.ride]
    return `Linie ${line}, ${stops[c.stop]}`
  } catch (e) { return `Das hat nicht geklappt (${(e as Error).message}).` }
}

// ---------------------------------------------------------------- start
/** Line number on the line's colour; some official colours are light, line 28 is white; night lines are black. */
function paintBadge(e: HTMLElement, color: string) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16))
  const light = .299 * r + .587 * g + .114 * b
  e.style.background = color
  e.style.color = light > 150 ? 'var(--ink)' : '#fff'
  e.style.boxShadow = light > 240 || light < 20 ? 'inset 0 0 0 1px #8a969e' : ''
}

let wish = 0                          // time of day the passenger wants to leave, s
let refresh: (() => void)[] = []      // the cards on show, to be called when the day changes

/** Start page: show the rides of one line, one per direction. */
function chooseLine(name: string) {
  refresh = []
  for (const b of $('lines').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.textContent === name))
  $('kind').classList.toggle('route', !!index.lines.find(l => l.line === name)?.bus)       // on a connection there may always be a tram
  const directions = new Map<string, number[]>()
  index.lines.forEach((l, i) => {
    const way = l.file.replace(/b+\.json$/, '.json')          // a variant belongs to its direction, a branch (c, d) has its own card
    if (l.line === name) directions.set(way, [...directions.get(way) ?? [], i])
  })
  $('rides').replaceChildren(...[...directions.values()].map(rideCard))
}
/** The buttons of all lines, of which one group is on show, or those that fit the number typed. Returns what chooses the line at the beginning. */
function lineButtons() {
  const names = [...new Set(index.lines.map(l => l.line))], first = new Map(names.map(n => [n, index.lines.find(l => l.line === n)!]))
  const group = (name: string) => groupOf(name, first.get(name)!.bus)
  let chosen = ''
  const choose = (name: string, keep = true) => {
    chosen = name
    chooseLine(name)
    if (keep) try { localStorage.setItem('linie', name) } catch { /* then not */ }
  }
  // on a phone the rides are below the buttons, outside the screen
  const showRides = () => $('rides').scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  const buttons = new Map(names.map(name => {
    const b = document.createElement('button')
    b.className = 'badge'
    paintBadge(b, first.get(name)!.color)
    b.textContent = name
    b.setAttribute('aria-label', `${first.get(name)!.bus ? 'Bus' : 'Linie'} ${name}`)
    b.onclick = () => { choose(name); showRides() }
    return [name, b]
  }))
  $('lines').replaceChildren(...buttons.values())
  const gap = document.createElement('i'), nightBus = names.find(n => group(n) === 'Nacht' && first.get(n)!.bus)      // night buses start a new row
  if (nightBus) $('lines').insertBefore(gap, buttons.get(nightBus)!)
  const show = (list: string[], tab?: Group) => {
    for (const [name, b] of buttons) b.hidden = !list.includes(name)
    gap.hidden = tab !== 'Nacht'
    for (const b of tabs) b.setAttribute('aria-pressed', String(b.textContent === tab))
  }
  const number = $<HTMLInputElement>('number'), open = (tab: Group) => { number.value = ''; $('message').textContent = ''; show(names.filter(n => group(n) === tab), tab) }
  const tabs = GROUPS.filter(tab => names.some(n => group(n) === tab)).map(tab => {
    const b = document.createElement('button')
    b.textContent = tab
    if (tab === 'Metrobus') b.title = 'Metrobus und Expressbus'
    b.onclick = () => { open(tab); if (group(chosen) !== tab) choose(names.find(n => group(n) === tab)!) }
    return b
  })
  $('groups').replaceChildren(...tabs)
  number.oninput = () => {
    if (!number.value.trim()) { choose(chosen); return open(group(chosen)) }
    const found = findLines(names, number.value)
    $('message').textContent = found.length ? '' : `Keine Linie „${number.value.trim()}“ gefunden.`
    show(found)
    if (found.length) choose(found[0])
    else $('rides').replaceChildren()
  }
  number.onkeydown = e => { if (e.key === 'Enter') { number.blur(); showRides() } }
  return () => {
    let last: string | null = null
    try { last = localStorage.getItem('linie') } catch { /* then the first line */ }
    choose(last && buttons.has(last) ? last : names[0], false)
    open(group(chosen))
  }
}
/** One direction: where to get on, and which departure. Several rides are variants; the first has all stops, the others leave some out. */
function rideCard(rides: number[]) {
  const l = index.lines[rides[0]], stopsOf = rides.map(i => sameStops(l.stops, index.lines[i].stops))
  const b = document.createElement('button'), text = document.createElement('span'), m = document.createElement('span'), s = document.createElement('small')
  b.className = 'ride'
  text.textContent = l.from === l.to ? `Ringfahrt über ${l.stops[1]}` : `Richtung ${l.headsign}`
  s.textContent = `ab ${l.from}`
  text.append(s)
  m.textContent = `Fahrzeit ${l.minutes} Min.`
  b.append(text, m)
  const card = document.createElement('div'), pick = document.createElement('select'), when = document.createElement('select')
  card.className = 'card'
  const field = (name: string, e: HTMLElement) => {
    const label = document.createElement('label'), title = document.createElement('span')
    title.textContent = name
    label.append(title, e)
    return label
  }
  pick.append(...l.stops.slice(0, -1).map((name, k) => new Option(name, String(k))))      // the last stop is not offered
  card.append(b, field('Einstieg', pick), field('Abfahrt', when))

  type Choice = { ride: number; trip: Trip; stop: number; time: number }          // stop: that of the ride
  let tables: Timetable[] | null = null, list: Choice[] = []
  const show = () => {
    const c = list[Number(when.value)]
    if (c) m.textContent = `Fahrzeit ${Math.round((c.trip.times[c.trip.times.length - 2] - c.trip.times[2 * (c.stop - c.trip.first) + 1]) / 60)} Min.`
  }
  const fill = (chosen?: Choice) => {
    if (!tables) return
    const place = Number(pick.value), day = Number($<HTMLSelectElement>('day').value)
    list = tables.flatMap((table, k) => {
      const stop = stopsOf[k][place]
      return stop < 0 ? [] : trips(table, day).filter(t => serves(t, stop) && stop < lastStop(t)).map(trip => ({ ride: rides[k], trip, stop, time: departure(trip, stop) }))
    }).sort((a, b) => a.time - b.time)
    when.replaceChildren(...list.map((c, k) => {
      const night = nightOf(c.time, day)
      const end = index.lines[c.ride].stops[lastStop(c.trip)]
      return new Option(clock(c.time) + (end === l.to ? '' : ` nur bis ${end}`) + (night && ` (${night})`), String(k))
    }))
    if (!list.length) when.append(new Option(tables.some(table => trips(table, day).length) ? 'hält hier an diesem Tag nicht' : 'fährt an diesem Tag nicht'))
    b.disabled = when.disabled = !list.length
    const same = chosen ? list.findIndex(c => c.ride === chosen.ride && c.trip.start === chosen.trip.start && c.trip.times === chosen.trip.times) : -1
    if (list.length) when.value = String(same >= 0 ? same : Math.max(0, list.findIndex(c => c.time >= wish)))
    show()
  }
  when.append(new Option('…'))
  when.disabled = true
  Promise.all(rides.map(i => getTimes(index.lines[i].times))).then(t => { tables = t; fill() }, () => when.replaceChildren(new Option('Fahrplan nicht geladen')))
  pick.onchange = () => fill(list[Number(when.value)])                                     // same tram, other stop
  when.onchange = () => { wish = list[Number(when.value)].time; show() }
  refresh.push(() => fill())
  b.onclick = () => {
    const c = list[Number(when.value)]
    if (boarding || !c) return
    tour = null
    board(c.ride, 0, c.stop, c.trip, Number($<HTMLSelectElement>('day').value))
  }
  return card
}
const loaded = new Map<string, Promise<Timetable>>()
function getTimes(file: string) {
  let p = loaded.get(file)
  if (!p) {
    loaded.set(file, p = getJson<Timetable>(file, `?v=${index.version}`))
    p.catch(() => loaded.delete(file))
  }
  return p
}

async function init() {
  resize()
  setView((['cab', 'seat', 'outside'] as const).find(v => v === params.get('view')) ?? 'cab')
  requestAnimationFrame(frame)
  try {
    index = await getJson<Index>('index.json', `?${Date.now()}`)
  } catch (e) {
    $('message').textContent = `Die Stadtdaten fehlen (${(e as Error).message}). Bitte zuerst tools/build_data.py ausführen.`
    return
  }
  world = new World(index, DATA, renderer.capabilities.getMaxAnisotropy())
  scene.add(world.root)
  map = new Minimap($('map').querySelector('canvas')!, index.chunk, (cx, cy) => world.mapOf(cx, cy))
  routeMap = new RouteMap(large.querySelector('canvas')!, index.origin, index.lines.map(l => l.at))
  let on = true
  try { on = localStorage.getItem('karte') !== '' } catch { /* then on */ }
  setMap(on)
  try { setSound(localStorage.getItem('ton') !== '') } catch { /* then on */ }
  others = new OtherTrams(index, DATA)
  displays = new Displays(index, renderer.capabilities.getMaxAnisotropy())
  others.onPlan = (traffic, platforms) => { lights?.setTraffic(traffic.passes); displays.set(platforms) }
  scene.add(others.root, displays.root)
  const chooseFirst = lineButtons()
  const now = today, day = $<HTMLSelectElement>('day')
  wish = now.time
  day.append(...DAYS.map((name, k) => new Option(k === now.day ? `${name} (heute)` : name, String(k))))
  day.value = String(now.day)
  const planner = new Planner({ index, times: getTimes, day: () => Number(day.value), clock, paint: paintBadge, start: startTour }, now.time)
  day.onchange = () => { refresh.forEach(f => f()); planner.again() }
  const modes = [...document.querySelectorAll<HTMLButtonElement>('#modes button')], setMode = (mode: string) => {
    $('start').dataset.mode = mode
    for (const b of modes) b.setAttribute('aria-pressed', String(b.dataset.mode === mode))
  }
  for (const b of modes) b.onclick = () => setMode(b.dataset.mode!)
  setMode('line')
  const seasons = $<HTMLSelectElement>('season')
  seasons.append(new Option(`Heute (${SEASONS[season].name})`, ''), ...Object.entries(SEASONS).map(([k, s]) => new Option(s.name, k)))
  seasons.value = ''                                     // browsers keep the last choice when a page is reloaded
  seasons.onchange = () => {
    const chosen = seasons.value as Season | ''
    season = chosen || seasonOf(natural)
    date = chosen ? dateOf(chosen, natural.getUTCFullYear()) : natural
    air.setDate(date)
    air.setTime(fixed ? fixed * 3600 : today.time)      // the sky behind the start page
  }
  chooseFirst()
  const kind = $<HTMLSelectElement>('tram')
  try { modern = (params.get('tram') ?? localStorage.getItem('tram')) === 'avenio' } catch { /* then the classic one */ }
  kind.value = modern ? 'avenio' : 'p'
  kind.onchange = () => {
    modern = kind.value === 'avenio'
    try { localStorage.setItem('tram', kind.value) } catch { /* then not */ }
  }
  const direct = Number(params.get('line') ?? NaN)
  const moment = fromHash(location.hash)               // the link in an error report
  if (moment) await revisit(moment)
  else if (index.lines[direct]) await board(direct, Number(params.get('t')) || 0)
  if (freeing) {
    panel = new (await import('./ui/free.ts')).FreePanel(visit, () => setFree(free ? null : eyeNow()))
    const at = eyeFromText(params.get('frei'), index.origin)
    if (ride && at) setFree(at)
  }
}
init()

// for tests and curiosity in the console
Object.assign(window, { tramsim: { get t() { return t }, set t(v: number) { t = v }, get ride() { return ride }, get lights() { return lights }, get others() { return others }, tram, get vehicle() { return vehicle }, air, get displays() { return displays }, sharpness, hold(v: number) { kept = v; resize() }, get waiting() { return waiting }, get sound() { return sound }, get tour() { return tour }, get platform() { return platform }, get walk() { return walk }, get free() { return free }, get world() { return world }, get map() { return map }, get routeMap() { return routeMap },
  get nearby() { return world && ride ? world.progress(ride.point(ride.at(t).s), 200) : 0 },
  set light(h: number) { fixed = h },
  look(y: number, p: number, z = zoom) { yaw = y; pitch = p; zoom = z },
  get stats() { return world?.stats }, get draw() { return { ...renderer.info.render, ...renderer.info.memory } } } })
