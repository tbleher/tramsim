// Sky, haze, sun and the lamps in the street, for any time of the day.
import { FINE } from '../model/facades.ts'
import * as THREE from 'three'
import { SunLight } from 'three/addons/lights/SunLight.js'
import { lampsAt, lightAt, sunAt, windowsAt } from '../model/daylight.ts'
import { cabin } from '../vehicles/ptype.ts'
import { lampsAlong, type Lamp } from '../model/lamps.ts'
import type { Ride } from '../model/ride.ts'
import type { Vehicle } from '../vehicles/tram.ts'
import { wireMaterial } from './wires.ts'

const HEIGHT = 7.3                    // invented street lamps hang from cross wires above the overhead line
const LIT = 8, BEHIND = 48            // only the nearest lamps really light the street
const SHADOWS = 600                   // m from the camera
const BULB_ON = new THREE.Color('#ffe2ae'), BULB_OFF = new THREE.Color('#c9ccca')
/** Of all street lamps, also those on the map (furniture.ts). */
export const bulb = new THREE.MeshBasicMaterial({ color: BULB_OFF })

/** Shared by the shaders: strength of the windows, and the share that is lit. */
export const windows = { glow: { value: 0 }, share: { value: 0 } }

export class Atmosphere {
  readonly root = new THREE.Group()
  private fog = new THREE.Fog('#d3dfe6', 220, 640)
  private back = new THREE.Color()
  private hemisphere = new THREE.HemisphereLight()
  private sun = new SunLight()
  private toSun = new THREE.Vector3(0, 1, 0)
  private sky: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>
  private street = Array.from({ length: LIT }, () => new THREE.PointLight('#ffd9a0', 0, 60, 2))
  private head = new THREE.SpotLight('#fff1d0', 0, 90, .5, .7, 1.4)
  private wire = wireMaterial(.008)
  private hanging = new THREE.MeshBasicMaterial({ transparent: true })          // the invented lamps, only there while they give light
  private hung?: THREE.Group
  private lamps: Lamp[] = []
  private power = 0
  private last = NaN

