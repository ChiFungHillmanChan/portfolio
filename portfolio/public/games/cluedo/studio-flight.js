import './vendor/three-0.149.0.min.js';
import { gate, marquee, neon } from './studio-textures.js';
import { SIDE, TILT } from './studio-layout.js';
import { disposeTree } from './studio-craft.js';
import { makeSets, lightSets } from './studio-sets.js';
import { makeCast } from './studio-actors.js';
import { standingPose, station } from './studio-motion.js';

const PI = Math.PI;
const tableZ = -13.8;
const approach = 6.2;
export const endTime = 9.2;
const clamp = n => Math.min(1, Math.max(0, n));
function ease(n) {
  const f = clamp(n);
  return f * f * (3 - 2 * f);
}

// Metres, seconds, radians. Keep a little more street in shot on phones.
// Match the dolly's speed on the first frame of the crane. The last frame
// lands on the playable miniature at the exact pitch of the overview.
export function shot(t, aspect) {
  const phone = clamp((1 - aspect) * 2);
  const fov = 55 + phone * 17;
  const travel = clamp(t / approach);
  const doors = ease((t - 3.45) / 1.85);
  if (travel < 1) {
    const x = (1.45 - 2.25 * ease(t / 3.5)) * (1 - ease((t - 3) / 2.85));
    const y = 1.63 + 2.86 * (1 - ease((t + .65) / 5.5));
    const z = 26 - 30 * travel + 8 * phone * (1 - travel) ** 2;
    const pitch = -.054 + .13 * ease(t / 3.65) - .132 * ease((t - 4.1) / 2.1);
    return { x, y, z, pitch, yaw: Math.atan2(x, Math.max(4, z)), fov, doors };
  }
  const dt = endTime - approach;
  const f = clamp((t - approach) / dt);
  const angle = .056 + (Math.asin(TILT) - .056) * ease(f);
  const top = 4 / (Math.tan(PI * fov / 360) * Math.min(.88, .99 * aspect));
  const r = 9.8154 + (top - 9.8154) * ease(f) - 30 / approach * dt * f * (1 - f) ** 3;
  return { x: 0, y: 1.08 + r * Math.sin(angle), z: tableZ + r * Math.cos(angle), pitch: -angle, yaw: 0, fov, doors };
}

function painted(width, height, draw) {
  const surface = document.createElement('canvas');
  surface.width = width;
  surface.height = height;
  draw(surface.getContext('2d'), width, height);
  return surface;
}

function skyline(c, w, h) {
  const sky = c.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#020819');
  sky.addColorStop(.55, '#0a3c52');
  sky.addColorStop(.8, '#ba6455');
  sky.addColorStop(1, '#182330');
  c.fillStyle = sky;
  c.fillRect(0, 0, w, h);
  for (let n = 0; n < 2; n++) {
    for (let x = 0; x < w; x += 53) {
      const y = (.27 + n * .19 + Math.random() * .29) * h;
      c.fillStyle = n ? '#081828' : '#12334a';
      c.fillRect(x, y, 52, h);
      c.fillRect(x + 9, y - 8, 26, 10);
      c.fillRect(x + 18, y - 26, 2, 23);
      c.fillStyle = '#f85946';
      c.fillRect(x + 18, y - 27, 2, 2);
      for (let a = x + 3; a < x + 47; a += 7) {
        for (let b = y + 6; b < h * .84; b += 10) {
          if (Math.random() > .55) continue;
          c.fillStyle = ['#e6bd87', '#7bb4bf', '#3a686f', '#1b415a'][Math.floor(Math.random() * 4)];
          c.fillRect(a, b, 4, 5);
        }
      }
    }
  }
}

function lantern(c, w, h) {
  const light = c.createRadialGradient(w / 2, h / 2, 5, w / 2, h / 2, h * .52);
  light.addColorStop(0, '#fff9b2');
  light.addColorStop(.25, '#ff9b37');
  light.addColorStop(.74, '#ef3020');
  light.addColorStop(1, '#760d14');
  c.fillStyle = light;
  c.fillRect(0, 0, w, h);
  c.fillStyle = '#4405097a';
  for (let y = 0; y < h; y += 13) c.fillRect(0, y, w, 1.7);
  c.fillStyle = '#fcc045';
  for (const y of [52, 59, h - 52, h - 59]) c.fillRect(0, y, w, 4);
}

