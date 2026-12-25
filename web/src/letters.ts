// Solid letters for signs and vehicle numbers.
import { Font } from 'three/addons/loaders/FontLoader.js'
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js'
import fontData from './signfont.json'

const font = new Font(fontData as unknown as ConstructorParameters<typeof Font>[0])

/** Text centred on the origin, readable from +z. */
export function textGeometry(text: string, size: number, depth: number) {
  const g = new TextGeometry(text, { font, size, depth, curveSegments: 4 })
  g.computeBoundingBox()
  const b = g.boundingBox!
  return g.translate(-(b.min.x + b.max.x) / 2, -size * .36, -depth / 2)
}
