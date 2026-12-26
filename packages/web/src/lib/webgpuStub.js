// Owner: lot 4 (views3d).
// globe.gl and three-globe import three/webgpu and three/tsl for their optional
// WebGPU mode. This site renders with WebGL only, so these are never called.
export class WebGPURenderer {
  constructor() { throw new Error('WebGPU mode is not bundled') }
}
export class StorageInstancedBufferAttribute extends WebGPURenderer {}
