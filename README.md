# Dizzy Birds

A web recreation of the Apple Photo Booth "dizzy birds" effect. Cartoon blue birds circle the head of everyone in view, like the classic cartoon shorthand for being dazed.

I tried this effect on a MacBook at the Apple Store with my daughter and she absolutely loved it, so I recreated it for the web so it works on any device.

## What it does

- Detects **multiple faces** in real time, fully in the browser, using MediaPipe BlazeFace.
- Draws a flock of animated blue birds orbiting each person's head, with flapping wings and dizzy swirl eyes.
- **Scales the birds by distance.** Bird size and orbit radius follow each face's size, so leaning closer to the camera makes the birds bigger.
- **Occludes birds behind the head.** Birds on the far side of the orbit pass behind the head instead of sliding over the face.
- Mirrored selfie view, like Photo Booth.
- Capture a photo with an optional countdown timer and download it as a PNG.

Nothing is uploaded. The video never leaves your machine.

## Running it

The webcam API needs a secure context, so open it over `localhost` rather than `file://`:

```bash
cd dizzy-birds
python3 -m http.server 8770
```

Then visit http://localhost:8770 and allow camera access.

The first run downloads the face detection model and wasm runtime from a CDN, so it needs internet once. After that they are cached.

## Controls

| Control | What it does |
|---|---|
| Bird slider | Number of birds per head, 2 to 10 |
| Speed slider | Orbit speed |
| Timer stepper | Countdown before capture: Off, 3s, or 5s |
| Capture button | Takes the photo and downloads a PNG. Spacebar also works |

## How it works

There is no build step. The app is plain static files:

```
index.html      markup
styles.css      styling
app/app.js      detection, tracking, bird rendering, capture
```

Each frame the webcam image is drawn to a canvas, then MediaPipe returns a bounding box per face. Boxes are smoothed and matched across frames so orbits stay stable, and a face must be detected for several consecutive frames before it earns birds, which filters out false positives.

Birds are positioned on a flattened ellipse above each head. The sine of the orbit angle acts as a depth value, controlling bird scale, opacity, and draw order. To make birds pass behind the head, the back half is drawn first, then the head's own pixels are re-stamped from the video clipped to a head shaped ellipse, then the front half is drawn on top. Re-stamping identical pixels is invisible everywhere except where a back bird was, which produces the occlusion.

## License

MIT
