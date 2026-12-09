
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
const ctx = canvas ? canvas.getContext("2d", { willReadFrequently: true }) : null;

const mphDisplay = document.getElementById("mph");
const kmhDisplay = document.getElementById("kmh");
const rpmDisplay = document.getElementById("rpm");
const rotationsDisplay = document.getElementById("rotations");

const wheelImage = document.getElementById("wheelImage");

const startButton = document.getElementById("startButton");
const pauseButton = document.getElementById("pauseButton");

const cameraStatus = document.getElementById("cameraStatus");

const wheelSizeSelect = document.getElementById("wheelSize");
const markerColorSelect = document.getElementById("markerColor");
const circumferenceDisplay = document.getElementById("circumference");

// ============================================
// REQUIRED ELEMENT CHECK
// ============================================

const requiredElements = [
    video,
    canvas,
    mphDisplay,
    kmhDisplay,
    rpmDisplay,
    rotationsDisplay,
    startButton,
    pauseButton,
    cameraStatus,
    wheelSizeSelect,
    markerColorSelect,
    circumferenceDisplay
];

const missingElements = requiredElements
    .map((element, index) => element ? null : index)
    .filter(index => index !== null);

if (missingElements.length > 0) {
    console.error("VELOCITY: Some required HTML elements are missing.");
}

// ============================================
// STATE
// ============================================

let stream = null;
let animationFrame = null;
let isRunning = false;

let wheelCircumference = 2.07;
let selectedMarkerColor = "red";

let currentRPM = 0;
let smoothedRPM = 0;
let currentSpeedMPS = 0;

let totalRotations = 0;

let lastAngle = null;
let lastRotationTime = null;
let lastFrameTime = 0;

let angleHistory = [];
let rpmHistory = [];

let lastMarker = null;
let markerFound = false;

let wheelRotationDegrees = 0;

let lastStatusUpdate = 0;

// ============================================
// INITIALIZATION
// ============================================

function initialize() {
    canvas.width = DETECT_WIDTH;
    canvas.height = DETECT_HEIGHT;

    wheelSizeSelect.addEventListener("change", updateWheelSize);
    markerColorSelect.addEventListener("change", updateMarkerColor);

    startButton.addEventListener("click", startVideo);
    pauseButton.addEventListener("click", pauseVideo);

    updateWheelSize();
    updateMarkerColor();

    pauseButton.disabled = true;

    updateStatus("Ready. Press Start Tracking.");

    console.log("VELOCITY initialized.");
}

// ============================================
// STATUS
// ============================================

function updateStatus(message) {
    cameraStatus.textContent = message;
}

// ============================================
// WHEEL SIZE
// ============================================

function updateWheelSize() {
    const size = Number(wheelSizeSelect.value);

    const wheelSizes = {
        20: 1.59,
        24: 1.91,
        26: 2.07,
        27.5: 2.19,
        29: 2.31
    };

    wheelCircumference = wheelSizes[size] || 2.07;

    circumferenceDisplay.textContent =
        wheelCircumference.toFixed(2) + " m";

    calculateSpeed();
}

// ============================================
// MARKER COLOR
// ============================================

function updateMarkerColor() {
    selectedMarkerColor = markerColorSelect.value;

    console.log("Marker color:", selectedMarkerColor);
}

// ============================================
// CAMERA START
// ============================================

async function startVideo() {
    if (isRunning) return;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        updateStatus("Camera unavailable. Open VELOCITY using HTTPS.");
        return;
    }

    try {
        updateStatus("Requesting camera permission...");

        stream = await navigator.mediaDevices.getUserMedia({
            video: {
                facingMode: "environment",
                width: { ideal: 640 },
                height: { ideal: 480 }
            },
            audio: false
        });

        video.srcObject = stream;

        await new Promise((resolve, reject) => {
            video.onloadedmetadata = resolve;
            video.onerror = reject;
        });

        await video.play();

        isRunning = true;

        startButton.disabled = true;
        pauseButton.disabled = false;

        lastFrameTime = performance.now();

        updateStatus("Camera active. Looking for marker...");

        processFrame();

    } catch (error) {
        console.error("Camera error:", error);

        updateStatus(
            "Camera error: " + (error.message || "Permission denied")
        );

        stopCameraStream();
    }
}

