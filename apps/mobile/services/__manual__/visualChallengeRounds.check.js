/**
 * The visual challenge's rounds have to be solvable, and the sentence has to be
 * true.
 *
 * WHY THIS EXISTS. Each round is a French sentence making positional claims
 * about six shapes given as raw coordinates. Nothing about reading either half
 * tells you whether they agree — a triangle that the sentence puts "above the
 * red square" and the coordinates put below it produces a round with no correct
 * answer, and the only symptom is a player tapping every shape until the timer
 * runs out. That failure then arrives in the data as a genuine-looking "did not
 * find it", which is worse than a crash: it is a wrong measurement that nobody
 * can distinguish from a real one.
 *
 * So every relational clause in every sentence is declared as a `claim` beside
 * the geometry, and asserted here against the actual numbers.
 */

const assert = require('assert');
const {
  ROUNDS,
  VB,
  boundsOf,
  centreOf,
  areaOf,
  shapeAt,
} = require('../../components/mini-games/calculations/visualChallengeRounds');

const byId = (round, id) => {
  const shape = round.shapes.find((s) => s.id === id);
  assert.ok(shape, `round "${round.shape}": no shape with id ${id}`);
  return shape;
};

ROUNDS.forEach((round, index) => {
  const where = `round ${index + 1} (${round.shape})`;

  // --- exactly one target, and it is findable ------------------------------
  const targets = round.shapes.filter((s) => s.target);
  assert.strictEqual(targets.length, 1, `${where}: expected exactly 1 target, got ${targets.length}`);
  const target = targets[0];

  assert.ok(round.timeLimitMs > 0, `${where}: needs a time limit`);
  assert.ok(round.parts.some((p) => p.tone), `${where}: the sentence names no shape colour`);

  // --- every shape is inside the canvas -------------------------------------
  round.shapes.forEach((shape) => {
    const b = boundsOf(shape);
    assert.ok(
      b.minX >= 0 && b.minY >= 0 && b.maxX <= VB && b.maxY <= VB,
      `${where}: ${shape.label} runs outside the ${VB}×${VB} canvas`
    );
  });

  // --- tapping a shape's centre selects THAT shape ---------------------------
  // This is what the first shipped version got wrong in a different way: taps
  // were bound per SVG element and never fired at all. Hit-testing means the
  // ordering matters, so assert every shape is actually reachable.
  round.shapes.forEach((shape) => {
    const c = centreOf(shape);
    const hit = shapeAt(round, c.x, c.y);
    assert.ok(hit, `${where}: tapping the centre of ${shape.label} hits nothing`);
    assert.strictEqual(hit.id, shape.id, `${where}: tapping ${shape.label} selects ${hit.label} instead`);
  });

  // --- empty canvas is not a wrong answer ------------------------------------
  const corner = shapeAt(round, 1, VB - 1);
  assert.ok(corner === null || corner === undefined, `${where}: the bottom-left corner is not empty`);

  // --- colour alone must never identify the target ---------------------------
  const sameTone = round.shapes.filter((s) => s.tone === target.tone);
  assert.ok(
    sameTone.length >= 2,
    `${where}: ${target.label} is the only ${target.tone} shape, so its colour alone gives it away`
  );

  // --- every clause the sentence makes is true of the coordinates -------------
  round.claims.forEach((claim) => {
    if (claim.above) {
      const a = centreOf(byId(round, claim.of));
      const b = centreOf(byId(round, claim.above));
      assert.ok(a.y < b.y, `${where}: "${claim.of} above ${claim.above}" is false (${a.y} vs ${b.y})`);
    }
    if (claim.below) {
      const a = centreOf(byId(round, claim.of));
      const b = centreOf(byId(round, claim.below));
      assert.ok(a.y > b.y, `${where}: "${claim.of} below ${claim.below}" is false (${a.y} vs ${b.y})`);
    }
    if (claim.rightOf) {
      const a = centreOf(byId(round, claim.of));
      const b = centreOf(byId(round, claim.rightOf));
      assert.ok(a.x > b.x, `${where}: "${claim.of} right of ${claim.rightOf}" is false (${a.x} vs ${b.x})`);
    }
    if (claim.leftOf) {
      const a = centreOf(byId(round, claim.of));
      const b = centreOf(byId(round, claim.leftOf));
      assert.ok(a.x < b.x, `${where}: "${claim.of} left of ${claim.leftOf}" is false (${a.x} vs ${b.x})`);
    }
    if (claim.smaller) {
      const small = areaOf(byId(round, claim.smaller));
      const big = areaOf(byId(round, claim.than));
      assert.ok(small < big, `${where}: "${claim.smaller}" is not smaller than "${claim.than}"`);
    }
    if (claim.between || claim.notBetween) {
      const pair = claim.between || claim.notBetween;
      const a = centreOf(byId(round, claim.of));
      const l = centreOf(byId(round, pair[0]));
      const r = centreOf(byId(round, pair[1]));
      // "Between" reads horizontally here, and only holds if the shape is also
      // roughly on their line — otherwise every shape in the middle column of
      // the canvas would qualify, including ones far above or below.
      const inX = a.x > Math.min(l.x, r.x) && a.x < Math.max(l.x, r.x);
      const bandY = Math.abs(a.y - (l.y + r.y) / 2) < 40;
      const isBetween = inX && bandY;
      if (claim.between) {
        assert.ok(isBetween, `${where}: "${claim.of}" is not between ${pair[0]} and ${pair[1]}`);
      } else {
        assert.ok(!isBetween, `${where}: "${claim.of}" IS between ${pair[0]} and ${pair[1]} — it is meant to be a decoy`);
      }
    }
  });
});

// The reading half divides accuracy by the number of rounds, so one round can
// only ever score 0 or 1. This is the assertion that stops that regressing.
assert.ok(ROUNDS.length >= 3, `the reading measurement needs at least 3 rounds to have any resolution, got ${ROUNDS.length}`);

console.log(`visualChallengeRounds.check.js: ${ROUNDS.length} rounds, all claims hold`);
