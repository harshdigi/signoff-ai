// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import ideCss from '../renderer/src/assets/ide.css?raw'
import looksCss from '../renderer/src/assets/looks.css?raw'
import mainCss from '../renderer/src/assets/main.css?raw'
import visualsCss from '../renderer/src/assets/visuals.css?raw'
import { houseOf, type House } from '../shared/look-gate'

// The house's side of the look gate (shared/look-gate.ts), read from the app's own stylesheets, bundled as text:
// the token values of assets/main.css and every text-on-fill rule of the four files (visuals.css: visual blocks).
// So a rule added to the CSS is checked against every look without anything to keep in step by hand.
// - Not loaded by tests: vitest hands back '' for a stylesheet, also as ?raw. Tests read the same files from disk
//   (looks.test.ts); the build is checked by looking for the tokens in out/main.
// - A build that did not bundle the text throws here, instead of a gate that refuses every look.
export const HOUSE_FILES = ['main.css', 'ide.css', 'looks.css', 'visuals.css'] as const
let house: House | null = null
export function theHouse(): House {
  if (house) return house
  const built = houseOf([{ file: HOUSE_FILES[0], css: mainCss }, { file: HOUSE_FILES[1], css: ideCss }, { file: HOUSE_FILES[2], css: looksCss }, { file: HOUSE_FILES[3], css: visualsCss }])
  if (!built.tokens.light['--page'] || !built.fills.length) throw new Error('looks: the app\'s stylesheets were not bundled as text, so no look can be checked')
  house = built
  return house
}
