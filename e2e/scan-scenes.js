// Synthetic photos of a page on different surfaces, for checking automatic edge detection.

/** A page with lines of "text" drawn as `quad` [[x,y] TL, TR, BR, BL] on a background */
export function scene(W, H, quad, bg, { shadow = false, seed = 7 } = {}) {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d');
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  if (bg === 'wood') {
    for (let i = 0; i < H; i += 3) {
      x.fillStyle = `rgb(${120 + rnd() * 40},${80 + rnd() * 30},${40 + rnd() * 20})`;
      x.fillRect(0, i, W, 3);
    }
  } else if (bg === 'clutter') {
    x.fillStyle = '#556';
    x.fillRect(0, 0, W, H);
    for (let i = 0; i < 25; i++) {
      x.fillStyle = `hsl(${rnd() * 360},40%,${20 + rnd() * 60}%)`;
      x.fillRect(rnd() * W, rnd() * H, 40 + rnd() * 200, 40 + rnd() * 200);
    }
  } else {
    x.fillStyle = { dark: '#2a2d33', light: '#c9c4bb', white: '#dcdcdc' }[bg];
    x.fillRect(0, 0, W, H);
  }
  const q = quad.map(([px, py]) => ({ x: px, y: py }));
  x.fillStyle = '#f4f1ea';
  x.beginPath();
  q.forEach((p, i) => (i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y)));
  x.closePath();
  x.fill();
  // Left-aligned lines of print: a strong edge just inside the paper's left side
  x.strokeStyle = '#222';
  x.lineWidth = 2;
  const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  for (let r = 0.1; r < 0.9; r += 0.035) {
    const L = lerp(q[0], q[3], r);
    const R = lerp(q[1], q[2], r);
    const a = lerp(L, R, 0.08);
    const b = lerp(L, R, 0.3 + rnd() * 0.6);
    x.beginPath();
    x.moveTo(a.x, a.y);
    x.lineTo(b.x, b.y);
    x.stroke();
  }
  if (shadow) {
    const g = x.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, 'rgba(0,0,0,0.45)');
    g.addColorStop(0.6, 'rgba(0,0,0,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, W, H);
  }
  // Sensor noise
  const d = x.getImageData(0, 0, W, H);
  for (let i = 0; i < d.data.length; i += 4) {
    const n = (rnd() - 0.5) * 16;
    d.data[i] += n;
    d.data[i + 1] += n;
    d.data[i + 2] += n;
  }
  x.putImageData(d, 0, 0);
  return c;
}

export const SCENES = [
  ['centered upright', 'dark', [[180, 200], [900, 210], [910, 1240], [170, 1230]]],
  ['tilted trapezoid', 'wood', [[300, 250], [780, 240], [1000, 1300], [80, 1320]]],
  ['rotated 15°', 'light', [[330, 150], [960, 320], [740, 1300], [110, 1130]]],
  ['rotated -12°', 'white', [[150, 330], [760, 180], [960, 1180], [330, 1330]]],
  ['small page', 'clutter', [[360, 480], [720, 470], [740, 980], [350, 990]]],
  ['A4 page', 'clutter', [[250, 260], [830, 250], [860, 1180], [230, 1200]]],
  ['near the edges', 'dark', [[40, 50], [1040, 40], [1050, 1400], [30, 1390]]],
  ['skewed', 'dark', [[250, 120], [1000, 300], [880, 1350], [60, 1200]]],
  ['skewed', 'wood', [[250, 120], [1000, 300], [880, 1350], [60, 1200]]],
];

/** Worst corner error of a detected quad, in % of the photo diagonal */
export function cornerError(found, quad, W, H) {
  const got = [found.topLeft, found.topRight, found.bottomRight, found.bottomLeft];
  return Math.max(...got.map((p, i) => Math.hypot(p.x - quad[i][0], p.y - quad[i][1]))) / Math.hypot(W, H) * 100;
}
