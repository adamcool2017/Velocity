
"use strict";

// ============================================
// VELOCITY — Bicycle Speedometer
// ============================================

// Detection settings
const DETECT_WIDTH = 320;
const DETECT_HEIGHT = 240;

const HISTORY_WINDOW = 3.0;
const MIN_RPM = 0.5;
const MIN_MARKER_AREA = 6;
const MIN_CIRCULARITY = 0.15;

// Camera and detection
let cameraStream = null;
let animationFrame = null;
let isRunning = false;
let isPaused = false;

let positionHistory = [];
let lastFrameTime = 0;

let currentRPM = 0;
let smoothedRPM = 0;
let totalRotations = 0;

// Circle estimation
let wheelCenter = null;
let previousAngle = null;
let previousAngleTime = null;

// ============================================
// HTML ELEMENTS
// ============================================

const video = document.getElementById("video");
const previewCanvas = document.getElementById("canvas");
const previewCtx = previewCanvas?.getContext("2d");

const detectCanvas = document.createElement("canvas");
detectCanvas.width = DETECT_WIDTH;
detectCanvas.height = DETECT_HEIGHT;

const detectCtx = detectCanvas.getContext("2d", {
    willReadFrequently: true
});

const speedMphElement = document.getElementById("mph");
const speedKmhElement = document.getElementById("kmh");
const rpmElement = document.getElementById("rpm");
const rotationsElement = document.getElementById("rotations");

const startButton = document.getElementById("startButton");
const pauseButton = document.getElementById("pauseButton");

const wheelSizeSelect = document.getElementById("wheelSize");
const colourSelect = document.getElementById("markerColor");

const statusElement = document.getElementById("status");

// ============================================
// COLOUR SETTINGS
// ============================================

// Hue values use the OpenCV-style 0–180 scale.
const colourRanges = {
    red: [
        { low: [0, 100, 60], high: [12, 255, 255] },
        { low: [168, 100, 60], high: [180, 255, 255] }
    ],

    orange: [
        { low: [10, 100, 60], high: [25, 255, 255] }
    ],

    yellow: [
        { low: [22, 90, 70], high: [38, 255, 255] }
    ],

    green: [
        { low: [38, 70, 50], high: [90, 255, 255] }
    ],

    blue: [
        { low: [90, 70, 50], high: [135, 255, 255] }
    ]
};

// ============================================
// RGB TO HSV
// ============================================

function rgbToHsv(r, g, b) {
    r /= 255;
    g /= 255;
    b /= 255;

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const difference = max - min;

    let h = 0;
    let s = max === 0 ? 0 : difference / max;
    const v = max;

    if (difference !== 0) {
        if (max === r) {
            h = (g - b) / difference;
        } else if (max === g) {
            h = 2 + (b - r) / difference;
        } else {
            h = 4 + (r - g) / difference;
        }

        h *= 30;

        if (h < 0) {
            h += 180;
        }
    }

    return [h, s * 255, v * 255];
}

// ============================================
// CHECK SELECTED COLOUR
// ============================================

function inColorRange(r, g, b, selectedColour) {
    const hsv = rgbToHsv(r, g, b);

    const h = hsv[0];
    const s = hsv[1];
    const v = hsv[2];

    const ranges = colourRanges[selectedColour] || colourRanges.red;

    return ranges.some(range =>
        h >= range.low[0] &&
        h <= range.high[0] &&
        s >= range.low[1] &&
        s <= range.high[1] &&
        v >= range.low[2] &&
        v <= range.high[2]
    );
}

// ============================================
// FIND COLOUR MARKER
// ============================================

