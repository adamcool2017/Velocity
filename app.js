
"use strict";

// ==========================================
// VELOCITY SPEEDOMETER
// Faster colour detection version
// ==========================================

const video = document.getElementById("video");
const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d", { willReadFrequently: true });

const mphEl = document.getElementById("mph");
const kmhEl = document.getElementById("kmh");
const rpmEl = document.getElementById("rpm");
const rotationsEl = document.getElementById("rotations");
const statusEl = document.getElementById("status");

const wheelSizeSelect = document.getElementById("wheelSize");
const colorChoiceSelect = document.getElementById("colorChoice");
const circumferenceEl = document.getElementById("circumference");
const toggleButton = document.getElementById("toggleButton");

// Smaller image = faster detection
const DETECT_WIDTH = 320;
const DETECT_HEIGHT = 240;

const detectCanvas = document.createElement("canvas");
detectCanvas.width = DETECT_WIDTH;
detectCanvas.height = DETECT_HEIGHT;

const detectCtx = detectCanvas.getContext("2d", {
  willReadFrequently: true
});

let measuring = true;
let wheelDiameter = 20;
let colorChoice = "Yellow";

const STOP_TIMEOUT = 0.6;
const SMOOTHING_TIME = 0.2;
const STOP_SMOOTHING_TIME = 0.08;
const MIN_RPM = 3;

const MIN_MARKER_AREA = 8;
const MAX_MASK_COVERAGE = 0.06;
const MIN_CIRCULARITY = 0.20;
const HISTORY_WINDOW = 2;

let positionHistory = [];
let rawRpmValues = [];

let lastMarkerTime = performance.now() / 1000;
let lastFrameTime = performance.now() / 1000;

let totalRotations = 0;
let rpm = 0;
let smoothMph = 0;
let mph = 0;
let shownMph = 0;

// ==========================================
// COLOUR SETTINGS
// ==========================================

const COLOUR_RANGES = {
  Yellow: [
    { lower: [20, 90, 90], upper: [38, 255, 255] }
  ],

  Green: [
    { lower: [35, 60, 60], upper: [90, 255, 255] }
  ],

  Blue: [
    { lower: [90, 70, 50], upper: [135, 255, 255] }
  ],

  Orange: [
    { lower: [5, 100, 90], upper: [25, 255, 255] }
  ],

  Red: [
    { lower: [0, 90, 70], upper: [12, 255, 255] },
    { lower: [168, 90, 70], upper: [180, 255, 255] }
  ]
};

// ==========================================
// RGB TO HSV
// ==========================================

function rgbToHsv(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;

  let h = 0;
  const s = max === 0 ? 0 : d / max;
  const v = max;

  if (d !== 0) {
    if (max === r) {
      h = ((g - b) / d) % 6;
    } else if (max === g) {
      h = (b - r) / d + 2;
    } else {
      h = (r - g) / d + 4;
    }

    h *= 30;

    if (h < 0) h += 180;
  }

  return [h, s * 255, v * 255];
}

// ==========================================
// COLOUR MATCHING
// ==========================================

function inColorRange(hsv, ranges) {
  const [h, s, v] = hsv;

  for (const range of ranges) {
    const [hl, sl, vl] = range.lower;
    const [hu, su, vu] = range.upper;

    const hueMatches = hl > hu
      ? h >= hl || h <= hu
      : h >= hl && h <= hu;

    if (
      hueMatches &&
      s >= sl && s <= su &&
      v >= vl && v <= vu
    ) {
      return true;
    }
  }

  return false;
}

// ==========================================
// FAST MARKER DETECTION
// ==========================================

