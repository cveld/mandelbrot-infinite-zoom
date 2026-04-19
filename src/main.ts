import { Renderer } from './renderer';
import { findGoodReference } from './perturbation';
import { type DD, ddFrom, ddAdd } from './doubledouble';

// ── Zoom target: seahorse valley ─────────────────────────────────────────────
const DEFAULT_CX = -0.743643887037158;
const DEFAULT_CY =  0.131825904205330;

// MAX_ITER is the compile-time shader constant (upper bound).
// Actual per-frame iterations are capped adaptively — see adaptiveIter().
const MAX_ITER = 2000;
const ZOOM_SPEED_DEFAULT = 0.994;

/** Iteration limit scaled to zoom depth.
 *  Low zoom → few iterations (fast GPU).  Deep zoom → more (still bounded).
 *  This prevents the GPU watchdog from triggering on shallow views. */
function adaptiveIter(s: number): number {
  const zoom = Math.max(1, 3.5 / s);
  return Math.min(MAX_ITER, Math.max(200, Math.ceil(200 * Math.log2(zoom + 1))));
}

// ── State ────────────────────────────────────────────────────────────────────
// View centre (what the user navigates to).
let cx: DD = ddFrom(DEFAULT_CX);
let cy: DD = ddFrom(DEFAULT_CY);
// Reference orbit centre (ideally inside the set; may differ from view centre).
let refCx: DD = cx;
let refCy: DD = cy;

let scale   = 3.5;
let zoomMul = ZOOM_SPEED_DEFAULT;
let paused  = false;

let orbitLen     = 0;
let orbitAtScale = Infinity;

// ── DOM ───────────────────────────────────────────────────────────────────────
const canvas      = document.getElementById('canvas')      as HTMLCanvasElement;
const zoomEl      = document.getElementById('zoom-val')!;
const iterEl      = document.getElementById('iter-val')!;
const rEl         = document.getElementById('r-val')!;
const iEl         = document.getElementById('i-val')!;
const scaleEl     = document.getElementById('scale-val')!;
const btnCopy     = document.getElementById('btn-copy')    as HTMLButtonElement;
const btnPaste    = document.getElementById('btn-paste')   as HTMLButtonElement;
const pasteStatus = document.getElementById('btn-paste-status')!;

function fitCanvas() {
  // Cap at 1× to avoid GPU watchdog on high-DPI displays.
  const dpr = Math.min(devicePixelRatio, 1);
  canvas.width  = Math.round(window.innerWidth  * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
}
fitCanvas();

const renderer = new Renderer(canvas, MAX_ITER);
window.addEventListener('resize', () => { fitCanvas(); renderer.resize(canvas.width, canvas.height); });

// ── Orbit ─────────────────────────────────────────────────────────────────────
function refreshOrbit() {
  // findGoodReference searches nearby if the view centre has a short orbit
  // (i.e. it is outside or near the edge of the Mandelbrot set).
  const ref = findGoodReference(cx, cy, scale, MAX_ITER);
  refCx = ref.refCx;
  refCy = ref.refCy;
  renderer.uploadOrbit(ref.orbit);
  orbitLen     = ref.orbit.length;
  orbitAtScale = scale;
}
refreshOrbit();

// ── Render offset ─────────────────────────────────────────────────────────────
// Returns the float64 offset (viewCentre − refCentre) for the shader.
// float32 precision is sufficient: even at scale 1e-20, pixel size ≈ 1e-23
// and float32 error at that magnitude ≈ 1e-30, far below pixel size.
function refOffset(): [number, number] {
  const ox = (cx[0] - refCx[0]) + (cx[1] - refCx[1]);
  const oy = (cy[0] - refCy[0]) + (cy[1] - refCy[1]);
  return [ox, oy];
}

// ── Animation loop ────────────────────────────────────────────────────────────
function frame() {
  if (!paused) {
    scale *= zoomMul;
    if (scale < orbitAtScale * 0.5 || scale > orbitAtScale * 2) {
      refreshOrbit();
    }
  }

  const renderIter = Math.min(orbitLen, adaptiveIter(scale));
  const [ox, oy] = refOffset();
  renderer.render(renderIter, scale, ox, oy);

  const zoomFactor = 3.5 / scale;
  zoomEl.textContent  = zoomFactor >= 1e6 ? zoomFactor.toExponential(2) : zoomFactor.toFixed(1);
  iterEl.textContent  = String(renderIter);
  rEl.textContent     = cx[0].toPrecision(17);
  iEl.textContent     = cy[0].toPrecision(17);
  scaleEl.textContent = scale.toPrecision(6);

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ── Helpers ───────────────────────────────────────────────────────────────────
function screenToWorldOffset(cssX: number, cssY: number, bounds: DOMRect) {
  const aspect = canvas.width / canvas.height;
  const nx =  (cssX - bounds.left) / bounds.width  - 0.5;
  const ny = -((cssY - bounds.top)  / bounds.height - 0.5); // y flipped
  return { offX: nx * scale * aspect, offY: ny * scale };
}

// ── Rectangle selection ───────────────────────────────────────────────────────
const selDiv   = document.getElementById('selection') as HTMLDivElement;
let dragStart: { x: number; y: number } | null = null;
const DRAG_THRESHOLD = 5;

canvas.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  dragStart = { x: e.clientX, y: e.clientY };
});

