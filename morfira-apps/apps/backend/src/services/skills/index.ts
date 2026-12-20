// Side-effect imports: the seam modules register themselves in the seam registry when loaded
// (registerSkillSeam). Whoever uses the skill service imports this barrel and has the
// shipped seams wired up (element-type, action-step-macro, transform-fn, remote-step,
// build-time-plugin, http-connector).
import './seams/element-type.js';
import './seams/action-step-macro.js';
import './seams/transform-fn.js';
import './seams/remote-step.js';
import './seams/build-time-plugin.js';
import './seams/http-connector.js';

export * from './seam-registry.js';
export * from './manifest.js';
export * from './capabilities.js';
export * from './signature.js';
export * from './catalog.js';
export * from './sandbox/wasm-runner.js';
export * from './service.js';
