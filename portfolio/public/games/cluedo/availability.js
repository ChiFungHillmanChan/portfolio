// Public games and the two local preview paths share one release decision.
// The room server supplies its own trusted preview flag, never a client value.
export function boardAvailable(scene = 'manor', preview = false) {
  return scene === 'manor' || (scene === 'studio' && preview === true);
}

export function playableHere(scene) {
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(globalThis.location?.hostname);
  return boardAvailable(scene, local);
}
