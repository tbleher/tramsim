// The bellows of a joint: one skin from section to section that bends with them, so that no gap opens in a curve.
import * as THREE from 'three'

const COUNT = 9                       // folds

/** Its meshes belong into the front section, in whose frame everything is measured; +z is behind. */
export class Bellows {
  readonly meshes: THREE.Mesh[]
  private rings: THREE.Vector3[][]
  private q = new THREE.Quaternion(0, 0, 0, 0)
  private p = new THREE.Vector3()

  /** from: end of the front section, joint: where it bends, to: beginning of the rear section, in its own frame;
   *  outline: x and y, seen from behind, against the clock; materials: outside and inside. */
  constructor(private from: number, private joint: number, private to: number, private outline: [number, number][], color: string, materials: [THREE.Material, THREE.Material]) {
    this.rings = Array.from({ length: 2 * COUNT + 1 }, () => outline.map(() => new THREE.Vector3()))
    const n = 2 * COUNT * outline.length * 18, c = new THREE.Color(color).toArray()
    this.meshes = materials.map(material => {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n), 3)).setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n), 3))
      g.setAttribute('color', new THREE.BufferAttribute(Float32Array.from({ length: n }, (_, i) => c[i % 3]), 3))
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.6, joint), 3)
      const m = new THREE.Mesh(g, material)
      m.castShadow = m.receiveShadow = true
      return m
    })
  }

  /** Stretch it between the sections as they stand now. */
  bend(front: THREE.Object3D, rear: THREE.Object3D) {
    const back = front.quaternion.clone().invert(), q = back.clone().multiply(rear.quaternion)
    const end = new THREE.Vector3(0, 0, this.to).applyQuaternion(rear.quaternion).add(rear.position).sub(front.position).applyQuaternion(back)
    if (Math.abs(q.dot(this.q)) > 1 - 1e-9 && end.distanceTo(this.p) < .001) return
    this.q.copy(q); this.p.copy(end)
    const n = this.rings.length - 1, m = this.outline.length, bottom = this.outline[0][1], at = new THREE.Vector3(), turn = new THREE.Quaternion()
    this.meshes.forEach((mesh, inside) => {
      this.rings.forEach((ring, i) => {
        const u = i / n, inset = (i % 2 ? .09 : .02) + inside * .025
        at.set(0, 0, this.from * (1 - u) ** 2 + this.joint * 2 * u * (1 - u)).addScaledVector(end, u * u)
        turn.identity().slerp(q, u)
        ring.forEach((v, k) => {
          const [x, y] = this.outline[k]
          v.set(x - Math.sign(x) * inset, y > bottom ? y - inset : y + inset / 2, 0).applyQuaternion(turn).add(at)
        })
      })
      const pos = mesh.geometry.attributes.position as THREE.BufferAttribute
      let k = 0
      for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
        const p = this.rings[i], r = this.rings[i + 1], l = (j + 1) % m
        for (const v of inside ? [p[j], r[l], p[l], p[j], r[j], r[l]] : [p[j], p[l], r[l], p[j], r[l], r[j]]) pos.setXYZ(k++, v.x, v.y, v.z)
      }
      pos.needsUpdate = true
      mesh.geometry.computeVertexNormals()
    })
  }
}