function findMarker(mask, width, height) {
  const totalPixels = width * height;

  let coverage = 0;

  for (let i = 0; i < totalPixels; i++) {
    if (mask[i]) coverage++;
  }

  if (coverage / totalPixels > MAX_MASK_COVERAGE) {
    return { pos: null, reason: "too_much" };
  }

  if (coverage < MIN_MARKER_AREA) {
    return { pos: null, reason: "none" };
  }

  const visited = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);

  let bestX = 0;
  let bestY = 0;
  let bestArea = 0;

  for (let start = 0; start < totalPixels; start++) {
    if (!mask[start] || visited[start]) continue;

    let head = 0;
    let tail = 0;

    queue[tail++] = start;
    visited[start] = 1;

    let sumX = 0;
    let sumY = 0;
    let area = 0;

    while (head < tail) {
      const idx = queue[head++];

      const x = idx % width;
      const y = Math.floor(idx / width);

      sumX += x;
      sumY += y;
      area++;

      const left = x > 0 ? idx - 1 : -1;
      const right = x < width - 1 ? idx + 1 : -1;
      const up = y > 0 ? idx - width : -1;
      const down = y < height - 1 ? idx + width : -1;

      if (left >= 0 && mask[left] && !visited[left]) {
        visited[left] = 1;
        queue[tail++] = left;
      }

      if (right >= 0 && mask[right] && !visited[right]) {
        visited[right] = 1;
        queue[tail++] = right;
      }

      if (up >= 0 && mask[up] && !visited[up]) {
        visited[up] = 1;
        queue[tail++] = up;
      }

      if (down >= 0 && mask[down] && !visited[down]) {
        visited[down] = 1;
        queue[tail++] = down;
      }
    }

    if (area > bestArea) {
      bestArea = area;
      bestX = sumX / area;
      bestY = sumY / area;
    }
  }

  if (bestArea < MIN_MARKER_AREA) {
    return { pos: null, reason: "none" };
  }

  return {
    pos: [
      bestX * canvas.width / width,
      bestY * canvas.height / height
    ],
    reason: "ok"
  };
}

// ==========================================
// CIRCLE FITTING
// ==========================================

