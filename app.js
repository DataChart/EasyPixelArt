'use strict';

const MAX_SIZE = 128;
const SLOTS = 20;
const MAX_PROJECTS = 5;
const MAX_UNDO = 100;
const KEYS = {
  draft: 'easypixelart.draft',
  projects: 'easypixelart.projects',
  saved: 'easypixelart.savedColors',
  recent: 'easypixelart.recentColors',
};

const $ = id => document.getElementById(id);
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));

/* ---------- Storage (this browser only) ---------- */

function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false; // Storage is full or turned off. Drawing still works.
  }
}

let noticeTimer;
function notify(text) {
  $('notice').textContent = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { $('notice').textContent = ''; }, 4000);
}

/* ---------- Color ---------- */

const toHex = rgb => '#' + rgb.map(n => n.toString(16).padStart(2, '0')).join('');
const toRgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const isHex = value => typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value);

// Hue is 0-360. Saturation and value are 0-100.
function hsvToRgb({ h, s, v }) {
  const channel = n => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * (v / 100) * (1 - (s / 100) * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return [channel(5), channel(3), channel(1)];
}

// Grays have no hue and black has no saturation, so those keep their previous
// setting. Otherwise the sliders would jump to 0 while being dragged.
function rgbToHsv([r, g, b], previous) {
  const max = Math.max(r, g, b);
  const range = max - Math.min(r, g, b);
  let h = previous.h;
  if (range) {
    if (max === r) h = ((g - b) / range + 6) % 6;
    else if (max === g) h = (b - r) / range + 2;
    else h = (r - g) / range + 4;
    h *= 60;
  }
  return { h, s: max ? (range / max) * 100 : previous.s, v: (max / 255) * 100 };
}

let hsv = { h: 8, s: 82, v: 91 };
let rgb = hsvToRgb(hsv);

function setHsv(change) {
  hsv = { ...hsv, ...change };
  rgb = hsvToRgb(hsv);
  showColor();
}

function setRgb(next) {
  rgb = next;
  hsv = rgbToHsv(rgb, hsv);
  showColor();
}

const useColor = hex => setRgb(toRgb(hex));

const withChannel = (i, n) => rgb.map((old, j) => (i === j ? n : old));
const cssHsv = change => toHex(hsvToRgb({ ...hsv, ...change }));
const gradient = stops => `linear-gradient(to right, ${stops.join(', ')})`;

const rgbSlider = (label, i) => ({
  label,
  max: 255,
  get: () => rgb[i],
  set: n => setRgb(withChannel(i, n)),
  track: () => gradient([toHex(withChannel(i, 0)), toHex(withChannel(i, 255))]),
});

const sliders = [
  rgbSlider('Red', 0),
  rgbSlider('Green', 1),
  rgbSlider('Blue', 2),
  {
    label: 'Saturation', max: 100, get: () => hsv.s, set: s => setHsv({ s }),
    track: () => gradient([cssHsv({ s: 0 }), cssHsv({ s: 100 })]),
  },
  {
    label: 'Tone', max: 360, get: () => hsv.h, set: h => setHsv({ h }),
    track: () => gradient([0, 60, 120, 180, 240, 300, 360].map(h => toHex(hsvToRgb({ h, s: 100, v: 100 })))),
  },
  {
    label: 'Value', max: 100, get: () => hsv.v, set: v => setHsv({ v }),
    track: () => gradient([cssHsv({ v: 0 }), cssHsv({ v: 100 })]),
  },
];

for (const slider of sliders) {
  const label = document.createElement('label');
  slider.input = Object.assign(document.createElement('input'), { type: 'range', min: 0, max: slider.max });
  slider.output = document.createElement('output');
  slider.input.addEventListener('input', () => slider.set(Number(slider.input.value)));
  label.append(slider.label, slider.input, slider.output);
  $('sliders').append(label);
}

function showColor() {
  for (const { input, output, get, track } of sliders) {
    const value = Math.round(get());
    input.value = value;
    output.textContent = value;
    input.style.setProperty('--track', track());
  }
  $('square').style.setProperty('--pure', toHex(hsvToRgb({ h: hsv.h, s: 100, v: 100 })));
  $('squareThumb').style.left = `${hsv.s}%`;
  $('squareThumb').style.top = `${100 - hsv.v}%`;
  $('currentSwatch').style.setProperty('--current', toHex(rgb));
  $('hexInput').value = toHex(rgb);
}

function pickFromSquare(event) {
  const box = $('square').getBoundingClientRect();
  setHsv({
    s: clamp((event.clientX - box.left) / box.width, 0, 1) * 100,
    v: 100 - clamp((event.clientY - box.top) / box.height, 0, 1) * 100,
  });
}
$('square').addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  $('square').setPointerCapture(event.pointerId);
  pickFromSquare(event);
});
$('square').addEventListener('pointermove', event => {
  if ($('square').hasPointerCapture(event.pointerId)) pickFromSquare(event);
});

