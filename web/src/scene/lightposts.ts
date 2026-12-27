// The posts, boxes and lamps of the traffic lights along a ride.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { LightPlan, type CarState, type TramState } from '../model/lights.ts'
import type { Ride } from '../model/ride.ts'
import { lengthOf } from '../model/traffic.ts'

const CAR = { red: '#ff2a1c', yellow: '#ffb01f', green: '#1fe08a' }, OFF = { red: '#3a1210', yellow: '#3a2a0c', green: '#0c3022' }
const CAR_LIT: Record<CarState, (keyof typeof CAR)[]> = { green: ['green'], yellow: ['yellow'], red: ['red'], redyellow: ['red', 'yellow'] }
const WHITE = '#ffffff', DARK = '#23272a'
const TRAM_LAMPS: TramState[] = ['stop', 'caution', 'go']      // from top to bottom
const PITCH = .27, CAR_BOTTOM = 2.3, TRAM_BOTTOM = 2.35

const box = new THREE.MeshLambertMaterial({ vertexColors: true })
const lamp = new THREE.MeshBasicMaterial()

function painted(g: THREE.BufferGeometry, color: string) {
  g = g.toNonIndexed()
  g.deleteAttribute('uv')
  const c = new THREE.Color(color), a = new Float32Array(g.attributes.position.count * 3)
  for (let i = 0; i < a.length; i += 3) c.toArray(a, i)
  return g.setAttribute('color', new THREE.BufferAttribute(a, 3))
}
/** Post with a box for three lamps; the lamps face +z. */
function post(bottom: number) {
  const h = 3 * PITCH + .06
  return mergeGeometries([
    painted(new THREE.CylinderGeometry(.05, .06, bottom + h, 8).translate(0, (bottom + h) / 2, -.16), '#7d858b'),
    painted(new THREE.BoxGeometry(.3, h, .2).translate(0, bottom + h / 2, 0), '#15181a'),
    ...[0, 1, 2].map(i => painted(new THREE.CylinderGeometry(.115, .115, .12, 14, 1, true, Math.PI / 2, Math.PI).rotateX(Math.PI / 2)
      .translate(0, bottom + .03 + (i + .5) * PITCH, .15), '#15181a')),      // hoods
  ])
}
const height = (bottom: number, fromTop: number) => bottom + .03 + (2.5 - fromTop) * PITCH

export class TrafficLights {
  readonly root = new THREE.Group()
  private plan: LightPlan
  private ride: Ride
  private shown: string[] = []
  private carLamps: THREE.InstancedMesh
  private tramLamps: THREE.InstancedMesh
  private firstCar: number[] = []

  constructor(ride: Ride) {
    const lights = ride.data.lights ?? [], cars = lights.flatMap(l => l.cars), m = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1)
    this.ride = ride
    this.plan = new LightPlan(lights, ride, lengthOf(ride.data))
    const up = new THREE.Vector3(0, 1, 0), turn = new THREE.Quaternion(), roll = new THREE.Quaternion(), out = new THREE.Vector3(0, 0, 1)
    const carPosts = new THREE.InstancedMesh(post(CAR_BOTTOM), box, cars.length), tramPosts = new THREE.InstancedMesh(post(TRAM_BOTTOM), box, lights.length)
    this.carLamps = new THREE.InstancedMesh(new THREE.CircleGeometry(.1, 16), lamp, 3 * cars.length)
    this.tramLamps = new THREE.InstancedMesh(new THREE.PlaneGeometry(.045, .19), lamp, 3 * lights.length)

    // facing back along the direction of travel
    const face = (dx: number, dy: number) => turn.setFromAxisAngle(up, Math.atan2(-dx, dy))
    const v = new THREE.Vector3(), ahead = new THREE.Vector3()
    cars.forEach(([x, y, z, heading], i) => {
      const a = heading * Math.PI / 180
      face(Math.cos(a), Math.sin(a))
      carPosts.setMatrixAt(i, m.compose(v.set(x, z, -y), turn, one))
      ahead.copy(out).applyQuaternion(turn).multiplyScalar(.105)
      for (let k = 0; k < 3; k++) this.carLamps.setMatrixAt(3 * i + k, m.compose(v.set(x, z + height(CAR_BOTTOM, k), -y).add(ahead), turn, one))
    })
    lights.forEach((l, i) => {
      this.firstCar.push(i ? this.firstCar[i - 1] + lights[i - 1].cars.length : 0)
      const p = ride.point(l.s - 1), q = ride.point(l.s + 1), [x, y, z] = l.at
      face(q.x - p.x, q.y - p.y)
      tramPosts.setMatrixAt(i, m.compose(v.set(x, z, -y), turn, one))
      ahead.copy(out).applyQuaternion(turn).multiplyScalar(.105)
      // German tram signals: bar across = halt, dot = prepare to halt, upright or slanted bar = go
      const angle = [Math.PI / 2, 0, l.turn * Math.PI / 4]
      for (let k = 0; k < 3; k++) {
        roll.setFromAxisAngle(out, angle[k])
        this.tramLamps.setMatrixAt(3 * i + k, m.compose(v.set(x, z + height(TRAM_BOTTOM, k), -y).add(ahead), turn.clone().multiply(roll), k === 1 ? new THREE.Vector3(1.6, .38, 1) : one))
      }
    })
    if (ride.data.bus) tramPosts.count = this.tramLamps.count = 0        // a bus obeys the lights of the road
    this.root.add(carPosts, tramPosts, this.carLamps, this.tramLamps)
    this.update(0)
  }

  /** Take the other trams into account. */
  setTraffic(passes: [number, number][][]) { this.plan = new LightPlan(this.plan.lights, this.ride, lengthOf(this.ride.data), passes) }

  update(t: number) {
    const c = new THREE.Color()
    this.plan.lights.forEach((l, i) => {
      const p = this.plan.at(i, t), key = `${p.tram} ${p.cross} ${p.along}`
      if (this.shown[i] === key) return
      this.shown[i] = key
      TRAM_LAMPS.forEach((state, k) => this.tramLamps.setColorAt(3 * i + k, c.set(state === p.tram ? WHITE : DARK)))
      l.cars.forEach(([, , , , parallel], j) => (['red', 'yellow', 'green'] as const).forEach((lens, k) =>
        this.carLamps.setColorAt(3 * (this.firstCar[i] + j) + k, c.set(CAR_LIT[parallel ? p.along : p.cross].includes(lens) ? CAR[lens] : OFF[lens]))))
      for (const o of [this.carLamps, this.tramLamps]) if (o.instanceColor) o.instanceColor.needsUpdate = true
    })
  }

  dispose() {
    for (const o of this.root.children) if (o instanceof THREE.InstancedMesh) { o.geometry.dispose(); o.dispose() }
  }
}
