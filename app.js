import { FaceDetector, FilesetResolver }
  from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";

const video   = document.getElementById("video");
const canvas  = document.getElementById("canvas");
const ctx     = canvas.getContext("2d");
const startEl = document.getElementById("start");
const goBtn   = document.getElementById("go");
const errEl   = document.getElementById("err");
const spinner = document.getElementById("spinner");
const hud      = document.getElementById("hud");
const statusEl = document.getElementById("status");
const statusDot= document.getElementById("statusDot");
const birdsSlider = document.getElementById("birds");
const speedSlider = document.getElementById("speed");
const shotBtn     = document.getElementById("shot");
const flashEl     = document.getElementById("flash");
const countdownEl = document.getElementById("countdown");
const tValEl      = document.getElementById("tVal");
const tMinusBtn   = document.getElementById("tMinus");
const tPlusBtn    = document.getElementById("tPlus");

// Timer stepper: cycles through 0, 3, 5 seconds.
const TIMER_STEPS = [0, 3, 5];
let timerIdx = 1; // default 3s
function renderTimer() {
  const s = TIMER_STEPS[timerIdx];
  tValEl.textContent = s === 0 ? "Off" : s + "s";
  tMinusBtn.disabled = timerIdx === 0;
  tPlusBtn.disabled  = timerIdx === TIMER_STEPS.length - 1;
}
tMinusBtn.addEventListener("click", () => { if (timerIdx > 0) { timerIdx--; renderTimer(); } });
tPlusBtn .addEventListener("click", () => { if (timerIdx < TIMER_STEPS.length - 1) { timerIdx++; renderTimer(); } });
renderTimer();

let detector = null;
let lastVideoTime = -1;
let detections = [];          // latest raw detections
let tracked = [];             // smoothed head boxes
let running = false;

goBtn.addEventListener("click", start);

async function start() {
  errEl.textContent = "";
  goBtn.classList.add("hidden");
  spinner.style.display = "block";
  try {
    // 1. Camera
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    });
    video.srcObject = stream;
    await video.play();
    await new Promise(r => {
      if (video.videoWidth) return r();
      video.onloadedmetadata = () => r();
    });

    canvas.width  = video.videoWidth;
    canvas.height = video.videoHeight;

    // 2. Face detector (loads wasm + model, then runs locally)
    const fileset = await FilesetResolver.forVisionTasks(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
    );
    detector = await FaceDetector.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath:
          "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite",
        delegate: "GPU"
      },
      runningMode: "VIDEO",
      minDetectionConfidence: 0.7
    });

    startEl.classList.add("hidden");
    hud.classList.remove("hidden");
    running = true;
    requestAnimationFrame(loop);
  } catch (e) {
    console.error(e);
    spinner.style.display = "none";
    goBtn.classList.remove("hidden");
    errEl.textContent = describeError(e);
  }
}

function describeError(e) {
  if (e && e.name === "NotAllowedError") return "Camera permission was denied. Allow it and try again.";
  if (e && e.name === "NotFoundError")  return "No camera found on this device.";
  if (String(e).includes("fetch") || String(e).includes("network"))
    return "Couldn't load the face-detection model (needs internet on first run).";
  return "Something went wrong: " + (e && e.message ? e.message : e);
}

// ---------- Main loop ----------
function loop(nowMs) {
  if (!running) return;

  // Run detection when a new video frame is available
  if (video.currentTime !== lastVideoTime && detector) {
    lastVideoTime = video.currentTime;
    try {
      const res = detector.detectForVideo(video, nowMs);
      detections = res.detections || [];
    } catch (_) { /* transient */ }
    updateTracks();
    const n = tracked.filter(isConfirmed).length;
    statusEl.textContent =
      n === 0 ? "no faces yet, look at the camera"
      : n + (n === 1 ? " head" : " heads") + " dizzy";
    statusDot.classList.toggle("on", n > 0);
  }

  draw(nowMs / 1000);
  requestAnimationFrame(loop);
}