$('hexInput').addEventListener('change', () => {
  let text = $('hexInput').value.trim().toLowerCase().replace(/^#?/, '#');
  if (/^#[0-9a-f]{3}$/.test(text)) text = text.replace(/[0-9a-f]/g, '$&$&');
  if (isHex(text)) useColor(text);
  else showColor();
});

/* ---------- Saved and recent colors ---------- */

const readColors = key => {
  const list = read(key, []);
  return Array.from({ length: SLOTS }, (_, i) => (isHex(list[i]) ? list[i] : null));
};
const savedColors = readColors(KEYS.saved);
let recentColors = readColors(KEYS.recent).filter(Boolean);

function makeSlots(container) {
  return Array.from({ length: SLOTS }, () => {
    const button = Object.assign(document.createElement('button'), { type: 'button' });
    container.append(button);
    return button;
  });
}

function showSlot(button, hex, label, emptyLabel) {
  button.classList.toggle('empty', !hex);
  if (hex) button.style.setProperty('--swatch', hex);
  else button.style.removeProperty('--swatch');
  button.title = hex || emptyLabel;
  button.setAttribute('aria-label', `${label}: ${hex || 'empty'}`);
}

const savedSlots = makeSlots($('savedColors'));
const recentSlots = makeSlots($('recentColors'));

function setSaved(i, hex) {
  savedColors[i] = hex;
  write(KEYS.saved, savedColors);
  showSaved(i);
}
const showSaved = i => showSlot(savedSlots[i], savedColors[i], `Saved color ${i + 1}`, 'Save the current color here');

savedSlots.forEach((button, i) => {
  let holdTimer;
  let held = false;
  button.addEventListener('pointerdown', event => {
    held = false;
    clearTimeout(holdTimer);
    if (event.button !== 0 || !savedColors[i]) return;
    holdTimer = setTimeout(() => { held = true; setSaved(i, null); }, 600);
  });
  for (const type of ['pointerup', 'pointerleave', 'pointercancel']) {
    button.addEventListener(type, () => clearTimeout(holdTimer));
  }
  button.addEventListener('contextmenu', event => {
    event.preventDefault();
    clearTimeout(holdTimer);
    if (savedColors[i]) {
      held = event.pointerType === 'touch';
      setSaved(i, null);
    }
  });
  button.addEventListener('keydown', event => {
    if (event.key === 'Delete' || event.key === 'Backspace') setSaved(i, null);
  });
  button.addEventListener('click', event => {
    // The click that ends a hold must not save the color again.
    if (held && event.detail) { held = false; return; }
    if (savedColors[i]) useColor(savedColors[i]);
    else setSaved(i, toHex(rgb));
  });
  showSaved(i);
});

function showRecent() {
  recentSlots.forEach((button, i) => {
    showSlot(button, recentColors[i], `Recent color ${i + 1}`, 'Colors you draw with show up here');
    button.disabled = !recentColors[i];
  });
}
recentSlots.forEach((button, i) => button.addEventListener('click', () => useColor(recentColors[i])));

function rememberColor(hex) {
  if (recentColors[0] === hex) return;
  recentColors = [hex, ...recentColors.filter(color => color !== hex)].slice(0, SLOTS);
  write(KEYS.recent, recentColors);
  showRecent();
}

/* ---------- Drawing ---------- */

// A project is { id, name, width, height, pixels }. Pixels run row by row, and
// each one is a "#rrggbb" string, or null when it is empty.
const blankPixels = (width, height) => Array(width * height).fill(null);
const newProject = (width, height) => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
  name: 'Untitled',
  width,
  height,
  pixels: blankPixels(width, height),
});

