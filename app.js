
"use strict";

// ============================================
// VELOCITY SETTINGS
// ============================================

const DETECT_WIDTH = 320;
const DETECT_HEIGHT = 240;

const HISTORY_WINDOW = 3.5;
const MIN_POINTS = 12;

const MIN_RPM = 0.5;
const MAX_RPM = 600;

const MIN_MARKER_PIXELS = 6;
const MAX_MARKER_PIXELS = 2500;

const SPEED_SMOOTHING = 0.08;
const MAX_RPM_RISE_PER_SECOND = 40;

const ROTATION_MAX_GAP = 0.15;

// ============================================
// ELEMENTS
// ============================================

const video = document.getElementById("video");
const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d");

const detectCanvas = document.createElement("canvas");
detectCanvas.width = DETECT_WIDTH;
detectCanvas.height = DETECT_HEIGHT;

const detectCtx = detectCanvas.getContext("2d", {
    willReadFrequently: true
});

const mphElement = document.getElementById("mph");
const kmhElement = document.getElementById("kmh");
const rpmElement = document.getElementById("rpm");
const rotationsElement = document.getElementById("rotations");

// NEW: LIVE WHEEL ELEMENTS
const wheelAnimation = document.getElementById("wheelAnimation");
const wheelTurnCount = document.getElementById("wheelTurnCount");

const startButton = document.getElementById("startButton");
const pauseButton = document.getElementById("pauseButton");

const wheelSizeSelect = document.getElementById("wheelSize");
const colourSelect = document.getElementById("markerColor");

const statusElement = document.getElementById("cameraStatus");

const circumferenceElement =
    document.getElementById("circumference");

// ============================================
// CHECK REQUIRED HTML ELEMENTS
// ============================================

const requiredElements = {
    video,
    canvas,
    mphElement,
    kmhElement,
    rpmElement,
    rotationsElement,
    wheelAnimation,
    wheelTurnCount,
    startButton,
    pauseButton,
    wheelSizeSelect,
    colourSelect,
    statusElement,
    circumferenceElement
};

for (const [name, element] of Object.entries(requiredElements)) {
    if (!element) {
        throw new Error(
            "VELOCITY could not find the HTML element: " + name
        );
    }
}

// ============================================
// STATE
// ============================================

let cameraStream = null;
let animationFrame = null;

let isRunning = false;
let isPaused = false;
let isStarting = false;

let positionHistory = [];
let smoothedRPM = 0;
let totalRotations = 0;

let lastCalculationTime = 0;
let lastMarker = null;

// ============================================
// COLOUR RANGES
// HSV HUE SCALE: 0–180
// ============================================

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
// LIVE WHEEL DISPLAY
// ============================================

function updateLiveWheel() {
    const rpm = Math.max(0, smoothedRPM);

    // Display the same total rotation count as the main card.
    wheelTurnCount.textContent =
        Math.floor(totalRotations).toLocaleString();

    if (rpm >= MIN_RPM) {
        wheelAnimation.classList.add("spinning");

        // One visual revolution represents one wheel revolution.
        const duration = 60 / rpm;

        wheelAnimation.style.setProperty(
            "--wheel-duration",
            `${duration}s`
        );

    } else {
        wheelAnimation.classList.remove("spinning");
    }
}

// ============================================
// DISPLAY
// ============================================

function updateDisplay() {
    const diameter = Number(wheelSizeSelect.value);
    const circumference = Math.PI * diameter;

    const mph = smoothedRPM * circumference * 60 / 63360;
    const kmh = mph * 1.609344;

    mphElement.textContent = mph.toFixed(1);
    kmhElement.textContent = kmh.toFixed(1);
    rpmElement.textContent = smoothedRPM.toFixed(1);

    rotationsElement.textContent =
        Math.floor(totalRotations).toLocaleString();

    circumferenceElement.textContent =
        "Circumference: " +
        (circumference / 12).toFixed(2) +
        " feet";

    // NEW: Update the animated wheel whenever measurements change.
    updateLiveWheel();
}

function setStatus(message) {
    statusElement.textContent = message;
}