function findMarker(imageData, selectedColour) {
    const pixels = imageData.data;
    const width = imageData.width;
    const height = imageData.height;

    const totalPixels = width * height;
    const mask = new Uint8Array(totalPixels);

    // Find matching colour pixels.
    for (let i = 0; i < totalPixels; i++) {
        const p = i * 4;

        if (
            inColorRange(
                pixels[p],
                pixels[p + 1],
                pixels[p + 2],
                selectedColour
            )
        ) {
            mask[i] = 1;
        }
    }

    // Find connected groups of matching pixels.
    const visited = new Uint8Array(totalPixels);
    const queue = new Int32Array(totalPixels);

    let bestComponent = null;

    for (let start = 0; start < totalPixels; start++) {
        if (!mask[start] || visited[start]) {
            continue;
        }

        let head = 0;
        let tail = 0;

        queue[tail++] = start;
        visited[start] = 1;

        let count = 0;
        let sumX = 0;
        let sumY = 0;

        let minX = width;
        let maxX = 0;
        let minY = height;
        let maxY = 0;

        while (head < tail) {
            const index = queue[head++];

            const x = index % width;
            const y = Math.floor(index / width);

            count++;
            sumX += x;
            sumY += y;

            minX = Math.min(minX, x);
            maxX = Math.max(maxX, x);
            minY = Math.min(minY, y);
            maxY = Math.max(maxY, y);

            const neighbours = [
                x > 0 ? index - 1 : -1,
                x < width - 1 ? index + 1 : -1,
                y > 0 ? index - width : -1,
                y < height - 1 ? index + width : -1
            ];

            for (const next of neighbours) {
                if (
                    next >= 0 &&
                    mask[next] &&
                    !visited[next]
                ) {
                    visited[next] = 1;
                    queue[tail++] = next;
                }
            }
        }

        if (count < MIN_MARKER_AREA) {
            continue;
        }

        const boxWidth = maxX - minX + 1;
        const boxHeight = maxY - minY + 1;

        const boxArea = boxWidth * boxHeight;
        const circularity = count / boxArea;

        if (circularity < MIN_CIRCULARITY) {
            continue;
        }

        if (!bestComponent || count > bestComponent.count) {
            bestComponent = {
                x: sumX / count,
                y: sumY / count,
                count
            };
        }
    }

    if (!bestComponent) {
        return null;
    }

    // Convert small detection coordinates to preview coordinates.
    return {
        x: bestComponent.x * previewCanvas.width / width,
        y: bestComponent.y * previewCanvas.height / height
    };
}

// ============================================
// CIRCLE FITTING
// ============================================

function fitCircle(points) {
    if (points.length < 8) {
        return null;
    }

    let sumX = 0;
    let sumY = 0;
    let sumXX = 0;
    let sumYY = 0;
    let sumXY = 0;
    let sumXXX = 0;
    let sumYYY = 0;
    let sumXXY = 0;
    let sumXYY = 0;

    for (const point of points) {
        const x = point.x;
        const y = point.y;

        const xx = x * x;
        const yy = y * y;

        sumX += x;
        sumY += y;
        sumXX += xx;
        sumYY += yy;
        sumXY += x * y;
        sumXXX += xx * x;
        sumYYY += yy * y;
        sumXXY += xx * y;
        sumXYY += x * yy;
    }

    const n = points.length;

    const A = [
        [sumXX, sumXY, sumX],
        [sumXY, sumYY, sumY],
        [sumX, sumY, n]
    ];

    const B = [
        -(sumXXX + sumXYY),
        -(sumXXY + sumYYY),
        -(sumXX + sumYY)
    ];

    // Solve a 3x3 system using Gaussian elimination.
    for (let i = 0; i < 3; i++) {
        let maxRow = i;

        for (let j = i + 1; j < 3; j++) {
            if (Math.abs(A[j][i]) > Math.abs(A[maxRow][i])) {
                maxRow = j;
            }
        }

        [A[i], A[maxRow]] = [A[maxRow], A[i]];
        [B[i], B[maxRow]] = [B[maxRow], B[i]];

        if (Math.abs(A[i][i]) < 1e-10) {
            return null;
        }

        const divisor = A[i][i];

        for (let k = i; k < 3; k++) {
            A[i][k] /= divisor;
        }

        B[i] /= divisor;

        for (let j = 0; j < 3; j++) {
            if (j === i) continue;

            const factor = A[j][i];

            for (let k = i; k < 3; k++) {
                A[j][k] -= factor * A[i][k];
            }

            B[j] -= factor * B[i];
        }
    }

    const D = B[0];
    const E = B[1];
    const F = B[2];

    const cx = -D / 2;
    const cy = -E / 2;

    const radiusSquared = cx * cx + cy * cy - F;

    if (radiusSquared <= 0) {
        return null;
    }

    const radius = Math.sqrt(radiusSquared);

    if (!Number.isFinite(radius)) {
        return null;
    }

    return { cx, cy, radius };
}