const isSize = n => Number.isInteger(n) && n >= 1 && n <= MAX_SIZE;
const isProject = p => Boolean(p) && typeof p.id === 'string' && typeof p.name === 'string'
  && isSize(p.width) && isSize(p.height) && Array.isArray(p.pixels)
  && p.pixels.length === p.width * p.height && p.pixels.every(c => c === null || isHex(c));

const draft = read(KEYS.draft, null);
let project = isProject(draft?.project) ? draft.project : newProject(16, 16);
let unsaved = isProject(draft?.project) && Boolean(draft.unsaved);
let undoStack = [];
let redoStack = [];
let tool = 'draw';

const canvas = $('canvas');
const context = canvas.getContext('2d');

// The drawing as a canvas, with each pixel `scale` wide.
function toCanvas({ width, height, pixels }, scale = 1) {
  const picture = Object.assign(document.createElement('canvas'), { width: width * scale, height: height * scale });
  const pen = picture.getContext('2d');
  pixels.forEach((color, i) => {
    if (!color) return;
    pen.fillStyle = color;
    pen.fillRect((i % width) * scale, Math.floor(i / width) * scale, scale, scale);
  });
  return picture;
}

function render() {
  const { width, height, pixels } = project;
  const ratio = window.devicePixelRatio || 1;
  const stage = $('stage');
  // Whole device pixels per square keep every square the same size.
  const cell = Math.max(1, Math.floor(Math.min(stage.clientWidth / width, stage.clientHeight / height) * ratio));
  if (canvas.width !== width * cell || canvas.height !== height * cell) {
    canvas.width = width * cell;
    canvas.height = height * cell;
  }
  canvas.style.width = `${canvas.width / ratio}px`;
  canvas.style.height = `${canvas.height / ratio}px`;
  canvas.setAttribute('aria-label', `Drawing, ${height} high by ${width} wide`);

  const half = Math.ceil(cell / 2);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const color = pixels[y * width + x];
      context.fillStyle = color || '#ffffff';
      context.fillRect(x * cell, y * cell, cell, cell);
      if (!color && cell > 1) {
        context.fillStyle = '#e9e9e9';
        context.fillRect(x * cell, y * cell, half, half);
        context.fillRect(x * cell + half, y * cell + half, cell - half, cell - half);
      }
    }
  }
  if (cell / ratio >= 5) {
    context.fillStyle = 'rgba(128, 128, 128, .45)';
    for (let x = 1; x < width; x++) context.fillRect(x * cell, 0, 1, canvas.height);
    for (let y = 1; y < height; y++) context.fillRect(0, y * cell, canvas.width, 1);
  }
}

let renderQueued = false;
function queueRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; render(); });
}

function showProject() {
  $('heightInput').value = project.height;
  $('widthInput').value = project.width;
  $('projectName').textContent = project.name + (unsaved ? ' (not saved)' : '');
  $('undoButton').disabled = !undoStack.length;
  $('redoButton').disabled = !redoStack.length;
  queueRender();
}

const keepDraft = () => write(KEYS.draft, { project, unsaved });

