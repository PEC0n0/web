import { createRenderer } from '../vendor/pixelcore-0.2.0/gfx/renderer.js';
import { hexToLinear } from '../vendor/pixelcore-0.2.0/gfx/palette.js';
import { createParticles } from '../vendor/pixelcore-0.2.0/phys/particles.js';
import { buildTerrain, seededRandom } from './railway-terrain.js';

const TAU = Math.PI * 2;
const WARM_LAMP = hexToLinear(0xffbc70);
const WHITE_LAMP = hexToLinear(0xffdb9e);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const blend = (a, b, t) => a + (b - a) * t;
const wrap = (x, span) => ((x % span) + span) % span;
const toHex = rgb => rgb.match(/\d+/g).reduce((color, byte) => (color << 8) | Number(byte), 0);

function lighting(palette, hour, width, height) {
  const day = palette.daylight;
  const warm = palette.warmth;
  const travel = clamp((hour - 5) / 14, 0, 1);
  const source = {
    x: blend(.37 + .41 * travel, .73, palette.night),
    y: blend(blend(.43, .15, day), .248, palette.night)
  };
  const direction = [(.52 - source.x) * 2.3, .83];
  const key = [.33 + .67 * day + .41 * warm, .47 + .53 * day - .21 * warm, .91 - .49 * warm];
  return {
    source,
    env: {
      sky: {
        top: hexToLinear(toHex(palette.skyTop)),
        bottom: hexToLinear(toHex(palette.skyHorizon)),
        glow: {
          ...source, radius: .72, radiusY: .61, levels: 0,
          color: [.06 + .46 * warm, .07 + .13 * warm, .10 + .04 * warm]
        }
      },
      ambient: {
        near: [.09 + .26 * day, .11 + .27 * day, .22 + .22 * day],
        far: [.16 + .29 * day, .18 + .26 * day, .36 + .16 * day],
        form: .30
      },
      sun: {
        color: key, dir: direction, intensity: .25 + .91 * day + .60 * warm,
        face: .60, wrap: .83, softness: .42, shadowLength: Math.max(14, width * .085),
        shadowStrength: .68, cast: { dist: Math.max(16, width * .07), floor: .46, casterDist: 22 },
        cookie: { contrast: .17 + .17 * day, scale: 73, softness: .6, speed: 2.2, far: .50 }
      },
      rim: { dir: [-.4, 1], width: 1, color: key, gain: .16 + day * .12 + warm * .30 },
      fog: {
        near: hexToLinear(toHex(palette.nearMountain)),
        far: hexToLinear(toHex(palette.skyHorizon)),
        density: .53, start: .48, form: .54, heightRange: height
      },
      grade: { exposure: 1.15, saturation: 1.10 },
      bloom: {
        threshold: .88, knee: .54, intensity: 1.32 + .48 * (1 - day), radius: 7, sky: .47,
        land: .72, glow: { gain: 1.60, radius: 9, points: true }
      },
      lights: { k: 2.7, budget: 8, arrive: 0, shadowMin: .33, penumbra: 0, dither: .01 }
    }
  };
}

// The glow works with the depth buffer. Rays wash over distant ridges while
// the near trees, viaduct and train cut a silhouette through the haze.
function drawValleyLight(fx, camera, width, height, track, time, palette, source) {
  const dawnOrDusk = palette.warmth;
  const tint = Math.round(blend(197,255,dawnOrDusk)) << 16 |
    Math.round(blend(217,188,dawnOrDusk)) << 8 | Math.round(blend(255,148,dawnOrDusk));
  const x = camera + width * source.x;
  const y = height * source.y;
  const rays = [
    { x: -.40, y: .87, radius: .092, strength: .83 },
    { x: -.20, y: .78, radius: .052, strength: .66 },
    { x: .028, y: .85, radius: .075, strength: .49 },
    { x: .238, y: .89, radius: .077, strength: .56 }
  ];
  fx.style({ z: .617, air: true, blend: 'add', gain: 1.52 });
  fx.veilStyle({ levels: 6, grain: .06, edge: .86, dither: .14, cell: [32, 47] });
  fx.veil(x, y, Math.max(14, width * .151), Math.max(19, height * .18), tint, .09 + dawnOrDusk * .25);
  for (const ray of rays) {
    fx.plume(
      x, y, x + width * ray.x, track * (1.15 + ray.y / 7),
      Math.max(1.7, width * .006), width * ray.radius, tint,
      ray.strength * (.030 + .30 * dawnOrDusk + .045 * palette.daylight),
      Math.sin(time * .20 + ray.x * 8) * 2.1, .81
    );
  }
}

