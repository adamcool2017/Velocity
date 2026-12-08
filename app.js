
"use strict";

const video = document.getElementById("video");
const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d");

const mphEl = document.getElementById("mph");
const kmhEl = document.getElementById("kmh");
const rpmEl = document.getElementById("rpm");
const rotationsEl = document.getElementById("rotations");
const statusEl = document.getElementById("status");

const wheelSizeSelect = document.getElementById("wheelSize");
const colorChoiceSelect = document.getElementById("colorChoice");
const circumferenceEl = document.getElementById("circumference");
const toggleButton = document.getElementById("toggleButton");

let measuring = true;
let wheelDiameter = 20;
let colorChoice = "Yellow";

const STOP_TIMEOUT = 0.6;
const SMOOTHING_TIME = 0.2;
const STOP_SMOOTHING_TIME = 0.08;
const MIN_RPM = 3.0;

const MIN_MARKER_AREA = 30;
const MAX_MASK_COVERAGE = 0.06;
const MIN_CIRCULARITY = 0.25;
const HISTORY_WINDOW = 2.0;

let positionHistory = [];
let rawRpmValues = [];

let lastMarkerTime = performance.now() / 1000;
let lastFrameTime = performance.now() / 1000;
let totalRotations = 0;
let rpm = 0;
let smoothMph = 0;
let mph = 0;
let shownMph = 0;

function buildColorRanges() {
  return {
    Yellow: [{lower: [20, 100, 100], upper: [35, 255, 255]}],
    Green: [{lower: [40, 70, 70], upper: [85, 255, 255]}],
    Blue: [{lower: [95, 100, 70], upper: [130, 255, 255]}],
    Orange: [{lower: [8, 120, 120], upper: [20, 255, 255]}],
    Red: [
      {lower: [0, 120, 100], upper: [8, 255, 255]},
      {lower: [170, 120, 100], upper: [180, 255, 255]}
    ],
  };
}

const COLOUR_RANGES = buildColorRanges();

// RGB to HSV conversion
function rgbToHsv(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;

  let h = 0;
  let s = max === 0 ? 0 : d / max;
  const v = max;

  if (max !== min) {
    switch (max) {
      case r:
        h = ((g - b) / d) + (g < b ? 6 : 0);
        break;
      case g:
        h = ((b - r) / d) + 2;
        break;
      case b:
        h = ((r - g) / d) + 4;
        break;
    }
    h /= 6;
  }

  return [h * 180, s * 255, v * 255];
}

function mean(arr) {
  if (!arr.length) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function median(values) {
  if (!values.length) return 0;

  values = [...values].sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);

  return values.length % 2 !== 0
    ? values[mid]
    : (values[mid - 1] + values[mid]) / 2;
}

// FIXED: HSV values are arrays, not objects.
function inColorRange(hsv, ranges) {
  const [h, s, v] = hsv;

  if (![h, s, v].every(Number.isFinite)) return false;

  for (const range of ranges) {
    const [hl, sl, vl] = range.lower;
    const [hu, su, vu] = range.upper;

    const hueMatches = hl > hu
      ? (h >= hl || h <= hu)
      : (h >= hl && h <= hu);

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

// Noise reduction
function openMorph(mask, width, height) {
  const copy = new Uint8ClampedArray(mask);

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;

      if (mask[i] === 255) {
        const neighbors = [
          mask[i - 1],
          mask[i + 1],
          mask[i - width],
          mask[i + width]
        ];

        if (neighbors.filter(v => v === 255).length < 2) {
          copy[i] = 0;
        }
      }
    }
  }

  return copy;
}

function closeMorph(mask, width, height) {
  const copy = new Uint8ClampedArray(mask);

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;

      if (mask[i] === 0) {
        const neighbors = [
          mask[i - 1],
          mask[i + 1],
          mask[i - width],
          mask[i + width]
        ];

        if (neighbors.filter(v => v === 255).length >= 3) {
          copy[i] = 255;
        }
      }
    }
  }

  return copy;
}

