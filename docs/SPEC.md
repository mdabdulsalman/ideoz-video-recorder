# Ideoz: what Loom does, and what we built

Researched 25 December 2026 from Loom's own help pages, its product pages and a live share page (sources at the end).

## 1. Who uses Loom and why

| Use case | What they record | What matters most |
|---|---|---|
| Explain something once instead of a meeting | Screen + face | Link ready the second they stop |
| Bug report / design feedback | One window or tab | Drawing, comments pinned to a moment |
| Product demo / sales pitch | Tab or full screen | Clean take, call-to-action button, who watched |
| Training / how-to | Full screen | Trim mistakes, transcript, chapters, folders |
| Personal update | Camera only, or a canvas backdrop | Looks good, speaker notes |

Everything in Loom serves one loop: **click → record → stop → the link is already there → someone reacts.**

## 2. The core flow

```
Library ──"New video"──▶ Recorder panel
                             │  pick mode, camera, mic (all remembered from last time)
                             ▼
                       Start recording ──▶ browser asks: which screen / window / tab?
                             │                     └─ cancelled → back to the panel, nothing lost
                             ▼
                          3 · 2 · 1
                             ▼
      ┌──────────────── RECORDING ─────────────────┐
      │ stop · timer · pause · rewind · restart ·  │  uploads while you talk
      │ delete · mic · camera · draw · blur · 🎉   │
      └─────────────────────┬──────────────────────┘
                            ▼ stop (button, shortcut, or the browser's "Stop sharing")
                      Video page opens, link copied
                            │
        ┌──────────┬────────┼───────────┬───────────┐
        ▼          ▼        ▼           ▼           ▼
      Share      Edit   Transcript   Settings    Insights
                            │
                            ▼
              Viewer opens link → watches → reacts / comments / clicks the CTA
                            │
                            ▼
                  Creator gets a notification
```

## 3. Wireframes

Recorder (before recording)

```
┌───────────────────────────────────────────────┬──────────────────┐
│                                               │  ◱ Ideoz     ⋯   │
│                                               │ [Screen+Cam|Scr|Cam]
│            preview of the final video         │  ▭ Full screen ▾ │
│                                               │  ◉ Camera    On  │
│                                               │  ♪ Mic ▂▄▂   On  │
│   ╭───╮                                       │  [Start recording]
│   │ ☺ │  ← drag anywhere, snaps to corners    │ ──────────────── │
│   ╰───╯    hover: S M L, shape, off           │ Effects Notes Canvas
└───────────────────────────────────────────────┴──────────────────┘
```

Floating controls (always on top of every app)

```
┌──────────────────────┐
│  your camera         │   shown when recording a tab or window
├──────────────────────┤
│ ■ 0:42  ❚❚  ⟲  🗑   │
│ mic cam  corner ◰◳◱◲ │
│ speaker notes…       │
└──────────────────────┘
```

Video page

```
┌ title · owner · date · views ───── Copy link · Share · Edit · ⋯ ┐
│ ┌───────────────────────────────────┐ │ Activity Transcript    │
│ │            player                 │ │ Insights  Settings     │
│ │  ▶ ──●──💬──😂──────  1.2× CC ⛶   │ │                        │
│ └───────────────────────────────────┘ │  comments, each with a │
│   😂 😍 😮 🙌 👍 👎   💬 Comment       │  clickable timestamp   │
│   description · chapters · tags       │                        │
└───────────────────────────────────────┴────────────────────────┘
```

## 4. Touchpoints: Loom's behaviour and ours

| # | Touchpoint | Loom | Ideoz |
|---|---|---|---|
| **Set up** |
| 1 | Capture mode | Screen+camera, screen only, camera only | Same |
| 2 | Source | Full screen, window, current tab | Same, through the browser's own picker |
| 3 | Camera / mic rows | Device name with an On/Off pill; mic row fills with live level | Same |
| 4 | Settings remembered | Last choices are the default | Same |
| 5 | Settings menu | Countdown, auto lighting, flip camera, recording time, controls | Same, plus quality, noise filter, computer audio |
| 6 | Effects / canvas / notes | Filters and backgrounds, backdrop slides, teleprompter | Filters, backdrop with text, teleprompter |
| **While recording** |
| 7 | Camera bubble | 3 sizes, 4 shapes, drag, snaps to edges, double-click fills the screen | Same |
| 8 | Bubble across apps | Desktop app only | The bubble is drawn into the video itself, so it is in every recording whatever app you switch to |
| 9 | Controls | Stop, time, pause, restart, delete, draw, confetti | Same, in the tab and in a floating always-on-top window |
| 10 | Live Rewind | Preview, trim the end, resume; trimmed part stays recoverable | Same |
| 11 | Draw | Pen strokes fade after 5 s | Same, drawn on the live preview |
| 12 | Blur | Hide sensitive areas | Drag boxes over the preview |
| 13 | Shortcuts | Alt+Shift+S pause, +C cancel, +R restart | Same (while an Ideoz window has focus) |
| **Right after** |
| 14 | Instant link | Uploads while recording; page opens, link copied | Same |
| 15 | Crash safety | Partial upload recoverable | Same: an interrupted recording is finished by the server |
| **Video page** |
| 16 | Player | Speeds 0.8–2.5×, captions, theatre, full screen, J/K/L keys | Same, plus hover thumbnails |
| 17 | Reactions and comments | Pinned to the timeline | Same, with replies |
| 18 | Transcript | Copy, correct, download .srt, search, click to jump | Same |
| 19 | Share | Privacy levels, password, start at a time, embed, email, social | Same |
| 20 | Video settings | Turn comments, reactions, downloads, transcript, view count on/off; default speed; ask for email | Same, with defaults for new videos |
| 21 | Call to action | Button over the video, throughout or at the end | Same |
| 22 | Insights | Who watched, how far, engagement | Views, unique viewers, completion, retention graph |
| **Editing** |
| 23 | Trim | Waveform, handles, split, delete section, undo, zoom | Same |
| 24 | Edit by transcript | Select text, trim | Same, line by line |
| 25 | Stitch | Insert another video at start / end / playhead, reorder | Same |
| 26 | Remove silences | Automatic | Same |
| 27 | Revert to original | Always possible | Same; the original is never touched |
| **Library** |
| 28 | Home | Cards, animated preview on hover, folders, search incl. transcript, sort | Same |
| 29 | Card menu | Copy link, share, rename, move, duplicate, download, archive | Same, plus multi-select |
| 30 | Delete | Archive first, then delete for good | Same |
| 31 | Watch later, history, notifications | Yes | Yes |
| 32 | Team | Workspace members, invite link | Yes |

