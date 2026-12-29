// Entrances of the underground: one looks down the stairs although nothing is dug out. The shader of a flat lid over the opening traces what one would see.
import * as THREE from 'three'
import { windows } from './atmosphere.ts'

/** Kinds as in tools/tramdata/entrances.py. */
export const STAIRS = 9, MOVING = 10, LIFT = 11, SIGN = 12

const DEEP = '3.1', SLOPE = '.56'         // m down to the passage, and how steep the stairs are

/** Corners of the lid carry: where they are in the opening (down the stairs, across), its length and width, the direction down, and the width of the escalators. */
const lid = new THREE.MeshLambertMaterial({ color: '#ffffff' })
lid.onBeforeCompile = s => {
  s.uniforms.uGlow = windows.glow
  s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
    attribute vec4 pit; attribute vec3 down; varying vec2 vIn; flat varying vec2 vSize; flat varying vec3 vDown; varying vec3 vRay;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
    vIn = pit.xy; vSize = pit.zw; vDown = down; vRay = (modelMatrix * vec4(position, 1.)).xyz - cameraPosition;`)
  s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
    varying vec2 vIn; flat varying vec2 vSize; flat varying vec3 vDown; varying vec3 vRay; uniform float uGlow;
    float line(float v, float at, float w) { float f = fwidth(v) + 1e-4; return smoothstep(at - f, at + f, v) * (1. - smoothstep(at + w - f, at + w + f, v)); }`)
    .replace('#include <color_fragment>', `#include <color_fragment>
    float glowing = 0.;
    {
      vec3 d = vec3(dot(vRay.xz, vDown.xy), vRay.y, dot(vRay.xz, vec2(-vDown.y, vDown.x)));    // down the stairs, up, across
      float far = 1e6, steps = -d.y - ${SLOPE} * d.x > 1e-5 ? ${SLOPE} * vIn.x / (-d.y - ${SLOPE} * d.x) : far;
      float ground = d.y < -1e-5 ? ${DEEP} / -d.y : far, side = d.z > 1e-5 ? (vSize.y - vIn.y) / d.z : d.z < -1e-5 ? -vIn.y / d.z : far;
      float end = d.x > 1e-5 ? (vSize.x - vIn.x) / d.x : d.x < -1e-5 ? vIn.x / -d.x : far;
      float floorAt = min(steps, ground), t = min(floorAt, min(side, end));
      vec3 p = vec3(vIn.x, 0., vIn.y) + d * t, c;
      float px = fwidth(p.x), pz = fwidth(p.z);
      if (t == end && d.x > 0. && p.y < -.75) { c = vec3(.035, .034, .03); glowing = .5; }                // the passage goes on below
      else if (t == side || t == end) {
        vec2 q = t == side ? p.xy : p.zy;                                                                 // large slabs
        vec2 f = fract(q / vec2(1.2, .8)), w = fwidth(q) + .012;
        c = vec3(.5, .49, .46) * (1. - .22 * max(1. - step(w.x, f.x * 1.2), 1. - step(w.y, f.y * .8)));
        float rail = p.y + ${SLOPE} * p.x;                                                                // handrail along the stairs
        if (t == side && steps < far) c = mix(c, vec3(.62, .64, .65), line(rail, .85, .06));
        glowing = .35;
      } else {
        float n = p.x / .3, f = fract(n), blur = smoothstep(.25, .7, px / .3);
        c = mix(mix(vec3(.2), vec3(.5, .49, .47), smoothstep(.0, .3, f)), vec3(.42), blur);
        if (p.z < vDown.z) {                                                                              // escalators, side by side
          float each = vDown.z / max(1., floor(vDown.z / 1.4 + .3)), a = abs(fract(p.z / each) - .5) * each, belt = smoothstep(each / 2. - .3 - pz, each / 2. - .3 + pz, a);
          c = mix(mix(vec3(.1), vec3(.2), mix(step(.3, f), .6, blur)), mix(vec3(.5, .52, .54), vec3(.04), smoothstep(each / 2. - .12 - pz, each / 2. - .12 + pz, a) ), belt);
        }
        if (floorAt == ground && ground < steps) c = vec3(.33, .32, .3);
        glowing = .35;
      }
      float dim = exp(p.y * .42);                                                                        // less sky further down
      diffuseColor.rgb = c * dim;
      glowing *= 1. - dim * .8;
    }`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
    totalEmissiveRadiance += (diffuseColor.rgb + vec3(.02)) * vec3(1., .9, .72) * glowing * (.6 + 2.2 * uGlow);`)
}
const blue = new THREE.MeshBasicMaterial({ vertexColors: true })
export const signs = blue

/** The lids of all openings of a chunk; things: x, y, z, kind, direction in degrees, length, width as in furniture.ts. */
export function lids(things: Float32Array, size: number): THREE.Mesh | undefined {
  const pos: number[] = [], pit: number[] = [], down: number[] = [], normal: number[] = []
  for (let i = 0; i < things.length; i += size) {
    const [x, y, z, kind, deg, long, wide] = things.subarray(i, i + 7), r = deg * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r)
    if (kind !== STAIRS && kind !== MOVING) continue
    const moving = kind === MOVING ? Math.max(1.4, Math.min(2.8, wide - 1.6)) : 0
    for (const [u, v] of [[0, 0], [1, 1], [1, 0], [0, 0], [0, 1], [1, 1]]) {
      const a = (u - .5) * long, b = (v - .5) * wide               // down the stairs, and to the right of that
      pos.push(x + a * cos + b * sin, y + .04, z - a * sin + b * cos)
      pit.push(u * long, v * wide, long, wide); down.push(cos, -sin, moving); normal.push(0, 1, 0)
    }
  }
  if (!pos.length) return
  const g = new THREE.BufferGeometry(), put = (name: string, a: number[], n: number) => g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(a), n))
  put('position', pos, 3); put('normal', normal, 3); put('pit', pit, 4); put('down', down, 3)
  const o = new THREE.Mesh(g, lid)
  o.receiveShadow = true
  return o
}