// Find the coloured marker
function findMarker(mask, width, height) {
  let coverage = 0;

  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === 255) coverage++;
  }

  if (coverage / (width * height) > MAX_MASK_COVERAGE) {
    return {pos: null, reason: "too_much"};
  }

  if (coverage < MIN_MARKER_AREA) {
    return {pos: null, reason: "none"};
  }

  const visited = new Uint8Array(mask.length);
  const contours = [];

  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== 255 || visited[i]) continue;

    const points = [];
    const queue = [i];
    let queueIndex = 0;

    visited[i] = 1;

    while (queueIndex < queue.length) {
      const idx = queue[queueIndex++];
      points.push(idx);

      const neighbors = [
        idx - 1,
        idx + 1,
        idx - width,
        idx + width
      ];

      for (const n of neighbors) {
        if (
          n >= 0 &&
          n < mask.length &&
          mask[n] === 255 &&
          !visited[n]
        ) {
          visited[n] = 1;
          queue.push(n);
        }
      }
    }

    contours.push(points);
  }

  let best = null;
  let bestScore = 0;

  for (const points of contours) {
    const area = points.length;

    if (area < MIN_MARKER_AREA) continue;

    let perimeterPixels = 0;

    for (const idx of points) {
      const neighbors = [
        idx - 1,
        idx + 1,
        idx - width,
        idx + width
      ];

      for (const n of neighbors) {
        if (
          n < 0 ||
          n >= mask.length ||
          mask[n] === 0
        ) {
          perimeterPixels++;
          break;
        }
      }
    }

    if (perimeterPixels === 0) continue;

    const circularity =
      4 * Math.PI * area / (perimeterPixels * perimeterPixels);

    if (circularity < MIN_CIRCULARITY) continue;

    const score = area * circularity;

    if (score > bestScore) {
      bestScore = score;
      best = points;
    }
  }

  if (!best) {
    return {pos: null, reason: "none"};
  }

  let sumX = 0;
  let sumY = 0;

  for (const idx of best) {
    sumX += idx % width;
    sumY += Math.floor(idx / width);
  }

  return {
    pos: [sumX / best.length, sumY / best.length],
    reason: "ok"
  };
}

// Fit a circle to detected marker positions
function fitCircle(xs, ys) {
  const n = xs.length;

  if (n < 3 || xs.length !== ys.length) return null;

  let sumX = 0;
  let sumY = 0;
  let sumX2 = 0;
  let sumY2 = 0;
  let sumXY = 0;
  let sumX3 = 0;
  let sumY3 = 0;
  let sumX1Y2 = 0;
  let sumX2Y1 = 0;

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

  if (
    !Number.isFinite(denominator) ||
    Math.abs(denominator) < 1e-9
  ) {
    return null;
  }

  const a = (H * D - E * G) / denominator;
  const b = (H * C - E * D) / (D * D - G * C);

  const cx = a / 2;
  const cy = b / 2;

  const radiusSquared =
    (sumX2 + sumY2 - 2 * a * sumX - 2 * b * sumY) / n +
    a * a / 4 +
    b * b / 4;

  if (
    !Number.isFinite(radiusSquared) ||
    radiusSquared <= 0
  ) {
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

  return {cx, cy, radius, error};
}

// Estimate RPM from the marker's circular movement
function estimateRpmCircle(now) {
  if (positionHistory.length < 8) return null;

  const times = positionHistory.map(p => p[0]);
  const xs = positionHistory.map(p => p[1]);
  const ys = positionHistory.map(p => p[2]);

  if (now - times[times.length - 1] > 0.35) {
    return null;
  }

  const fit = fitCircle(xs, ys);

  if (!fit) return null;
  if (fit.radius < 12 || fit.radius > 1000) return null;
  if (fit.error > 0.2) return null;

  const rawAngles = xs.map((x, i) =>
    Math.atan2(fit.cy - ys[i], x - fit.cx)
  );

  const wrapped = [...rawAngles].sort((a, b) => a - b);
  const gaps = [];

  for (let i = 1; i < wrapped.length; i++) {
    gaps.push(wrapped[i] - wrapped[i - 1]);
  }

  const wrapGap =
    wrapped[0] + 2 * Math.PI - wrapped[wrapped.length - 1];

  gaps.push(wrapGap);

  const largestGap = Math.max(...gaps);
  const fitCoverage = 360 - largestGap * 180 / Math.PI;

  if (fitCoverage < 120) return null;

  let windowTime = 0.5;

  if (rpm >= 5) {
    windowTime = Math.min(Math.max(60 / rpm, 0.3), 1.2);
  }

  let startIndex = times.findIndex(t => t >= now - windowTime);

  if (startIndex > times.length - 6) {
    startIndex = times.length - 6;
  }

  if (startIndex < 0) startIndex = 0;

  const elapsed = times
    .slice(startIndex)
    .map(t => t - times[startIndex]);

  const angles = rawAngles
    .slice(startIndex)
    .map(a => a * 180 / Math.PI);

  // Unwrap angles
  for (let i = 1; i < angles.length; i++) {
    while (angles[i] - angles[i - 1] > 180) {
      angles[i] -= 360;
    }

    while (angles[i] - angles[i - 1] < -180) {
      angles[i] += 360;
    }
  }

  const n = elapsed.length;

  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;

  for (let i = 0; i < n; i++) {
    sumX += elapsed[i];
    sumY += angles[i];
    sumXY += elapsed[i] * angles[i];
    sumXX += elapsed[i] * elapsed[i];
  }

  const slopeDenominator = n * sumXX - sumX * sumX;

  if (
    !Number.isFinite(slopeDenominator) ||
    Math.abs(slopeDenominator) < 1e-9
  ) {
    return null;
  }

  const slope =
    (n * sumXY - sumX * sumY) / slopeDenominator;

  const rpmValue = Math.abs(slope) / 6;

  return Number.isFinite(rpmValue) ? rpmValue : null;
}

function estimateRpm(now) {
  const value = estimateRpmCircle(now);
  return value !== null ? value : 0;
}

// Calculate bicycle speed
function calculateSpeed(now, delta) {
  const circumferenceInches = Math.PI * wheelDiameter;

  rawRpmValues.push(estimateRpm(now));

  if (rawRpmValues.length > 5) {
    rawRpmValues.shift();
  }

  const validRpmValues = rawRpmValues.filter(
    v => Number.isFinite(v) && v > 0
  );

  let filteredRpm = validRpmValues.length
    ? median(validRpmValues)
    : 0;

  if (!Number.isFinite(filteredRpm) || filteredRpm < MIN_RPM) {
    filteredRpm = 0;
  }

  const rawMph =
    (filteredRpm * circumferenceInches * 60) / 63360;

  totalRotations += filteredRpm / 60 * delta;

  const timeConstant =
    rawMph > 0 ? SMOOTHING_TIME : STOP_SMOOTHING_TIME;

  const alpha = 1 - Math.exp(-delta / timeConstant);

  smoothMph += (rawMph - smoothMph) * alpha;

  if (smoothMph < 0.05) {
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

function updateSpeedDisplay(force = false) {
  if (!force && Math.abs(mph - shownMph) < 0.15) {
    return;
  }

  shownMph = Number.isFinite(mph) ? mph : 0;

  mphEl.textContent = shownMph.toFixed(1);
  kmhEl.textContent = (shownMph * 1.609344).toFixed(1);

  rpmEl.textContent =
    `RPM: ${(Number.isFinite(rpm) ? rpm : 0).toFixed(0)}`;

  rotationsEl.textContent =
    `Rotations: ${(Number.isFinite(totalRotations) ? totalRotations : 0).toFixed(2)}`;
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

// Start the phone camera
async function startVideo() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: "environment",
        width: 640,
        height: 480
      }
    });

    video.srcObject = stream;

    video.onloadedmetadata = () => {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      requestAnimationFrame(processFrame);
    };

    await video.play();

  } catch (err) {
    setStatus(`Camera error: ${err.message}`);
  }
}

