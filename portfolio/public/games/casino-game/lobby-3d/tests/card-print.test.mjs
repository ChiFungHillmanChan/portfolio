import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Record the actual texture painter's transformed typesetting and filled
// paths, without requiring a graphics driver or platform-specific fonts.
function deck() {
  class Path2D { constructor(data) { this.data = data; } }
  const scope = vm.createContext({ console, Path2D, CASINO: { assets: {} } });
  for (const file of ['vendor/three-0.149.0.min.js', 'src/logic/layouts.js', 'src/engine/cards.js']) {
    vm.runInContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), scope);
  }
  const { THREE, CASINO: C } = scope;
  C.assets = {
    roundRect() {},
    canvasTexture(width, height, draw) {
      const marks = [], stack = [];
      let transform = new THREE.Matrix4();
      const ctx = {
        save() { stack.push([transform.clone(), this.fillStyle]); },
        restore() { [transform, this.fillStyle] = stack.pop(); },
        translate(x, y) { transform.multiply(new THREE.Matrix4().makeTranslation(x, y, 0)); },
        rotate(angle) { transform.multiply(new THREE.Matrix4().makeRotationZ(angle)); },
        scale(x, y) { transform.multiply(new THREE.Matrix4().makeScale(x, y, 1)); },
        fill(path) { if (path) this.fillText(path.data, 0, 0); },
        fillText(mark, x, y) {
          const p = new THREE.Vector3(x, y).applyMatrix4(transform);
          marks.push({ mark, x: Math.round(p.x), y: Math.round(p.y), color: this.fillStyle });
        },
        arc() {}, beginPath() {}, clip() {}, ellipse() {}, lineTo() {}, moveTo() {},
        fillRect() {}, stroke() {}, strokeRect() {},
      };
      draw(ctx);
      assert.equal(stack.length, 0);
      return new THREE.Texture({ width, height, marks });
    },
  };
  return (r, s) => {
    const card = C.cards.makeCard({ r, s }, 'red');
    const print = card.children[0].material.map.image;
    C.cards.disposeProp(card);
    return print;
  };
}

test('all twelve courts print matching, opposite indices and reversible illustrated portraits', () => {
  const draw = deck(), suits = new Set(), portraits = new Set();
  for (let s = 0; s < 4; s++) {
    const ink = s === 1 || s === 2 ? '#b40720' : '#12171e';
    for (const [r, rank] of [[11, 'J'], [12, 'Q'], [13, 'K']]) {
      const { width, height, marks } = draw(r, s);
      const top = marks.filter(p => p.y < height / 2);
      const bottom = marks.filter(p => p.y > height / 2);
      assert.deepEqual(bottom, top.map(p => ({ ...p, x: width - p.x, y: height - p.y })));
      const [index, suit] = top;
      assert.equal(index.mark, rank);
      assert.ok(index.x < width / 4 && suit.x === index.x && suit.y > index.y);
      assert.equal(index.color, ink);
      assert.equal(suit.color, ink);
      assert.equal(top.filter(p => p.mark === rank).length, 1);
      assert.equal(top.filter(p => p.mark === suit.mark && p.color === ink).length, 2);
      assert.ok(top.length > 10, 'a full portrait accompanies each corner');
      suits.add(suit.mark);
      portraits.add(JSON.stringify(top.slice(3).map(p => p.mark)));
    }
  }
  assert.equal(suits.size, 4);
  assert.equal(portraits.size, 3);
});

test('aces and number cards keep their face pips and both corner indices', () => {
  const draw = deck();
  for (const [rank, label, count] of [[10, '10', 10], [14, 'A', 1]]) {
    const { marks } = draw(rank, 1);
    assert.equal(marks.filter(p => p.mark === label).length, 2);
    assert.equal(marks.filter(p => p.mark === '♥').length, count + 2);
  }
});
