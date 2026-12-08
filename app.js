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

// ---- Color conversion helpers ----
function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  let max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h, s, v = max;
  let d = max - min;
  s = max === 0 ? 0 : d / max;
  if (max === min) h = 0;
  else {
    switch (max) {
      case r: h = ((g - b) / d) + (g < b ? 6 : 0); break;
      case g: h = ((b - r) / d) + 2; break;
      case b: h = ((r - g) / d) + 4; break;
    }
    h /= 6;
  }
  return [h * 180, s * 255, v * 255]; // Adjust hue to 0-180 scale like OpenCV
}

// ---- Utility for vector and math ----
function mean(arr) {
  return arr.reduce((a,b) => a+b, 0) / arr.length;
}
function median(values) {
  values = [...values].sort((a, b) => a - b);
  let mid = Math.floor(values.length / 2);
  return values.length % 2 !== 0 ? values[mid] : (values[mid-1] + values[mid]) / 2;
}

// ---- Circle fitting from points using algebraic method (Kasa fit) ----
function fitCircle(xs, ys) {
  const n = xs.length;
  let sumX = 0, sumY = 0, sumX2 =0, sumY2=0, sumXY=0, sumX3=0, sumY3=0, sumX1Y2=0, sumX2Y1=0;
  for (let i=0; i<n; i++) {
    let x = xs[i], y=ys[i];
    let x2 = x*x, y2=y*y;
    sumX += x; sumY += y; sumX2 += x2; sumY2 += y2; sumXY += x*y;
    sumX3 += x2*x; sumY3 += y2*y; sumX1Y2 += x*y2; sumX2Y1 += x2*y;
  }
  let C = n*sumX2 - sumX*sumX;
  let D = n*sumXY - sumX*sumY;
  let E = n*sumX3 + n*sumX1Y2 - (sumX2 + sumY2)*sumX;
  let G = n*sumY2 - sumY*sumY;
  let H = n*sumX2Y1 + n*sumY3 - (sumX2 + sumY2)*sumY;
  let a = (H*D - E*G) / (C*G - D*D);
  let b = (H*C - E*D) / (D*D - G*C);
  let cx = a/2;
  let cy = b/2;
  let radius = Math.sqrt((sumX2 + sumY2 - 2*a*sumX - 2*b*sumY)/n + a*a/4 + b*b/4);
  // Error (mean absolute deviation normalized)
  let errors = [];
  for(let i=0; i<n; i++) {
    errors.push(Math.abs(Math.hypot(xs[i]-cx, ys[i]-cy) - radius)/radius);
  }
  let error = mean(errors);
  return {cx, cy, radius, error};
}

// ---- Main Video Processing ----
async function startVideo() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment", width: 640, height: 480 }
    });
    video.srcObject = stream;
    video.onloadedmetadata = () => {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      requestAnimationFrame(processFrame);
    };
  } catch(err) {
    statusEl.textContent = `Camera error: ${err.message}`;
  }
}

// Convert CanvasImageData RGB to HSV array for detection
function rgbCanvasToHsv(data, width, height) {
  const hsvData = [];
  for(let i=0; i<width*height; i++) {
    let r = data[i*4], g = data[i*4+1], b = data[i*4+2];
    let [h, s, v] = rgbToHsv(r, g, b);
    hsvData.push({h, s, v});
  }
  return hsvData;
}

// Check if HSV value is in any of the range sets
function inColorRange(hsv, ranges) {
  for(const range of ranges) {
    let h = hsv.h, s = hsv.s, v = hsv.v;
    let [hl, sl, vl] = range.lower;
    let [hu, su, vu] = range.upper;
    // handle hue wrap-around for red
    if (hl > hu) {
      if ((h >= hl && h <= 180) || (h >= 0 && h <= hu)) {
        if (s >= sl && s <= su && v >= vl && v <= vu) return true;
      }
    } else {
      if (h >= hl && h <= hu && s >= sl && s <= su && v >= vl && v <= vu) return true;
    }
  }
  return false;
}

// Morphological operations approx - remove noise by basic pixel checks
function openMorph(mask, width, height) {
  const copy = new Uint8ClampedArray(mask);
  for(let y=1; y<height-1; y++) {
    for(let x=1; x<width-1; x++) {
      let i = y*width + x;
      if(mask[i] === 255) {
        let neighbors = [
          mask[i-1], mask[i+1], mask[i-width], mask[i+width]
        ];
        if(neighbors.filter(v => v===255).length < 2) copy[i] = 0;
      }
    }
  }
  return copy;
}

function closeMorph(mask, width, height) {
  const copy = new Uint8ClampedArray(mask);
  for(let y=1; y<height-1; y++) {
    for(let x=1; x<width-1; x++) {
      let i = y*width + x;
      if(mask[i] === 0) {
        let neighbors = [
          mask[i-1], mask[i+1], mask[i-width], mask[i+width]
        ];
        if(neighbors.filter(v => v===255).length >= 3) copy[i] = 255;
      }
    }
  }
  return copy;
}