function makeSky(width, height, track) {
  const random = seededRandom(994);
  const margin = width * .36;
  const span = width + margin * 2;
  const stars = Array.from({ length: 58 }, () => ({
    x: random() * width, y: (.06 + random() * .72) * track,
    size: random(), phase: random() * TAU
  }));
  const clouds = Array.from({ length: 21 }, () => ({
    x: random() * span - margin,
    y: (.07 + random() * .53) * track,
    length: (.045 + random() ** 1.38 * .30) * width,
    thick: (.012 + random() * .045) * height,
    twirl: random()
  }));
  return (renderer, camera, distance, time, palette, source) => {
    const { fx } = renderer;
    const day = palette.daylight;
    const glow = toHex(palette.sun);
    const dim = toHex(palette.skyMiddle);
    const light = toHex(palette.cloud);
    const night = 1 - Math.min(1, day * 2.4 + palette.warmth * .45);

    fx.style({ z: .963, blend: 'alpha', gain: 1 });
    if (night > .02) {
      for (const star of stars) {
        const alpha = night * (.20 + star.size * .46 + Math.sin(time * .91 + star.phase) * .11);
        fx.rect(camera + star.x, star.y, star.size > .94 ? 2 : 1, 1, 0xf0dfef, alpha);
      }
    }

    const radius = clamp(Math.min(width, height) * .050, 7, 19);
    const x = camera + width * source.x, y = height * source.y;
    fx.style({ blend: 'add', gain: 2.35 });
    fx.circle(x, y, radius, glow, .27 + day * .46 + palette.warmth * .21);
    fx.style({ blend: 'alpha', gain: 1 });
    fx.circle(x, y, radius * .85, glow, .58 + day * .30);
    if (night > .1) {
      fx.circle(x - radius * .21, y + radius * .19, radius * .17, 0xc0b2c5, night * .36);
      fx.circle(x + radius * .38, y - radius * .28, radius * .14, 0xb8a8bd, night * .29);
    }

    // Clouds pass beyond either viewport edge before wrapping the sheet.
    const drift = wrap(distance / 8, span);
    fx.style({ z: .942, blend: 'alpha', gain: 1 });
    for (const cloud of clouds) {
      const cx = camera + wrap(cloud.x - drift + margin, span) - margin;
      const { y: cy, length: w, thick: h, twirl } = cloud;
      if (cx < camera - w || cx > camera + width) continue;
      fx.poly([
        cx,cy + h*.34, cx+w*.12,cy+h*.20, cx+w*.29,cy-h*.07, cx+w*.43,cy+h*.08,
        cx+w*.54,cy-h*twirl, cx+w*.70,cy-h*.26, cx+w*.81,cy+h*.10, cx+w,cy+h*.24,
        cx+w*.72,cy+h*.69, cx+w*.49,cy+h*.54, cx+w*.20,cy+h*.56
      ], dim, .46 + night * .19);
      fx.poly([
        cx+w*.05,cy+h*.46, cx+w*.25,cy+h*.53, cx+w*.42,cy+h*.34, cx+w*.58,cy+h*.43,
        cx+w*.80,cy+h*.27, cx+w*.95,cy+h*.29, cx+w*.76,cy+h*.54, cx+w*.36,cy+h*.72
      ], light, .08 + .37 * palette.warmth + .14 * day);
    }
    drawValleyLight(fx, camera, width, height, track, time, palette, source);
  };
}

const TRAIN_Z = .352;
const TRAIN_SIDE = { z: TRAIN_Z, occ: 0, emis: 0, shade: 0 };