// Smooth head boxes across frames and match them to previous tracks so
// orbits don't jump when detections jitter.
function updateTracks() {
  const boxes = detections.map(d => {
    const b = d.boundingBox;
    return { x: b.originX, y: b.originY, w: b.width, h: b.height };
  });

  const used = new Array(tracked.length).fill(false);
  const next = [];
  for (const b of boxes) {
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    // find nearest existing track
    let best = -1, bestD = Infinity;
    for (let i = 0; i < tracked.length; i++) {
      if (used[i]) continue;
      const t = tracked[i];
      const d = Math.hypot(t.cx - cx, t.cy - cy);
      if (d < bestD && d < Math.max(b.w, t.w)) { bestD = d; best = i; }
    }
    if (best >= 0) {
      used[best] = true;
      const t = tracked[best];
      const a = 0.35; // smoothing
      t.cx = lerp(t.cx, cx, a); t.cy = lerp(t.cy, cy, a);
      t.w  = lerp(t.w, b.w, a); t.h  = lerp(t.h, b.h, a);
      t.miss = 0;
      t.hits = (t.hits || 0) + 1;
      next.push(t);
    } else {
      next.push({ cx, cy, w: b.w, h: b.h, miss: 0, hits: 1, phase: Math.random() * Math.PI * 2 });
    }
  }
  // keep tracks that momentarily lost detection for a few frames
  for (let i = 0; i < tracked.length; i++) {
    if (!used[i]) {
      tracked[i].miss = (tracked[i].miss || 0) + 1;
      if (tracked[i].miss < 8) next.push(tracked[i]);
    }
  }
  tracked = next;
}

const lerp = (a, b, t) => a + (b - a) * t;

// A track only earns birds after it's been detected for several
// consecutive frames, which filters out momentary false positives.
const CONFIRM_HITS = 5;
const isConfirmed = h => (h.hits || 0) >= CONFIRM_HITS && (h.miss || 0) < 8;

// ---------- Drawing ----------
function draw(t) {
  const W = canvas.width, H = canvas.height;

  // Mirror everything (selfie view). All coords stay in raw video space.
  ctx.save();
  ctx.setTransform(-1, 0, 0, 1, W, 0);

  ctx.drawImage(video, 0, 0, W, H);

  const nBirds = +birdsSlider.value;
  const speed  = +speedSlider.value;

  for (const head of tracked) {
    if (!isConfirmed(head)) continue;
    drawDizzyBirds(head, t, nBirds, speed);
  }

  ctx.restore();
}