function changed() {
  unsaved = true;
  keepDraft();
  showProject();
}

const snapshot = () => ({ width: project.width, height: project.height, pixels: project.pixels.slice() });

function pushUndo(state) {
  undoStack.push(state);
  if (undoStack.length > MAX_UNDO) undoStack.shift();
  redoStack = [];
}

function step(from, to) {
  if (!from.length || stroke) return;
  to.push(snapshot());
  Object.assign(project, from.pop());
  changed();
}
const undo = () => step(undoStack, redoStack);
const redo = () => step(redoStack, undoStack);

function resize(width, height) {
  if (width === project.width && height === project.height) return;
  pushUndo(snapshot());
  const old = project.pixels;
  const pixels = blankPixels(width, height);
  for (let y = 0; y < Math.min(height, project.height); y++) {
    for (let x = 0; x < Math.min(width, project.width); x++) {
      pixels[y * width + x] = old[y * project.width + x];
    }
  }
  Object.assign(project, { width, height, pixels });
  changed();
}

function plot(x, y, color) {
  if (x >= 0 && y >= 0 && x < project.width && y < project.height) {
    project.pixels[y * project.width + x] = color;
  }
}

// Joins two points, so that fast strokes have no gaps.
function line(from, to, color) {
  let { x, y } = from;
  const dx = Math.abs(to.x - x);
  const dy = -Math.abs(to.y - y);
  const stepX = Math.sign(to.x - x);
  const stepY = Math.sign(to.y - y);
  let error = dx + dy;
  for (;;) {
    plot(x, y, color);
    if (x === to.x && y === to.y) return;
    const doubled = 2 * error;
    if (doubled >= dy) { error += dy; x += stepX; }
    if (doubled <= dx) { error += dx; y += stepY; }
  }
}

function fill({ x, y }, color) {
  const { width, height, pixels } = project;
  const target = pixels[y * width + x];
  if (target === color) return;
  const queue = [[x, y]];
  while (queue.length) {
    const [cx, cy] = queue.pop();
    if (cx < 0 || cy < 0 || cx >= width || cy >= height || pixels[cy * width + cx] !== target) continue;
    pixels[cy * width + cx] = color;
    queue.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
  }
}

function cellAt(event) {
  const box = canvas.getBoundingClientRect();
  return {
    x: Math.floor(((event.clientX - box.left) / box.width) * project.width),
    y: Math.floor(((event.clientY - box.top) / box.height) * project.height),
  };
}

let stroke = null; // { pointerId, last, color, before } while drawing

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || stroke) return;
  const at = cellAt(event);
  at.x = clamp(at.x, 0, project.width - 1);
  at.y = clamp(at.y, 0, project.height - 1);
  if (tool === 'pick') {
    const color = project.pixels[at.y * project.width + at.x];
    if (color) useColor(color);
    setTool('draw');
    return;
  }
  const color = tool === 'erase' ? null : toHex(rgb);
  if (color) rememberColor(color);
  stroke = { pointerId: event.pointerId, last: at, color, before: snapshot() };
  if (tool === 'fill') {
    fill(at, color);
    endStroke();
    return;
  }
  canvas.setPointerCapture(event.pointerId);
  plot(at.x, at.y, color);
  queueRender();
});

canvas.addEventListener('pointermove', event => {
  if (stroke?.pointerId !== event.pointerId) return;
  const at = cellAt(event);
  line(stroke.last, at, stroke.color);
  stroke.last = at;
  queueRender();
});

function endStroke() {
  if (!stroke) return;
  const { before } = stroke;
  stroke = null;
  if (before.pixels.every((color, i) => color === project.pixels[i])) return;
  pushUndo(before);
  changed();
}
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (stroke?.pointerId === event.pointerId) endStroke();
  });
}