window.addEventListener('mousemove', (e) => {
  if (!dragStart) return;
  const dx = e.clientX - dragStart.x;
  const dy = e.clientY - dragStart.y;
  if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
  selDiv.style.display = 'block';
  selDiv.style.left    = `${Math.min(dragStart.x, e.clientX)}px`;
  selDiv.style.top     = `${Math.min(dragStart.y, e.clientY)}px`;
  selDiv.style.width   = `${Math.abs(dx)}px`;
  selDiv.style.height  = `${Math.abs(dy)}px`;
});

window.addEventListener('mouseup', (e) => {
  if (!dragStart || e.button !== 0) return;
  const start = dragStart;
  dragStart = null;
  selDiv.style.display = 'none';

  const dx = e.clientX - start.x;
  const dy = e.clientY - start.y;
  const bounds = canvas.getBoundingClientRect();

  if (Math.hypot(dx, dy) < DRAG_THRESHOLD) {
    // ── Plain click: recentre ─────────────────────────────────────────────
    const { offX, offY } = screenToWorldOffset(e.clientX, e.clientY, bounds);
    cx = ddAdd(cx, ddFrom(offX));
    cy = ddAdd(cy, ddFrom(offY));
    paused = true;
    refreshOrbit();
    return;
  }

  // ── Rectangle zoom ────────────────────────────────────────────────────────
  // Move view centre to the midpoint of the drawn rectangle.
  const midX = start.x + dx / 2;
  const midY = start.y + dy / 2;
  const { offX, offY } = screenToWorldOffset(midX, midY, bounds);
  cx = ddAdd(cx, ddFrom(offX));
  cy = ddAdd(cy, ddFrom(offY));

  // Scale: fit the longest relative dimension.
  // selH = fraction of canvas HEIGHT, selW = fraction of canvas WIDTH.
  // World height shown = scale, world width shown = scale * aspect.
  // New scale must satisfy: new_scale >= scale * selH  AND  new_scale >= scale * selW
  // (selW is already normalised to canvas width, so both fractions compare directly.)
  const selH = Math.abs(dy) / bounds.height;
  const selW = Math.abs(dx) / bounds.width;
  scale = scale * Math.max(selH, selW);

  paused = true;
  refreshOrbit();
});

// ── Keyboard ─────────────────────────────────────────────────────────────────
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') { e.preventDefault(); paused = !paused; }
  if (paused) {
    const step = scale * 0.1;
    if (e.code === 'ArrowLeft')  { cx = ddAdd(cx, ddFrom(-step)); refreshOrbit(); }
    if (e.code === 'ArrowRight') { cx = ddAdd(cx, ddFrom( step)); refreshOrbit(); }
    if (e.code === 'ArrowUp')    { cy = ddAdd(cy, ddFrom( step)); refreshOrbit(); }
    if (e.code === 'ArrowDown')  { cy = ddAdd(cy, ddFrom(-step)); refreshOrbit(); }
  }
});

// ── Clipboard ─────────────────────────────────────────────────────────────────

interface BookmarkPayload {
  r: number; rlo: number;
  i: number; ilo: number;
  scale: number;
}

btnCopy.addEventListener('click', () => {
  const payload: BookmarkPayload = {
    r: cx[0], rlo: cx[1],
    i: cy[0], ilo: cy[1],
    scale,
  };
  navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
});

let statusTimer = 0;
function showStatus(msg: string) {
  pasteStatus.textContent = msg;
  pasteStatus.classList.add('visible');
  clearTimeout(statusTimer);
  statusTimer = window.setTimeout(() => pasteStatus.classList.remove('visible'), 2000);
}

btnPaste.addEventListener('click', async () => {
  let text = '';
  try {
    text = await navigator.clipboard.readText();
  } catch {
    showStatus('⚠ clipboard denied');
    return;
  }
  try {
    const d = JSON.parse(text) as Partial<BookmarkPayload>;
    if (typeof d.r !== 'number' || typeof d.i !== 'number' || typeof d.scale !== 'number') {
      throw new Error('missing fields');
    }
    cx    = [d.r,   d.rlo ?? 0];
    cy    = [d.i,   d.ilo ?? 0];
    scale = d.scale;
    paused = true;
    refreshOrbit();
    showStatus('✓ jumped');
  } catch {
    showStatus('⚠ invalid data');
  }
});

// ── Scroll: zoom speed ────────────────────────────────────────────────────────
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const delta = e.deltaY > 0 ? 1.0005 : 0.9995;
  zoomMul = Math.max(0.97, Math.min(0.9999, zoomMul * delta));
}, { passive: false });
