# ACC-0001 — recorded creation of the finance design (macOS Intel, 14 Dec 2026)

This folder holds a recording of the complete GUI build of the finance design, a third and separate run. `../design-finance/` (original) and `../design-finance-components/` (measured rerun) are unchanged.

Command:

```
VF_RECORD=<frames-dir> node scripts/desktop-finance-design-e2e.mjs docs/overview/evidence/acceptance/design-finance-recording
```

The run passed 6/6 build journeys and 1/1 restart-reopen-edit journey (darwin x64). Recording slows the app down, so the build took 361 s here, against 212 s without recording.

## Video

| File | What it is |
|---|---|
| `video/finance-design-creation.webm` | Real-speed recording, VP9, 1440 × 900, 369 s, 42.8 MB. It covers the blank document, the seven main components, the three screens, the restart, and the reopen-and-edit step. |
| `video/finance-design-creation-12x.gif` | **Accelerated 12×**, 720 × 450 at 6 fps, 30.7 s. Every frame is labelled with the speed and the real elapsed time. |

### How the video was made

1. `scripts/electron-cdp.mjs` captures frames from the app window with the DevTools screencast (`Page.startScreencast`). Each frame keeps its capture time.
2. `scripts/recording-encoder.cjs` replays the frames at those times onto a canvas and records it with Chromium's MediaRecorder, in a separate Electron process. No pauses were shortened.
3. `scripts/recording-gif.py` samples the same frames on an accelerated clock.

No third-party encoder was installed.

**Limitation:** MediaRecorder WebM files carry no duration in their header. Some players show no total length or cannot seek until the file has been played through once.

**Input visibility:** the run is driven by synthetic mouse and keyboard events, which have no visible cursor. Clicks show up as tool, selection and inspector changes.