### Left out on purpose

- **Spaces, tag following, profiles, playlists, Slack/Jira/Salesforce integrations, SSO**: built for companies with hundreds of people.
- **Highlighting mouse clicks, and drawing on top of other apps**: a website cannot see your mouse or draw outside its own window. Loom also limits these to its desktop app.
- **AI titles, summaries and chapters**: need a paid AI service.

## 5. Tech stack, and why

| Part | Choice | Why |
|---|---|---|
| Interface | React + TypeScript + Vite | Standard, quick to change |
| Screen and camera | Browser Screen Capture API | No install |
| Combining both | A canvas on the recorder page, drawn 30 times a second by a worker's timer | Browsers slow the timers of hidden tabs; a worker's timer keeps going while you are in another app. The canvas has to be visible on the page, or Chrome captures only a few frames a second, so it doubles as the preview |
| Recording | The browser's own encoders (WebCodecs: H.264 and Opus) and a small Matroska writer | Sends 1-second pieces while you record and becomes an MP4 without re-encoding. MediaRecorder was tried first: its H.264 encoder can lose the first seconds, and its clock runs late. It remains the fallback for other browsers |
| Floating controls | Document Picture-in-Picture | The only way a website can stay on top of other apps |
| Server | Node + Express | One small process |
| Database | SQLite, built into Node | One file, nothing to install |
| Video processing | FFmpeg | MP4, thumbnails, previews, waveforms, edits |
| Transcripts | Whisper, inside FFmpeg | Runs on your computer; audio never leaves it |

Recording is built for Chrome or Edge. Other browsers use a fallback that has not been tested.

Measured on the development computer (Core i5-11400H, integrated graphics, Chrome 159) with the recorder minimised or behind another tab: 20 to 31 pictures a second for a tab, a window and the whole 1080p screen, and a saved length within 0.1 s of the clock. A full-screen animation running as fast as the display allows drops that to roughly 10 to 20.

The Rewind preview is a file that is still being written, so it gets its length and an index added when Rewind opens. Without the length, Chrome jumps only to key pictures (one every two seconds) and the preview is wrong or black.

## 6. Sources

- [Get started with the Chrome extension](https://support.atlassian.com/loom/docs/get-started-with-the-loom-chrome-extension/)
- [Recording settings](https://support.atlassian.com/loom/docs/configure-your-recording-settings-chrome-extension/)
- [Capture modes](https://support.atlassian.com/loom/docs/use-looms-different-capture-modes/)
- [Keyboard shortcuts](https://support.atlassian.com/loom/docs/use-looms-keyboard-shortcuts/)
- [Live Rewind](https://support.atlassian.com/loom/docs/trim-your-video-while-recording/)
- [Camera bubble visibility](https://support.atlassian.com/loom/docs/make-your-camera-bubble-visible-in-loom-recordings/)
- [Editing](https://support.atlassian.com/loom/docs/edit-your-loom-video/)
- [Video settings](https://support.atlassian.com/loom/docs/edit-your-video-settings-disable-comments-emoji-reactions-downloads-and-more/)
- [Library](https://support.atlassian.com/loom/docs/navigate-your-library/) and [folders](https://support.atlassian.com/loom/docs/organize-your-library-folders/)
- [Sharing](https://support.atlassian.com/loom/docs/share-your-recording/), [privacy](https://support.atlassian.com/loom/docs/use-looms-privacy-settings/), [embedding](https://support.atlassian.com/loom/docs/embed-your-video-into-a-webpage/), [identifying viewers](https://support.atlassian.com/loom/docs/identify-your-viewers/)
- [Watching and reacting](https://community.atlassian.com/learning/lesson/watch-and-interact-with-loom-videos)
- [Desktop app redesign](https://www.atlassian.com/blog/loom/redesigned-desktop-app-record-loom) (recorder panel and control bar images)
