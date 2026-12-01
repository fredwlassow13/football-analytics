import {graphic} from './field.js';

const choices = {
  contrast: {home:'#174d9a', away:'#a13e0a', mixed:'#30353a'},
  classic: {home:'#006964', away:'#4654a1', mixed:'#30353a'},
  monochrome: {home:'#000000', away:'#24272b', mixed:'#24272b'},
};
const storageKey = 'mesa-tatica:map-palette';

export function readPalette() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (Object.hasOwn(choices, saved)) return saved;
  } catch {
    // The selector also works when browser storage is unavailable.
  }
  return 'contrast';
}

export function savePalette(name) {
  try {
    localStorage.setItem(storageKey, name);
  } catch {
    // Keep the selection for this visit.
  }
}

export function mapStyle(name, side) {
  const color = choices[name][side];
  return {color, hollow:name === 'monochrome' && side === 'away', double:side === 'mixed'};
}

export function mapCircle(style, attrs, {unknown = false, border = .35} = {}) {
  const hollow = style.hollow || unknown;
  return graphic('circle', {...attrs, fill:hollow ? '#fff' : style.color,
    stroke:hollow ? style.color : '#fff', 'stroke-width':border});
}

export function mixedOutline({cx, cy, r}, inset = .49) {
  return graphic('circle', {cx, cy, r:Math.max(.1, r - inset), fill:'none',
    stroke:'#fff', 'stroke-width':.22, 'pointer-events':'none'});
}
