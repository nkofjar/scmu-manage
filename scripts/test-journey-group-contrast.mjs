import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';

// Source-only regression: no app startup, environment loading, network or database.
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const colors = require('tailwindcss/colors');
const postcss = require('postcss');
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const source = read('../frontend/src/pages/Shipments/JourneyImportGroups.jsx');
const warning = source.match(/<p className="([^"]+)">\{t\('Tahun B\/L hanya saran periode\./);
assert(warning, 'the new-journey period warning remains present');
const textClass = warning[1].split(/\s+/).find(token => /^text-amber-\d+$/.test(token));
assert(textClass, 'the period warning retains its amber semantic color');
const shade = textClass.match(/\d+$/)[0];
const darkForeground = colors.amber[shade];
assert(darkForeground, `known Tailwind color for ${textClass}`);

const base = postcss.parse(read('../frontend/src/index.css'));
const workspace = postcss.parse(read('../frontend/src/styles/workspace.css'));
let darkSurface;
base.walkRules(':root', rule => rule.walkDecls('--color-surface', declaration => {
  darkSurface = declaration.value;
}));
assert(darkSurface, 'the current dark card surface is known');
let lightForeground = darkForeground;
workspace.walkRules(rule => {
  if (rule.selector.includes('.app-workspace') && rule.selector.includes(`.${textClass}`)) {
    rule.walkDecls('color', declaration => { lightForeground = declaration.value; });
  }
});

function luminance(hex) {
  assert.match(hex, /^#[\da-f]{6}$/i, 'contrast checks require explicit opaque RGB colors');
  const linear = hex.slice(1).match(/../g).map(channel => {
    const value = parseInt(channel, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}
const scenarios = [
  ['white card', lightForeground, '#ffffff'],
  ['light warning surface', lightForeground, colors.amber[50]],
  ['current dark card', darkForeground, darkSurface],
];
const results = scenarios.map(([name, foreground, background]) => {
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  const ratio = (values[0] + 0.05) / (values[1] + 0.05);
  console.log(`${name}: ${foreground} on ${background} = ${ratio.toFixed(4)}:1`);
  return {name, ratio};
});
for (const {name, ratio} of results) {
  assert(ratio >= 4.5, `${name}: period-warning small text must reach WCAG AA 4.5:1, got ${ratio.toFixed(4)}:1`);
}
console.log('PASS: journey-group warning contrast meets 4.5:1 in all 3 source-derived scenarios');
