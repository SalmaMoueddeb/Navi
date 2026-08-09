/**
 * NAVI — run every services/__manual__/*.check.js, in one command.
 *
 * WHY THIS EXISTS. The checks were hand-run only. `themeCoverage.check.js` had
 * been failing for long enough that the browser tab shipped ignoring the whole
 * accessibility token system, and nobody saw it — not because the check was
 * wrong, but because nothing ever ran it. A suite you have to remember to run is
 * a suite that reports the state of someone's memory.
 *
 * Deliberately a plain child_process loop and not a test framework: these files
 * are zero-dependency CommonJS asserting pure functions, which is what lets them
 * run without a React Native bundler. Adding jest to run them would mean adding
 * jest to run them.
 *
 * Run: npm run check
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const CHECK_DIR = path.join(__dirname, '..', 'services', '__manual__');

const files = fs
  .readdirSync(CHECK_DIR)
  .filter((name) => name.endsWith('.check.js'))
  .sort();

if (files.length === 0) {
  console.error(`No *.check.js files found in ${CHECK_DIR}`);
  process.exit(1);
}

const failed = [];

for (const file of files) {
  const label = `── ${file} ${'─'.repeat(Math.max(0, 60 - file.length))}`;
  console.log(`\n${label}`);
  try {
    // stdio inherit: the checks print their own per-assertion lines, and losing
    // those turns a failure into "something in this file broke".
    execFileSync(process.execPath, [path.join(CHECK_DIR, file)], { stdio: 'inherit' });
  } catch {
    // The child already printed its assertion. Record and keep going — knowing
    // that three checks fail is more useful than knowing that the first does.
    failed.push(file);
  }
}

console.log(`\n${'═'.repeat(64)}`);
if (failed.length > 0) {
  console.error(`FAILED (${failed.length}/${files.length}):`);
  for (const file of failed) console.error(`  - ${file}`);
  process.exit(1);
}
console.log(`All ${files.length} check files passed.`);