// Find largest contour as marker
function findMarker(mask, width, height) {
  // Count non-zero pixels
  let coverage = 0;
  for (let i=0; i<mask.length; i++) if(mask[i]===255) coverage++;
  if(coverage / (width*height) > MAX_MASK_COVERAGE) return {pos: null, reason:"too_much"};
  if(coverage < MIN_MARKER_AREA) return {pos: null, reason:"none"};

  // Flood fill to get connected components (simple BFS flood fill)
  let visited = new Uint8Array(mask.length);
  let contours = [];
  let queue = [];

  for(let i=0; i<mask.length; i++) {
    if(mask[i]===255 && !visited[i]) {
      let points = [];
      queue.push(i);
      visited[i]=1;
      while(queue.length > 0) {
        let idx = queue.shift();
        points.push(idx);
        let x = idx % width;
        let y = Math.floor(idx / width);
        let neighbors = [
          idx-1, idx+1, idx-width, idx+width
        ];
        for(let n of neighbors) {
          if(n >= 0 && n < mask.length && mask[n]===255 && !visited[n]) {
            visited[n] = 1;
            queue.push(n);
          }
        }
      }
      contours.push(points);
    }
  }

  // Filter contours by area and circularity
  let best = null;
  let bestScore = 0;

  for (const points of contours) {
    let area = points.length;
    if(area < MIN_MARKER_AREA) continue;

    // Calculate perimeter approx
    // Simplify perimeter to edge pixels touching 0 pixels.
    let perimeterPixels = 0;
    for (let idx of points) {
      let x = idx % width;
      let y = Math.floor(idx / width);
      let neighbors = [
        idx-1, idx+1, idx-width, idx+width
      ];
      for(let n of neighbors) {
        if(n < 0 || n >= mask.length || mask[n] === 0) {
          perimeterPixels++;
          break;
        }
      }
    }
    if(perimeterPixels === 0) continue;

    // Circularity = 4*PI*area / perimeter^2
    let circularity = 4 * Math.PI * area / (perimeterPixels*perimeterPixels);
    if(circularity < MIN_CIRCULARITY) continue;

    let score = area * circularity;
    if(score > bestScore) {
      bestScore = score; best = points;
    }
  }

  if(!best) return {pos: null, reason: "none"};

  // Calculate centroid
  let sumX = 0, sumY = 0;
  for(let idx of best) {
    let x = idx % width;
    let y = Math.floor(idx / width);
    sumX += x;
    sumY += y;
  }
  let cx = sumX / best.length;
  let cy = sumY / best.length;

  return {pos: [cx, cy], reason: "ok"};
}

// Estimate RPM based on positionHistory circle fit and angle slope
function estimateRpmCircle(now) {
  if(positionHistory.length < 8) return null;

  let times = positionHistory.map(p => p[0]);
  let xs = positionHistory.map(p => p[1]);
  let ys = positionHistory.map(p => p[2]);

  if(now - times[times.length-1] > 0.35) return null;

  let fit = fitCircle(xs, ys);
  if(!fit) return null;
  if(fit.radius < 12 || fit.radius > 1000) return null;
  if(fit.error > 0.2) return null;
  
  let rawAngles = xs.map((x, i) => Math.atan2(fit.cy - ys[i], xs[i] - fit.cx));
  let wrapped = [...rawAngles].sort((a,b)=>a-b);
  let gaps = [];
  for(let i=1; i<wrapped.length; i++) gaps.push(wrapped[i]-wrapped[i-1]);
  let wrapGap = wrapped[0] + 2*Math.PI - wrapped[wrapped.length-1];
  gaps.push(wrapGap);
  let largestGap = Math.max(...gaps);
  let fitCoverage = 360 - (largestGap * 180 / Math.PI);

  if(fitCoverage < 120) return null;

  let rpmVal;
  let windowTime = 0.5;
  if(rpm >= 5) {
    windowTime = Math.min(Math.max(60/rpm, 0.3), 1.2);
  }
  let startIndex = times.findIndex(t => t >= now - windowTime);
  if(startIndex > times.length - 6) startIndex = times.length - 6;
  if(startIndex < 0) startIndex = 0;

  let elapsed = times.slice(startIndex).map(t => t - times[startIndex]);
  let angles = rawAngles.slice(startIndex).map(a => a * 180 / Math.PI);
  // unwrap angles
  for(let i=1; i<angles.length; i++) {
    while(angles[i] - angles[i-1] > 180) angles[i] -= 360;
    while(angles[i] - angles[i-1] < -180) angles[i] += 360;
  }

  // linear fit slope (degrees/s)
  let n = elapsed.length;
  let sumX=0, sumY=0, sumXY=0, sumXX=0;
  for(let i=0; i<n; i++) {
    sumX += elapsed[i];
    sumY += angles[i];
    sumXY += elapsed[i]*angles[i];
    sumXX += elapsed[i]*elapsed[i];
  }
  let slope = (n*sumXY - sumX*sumY) / (n*sumXX - sumX*sumX);
  rpmVal = Math.abs(slope) / 6;

  return rpmVal;
}