function flare(c, w) {
  const r = w / 2;
  const g = c.createRadialGradient(r, r, 0, r, r, r);
  for (const [at, color] of [[0,'#fff'], [.08,'#ffffffa1'], [.27,'#ffffff36'], [.61,'#ffffff0d'], [1,'#fff0']]) {
    g.addColorStop(at, color);
  }
  c.fillStyle = g;
  c.fillRect(0, 0, w, w);
}

// A low-resolution mirror below street level. Ripple the reflected light
// along the paving, leaving the actual facades and lettering sharp.
function pavement(T) {
  const mirror = new T.WebGLRenderTarget(480, 270);
  const time = { value: 0 };
  const size = { value: new T.Vector2() };
  const material = new T.ShaderMaterial({
    uniforms: { image: { value: mirror.texture }, time, size },
    vertexShader: `
      varying vec2 ground;
      void main() {
        vec4 p = modelMatrix * vec4(position, 1.);
        ground = p.xz;
        gl_Position = projectionMatrix * viewMatrix * p;
      }`,
    fragmentShader: `
      varying vec2 ground;
      uniform sampler2D image;
      uniform vec2 size;
      uniform float time;
      float hash(vec2 v) {
        vec3 p = fract(v.xyx * vec3(.1031, .1030, .0973));
        p += dot(p,p.yzx + 33.33);
        return fract((p.x+p.y)*p.z);
      }
      float ripple(vec2 v) {
        vec2 i = floor(v);
        vec2 f = smoothstep(vec2(0.), vec2(1.), fract(v));
        return mix(mix(hash(i), hash(i+vec2(1.,0.)),f.x),
          mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x), f.y);
      }
      void main() {
        vec2 uv = gl_FragCoord.xy / size;
        vec2 p = ground * vec2(4.,21.);
        float grain = hash(floor(ground * 180.));
        float water = ripple(p) + .4 * ripple(p * 2. - time) + .16 * grain;
        vec2 sampleAt = vec2(uv.x, 1.-uv.y) + vec2(.018,.136)*(water-.78);
        vec3 light = texture2D(image, clamp(sampleAt,.001,.999)).rgb;
        float wet = smoothstep(.08,.83,ripple(ground*1.6));
        vec3 road = vec3(.008,.014,.023) * (.35 + grain);
        road += (.13 + wet*.39) * light;
        float stripe = abs(abs(ground.x) - 4.88);
        if ((stripe < .044 || abs(stripe - .147) < .036) && ground.y > 1.)
          road += vec3(.40,.17,.02) * (.15 + grain);
        gl_FragColor = vec4(road,1.);
        #include <encodings_fragment>
      }`,
  });
  const mesh = new T.Mesh(new T.PlaneGeometry(36, 40), material);
  mesh.rotation.x = -PI / 2;
  mesh.position.z = 20;
  return { mesh, mirror, time, size };
}