  constructor(scene: THREE.Scene, tram: Vehicle, private date: Date) {
    scene.background = this.back
    scene.fog = this.fog
    const { sun } = this
    sun.shadow.mapSize.set(2048, 2048)
    // Two shadow maps follow the view, a sharp one nearby and a coarse one up to this distance, where it fades out.
    sun.shadow.camera.far = SHADOWS
    sun.shadow.normalBias = .15
    sun.shadow.bias = -.0002
    sun.castShadow = true
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1000, 24, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { low: { value: new THREE.Color() }, high: { value: new THREE.Color() }, sun: { value: this.toSun }, glow: { value: 0 } },
      vertexShader: 'varying vec3 dir; void main() { dir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `uniform vec3 low, high, sun; uniform float glow; varying vec3 dir;
        void main() {
          vec3 d = normalize(dir);
          float near = max(0., dot(normalize(d.xz + 1e-5), normalize(sun.xz + 1e-5)));
          vec3 c = mix(low, high, smoothstep(.03, .6, d.y));
          c += vec3(.75, .27, .05) * glow * near * near * near * smoothstep(0., .06, d.y) * exp(-5. * max(0., d.y));
          gl_FragColor = vec4(c, 1.);
          #include <colorspace_fragment>
        }`,
    }))
    this.sky.renderOrder = -1
    this.setVehicle(tram)
    this.root.add(this.hemisphere, sun, this.sky, ...this.street)
  }

  /** The headlight belongs to the vehicle of the ride. */
  setVehicle(v: Vehicle) {
    const [y, z] = v.nose
    this.head.position.set(0, y, z)
    this.head.target.position.set(0, -.6, z - 19.6)
    v.sections[0].add(this.head, this.head.target)
  }

  setDate(date: Date) { this.date = date; this.last = NaN }

  /** The lamps along a ride. Those on the map stand in the chunks; the invented ones between them are drawn here, and only in the dark. */
  setRide(ride: Ride) {
    this.last = NaN
    if (this.hung) {
      this.hung.removeFromParent()
      for (const o of this.hung.children as (THREE.InstancedMesh | THREE.LineSegments)[]) { o.geometry.dispose(); if (o instanceof THREE.InstancedMesh) o.dispose() }
    }
    this.lamps = lampsAlong(ride.length, ride.data.lamps ?? [], s => { const p = ride.point(s); return { ...p, z: p.z + HEIGHT } })
    const invented = this.lamps.filter(l => !l.real), g = this.hung = new THREE.Group()
    const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(.27, 10, 5).scale(1, .55, 1), this.hanging, invented.length), m = new THREE.Matrix4(), span: number[] = []
    invented.forEach(({ s }, i) => {
      const p = ride.point(s), a = ride.point(s - 1), b = ride.point(s + 1), l = Math.hypot(b.x - a.x, b.y - a.y) || 1
      bulbs.setMatrixAt(i, m.makeTranslation(p.x, p.z + HEIGHT, -p.y))
      const x = (b.y - a.y) / l, y = -(b.x - a.x) / l
      for (const [from, to] of [[-9, 0], [0, 9]]) for (const k of [from, to]) span.push(p.x + x * k, p.z + HEIGHT + .15 + Math.abs(k) * .08, -(p.y + y * k))
    })
    g.add(bulbs, new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(span), 3)), this.wire))
    this.root.add(g)
  }

  /** clock: seconds after midnight, may exceed 24 h. */
  setTime(clock: number) {
    if (Math.abs(clock - this.last) < 5) return
    this.last = clock
    const { elevation, azimuth } = sunAt(this.date, clock), l = lightAt(elevation), night = elevation < 0
    const set = (c: THREE.Color, v: number[]) => c.setRGB(v[0] / 255, v[1] / 255, v[2] / 255, THREE.SRGBColorSpace)
    const u = this.sky.material.uniforms
    set(u.low.value, l.low); set(u.high.value, l.high); u.glow.value = l.glow
    this.fog.color.copy(u.low.value); this.back.copy(u.low.value)
    set(this.hemisphere.color, l.sky); set(this.hemisphere.groundColor, l.ground); this.hemisphere.intensity = l.ambient
    set(this.sun.color, l.sun); this.sun.intensity = l.strength
    const h = Math.max(4, elevation) * Math.PI / 180, a = azimuth * Math.PI / 180       // no endless shadows
    this.toSun.set(Math.sin(a) * Math.cos(h), Math.sin(h), -Math.cos(a) * Math.cos(h))
    this.sun.position.copy(this.toSun)                                             // only the direction counts
    // Either the sun or the lamps: the graphics card never has to handle both.
    this.switchTo(night)
    this.power = lampsAt(elevation)
    this.head.intensity = 55 * this.power
    bulb.color.lerpColors(BULB_OFF, BULB_ON, this.power).multiplyScalar(night ? 1 : Math.min(1, .4 + l.ambient / 4))
    const seen = Math.min(1, this.power * 2)             // they appear as they begin to shine
    if (this.hung) this.hung.visible = seen > 0
    this.hanging.color.copy(bulb.color)
    this.hanging.opacity = this.wire.opacity = seen
    windows.share.value = windowsAt(clock)
    windows.glow.value = Math.min(1, Math.max(0, (3 - elevation) / 6))
    cabin.value = Math.min(1, Math.max(0, (6 - elevation) / 8))
  }

  private switchTo(night: boolean) {
    this.sun.visible = !night
    for (const o of [this.head, ...this.street]) o.visible = night
  }

  /** If the sun sets or rises before the end of the ride, get the shaders for that ready now; it would stall the picture later. */
  prepare(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, from: number, to: number) {
    const night = (clock: number) => sunAt(this.date, clock).elevation < 0
    if (night(from) === night(to)) return
    this.switchTo(!night(from))
    renderer.compile(scene, camera)
    renderer.render(scene, camera)                      // drivers finish the work on first use; the next frame paints over it
    this.switchTo(night(from))
  }

  /** Whether shadows have to be drawn. */
  get shadows() { return this.sun.visible }

  centre(camera: THREE.Camera) { this.sky.position.copy(camera.position) }

  /** For someone on foot, away from the way of the ride: the nearest lamps give light, and fade before others take over. */
  around(x: number, y: number, mapped: { x: number; y: number; z: number }[]) {
    if (!this.power) return
    const near = [...mapped, ...this.lamps.filter(l => !l.real)].map(l => ({ l, d: Math.hypot(l.x - x, l.y - y) })).sort((a, b) => a.d - b.d), edge = Math.min(90, near[LIT]?.d ?? 90)
    this.street.forEach((o, i) => {
      const n = near[i]
      if (!n) { o.intensity = 0; return }
      o.position.set(n.l.x, n.l.z - .3, -n.l.y)
      o.intensity = 130 * this.power * Math.min(1, Math.max(0, (edge - n.d) / 15))
    })
  }
  /** Moves sun and lamps along with the tram. */
  follow(s: number) {
    if (!this.power) return
    const { lamps } = this, first = Math.max(0, lamps.findIndex(l => l.s >= s - BEHIND))
    // Each light takes over the next lamp ahead when the first one is far enough behind; both are dark then, so that nothing jumps.
    const from = first ? lamps[first - 1].s : -Infinity, begun = lamps.length ? (s - BEHIND - from) / (lamps[first].s - from) : 0
    for (let i = first; i < first + LIT; i++) {
      const o = this.street[i % LIT], l = lamps[i]
      if (!l) { o.intensity = 0; continue }
      o.position.set(l.x, l.z - .3, -l.y)
      const share = i === first ? (l.s - s + BEHIND) / 24 : i === first + LIT - 1 && first ? begun : 1
      o.intensity = 130 * this.power * Math.min(1, Math.max(0, share))
    }
  }
}

/** Lets a material for walls show windows, dark by day and partly lit at night; where they are is in `rooms` (model/facades.ts). */
export function withWindows(m: THREE.MeshLambertMaterial) {
  m.onBeforeCompile = s => {
    s.uniforms.uGlow = windows.glow; s.uniforms.uShare = windows.share
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute vec4 rooms; varying vec2 vRoom; flat varying vec2 vHouse;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      vRoom = rooms.xy / ${FINE}.; vHouse = rooms.zw;`)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vRoom; flat varying vec2 vHouse; uniform float uGlow, uShare;
      float dice(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec2 w = max(fwidth(vRoom), 1e-4), cell = floor(vRoom), at = fract(vRoom);
      float away = smoothstep(.35, .9, max(w.x, w.y)), there = vHouse.x > 0. ? step(0., vRoom.y) * step(vRoom.y, vHouse.x) : 0.;
      vec2 edge = smoothstep(vec2(.28, .3) - w, vec2(.28, .3) + w, at) * (1. - smoothstep(vec2(.72, .78) - w, vec2(.72, .78) + w, at));
      float pane = edge.x * edge.y * there;
      // far away single windows would flicker: show their average
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.09, .115, .14), .62 * mix(pane, .21 * there, away));`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      if (uGlow > 0.) {
        float r = dice(cell + vHouse.y * vec2(7., 13.)), lit = mix(step(r, uShare) * pane, uShare * .21 * there, away);
        vec3 tint = mix(vec3(1., .62, .27), vec3(1., .86, .62), fract(r * 91.7));
        totalEmissiveRadiance += tint * (.55 + .45 * fract(r * 37.3)) * lit * uGlow;
      }`)
  }
  return m
}
