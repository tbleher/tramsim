// Sky, haze, sun and the lamps in the street, for any time of the day.
import * as THREE from 'three'
import { SunLight } from 'three/addons/lights/SunLight.js'
import { lampsAt, lightAt, sunAt, windowsAt } from '../model/daylight.ts'
import { cabin } from '../vehicles/ptype.ts'
import type { Ride } from '../model/ride.ts'
import type { Vehicle } from '../vehicles/tram.ts'

const SPACING = 32, HEIGHT = 7.3      // street lamps hang from cross wires above the overhead line
const LIT = 8, BEHIND = 48            // only the nearest lamps really light the street
const SHADOWS = 600                   // m from the camera
const BULB_ON = new THREE.Color('#ffe2ae'), BULB_OFF = new THREE.Color('#c9ccca')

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
  private bulb = new THREE.MeshBasicMaterial({ color: BULB_OFF })
  private wire = new THREE.LineBasicMaterial({ color: '#24272b' })
  private lamps?: THREE.Group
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

  /** Lamps above the track of a ride. */
  setRide(ride: Ride) {
    this.last = NaN
    if (this.lamps) {
      this.lamps.removeFromParent()
      for (const o of this.lamps.children as (THREE.InstancedMesh | THREE.LineSegments)[]) { o.geometry.dispose(); if (o instanceof THREE.InstancedMesh) o.dispose() }
    }
    const n = Math.floor(ride.length / SPACING), g = this.lamps = new THREE.Group()
    const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(.27, 10, 5).scale(1, .55, 1), this.bulb, n), m = new THREE.Matrix4(), span: number[] = []
    for (let i = 0; i < n; i++) {
      const s = (i + .5) * SPACING, p = ride.point(s), a = ride.point(s - 1), b = ride.point(s + 1), l = Math.hypot(b.x - a.x, b.y - a.y) || 1
      bulbs.setMatrixAt(i, m.makeTranslation(p.x, p.z + HEIGHT, -p.y))
      const x = (b.y - a.y) / l, y = -(b.x - a.x) / l
      for (const [from, to] of [[-9, 0], [0, 9]]) for (const k of [from, to]) span.push(p.x + x * k, p.z + HEIGHT + .15 + Math.abs(k) * .08, -(p.y + y * k))
    }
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
    this.bulb.color.lerpColors(BULB_OFF, BULB_ON, this.power).multiplyScalar(night ? 1 : Math.min(1, .4 + l.ambient / 4))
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

  /** Moves sun and lamps along with the tram. */
  follow(ride: Ride, s: number) {
    if (!this.power) return
    const n = Math.floor(ride.length / SPACING), first = Math.ceil((s - BEHIND) / SPACING - .5)
    for (let i = first; i < first + LIT; i++) {
      const o = this.street[((i % LIT) + LIT) % LIT], at = (i + .5) * SPACING, q = ride.point(at), d = at - s
      o.position.set(q.x, q.z + HEIGHT - .3, -q.y)
      // fade at both ends of the lit stretch, so that no lamp jumps
      const edge = Math.min(d + BEHIND, LIT * SPACING - BEHIND - d) / 24
      o.intensity = i < 0 || i >= n ? 0 : 130 * this.power * Math.min(1, Math.max(0, edge))
    }
  }
}

/** Lets a material for walls show lit windows at night. */
export function withWindows(m: THREE.MeshLambertMaterial) {
  m.onBeforeCompile = s => {
    s.uniforms.uGlow = windows.glow; s.uniforms.uShare = windows.share
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt; flat varying vec3 vWall;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = position; vWall = normal;')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vAt; flat varying vec3 vWall; uniform float uGlow, uShare;
      float dice(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      if (uGlow > 0.) {
        vec2 along = normalize(vec2(-vWall.z, vWall.x) + 1e-6);
        vec2 at = vec2(dot(vAt.xz, along) / 2.7, vAt.y / 3.2), w = max(fwidth(at), 1e-4), cell = floor(at), f = fract(at);
        vec2 pane = smoothstep(vec2(.28, .3) - w, vec2(.28, .3) + w, f) * (1. - smoothstep(vec2(.72, .78) - w, vec2(.72, .78) + w, f));
        float r = dice(cell), lit = step(r, uShare) * pane.x * pane.y;
        // far away single windows would flicker: show their average
        lit = mix(lit, uShare * .21, smoothstep(.35, .9, max(w.x, w.y)));
        vec3 tint = mix(vec3(1., .62, .27), vec3(1., .86, .62), fract(r * 91.7));
        totalEmissiveRadiance += tint * (.55 + .45 * fract(r * 37.3)) * lit * uGlow * step(abs(vWall.y), .1);
      }`)
  }
  return m
}
