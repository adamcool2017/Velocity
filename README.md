# 🚴 VELOCITY

### Your Speed. Your Journey.



---

## 📖 Table of Contents

1. [About VELOCITY](#-about-velocity)
2. [Features](#-features)
3. [How It Works](#-how-it-works)
4. [Getting Started](#-getting-started)
5. [Using VELOCITY](#-using-velocity)
6. [Understanding the Measurements](#-understanding-the-measurements)
7. [Settings Explained](#-settings-explained)
8. [Camera Setup](#-camera-setup)
9. [Troubleshooting](#-troubleshooting)
10. [Privacy and Permissions](#-privacy-and-permissions)
11. [Safety Information](#-safety-information)
12. [Project Structure](#-project-structure)
13. [Future Development](#-future-development)
14. [Credits](#-credits)

---

## 🌟 About VELOCITY

**VELOCITY** is a bicycle speedometer project designed to estimate bicycle speed using camera-based wheel tracking.

Instead of relying on a traditional speed sensor, VELOCITY uses a camera to observe a coloured marker on a wheel. Its tracking system processes the camera image and uses detected wheel movement to estimate rotation speed.

The application displays important measurements in one interface:

- Speed in kilometres per hour.
- Speed in miles per hour.
- Wheel rotations per minute.
- Total detected wheel rotations.

VELOCITY aims to make bicycle speed tracking simple, accessible, and easy to understand.

---

## ✨ Features

### 📊 Live Performance Dashboard

VELOCITY displays four important measurements:

| Measurement | Description                          |
| ----------- | ------------------------------------ |
| KM/H        | Estimated kilometres per hour        |
| MPH         | Estimated miles per hour             |
| RPM         | Estimated wheel rotations per minute |
| Rotations   | Total detected wheel rotations       |

### 📷 Camera-Based Wheel Tracking

The camera provides the image used by the tracking system.

VELOCITY looks for the selected marker colour and uses changes in its detected position to estimate wheel movement.

### ⚙️ Customisable Settings

The application includes settings for:

- Wheel size.
- Marker colour.

Correct settings help the application calculate speed more accurately.

### 📱 Browser-Based Interface

VELOCITY is designed as a web application.

It can be opened through a compatible web browser without installing a traditional desktop application.

---

## 🧠 How It Works

VELOCITY uses a sequence of image-processing and calculation steps.

### Step 1 — Camera Access

The application requests access to the device camera.

The camera provides images of the wheel for tracking.

### Step 2 — Marker Detection

A coloured marker on the wheel gives the tracking system a visible reference point.

The application searches the camera image for the selected colour.

### Step 3 — Movement Detection

As the wheel rotates, the marker changes position.

The application uses these changes to estimate wheel rotation.

### Step 4 — RPM Calculation

The application estimates how many wheel rotations occur per minute.

This measurement is called RPM.

### Step 5 — Speed Calculation

The estimated rotation rate and wheel circumference are used to calculate speed.

### Step 6 — Dashboard Display

The calculated measurements are displayed in the VELOCITY dashboard.

**Important:** Camera tracking is an estimate. Accuracy depends on lighting, camera positioning, marker visibility, wheel settings, and tracking performance.

---

## 🚀 Getting Started

### Requirements

Before using VELOCITY, make sure you have:

- A compatible web browser.
- A device with a camera.
- An internet connection to open the hosted website.
- A visible coloured marker attached securely to the wheel.
- The correct wheel-size setting.

### Open VELOCITY

Visit the official project website:

[**Open VELOCITY**](https://adamcool2017.github.io/Velocity/)

The application runs through GitHub Pages.

### Browser Compatibility

VELOCITY requires a browser that supports the camera APIs used by the application.

Camera access normally requires a secure connection, such as HTTPS, and permission from the user.

---

## 🎮 Using VELOCITY

### 1. Open the Application

Open the VELOCITY website in your browser.

Wait for the application interface to load.

### 2. Choose Your Wheel Size

Find the Settings section.

Select the wheel size that matches your bicycle.

Using an incorrect wheel size can cause speed calculations to be inaccurate.

### 3. Choose Your Marker Colour

Select the colour that matches the marker on your wheel.

Choose a colour that is clearly visible against the wheel and background.

### 4. Allow Camera Access

Press the Start Tracking button.

Your browser may display a camera permission request.

Only allow camera access if you understand and agree with how the application uses it.

### 5. Check the Camera View

Make sure the marker is visible in the camera image.

Good lighting and a clear view help the tracking system.

### 6. Monitor the Dashboard

The dashboard displays the estimated speed, RPM, and total rotations.

Use the Pause button when you want to stop tracking temporarily.

---

## 📏 Understanding the Measurements

### KM/H — Kilometres per Hour

KM/H measures how many kilometres are travelled in one hour.

It is commonly used for speed measurements in many countries.

### MPH — Miles per Hour

MPH measures how many miles are travelled in one hour.

It is another common unit of speed.

### RPM — Rotations Per Minute

RPM measures how many complete wheel rotations occur in one minute.

For example, 60 RPM means 60 complete rotations per minute.

### Total Rotations

This measurement represents the total number of wheel rotations detected during tracking.

It can help you understand how much the wheel has rotated.

---

## ⚙️ Settings Explained

### Wheel Size

Wheel size affects the circumference used in speed calculations.

A larger wheel generally travels a greater distance during one complete rotation than a smaller wheel.

Choose the closest matching wheel-size option.

### Marker Colour

The marker colour tells the tracking system what colour to search for.

For better detection:

- Use a clearly visible marker.
- Avoid colours that closely match the background.
- Keep the marker securely attached.
- Avoid changing the marker colour while tracking.

---

## 📷 Camera Setup

Camera positioning is important for reliable tracking.

For the best possible tracking conditions:

1. Keep the camera view clear.
2. Make sure the marker can be seen.
3. Use consistent lighting.
4. Avoid objects blocking the marker.
5. Keep the camera stable during testing.

The camera should be positioned so that the tracking system can observe the marker throughout its rotation.

---

## 🛠️ Troubleshooting

### The Camera Does Not Start

Possible reasons:

- Camera permission was denied.
- Another application is using the camera.
- The browser does not support the required camera features.
- The website is not running in a secure context.

**Try this:**

1. Check your browser's camera permissions.
2. Close other applications using the camera.
3. Reload the website.
4. Try a compatible browser.

### The Marker Is Not Detected

Possible reasons:

- The marker is difficult to see.
- The selected colour does not match.
- Lighting is poor.
- The camera view is obstructed.

**Try this:**

1. Check the marker colour setting.
2. Improve the lighting.
3. Make the marker easier to distinguish.
4. Check that the marker is visible in the camera view.

### Speed Measurements Are Incorrect

Possible reasons:

- The selected wheel size is incorrect.
- Marker detection is inconsistent.
- The camera view is unstable.
- The tracking system misses rotations.

**Try this:**

1. Check your wheel-size setting.
2. Check marker visibility.
3. Improve camera stability.
4. Repeat a safe, controlled test.

### The Website Does Not Update

Try:

1. Reload the page.
2. Check your internet connection.
3. Perform a hard refresh.
4. Make sure the latest changes were committed to GitHub.

On Windows, a hard refresh is usually:

`Ctrl + Shift + R`

---

## 🔐 Privacy and Permissions

VELOCITY requires camera access for its wheel-tracking functionality.

Camera permission is controlled through the web browser.

The application's supplied JavaScript processes camera images for tracking. The source code should be reviewed to understand exactly how camera data is handled.

Before granting camera permission, users should:

- Check that they are visiting the official website.
- Review the application's source code.
- Understand the requested permission.
- Revoke camera access through browser settings whenever they wish.

Never share private information or passwords through the application.

---

## ⚠️ Safety Information

VELOCITY is an experimental speed-tracking project.

Its measurements should not be treated as certified speed readings.

For safe use:

- Test the application while the bicycle is stationary or in a controlled environment.
- Do not operate a phone or adjust the application while riding.
- Do not allow the camera or its mount to interfere with bicycle operation.
- Ask an adult to help with physical installation and testing.
- Never rely on VELOCITY as a replacement for proper safety equipment or safe riding practices.

---

## 📁 Project Structure

The project contains the following files:

| File          | Purpose                                           |
| ------------- | ------------------------------------------------- |
| `index.html`  | Main application structure                        |
| `style.css`   | Application appearance and layout                 |
| `app.js`      | Tracking, calculations, and application behaviour |
| `favicon.svg` | VELOCITY browser icon                             |
| `README.md`   | Project documentation                             |

### Technologies

- **HTML** — Application structure.
- **CSS** — Visual design and responsive layout.
- **JavaScript** — Camera interaction, image processing, tracking, and calculations.
- **GitHub Pages** — Website hosting.

---

## 🔮 Future Development

VELOCITY is a developing project.

Possible future improvements include:

- More accurate wheel tracking.
- Improved camera detection.
- Additional wheel-size options.
- More measurement displays.
- Improved mobile interface.
- Historical speed records.
- Performance improvements.
- Additional customisation options.

These are development ideas, not features currently guaranteed to be available.

---

## 👨‍💻 Credits

**Project:** VELOCITY
**Developer:** Adam Sayed Ali
**Technologies:** HTML, CSS, and JavaScript
**Hosting:** GitHub Pages
Age: Born 2017


Thank you for visiting VELOCITY!

---


