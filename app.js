
"use strict";

// ============================================
// VELOCITY — BICYCLE SPEEDOMETER
// FIVE-COLOUR TRACKING
// SMOOTH SPEED + LIMITED ACCELERATION
// ============================================

// DETECTION SETTINGS
const DETECT_WIDTH = 320;
const DETECT_HEIGHT = 240;

// TRACKING SETTINGS
const HISTORY_WINDOW = 3.5;
const MIN_POINTS = 12;

// RPM SETTINGS
const MIN_RPM = 0.5;
const MAX_RPM = 600;

// MARKER SIZE SETTINGS
const MIN_MARKER_PIXELS = 6;
const MAX_MARKER_PIXELS = 2500;

// SPEED SETTINGS
const SPEED_SMOOTHING = 0.08;
const MAX_RPM_RISE_PER_SECOND = 40;
const ROTATION_MAX_GAP = 0.15;

// CAMERA SETTINGS
const CAMERA_WIDTH = 640;
const CAMERA_HEIGHT = 480;
const CAMERA_FPS = 30;

// ============================================
// GLOBAL VARIABLES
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
let lastValidRPMTime = 0;
let lastMarker = null;

let lastStatus = "";
let frameErrorCount = 0;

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
// HSV HUE USES 0–180 SCALE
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
    if (element) {
        element.textContent = value;
    }
}

function setStatus(message) {
    if (message === lastStatus) return;

    lastStatus = message;
    setText(statusElement, message);
}

function resetTrackingHistory() {
    positionHistory = [];

    lastCalculationTime = 0;
    lastValidRPMTime = 0;

    lastMarker = null;
}

function resetMeasurements() {
    resetTrackingHistory();

    smoothedRPM = 0;
    totalRotations = 0;

    updateDisplay();
}

// ============================================
// SPEED DISPLAY
// ============================================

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

    setText(
        rotationsElement,
        Math.floor(totalRotations)
    );

    const circumferenceElement =
        document.getElementById("circumference");

    setText(
        circumferenceElement,
        "Circumference: " +
        (circumference / 12).toFixed(2) +
        " feet"
    );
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

            if (h < 0) {
                h += 6;
            }
        } else if (max === g) {
            h = (b - r) / delta + 2;
        } else {
            h = (r - g) / delta + 4;
        }

        h *= 30;
    }

    return [
        h,
        s * 255,
        v * 255
    ];
}

// ============================================
// COLOUR DETECTION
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
// FIND THE BEST MARKER
// ============================================

function findMarker(imageData, selectedColour) {
    const pixels = imageData.data;

    const width = imageData.width;
    const height = imageData.height;

    const total = width * height;

    const mask = new Uint8Array(total);
    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);

    // Detect matching colour pixels.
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

    // Find connected colour regions.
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

            const left = x > 0 ? index - 1 : -1;
            const right = x < width - 1 ? index + 1 : -1;

            const up = y > 0 ? index - width : -1;
            const down = y < height - 1 ? index + width : -1;

            const neighbours = [left, right, up, down];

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

    if (!best) return null;

    return {
        x: best.x,
        y: best.y,
        count: best.count
    };
}

// ============================================
// CIRCLE FITTING
// ============================================

function fitCircle(points) {
    if (points.length < MIN_POINTS) return null;

    let sx = 0;
    let sy = 0;

    let sxx = 0;
    let syy = 0;
    let sxy = 0;

    let sxxx = 0;
    let syyy = 0;

    let sxxy = 0;
    let sxyy = 0;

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

    const cx = -B[0] / 2;
    const cy = -B[1] / 2;

    const radiusSquared =
        cx * cx + cy * cy - B[2];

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

    if (positionHistory.length < MIN_POINTS) {
        return null;
    }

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

    if (Math.abs(denominator) < 1e-10) {
        return null;
    }

    const angularVelocity =
        (n * sta - st * sa) / denominator;

    const estimatedRPM =
        Math.abs(angularVelocity) * 60 / (2 * Math.PI);

    if (
        !Number.isFinite(estimatedRPM) ||
        estimatedRPM < MIN_RPM ||
        estimatedRPM > MAX_RPM
    ) {
        return null;
    }

    return estimatedRPM;
}

