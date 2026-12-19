'use strict';
// Compare the bridge's in-place transforms with independent fresh outputs.
// A pop must not alias any frame still owned by any of the three stacks.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const glMatrix = require('../build/final/wasm-modules/gl-matrix-umd.js');
const { mat4, vec3 } = glMatrix;
const source = fs.readFileSync('build/final/wasm-modules/lwjgl.js', 'utf8');
const begin = source.indexOf('var projMatrixStack =');
const end = source.indexOf('// LWJGL_COMPAT_LARGE_DRAW_DIAGNOSTICS_V1', begin);
assert.ok(begin > 0 && end > begin);
const prefix = 'Java_org_lwjgl_opengl_GL11_ngl';
const methods = ['PushMatrix', 'PopMatrix', 'Translatef', 'Rotatef', 'Scalef'];
const c = vm.createContext({ glMatrix, curList: null });
let code = source.slice(begin, end);
for (const name of methods) {
  const i = source.indexOf('function ' + prefix + name + '(');
  const j = source.indexOf('\n}', i);
  assert.ok(i > 0 && j > i);
  code += '\n' + source.slice(i, j + 2);
}
vm.runInContext(code, c);
const call = (name, ...args) => c[prefix + name](null, ...args, 0);
const stacks = [c.projMatrixStack, c.modelViewMatrixStack, c.textureMatrixStack];
const refs = stacks.map(() => [mat4.create()]);
for (let pass = 0; pass < 3; pass++) {
  for (let i = 0; i < 48; i++) {
    for (let k = 0; k < stacks.length; k++) {
      c.curMatrixStack = stacks[k];
      call('PushMatrix');
      const v = [Math.sin(i + k), -0, Math.cos(i + k)];
      const axis = vec3.fromValues(...v);
      const angle = (i - pass + 1) / 13;
      call('Translatef', ...v);
      call('Rotatef', angle, ...v);
      call('Scalef', .995, 1 + k / 128, 1);
      const moved = mat4.translate(mat4.create(), refs[k].at(-1), axis);
      const turned = mat4.rotate(mat4.create(), moved, angle * Math.PI / 180, axis);
      const expected = mat4.scale(mat4.create(), turned, vec3.fromValues(.995, 1 + k / 128, 1));
      refs[k].push(expected);
      assert.deepEqual(c.curMatrixStack.at(-1), expected);
    }
  }
  for (const k of [1, 2, 0]) {
    c.curMatrixStack = stacks[k];
    while (refs[k].length > 1) {
      assert.deepEqual(c.curMatrixStack.at(-1), refs[k].pop());
      call('PopMatrix');
    }
    assert.deepEqual(c.curMatrixStack.at(-1), refs[k][0]);
  }
  assert.equal(c.freeMatrices.length, 32);
  assert.equal(new Set(c.freeMatrices).size, c.freeMatrices.length);
}
console.log('Matrix reuse matched 432 nested transforms across three independent stacks.');