function drawTrain(renderer, x, y, scale, distance, palette) {
  const { batch, fx } = renderer;
  const night = 1 - palette.daylight;
  const rect = (left, top, w, h, color) => batch.rect(x + left * scale, y + top * scale, w * scale, h * scale, color);
  const disk = (cx, cy, radius, color) => batch.circle(x + cx * scale, y + cy * scale, radius * scale, color);
  const line = (x0, y0, x1, y1, width, color) => batch.line(x + x0 * scale, y + y0 * scale, x + x1 * scale, y + y1 * scale, width * scale, color);
  const tri = (x0, y0, x1, y1, x2, y2, color) => batch.tri(x + x0 * scale, y + y0 * scale, x + x1 * scale, y + y1 * scale, x + x2 * scale, y + y2 * scale, color);
  const wheelAngle = distance / (4.1 * scale);
  const light = (name, left, top, radius, intensity, color, kind = 'glow') => renderer.addLight({
    name, x: x + left * scale, y: y + top * scale, kind, color,
    radius: Math.max(6, radius * scale), intensity, gi: 0, important: kind === 'point'
  });
  const wheel = (cx, radius) => {
    const cy = -radius;
    disk(cx, cy, radius, 0x29232e);
    disk(cx, cy, radius * .72, 0x60464d);
    for (let spoke = 0; spoke < 3; spoke++) {
      const angle = wheelAngle + spoke * Math.PI / 3;
      const dx = Math.cos(angle) * radius * .71, dy = Math.sin(angle) * radius * .71;
      line(cx - dx, cy - dy, cx + dx, cy + dy, .86, 0xc7a39b);
    }
    disk(cx, cy, Math.max(1.1, radius * .25), 0xe5b798);
  };

  batch.style(TRAIN_SIDE);
  for (let car = 0; car < 3; car++) {
    const left = -139 + car * 32;
    const side = [0x566c64, 0x546472, 0x6e555a][car];
    rect(left + 25, -8, 7, 3, 0x6e5b60);
    rect(left + 2, -25, 25, 3, 0x968c8c);
    rect(left, -22, 29, 16, side);
    rect(left, -22, 29, 2, 0xb39b91);
    rect(left, -10, 29, 2, 0xac7f60);
    rect(left + 1, -7, 27, 3, 0x382d3c);
    wheel(left + 5, 2.9);
    wheel(left + 23, 2.9);
    for (let window = 0; window < 4; window++) {
      const column = left + 3 + window * 6;
      rect(column, -20, 5, 8, 0x42343c);
      batch.style({ emis: Math.round(49 + night * 145) });
      rect(column + 1, -19, 3.4, 5, window % 3 === 0 ? 0xffdfa3 : 0xeab084);
      batch.style({ emis: 0 });
    }
    light('carriage window', left + 15, -16, 13, .14 + night * .30, WARM_LAMP);
  }

  rect(-43, -13, 13, 7, 0x39333d);
  tri(-43, -13, -39, -17, -30, -13, 0x625059);
  rect(-33, -27, 12, 19, 0x985955);
  rect(-35, -28, 15, 3, 0xbd8a77);
  rect(-29, -24, 6, 9, 0x57404a);
  rect(-32, -14, 10, 2, 0xcc986e);
  rect(-23, -20, 19, 11, 0x535760);
  rect(-23, -20, 18, 3, 0x8f8782);
  rect(-22, -12, 18, 3, 0x373a48);
  disk(-5, -14.5, 5.6, 0x6f6669);
  disk(-4, -14.5, 3.4, 0x453944);
  rect(-18, -23, 4, 4, 0xc0966a);
  rect(-10, -29, 4, 11, 0x5a4657);
  rect(-11, -30, 6, 2.5, 0xa28681);
  rect(-34, -8, 32, 3, 0xab6661);
  tri(-5,-10, 2.7,-4.3, -5,-4.3, 0xcf9a83);
  wheel(-34, 3.1);
  wheel(-23, 4.3);
  wheel(-12, 4.3);
  const rodX = Math.cos(wheelAngle) * 2.3, rodY = Math.sin(wheelAngle) * 2.3;
  line(-23 + rodX, -4.3 + rodY, -12 + rodX, -4.3 + rodY, 1.4, 0xcda48c);

  batch.style({ emis: Math.round(82 + night * 168) });
  rect(-28, -23, 4, 7, 0xffd696);
  disk(-.4, -14.1, 2.0, 0xffe5ad);
  light('cab light', -26, -20, 12, .22 + night * .34, WARM_LAMP);
  light('locomotive headlamp', .8, -12.8, 25, .50 + night * 1.1, WHITE_LAMP, 'point');
  light('ground ahead', 26, -2.5, 34, .07 + night * .48, WARM_LAMP);

  // Volumetric headlamp above the rail, with a separate pool clipped to the
  // bridge's depth so the light lands on the stones instead of filling arches.
  fx.style({ z: .354, air: true, lit: false, blend: 'add', gain: 2 });
  fx.veilStyle({ levels: 5, cell: [7, 19], grain: .11, edge: .74, dither: .19 });
  fx.plume(
    x + 2 * scale, y - 14 * scale, x + 78 * scale, y - 2 * scale,
    1.25 * scale, 13 * scale, 0xffd083, .10 + night * .41, 0, .94
  );
  fx.style({ z: .442, air: false, on: [.442, .451], gain: 1.6 });
  fx.veil(x + 35 * scale, y + 2 * scale, 42 * scale, 7 * scale, 0xffbc78, .08 + night * .42);
}

