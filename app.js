
"use strict";

// ============================================
// VELOCITY — Bicycle Speedometer
// ORANGE-ONLY TRACKING
// ============================================

const DETECT_WIDTH = 320;
const DETECT_HEIGHT = 240;

const HISTORY_WINDOW = 3.5;
const MIN_POINTS = 12;

const MIN_RPM = 0.5;
const MAX_RPM = 250;

const MIN_MARKER_PIXELS = 6;
const MAX_MARKER_PIXELS = 2500;

const SPEED_SMOOTHING = 0.20;
const ROTATION_MAX_GAP = 0.15;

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

let lastStatus = "";
let frameErrorCount = 0;

// ============================================
// HTML ELEMENTS
// ============================================

const video = document.getElementById("video");
const canvas = document.getElementById("canvas");
const ctx = canvas ? canvas.getContext("2d") : null;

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

const startButton = document.getElementById("startButton");
const pauseButton = document.getElementById("pauseButton");

const wheelSizeSelect = document.getElementById("wheelSize");
const colourSelect = document.getElementById("markerColor");

const statusElement = document.getElementById("status");

// ============================================
// COLOUR RANGES
// ============================================

const colourRanges = {
    orange: [
        { low: [10, 100, 60], high: [25, 255, 255] }
    ]
};

// ============================================
// HELPERS
// ============================================

function setText(element, value) {
    if (element) {
        element.textContent = value;
    }
}

function setStatus(message) {
    if (message === lastStatus) return;

    lastStatus = message;
    setText(statusElement, message);
}

function resetMeasurements() {
    positionHistory = [];
    smoothedRPM = 0;
    totalRotations = 0;
    lastCalculationTime = 0;
    lastMarker = null;

    updateDisplay();
}

function updateDisplay() {
    const diameter = Number(wheelSizeSelect?.value || 20);
    const circumference = Math.PI * diameter;

    const mph = smoothedRPM * circumference * 60 / 63360;
    const kmh = mph * 1.609344;

    setText(
        mphElement,
        Number.isFinite(mph) ? mph.toFixed(1) : "0.0"
    );

    setText(
        kmhElement,
        Number.isFinite(kmh) ? kmh.toFixed(1) : "0.0"
    );

    setText(
        rpmElement,
        Number.isFinite(smoothedRPM)
            ? smoothedRPM.toFixed(1)
            : "0.0"
    );

    setText(rotationsElement, Math.floor(totalRotations));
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
        } else if (max === g) {
            h = 2 + (b - r) / delta;
        } else {
            h = 4 + (r - g) / delta;
        }

        h *= 30;

        if (h < 0) h += 180;
    }

    return [h, s * 255, v * 255];
}

// ============================================
// ORANGE DETECTION
// ============================================

function inColorRange(r, g, b) {
    const [h, s, v] = rgbToHsv(r, g, b);

    const range = colourRanges.orange[0];

    return (
        h >= range.low[0] &&
        h <= range.high[0] &&
        s >= range.low[1] &&
        s <= range.high[1] &&
        v >= range.low[2] &&
        v <= range.high[2]
    );
}

// ============================================
// FIND ORANGE MARKER
// ============================================

function findMarker(imageData) {
    const pixels = imageData.data;
    const width = imageData.width;
    const height = imageData.height;
    const total = width * height;

    const mask = new Uint8Array(total);
    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);

    for (let i = 0; i < total; i++) {
        const p = i * 4;

        if (
            inColorRange(
                pixels[p],
                pixels[p + 1],
                pixels[p + 2]
            )
        ) {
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
        ) {
            continue;
        }

        const candidate = {
            x: sumX / count,
            y: sumY / count,
            count
        };

        let score;

        if (lastMarker) {
            const dx = candidate.x - lastMarker.x;
            const dy = candidate.y - lastMarker.y;

            const distance = Math.sqrt(dx * dx + dy * dy);

            score = distance - Math.min(count, 100) * 0.02;
        } else {
            score = -count;
        }

        if (!best || score < best.score) {
            best = {
                ...candidate,
                score
            };
        }
    }

    return best
        ? {
            x: best.x,
            y: best.y,
            count: best.count
        }
        : null;
}

