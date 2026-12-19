'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../build/final/wasm-modules/lwjgl.js'), 'utf8');
const start = source.indexOf('// LWJGL_COMMAND_BATCH_BEGIN');
const end = source.indexOf('// LWJGL_COMMAND_BATCH_END');
assert(start > 0 && end > start);
const [scalar, batched] = fs.readFileSync(process.argv[2], 'utf8').trim().split(/\r?\ncandidate\r?\n/);
function parse(lines) {
  return lines.split(/\r?\n/).map(line => {
    const [name, ...values] = line.split(' ');
    return [name, ...values.map(value => value === 'true' ? true : value === 'false' ? false : Number(value))];
  });
}
const expected = parse(scalar);
const actual = [];
const context = vm.createContext({
  Float64Array, curList: null, vertexBatchStats: { batchCalls: 0 }, vertexBatchCurrentVertices: 0,
  appendImmediateVertex(...values) { actual.push(['nglVertex3fTexCoord', ...values]); }
});
for (const [name] of expected) {
  context['Java_org_lwjgl_opengl_GL11_' + name] = (lib, ...args) => {
    if (name === 'nglColor3f' || name === 'nglColor4f') assert.equal(args.pop(), true);
    assert.equal(args.pop(), 0);
    actual.push([name, ...args]);
  };
}
vm.runInContext(source.slice(start, end), context);
const submit = context.Java_org_lwjgl_opengl_GL11_nglSubmitCommands;
const storage = new Float64Array(8192);
const rows = parse(batched);
const startList = rows.findIndex(row => row[0] === 'nglNewList');
const endList = rows.findIndex(row => row[0] === 'nglEndList');
assert.ok(startList >= 0 && endList > startList);
assert.ok(rows.slice(startList, endList).every(row => row[0] !== 'batch'));
for (const name of ['nglColorMask', 'nglLineWidth']) {
  const direct = rows.filter(row => row[0] === name);
  assert.equal(direct.length, 1, name + ' should only cross individually during list compilation');
  assert.ok(rows.indexOf(direct[0]) > startList && rows.indexOf(direct[0]) < endList);
}
assert.equal(rows[endList + 1][0], 'batch', 'resume the negotiated transport immediately after list compilation');
for (const row of rows) {
  if (row[0] !== 'batch') { actual.push(row); continue; }
  storage.fill(NaN);
  storage.set(row.slice(1));
  submit(null, storage, row.length - 1);
}
assert.equal(actual.length, expected.length);
for (let i = 0; i < expected.length; i++) assert.deepEqual(actual[i], expected[i], 'command ' + i);
assert.equal(context.commandBatchStats.vertices, 4104);
assert.ok(context.commandBatchStats.calls > 3);
for (const [data, count] of [[storage, 8193], [storage, 0], [storage, 1.5],
    [new Float32Array(4), 1], [Float64Array.of(1), 1], [Float64Array.of(300), 1]]) {
  assert.throws(() => submit(null, data, count), /Invalid LWJGL/);
}
console.log('Verified Java / JavaScript command order and exact values', expected.length, context.commandBatchStats);
