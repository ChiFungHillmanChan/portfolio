// Keep the near betting line clear of the chip rail in landscape. These
// fractions are the projected top of the dealer and bottom of the felt
// targets in the seated camera. Only change the frustum, so the pointer
// ray and the printed layout stay aligned on resize.
export function fitFelt(width, height, available, roulette) {
  const near = roulette ? 0.18 : 0.31;
  const above = roulette ? 0.24 : 0.46;
  // Enlarge the narrow racetrack pockets on short landscape screens.
  const maxZoom = roulette && height <= 530 ? 1.32 : 1;
  const zoom = Math.max(0.45, Math.min(maxZoom, width / (height * (roulette ? 1.45 : 1.1)),
    (available - 16) / (height * (near + above))));
  const lift = Math.max(0, height * (0.5 + near * zoom) - available + 8);
  return { zoom, lift };
}

function frameTable(camera, rail) {
  if (!rail || !camera?.setViewOffset) return () => {};
  const baseZoom = camera.zoom;
  const roulette = rail.id === 'rouletteLive';
  const reset = () => {
    camera.zoom = baseZoom;
    camera.clearViewOffset();
  };
  function fit() {
    if (!rail.offsetHeight || (roulette && (!rail.classList.contains('rl-compact')
      || rail.classList.contains('rl-hidden')))) return reset();
    const bottom = parseFloat(getComputedStyle(rail).bottom) || 0;
    const available = innerHeight - rail.offsetHeight - bottom;
    const { zoom, lift } = fitFelt(innerWidth, innerHeight, available, roulette);
    camera.zoom = baseZoom * zoom;
    camera.setViewOffset(innerWidth, innerHeight, 0, lift, innerWidth, innerHeight);
  }
  const size = new ResizeObserver(fit);
  size.observe(rail);
  const state = new MutationObserver(fit);
  state.observe(rail, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('resize', fit);
  fit();
  return () => {
    window.removeEventListener('resize', fit);
    size.disconnect(); state.disconnect(); reset();
  };
}

// Translate a pointer into table coordinates once. The map stays registered
// with the felt as the camera glides, and on tables rotated along the aisle.
export function bindFelt(app, table, height, hit, place, rail) {
  const canvas = app.renderer?.domElement;
  if (!canvas) return () => {};
  const restore = frameTable(app.camera, rail);
  const ray = new THREE.Raycaster(), point = new THREE.Vector3();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -table.localToWorld(new THREE.Vector3(0, height, 0)).y);
  const cursor = new THREE.Vector2();
  const hint = document.createElement('div');
  hint.className = 'felt-hint';
  hint.hidden = true;
  document.body.appendChild(hint);
  const pick = event => {
    const rect = canvas.getBoundingClientRect();
    cursor.set((event.clientX - rect.left) / rect.width * 2 - 1,
      1 - (event.clientY - rect.top) / rect.height * 2);
    ray.setFromCamera(cursor, app.camera);
    if (!ray.ray.intersectPlane(plane, point)) return null;
    table.worldToLocal(point);
    return hit(point.x, point.z);
  };
  const reset = () => { hint.hidden = true; canvas.style.cursor = ''; };
  const move = event => {
    const spot = pick(event);
    if (!spot || event.pointerType === 'touch') return reset();
    hint.textContent = spot.label;
    hint.hidden = false;
    hint.style.left = Math.min(event.clientX + 14, window.innerWidth - hint.offsetWidth - 6) + 'px';
    hint.style.top = Math.max(6, event.clientY - 41) + 'px';
    canvas.style.cursor = 'pointer';
  };
  const click = event => {
    const spot = pick(event);
    if (spot) place(spot);
    reset();
  };
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerleave', reset);
  canvas.addEventListener('click', click);
  return () => {
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerleave', reset);
    canvas.removeEventListener('click', click);
    restore(); reset(); hint.remove();
  };
}
