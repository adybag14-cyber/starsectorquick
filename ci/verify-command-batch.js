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
    return [name, ...values.map(Number)];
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
    assert.equal(args.pop(), 0);
    actual.push([name, ...args]);
  };
}
vm.runInContext(source.slice(start, end), context);
const submit = context.Java_org_lwjgl_opengl_GL11_nglSubmitCommands;
const storage = new Float64Array(8192);
for (const row of parse(batched)) {
  if (row[0] !== 'batch') { actual.push(row); continue; }
  storage.fill(NaN);
  storage.set(row.slice(1));
  submit(null, storage, row.length - 1);
}
assert.equal(actual.length, expected.length);
for (let i = 0; i < expected.length; i++) assert.deepEqual(actual[i], expected[i], 'command ' + i);
assert.equal(context.commandBatchStats.vertices, 4103);
assert.ok(context.commandBatchStats.calls > 3);
for (const [data, count] of [[storage, 8193], [storage, 0], [storage, 1.5],
    [new Float32Array(4), 1], [Float64Array.of(1), 1], [Float64Array.of(300), 1]]) {
  assert.throws(() => submit(null, data, count), /Invalid LWJGL/);
}
console.log('Verified Java / JavaScript command order and exact values', expected.length, context.commandBatchStats);
