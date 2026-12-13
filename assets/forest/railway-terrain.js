import { PixelBuf, OCC_CAST } from '../vendor/pixelcore-0.2.0/gfx/pixelbuf.js';

const TAU = Math.PI * 2;
const MARGIN = 32;

export function seededRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// Each sheet travels exactly one tile per camera cycle. Padding also covers
// the guard pixels that PixelCore uses to light surfaces near the view edges.
function scrollingLayer(name, z, parallax, width, height, y, loop, paint) {
  const period = loop * parallax;
  const tile = new PixelBuf(period, height);
  tile.brush({ z, occ: 0 });
  paint(tile, period);
  const sheet = new PixelBuf(period + width + MARGIN * 2, height);
  for (let x = -(period - MARGIN % period); x < sheet.w; x += period) {
    sheet.blit(tile, x, 0);
  }
  return sheet.toLayer(name, z, [parallax, 1], -MARGIN, y);
}

function ridge(buf, period, height, z, amplitude, base, colors, seed) {
  const random = seededRandom(seed);
  const knots = Math.max(10, Math.round(period / 19));
  const elevations = Array.from({ length: knots }, (_, i) => {
    const phase = i / knots * TAU;
    const broad = .49 + .23 * Math.cos(phase + seed) + .14 * Math.sin(3 * phase + seed);
    return base - amplitude * (broad + .24 * random());
  });
  const point = i => [
    Math.floor(i * period / knots),
    Math.round(elevations[(i + knots) % knots])
  ];
  for (let i = 0; i < knots; i++) {
    const [x, y] = point(i);
    const [next, nextY] = point(i + 1);
    const run = next - x;
    const tipX = Math.round(x + (.25 + random() * .9) * run);
    const tipY = Math.round(y + amplitude * (.47 + random() * .53));
    buf.brush({ z, nx: 0, ny: 0 });
    buf.poly([[x,y], [next,nextY], [next,height], [x,height]], colors[0]);
    buf.brush({ nx: -.42, ny: -.45 });
    buf.tri(x, y, next, nextY, tipX, tipY, colors[1]);
    buf.brush({ nx: .43, ny: -.19 });
    buf.tri(next, nextY, tipX, tipY, next, Math.min(height, tipY + run), colors[2]);
    buf.brush({ nx: -.18, ny: -.65 });
    buf.tri(x, y + 1, next, nextY + 1, Math.round((x + next) / 2), Math.round((y + nextY) / 2 + amplitude * .13), colors[3]);
  }
}

function pine(buf, x, base, tall, spread, colors, detailed) {
  const top = base - tall;
  buf.brush({ nx: 0, ny: 0 });
  buf.rect(x - Math.max(1, Math.round(spread / 10)), top + tall * .38, Math.max(2, Math.round(spread / 5)), tall * .73, colors[0]);
  const levels = detailed ? 5 : 4;
  for (let i = levels - 1; i >= 0; i--) {
    const y = top + i * tall * .135;
    const bottom = y + tall * (.39 + i * .026);
    const reach = spread * (.31 + i * .18);
    const notch = tall * .05;
    buf.brush({ nx: -.36, ny: -.4 });
    buf.poly([[x,y], [x - reach,bottom], [x - reach * .3,bottom - notch], [x,bottom + notch]], colors[1]);
    buf.brush({ nx: .45, ny: -.26 });
    buf.poly([[x,y], [x + reach,bottom - notch], [x + reach * .4,bottom - notch * 1.4], [x,bottom + notch]], colors[2]);
    if (detailed) {
      buf.brush({ nx: -.52, ny: -.56 });
      buf.tri(x, y + notch, x - reach * .83, bottom - notch * .6, x - reach * .31, bottom - notch * 1.9, colors[3]);
    }
  }
}

function woods(buf, period, height, spec) {
  const { ridgeY, relief, spacing, min, max, seed, colors, bank, detailed } = spec;
  const random = seededRandom(seed);
  const baseline = x => ridgeY + relief * (
    Math.sin(x / period * TAU * 2 + seed) * .58 + Math.sin(x / period * TAU * 5 + .9) * .42
  );
  const count = Math.ceil(period / spacing);
  const silhouette = Array.from({ length: count + 1 }, (_, i) => {
    const x = i / count * period;
    return [x, baseline(x) - 2];
  });
  buf.poly([...silhouette, [period,height], [0,height]], bank);
  const trees = Array.from({ length: count }, (_, i) => {
    const x = Math.floor((i + random()) / count * period);
    const tall = min + (max - min) * random() ** 1.4;
    return [x, baseline(x) + random() * relief * .9, tall, tall * (.19 + random() * .15)];
  }).sort((a, b) => a[1] - b[1]);
  for (const [x, y, tall, spread] of trees) {
    pine(buf, x, y, tall, spread, colors, detailed);
    if (x < spread) pine(buf, x + period, y, tall, spread, colors, detailed);
    if (x + spread >= period) pine(buf, x - period, y, tall, spread, colors, detailed);
  }
}

