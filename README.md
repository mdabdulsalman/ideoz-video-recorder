# Ideoz

Record your screen with your camera in the corner. The link is ready the moment you stop.

## Start it

Double-click **`Start Ideoz.cmd`**. The first start takes a little longer because it builds the website. Then http://localhost:4000 opens in your browser. Keep the black window open while you use Ideoz; closing it stops Ideoz.

Or from a terminal in this folder:

```
npm start
```

You need:

- **Chrome or Edge** for recording. Watching works in other browsers too.
- **Node.js 24 or newer**: https://nodejs.org
- **FFmpeg**: `winget install Gyan.FFmpeg`

The first person to open Ideoz creates the admin account. Everyone after that needs an invite link (Settings, Team).

## Your first recording

1. Press **New video**. Allow the camera and microphone when the browser asks.
2. Choose **Screen + camera**, **Screen** or **Camera**.
3. Press **Start recording** and pick a screen, window or tab. After 3, 2, 1 you are recording.
4. Switch to whatever you want to show. A small window with the controls stays on top of your other apps.
5. Press the red stop button. The video page opens and the link is on your clipboard.

| While recording | Shortcut |
|---|---|
| Start or stop | Alt+Shift+L |
| Pause or resume | Alt+Shift+S |
| Start over | Alt+Shift+R |
| Cancel | Alt+Shift+C |

Shortcuts work while an Ideoz window is in front. A website cannot listen for keys pressed in other apps.

Drag the camera bubble to any corner. Double-click it to fill the screen.

## Good to know

- **Links open only on this computer** until you put Ideoz on a server (below).
- **Do not close the recorder tab** while recording. If it does close, the part recorded so far is saved.
- **If the floating controls are in the way**, turn them off in the recorder's settings. When you share the whole screen, they are recorded too.
- **Transcripts are off** until you turn them on in Settings, Transcripts. That downloads a speech model once (about 148 MB). After that everything runs on this computer.

## Your files

Everything is in the `data` folder: the database (`ideoz.db`) and the videos. To back up, stop Ideoz and copy that folder.

Forgot your password? Run `npm run reset-password -- you@example.com`.

## Let other people open your links

Run Ideoz on a computer that is always on and can be reached from the internet, behind an https address. Browsers only allow screen recording on https or on `localhost`.

| Setting | Meaning | Normal value |
|---|---|---|
| `PUBLIC_URL` | The https address people use, such as `https://video.example.com` | none |
| `HOST` | `0.0.0.0` accepts connections from other computers | `127.0.0.1` |
| `PORT` | | `4000` |
| `DATA_DIR` | Where videos are kept | `./data` |

Point a web server that handles https (Caddy, for example) at the port. Set `PUBLIC_URL`, or sign-in cookies will not be marked as secure. This setup has not been tried yet.

## For developers

| Command | What it does |
|---|---|
| `npm run dev` | Live-reloading website at http://localhost:5173 |
| `npm run typecheck` | Checks the types |
| `npm test` | Unit and server tests |
| `npm run test:record` | Every recording flow in Chrome, with a simulated screen |
| `npm run test:app` | Video page, sharing, editor and library in Chrome |
| `npm run test:capture` | Real tab, window and full-screen capture. Opens windows on your screen |

Run the recording tests with nothing else heavy running; they measure this computer's speed. `docs/SPEC.md` lists every Loom touchpoint, what Ideoz does, and why each part of the stack was chosen.