// ============================================
// CAMERA STOP
// ============================================

function stopCameraStream() {
    if (stream) {
        stream.getTracks().forEach(track => track.stop());
        stream = null;
    }

    video.srcObject = null;
}

// ============================================
// PAUSE
// ============================================

function pauseVideo() {
    isRunning = false;

    if (animationFrame) {
        cancelAnimationFrame(animationFrame);
        animationFrame = null;
    }

    stopCameraStream();

    currentRPM = 0;
    smoothedRPM = 0;
    currentSpeedMPS = 0;

    lastAngle = null;
    lastRotationTime = null;

    startButton.disabled = false;
    pauseButton.disabled = true;

    updateDisplays();

    updateStatus("Tracking paused.");
}

// ============================================
// FRAME PROCESSING
// ============================================

function processFrame() {
    if (!isRunning) return;

    if (
        video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.videoWidth > 0
    ) {
        ctx.drawImage(video, 0, 0, DETECT_WIDTH, DETECT_HEIGHT);

        const imageData = ctx.getImageData(
            0,
            0,
            DETECT_WIDTH,
            DETECT_HEIGHT
        );

        const marker = findMarker(imageData);

        if (marker) {
            markerFound = true;
            lastMarker = marker;

            calculateRotation(marker);

            const now = performance.now();

            if (now - lastStatusUpdate > 1000) {
                updateStatus("Marker detected. Tracking speed...");
                lastStatusUpdate = now;
            }

        } else {
            markerFound = false;
        }

        calculateSpeed();
        updateDisplays();

    }

    animationFrame = requestAnimationFrame(processFrame);
}

// ============================================
// COLOR DETECTION
// ============================================

function findMarker(imageData) {
    const data = imageData.data;

    let totalX = 0;
    let totalY = 0;
    let count = 0;

    for (let y = 0; y < DETECT_HEIGHT; y += 2) {
        for (let x = 0; x < DETECT_WIDTH; x += 2) {
            const index = (y * DETECT_WIDTH + x) * 4;

            const r = data[index];
            const g = data[index + 1];
            const b = data[index + 2];

            if (isSelectedColor(r, g, b)) {
                totalX += x;
                totalY += y;
                count++;
            }
        }
    }

    if (
        count < MIN_MARKER_PIXELS ||
        count > MAX_MARKER_PIXELS
    ) {
        return null;
    }

    return {
        x: totalX / count,
        y: totalY / count,
        count
    };
}

// ============================================
// COLOR RULES
// ============================================

function isSelectedColor(r, g, b) {
    switch (selectedMarkerColor) {
        case "red":
            return (
                r > 130 &&
                r > g * 1.4 &&
                r > b * 1.4
            );

        case "green":
            return (
                g > 100 &&
                g > r * 1.3 &&
                g > b * 1.2
            );

        case "blue":
            return (
                b > 110 &&
                b > r * 1.3 &&
                b > g * 1.2
            );

        case "yellow":
            return (
                r > 140 &&
                g > 120 &&
                b < 100 &&
                r > b * 1.5
            );

        default:
            return false;
    }
}

// ============================================
// ROTATION CALCULATION
// ============================================