function makeParticles(width, track, scale) {
  const particles = createParticles({ capacity: 340, seed: 28416 });
  const steam = particles.define({
    rate: 17, angle: -134, spread: 28, speed: [12 * scale, 24 * scale],
    life: [2.0, 3.9], gravity: -2.5 * scale, drag: .24, wind: .62,
    size: [2 * scale, 7 * scale, 22 * scale], colors: [0xffe3cc, 0xd2b9c7, 0x9d94af],
    alpha: [0, .49, .25, 0], area: [2 * scale, 1], smooth: true
  });
  const sparks = particles.define({
    rate: 4, angle: -145, spread: 49, speed: [10 * scale, 29 * scale],
    life: [.65, 1.8], gravity: -5 * scale, drag: .84, wind: .34,
    size: [1.55, .73], colors: [0xffd78b, 0xf09258], alpha: [0, 1, .5, 0], blend: 'add'
  });
  const motes = particles.define({
    rate: 11, angle: -168, spread: 72, speed: [5, 16], life: [1.7, 4.9], wander: 9,
    size: [1.15, 1.5, .9], colors: [0xffefaa, 0x9fe4c9], alpha: [0, .72, .44, 0],
    blend: 'add', area: [width * 1.14, track * .58]
  });
  const chimney = particles.emitter(steam, 0, 0);
  const embers = particles.emitter(sparks, 0, 0);
  particles.emitter(motes, width * .54, track * 1.17);
  const wind = (_x, _y, velocity) => {
    velocity[0] = -31 * scale;
    velocity[1] = -6 * scale;
  };
  return {
    step(dt, front, rail) {
      chimney.x = embers.x = front - 8 * scale;
      chimney.y = embers.y = rail - 30 * scale;
      particles.update(dt, undefined, wind);
    },
    draw(fx, camera, time, palette) {
      fx.style({ z: .358, air: true, blend: 'alpha', gain: 1, lit: true });
      fx.veilStyle({ levels: 3, cell: [5,4], grain: .69, edge: .39, dither: .17, seed: 13 });
      particles.draw((x, y, size, color, alpha, _emissive, _blend, type) => {
        if (type === steam) {
          fx.veil(camera + x, y, Math.max(1.25, size * .66), Math.max(1.2, size * .44), color, alpha, time * .6, 0);
        }
      });
      fx.style({ z: .31, blend: 'add', gain: 2.3, lit: false });
      particles.draw((x, y, size, color, alpha, _emissive, _blend, type) => {
        if (type === steam) return;
        const strength = type === motes ? .19 + palette.night * .66 : .42 + (1 - palette.daylight) * .46;
        fx.circle(camera + x, y, size * .77, color, alpha * strength);
      });
    }
  };
}