function setTool(next) {
  tool = next;
  for (const button of $('tools').children) {
    button.setAttribute('aria-pressed', button.dataset.tool === tool);
  }
}
$('tools').addEventListener('click', event => {
  if (event.target.dataset.tool) setTool(event.target.dataset.tool);
});
$('undoButton').addEventListener('click', undo);
$('redoButton').addEventListener('click', redo);

function applySize() {
  const height = Math.round(Number($('heightInput').value));
  const width = Math.round(Number($('widthInput').value));
  if (width && height) resize(clamp(width, 1, MAX_SIZE), clamp(height, 1, MAX_SIZE));
  showProject();
}
$('sizeForm').noValidate = true; // applySize brings any number into range.
$('sizeForm').addEventListener('change', applySize);
$('sizeForm').addEventListener('submit', event => { event.preventDefault(); applySize(); });

/* ---------- Projects ---------- */

const readProjects = () => {
  const list = read(KEYS.projects, []);
  return Array.isArray(list) ? list.filter(isProject).slice(0, MAX_PROJECTS) : [];
};

function addToRecent() {
  const others = readProjects().filter(p => p.id !== project.id);
  return write(KEYS.projects, [{ ...project, savedAt: Date.now() }, ...others].slice(0, MAX_PROJECTS));
}

// Opening something else never throws work away: an unsaved drawing goes to
// the recent projects first.
function openProject(next) {
  const keep = unsaved && project.pixels.some(Boolean);
  if (keep && !addToRecent()) {
    notify('Your current drawing could not be kept. Save it before you open another.');
    return false;
  }
  project = next;
  unsaved = false;
  undoStack = [];
  redoStack = [];
  keepDraft();
  showProject();
  if (keep) notify('Your last drawing is under Load.');
  return true;
}

$('newButton').addEventListener('click', () => openProject(newProject(project.width, project.height)));

function showProjects() {
  const projects = readProjects();
  $('recentProjects').replaceChildren(...projects.map(saved => {
    const item = document.createElement('li');
    const button = Object.assign(document.createElement('button'), { type: 'button' });
    const image = Object.assign(document.createElement('img'), { src: toCanvas(saved).toDataURL(), alt: '' });
    const text = document.createElement('span');
    const name = Object.assign(document.createElement('strong'), { textContent: saved.name });
    const when = new Date(saved.savedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
    const about = Object.assign(document.createElement('small'), { textContent: `${saved.height} × ${saved.width}, ${when}` });
    text.append(name, about);
    button.append(image, text);
    button.addEventListener('click', () => {
      const { savedAt, ...rest } = saved;
      // The open drawing may be this same project with newer changes. Give the
      // older copy its own id, so that both are kept.
      if (unsaved && rest.id === project.id) rest.id = newProject(1, 1).id;
      openProject(rest);
      $('loadMenu').hidePopover();
    });
    item.append(button);
    return item;
  }));
  if (!projects.length) {
    $('recentProjects').append(Object.assign(document.createElement('li'), { textContent: 'Projects you save show up here.' }));
  }
}
$('loadMenu').addEventListener('beforetoggle', event => {
  if (event.newState === 'open') showProjects();
});

$('browseButton').addEventListener('click', () => $('fileInput').click());
$('fileInput').addEventListener('change', async () => {
  const file = $('fileInput').files[0];
  $('fileInput').value = '';
  if (!file) return;
  $('loadMenu').hidePopover();
  try {
    const picture = await readPicture(file);
    openProject({ ...newProject(1, 1), name: file.name.replace(/\.[^.]*$/, '').slice(0, 60) || 'Untitled', ...picture });
  } catch {
    notify('That file could not be opened as a picture.');
  }
});

async function readPicture(file) {
  const image = await createImageBitmap(file);
  const get = (width, height) => {
    const pen = Object.assign(document.createElement('canvas'), { width, height }).getContext('2d');
    pen.imageSmoothingQuality = 'high';
    pen.drawImage(image, 0, 0, width, height);
    return new Uint32Array(pen.getImageData(0, 0, width, height).data.buffer);
  };
  let { width, height } = image;
  let colors;
  if (width <= MAX_SIZE && height <= MAX_SIZE) {
    colors = get(width, height);
  } else {
    const full = get(width, height);
    const scale = findScale(full, width, height);
    if (scale) {
      // A scaled-up pixel drawing: take one sample from each square.
      const across = width / scale;
      colors = Array.from({ length: across * (height / scale) }, (_, i) =>
        full[Math.floor(i / across) * scale * width + (i % across) * scale]);
      width = across;
      height /= scale;
    } else {
      const shrink = MAX_SIZE / Math.max(width, height);
      width = Math.max(1, Math.round(width * shrink));
      height = Math.max(1, Math.round(height * shrink));
      colors = get(width, height);
      notify(`Shrunk to ${height} × ${width} to fit.`);
    }
  }
  const bytes = new Uint8Array(Uint32Array.from(colors).buffer);
  const pixels = Array.from({ length: width * height }, (_, i) =>
    (bytes[i * 4 + 3] < 128 ? null : toHex([...bytes.subarray(i * 4, i * 4 + 3)])));
  return { width, height, pixels };
}

// The largest square size that a scaled-up picture is made of, or 0 when it
// isn't one that fits the canvas. Color edges can only fall between squares.
function findScale(colors, width, height) {
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  let scale = gcd(width, height);
  const smallest = Math.max(width, height) / MAX_SIZE;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (x && colors[i] !== colors[i - 1]) scale = gcd(scale, x);
      if (y && colors[i] !== colors[i - width]) scale = gcd(scale, y);
    }
    if (scale < smallest) return 0;
  }
  return scale;
}

