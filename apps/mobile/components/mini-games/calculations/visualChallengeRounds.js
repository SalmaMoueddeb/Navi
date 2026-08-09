/**
 * The visual challenge's rounds, and the hit-testing that reads them.
 *
 * SEPARATE FROM THE COMPONENT ON PURPOSE. Every sentence here makes a claim
 * about the geometry below it — "above the red square", "to the left of the big
 * green square", "between the green circle and the red triangle" — and those
 * claims are only true if the coordinates say so. A sentence that describes a
 * shape which is not where it says is not a hard round, it is an unsolvable
 * one, and there is no way to see that by looking at the numbers.
 *
 * So the data lives in a plain module with no React in it, and
 * `__manual__/visualChallengeRounds.check.js` asserts every relational clause
 * against the actual coordinates.
 *
 * TAPS ARE HIT-TESTED HERE, NOT BOUND PER SHAPE. react-native-svg exposes an
 * `onPress` on each element and it does not fire reliably in this app, which is
 * why the pattern detective these rounds replace wrapped its canvas in a
 * `Pressable` and tested the point itself. Same approach, same geometry
 * helpers.
 */

const { nearestEdgeDistance, pointInPolygon } = require('./patternDetectiveCalculations');

const VB = 260;

// How far outside a shape's edge still counts as having meant it. Generous on
// purpose: a near-miss is a motor result, and this game is not measuring aim.
const TAP_TOLERANCE = 8;

/**
 * THREE ROUNDS, matching what the two games this replaces used to collect.
 *
 * The first pass at this shipped the mockup's single round, and a single round
 * is not enough to measure with: the reading half scores `accuracy` as a
 * fraction of rounds, so at n=1 it can only ever be 0 or 1, and
 * `readingComfortScore` inherits that coarseness wholesale. The reading
 * challenge ran three rounds and the pattern detective four, so three here
 * restores the reading resolution exactly and most of the search resolution.
 *
 * `timeLimitMs` shortens as the rounds go on, exactly as the pattern
 * detective's did. Running out is a real outcome and is recorded as one
 * (`found: false`), not as a missing sample — "did not find it in 16 seconds"
 * is a measurement.
 *
 * COLOUR IS NEVER LOAD-BEARING. Every round contains at least two shapes of the
 * target's colour, so hue alone can never identify it — the relational clauses
 * and the size words do. A player who cannot separate the three colours can
 * still solve all three rounds from form and position. The check file asserts
 * this property too, so a future round cannot quietly break it.
 */
const ROUNDS = [
  {
    shape: 'triangle',
    timeLimitMs: 20000,
    parts: [
      { text: 'Touche le ' },
      { text: 'petit triangle bleu', tone: 'blue' },
      { text: ', au-dessus du ' },
      { text: 'carré rouge', tone: 'red' },
      { text: ' et à droite du ' },
      { text: 'cercle vert', tone: 'green' },
      { text: '.' },
    ],
    shapes: [
      { id: 't', type: 'polygon', points: '190,60 214,100 166,100', tone: 'blue', target: true, label: 'petit triangle bleu' },
      { id: 'a', type: 'rect', x: 150, y: 150, w: 46, h: 46, tone: 'red', label: 'carré rouge' },
      { id: 'b', type: 'circle', cx: 70, cy: 90, r: 26, tone: 'green', label: 'cercle vert' },
      { id: 'c', type: 'polygon', points: '70,170 110,230 30,230', tone: 'blue', decoy: true, label: 'grand triangle bleu' },
      // Moved off the mockup's (190,180): there it overlapped the red square,
      // and being the smaller shape it won the hit test — so tapping the square
      // the sentence names as a landmark registered as tapping the green decoy.
      { id: 'd', type: 'circle', cx: 228, cy: 128, r: 15, tone: 'green', decoy: true, label: 'petit cercle vert' },
      { id: 'e', type: 'rect', x: 30, y: 40, w: 24, h: 24, tone: 'red', decoy: true, label: 'petit carré rouge' },
    ],
    // What the sentence promises, in a form the check can run.
    claims: [
      { of: 't', above: 'a' },
      { of: 't', rightOf: 'b' },
      { smaller: 't', than: 'c' },
    ],
  },
  {
    shape: 'circle',
    timeLimitMs: 18000,
    parts: [
      { text: 'Touche le ' },
      { text: 'cercle rouge', tone: 'red' },
      { text: ' placé à gauche du ' },
      { text: 'grand carré vert', tone: 'green' },
      { text: ' et sous le ' },
      { text: 'triangle bleu', tone: 'blue' },
      { text: '.' },
    ],
    shapes: [
      { id: 't', type: 'circle', cx: 70, cy: 170, r: 24, tone: 'red', target: true, label: 'cercle rouge' },
      { id: 'a', type: 'rect', x: 140, y: 140, w: 64, h: 64, tone: 'green', label: 'grand carré vert' },
      { id: 'b', type: 'polygon', points: '50,40 86,96 14,96', tone: 'blue', label: 'triangle bleu' },
      { id: 'c', type: 'circle', cx: 212, cy: 52, r: 16, tone: 'red', decoy: true, label: 'petit cercle rouge' },
      { id: 'd', type: 'rect', x: 28, y: 224, w: 24, h: 24, tone: 'green', decoy: true, label: 'petit carré vert' },
      { id: 'e', type: 'polygon', points: '204,192 226,228 182,228', tone: 'blue', decoy: true, label: 'petit triangle bleu' },
    ],
    claims: [
      { of: 't', leftOf: 'a' },
      { of: 't', below: 'b' },
      { smaller: 'd', than: 'a' },
    ],
  },
  {
    shape: 'square',
    timeLimitMs: 16000,
    parts: [
      { text: 'Touche le ' },
      { text: 'carré bleu', tone: 'blue' },
      { text: ' situé entre le ' },
      { text: 'cercle vert', tone: 'green' },
      { text: ' et le ' },
      { text: 'triangle rouge', tone: 'red' },
      { text: '.' },
    ],
    shapes: [
      { id: 't', type: 'rect', x: 110, y: 108, w: 44, h: 44, tone: 'blue', target: true, label: 'carré bleu du milieu' },
      { id: 'a', type: 'circle', cx: 42, cy: 130, r: 26, tone: 'green', label: 'cercle vert' },
      { id: 'b', type: 'polygon', points: '216,102 242,156 190,156', tone: 'red', label: 'triangle rouge' },
      { id: 'c', type: 'rect', x: 20, y: 24, w: 30, h: 30, tone: 'blue', decoy: true, label: 'carré bleu en haut à gauche' },
      { id: 'd', type: 'circle', cx: 222, cy: 232, r: 18, tone: 'green', decoy: true, label: 'petit cercle vert' },
      { id: 'e', type: 'polygon', points: '76,214 98,246 54,246', tone: 'red', decoy: true, label: 'petit triangle rouge' },
    ],
    claims: [
      { of: 't', between: ['a', 'b'] },
      { of: 'c', notBetween: ['a', 'b'] },
    ],
  },
];

