# Video Learning Tracker

A Vite + React + JavaScript project migrated from the supplied Video Learning Tracker v25 HTML file.

## Requirements

- Node.js 18 or newer
- A modern Chromium-based browser is recommended for local folder access (File System Access API)

## Study activity

The compact monthly heat map opens a yearly activity calendar. Select a day to compare study time across loaded course folders. Today's combined study time appears beside the month strip. The calendar reads the existing `dailyWatch` history in each course's `.video-learning-progress.json`; folders without current read access are identified as unavailable.

## Setup

```bash
npm install
npm run dev
```

Open the local URL printed by Vite. For a production build:

```bash
npm run build
npm run preview
```

## Project layout

- `src/App.jsx` — React application composition
- `src/components/` — separate header, course controls, playlist/player workspace, empty state, and toast UI regions
- `src/styles/global.css` — application styling and design tokens
- `src/legacy/initializeLegacyApp.js` — existing tracker behavior, initialized after React mounts

## Migration note

This is a compatibility-first React migration. The original v25 tracker relies heavily on direct DOM references and event listeners. Its existing application engine is therefore retained in `src/legacy/initializeLegacyApp.js` and loaded only after React mounts the corresponding DOM nodes. The visible UI regions and CSS are separated into files/components, while preserving the original element IDs and nested player markup.

This approach is intentional: it protects existing local folder access, playback, IndexedDB folder handles, preferences, autosaving, and `.video-learning-progress.json` compatibility. The legacy engine can be migrated feature-by-feature into idiomatic React hooks and state in a later pass. Do not delete or rename the legacy DOM IDs until that migration is complete.

The project does not bundle course videos or personal progress data.