function mean(arr) {
  if (!arr.length) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function median(values) {
  if (!values.length) return 0;

  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);

  return sorted.length % 2
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function fitCircle(xs, ys) {
  const n = xs.length;

  if (n < 3 || xs.length !== ys.length) return null;

  let sumX = 0, sumY = 0;
  let sumX2 = 0, sumY2 = 0;
  let sumXY = 0, sumX3 = 0, sumY3 = 0;
  let sumX1Y2 = 0, sumX2Y1 = 0;

  for (let i = 0; i < n; i++) {
    const x = xs[i];
    const y = ys[i];
    const x2 = x * x;
    const y2 = y * y;

    sumX += x;
    sumY += y;
    sumX2 += x2;
    sumY2 += y2;
    sumXY += x * y;
    sumX3 += x2 * x;
    sumY3 += y2 * y;
    sumX1Y2 += x * y2;
    sumX2Y1 += x2 * y;
  }

  const C = n * sumX2 - sumX * sumX;
  const D = n * sumXY - sumX * sumY;

  const E =
    n * sumX3 + n * sumX1Y2 -
    (sumX2 + sumY2) * sumX;

  const G = n * sumY2 - sumY * sumY;

  const H =
    n * sumX2Y1 + n * sumY3 -
    (sumX2 + sumY2) * sumY;

  const denominator = C * G - D * D;

  if (Math.abs(denominator) < 1e-9) return null;

  const a = (H * D - E * G) / denominator;
  const b = (H * C - E * D) / (D * D - G * C);

  const cx = a / 2;
  const cy = b / 2;

  const radiusSquared =
    (sumX2 + sumY2 - 2 * a * sumX - 2 * b * sumY) / n +
    a * a / 4 +
    b * b / 4;

  if (!Number.isFinite(radiusSquared) || radiusSquared <= 0) {
    return null;
  }

  const radius = Math.sqrt(radiusSquared);

  const errors = [];

  for (let i = 0; i < n; i++) {
    errors.push(
      Math.abs(
        Math.hypot(xs[i] - cx, ys[i] - cy) - radius
      ) / radius
    );
  }

  const error = mean(errors);

  if (![cx, cy, radius, error].every(Number.isFinite)) {
    return null;
  }

  return { cx, cy, radius, error };
}

// ==========================================
// RPM ESTIMATION
// ==========================================

function estimateRpmCircle(now) {
  if (positionHistory.length < 8) return null;

  const times = positionHistory.map(p => p[0]);
  const xs = positionHistory.map(p => p[1]);
  const ys = positionHistory.map(p => p[2]);

  if (now - times[times.length - 1] > 0.35) {
    return null;
  }

  const fit = fitCircle(xs, ys);

  if (!fit || fit.radius < 12 || fit.radius > 1000) {
    return null;
  }

  if (fit.error > 0.2) return null;

  const rawAngles = xs.map((x, i) =>
    Math.atan2(fit.cy - ys[i], x - fit.cx)
  );

  const sortedAngles = [...rawAngles].sort((a, b) => a - b);
  const gaps = [];

  for (let i = 1; i < sortedAngles.length; i++) {
    gaps.push(sortedAngles[i] - sortedAngles[i - 1]);
  }

  gaps.push(
    sortedAngles[0] + 2 * Math.PI -
    sortedAngles[sortedAngles.length - 1]
  );

  const coverage =
    360 - Math.max(...gaps) * 180 / Math.PI;

  if (coverage < 120) return null;

  let windowTime = 0.5;

  if (rpm >= 5) {
    windowTime = Math.min(Math.max(60 / rpm, 0.3), 1.2);
  }

  let startIndex = times.findIndex(
    t => t >= now - windowTime
  );

  if (startIndex < 0) startIndex = 0;

  if (startIndex > times.length - 6) {
    startIndex = times.length - 6;
  }

  const elapsed = times
    .slice(startIndex)
    .map(t => t - times[startIndex]);

  const angles = rawAngles
    .slice(startIndex)
    .map(a => a * 180 / Math.PI);

  for (let i = 1; i < angles.length; i++) {
    while (angles[i] - angles[i - 1] > 180) {
      angles[i] -= 360;
    }

    while (angles[i] - angles[i - 1] < -180) {
      angles[i] += 360;
    }
  }

  const n = elapsed.length;

  let sumX = 0, sumY = 0;
  let sumXY = 0, sumXX = 0;

  for (let i = 0; i < n; i++) {
    sumX += elapsed[i];
    sumY += angles[i];
    sumXY += elapsed[i] * angles[i];
    sumXX += elapsed[i] * elapsed[i];
  }

  const denominator = n * sumXX - sumX * sumX;

  if (Math.abs(denominator) < 1e-9) return null;

  const slope =
    (n * sumXY - sumX * sumY) / denominator;

  const result = Math.abs(slope) / 6;

  return Number.isFinite(result) ? result : null;
}

function estimateRpm(now) {
  return estimateRpmCircle(now) ?? 0;
}

// ==========================================
// SPEED CALCULATION
// ==========================================

function calculateSpeed(now, delta) {
  const circumferenceInches = Math.PI * wheelDiameter;

  rawRpmValues.push(estimateRpm(now));

  if (rawRpmValues.length > 5) {
    rawRpmValues.shift();
  }

  const valid = rawRpmValues.filter(
    value => Number.isFinite(value) && value > 0
  );

  let filteredRpm = valid.length ? median(valid) : 0;

  if (filteredRpm < MIN_RPM) filteredRpm = 0;

  const rawMph =
    filteredRpm * circumferenceInches * 60 / 63360;

  totalRotations += filteredRpm / 60 * delta;

  const timeConstant =
    rawMph > 0 ? SMOOTHING_TIME : STOP_SMOOTHING_TIME;

  const alpha = 1 - Math.exp(-delta / timeConstant);

  smoothMph += (rawMph - smoothMph) * alpha;

  if (!Number.isFinite(smoothMph) || smoothMph < 0.05) {
    smoothMph = 0;
  }

  rpm = filteredRpm;
  mph = smoothMph;
}

function resetSpeed() {
  rawRpmValues = [];
  rpm = 0;
  mph = 0;
  smoothMph = 0;
  shownMph = 0;
  totalRotations = 0;
}

// ==========================================
// DISPLAY
// ==========================================

function updateSpeedDisplay(force = false) {
  if (!force && Math.abs(mph - shownMph) < 0.15) return;

  shownMph = Number.isFinite(mph) ? mph : 0;

  mphEl.textContent = shownMph.toFixed(1);
  kmhEl.textContent = (shownMph * 1.609344).toFixed(1);

  rpmEl.textContent = `RPM: ${rpm.toFixed(0)}`;
  rotationsEl.textContent =
    `Rotations: ${totalRotations.toFixed(2)}`;
}

function setStatus(text) {
  if (statusEl.textContent !== text) {
    statusEl.textContent = text;
  }
}

function drawMarker(cx, cy) {
  ctx.strokeStyle = "red";
  ctx.lineWidth = 3;

  ctx.beginPath();
  ctx.arc(cx, cy, 10, 0, 2 * Math.PI);
  ctx.stroke();
}

// ==========================================
// CAMERA
// ==========================================

async function startVideo() {
  try {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Camera access is not available. Use HTTPS.");
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: "environment",
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 30, max: 30 }
      }
    });

    video.srcObject = stream;

    await video.play();

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    lastFrameTime = performance.now() / 1000;

    requestAnimationFrame(processFrame);

  } catch (err) {
    setStatus(`Camera error: ${err.message}`);
  }
}