function resetTrackingHistory() {
    positionHistory = [];
    lastCalculationTime = 0;
    lastMarker = null;
}

// ============================================
// RGB TO HSV
// ============================================

function rgbToHsv(r, g, b) {
    r /= 255;
    g /= 255;
    b /= 255;

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;

    let h = 0;

    const s = max === 0 ? 0 : delta / max;
    const v = max;

    if (delta !== 0) {
        if (max === r) {
            h = (g - b) / delta;

            if (h < 0) h += 6;

        } else if (max === g) {
            h = (b - r) / delta + 2;

        } else {
            h = (r - g) / delta + 4;
        }

        h *= 30;
    }

    return [h, s * 255, v * 255];
}

// ============================================
// COLOUR CHECK
// ============================================

function inColorRange(r, g, b, selectedColour) {
    const [h, s, v] = rgbToHsv(r, g, b);
    const ranges = colourRanges[selectedColour];

    if (!ranges) return false;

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
// FIND MARKER
// ============================================

function findMarker(imageData, selectedColour) {
    const pixels = imageData.data;
    const width = imageData.width;
    const height = imageData.height;
    const total = width * height;

    const mask = new Uint8Array(total);
    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);

    for (let i = 0; i < total; i++) {
        const p = i * 4;

        if (inColorRange(
            pixels[p],
            pixels[p + 1],
            pixels[p + 2],
            selectedColour
        )) {
            mask[i] = 1;
        }
    }

    let best = null;

    for (let start = 0; start < total; start++) {
        if (!mask[start] || visited[start]) continue;

        let head = 0;
        let tail = 0;

        queue[tail++] = start;
        visited[start] = 1;

        let count = 0;
        let sumX = 0;
        let sumY = 0;

        while (head < tail) {
            const index = queue[head++];

            const x = index % width;
            const y = Math.floor(index / width);

            count++;
            sumX += x;
            sumY += y;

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

        if (
            count < MIN_MARKER_PIXELS ||
            count > MAX_MARKER_PIXELS
        ) continue;

        const candidate = {
            x: sumX / count,
            y: sumY / count,
            count
        };

        let score = -count;

        if (lastMarker) {
            const dx = candidate.x - lastMarker.x;
            const dy = candidate.y - lastMarker.y;

            score = Math.sqrt(dx * dx + dy * dy);
        }

        if (!best || score < best.score) {
            best = { ...candidate, score };
        }
    }

    return best;
}

// ============================================
// CIRCLE FIT
// ============================================

function fitCircle(points) {
    if (points.length < MIN_POINTS) return null;

    let sx = 0, sy = 0;
    let sxx = 0, syy = 0, sxy = 0;
    let sxxx = 0, syyy = 0;
    let sxxy = 0, sxyy = 0;

    for (const p of points) {
        const x = p.x;
        const y = p.y;

        const xx = x * x;
        const yy = y * y;

        sx += x;
        sy += y;

        sxx += xx;
        syy += yy;
        sxy += x * y;

        sxxx += xx * x;
        syyy += yy * y;

        sxxy += xx * y;
        sxyy += x * yy;
    }

    const n = points.length;

    const A = [
        [sxx, sxy, sx],
        [sxy, syy, sy],
        [sx, sy, n]
    ];

    const B = [
        -(sxxx + sxyy),
        -(sxxy + syyy),
        -(sxx + syy)
    ];

    for (let i = 0; i < 3; i++) {
        let pivot = i;

        for (let j = i + 1; j < 3; j++) {
            if (Math.abs(A[j][i]) > Math.abs(A[pivot][i])) {
                pivot = j;
            }
        }

        [A[i], A[pivot]] = [A[pivot], A[i]];
        [B[i], B[pivot]] = [B[pivot], B[i]];

        if (Math.abs(A[i][i]) < 1e-10) return null;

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

    const cx = -B[0] / 2;
    const cy = -B[1] / 2;
    const radiusSquared = cx * cx + cy * cy - B[2];

    if (!Number.isFinite(radiusSquared) || radiusSquared <= 0) {
        return null;
    }

    return {
        cx,
        cy,
        radius: Math.sqrt(radiusSquared)
    };
}

// ============================================
// ESTIMATE RPM
// ============================================

function estimateRPM(now) {
    positionHistory = positionHistory.filter(
        p => now - p.time <= HISTORY_WINDOW
    );

    if (positionHistory.length < MIN_POINTS) return null;

    const circle = fitCircle(positionHistory);

    if (
        !circle ||
        circle.radius < 5 ||
        circle.radius > 10000
    ) return null;

    const angles = positionHistory.map(p =>
        Math.atan2(
            p.y - circle.cy,
            p.x - circle.cx
        )
    );

    const unwrapped = [angles[0]];

    for (let i = 1; i < angles.length; i++) {
        let angle = angles[i];
        const previous = unwrapped[i - 1];

        while (angle - previous > Math.PI) {
            angle -= 2 * Math.PI;
        }

        while (angle - previous < -Math.PI) {
            angle += 2 * Math.PI;
        }

        unwrapped.push(angle);
    }

    const firstTime = positionHistory[0].time;

    let st = 0, sa = 0, stt = 0, sta = 0;
    const n = unwrapped.length;

    for (let i = 0; i < n; i++) {
        const t = positionHistory[i].time - firstTime;
        const a = unwrapped[i];

        st += t;
        sa += a;
        stt += t * t;
        sta += t * a;
    }

    const denominator = n * stt - st * st;

    if (Math.abs(denominator) < 1e-10) return null;

    const angularVelocity =
        (n * sta - st * sa) / denominator;

    const estimatedRPM =
        Math.abs(angularVelocity) * 60 / (2 * Math.PI);

    if (
        !Number.isFinite(estimatedRPM) ||
        estimatedRPM < MIN_RPM ||
        estimatedRPM > MAX_RPM
    ) return null;

    return estimatedRPM;
}

// ============================================
// SPEED CALCULATION
// ============================================

function calculateSpeed(now, markerFound) {
    if (!markerFound) {
        smoothedRPM = 0;
        resetTrackingHistory();
        updateDisplay();
        return;
    }

    const rawRPM = estimateRPM(now);

    const elapsed = lastCalculationTime > 0
        ? now - lastCalculationTime
        : 0;

    lastCalculationTime = now;

    if (rawRPM !== null) {
        const desiredRPM =
            smoothedRPM * (1 - SPEED_SMOOTHING) +
            rawRPM * SPEED_SMOOTHING;

        const maximumAllowedRPM =
            smoothedRPM +
            MAX_RPM_RISE_PER_SECOND * elapsed;

        smoothedRPM = Math.min(
            desiredRPM,
            maximumAllowedRPM
        );

        if (elapsed > 0 && elapsed <= ROTATION_MAX_GAP) {
            totalRotations += smoothedRPM * elapsed / 60;
        }
    }

    updateDisplay();
}

// ============================================
// CAMERA START
// ============================================

async function startVideo() {
    if (isStarting || isRunning) return;

    isStarting = true;
    startButton.disabled = true;

    try {
        if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error(
                "Camera access needs HTTPS or localhost."
            );
        }

        stopVideo(false);
        startButton.disabled = true;

        setStatus("Waiting for camera permission...");

        cameraStream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
                facingMode: { ideal: "environment" },
                width: { ideal: 640 },
                height: { ideal: 480 },
                frameRate: { ideal: 30 }
            }
        });

        video.srcObject = cameraStream;

        await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                reject(new Error("Camera video did not load."));
            }, 12000);

            video.onloadedmetadata = () => {
                clearTimeout(timeout);
                resolve();
            };
        });

        await video.play();

        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;

        resetMeasurements();

        isRunning = true;
        isPaused = false;

        pauseButton.disabled = false;
        pauseButton.textContent = "Pause";

        setStatus("Camera is running. Searching for marker...");

        animationFrame = requestAnimationFrame(processFrame);

    } catch (error) {
        console.error(error);

        stopVideo(false);

        if (error.name === "NotAllowedError") {
            setStatus("Camera permission was denied. Allow camera access.");

        } else if (error.name === "NotFoundError") {
            setStatus("No camera was found.");

        } else {
            setStatus("Camera error: " + error.message);
        }

    } finally {
        isStarting = false;
        startButton.disabled = isRunning;
    }
}

