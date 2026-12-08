
"use strict";

// ============================================
// VELOCITY — Bicycle Speedometer
// ============================================

const DETECT_WIDTH = 320;
const DETECT_HEIGHT = 240;
const HISTORY_WINDOW = 3.0;
const MIN_RPM = 0.5;

let cameraStream = null;
let animationFrame = null;
let isRunning = false;
let isPaused = false;

let positionHistory = [];
let smoothedRPM = 0;
let totalRotations = 0;
let lastCalculationTime = 0;

// ============================================
// HTML ELEMENTS
// ============================================

const video = document.getElementById("video");
const canvas = document.getElementById("canvas");

const ctx = canvas
    ? canvas.getContext("2d")
    : null;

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
// HELPERS
// ============================================

function setText(element, value) {
    if (element) element.textContent = value;
}

function setStatus(message) {
    setText(statusElement, message);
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
// COLOUR DETECTION
// ============================================

function inColorRange(r, g, b, selectedColour) {
    const [h, s, v] = rgbToHsv(r, g, b);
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

function findMarker(imageData, selectedColour) {
    const pixels = imageData.data;
    const width = imageData.width;
    const height = imageData.height;
    const total = width * height;

    const mask = new Uint8Array(total);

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

    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);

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

        if (count >= 6 && (!best || count > best.count)) {
            best = {
                x: sumX / count,
                y: sumY / count,
                count
            };
        }
    }

    if (!best) return null;

    return {
        x: best.x * canvas.width / width,
        y: best.y * canvas.height / height
    };
}

// ============================================
// CIRCLE FITTING
// ============================================

function fitCircle(points) {
    if (points.length < 10) return null;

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

        for (let k = i; k < 3; k++) A[i][k] /= divisor;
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

    if (radiusSquared <= 0) return null;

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

    if (positionHistory.length < 10) return 0;

    const circle = fitCircle(positionHistory);
    if (!circle || circle.radius < 5 || circle.radius > 10000) {
        return 0;
    }

    const angles = positionHistory.map(p =>
        Math.atan2(p.y - circle.cy, p.x - circle.cx)
    );

    const unwrapped = [angles[0]];

    for (let i = 1; i < angles.length; i++) {
        let angle = angles[i];
        const previous = unwrapped[i - 1];

        while (angle - previous > Math.PI) angle -= 2 * Math.PI;
        while (angle - previous < -Math.PI) angle += 2 * Math.PI;

        unwrapped.push(angle);
    }

    const firstTime = positionHistory[0].time;

    let st = 0, sa = 0, stt = 0, sta = 0;
    const n = angles.length;

    for (let i = 0; i < n; i++) {
        const t = positionHistory[i].time - firstTime;
        const a = unwrapped[i];

        st += t;
        sa += a;
        stt += t * t;
        sta += t * a;
    }

    const denominator = n * stt - st * st;
    if (Math.abs(denominator) < 1e-10) return 0;

    const angularVelocity = (n * sta - st * sa) / denominator;
    const rpm = Math.abs(angularVelocity) * 60 / (2 * Math.PI);

    if (!Number.isFinite(rpm) || rpm < MIN_RPM || rpm > 1000) {
        return 0;
    }

    return rpm;
}

// ============================================
// SPEED CALCULATION
// ============================================

function calculateSpeed(now) {
    const rawRPM = estimateRPM(now);

    if (rawRPM > 0) {
        smoothedRPM = smoothedRPM === 0
            ? rawRPM
            : smoothedRPM * 0.65 + rawRPM * 0.35;
    } else {
        smoothedRPM *= 0.85;
        if (smoothedRPM < 0.5) smoothedRPM = 0;
    }

    const diameter = Number(wheelSizeSelect?.value || 20);
    const circumference = Math.PI * diameter;

    const mph = smoothedRPM * circumference * 60 / 63360;
    const kmh = mph * 1.609344;

    // Integrate RPM over elapsed time for rotations.
    if (lastCalculationTime > 0) {
        const elapsed = Math.max(0, now - lastCalculationTime);
        totalRotations += smoothedRPM * elapsed / 60;
    }

    lastCalculationTime = now;

    setText(mphElement, mph.toFixed(1));
    setText(kmhElement, kmh.toFixed(1));
    setText(rpmElement, smoothedRPM.toFixed(1));
    setText(rotationsElement, Math.floor(totalRotations));
}

