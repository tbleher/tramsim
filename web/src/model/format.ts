// Reads the chunk files written by tools/tramdata/chunks.py; described in docs/data-format.md.

export interface Index {
  version: string
  origin: [east: number, north: number]     // UTM 32 position of the local zero point
  chunk: number; cell: number; grid: number; q: number; kinds: string[]
  colours?: string[]        // of walls and roofs, as far as the map knows them
  lines: { line: string; color: string; headsign: string; file: string; times: string; from: string; to: string; minutes: number; stops: string[]; at: [x: number, y: number][]; cells: number[]; bus?: boolean; solo?: boolean; mini?: boolean; regional?: boolean }[]
  chunks: [number, number, number][]
}
// cells: x, y, x, y, ... of the squares of `cell` metres that the line runs through
/** Post with name plates; metres from the corner and the base of the chunk, street direction in degrees from east. */
/** Name board on a facade; z is its lower edge, facing the direction it looks to, in degrees from east. */
export type ShopSign = [x: number, y: number, z: number, facing: number, width: number, name: string, kind: number]
/** Plate with the number of a house: its middle, and the direction it looks to in degrees from east. */
export type HouseNumber = [x: number, y: number, z: number, facing: number, number: string]
export type StreetSign = [x: number, y: number, z: number, plates: [name: string, angle: number][]]
/** Memorial, work of art or fountain: kind, direction of its front in degrees from east, length along the front, depth and height in m, and what the board says. */
export type Landmark = [x: number, y: number, z: number, kind: number, facing: number, length: number, width: number, height: number, title: string, more: string, text: string]
export interface ChunkHead {
  base: number
  runs: number[]
  ground: [kind: number, width: number, ...rings: number[][]][]
  signs?: StreetSign[]
  shops?: ShopSign[]
  numbers?: HouseNumber[]
  landmarks?: Landmark[]
  barriers?: number[]       // number of points, kind, height and thickness in cm of each hedge, fence and wall
  sections: Record<string, [offset: number, bytes: number]>
}

export async function unpack(res: Response): Promise<ArrayBuffer> {
  const buf = await res.arrayBuffer(), b = new Uint8Array(buf)
  // Some servers label the file as gzip, and then the browser has already unpacked it.
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}

export function parseChunk(buf: ArrayBuffer) {
  const text = new TextDecoder()
  if (text.decode(new Uint8Array(buf, 0, 4)) !== 'TSC1') throw new Error('not a chunk file')
  const n = new DataView(buf).getUint32(4, true)
  const head: ChunkHead = JSON.parse(text.decode(new Uint8Array(buf, 8, n)))
  const get = <T>(type: { new(b: ArrayBuffer, o: number, n: number): T; BYTES_PER_ELEMENT: number }, name: string): T => {
    const [o, len] = head.sections[name] ?? [0, 0]
    return new type(buf, 8 + n + o, len / type.BYTES_PER_ELEMENT)
  }
  return { head, i16: (s: string) => get(Int16Array, s), u32: (s: string) => get(Uint32Array, s), u8: (s: string) => get(Uint8Array, s) }
}
