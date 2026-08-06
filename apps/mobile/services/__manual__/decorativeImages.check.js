const assert = require('assert');
const { isDecorativeImage } = require('../calculations/decorativeImages');

function check(name, fn) {
  try {
    fn();
    console.log(`ok ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`, error.message);
    process.exitCode = 1;
  }
}

check('tiny image is decorative', () => {
  assert.strictEqual(isDecorativeImage({ width: 20, height: 20, alt: '' }), true);
});

check('content image with alt in root is kept', () => {
  assert.strictEqual(
    isDecorativeImage({ width: 200, height: 120, alt: 'Photo article' }, { inReadingRoot: true }),
    false
  );
});

console.log('decorativeImages.check done');