// Construct a walk-through set. Textures live on individual surfaces. All
// lights, shop fronts, signs, rigging, doors and the table have world depth.
function build(T, shops, players) {
  const world = new T.Scene();
  world.background = new T.Color('#103349').convertSRGBToLinear();
  world.fog = new T.FogExp2(world.background, .015);
  const street = new T.Group();
  world.add(street);
  const cube = new T.BoxGeometry();
  const plane = new T.PlaneGeometry();
  const materials = new Map();
  function ink(color) {
    if (typeof color !== 'string') return color;
    if (!materials.has(color)) {
      materials.set(color, new T.MeshBasicMaterial({ color: new T.Color(color).convertSRGBToLinear() }));
    }
    return materials.get(color);
  }
  function surface(image, extras = {}) {
    const map = image instanceof T.Texture ? image : new T.CanvasTexture(image);
    map.encoding = T.sRGBEncoding;
    map.anisotropy = 4;
    return new T.MeshBasicMaterial({ map, ...extras });
  }
  function part(group, geo, mat, x, y, z, w, h, d = 1) {
    const mesh = new T.Mesh(geo, ink(mat));
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    group.add(mesh);
    return mesh;
  }
  const wall = (parent, ...args) => part(parent, plane, ...args);
  const box = (parent, ...args) => part(parent, cube, ...args);
  const aura = surface(painted(128, 128, flare), {
    blending: T.AdditiveBlending, transparent: true, depthWrite: false, fog: false,
  });
  function glow(group, color, x, y, z, w, h = w, opacity = .76) {
    const bulb = aura.clone();
    bulb.color.set(color);
    bulb.opacity = opacity;
    return wall(group, bulb, x, y, z, w, h);
  }

  const road = pavement(T);
  street.add(road.mesh);
  wall(street, surface(painted(1536, 768, skyline)), 0, 21, -26, 100, 50);
  const facade = surface(shops);
  const paper = surface(painted(256, 256, lantern));
  const lamp = new T.SphereGeometry(1, 16, 14);
  const brass = '#bc8236', ebony = '#130f19';
  function hang(x, y, z, r) {
    part(street, lamp, paper, x, y, z, r, r * 1.17, r).rotation.y = -PI / 2;
    for (const dy of [-1.09, 1.09]) box(street, brass, x, y + dy * r, z, .9*r, .21*r, .85*r);
    box(street, '#d32913', x, y - 1.59*r, z, .13*r, .87*r, .13*r);
    glow(street, '#ff4416', x, y, z+r, r*5.3, r*5.3, .44);
  }
  const signs = [
    [['海鮮酒家','#ff4456'], ['翡翠冰室','#48ffe3'], ['麻雀耍樂','#ff8756']],
    [['金都夜總','#f95dca'], ['通宵茶座','#ffcb5d'], ['飛龍武館','#68f7ed']],
  ];
  for (const s of [-1, 1]) {
    // Different rooflines and projecting signs draw past the moving lens.
    for (let i = 0; i < 2; i++) {
      wall(street, facade, s*6.1, 7.42, 10.58 + i*21.8, 21.8, 14.45).rotation.y = -s*PI/2;
    }
    wall(street, facade, s*16.65, 7.15, -.5, 22.3, 14.3);
    box(street, '#302c37', s*6.12, .09, 17, 1.96, .18, 34);
    box(street, '#706369', s*5.14, .13, 17, .1, .16, 34);
    for (let i = 0; i < 3; i++) {
      const [word, tube] = signs[(s+1)/2][i];
      const z = 4.9 + i*7.55 + s*1.25;
      const y = 6.38 + (i % 2) * 1.28 + s*.61;
      box(street, '#1b1725', s*4.6, y, z, 1.47, 5.43, .23);
      for (const dy of [-1.81, 1.81]) box(street, ebony, 5.47*s, y+dy, z, 1.44, .12, .12);
      wall(street, surface(neon(word, tube)), s*4.6, y, z+.13, 1.44, 5.4);
      glow(street, tube, s*4.6, y, z+.15, 5.5, 10, .34);
    }
    // The gate's fluted stone piers and the edges of its bright brass trim.
    box(street, '#35232a', s*5, 3.5, -.04, 3.4, 7, .95);
    box(street, '#18232a', s*3.95, 2.55, .33, 1.21, 5.1, 1.32);
    for (const x of [3.41, 3.61, 4.29, 4.49]) box(street, brass, s*x, 2.52, 1.01, .053, 4.96, .08);
    for (const y of [.24, 4.63]) box(street, '#9d4730', s*3.95, y, .6, 1.38, .25, 1.28);
    hang(s*3.95, 3.32, 1.65, .69);
    box(street, ebony, s*3.95, 4.47, 1.65, .045, .86, .045);
  }
  // Strings of lanterns suspended across two different depths.
  for (const z of [8.4, 19.6]) {
    const height = z > 10 ? 6.7 : 8.7;
    const sag = x => height + .043*x*x;
    const wire = new T.CatmullRomCurve3([-6,-3,0,3,6].map(x => new T.Vector3(x, sag(x), z)));
    part(street, new T.TubeGeometry(wire, 20, .018, 5), ebony, 0, 0, 0, 1, 1);
    for (const x of [-3.6,-1.8,0,1.8,3.6]) hang(x, sag(x)-.4, z, .34);
  }
  box(street, '#511e20', 0, 5.94, .53, 10.2, 2.62, 1.67);
  box(street, brass, 0, 4.67, .59, 10.37, .095, 1.95);
  wall(street, surface(marquee()), 0, 5.94, 1.38, 10.2, 2.55);
  glow(street, '#ff8426', 0, 5.92, 1.48, 17, 6, .18);
  const doors = new T.Group();
  street.add(doors);
  const panels = gate();
  for (const s of [-1,1]) {
    const map = new T.CanvasTexture(panels);
    map.repeat.x = .5;
    map.offset.x = s < 0 ? 0 : .5;
    const panel = new T.Group();
    doors.add(panel);
    box(panel, ebony, 0, 2.34, -.09, 3.42, 4.68, .27);
    wall(panel, surface(map), 0, 2.34, .06, 3.42, 4.68);
  }

  // Two motorised searchlights on the roof. Their visible shafts fade
  // into the wet air, with the lamp end fixed to the pivot of each rig.
  const beams = [];
  const shaft = surface(painted(160, 512, (c, w, h) => {
    for (let i = 0; i < 40; i++) {
      c.fillStyle = 'rgba(180, 222, 255, .012)';
      c.beginPath();
      c.moveTo(w/2 - 3, h);
      c.lineTo(i*2, 0);
      c.lineTo(w - i*2, 0);
      c.lineTo(w/2 + 3, h);
      c.fill();
    }
    c.globalCompositeOperation = 'destination-in';
    const haze = c.createLinearGradient(0, 0, 0, h);
    haze.addColorStop(0, '#fff0');
    haze.addColorStop(1, '#fff');
    c.fillStyle = haze;
    c.fillRect(0, 0, w, h);
  }), { transparent: true, depthWrite: false, blending: T.AdditiveBlending });
  for (const s of [-1,1]) {
    const swivel = new T.Group();
    swivel.position.set(s*4.54, 7.33, -.09);
    street.add(swivel);
    beams.push(swivel);
    wall(swivel, shaft, 0, 10, 0, 4, 20);
    glow(swivel, '#bce9ff', 0, .12, 0, 2.9);
    box(swivel, '#27222b', 0, 0, 0, .54, .32, .63);
  }

  const rainData = new Float32Array(6 * 2000);
  for (let n = 0; n < rainData.length; n += 6) {
    const x = Math.random()*12 - 6, y = Math.random()*13, z = Math.random()*35;
    rainData.set([x, y, z, x+.019, y-.14-Math.random()*.15, z], n);
  }
  const particles = new T.BufferGeometry();
  const drops = new T.BufferAttribute(rainData, 3).setUsage(T.DynamicDrawUsage);
  particles.setAttribute('position', drops);
  const rain = new T.LineSegments(particles, new T.LineBasicMaterial({
    color: 0xaad7ed, transparent: true, opacity: .19, depthWrite: false, blending: T.AdditiveBlending,
  }));
  street.add(rain);

  // The backlot is a dark soundstage. A few warm pools of light on the
  // boards separate the camera stands and silk curtains from the model.
  const stage = new T.Group();
  world.add(stage);
  const wood = surface(painted(1024, 1024, (c, w, h) => {
    for (let i = 0; i < w; i += 12) {
      c.fillStyle = ['#221924', '#281d25', '#271e25', '#19141c'][Math.floor(Math.random()*4)];
      c.fillRect(i, 0, 12, h);
      c.fillStyle = '#10090f';
      c.fillRect(i, 0, 1, h);
      for (let j = Math.random()*70; j < h; j += 75) c.fillRect(i, j, 12, 1);
      c.fillStyle = '#fa986415';
      for (let j = 0; j < h; j += 3) c.fillRect(i + Math.random()*12, j, .44, Math.random()*19);
    }
  }));
  wall(stage, wood, 0, 0, -13, 50, 26).rotation.x = -PI/2;
  const curtains = surface(painted(1024, 512, (c, w, h) => {
    for (let x = 0; x < w; x += 32) {
      const g = c.createLinearGradient(x, 0, x+32, 0);
      g.addColorStop(0, '#310c1b');
      g.addColorStop(.34, '#e12d20');
      g.addColorStop(.58, '#7e1322');
      g.addColorStop(.93, '#230918');
      g.addColorStop(1, '#310c1b');
      c.fillStyle = g;
      c.fillRect(x, 0, 32, h);
    }
    const dim = c.createLinearGradient(0, 0, 0, h);
    dim.addColorStop(0, '#08030aba');
    dim.addColorStop(.7, '#19071738');
    dim.addColorStop(1, '#020410e0');
    c.fillStyle = dim;
    c.fillRect(0, 0, w, h);
  }));
  wall(stage, curtains, 0, 6, -22, 28, 12);
  // Close the gap above the drapes while the doors part. A one-sided
  // ceiling lets the crane rise past it for the portrait camera's high shot.
  const rafters = surface(painted(256, 256, (c, w, h) => {
    c.fillStyle = '#100d19';
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < h; i += 46) {
      c.fillStyle = '#33212a';
      c.fillRect(0, i, w, 6);
      c.fillStyle = '#65402c';
      c.fillRect(0, i, w, 1);
    }
  }));
  wall(stage, rafters, 0, 12, -11, 22, 22).rotation.x = PI / 2;
  // Painted Art Deco proscenium and the projection emblem.
  for (let i = 0; i < 3; i++) {
    const x = 6.5 + i*.27;
    for (const s of [-1,1]) box(stage, brass, s*x, 4.1, -21.5, .07, 8.2 + i*.56, .28);
    box(stage, brass, 0, 8.2 + i*.27, -21.5, 2*x, .07, .28);
  }
  const emblem = surface(painted(512,512,(c,w,h) => {
    c.translate(w/2,h/2);
    for (const radius of [234,218,181]) {
      c.beginPath();
      c.arc(0,0,radius,0,PI*2);
      c.strokeStyle = '#ffd981';
      c.lineWidth = radius === 218 ? 21 : 6;
      c.stroke();
    }
    c.fillStyle = '#ffce6c';
    c.font = 'bold 286px "Weibei TC","Kaiti TC",serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('吉',0,0);
  }), { transparent:true, depthWrite:false });
  wall(stage, emblem, 0, 4.6, -21.4, 4.1, 4.1);
  glow(stage, '#ff772f', 0, 4.25, -21.15, 13, 11, .26);
  for (const s of [-1,1]) {
    wall(stage, curtains, s*10.75, 6, -11, 22, 12).rotation.y = -s*PI/2;
    for (const z of [-5.9, -17.7]) {
      const x = s*(z < -10 ? 5.6 : 3.96);
      const height = z < -10 ? 4.8 : 2.87;
      // Tripod and a turned Fresnel barrel with hot glass and barn doors.
      const stand = new T.Group();
      stand.position.set(x,0,z);
      stage.add(stand);
      box(stand, '#897167', 0, height/2, 0, .052, height, .052);
      for (const side of [-1,1]) {
        box(stand, '#a47c60', .31*side, .56, 0, .074, 1.28, .075).rotation.z = side*.51;
      }
      box(stand, '#57403e', 0, .56, .3, .08, 1.28, .08).rotation.x = -.51;
      const head = new T.Group();
      head.position.y = height;
      head.rotation.set(.3, -s*.68, 0, 'YXZ');
      stand.add(head);
      for (const [r, z, tint] of [[.52, 0, '#161620'], [.54,.27,brass], [.46,.39,'#fffbd0']]) {
        part(head, new T.CylinderGeometry(r,r,.27,24), tint, 0, 0, z, 1,1).rotation.x = PI/2;
      }
      for (const side of [-1,1]) {
        box(head, ebony, .59*side, 0, .7, .045, .82, .56).rotation.y = side*.5;
        box(head, ebony, 0, .59*side, .7, .82, .045, .56).rotation.x = -side*.5;
      }
      glow(stand, '#ffcb76', -s*.32, height-.19, .63, 8, 8, .82);
      glow(stand, '#ffebbe', -s*.34, height-.19, .64, 8, .19, .68);
      glow(stand, '#ff6e30', 0,.021,0,9,6,.36).rotation.x = -PI/2;
    }
  }
  // The approach sees the miniature in profile. It is built by the same
  // workshop, with exactly the same openings and staircases as the game.
  const depth=8/TILT, scale=8/SIDE;
  box(stage, '#270d12', 0,.21,tableZ,8.54,.42,depth+.58);
  box(stage, brass, 0,.42,tableZ,8.64,.1,depth+.65);
  box(stage, '#521d17', 0,.51,tableZ,8.6,.08,depth+.53);
  box(stage, '#ffce6e', 0,.55,tableZ,8.08,.009,depth+.14);
  const { model } = makeSets(T,true);
  // Use the same costumed miniatures and footing as the playable board.
  // No player gets a turn highlight until the first-player draw finishes.
  const cast = makeCast(T, model, players.map(p => p.character));
  players.forEach((p, i) => cast[i].pose(standingPose(station(p.id, players))));
  model.position.set(-4,1.08,tableZ-depth/2);
  model.scale.setScalar(scale);
  const key=lightSets(T,model);
  key.shadow.mapSize.set(1024,1024);
  for (const k of ['left','right','top','bottom','near','far']) key.shadow.camera[k]*=scale;
  key.shadow.normalBias*=scale;
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.autoUpdate=false;
  key.shadow.needsUpdate=true;
  stage.add(model);

  let last = 0;
  function update(t, shot) {
    street.visible = shot.z > -.8;
    stage.visible = t >= 3.4;
    if (!street.visible) return;
    doors.children.forEach((p, i) => { p.position.x = (i ? 1 : -1) * (1.71 + 3.43*shot.doors); });
    beams.forEach((p, i) => { p.rotation.z = (i ? 1 : -1)*(.49 + .31*Math.sin(1.65*t + i)); });
    for (let n = 1; n < rainData.length; n += 6) {
      const dy = -(t-last) * 10;
      const reset = rainData[n]+dy < 0 ? 13 : 0;
      rainData[n] += dy + reset;
      rainData[n+3] += dy + reset;
    }
    last = t;
    drops.needsUpdate = true;
    road.time.value = t;
  }
  return { world, road, street, update, key };
}