// ============================================
// SPEED AND ROTATION CALCULATION
// ============================================

function calculateSpeed(now, markerFound) {

    // Instantly reset when marker disappears.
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

        // Smooth the measured RPM.
        const desiredRPM =
            smoothedRPM * (1 - SPEED_SMOOTHING) +
            rawRPM * SPEED_SMOOTHING;

        // Calculate maximum allowed RPM increase.
        const maximumAllowedRPM =
            smoothedRPM +
            MAX_RPM_RISE_PER_SECOND * elapsed;

        // Limit the increase.
        smoothedRPM = Math.min(
            desiredRPM,
            maximumAllowedRPM
        );

        // Count rotations.
        if (
            elapsed > 0 &&
            elapsed <= ROTATION_MAX_GAP
        ) {
            totalRotations += smoothedRPM * elapsed / 60;
        }

        lastValidRPMTime = now;
    }

    updateDisplay();
}

// ============================================
// CAMERA START
// ============================================

async function startVideo() {
    if (isStarting || isRunning) return;

    isStarting = true;

    if (startButton) {
        startButton.disabled = true;
    }

    try {
        if (!video || !canvas || !ctx || !detectCtx) {
            throw new Error("A required video or canvas element is missing.");
        }

        if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error(
                "Camera access requires HTTPS and a supported browser."
            );
        }

        stopVideo(false);

        if (startButton) {
            startButton.disabled = true;
        }

        setStatus("Requesting camera permission...");

        cameraStream = await navigator.mediaDevices.getUserMedia({
            audio: false,

            video: {
                facingMode: { ideal: "environment" },

                width: { ideal: CAMERA_WIDTH },
                height: { ideal: CAMERA_HEIGHT },

                frameRate: {
                    ideal: CAMERA_FPS,
                    max: CAMERA_FPS
                }
            }
        });

        video.muted = true;
        video.autoplay = true;
        video.playsInline = true;

        video.srcObject = cameraStream;

        video.setAttribute("playsinline", "");
        video.setAttribute("autoplay", "");
        video.setAttribute("muted", "");

        setStatus("Camera opened. Loading video...");

        // Wait for video dimensions.
        await new Promise((resolve, reject) => {
            let finished = false;

            const finish = (error) => {
                if (finished) return;

                finished = true;

                clearTimeout(timeout);

                video.removeEventListener("loadedmetadata", checkVideo);
                video.removeEventListener("loadeddata", checkVideo);
                video.removeEventListener("error", videoError);

                if (error) {
                    reject(error);
                } else {
                    resolve();
                }
            };

            const checkVideo = () => {
                if (
                    video.videoWidth > 0 &&
                    video.videoHeight > 0
                ) {
                    finish();
                }
            };

            const videoError = () => {
                finish(new Error("The browser could not load the camera video."));
            };

            const timeout = setTimeout(() => {
                finish(new Error("Camera did not provide video frames."));
            }, 12000);

            video.addEventListener("loadedmetadata", checkVideo);
            video.addEventListener("loadeddata", checkVideo);
            video.addEventListener("error", videoError);

            checkVideo();
        });

        await video.play();

        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;

        if (!canvas.width || !canvas.height) {
            throw new Error("Camera returned invalid video dimensions.");
        }

        resetMeasurements();

        frameErrorCount = 0;

        isRunning = true;
        isPaused = false;

        if (startButton) {
            startButton.disabled = true;
        }

        if (pauseButton) {
            pauseButton.disabled = false;
            pauseButton.textContent = "Pause";
        }

        setStatus("Camera running — searching for marker...");

        // Detect camera disconnection.
        cameraStream.getVideoTracks().forEach(track => {
            track.addEventListener("ended", () => {
                if (isRunning) {
                    stopVideo();

                    setStatus(
                        "Camera disconnected. Press Start Camera to reconnect."
                    );
                }
            });
        });

        animationFrame = requestAnimationFrame(processFrame);

    } catch (error) {
        console.error("Camera startup error:", error);

        const messages = {
            NotAllowedError:
                "Camera permission denied. Allow camera access in your browser.",

            NotFoundError:
                "No camera was found on this device.",

            NotReadableError:
                "Camera is already being used by another application.",

            OverconstrainedError:
                "The requested camera settings are not supported."
        };

        setStatus(
            messages[error.name] ||
            "Camera error: " + error.message
        );

        if (cameraStream) {
            cameraStream.getTracks().forEach(track => track.stop());
            cameraStream = null;
        }

        if (video) {
            video.srcObject = null;
        }

        isRunning = false;
        isPaused = false;

        if (startButton) {
            startButton.disabled = false;
        }

        if (pauseButton) {
            pauseButton.disabled = true;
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
        pauseButton.textContent = "Pause";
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
        if (animationFrame !== null) {
            cancelAnimationFrame(animationFrame);
            animationFrame = null;
        }

        if (pauseButton) {
            pauseButton.textContent = "Resume";
        }

        smoothedRPM = 0;

        resetTrackingHistory();
        updateDisplay();

        setStatus("Paused.");

    } else {
        if (pauseButton) {
            pauseButton.textContent = "Pause";
        }

        resetTrackingHistory();

        setStatus("Camera running — finding marker...");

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
        // Draw camera preview.
        ctx.drawImage(
            video,
            0,
            0,
            canvas.width,
            canvas.height
        );

        // Resize frame for detection.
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

        const selectedColour =
            colourSelect?.value || "red";

        const marker = findMarker(
            imageData,
            selectedColour
        );

        const now = performance.now() / 1000;

        let acceptedMarker = false;

        if (marker) {
            let accepted = true;

            // Reject unusually large jumps.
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

                // Draw detection circle.
                const displayX =
                    marker.x * canvas.width / DETECT_WIDTH;

                const displayY =
                    marker.y * canvas.height / DETECT_HEIGHT;

                ctx.beginPath();

                ctx.arc(
                    displayX,
                    displayY,
                    10,
                    0,
                    Math.PI * 2
                );

                ctx.strokeStyle = "#00ff66";
                ctx.lineWidth = 3;

                ctx.stroke();

                setStatus(
                    selectedColour.toUpperCase() +
                    " marker detected."
                );
            }
        }

        // Keep only recent points.
        positionHistory = positionHistory.filter(
            p => now - p.time <= HISTORY_WINDOW
        );

        calculateSpeed(now, acceptedMarker);

        if (!acceptedMarker) {
            setStatus(
                "Searching for " +
                selectedColour +
                " marker..."
            );
        }

        frameErrorCount = 0;

    } catch (error) {
        console.error("Frame processing error:", error);

        smoothedRPM = 0;

        resetTrackingHistory();
        updateDisplay();

        frameErrorCount++;

        if (frameErrorCount >= 5) {
            setStatus(
                "Camera processing problem. Try restarting."
            );
        } else {
            setStatus("Recovering camera...");
        }
    }

    animationFrame = requestAnimationFrame(processFrame);
}

// ============================================
// WHEEL SIZE CHANGE
// ============================================

if (wheelSizeSelect) {
    wheelSizeSelect.addEventListener("change", () => {
        resetTrackingHistory();

        smoothedRPM = 0;

        updateDisplay();
    });
}

// ============================================
// MARKER COLOUR CHANGE
// ============================================

if (colourSelect) {
    colourSelect.addEventListener("change", () => {
        resetTrackingHistory();

        smoothedRPM = 0;

        updateDisplay();

        setStatus(
            "Colour changed — searching for " +
            colourSelect.value +
            " marker..."
        );
    });
}

// ============================================
// BUTTON EVENTS
// ============================================

if (startButton) {
    startButton.addEventListener("click", startVideo);
} else {
    console.error("START CAMERA button was not found.");
}

if (pauseButton) {
    pauseButton.addEventListener("click", togglePause);
    pauseButton.disabled = true;
} else {
    console.error("PAUSE button was not found.");
}

// ============================================
// INITIAL DISPLAY
// ============================================

updateDisplay();

setStatus("Ready. Press START CAMERA to begin.");