export function startRailway(canvas, { getHour, getPalette, onFallback }) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const banner = canvas.parentElement.classList.contains('forest-banner');
  let renderer, size, terrain, sky, particles, palette, light;
  let frame = 0, refresh = 0, resizeTimer = 0, previous = 0, time = 0, distance = 0;
  let onscreen = true, disposed = false, resizePending = false, lastHour = -1;
  const scene = () => {
    const cssWidth = canvas.clientWidth, cssHeight = canvas.clientHeight;
    if (!cssWidth || !cssHeight) return false;
    const pixelSize = Math.max(1.6, cssWidth / (banner ? 400 : 570), cssHeight / 450);
    const width = Math.round(cssWidth / pixelSize), height = Math.round(cssHeight / pixelSize);
    if (width === size?.width && height === size?.height) return true;
    const portrait = cssWidth < 660 && !banner;
    const track = Math.round(height * (portrait ? .68 : .625));
    const unit = clamp(Math.min(width, height) / 295, .65, 1.44);
    const scale = clamp(width * (portrait ? .41 : .214) / 142, .43, 1.04);
    const front = Math.min(width * .94, width * (portrait ? .58 : .64) + 69 * scale);
    renderer?.dispose();
    renderer = null;
    canvas.width = width;
    canvas.height = height;
    renderer = createRenderer(canvas, {
      width, height, autoResize: false, subpixel: false, profile: false,
      quality: 'low', nopasses: ['gi', 'shafts']
    });
    size = { width, height, track, scale, front, unit };
    terrain = buildTerrain(width, height, track, unit);
    renderer.setLayers(terrain.layers, { keep: ['rail-bridge'] });
    terrain.layers = null;
    sky = makeSky(width, height, track);
    particles = makeParticles(width, track, scale);
    for (let i = 0; i < 105; i++) particles.step(1 / 30, front, track);
    lastHour = -1;
    return true;
  };

  const paint = now => {
    frame = 0;
    if (disposed || !onscreen || document.hidden) return;
    try {
      if ((!renderer || resizePending) && !scene()) return;
      resizePending = false;
      // Limit the decorative canvas to 30 fps and pause its clock when hidden.
      if (!motion.matches && previous && now - previous < 30) {
        frame = requestAnimationFrame(paint);
        return;
      }
      const dt = motion.matches || !previous ? 0 : Math.min(.085, (now - previous) / 1000);
      previous = now;
      time += dt;
      distance += dt * (banner ? 48 : 70) * size.unit;
      const hour = getHour();
      if (Math.abs(hour - lastHour) > .0001) {
        lastHour = hour;
        palette = getPalette(hour);
        light = lighting(palette, hour, size.width, size.height);
        renderer.setEnvironment(light.env);
      }
      const camera = Math.floor(wrap(distance, terrain.loop));
      const swayX = motion.matches ? 0 : Math.sin(time * 2.9) * .54 + Math.sin(time * 7.1) * .15;
      const swayY = motion.matches ? 0 : Math.sin(time * 7) * .56 + Math.cos(time * 12) * .19;
      const front = size.front + swayX;
      const rail = size.track + swayY;
      if (dt) particles.step(dt, front, rail);
      renderer.begin({ x: camera, y: 0 }, time);
      sky(renderer, camera, distance, time, palette, light.source);
      particles.draw(renderer.fx, camera, time, palette);
      drawTrain(renderer, camera + front, rail, size.scale, distance, palette);
      renderer.end();
      canvas.dataset.railway = 'pixelcore';
      if (motion.matches) refresh = setTimeout(requestPaint, 15000);
      else frame = requestAnimationFrame(paint);
    } catch (error) {
      fallback(error);
    }
  };

  function requestPaint(force = false) {
    clearTimeout(refresh);
    if (force) {
      cancelAnimationFrame(frame);
      frame = previous = 0;
    }
    if (!disposed && !frame && onscreen && !document.hidden) frame = requestAnimationFrame(paint);
  }

  function stopFrame() {
    cancelAnimationFrame(frame);
    clearTimeout(refresh);
    frame = previous = 0;
  }

  function visibility() {
    if (onscreen && !document.hidden) requestPaint(true);
    else stopFrame();
  }

  const onMotion = () => requestPaint(true);
  const observeSize = new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      resizePending = true;
      requestPaint(true);
    }, 180);
  });
  const observeVisibility = new IntersectionObserver(entries => {
    const visible = entries[0].isIntersecting;
    if (onscreen === visible) return;
    onscreen = visible;
    visibility();
  });
  const onContextLost = () => fallback();

  function fallback(error) {
    if (disposed) return;
    disposed = true;
    stopFrame();
    clearTimeout(resizeTimer);
    observeVisibility.disconnect();
    observeSize.disconnect();
    document.removeEventListener('visibilitychange', visibility);
    motion.removeEventListener('change', onMotion);
    canvas.removeEventListener('webglcontextlost', onContextLost);
    try {
      renderer?.dispose();
    } finally {
      onFallback(error);
    }
  }

  observeSize.observe(canvas);
  observeVisibility.observe(canvas);
  document.addEventListener('visibilitychange', visibility);
  motion.addEventListener('change', onMotion);
  canvas.addEventListener('webglcontextlost', onContextLost, { once: true });
  requestPaint();
  return requestPaint;
}