// ==========================================
// MAIN CAMERA PROCESSING
// ==========================================

function processFrame() {
  if (video.readyState < 2) {
    requestAnimationFrame(processFrame);
    return;
  }

  const now = performance.now() / 1000;
  let delta = now - lastFrameTime;

  lastFrameTime = now;
  delta = Math.min(Math.max(delta, 0), 0.1);

  // Draw full-size preview
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

  // Draw a smaller copy for faster detection
  detectCtx.drawImage(
    video,
    0,
    0,
    DETECT_WIDTH,
    DETECT_HEIGHT
  );

  const frame = detectCtx.getImageData(
    0,
    0,
    DETECT_WIDTH,
    DETECT_HEIGHT
  );

  const mask = new Uint8Array(
    DETECT_WIDTH * DETECT_HEIGHT
  );

  const ranges = COLOUR_RANGES[colorChoice];
  const data = frame.data;

  // Scan the smaller image directly.
  // No large HSV array is created.
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const hsv = rgbToHsv(
      data[i],
      data[i + 1],
      data[i + 2]
    );

    mask[p] = inColorRange(hsv, ranges) ? 1 : 0;
  }

  const result = findMarker(
    mask,
    DETECT_WIDTH,
    DETECT_HEIGHT
  );

  const { pos, reason } = result;

  if (pos) {
    lastMarkerTime = now;
    positionHistory.push([now, pos[0], pos[1]]);
  }

  positionHistory = positionHistory.filter(
    point => now - point[0] <= HISTORY_WINDOW
  );

  if (now - lastMarkerTime > STOP_TIMEOUT) {
    positionHistory = [];
  }

  if (measuring) {
    calculateSpeed(now, delta);
  } else {
    resetSpeed();
  }

  updateSpeedDisplay();

  if (pos) {
    drawMarker(pos[0], pos[1]);

    setStatus(
      measuring ? "Marker detected. Measuring speed." : "Paused."
    );

  } else if (reason === "too_much") {
    setStatus(
      "Too much of the picture matches this colour. Try another colour."
    );

  } else {
    setStatus(
      "Searching for your coloured marker..."
    );
  }

  requestAnimationFrame(processFrame);
}

// ==========================================
// USER INTERFACE
// ==========================================

for (let i = 15; i <= 29; i++) {
  const option = document.createElement("option");

  option.value = i;
  option.textContent = i;

  if (i === 20) option.selected = true;

  wheelSizeSelect.appendChild(option);
}

function updateCircumference() {
  wheelDiameter = Number(wheelSizeSelect.value);

  const circumference = Math.PI * wheelDiameter;

  circumferenceEl.textContent =
    `Circumference: ${circumference.toFixed(2)} inches`;
}

wheelSizeSelect.addEventListener("change", () => {
  updateCircumference();
  resetSpeed();
});

colorChoiceSelect.addEventListener("change", () => {
  colorChoice = colorChoiceSelect.value;

  positionHistory = [];
  rawRpmValues = [];

  lastMarkerTime = performance.now() / 1000;

  resetSpeed();
});

toggleButton.addEventListener("click", () => {
  measuring = !measuring;

  if (measuring) {
    toggleButton.textContent = "■ PAUSE";
    setStatus("Searching for your coloured marker...");
  } else {
    toggleButton.textContent = "▶ RESUME";

    positionHistory = [];
    resetSpeed();

    setStatus("Paused. Press RESUME to continue.");
  }
});

// ==========================================
// START
// ==========================================

updateCircumference();
startVideo();