// Process each camera frame
function processFrame() {
  if (video.readyState < 2) {
    requestAnimationFrame(processFrame);
    return;
  }

  const now = performance.now() / 1000;
  let delta = now - lastFrameTime;

  lastFrameTime = now;

  // Prevent unusually large time steps
  delta = Math.min(Math.max(delta, 0), 0.1);

  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

  const frame = ctx.getImageData(
    0,
    0,
    canvas.width,
    canvas.height
  );

  const hsvPixels = [];

  for (let i = 0; i < frame.data.length; i += 4) {
    const r = frame.data[i];
    const g = frame.data[i + 1];
    const b = frame.data[i + 2];

    hsvPixels.push(rgbToHsv(r, g, b));
  }

  const ranges = COLOUR_RANGES[colorChoice];
  const mask = new Uint8ClampedArray(
    canvas.width * canvas.height
  );

  for (let i = 0; i < mask.length; i++) {
    mask[i] = inColorRange(hsvPixels[i], ranges) ? 255 : 0;
  }

  const openMask = openMorph(
    mask,
    canvas.width,
    canvas.height
  );

  const closedMask = closeMorph(
    openMask,
    canvas.width,
    canvas.height
  );

  const {pos, reason} = findMarker(
    closedMask,
    canvas.width,
    canvas.height
  );

  if (pos) {
    lastMarkerTime = now;
    positionHistory.push([now, pos[0], pos[1]]);
  }

  positionHistory = positionHistory.filter(
    p => now - p[0] <= HISTORY_WINDOW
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
      measuring
        ? "Measuring speed."
        : "Paused. Press RESUME to carry on measuring."
    );

  } else if (reason === "too_much") {
    setStatus(
      "Too much of the picture matches this colour. Remove other objects of that colour or choose a different detection colour."
    );

  } else {
    setStatus(
      "Looking for the coloured object... make sure it is small, clearly visible and the right colour is selected."
    );
  }

  requestAnimationFrame(processFrame);
}

// Wheel size options
for (let i = 15; i <= 29; i++) {
  const option = document.createElement("option");

  option.value = i;
  option.textContent = i;

  if (i === 20) {
    option.selected = true;
  }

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
  lastMarkerTime = performance.now() / 1000;
  resetSpeed();
});

toggleButton.addEventListener("click", () => {
  measuring = !measuring;

  if (measuring) {
    toggleButton.textContent = "■ PAUSE";

    setStatus(
      "Looking for the coloured object... turn the wheel and your speed appears here."
    );

  } else {
    toggleButton.textContent = "▶ RESUME";

    setStatus(
      "Paused. Press RESUME to carry on measuring."
    );

    positionHistory = [];
    resetSpeed();
  }
});

// Initialize
updateCircumference();
startVideo();
