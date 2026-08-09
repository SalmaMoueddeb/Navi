const assert = require('assert');
const { generateUuidV4 } = require('../uuid');

const id1 = generateUuidV4();
const id2 = generateUuidV4();
assert.match(id1, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
assert.notStrictEqual(id1, id2, 'two calls must not produce the same id');

console.log('uuid.check.js: OK');
