// Jest runs each test file in its own VM realm, but onnxruntime-node (used by the embedding
// model) makes typed arrays in the host realm, and `data instanceof Float32Array` then fails.
// Test files that run the real model use this environment: the realm shares the host's typed
// array classes. The worker itself runs outside Jest and needs none of this.
const { TestEnvironment } = require('jest-environment-node');

const SHARED = [
  'Float32Array', 'Float64Array', 'Int8Array', 'Int16Array', 'Int32Array',
  'Uint8Array', 'Uint16Array', 'Uint32Array', 'BigInt64Array', 'BigUint64Array', 'ArrayBuffer',
];

class OnnxEnvironment extends TestEnvironment {
  constructor(config, context) {
    super(config, context);
    for (const name of SHARED) this.global[name] = globalThis[name];
  }
}

module.exports = OnnxEnvironment;
