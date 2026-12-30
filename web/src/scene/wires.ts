// Thin wires. WebGL draws every line one pixel wide at any distance, which makes a wire far away much thicker than it is.
// So it becomes the more transparent, the smaller the part of the pixel that the real wire would fill.
import * as THREE from 'three'

/** Height of the picture in pixels of the canvas. */
export const pixels = { value: 1080 }

/** thick: m. */
export function wireMaterial(thick: number): THREE.LineBasicMaterial {
  const m = new THREE.LineBasicMaterial({ color: '#24272b', transparent: true, depthWrite: false })
  m.onBeforeCompile = s => {
    s.uniforms.pixels = pixels
    s.uniforms.thick = { value: thick }
    s.vertexShader = s.vertexShader.replace('void main() {', 'uniform float pixels, thick; varying float filled;\nvoid main() {')
      .replace('#include <project_vertex>', '#include <project_vertex>\n  filled = thick * projectionMatrix[1][1] * pixels * .5 / max(.1, gl_Position.w);')
    // The picture is mixed in encoded colours, where the same share of a dark wire looks darker than in light: hence the power.
    s.fragmentShader = s.fragmentShader.replace('void main() {', 'varying float filled;\nvoid main() {')
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\n  gl_FragColor.a *= 1. - pow(1. - min(.999, filled), .45);')
  }
  return m
}
