// Dimensions of the modern tram along the track, in metres, from the data sheet of Siemens. Pure, so that tests can read them.
export const NOSE = 5.235, JOINT = 3.84                  // from a bogie to the end of the tram, and to the joint
export const GAPS = [.92, 1.5, .92]                      // length of the joints
export const LENGTH = 2 * NOSE + 6 * JOINT + GAPS[0] + GAPS[1] + GAPS[2]
/** Of the bogies, from the front. */
export const BOGIES = GAPS.reduce((at, gap) => [...at, at[at.length - 1] + 2 * JOINT + gap], [NOSE])