// Keep the scale at the aim point fixed as the lens straightens. At the
// end the orthographic projection agrees with every HTML target in play.
function craneLens(camera, pose, t) {
  camera.updateProjectionMatrix();
  const f=ease((t-approach)/(endTime-approach));
  if (!f) return;
  const distance=Math.hypot(pose.y-1.08,pose.z-tableZ);
  const m=camera.projectionMatrix.elements;
  const {near,far}=camera;
  m[10]=m[10]*(1-f)-2*distance*f/(far-near);
  m[14]=m[14]*(1-f)-distance*f*(far+near)/(far-near);
  m[11]=f-1;
  m[15]=f*distance;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}

export function trackStudio(film, [shops], done, players = []) {
  const T = window.THREE;
  const renderer = new T.WebGLRenderer({ antialias:true, powerPreference:'low-power' });
  renderer.outputEncoding = T.sRGBEncoding;
  if (renderer.shadowMap) renderer.shadowMap.enabled = true;
  const canvas = renderer.domElement;
  canvas.className = 'studio-camera';
  canvas.setAttribute('aria-hidden', 'true');
  const camera = new T.PerspectiveCamera(55,1,.075,120);
  camera.rotation.order = 'YXZ';
  const reflected = camera.clone();
  const { world, road, street, update, key } = build(T, shops, players);
  let id, start, previousWidth, previousHeight, surface = film;
  function paint(t) {
    const w = surface.clientWidth || 1, h = surface.clientHeight || 1;
    const pose = shot(t, w / h);
    if (w !== previousWidth || h !== previousHeight) {
      previousWidth = w;
      previousHeight = h;
      const ratio = Math.min(devicePixelRatio, 1600 / Math.max(w,h));
      renderer.setSize(Math.round(w*ratio), Math.round(h*ratio), false);
      road.size.value.set(canvas.width, canvas.height);
      road.mirror.setSize(Math.ceil(canvas.width*.42), Math.ceil(canvas.height*.42));
      camera.aspect = w/h;
      camera.fov = pose.fov;
    }
    craneLens(camera,pose,t);
    camera.position.set(pose.x,pose.y,pose.z);
    camera.rotation.set(pose.pitch,pose.yaw,0);
    update(t, pose);
    if (street.visible && pose.z > 0) {
      reflected.copy(camera);
      reflected.position.y *= -1;
      reflected.rotation.x *= -1;
      road.mesh.visible = false;
      renderer.setRenderTarget(road.mirror);
      renderer.render(world,reflected);
      renderer.setRenderTarget(null);
      road.mesh.visible = true;
    }
    renderer.render(world,camera);
  }
  function draw(now) {
    start ??= now;
    const t = Math.min(endTime, (now - start)/1000);
    paint(t);
    if (t < endTime) id = requestAnimationFrame(draw);
    else {
      film.classList.add('sets-ready');
      done();
    }
  }
  // Keep the last crane frame behind the deal and wheel. A skipped
  // dolly lands on the same view. Only rotation or resizing redraws it.
  function overhead() { paint(endTime); }
  function hold(backdrop) {
    cancelAnimationFrame(id);
    if (!canvas.parentElement) return;
    surface = backdrop;
    surface.prepend(canvas);
    overhead();
    window.addEventListener('resize', overhead);
  }
  function lost() {
    cancelAnimationFrame(id);
    window.removeEventListener('resize', overhead);
    canvas.remove();
    film.classList.remove('sets-ready');
    done();
  }
  function release() {
    cancelAnimationFrame(id);
    window.removeEventListener('resize', overhead);
    canvas.removeEventListener('webglcontextlost', lost);
    film.classList.remove('sets-ready');
    canvas.remove();
    road.mirror.dispose();
    disposeTree(world);
    key.shadow.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
  canvas.addEventListener('webglcontextlost', lost);
  film.prepend(canvas);
  id = requestAnimationFrame(draw);
  release.hold = hold;
  return release;
}