// ============================================
// ESTIMATE RPM FROM ANGULAR MOVEMENT
// ============================================

function estimateRpmCircle(now) {
    // Keep only recent measurements.
    positionHistory = positionHistory.filter(
        p => now - p.time <= HISTORY_WINDOW
    );

    if (positionHistory.length < 10) {
        return null;
    }

    const fit = fitCircle(positionHistory);

    if (!fit) {
        return null;
    }

    if (fit.radius < 5 || fit.radius > 10000) {
        return null;
    }

    // Calculate each marker angle around the fitted wheel centre.
    const anglePoints = positionHistory.map(p => ({
        time: p.time,
        angle: Math.atan2(
            p.y - fit.cy,
            p.x - fit.cx
        )
    }));

    // Unwrap angles so a full turn does not jump from +PI to -PI.
    const unwrapped = [anglePoints[0].angle];

    for (let i = 1; i < anglePoints.length; i++) {
        let angle = anglePoints[i].angle;
        const previous = unwrapped[i - 1];

        while (angle - previous > Math.PI) {
            angle -= 2 * Math.PI;
        }

        while (angle - previous < -Math.PI) {
            angle += 2 * Math.PI;
        }

        unwrapped.push(angle);
    }

    // Linear regression: angle = angular velocity * time + constant.
    const firstTime = anglePoints[0].time;

    let sumT = 0;
    let sumA = 0;
    let sumTT = 0;
    let sumTA = 0;

    const n = anglePoints.length;

    for (let i = 0; i < n; i++) {
        const t = anglePoints[i].time - firstTime;
        const a = unwrapped[i];

        sumT += t;
        sumA += a;
        sumTT += t * t;
        sumTA += t * a;
    }

    const denominator = n * sumTT - sumT * sumT;

    if (Math.abs(denominator) < 1e-10) {
        return null;
    }

    const angularVelocity =
        (n * sumTA - sumT * sumA) / denominator;

    // Convert radians/second to revolutions/minute.
    const rpm = Math.abs(angularVelocity) * 60 / (2 * Math.PI);

    if (!Number.isFinite(rpm) || rpm < MIN_RPM || rpm > 1000) {
        return null;
    }

    return rpm;
}

function estimateRpm(now) {
    return estimateRpmCircle(now) ?? 0;
}

// ============================================
// SPEED CALCULATION
// ============================================

function calculateSpeed(now) {
    const rawRPM = estimateRpm(now);

    // Smooth the reading.
    if (rawRPM > 0) {
        smoothedRPM =
            smoothedRPM === 0
                ? rawRPM
                : smoothedRPM * 0.65 + rawRPM * 0.35;
    } else {
        smoothedRPM *= 0.85;

        if (smoothedRPM < 0.5) {
            smoothedRPM = 0;
        }
    }

    currentRPM = smoothedRPM;

    const wheelDiameter = Number(wheelSizeSelect?.value || 20);

    const circumferenceInches = Math.PI * wheelDiameter;

    // Inches per minute.
    const inchesPerMinute = currentRPM * circumferenceInches;

    // Convert inches per minute to miles per hour.
    const mph = inchesPerMinute * 60 / 63360;

    // Convert MPH to KM/H.
    const kmh = mph * 1.609344;

    // Update total rotations.
    totalRotations += currentRPM / 60 * (1 / 30);

    // Update display.
    setText(speedMphElement, mph.toFixed(1));
    setText(speedKmhElement, kmh.toFixed(1));
    setText(rpmElement, currentRPM.toFixed(1));
    setText(rotationsElement, Math.floor(totalRotations).toString());
}

// ============================================
// DISPLAY HELPERS
// ============================================

function setText(element, value) {
    if (element) {
        element.textContent = value;
    }
}

function setStatus(message) {
    setText(statusElement, message);
}

// ============================================
// CAMERA
// ============================================