$('saveMenu').addEventListener('beforetoggle', event => {
  if (event.newState === 'open') $('nameInput').value = project.name;
});
$('saveMenu').addEventListener('toggle', event => {
  if (event.newState !== 'open') return;
  $('nameInput').focus();
  $('nameInput').select();
});

function download(blob, filename) {
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: filename });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

const toBlob = picture => new Promise(resolve => picture.toBlob(resolve, 'image/png'));
const fileName = suffix => `${project.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '-')}${suffix}.png`;

function applyName() {
  project.name = $('nameInput').value.trim() || 'Untitled';
  $('saveMenu').hidePopover();
}

$('saveMenu').addEventListener('submit', async event => {
  event.preventDefault();
  applyName();
  const kept = addToRecent();
  unsaved = false;
  keepDraft();
  showProject();
  if (!kept) notify('Saved as a file only. This browser has no room for recent projects.');
  await download(await toBlob(toCanvas(project)), fileName(''));
});

$('exportButton').addEventListener('click', async () => {
  applyName();
  keepDraft();
  showProject();
  const scale = Math.ceil(1024 / Math.max(project.width, project.height));
  await download(await toBlob(toCanvas(project, scale)), fileName(' large'));
});

/* ---------- Keyboard ---------- */

const toolKeys = { b: 'draw', e: 'erase', f: 'fill', i: 'pick' };
document.addEventListener('keydown', event => {
  const key = event.key.toLowerCase();
  if ((event.ctrlKey || event.metaKey) && key === 's') {
    event.preventDefault();
    if (!$('saveMenu').matches(':popover-open')) $('saveMenu').showPopover();
    return;
  }
  if (event.target.matches('input:not([type=range])')) return;
  if (event.ctrlKey || event.metaKey) {
    if (key === 'z') { event.preventDefault(); (event.shiftKey ? redo : undo)(); }
    if (key === 'y') { event.preventDefault(); redo(); }
  } else if (!event.altKey && toolKeys[key]) {
    setTool(toolKeys[key]);
  }
});

new ResizeObserver(queueRender).observe($('stage'));
setTool('draw');
showColor();
showRecent();
showProject();