/** Every shape reduced to the polygon the hit test runs against. */
function vertsOf(shape) {
  if (shape.type === 'rect') {
    return [
      { x: shape.x, y: shape.y },
      { x: shape.x + shape.w, y: shape.y },
      { x: shape.x + shape.w, y: shape.y + shape.h },
      { x: shape.x, y: shape.y + shape.h },
    ];
  }
  if (shape.type === 'polygon') {
    return shape.points.split(' ').map((pair) => {
      const [x, y] = pair.split(',').map(Number);
      return { x, y };
    });
  }
  // A circle is a distance test, but the bounding-box corners are enough for
  // the extent maths the relational checks do.
  return [
    { x: shape.cx - shape.r, y: shape.cy - shape.r },
    { x: shape.cx + shape.r, y: shape.cy - shape.r },
    { x: shape.cx + shape.r, y: shape.cy + shape.r },
    { x: shape.cx - shape.r, y: shape.cy + shape.r },
  ];
}

function boundsOf(shape) {
  const verts = vertsOf(shape);
  const xs = verts.map((p) => p.x);
  const ys = verts.map((p) => p.y);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

function centreOf(shape) {
  const b = boundsOf(shape);
  return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
}

/** Rough size, used to order overlapping shapes and to check "petit"/"grand". */
function areaOf(shape) {
  if (shape.type === 'circle') return Math.PI * shape.r * shape.r;
  if (shape.type === 'rect') return shape.w * shape.h;
  const verts = vertsOf(shape);
  let sum = 0;
  for (let i = 0, j = verts.length - 1; i < verts.length; j = i++) {
    sum += verts[j].x * verts[i].y - verts[i].x * verts[j].y;
  }
  return Math.abs(sum) / 2;
}

function hits(shape, x, y) {
  if (shape.type === 'circle') {
    return Math.hypot(x - shape.cx, y - shape.cy) <= shape.r + TAP_TOLERANCE;
  }
  const verts = vertsOf(shape);
  return pointInPolygon(x, y, verts) || nearestEdgeDistance(x, y, verts) < TAP_TOLERANCE;
}

/**
 * Which shape a tap landed on, or null for empty canvas.
 *
 * Smallest first, so a small shape sitting on top of a bigger one is reachable
 * rather than shadowed by it. Empty canvas is deliberately NOT a miss: the
 * player is looking, and a tap on the background is not a wrong answer.
 */
function shapeAt(round, x, y) {
  const ordered = [...round.shapes].sort((a, b) => areaOf(a) - areaOf(b));
  return ordered.find((shape) => hits(shape, x, y)) || null;
}

module.exports = { ROUNDS, VB, TAP_TOLERANCE, vertsOf, boundsOf, centreOf, areaOf, hits, shapeAt };