// ============================================
// CIRCLE FITTING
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

    if (
        !Number.isFinite(radiusSquared) ||
        radiusSquared <= 0
    ) {
        return null;
    }

    return {
        cx,
        cy,
        radius: Math.sqrt(radiusSquared)
    };
}

// ============================================
// RPM ESTIMATION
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
    ) {
        return null;
    }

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

    let st = 0;
    let sa = 0;
    let stt = 0;
    let sta = 0;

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

    const rpm =
        Math.abs(angularVelocity) * 60 / (2 * Math.PI);

    if (
        !Number.isFinite(rpm) ||
        rpm < MIN_RPM ||
        rpm > MAX_RPM
    ) {
        return null;
    }

    return rpm;
}

// ============================================
// SPEED AND ROTATION CALCULATION
// ============================================

function calculateSpeed(now, markerFound) {
    // No orange marker means no valid RPM measurement.
    const rawRPM = markerFound
        ? estimateRPM(now)
        : null;

    const elapsed = lastCalculationTime > 0
        ? now - lastCalculationTime
        : 0;

    lastCalculationTime = now;

    if (rawRPM !== null) {
        // Speed can increase only with a valid orange-marker reading.
        if (smoothedRPM === 0) {
            smoothedRPM = rawRPM;
        } else {
            smoothedRPM =
                smoothedRPM * (1 - SPEED_SMOOTHING) +
                rawRPM * SPEED_SMOOTHING;
        }

        // Count rotations only when tracking is valid.
        if (
            elapsed > 0 &&
            elapsed <= ROTATION_MAX_GAP
        ) {
            totalRotations += smoothedRPM * elapsed / 60;
        }

    } else {
        // When marker is missing or RPM is invalid,
        // speed can only decrease.
        smoothedRPM *= 0.90;

        if (smoothedRPM < 0.5) {
            smoothedRPM = 0;
        }
    }

    updateDisplay();
}

// ============================================
// CAMERA START
// ============================================

async function startVideo() {
    if (isStarting) return;

    isStarting = true;

    try {
        if (!video || !canvas || !ctx) {
            throw new Error("Video or canvas element is missing.");
        }

        if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error("Camera needs HTTPS and a supported browser.");
        }

        stopVideo(false);

        setStatus("Opening camera...");

        cameraStream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
                facingMode: { ideal: "environment" },
                width: { ideal: 640 },
                height: { ideal: 480 },
                frameRate: { ideal: 30, max: 30 }
            }
        });

        video.muted = true;
        video.autoplay = true;
        video.playsInline = true;

        video.setAttribute("playsinline", "");
        video.setAttribute("autoplay", "");
        video.setAttribute("muted", "");

        video.srcObject = cameraStream;

        video.style.display = "block";
        video.style.width = "100%";
        video.style.height = "auto";
        video.style.background = "#111";

        await new Promise((resolve, reject) => {
            if (video.readyState >= 2 && video.videoWidth > 0) {
                resolve();
                return;
            }

            const timeout = setTimeout(() => {
                reject(new Error("Camera did not provide video frames."));
            }, 10000);

            video.onloadedmetadata = () => {
                clearTimeout(timeout);
                resolve();
            };

            video.onerror = () => {
                clearTimeout(timeout);
                reject(new Error("Browser could not load the camera."));
            };
        });

        await video.play();

        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;

        if (!canvas.width || !canvas.height) {
            throw new Error("Camera returned an invalid video size.");
        }

        resetMeasurements();

        frameErrorCount = 0;
        isRunning = true;
        isPaused = false;

        if (pauseButton) {
            pauseButton.textContent = "Pause";
            pauseButton.disabled = false;
        }

        if (startButton) {
            startButton.disabled = true;
        }

        setStatus("Camera running — searching for orange marker...");

        cameraStream.getVideoTracks().forEach(track => {
            track.addEventListener("ended", () => {
                if (isRunning) {
                    stopVideo();
                    setStatus("Camera disconnected. Press Start to reconnect.");
                }
            });
        });

        animationFrame = requestAnimationFrame(processFrame);

    } catch (error) {
        console.error("Camera startup error:", error);

        setStatus("Camera error: " + error.message);

        if (cameraStream) {
            cameraStream.getTracks().forEach(track => track.stop());
            cameraStream = null;
        }

        isRunning = false;

        if (startButton) {
            startButton.disabled = false;
        }

    } finally {
        isStarting = false;
    }
}