async function startVideo() {
    try {
        if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error("Camera access is not supported.");
        }

        setStatus("Requesting camera permission...");

        cameraStream = await navigator.mediaDevices.getUserMedia({
            video: {
                facingMode: { ideal: "environment" },
                width: { ideal: 640 },
                height: { ideal: 480 }
            },
            audio: false
        });

        video.srcObject = cameraStream;

        await video.play();

        previewCanvas.width = video.videoWidth || 640;
        previewCanvas.height = video.videoHeight || 480;

        positionHistory = [];
        smoothedRPM = 0;
        currentRPM = 0;
        totalRotations = 0;

        isRunning = true;
        isPaused = false;

        setStatus("Camera running — point it at the wheel marker.");

        if (pauseButton) {
            pauseButton.textContent = "Pause";
        }

        animationFrame = requestAnimationFrame(processFrame);

    } catch (error) {
        console.error("Camera error:", error);
        setStatus("Camera error: " + error.message);
    }
}

// ============================================
// STOP CAMERA
// ============================================

function stopVideo() {
    isRunning = false;
    isPaused = false;

    if (animationFrame) {
        cancelAnimationFrame(animationFrame);
        animationFrame = null;
    }

    if (cameraStream) {
        cameraStream.getTracks().forEach(track => track.stop());
        cameraStream = null;
    }

    if (video) {
        video.srcObject = null;
    }

    positionHistory = [];
    smoothedRPM = 0;
    currentRPM = 0;

    setStatus("Camera stopped.");

    if (pauseButton) {
        pauseButton.textContent = "Pause";
    }
}

// ============================================
// PAUSE / RESUME
// ============================================

function togglePause() {
    if (!isRunning) {
        return;
    }

    isPaused = !isPaused;

    if (isPaused) {
        setStatus("Paused.");

        if (pauseButton) {
            pauseButton.textContent = "Resume";
        }
    } else {
        setStatus("Running.");

        if (pauseButton) {
            pauseButton.textContent = "Pause";
        }

        lastFrameTime = 0;
        animationFrame = requestAnimationFrame(processFrame);
    }
}

// ============================================
// MAIN CAMERA LOOP
// ============================================

function processFrame(timestamp) {
    if (!isRunning || isPaused) {
        return;
    }

    if (!video || video.readyState < 2) {
        animationFrame = requestAnimationFrame(processFrame);
        return;
    }

    // Draw the full-size camera preview.
    previewCtx.drawImage(
        video,
        0,
        0,
        previewCanvas.width,
        previewCanvas.height
    );

    // Draw a smaller image for faster colour detection.
    detectCtx.drawImage(
        video,
        0,
        0,
        DETECT_WIDTH,
        DETECT_HEIGHT
    );

    const imageData = detectCtx.getImageData(
        0,
        0,
        DETECT_WIDTH,
        DETECT_HEIGHT
    );

    const selectedColour = colourSelect?.value || "red";

    const marker = findMarker(imageData, selectedColour);

    const now = performance.now() / 1000;

    if (marker) {
        // Draw marker indicator on the preview.
        previewCtx.beginPath();
        previewCtx.arc(marker.x, marker.y, 10, 0, Math.PI * 2);
        previewCtx.strokeStyle = "#00ff66";
        previewCtx.lineWidth = 3;
        previewCtx.stroke();

        positionHistory.push({
            x: marker.x,
            y: marker.y,
            time: now
        });

        setStatus("Marker detected.");
    } else {
        setStatus("Looking for marker...");
    }

    // Keep only recent points.
    positionHistory = positionHistory.filter(
        p => now - p.time <= HISTORY_WINDOW
    );

    calculateSpeed(now);

    lastFrameTime = timestamp;
    animationFrame = requestAnimationFrame(processFrame);
}

// ============================================
// EVENT LISTENERS
// ============================================

if (startButton) {
    startButton.addEventListener("click", startVideo);
}

if (pauseButton) {
    pauseButton.addEventListener("click", togglePause);
}

// ============================================
// INITIAL DISPLAY
// ============================================

setText(speedMphElement, "0.0");
setText(speedKmhElement, "0.0");
setText(rpmElement, "0.0");
setText(rotationsElement, "0");

setStatus("Ready. Start the camera to begin.");