function viaduct(buf, period, arch, unit, height, visibleHeight) {
  const z = .446;
  const random = seededRandom(118);
  const deck = Math.max(8, Math.round(9 * unit));
  const radiusX = arch * .36;
  const pale = [0x897582, 0xa28b91, 0xad9497, 0x796e80, 0x93818c];
  for (let x = 0; x < period; x++) {
    const dx = Math.abs((x % arch) - arch / 2);
    const inside = dx < radiusX;
    const curve = inside ? Math.sqrt(1 - (dx / radiusX) ** 2) : 0;
    const opening = deck + Math.floor((1 - curve) * arch * .48) + 5;
    buf.brush({ z, occ: OCC_CAST, nx: .25, ny: .08 });
    buf.rect(x, 0, 1, inside ? opening : height, 0x63566d);
    if (inside) {
      buf.brush({ nx: -((x % arch) - arch / 2) / radiusX * .72, ny: -.43 });
      buf.rect(x, opening - Math.max(2, Math.floor(5 * unit)), 1, Math.max(2, Math.floor(5 * unit)), 0xa18a91);
    }
  }

  const rowHeight = Math.max(4, Math.round(6 * unit));
  const brickWidth = Math.max(5, Math.round(12 * unit));
  for (let y = deck + 2; y < height; y += rowHeight) {
    for (let x = -brickWidth; x < period; x += brickWidth) {
      const left = x + ((Math.floor(y / rowHeight) % 2) ? Math.floor(brickWidth / 2) : 0);
      const color = pale[Math.floor(random() * pale.length)];
      for (let i = Math.max(0, left); i < Math.min(period, left + brickWidth - 1); i++) {
        const dx = Math.abs((i % arch) - arch / 2);
        const opening = dx < radiusX ? deck + Math.floor((1 - Math.sqrt(1 - (dx / radiusX) ** 2)) * arch * .48) + 5 : height + 8;
        const body = Math.min(rowHeight - 1, opening - y - 5 * unit);
        if (body < 1) continue;
        buf.brush({ nx: .25, ny: .12 });
        buf.rect(i, y, 1, body, color);
      }
    }
  }

  buf.brush({ nx: -.12, ny: -.86 });
  buf.rect(0, 0, period, 3 * unit, 0xcbb6a1);
  buf.brush({ nx: .1, ny: .34 });
  buf.rect(0, 3 * unit, period, 4 * unit, 0x534959);
  buf.rect(0, deck, period, Math.max(1, 2 * unit), 0xc09ba0);
  const sleepers = Math.round(arch / (6 * unit));
  for (let x = 0; x < period; x += arch) {
    for (let i = 0; i < sleepers; i++) {
      buf.rect(x + Math.floor(i * arch / sleepers), 2 * unit, Math.max(1, 2 * unit), Math.max(1, 2 * unit), 0x968479);
    }
  }
  // Darken the low footings so the rail and key-lit arches stay the focal point.
  const shadeStart = Math.round(visibleHeight * .51);
  for (let y = shadeStart; y < height; y++) {
    const amount = Math.min(.39, .39 * (y - shadeStart) / Math.max(1, visibleHeight - shadeStart));
    for (let x = 0; x < period; x++) {
      if (!buf.has(x,y)) continue;
      const c = buf.colorAt(x,y);
      const shade = v => Math.round(v * (1 - amount));
      buf.tint(x, y, (shade(c >> 16 & 255) << 16) | (shade(c >> 8 & 255) << 8) | shade(c & 255));
    }
  }
}

export function buildTerrain(width, height, track, unit) {
  const arch = Math.max(68, Math.round(width * .16));
  const loop = arch * 16;
  const layers = [];
  const add = (name, z, parallax, top, paint) => {
    const start = Math.floor(top);
    const rows = height + MARGIN - start;
    layers.push(scrollingLayer(name, z, parallax, width, rows, start, loop, (buf, span) => paint(buf, span, rows)));
  };
  add('far-ridge', .88, .25, track * .45, (buf, span, rows) => {
    ridge(buf, span, rows, .88, track * .32, track * .34, [0x938aa2,0xb2a1b4,0x8c859f,0xc3afb9], 27);
  });
  add('shadow-ridge', .78, .375, track * .53, (buf, span, rows) => {
    ridge(buf, span, rows, .78, track * .29, track * .38, [0x687891,0x8990a0,0x626e8a,0xa4a2af], 7);
  });
  add('valley', .65, .50, track * .64, (buf, span, rows) => {
    ridge(buf, span, rows, .65, track * .18, track * .26, [0x546f77,0x788b88,0x516970,0x91a09a], 35);
    woods(buf, span, rows, {
      ridgeY: track * .285, relief: track * .051, spacing: 6.7 * unit, min: 7 * unit,
      max: 39 * unit, seed: 103, colors: [0x46636b,0x6b8986,0x425d68,0x819c93], bank: 0x527278
    });
  });
  add('ravine', .553, .75, track * .72, (buf, span, rows) => {
    woods(buf, span, rows, {
      ridgeY: (height - track * .72) * .57, relief: track * .075, spacing: 11 * unit,
      min: 11 * unit, max: 48 * unit, seed: 82, colors: [0x334d51,0x4f776d,0x304d5a,0x739183],
      bank: 0x3f5f5b, detailed: true
    });
  });
  add('rail-bridge', .446, 1, track, (buf, span, rows) => {
    viaduct(buf, span, arch, unit, rows, height - track);
  });
  add('near-pines', .238, 1.25, track + (height - track) * .15, (buf, span, rows) => {
    const random = seededRandom(221);
    const count = Math.ceil(span / (54 * unit));
    for (let i = 0; i < count; i++) {
      const x = Math.floor((i + random()) * span / count);
      const base = rows - MARGIN * .55 + random() * 29 * unit;
      const tall = (22 + random() ** 1.4 * 62) * unit;
      const spread = tall * .29;
      const colors = [0x202b36,0x456362,0x304751,0x5c756c];
      pine(buf, x, base, tall, spread, colors, true);
      if (x < spread) pine(buf, x + span, base, tall, spread, colors, true);
      if (x + spread >= span) pine(buf, x - span, base, tall, spread, colors, true);
    }
  });
  return { loop, layers };
}