// ============================================
// CAMERA START
// ============================================

async function startVideo() {
    try {
        if (!video || !canvas || !ctx) {
            throw new Error("The video or canvas element is missing from index.html.");
        }

        if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error("Camera access needs HTTPS and a supported browser.");
        }

        stopVideo(false);

        setStatus("Opening camera...");

        cameraStream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
                facingMode: { ideal: "environment" },
                width: { ideal: 640 },
                height: { ideal: 480 }
            }
        });

        video.muted = true;
        video.autoplay = true;
        video.playsInline = true;
        video.setAttribute("playsinline", "");
        video.setAttribute("autoplay", "");
        video.setAttribute("muted", "");

        video.srcObject = cameraStream;

        // Make the video visible as a fallback preview too.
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
                reject(new Error("Camera started, but no video frames arrived."));
            }, 10000);

            video.onloadedmetadata = () => {
                clearTimeout(timeout);
                resolve();
            };

            video.onerror = () => {
                clearTimeout(timeout);
                reject(new Error("The browser could not load the camera video."));
            };
        });

        await video.play();

        // Set canvas to the actual camera dimensions.
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;

        if (!canvas.width || !canvas.height) {
            throw new Error("The camera returned an empty video size.");
        }

        positionHistory = [];
        smoothedRPM = 0;
        totalRotations = 0;
        lastCalculationTime = 0;

        isRunning = true;
        isPaused = false;

        if (pauseButton) pauseButton.textContent = "Pause";

        setStatus(
            `Camera running: ${video.videoWidth} × ${video.videoHeight}`
        );

        animationFrame = requestAnimationFrame(processFrame);

    } catch (error) {
        console.error("Camera startup error:", error);
        setStatus("Camera error: " + error.message);

        if (cameraStream) {
            cameraStream.getTracks().forEach(track => track.stop());
            cameraStream = null;
        }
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

    positionHistory = [];
    smoothedRPM = 0;
    lastCalculationTime = 0;

    if (updateStatus) setStatus("Camera stopped.");
}

// ============================================
// PAUSE / RESUME
// ============================================

function togglePause() {
    if (!isRunning) return;

    isPaused = !isPaused;

    if (isPaused) {
        if (pauseButton) pauseButton.textContent = "Resume";
        setStatus("Paused.");
    } else {
        if (pauseButton) pauseButton.textContent = "Pause";
        setStatus("Camera running.");
        lastCalculationTime = 0;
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
        // Draw the camera image onto the visible canvas.
        ctx.drawImage(
            video,
            0,
            0,
            canvas.width,
            canvas.height
        );

        // Draw a smaller copy for faster detection.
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
            // Draw a green tracking circle.
            ctx.beginPath();
            ctx.arc(marker.x, marker.y, 10, 0, Math.PI * 2);
            ctx.strokeStyle = "#00ff66";
            ctx.lineWidth = 3;
            ctx.stroke();

            positionHistory.push({
                x: marker.x,
                y: marker.y,
                time: now
            });

            setStatus("Marker detected.");
        } else {
            setStatus("Camera running — searching for marker...");
        }

        positionHistory = positionHistory.filter(
            p => now - p.time <= HISTORY_WINDOW
        );

        calculateSpeed(now);

    } catch (error) {
        console.error("Frame processing error:", error);
        setStatus("Video processing error: " + error.message);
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
}

// ============================================
// INITIAL DISPLAY
// ============================================

setText(mphElement, "0.0");
setText(kmhElement, "0.0");
setText(rpmElement, "0.0");
setText(rotationsElement, "0");

setStatus("Ready. Press Start to open the camera.");