// ============================================
// RESET MEASUREMENTS
// ============================================

function resetMeasurements() {
    resetTrackingHistory();

    smoothedRPM = 0;
    totalRotations = 0;

    updateDisplay();
}

// ============================================
// STOP CAMERA
// ============================================

function stopVideo(updateStatus = true) {
    isRunning = false;
    isPaused = false;

    if (animationFrame !== null) {
        cancelAnimationFrame(animationFrame);
        animationFrame = null;
    }

    if (cameraStream) {
        cameraStream.getTracks().forEach(track => track.stop());
        cameraStream = null;
    }

    video.pause();
    video.srcObject = null;

    resetMeasurements();

    startButton.disabled = false;
    pauseButton.disabled = true;
    pauseButton.textContent = "Pause";

    if (updateStatus) {
        setStatus("Camera stopped.");
    }
}

// ============================================
// PAUSE / RESUME
// ============================================

function togglePause() {
    if (!isRunning) return;

    isPaused = !isPaused;

    if (isPaused) {
        if (animationFrame !== null) {
            cancelAnimationFrame(animationFrame);
            animationFrame = null;
        }

        smoothedRPM = 0;
        resetTrackingHistory();

        pauseButton.textContent = "Resume";
        setStatus("Paused.");

        updateDisplay();

    } else {
        pauseButton.textContent = "Pause";

        resetTrackingHistory();

        setStatus("Resumed. Searching for marker...");

        animationFrame = requestAnimationFrame(processFrame);
    }
}

