/**
 * The composer's icons (S2 12.6): agent-sesh-manager's 16 by 16 pixel grids, drawn as one SVG
 * path of unit squares in `currentColor`, so that the theme's variables colour them.
 */

const SVG = 'http://www.w3.org/2000/svg';

/** @type {Readonly<Record<string, readonly string[]>>} */
const GRIDS = {
  mode: [
    '................',
    '................',
    '................',
    '................',
    '.....######.....',
    '...##########...',
    '..###......###..',
    '.###........###.',
    '.##......##..##.',
    '.##.....###..##.',
    '.##....###...##.',
    '.##...####...##.',
    '................',
    '................',
    '................',
    '................',
  ],
  model: [
    '................',
    '.......##.......',
    '.......##.......',
    '.......##.......',
    '......####......',
    '......####......',
    '....########....',
    '.##############.',
    '.##############.',
    '....########....',
    '......####......',
    '......####......',
    '.......##.......',
    '.......##.......',
    '.......##.......',
    '................',
  ],
  'chevron-up': [
    '................',
    '................',
    '................',
    '................',
    '................',
    '.......##.......',
    '......####......',
    '.....######.....',
    '....###..###....',
    '...###....###...',
    '...##......##...',
    '................',
    '................',
    '................',
    '................',
    '................',
  ],
  send: [
    '................',
    '................',
    '.......##.......',
    '......####......',
    '.....######.....',
    '....###..###....',
    '...###.##.###...',
    '..###..##..###..',
    '.......##.......',
    '.......##.......',
    '.......##.......',
    '.......##.......',
    '.......##.......',
    '.......##.......',
    '................',
    '................',
  ],
  check: [
    '................',
    '................',
    '................',
    '................',
    '............##..',
    '...........###..',
    '..........###...',
    '.##......###....',
    '.###....###.....',
    '..###..###......',
    '...######.......',
    '....####........',
    '.....##.........',
    '................',
    '................',
    '................',
  ],
};

/**
 * The path of a grid's `#` cells, one square each.
 * @param {readonly string[]} rows
 * @returns {string}
 */
export function gridPath(rows) {
  return rows
    .flatMap((row, y) =>
      [...row].flatMap((cell, x) => (cell === '#' ? [`M${x} ${y}h1v1h-1z`] : [])),
    )
    .join('');
}

/**
 * An icon of the grid `name`, hidden from assistive technology (its button has the name).
 * @param {'mode' | 'model' | 'chevron-up' | 'send' | 'check'} name
 * @returns {SVGSVGElement}
 */
export function icon(name) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `composer-icon composer-icon-${name}`);
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', gridPath(GRIDS[name] ?? []));
  path.setAttribute('fill', 'currentColor');
  svg.appendChild(path);
  return svg;
}