// ============================================
// CAMERA STOP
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

    if (video) {
        video.pause();
        video.srcObject = null;
    }

    resetMeasurements();

    if (startButton) {
        startButton.disabled = false;
    }

    if (pauseButton) {
        pauseButton.disabled = true;
    }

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
        if (pauseButton) {
            pauseButton.textContent = "Resume";
        }

        setStatus("Paused.");

    } else {
        if (pauseButton) {
            pauseButton.textContent = "Pause";
        }

        lastCalculationTime = 0;
        positionHistory = [];
        lastMarker = null;

        setStatus("Camera running — finding orange marker...");

        animationFrame = requestAnimationFrame(processFrame);
    }
}

// ============================================
// CAMERA PROCESSING LOOP
// ============================================

function processFrame() {
    if (!isRunning || isPaused) return;

    if (
        !video ||
        video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
        video.videoWidth === 0
    ) {
        animationFrame = requestAnimationFrame(processFrame);
        return;
    }

    try {
        // Display camera preview.
        ctx.drawImage(
            video,
            0,
            0,
            canvas.width,
            canvas.height
        );

        // Create smaller image for detection.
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

        // Orange is the ONLY tracked colour.
        const marker = findMarker(imageData);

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

                // Draw orange marker tracking circle.
                const displayX =
                    marker.x * canvas.width / DETECT_WIDTH;

                const displayY =
                    marker.y * canvas.height / DETECT_HEIGHT;

                ctx.beginPath();
                ctx.arc(displayX, displayY, 10, 0, Math.PI * 2);

                ctx.strokeStyle = "#00ff66";
                ctx.lineWidth = 3;
                ctx.stroke();

                setStatus("Orange marker detected.");

            } else {
                setStatus("Checking orange marker position...");
            }

        } else {
            setStatus("Searching for orange marker...");
        }

        // Remove old tracking points.
        positionHistory = positionHistory.filter(
            p => now - p.time <= HISTORY_WINDOW
        );

        // Only a currently detected orange marker can
        // produce a new valid RPM measurement.
        calculateSpeed(now, acceptedMarker);

        frameErrorCount = 0;

    } catch (error) {
        console.error("Frame processing error:", error);

        frameErrorCount++;

        if (frameErrorCount >= 5) {
            setStatus("Camera processing problem. Try restarting.");
        } else {
            setStatus("Recovering camera...");
        }
    }

    animationFrame = requestAnimationFrame(processFrame);
}

// ============================================
// BUTTONS
// ============================================

if (startButton) {
    startButton.addEventListener("click", startVideo);
}

if (pauseButton) {
    pauseButton.addEventListener("click", togglePause);
    pauseButton.disabled = true;
}

// ============================================
// LOCK COLOUR TO ORANGE
// ============================================

if (colourSelect) {
    colourSelect.value = "orange";
    colourSelect.disabled = true;
}

// ============================================
// WHEEL SIZE
// ============================================

if (wheelSizeSelect) {
    wheelSizeSelect.addEventListener("change", updateDisplay);
}

// ============================================
// INITIAL DISPLAY
// ============================================

updateDisplay();

setStatus("Ready. Press Start to find the orange marker.");