function calculateRotation(marker) {
    const centerX = DETECT_WIDTH / 2;
    const centerY = DETECT_HEIGHT / 2;

    const dx = marker.x - centerX;
    const dy = marker.y - centerY;

    const angle = Math.atan2(dy, dx);
    const now = performance.now() / 1000;

    if (lastAngle === null) {
        lastAngle = angle;
        lastRotationTime = now;
        return;
    }

    let difference = angle - lastAngle;

    if (difference > Math.PI) {
        difference -= Math.PI * 2;
    }

    if (difference < -Math.PI) {
        difference += Math.PI * 2;
    }

    const timeDifference = now - lastRotationTime;

    if (
        timeDifference > 0 &&
        timeDifference <= ROTATION_MAX_GAP
    ) {
        const rotations = Math.abs(difference) / (Math.PI * 2);

        totalRotations += rotations;

        const instantaneousRPM =
            (rotations / timeDifference) * 60;

        if (
            instantaneousRPM >= MIN_RPM &&
            instantaneousRPM <= MAX_RPM
        ) {
            currentRPM = instantaneousRPM;
            rpmHistory.push({
                time: now,
                rpm: instantaneousRPM
            });
        }
    }

    lastAngle = angle;
    lastRotationTime = now;

    cleanRPMHistory(now);
}

// ============================================
// RPM HISTORY
// ============================================

function cleanRPMHistory(now) {
    rpmHistory = rpmHistory.filter(
        item => now - item.time <= HISTORY_WINDOW
    );

    if (rpmHistory.length === 0) {
        currentRPM = 0;
        return;
    }

    const total = rpmHistory.reduce(
        (sum, item) => sum + item.rpm,
        0
    );

    currentRPM = total / rpmHistory.length;
}

// ============================================
// SPEED CALCULATION
// ============================================

function calculateSpeed() {
    const now = performance.now();

    const deltaTime = Math.max(
        0.001,
        (now - lastFrameTime) / 1000
    );

    lastFrameTime = now;

    if (!markerFound) {
        currentRPM = 0;
    }

    const targetRPM = Math.min(
        MAX_RPM,
        Math.max(0, currentRPM)
    );

    const maxChange = MAX_RPM_RISE_PER_SECOND * deltaTime;

    const limitedRPM = Math.min(
        smoothedRPM + maxChange,
        Math.max(smoothedRPM - maxChange, targetRPM)
    );

    smoothedRPM +=
        (limitedRPM - smoothedRPM) * SPEED_SMOOTHING;

    if (smoothedRPM < 0.1) {
        smoothedRPM = 0;
    }

    currentSpeedMPS =
        (smoothedRPM / 60) * wheelCircumference;
}

// ============================================
// UPDATE DISPLAYS
// ============================================

function updateDisplays() {
    const speedMPH = currentSpeedMPS * 2.23694;
    const speedKMH = currentSpeedMPS * 3.6;

    mphDisplay.textContent = speedMPH.toFixed(1);
    kmhDisplay.textContent = speedKMH.toFixed(1);

    rpmDisplay.textContent = Math.round(smoothedRPM);

    rotationsDisplay.textContent =
        totalRotations.toFixed(1);

    updateLiveWheel();
}

// ============================================
// LIVE WHEEL ANIMATION
// ============================================

function updateLiveWheel() {
    if (!wheelImage) return;

    if (isRunning && smoothedRPM > 0) {
        wheelRotationDegrees +=
            (smoothedRPM / 60) * 360 / 30;

        wheelImage.style.transform =
            `rotate(${wheelRotationDegrees}deg)`;

    } else {
        wheelImage.style.transform =
            `rotate(${wheelRotationDegrees}deg)`;
    }
}

// ============================================
// RESET
// ============================================

function resetTracking() {
    currentRPM = 0;
    smoothedRPM = 0;
    currentSpeedMPS = 0;

    totalRotations = 0;

    lastAngle = null;
    lastRotationTime = null;

    rpmHistory = [];
    angleHistory = [];

    wheelRotationDegrees = 0;

    if (wheelImage) {
        wheelImage.style.transform = "rotate(0deg)";
    }

    updateDisplays();
}

// ============================================
// STARTUP
// ============================================

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initialize);
} else {
    initialize();
}