function drawDizzyBirds(head, t, nBirds, speed) {
  const fw = head.w;
  // Orbit centered above the crown of the head.
  const cx = head.cx;
  const cy = head.cy - head.h * 0.75; // well above the crown
  const rx = fw * 0.92;               // horizontal orbit radius (wide)
  const ry = fw * 0.14;               // vertical (perspective) radius, flat oval
  const birdBase = fw * 0.30;         // distance-scaled bird size

  // gather birds with depth for painter's-order sorting
  const arr = [];
  for (let i = 0; i < nBirds; i++) {
    const ang = t * speed + head.phase + (i / nBirds) * Math.PI * 2;
    const s = Math.sin(ang), c = Math.cos(ang);
    const x = cx + rx * c;
    const bob = Math.sin(t * 6 + i) * fw * 0.02;
    const y = cy + ry * s + bob;
    const depth = s;                            // -1 back, +1 front
    const zScale = 0.62 + (depth + 1) * 0.29;   // 0.62 back, 1.2 front
    // Horizontal velocity sign decides which way the bird faces.
    // Artwork faces left, so mirror (dir = -1) when moving right.
    const vx = -rx * s;                 // d/dt of cos
    arr.push({ x, y, size: birdBase * zScale, depth, dir: -(Math.sign(vx) || 1), flap: t * 14 + i * 1.7 });
  }
  arr.sort((a, b) => a.depth - b.depth); // back first

  const alphaOf = b => 0.55 + (b.depth + 1) * 0.225; // dimmer at back

  // 1. birds behind the head (depth < 0)
  for (const b of arr) {
    if (b.depth >= 0) continue;
    drawBird(b.x, b.y, b.size, b.dir, b.flap, alphaOf(b));
  }

  // 2. Re-stamp the head's own pixels over them to get occlusion.
  //    Same video, same coords: invisible except where a back bird was.
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(head.cx, head.cy - head.h * 0.10, head.w * 0.62, head.h * 0.80, 0, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  ctx.restore();

  // 3. birds in front of the head (depth >= 0)
  for (const b of arr) {
    if (b.depth < 0) continue;
    drawBird(b.x, b.y, b.size, b.dir, b.flap, alphaOf(b));
  }
}

// A little cartoon blue bird, wings flapping.
function drawBird(x, y, size, dir, flapPhase, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(dir * size / 100, size / 100); // draw in a ~100px design space
  ctx.globalAlpha = alpha;

  const flap = Math.sin(flapPhase);        // -1 to 1
  const wingUp = 46 + flap * 34;           // wing tip height

  // ---- back wing ----
  ctx.fillStyle = "#2f7fd6";
  ctx.beginPath();
  ctx.moveTo(-6, -4);
  ctx.quadraticCurveTo(-34, -wingUp * 0.8, -6, -14);
  ctx.quadraticCurveTo(2, -8, -6, -4);
  ctx.fill();

  // ---- tail ----
  ctx.fillStyle = "#3f95e8";
  ctx.beginPath();
  ctx.moveTo(20, 2);
  ctx.lineTo(46, -8);
  ctx.lineTo(44, 4);
  ctx.lineTo(46, 14);
  ctx.closePath();
  ctx.fill();

  // ---- body ----
  const grad = ctx.createLinearGradient(0, -20, 0, 22);
  grad.addColorStop(0, "#6fc0ff");
  grad.addColorStop(1, "#2f7fd6");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.ellipse(0, 0, 22, 18, 0, 0, Math.PI * 2);
  ctx.fill();

  // ---- belly ----
  ctx.fillStyle = "rgba(255,255,255,.55)";
  ctx.beginPath();
  ctx.ellipse(2, 6, 14, 11, 0, 0, Math.PI * 2);
  ctx.fill();

  // ---- head ----
  ctx.fillStyle = "#63b6ff";
  ctx.beginPath();
  ctx.arc(-16, -10, 13, 0, Math.PI * 2);
  ctx.fill();

  // ---- beak ----
  ctx.fillStyle = "#ffb43a";
  ctx.beginPath();
  ctx.moveTo(-27, -10);
  ctx.lineTo(-40, -7);
  ctx.lineTo(-27, -3);
  ctx.closePath();
  ctx.fill();

  // ---- eye (dizzy spiral) ----
  ctx.fillStyle = "#fff";
  ctx.beginPath(); ctx.arc(-19, -13, 5, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#122"; ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(-19, -13, 3.2, flapPhase, flapPhase + Math.PI * 3.2); // little swirl
  ctx.stroke();

  // ---- front wing (flapping) ----
  ctx.globalAlpha = alpha;
  ctx.fillStyle = "#4aa0ee";
  ctx.beginPath();
  ctx.moveTo(2, -2);
  ctx.quadraticCurveTo(10, -wingUp, 30, -wingUp * 0.5);
  ctx.quadraticCurveTo(16, -2, 2, -2);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(20,60,110,.5)"; ctx.lineWidth = 1.5; ctx.stroke();

  ctx.restore();
}

// ---------- Capture ----------
let counting = false;

function requestCapture() {
  if (!running || counting) return;
  const secs = TIMER_STEPS[timerIdx];
  if (secs <= 0) { snapshot(); return; }

  counting = true;
  shotBtn.disabled = true;
  let n = secs;
  const tick = () => {
    countdownEl.innerHTML = "";
    const span = document.createElement("span");
    span.textContent = n;
    countdownEl.appendChild(span);
    n--;
    if (n >= 0) {
      setTimeout(tick, 1000);
    } else {
      setTimeout(() => {
        countdownEl.innerHTML = "";
        counting = false;
        shotBtn.disabled = false;
        snapshot();
      }, 1000);
    }
  };
  tick();
}

function snapshot() {
  if (!running) return;
  // Grab the current composited frame (video plus birds, already drawn).
  canvas.toBlob(blob => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    a.href = url;
    a.download = `dizzy-birds-${ts}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, "image/png");

  // Shutter flash feedback
  flashEl.classList.remove("fire");
  void flashEl.offsetWidth; // restart animation
  flashEl.classList.add("fire");
}

shotBtn.addEventListener("click", requestCapture);
window.addEventListener("keydown", e => {
  if (e.code === "Space" && running) { e.preventDefault(); requestCapture(); }
});

// Handle tab visibility so the loop resumes cleanly
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && running) { lastVideoTime = -1; }
});