// ============================================
// CAMERA FRAME LOOP
// ============================================

function processFrame() {
    if (!isRunning || isPaused) return;

    try {
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        ctx.drawImage(
            video,
            0,
            0,
            canvas.width,
            canvas.height
        );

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

        const selectedColour = colourSelect.value.toLowerCase();

        const marker = findMarker(
            imageData,
            selectedColour
        );

        const now = performance.now() / 1000;

        let acceptedMarker = false;

        if (marker) {
            let accepted = true;

            if (lastMarker) {
                const dx = marker.x - lastMarker.x;
                const dy = marker.y - lastMarker.y;

                const distance = Math.sqrt(dx * dx + dy * dy);

                if (distance > 100) {
                    accepted = false;
                }
            }

            if (accepted) {
                acceptedMarker = true;
                lastMarker = marker;

                positionHistory.push({
                    x: marker.x,
                    y: marker.y,
                    time: now
                });

                const displayX =
                    marker.x * canvas.width / DETECT_WIDTH;

                const displayY =
                    marker.y * canvas.height / DETECT_HEIGHT;

                ctx.beginPath();
                ctx.arc(displayX, displayY, 12, 0, Math.PI * 2);
                ctx.strokeStyle = "#00ff66";
                ctx.lineWidth = 4;
                ctx.stroke();
            }
        }

        calculateSpeed(now, acceptedMarker);

        if (acceptedMarker) {
            setStatus(selectedColour.toUpperCase() + " marker detected!");
        } else {
            setStatus("Searching for " + selectedColour + " marker...");
        }

    } catch (error) {
        console.error("Frame error:", error);

        smoothedRPM = 0;
        resetTrackingHistory();
        updateDisplay();

        setStatus("Camera processing error. Check the browser console.");
    }

    animationFrame = requestAnimationFrame(processFrame);
}

// ============================================
// SETTINGS EVENTS
// ============================================

wheelSizeSelect.addEventListener("change", () => {
    resetTrackingHistory();
    smoothedRPM = 0;
    updateDisplay();
});

colourSelect.addEventListener("change", () => {
    resetTrackingHistory();
    smoothedRPM = 0;
    updateDisplay();

    setStatus("Searching for " + colourSelect.value + " marker...");
});

// ============================================
// BUTTON EVENTS
// ============================================

startButton.addEventListener("click", startVideo);
pauseButton.addEventListener("click", togglePause);

// ============================================
// INITIAL SETUP
// ============================================

pauseButton.disabled = true;

updateDisplay();
setStatus("Ready. Press Start Tracking.");