function estimateRpm(now) {
  let val = estimateRpmCircle(now);
  if(val !== null) return val;
  return 0;
}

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

  totalRotations += (filteredRpm / 60) * delta;

  const timeConstant = rawMph > 0
    ? SMOOTHING_TIME
    : STOP_SMOOTHING_TIME;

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

function updateSpeedDisplay(force=false) {
  if(!force && Math.abs(mph - shownMph) < 0.15) return;

  shownMph = mph;

  mphEl.textContent = shownMph.toFixed(1);
  kmhEl.textContent = (shownMph * 1.609344).toFixed(1);
  rpmEl.textContent = `RPM: ${rpm.toFixed(0)}`;
  rotationsEl.textContent = `Rotations: ${totalRotations.toFixed(2)}`;
}

function setStatus(text) {
  if(statusEl.textContent !== text) {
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

function processFrame() {
  if(video.readyState < 2) {
    requestAnimationFrame(processFrame);
    return;
  }

  let now = performance.now() / 1000;
  let delta = now - lastFrameTime;
  lastFrameTime = now;

  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  let frame = ctx.getImageData(0, 0, canvas.width, canvas.height);

  // Convert to HSV and build mask
  const hsvPixels = [];
  for (let i = 0; i < frame.data.length; i += 4) {
    let r = frame.data[i], g = frame.data[i+1], b = frame.data[i+2];
    hsvPixels.push(rgbToHsv(r, g, b));
  }

  const ranges = COLOUR_RANGES[colorChoice];
  const mask = new Uint8ClampedArray(canvas.width * canvas.height);

  for(let i=0; i<mask.length; i++) {
    mask[i] = inColorRange(hsvPixels[i], ranges) ? 255 : 0;
  }

  // Morphological open & close (noise reduce)
  let openMask = openMorph(mask, canvas.width, canvas.height);
  let closedMask = closeMorph(openMask, canvas.width, canvas.height);

  // Find marker
  let {pos, reason} = findMarker(closedMask, canvas.width, canvas.height);

  if(pos) {
    lastMarkerTime = now;
    positionHistory.push([now, pos[0], pos[1]]);
  }

  // Discard old points
  positionHistory = positionHistory.filter(p => now - p[0] <= HISTORY_WINDOW);

  if(now - lastMarkerTime > STOP_TIMEOUT) {
    positionHistory = [];
  }

  if(measuring) {
    calculateSpeed(now, delta);
  } else {
    resetSpeed();
  }

  updateSpeedDisplay();

  // Overlay marker if found
  if(pos) {
    drawMarker(pos[0], pos[1]);
    if(measuring) {
      setStatus("Measuring speed.");
    } else {
      setStatus("Paused. Press RESUME to carry on measuring.");
    }
  } else {
    if(reason === "too_much") {
      setStatus("Too much of the picture matches this colour. Remove other objects of that colour or choose a different detection colour.");
    } else {
      setStatus("Looking for the coloured object... make sure it is small, clearly visible and the right colour is selected.");
    }
  }

  requestAnimationFrame(processFrame);
}

// Populate wheel size options
for(let i=15; i<=29; i++) {
  let option = document.createElement("option");
  option.value = i;
  option.textContent = i;
  if(i === 20) option.selected = true;
  wheelSizeSelect.appendChild(option);
}

function updateCircumference() {
  wheelDiameter = Number(wheelSizeSelect.value);
  const circumference = Math.PI * wheelDiameter;
  circumferenceEl.textContent = `Circumference: ${circumference.toFixed(2)} inches`;
}

wheelSizeSelect.addEventListener("change", () => {
  updateCircumference();
  resetSpeed();
});

colorChoiceSelect.addEventListener("change", () => {
  colorChoice = colorChoiceSelect.value;
  positionHistory = [];
  resetSpeed();
});

toggleButton.addEventListener("click", () => {
  measuring = !measuring;
  if(measuring) {
    toggleButton.textContent = "■ PAUSE";
    setStatus("Looking for the coloured object... turn the wheel and your speed appears here.");
  } else {
    toggleButton.textContent = "▶ RESUME";
    setStatus("Paused. Press RESUME to carry on measuring.");
    positionHistory = [];
    resetSpeed();
  }
});

// Initialize UI and start video + processing
updateCircumference();
startVideo();
