// Existing application engine retained during the UI migration.
// It runs after React mounts the DOM nodes whose IDs it manages.
(() => {
        "use strict";

        /* ================= Constants ================= */
        const VIDEO_EXTS = [
          "mp4",
          "mkv",
          "webm",
          "avi",
          "mov",
          "m4v",
          "ogv",
          "ogg",
          "flv",
          "wmv",
          "ts",
          "mpg",
          "mpeg",
          "3gp",
        ];
        const DOCUMENT_EXTS = ["pdf", "txt", "md", "markdown"];
        const COMPLETE_THRESHOLD = 0.92;
        const ACTIVE_COURSE_KEY = "vlt_active_course";
        const PROGRESS_FILE_NAME = ".video-learning-progress.json";
        const PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
        const PLAYBACK_SPEED_KEY = "vlt_playback_speed";
        const AUTO_PLAY_NEXT_KEY = "vlt_auto_play_next";
        const VOLUME_KEY = "vlt_volume";
        const MUTED_KEY = "vlt_muted";

        function readPreference(key, fallback) {
          try {
            const value = localStorage.getItem(key);
            return value === null ? fallback : value;
          } catch (_) {
            return fallback;
          }
        }
        function writePreference(key, value) {
          try {
            localStorage.setItem(key, String(value));
          } catch (_) {}
        }
        function loadPlaybackSpeed() {
          const saved = Number(readPreference(PLAYBACK_SPEED_KEY, "1"));
          return PLAYBACK_SPEEDS.includes(saved) ? saved : 1;
        }
        function loadAutoPlayNext() {
          return readPreference(AUTO_PLAY_NEXT_KEY, "false") === "true";
        }
        function loadVolume() {
          const saved = Number(readPreference(VOLUME_KEY, "1"));
          return Number.isFinite(saved) && saved >= 0 && saved <= 1 ? saved : 1;
        }
        function loadMuted() {
          return readPreference(MUTED_KEY, "false") === "true";
        }

        /* ================= State ================= */
        let courses = []; // [{id, name, handle?, files?, persist:bool, addedAt}]
        let activeCourseId = null;
        let allVideos = []; // Video files only; used for duration totals and Next navigation.
        let allDocuments = []; // PDF/TXT/Markdown files shown alongside videos in the course list.
        let progressMap = {}; // id -> {duration, currentTime, completed, lastWatched}
        let dailyWatch = {}; // YYYY-MM-DD -> seconds watched
        let dailyGoalSeconds = 2 * 3600;
        let studyWatchByCourse = {};
        let studyHistoryUnavailable = [];
        let studyCalendarYear = new Date().getFullYear();
        let studySelectedDay = dateKey();
        let studyCalendarExpanded = false;
        let studyHistoryRequest = 0;
        let lastTrackedPlayerTime = null;
        let currentFilter = "all";
        let searchQuery = "";
        let expandedModules = new Set(); // Keep module folders open/closed across playlist refreshes.
        let currentVideoId = null;
        let currentDocumentId = null;
        let currentDocumentUrl = null;
        let playbackSpeed = loadPlaybackSpeed();
        let autoPlayNext = loadAutoPlayNext();
        let renderQueued = false;
        let saveTimer = null;
        let celebrated = false;
        let sidebarHidden = false;
        let durationScanState = {
          courseId: null,
          running: false,
          total: 0,
          checked: 0,
        };
        let folderProgressLoadStatus = "none";
        let folderProgressSaveBlocked = false;
        let hasUnsavedProgress = false;
        let progressRevision = 0;
        let folderSaveInFlight = 0;
        let folderWriteQueue = Promise.resolve();
        let lastFolderSavedAt = null; // ISO timestamp from the actual last successful folder write/file metadata
        let lastFolderFileModified = null; // mtime observed after our last read/write, used to detect external edits
        let lastSaveFailed = false; // true while the latest save attempt failed
        let goalChangedLocally = false; // daily goal edited here and not yet saved
        let reconciling = false;
        let lastReconcileAt = 0;
        let currentVideoUrl = null;
        let openVideoRequest = 0;

        /* ================= DOM refs ================= */
        const $ = (id) => document.getElementById(id);
        const courseBar = $("courseBar");
        const studyActivity = $("studyActivity");
        const studyMonthTrigger = $("studyMonthTrigger");
        const studyMonthStrip = $("studyMonthStrip");
        const studyCalendarPanel = $("studyCalendarPanel");
        const studyWeekGrid = $("studyWeekGrid");
        const placeholder = $("placeholder");
        const mainSection = $("mainSection");
        const videoListEl = $("videoList");

        const player = $("videoPlayer");
        const playerEmpty = $("playerEmpty");
        const playerWrap = $("playerWrap");
        const documentWrap = $("documentWrap");
        const pdfFrame = $("pdfFrame");
        const textDocument = $("textDocument");
        const markCompleteBtn = $("markCompleteBtn");
        const nextVideoBtn = $("nextVideoBtn");
        const toastEl = $("toast");
        const fallbackInput = $("fallbackInput");
        const mainSectionEl = $("mainSection");
        const continueBtn = $("continueBtn");
        const fullscreenBtn = $("fullscreenBtn");
        const stage = $("videoStage");
        const vcBar = $("videoControls");
        const vcPlay = $("vcPlay");
        const vcTime = $("vcTime");
        const vcSeek = $("vcSeek");
        const vcSpeed = $("vcSpeed");
        const vcMute = $("vcMute");
        const vcVolume = $("vcVolume");
        const endScreen = $("videoEnd");
        const endTitle = $("endTitle");
        const endCount = $("endCount");
        const endNextBtn = $("endNextBtn");
        const endCancelBtn = $("endCancelBtn");
        const endReplayBtn = $("endReplayBtn");
        const autoPlayNextToggle = $("autoPlayNextToggle");

        autoPlayNextToggle.checked = autoPlayNext;
        // load() resets playbackRate to defaultPlaybackRate, so set both.
        player.defaultPlaybackRate = playbackSpeed;
        player.playbackRate = playbackSpeed;
        player.volume = loadVolume();
        player.muted = loadMuted();

        /* ================= IndexedDB (persists folder handles across sessions) ================= */
        function openDB() {
          return new Promise((resolve, reject) => {
            const req = indexedDB.open("vlt-db", 2);
            req.onupgradeneeded = () => {
              const db = req.result;
              if (!db.objectStoreNames.contains("folders"))
                db.createObjectStore("folders", { keyPath: "id" });
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
        }
        async function idbPutFolder(folder) {
          const db = await openDB();
          return new Promise((resolve, reject) => {
            const tx = db.transaction("folders", "readwrite");
            tx.objectStore("folders").put({
              id: folder.id,
              name: folder.name,
              handle: folder.handle,
              addedAt: folder.addedAt,
            });
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          });
        }
        async function idbDeleteFolder(id) {
          const db = await openDB();
          return new Promise((resolve, reject) => {
            const tx = db.transaction("folders", "readwrite");
            tx.objectStore("folders").delete(id);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          });
        }
        async function idbGetAllFolders() {
          const db = await openDB();
          return new Promise((resolve, reject) => {
            const tx = db.transaction("folders", "readonly");
            const req = tx.objectStore("folders").getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => reject(req.error);
          });
        }

        /* ================= Progress persistence =================
     Source of truth: .video-learning-progress.json inside the selected course folder.
     Progress is never read from or written to localStorage. If the JSON file is
     missing, create a new one. If it exists but is unreadable/invalid, stop writes
     and report the problem instead of silently using another copy.

     localStorage is used only for non-progress preferences and the active course ID.
     IndexedDB stores folder handles so the app can offer to reopen the same folder.
  ============================================================ */

        async function loadFolderState(course) {
          if (!course || !course.persist || !course.handle)
            return { status: "unavailable" };

          let fileHandle;
          try {
            fileHandle = await course.handle.getFileHandle(PROGRESS_FILE_NAME, {
              create: false,
            });
          } catch (e) {
            if (e && e.name === "NotFoundError") return { status: "missing" };
            return { status: "error", error: e };
          }

          let rawText;
          let fileLastModified = null;
          try {
            const file = await fileHandle.getFile();
            rawText = await file.text();
            fileLastModified = Number.isFinite(file.lastModified)
              ? file.lastModified
              : null;
          } catch (e) {
            return { status: "error", error: e, fileLastModified };
          }

          let data;
          try {
            data = JSON.parse(rawText);
          } catch (e) {
            return { status: "invalid", error: e, fileLastModified };
          }
          if (!data || typeof data !== "object" || Array.isArray(data)) {
            return {
              status: "invalid",
              error: new Error("Progress JSON must contain an object."),
              fileLastModified,
            };
          }

          const storedTime =
            data.updatedAt && Number.isFinite(Date.parse(data.updatedAt))
              ? data.updatedAt
              : fileLastModified;
          const metadata = { updatedAt: storedTime, fileLastModified };

          // Current format: { version, progress, dailyWatch, dailyGoalSeconds, updatedAt }.
          if (
            data.progress &&
            typeof data.progress === "object" &&
            !Array.isArray(data.progress)
          ) {
            return {
              status: "loaded",
              ...metadata,
              state: {
                progress: data.progress,
                dailyWatch:
                  data.dailyWatch &&
                  typeof data.dailyWatch === "object" &&
                  !Array.isArray(data.dailyWatch)
                    ? data.dailyWatch
                    : {},
                dailyGoalSeconds: Number(data.dailyGoalSeconds) || 2 * 3600,
              },
            };
          }

          // Backward compatibility: older folder files stored the progress map directly.
          // Treat a plain object as a legacy map only if it doesn't resemble a malformed
          // current-format document.
          if (
            !("version" in data) &&
            !("dailyWatch" in data) &&
            !("dailyGoalSeconds" in data)
          ) {
            return {
              status: "loaded",
              ...metadata,
              state: {
                progress: data,
                dailyWatch: {},
                dailyGoalSeconds: 2 * 3600,
              },
            };
          }
          return {
            status: "invalid",
            error: new Error("Progress JSON has an unrecognized structure."),
            fileLastModified,
          };
        }

        function progressStateSnapshot() {
          // Progress is plain JSON data. Snapshot it before any asynchronous file I/O
          // so a later playback event cannot mutate the payload halfway through a save.
          return JSON.parse(
            JSON.stringify({
              progress: progressMap,
              dailyWatch,
              dailyGoalSeconds,
            }),
          );
        }

        function setProgressSyncStatus(state, message, action = null) {
          const pill = $("progressSyncPill");
          const text = $("progressSyncText");
          const actionBtn = $("retryProgressSaveBtn");
          if (pill) pill.dataset.state = state;
          if (text) text.textContent = message;
          if (pill) pill.title = message;
          if (actionBtn) {
            actionBtn.hidden = !action;
            actionBtn.dataset.action = action || "";
            actionBtn.textContent =
              action === "permission" ? "Grant folder access" : "Retry save";
          }
        }

        function formatSavedTime(value) {
          if (value == null) return "time unavailable";
          const date = value instanceof Date ? value : new Date(value);
          if (!Number.isFinite(date.getTime())) return "time unavailable";
          const now = new Date();
          const sameDay =
            date.getFullYear() === now.getFullYear() &&
            date.getMonth() === now.getMonth() &&
            date.getDate() === now.getDate();
          const time = date.toLocaleTimeString([], {
            hour: "numeric",
            minute: "2-digit",
          });
          if (sameDay) return time;
          const dateText = date.toLocaleDateString([], {
            month: "short",
            day: "numeric",
            ...(date.getFullYear() !== now.getFullYear()
              ? { year: "numeric" }
              : {}),
          });
          return `${dateText} · ${time}`;
        }

        function lastSavedStatusMessage() {
          return lastFolderSavedAt
            ? `Last saved to course folder · ${formatSavedTime(lastFolderSavedAt)}`
            : "Progress loaded from course folder · save time unavailable";
        }

        // Refresh only when the visible message actually changes. Routine playback saves
        // happen frequently, but the label only changes when the displayed minute changes
        // (or when recovering from a real warning/error).
        function refreshLastSavedStatus() {
          const pill = $("progressSyncPill");
          const text = $("progressSyncText");
          if (!pill || !text) return;
          const message = lastSavedStatusMessage();
          if (pill.dataset.state !== "saved" || text.textContent !== message) {
            setProgressSyncStatus("saved", message);
          }
        }

        function showFolderSaveFailure(reason) {
          if (folderProgressSaveBlocked || reason === "blocked") {
            setProgressSyncStatus(
              "error",
              "Folder JSON needs attention · not overwritten",
            );
          } else if (reason === "permission") {
            setProgressSyncStatus(
              "warning",
              "Folder access needed · progress not saved yet",
              "permission",
            );
          } else {
            setProgressSyncStatus(
              "error",
              "Folder save failed · progress not saved yet, retry before closing",
              "retry",
            );
          }
        }

        function isPlainObject(x) {
          return x && typeof x === "object" && !Array.isArray(x);
        }
        // Parse progress JSON text into {progress, dailyWatch, dailyGoalSeconds}; null if unusable.
        function parseProgressText(raw) {
          let data;
          try {
            data = JSON.parse(raw);
          } catch (_) {
            return null;
          }
          if (!isPlainObject(data)) return null;
          if (isPlainObject(data.progress))
            return {
              progress: data.progress,
              dailyWatch: isPlainObject(data.dailyWatch) ? data.dailyWatch : {},
              dailyGoalSeconds: Number(data.dailyGoalSeconds) || 2 * 3600,
            };
          if (
            !("version" in data) &&
            !("dailyWatch" in data) &&
            !("dailyGoalSeconds" in data)
          )
            return { progress: data, dailyWatch: {}, dailyGoalSeconds: 2 * 3600 };
          return null;
        }

        // Combine this tab's progress with what is on disk so neither side is lost.
        // Per video: the entry with the newer lastWatched wins (ties keep this tab's).
        // Per day: the larger watch total wins. Goal: this tab's only if edited here.
        function mergeProgressStates(local, remote) {
          let changed = false;
          const progress = {};
          const lp = local.progress || {};
          const rp = remote.progress || {};
          new Set([...Object.keys(lp), ...Object.keys(rp)]).forEach((id) => {
            const a = lp[id];
            const b = rp[id];
            if (!b) {
              progress[id] = a;
            } else if (!a) {
              progress[id] = b;
              changed = true;
            } else if (
              (Number(b.lastWatched) || 0) > (Number(a.lastWatched) || 0)
            ) {
              progress[id] = { ...a, ...b };
              changed = true;
            } else {
              progress[id] = { ...b, ...a };
            }
          });
          const daily = { ...(local.dailyWatch || {}) };
          Object.entries(remote.dailyWatch || {}).forEach(([day, value]) => {
            const n = Number(value) || 0;
            if (n > (Number(daily[day]) || 0)) {
              daily[day] = n;
              changed = true;
            }
          });
          const goal = goalChangedLocally
            ? local.dailyGoalSeconds
            : remote.dailyGoalSeconds;
          if (goal !== local.dailyGoalSeconds) changed = true;
          return { progress, dailyWatch: daily, dailyGoalSeconds: goal, changed };
        }

        // Apply a merge to the live in-memory state without replacing objects other
        // code (playback, duration scan) may be holding.
        function applyMergedState(m) {
          Object.entries(m.progress).forEach(([id, entry]) => {
            const cur = progressMap[id];
            if (isPlainObject(cur)) {
              if (cur !== entry) Object.assign(cur, entry);
            } else {
              progressMap[id] = entry;
            }
          });
          Object.entries(m.dailyWatch).forEach(([day, value]) => {
            dailyWatch[day] = Math.max(
              Number(dailyWatch[day]) || 0,
              Number(value) || 0,
            );
          });
          dailyGoalSeconds = m.dailyGoalSeconds;
        }

        // When the tab regains focus, pick up changes another tab/device wrote.
        async function reconcileWithFolder() {
          const course = courses.find((c) => c.id === activeCourseId);
          if (!course || !course.persist || !course.handle) return;
          if (reconciling || Date.now() - lastReconcileAt < 2000) return;
          reconciling = true;
          lastReconcileAt = Date.now();
          const courseId = activeCourseId;
          try {
            await folderWriteQueue.catch(() => undefined);
            const perm = await course.handle.queryPermission({
              mode: "readwrite",
            });
            if (perm !== "granted") return;
            let fileHandle;
            try {
              fileHandle = await course.handle.getFileHandle(PROGRESS_FILE_NAME);
            } catch (_) {
              return;
            }
            const file = await fileHandle.getFile();
            if (
              activeCourseId !== courseId ||
              file.lastModified === lastFolderFileModified ||
              file.size === 0
            )
              return;
            const remote = parseProgressText(await file.text());
            if (!remote) return; // Still unreadable: leave it alone and keep saves blocked.
            const merged = mergeProgressStates(progressStateSnapshot(), remote);
            if (merged.changed) applyMergedState(merged);
            folderProgressSaveBlocked = false;
            lastFolderFileModified = file.lastModified;
            if (merged.changed) {
              renderAll();
              showToast("Picked up progress saved from another tab or device.", 3500);
            }
            await saveProgressNow();
          } catch (e) {
            console.warn("reconcile failed", e);
          } finally {
            reconciling = false;
          }
        }

        async function saveFolderProgress(
          courseId = activeCourseId,
          state = null,
          options = {},
        ) {
          const course = courses.find((c) => c.id === courseId);
          if (!course || !course.persist || !course.handle)
            return { ok: false, reason: "local-only" };
          if (folderProgressSaveBlocked && courseId === activeCourseId) {
            console.warn(
              "Folder progress save skipped because the existing progress JSON could not be read safely.",
            );
            return { ok: false, reason: "blocked" };
          }

          const snapshot = state || progressStateSnapshot();

          // Serialize writes and create the timestamp when the queued write actually starts,
          // not when it was requested. The timestamp therefore describes the real write.
          const performWrite = async () => {
            let writable = null;
            try {
              let perm = await course.handle.queryPermission({
                mode: "readwrite",
              });
              if (perm !== "granted" && options.requestPermission) {
                perm = await course.handle.requestPermission({
                  mode: "readwrite",
                });
              }
              if (perm !== "granted")
                return { ok: false, reason: "permission" };

              const fileHandle = await course.handle.getFileHandle(
                PROGRESS_FILE_NAME,
                { create: true },
              );
              // If the file changed since this tab last read or wrote it (another tab,
              // another device, or a sync tool), merge instead of overwriting.
              let mergedState = null;
              let outState = snapshot;
              const expected =
                courseId === activeCourseId ? lastFolderFileModified : null;
              if (expected != null) {
                const current = await fileHandle.getFile();
                if (
                  Number.isFinite(current.lastModified) &&
                  current.lastModified !== expected &&
                  current.size > 0
                ) {
                  const remote = parseProgressText(await current.text());
                  if (!remote) {
                    // Unreadable on disk now: never overwrite it.
                    if (courseId === activeCourseId)
                      folderProgressSaveBlocked = true;
                    return { ok: false, reason: "blocked" };
                  }
                  mergedState = mergeProgressStates(snapshot, remote);
                  outState = mergedState;
                }
              }
              const updatedAt = new Date().toISOString();
              const payload = {
                version: 2,
                courseName: course.name,
                updatedAt,
                dailyGoalSeconds: outState.dailyGoalSeconds,
                dailyWatch: outState.dailyWatch,
                progress: outState.progress,
              };
              writable = await fileHandle.createWritable();
              await writable.write(JSON.stringify(payload, null, 2));
              await writable.close();
              writable = null;
              let fileLastModified = null;
              try {
                const savedFile = await fileHandle.getFile();
                fileLastModified = Number.isFinite(savedFile.lastModified)
                  ? savedFile.lastModified
                  : null;
              } catch (_) {}
              return { ok: true, updatedAt, fileLastModified, merged: mergedState };
            } catch (e) {
              if (writable) {
                try {
                  await writable.abort();
                } catch (_) {}
              }
              console.warn("folder progress save failed", e);
              return {
                ok: false,
                reason:
                  e && e.name === "NotAllowedError" ? "permission" : "error",
                error: e,
              };
            }
          };

          const task = folderWriteQueue.then(performWrite, performWrite);
          folderWriteQueue = task.then(
            () => undefined,
            () => undefined,
          );
          return task;
        }

        async function loadProgress(courseId) {
          const course = courses.find((c) => c.id === courseId);
          let state = {
            progress: {},
            dailyWatch: {},
            dailyGoalSeconds: 2 * 3600,
          };
          lastFolderSavedAt = null;
          lastFolderFileModified = null;
          goalChangedLocally = false;
          lastSaveFailed = false;
          folderProgressLoadStatus = "unavailable";
          folderProgressSaveBlocked = false;
          hasUnsavedProgress = false;
          setProgressSyncStatus("saving", "Loading course progress…");

          // The fallback file picker exposes read-only File objects, not a writable folder
          // handle. It cannot maintain a JSON file in the original course directory.
          if (!course || !course.persist || !course.handle) {
            progressMap = {};
            dailyWatch = {};
            dailyGoalSeconds = 2 * 3600;
            progressRevision++;
            folderProgressLoadStatus = "unavailable";
            setProgressSyncStatus(
              "warning",
              "Folder JSON requires Chrome or Edge",
            );
            showToast(
              "Progress saving requires selecting a writable course folder in Chrome or Edge. This selection is session-only.",
              5200,
            );
            return progressMap;
          }

          const result = await loadFolderState(course);
          folderProgressLoadStatus = result.status;

          if (result.status === "loaded") {
            state = result.state;
            lastFolderSavedAt = result.updatedAt || null;
            lastFolderFileModified = result.fileLastModified ?? null;
          } else if (result.status === "missing") {
            // No file yet: start with a clean state, then create the JSON file immediately.
            // Deliberately do not migrate or consult any old browser-stored progress.
            state = {
              progress: {},
              dailyWatch: {},
              dailyGoalSeconds: 2 * 3600,
            };
          } else {
            // An existing file could not be read safely. Keep it untouched and block writes
            // so a blank/default state can never overwrite potentially recoverable progress.
            folderProgressSaveBlocked = true;
            console.error(
              "Could not load folder progress JSON:",
              result.error || result.status,
            );
            state = {
              progress: {},
              dailyWatch: {},
              dailyGoalSeconds: 2 * 3600,
            };
          }

          progressMap = state.progress || {};
          dailyWatch = state.dailyWatch || {};
          dailyGoalSeconds = Number(state.dailyGoalSeconds) || 2 * 3600;
          progressRevision++;
          hasUnsavedProgress = false;

          if (result.status === "loaded") {
            refreshLastSavedStatus();
          } else if (result.status === "missing") {
            const created = await saveFolderProgress(
              courseId,
              progressStateSnapshot(),
              { requestPermission: false },
            );
            if (created.ok) {
              lastFolderSavedAt = created.updatedAt || null;
              lastFolderFileModified = created.fileLastModified ?? null;
              folderProgressLoadStatus = "loaded";
              refreshLastSavedStatus();
              showToast(
                "Created a new .video-learning-progress.json in this course folder.",
                2600,
              );
            } else {
              showFolderSaveFailure(created.reason);
              showToast(
                "Could not create the course progress JSON. Check folder write permission.",
                4200,
              );
            }
          } else {
            setProgressSyncStatus(
              "error",
              result.status === "invalid"
                ? "Folder JSON is invalid · not overwritten"
                : "Folder JSON could not be read · not overwritten",
            );
            showToast(
              result.status === "invalid"
                ? "The existing progress JSON is invalid. It was not changed; fix the JSON before continuing to save."
                : "Could not read the existing progress JSON. It was not changed; check folder permission.",
              6000,
            );
          }

          return progressMap;
        }

        async function saveProgressNow(options = {}) {
          if (!activeCourseId) return false;
          const courseId = activeCourseId;
          const markDirty = options.markDirty !== false;
          // Quiet saves are triggered by ordinary playback time updates. They persist
          // position/daily watch data without changing the visible status pill every second.
          const quiet = options.quiet === true;
          if (saveTimer) {
            clearTimeout(saveTimer);
            saveTimer = null;
          }
          if (markDirty) {
            progressRevision++;
            hasUnsavedProgress = true;
          }
          const revision = progressRevision;
          const course = courses.find((c) => c.id === courseId);
          if (!course || !course.persist || !course.handle) {
            // No browser progress fallback: this session cannot persist without a writable
            // folder handle. Keep the warning stable instead of pretending it was saved.
            if (activeCourseId === courseId && revision === progressRevision)
              hasUnsavedProgress = false;
            return false;
          }
          if (folderProgressSaveBlocked) {
            lastSaveFailed = true;
            showFolderSaveFailure("blocked");
            return false;
          }

          folderSaveInFlight++;
          if (!quiet)
            setProgressSyncStatus(
              "saving",
              "Saving progress to course folder…",
            );
          const snapshot = progressStateSnapshot();
          const result = await saveFolderProgress(courseId, snapshot, {
            requestPermission: false,
          });
          folderSaveInFlight = Math.max(0, folderSaveInFlight - 1);

          if (activeCourseId === courseId) {
            lastSaveFailed = !result.ok;
            if (!result.ok && result.reason === "blocked")
              folderProgressSaveBlocked = true;
          }
          if (activeCourseId === courseId && result.ok) {
            lastFolderSavedAt = result.updatedAt || lastFolderSavedAt;
            if (Number.isFinite(result.fileLastModified))
              lastFolderFileModified = result.fileLastModified;
            goalChangedLocally = false;
            if (result.merged && result.merged.changed) {
              applyMergedState(result.merged);
              renderAll();
              showToast(
                "Merged progress saved from another tab or device.",
                3500,
              );
            }
          }
          if (activeCourseId !== courseId) return result.ok;
          if (revision !== progressRevision) {
            hasUnsavedProgress = true;
            if (!quiet)
              setProgressSyncStatus("saving", "Saving latest progress…");
            if (!saveTimer) {
              saveTimer = setTimeout(() => {
                saveTimer = null;
                saveProgressNow({ markDirty: false, quiet });
              }, 150);
            }
            return result.ok;
          }

          if (result.ok) {
            hasUnsavedProgress = false;
            // Do not flash a transient “saving” state on routine playback. Refresh the
            // last-saved label only if its displayed value changed (normally once/minute).
            refreshLastSavedStatus();
          } else {
            hasUnsavedProgress = true;
            showFolderSaveFailure(result.reason);
          }
          return result.ok;
        }

        $("retryProgressSaveBtn").addEventListener("click", async () => {
          const course = courses.find((c) => c.id === activeCourseId);
          if (!course || !course.persist || !course.handle) return;
          const action = $("retryProgressSaveBtn").dataset.action;
          if (action === "permission") {
            try {
              const permission = await course.handle.requestPermission({
                mode: "readwrite",
              });
              if (permission !== "granted") {
                setProgressSyncStatus(
                  "warning",
                  "Folder access not granted · progress not saved yet",
                  "permission",
                );
                return;
              }
            } catch (e) {
              console.warn("Folder permission request failed:", e);
              setProgressSyncStatus(
                "warning",
                "Could not get folder access · progress not saved yet",
                "permission",
              );
              return;
            }
          }
          await saveProgressNow({ markDirty: false });
        });

        function scheduleSave() {
          if (!activeCourseId || saveTimer) return;
          progressRevision++;
          hasUnsavedProgress = true;
          // Video position changes frequently. Write the folder JSON every 5 seconds while
          // playing; pause, course switch, and tab-hide events trigger an immediate save.
          saveTimer = setTimeout(() => {
            saveTimer = null;
            saveProgressNow({ markDirty: false, quiet: true });
          }, 5000);
        }

        /* ================= Helpers ================= */
        function genId() {
          return crypto.randomUUID
            ? crypto.randomUUID()
            : "c-" + Date.now() + "-" + Math.random().toString(16).slice(2);
        }
        function naturalCompare(a, b) {
          return a.localeCompare(b, undefined, {
            numeric: true,
            sensitivity: "base",
          });
        }
        function extOf(name) {
          return (name.split(".").pop() || "").toLowerCase();
        }
        function isVideoFile(name) {
          return VIDEO_EXTS.includes(extOf(name));
        }
        function isDocumentFile(name) {
          return DOCUMENT_EXTS.includes(extOf(name));
        }
        function isCourseFile(name) {
          return isVideoFile(name) || isDocumentFile(name);
        }

        // Some local video Files have an empty or generic MIME type. Supplying a
        // type based on the filename can help the browser select its media handler.
        // This does not add codec support: a browser still cannot decode unsupported
        // codecs/containers such as many MKV/AVI/WMV files.
        const MEDIA_TYPES = {
          mp4: "video/mp4",
          m4v: "video/mp4",
          webm: "video/webm",
          ogv: "video/ogg",
          ogg: "video/ogg",
          mov: "video/quicktime",
          mkv: "video/x-matroska",
          avi: "video/x-msvideo",
          flv: "video/x-flv",
          wmv: "video/x-ms-wmv",
          ts: "video/mp2t",
          mpg: "video/mpeg",
          mpeg: "video/mpeg",
          "3gp": "video/3gpp",
        };
        function mediaFileForBrowser(file, filename) {
          if (!file) return file;
          const guessed = MEDIA_TYPES[extOf(filename || file.name || "")];
          const reported = String(file.type || "").toLowerCase();
          const generic =
            !reported ||
            reported === "application/octet-stream" ||
            reported === "binary/octet-stream";
          if (guessed && generic) return file.slice(0, file.size, guessed);
          return file;
        }
        function playbackErrorMessage(file, mediaError) {
          const code = mediaError && mediaError.code;
          const ext = extOf(
            (file && file.name) ||
              (allVideos.find((v) => v.id === currentVideoId) || {}).name ||
              "",
          ).toUpperCase();
          const detail =
            {
              1: "Playback was aborted.",
              2: "The browser had trouble reading the local file.",
              3: "The browser could not decode the video/audio codec.",
              4: "The browser does not support this video container or codec.",
            }[code] || "The browser could not load this video.";
          if (code === 3 || code === 4) {
            return `Could not play ${ext || "this video"}: ${detail} Try opening it in VLC. For browser playback, convert it to MP4 with H.264 video and AAC audio. This does not by itself prove the download is incomplete.`;
          }
          if (code === 2) {
            return `Could not read ${ext || "this video"}: ${detail} Check that the file is fully downloaded and can be opened in VLC.`;
          }
          return `Could not play ${ext || "this video"}: ${detail}`;
        }

        function isValidDuration(value) {
          return (
            typeof value === "number" && Number.isFinite(value) && value > 0
          );
        }
        function formatDuration(seconds) {
          if (
            typeof seconds !== "number" ||
            !Number.isFinite(seconds) ||
            seconds < 0
          )
            return "--:--";
          seconds = Math.floor(seconds);
          const h = Math.floor(seconds / 3600);
          const m = Math.floor((seconds % 3600) / 60);
          const s = seconds % 60;
          if (h > 0)
            return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
          return `${m}:${String(s).padStart(2, "0")}`;
        }
        function formatHM(seconds) {
          // Round the aggregate once to the nearest minute; do not floor away up to 59 seconds.
          seconds = Number.isFinite(Number(seconds))
            ? Math.max(0, Number(seconds))
            : 0;
          const totalMinutes = Math.round(seconds / 60);
          const h = Math.floor(totalMinutes / 60);
          const m = totalMinutes % 60;
          if (h === 0) return `${m}m`;
          return `${h}h ${m}m`;
        }
        function showToast(msg, ms = 2600) {
          toastEl.textContent = msg;
          toastEl.classList.add("show");
          clearTimeout(showToast._t);
          showToast._t = setTimeout(() => toastEl.classList.remove("show"), ms);
        }
        function escapeHtml(str) {
          const d = document.createElement("div");
          d.textContent = String(str ?? "");
          return d.innerHTML.replace(/"/g, "&quot;").replace(/'/g, "&#39;");
        }

        function getStatus(id) {
          const p = progressMap[id];
          if (!p) return "remaining";
          if (p.completed) return "completed";
          if (p.currentTime && p.currentTime > 0) return "watching";
          return "remaining";
        }

        function closeDocumentViewer() {
          currentDocumentId = null;
          if (pdfFrame) {
            pdfFrame.removeAttribute("src");
            pdfFrame.hidden = true;
          }
          if (textDocument) {
            textDocument.replaceChildren();
            textDocument.hidden = true;
          }
          if (documentWrap) documentWrap.hidden = true;
          if (currentDocumentUrl) {
            URL.revokeObjectURL(currentDocumentUrl);
            currentDocumentUrl = null;
          }
          const openTab = $("openDocumentTab");
          const download = $("downloadDocument");
          if (openTab) openTab.removeAttribute("href");
          if (download) download.removeAttribute("href");
        }

        function appendTextWithLinks(container, text) {
          // Render plain text safely and turn only explicit HTTP(S)/www links into anchors.
          // The document is never interpreted as HTML or script.
          const pattern = /(?:https?:\/\/|www\.)[^\s<>"']+/gi;
          let cursor = 0;
          let match;
          while ((match = pattern.exec(text)) !== null) {
            const raw = match[0];
            let urlText = raw;
            let trailing = "";
            while (/[),.!?;:\]]$/.test(urlText)) {
              trailing = urlText.slice(-1) + trailing;
              urlText = urlText.slice(0, -1);
            }
            if (!urlText) {
              continue;
            }
            container.appendChild(
              document.createTextNode(text.slice(cursor, match.index)),
            );
            const href = /^www\./i.test(urlText)
              ? `https://${urlText}`
              : urlText;
            let valid = false;
            try {
              const parsed = new URL(href);
              valid =
                parsed.protocol === "http:" || parsed.protocol === "https:";
            } catch (_) {}
            if (valid) {
              const anchor = document.createElement("a");
              anchor.href = href;
              anchor.target = "_blank";
              anchor.rel = "noopener noreferrer";
              anchor.textContent = urlText;
              anchor.title = `Open ${href} in a new tab`;
              container.appendChild(anchor);
            } else {
              container.appendChild(document.createTextNode(urlText));
            }
            if (trailing)
              container.appendChild(document.createTextNode(trailing));
            cursor = match.index + raw.length;
          }
          container.appendChild(document.createTextNode(text.slice(cursor)));
        }

        async function getFile(v) {
          if (v.kind === "handle") return await v.handle.getFile();
          return v.file;
        }

        function getVideoDuration(file, timeoutMs = 45000) {
          return new Promise((resolve, reject) => {
            const video = document.createElement("video");
            video.preload = "metadata";
            video.muted = true;
            video.playsInline = true;
            const sourceFile = mediaFileForBrowser(file, file.name);
            const url = URL.createObjectURL(sourceFile);
            let settled = false;
            const timeout = setTimeout(
              () => finish(new Error("Timed out reading video metadata")),
              timeoutMs,
            );

            function cleanup() {
              clearTimeout(timeout);
              video.removeEventListener("loadedmetadata", checkDuration);
              video.removeEventListener("durationchange", checkDuration);
              video.removeEventListener("error", onError);
              try {
                video.pause();
              } catch (_) {}
              video.removeAttribute("src");
              try {
                video.load();
              } catch (_) {}
              URL.revokeObjectURL(url);
            }
            function finish(error, duration) {
              if (settled) return;
              settled = true;
              cleanup();
              if (error) reject(error);
              else resolve(duration);
            }
            function checkDuration() {
              const duration = video.duration;
              if (isValidDuration(duration)) finish(null, duration);
              // NaN/Infinity can occur before metadata is final (or with an unbounded stream).
              // Keep listening until a finite duration arrives or the timeout fires.
            }
            function onError() {
              const code = video.error && video.error.code;
              const reasons = {
                1: "Metadata loading was aborted",
                2: "A file read error occurred",
                3: "The browser could not decode this video",
                4: "Unsupported video format or codec",
              };
              finish(
                new Error(
                  reasons[code] || "The browser could not read video metadata",
                ),
              );
            }

            video.addEventListener("loadedmetadata", checkDuration);
            video.addEventListener("durationchange", checkDuration);
            video.addEventListener("error", onError);
            video.src = url;
            video.load();
          });
        }

        /* ================= Course bar ================= */
        function renderCourseBar() {
          courseBar.innerHTML = "";

          courses.forEach((c) => {
            const chip = document.createElement("div");
            chip.className =
              "course-chip" + (c.id === activeCourseId ? " active" : "");
            chip.title = c.name;
            chip.innerHTML = `
        <span class="chip-flag">📁</span>
        <span class="chip-name">${escapeHtml(c.name)}</span>
        <button class="chip-remove" title="Remove">✕</button>
      `;
            chip.addEventListener("click", (e) => {
              if (e.target.closest(".chip-remove")) return;
              selectCourse(c.id);
            });
            chip
              .querySelector(".chip-remove")
              .addEventListener("click", (e) => {
                e.stopPropagation();
                removeCourse(c.id);
              });
            courseBar.appendChild(chip);
          });

          const addChip = document.createElement("button");
          addChip.className = "add-course-chip";
          addChip.innerHTML = `<span>＋</span><span>${courses.length ? "Add folder" : "Select Course Folder"}</span>`;
          addChip.addEventListener("click", addFolderViaPicker);
          courseBar.appendChild(addChip);
          renderStudyActivity();
        }

        async function removeCourse(id) {
          const wasActive = id === activeCourseId;
          courses = courses.filter((c) => c.id !== id);
          await idbDeleteFolder(id).catch(() => {});
          renderCourseBar();
          if (wasActive) {
            activeCourseId = null;
            try {
              localStorage.removeItem(ACTIVE_COURSE_KEY);
            } catch (_) {}
            // Stop playback so a hidden player cannot keep playing audio.
            openVideoRequest++;
            lastTrackedPlayerTime = null;
            try {
              player.pause();
            } catch (_) {}
            player.removeAttribute("src");
            try {
              player.load();
            } catch (_) {}
            if (currentVideoUrl) {
              URL.revokeObjectURL(currentVideoUrl);
              currentVideoUrl = null;
            }
            playerWrap.hidden = true;
            playerEmpty.hidden = false;
            allVideos = [];
            allDocuments = [];
            currentVideoId = null;
            closeDocumentViewer();
            mainSection.hidden = true;
            placeholder.hidden = false;
          }
          await refreshStudyHistory();
        }

        /* ================= Adding / selecting a course ================= */
        const fsAccessSupported = "showDirectoryPicker" in window;

        async function addFolderViaPicker() {
          if (!fsAccessSupported) {
            fallbackInput.click();
            return;
          }
          try {
            const handle = await window.showDirectoryPicker();
            const existing = courses.find(
              (c) =>
                c.persist &&
                c.handle &&
                c.handle.name === handle.name &&
                c.name === handle.name,
            );
            const id = existing ? existing.id : genId();
            const folder = {
              id,
              name: handle.name,
              handle,
              persist: true,
              addedAt: Date.now(),
            };
            if (!existing) {
              courses.push(folder);
              await idbPutFolder(folder);
            }
            renderCourseBar();
            await selectCourse(id);
          } catch (e) {
            if (e.name !== "AbortError") console.error(e);
          }
        }

        fallbackInput.addEventListener("change", (e) => {
          const files = Array.from(e.target.files).filter((f) =>
            isCourseFile(f.name),
          );
          if (!files.length) {
            showToast(
              "No supported video, PDF, TXT, or Markdown files found in that folder.",
            );
            return;
          }
          const first = files[0];
          const name = first.webkitRelativePath
            ? first.webkitRelativePath.split("/")[0]
            : "Selected Videos";
          const id = genId();
          const folder = {
            id,
            name,
            files,
            persist: false,
            addedAt: Date.now(),
          };
          courses.push(folder);
          renderCourseBar();
          selectCourse(id);
          fallbackInput.value = "";
        });

        async function selectCourse(id) {
          const course = courses.find((c) => c.id === id);
          if (!course) return;
          // Avoid replacing the active progress map while its duration scan is in flight.
          if (
            id === activeCourseId &&
            durationScanState.running &&
            durationScanState.courseId === id
          )
            return;

          // Flush the previous course before switching. Otherwise a pending debounce
          // timer could run after activeCourseId changes and save the wrong course data.
          if (activeCourseId) {
            if (saveTimer) {
              clearTimeout(saveTimer);
              saveTimer = null;
            }
            await saveProgressNow({ markDirty: false });
          }
          if (id !== activeCourseId) {
            expandedModules.clear();
            openVideoRequest++;
            closeDocumentViewer();
            lastTrackedPlayerTime = null;
            try {
              player.pause();
            } catch (_) {}
          }

          if (course.persist) {
            try {
              let perm = await course.handle.queryPermission({
                mode: "readwrite",
              });
              if (perm !== "granted")
                perm = await course.handle.requestPermission({
                  mode: "readwrite",
                });
              if (perm !== "granted") {
                showToast(
                  "Read/write permission is needed to save progress in the course folder.",
                );
                return;
              }
              const scanned = await scanDirectory(course.handle);
              allVideos = scanned.filter(
                (item) => item.resourceType === "video",
              );
              allDocuments = scanned.filter(
                (item) => item.resourceType === "document",
              );
            } catch (e) {
              showToast("Could not open that folder.");
              return;
            }
          } else {
            const scanned = course.files.map((f) => {
              const path = f.webkitRelativePath || f.name;
              return {
                id: path,
                name: f.name,
                path,
                ext: extOf(f.name),
                kind: "file",
                file: f,
                resourceType: isVideoFile(f.name) ? "video" : "document",
              };
            });
            allVideos = scanned.filter((item) => item.resourceType === "video");
            allDocuments = scanned.filter(
              (item) => item.resourceType === "document",
            );
          }

          allVideos.sort((a, b) => naturalCompare(a.path, b.path));
          allDocuments.sort((a, b) => naturalCompare(a.path, b.path));

          // Invalidate any pending file-open operation from the previous course.
          openVideoRequest++;
          closeDocumentViewer();
          activeCourseId = id;
          localStorage.setItem(ACTIVE_COURSE_KEY, id);
          progressMap = await loadProgress(id);
          celebrated = computeStats().allCompleted;
          // Open the module that holds the resume point so it is visible right away.
          const resumeTarget = getResumeTarget();
          if (resumeTarget) expandedModules.add(getModuleName(resumeTarget.video));
          currentVideoId = null;
          setSidebarHidden(false);
          nextVideoBtn.disabled = true;

          placeholder.hidden = true;
          mainSection.hidden = false;
          playerEmpty.hidden = false;
          playerWrap.hidden = true;

          renderCourseBar();
          renderAll();
          await refreshStudyHistory();
          if (resumeTarget) scrollListRowIntoView(resumeTarget.video.id);
          ensureDurations(allVideos);
        }

        async function scanDirectory(dirHandle, path = "") {
          let out = [];
          for await (const [name, handle] of dirHandle.entries()) {
            if (name.startsWith(".")) continue;
            const relPath = path ? `${path}/${name}` : name;
            if (handle.kind === "file") {
              if (isCourseFile(name)) {
                out.push({
                  id: relPath,
                  name,
                  path: relPath,
                  ext: extOf(name),
                  kind: "handle",
                  handle,
                  resourceType: isVideoFile(name) ? "video" : "document",
                });
              }
            } else if (handle.kind === "directory") {
              const sub = await scanDirectory(handle, relPath);
              out = out.concat(sub);
            }
          }
          return out;
        }

        async function ensureDurations(videos, force = false) {
          const scanCourseId = activeCourseId;
          if (!scanCourseId || !videos.length) {
            durationScanState = {
              courseId: scanCourseId,
              running: false,
              total: videos.length,
              checked: videos.length,
            };
            queueRender();
            return;
          }
          if (
            durationScanState.running &&
            durationScanState.courseId === scanCourseId
          )
            return;

          durationScanState = {
            courseId: scanCourseId,
            running: true,
            total: videos.length,
            checked: 0,
          };
          const newFailures = new Set();
          let scanChanged = false;
          let idx = 0;
          const concurrency = Math.min(3, videos.length);
          queueRender();

          function sameFingerprint(p, file) {
            return (
              p.durationFileSize === file.size &&
              p.durationFileLastModified === (Number(file.lastModified) || 0) &&
              p.durationFileType === (file.type || "")
            );
          }
          function recordFingerprint(p, file) {
            p.durationFileSize = file.size;
            p.durationFileLastModified = Number(file.lastModified) || 0;
            p.durationFileType = file.type || "";
          }

          async function worker() {
            while (idx < videos.length) {
              if (activeCourseId !== scanCourseId) return; // Do not write one course's scan into another course.
              const v = videos[idx++];
              let file = null;
              const p = (progressMap[v.id] = progressMap[v.id] || {});
              try {
                file = await getFile(v);
                if (activeCourseId !== scanCourseId) return;
                if (!file || typeof file.size !== "number")
                  throw new Error("Could not access this file");

                const fingerprintMatches = sameFingerprint(p, file);
                if (
                  !force &&
                  fingerprintMatches &&
                  isValidDuration(p.duration)
                ) {
                  queueRender();
                  continue;
                }
                if (
                  !force &&
                  fingerprintMatches &&
                  p.durationStatus === "unavailable"
                ) {
                  queueRender();
                  continue;
                }

                // Recalculate old/missing/invalid data and cached data whose source file changed.
                // Mark the course dirty only when the scan actually refreshes metadata.
                scanChanged = true;
                delete p.duration;
                delete p.durationError;
                recordFingerprint(p, file);
                p.durationStatus = "checking";
                if (file.size <= 0) throw new Error("Empty file (0 bytes)");

                const duration = await getVideoDuration(file);
                if (activeCourseId !== scanCourseId) return;
                if (!isValidDuration(duration))
                  throw new Error("Invalid or non-finite duration metadata");

                p.duration = duration;
                p.durationStatus = "available";
                delete p.durationError;
              } catch (e) {
                if (activeCourseId !== scanCourseId) return;
                scanChanged = true;
                // Never leave a stale cached duration contributing to the total after a read failure.
                delete p.duration;
                p.durationStatus = "unavailable";
                p.durationError =
                  e && e.message ? e.message : "Could not read video metadata";
                if (file && typeof file.size === "number") {
                  recordFingerprint(p, file);
                } else {
                  // No reliable file identity was obtained; retry automatically next time.
                  delete p.durationFileSize;
                  delete p.durationFileLastModified;
                  delete p.durationFileType;
                }
                newFailures.add(v.path || v.name);
              } finally {
                if (activeCourseId === scanCourseId) {
                  durationScanState.checked++;
                  queueRender();
                }
              }
            }
          }

          await Promise.all(Array.from({ length: concurrency }, worker));
          if (activeCourseId !== scanCourseId) return;
          durationScanState.running = false;
          // Do not rewrite the progress JSON just because the course was opened. Save
          // only if a duration was newly measured, invalidated, or refreshed.
          if (scanChanged) await saveProgressNow();
          queueRender();

          const known = videos.filter((v) =>
            isValidDuration((progressMap[v.id] || {}).duration),
          ).length;
          if (newFailures.size > 0) {
            showToast(
              `Duration check: ${known}/${videos.length} readable; ${videos.length - known} excluded from total.`,
              5000,
            );
          } else if (force && known === videos.length && videos.length > 0) {
            showToast(`Verified durations for all ${known} videos.`, 3000);
          } else if (force && known < videos.length) {
            showToast(
              `Recheck finished: ${known}/${videos.length} durations readable.`,
              5000,
            );
          }
        }

        function queueRender() {
          if (renderQueued) return;
          renderQueued = true;
          setTimeout(() => {
            renderQueued = false;
            renderAll();
          }, 350);
        }

        /* ================= Stats ================= */
        function computeStats() {
          let total = allVideos.length,
            completed = 0,
            totalDuration = 0,
            watchedDuration = 0,
            durationKnownCount = 0;
          allVideos.forEach((v) => {
            const p = progressMap[v.id] || {};
            const durationKnown = isValidDuration(p.duration);
            const dur = durationKnown ? p.duration : 0;
            if (durationKnown) {
              durationKnownCount++;
              totalDuration += dur;
            }
            const status = getStatus(v.id);
            if (status === "completed") {
              completed++;
              if (durationKnown) watchedDuration += dur;
            } else if (status === "watching" && durationKnown) {
              const currentTime = Number.isFinite(p.currentTime)
                ? Math.max(0, p.currentTime)
                : 0;
              watchedDuration += Math.min(currentTime, dur);
            }
          });
          const remaining = total - completed;
          const allCompleted = total > 0 && completed === total;
          // Weight by video length so the percentage matches Watched / Total. Fall back
          // to a plain count only while no duration is known yet.
          const pct = allCompleted
            ? 100
            : totalDuration > 0
              ? Math.min(99, Math.floor((watchedDuration / totalDuration) * 100))
              : total
                ? Math.min(99, Math.floor((completed / total) * 100))
                : 0;
          const remainingDuration = Math.max(
            totalDuration - watchedDuration,
            0,
          );
          return {
            total,
            completed,
            remaining,
            totalDuration,
            watchedDuration,
            remainingDuration,
            pct,
            allCompleted,
            durationKnownCount,
          };
        }

        /* ================= Rendering ================= */
        function renderAll() {
          renderDashboard();
          renderVideoList();
          updateContinueButton();
        }

        // Where to pick up: the most recently watched video if unfinished, otherwise the
        // next unfinished video after it, otherwise the first video.
        function getResumeTarget() {
          if (!allVideos.length) return null;
          let lastIdx = -1;
          let lastTs = 0;
          allVideos.forEach((v, i) => {
            const ts = Number((progressMap[v.id] || {}).lastWatched) || 0;
            if (ts > lastTs) {
              lastTs = ts;
              lastIdx = i;
            }
          });
          if (lastIdx < 0)
            return { video: allVideos[0], label: "Start", time: 0 };
          const last = allVideos[lastIdx];
          const lp = progressMap[last.id] || {};
          if (!lp.completed)
            return { video: last, label: "Continue", time: lp.currentTime || 0 };
          for (let step = 1; step < allVideos.length; step++) {
            const cand = allVideos[(lastIdx + step) % allVideos.length];
            const cp = progressMap[cand.id] || {};
            if (!cp.completed)
              return { video: cand, label: "Up next", time: cp.currentTime || 0 };
          }
          return { video: last, label: "Rewatch", time: 0 };
        }

        function updateContinueButton() {
          if (!continueBtn) return;
          const target = getResumeTarget();
          if (!target) {
            continueBtn.hidden = true;
            return;
          }
          const time =
            target.time > 0 ? ` · ${formatDuration(target.time)}` : "";
          continueBtn.textContent = `▶ ${target.label}: ${target.video.name}${time}`;
          continueBtn.title = target.video.path || target.video.name;
          continueBtn.dataset.videoId = target.video.id;
          continueBtn.hidden = false;
        }

        function dateKey(date = new Date()) {
          const y = date.getFullYear();
          const m = String(date.getMonth() + 1).padStart(2, "0");
          const d = String(date.getDate()).padStart(2, "0");
          return `${y}-${m}-${d}`;
        }
        function getTodayWatchSeconds() {
          return Math.max(0, Number(dailyWatch[dateKey()]) || 0);
        }
        function addTodayWatch(seconds) {
          if (!Number.isFinite(seconds) || seconds <= 0) return;
          const key = dateKey();
          dailyWatch[key] = (Number(dailyWatch[key]) || 0) + seconds;
          if (activeCourseId) {
            const courseWatch =
              studyWatchByCourse[activeCourseId] ||
              (studyWatchByCourse[activeCourseId] = {});
            courseWatch[key] = dailyWatch[key];
          }
          updateStudyDayElements(key);
          if (studyCalendarExpanded && studySelectedDay === key)
            renderStudyDayDetails();
        }

        function getStudySeconds(day) {
          return courses.reduce(
            (total, course) =>
              total +
              Math.max(
                0,
                Number((studyWatchByCourse[course.id] || {})[day]) || 0,
              ),
            0,
          );
        }

        function studyLevel(seconds) {
          if (seconds <= 0) return 0;
          if (seconds < 3600) return 1;
          if (seconds < 7200) return 2;
          if (seconds < 14400) return 3;
          return 4;
        }

        function studyDateLabel(day) {
          return new Date(`${day}T12:00:00`).toLocaleDateString([], {
            weekday: "long",
            month: "long",
            day: "numeric",
            year: "numeric",
          });
        }

        function updateStudyDayElements(day) {
          const seconds = getStudySeconds(day);
          document
            .querySelectorAll(`[data-study-day="${day}"]`)
            .forEach((el) => {
              el.dataset.level = String(studyLevel(seconds));
              const label = `${studyDateLabel(day)} · ${formatHM(seconds)} study time`;
              el.title = label;
              if (el.classList.contains("study-week-day"))
                el.setAttribute("aria-label", label);
            });
        }

        function renderStudyMonthStrip() {
          const now = new Date();
          const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
          const dayCount = new Date(
            now.getFullYear(),
            now.getMonth() + 1,
            0,
          ).getDate();
          $("studyMonthLabel").textContent = now.toLocaleDateString([], {
            month: "long",
            year: "numeric",
          });
          studyMonthStrip.replaceChildren();
          for (let day = 1; day <= dayCount; day++) {
            const date = new Date(
              firstDay.getFullYear(),
              firstDay.getMonth(),
              day,
            );
            const key = dateKey(date);
            const cell = document.createElement("span");
            cell.className = "study-day-cell";
            cell.dataset.studyDay = key;
            cell.dataset.level = String(studyLevel(getStudySeconds(key)));
            cell.textContent = String(day);
            cell.title = `${studyDateLabel(key)} · ${formatHM(getStudySeconds(key))} study time`;
            studyMonthStrip.appendChild(cell);
          }
        }

        function renderStudyYearGrid() {
          $("studyYearLabel").textContent = String(studyCalendarYear);
          $("studyNextYear").disabled =
            studyCalendarYear >= new Date().getFullYear();
          const firstOfYear = new Date(studyCalendarYear, 0, 1);
          const firstWeek = new Date(
            studyCalendarYear,
            0,
            1 - firstOfYear.getDay(),
          );
          const lastOfYear = new Date(studyCalendarYear, 11, 31);
          const weekCount =
            Math.ceil((lastOfYear - firstWeek + 86400000) / 604800000);
          const monthLabels = $("studyMonthLabels");
          monthLabels.replaceChildren();
          monthLabels.style.setProperty("--study-week-count", weekCount);
          studyWeekGrid.replaceChildren();
          studyWeekGrid.style.setProperty("--study-week-count", weekCount);

          for (let month = 0; month < 12; month++) {
            const monthStart = new Date(studyCalendarYear, month, 1);
            const nextMonthStart = new Date(studyCalendarYear, month + 1, 1);
            const startWeek = Math.floor(
              (monthStart - firstWeek) / 604800000,
            );
            const nextWeek = Math.min(
              weekCount,
              Math.floor((nextMonthStart - firstWeek) / 604800000),
            );
            const label = document.createElement("span");
            label.className = "study-month-label";
            label.textContent = monthStart.toLocaleDateString([], {
              month: "short",
            });
            label.style.gridColumn = `${startWeek + 1} / span ${Math.max(
              1,
              nextWeek - startWeek,
            )}`;
            monthLabels.appendChild(label);
          }

          for (let week = 0; week < weekCount; week++) {
            const column = document.createElement("div");
            column.className = "study-week-column";
            for (let weekday = 0; weekday < 7; weekday++) {
              const date = new Date(
                firstWeek.getFullYear(),
                firstWeek.getMonth(),
                firstWeek.getDate() + week * 7 + weekday,
              );
              if (date.getFullYear() !== studyCalendarYear) {
                const empty = document.createElement("span");
                empty.className = "study-week-day empty";
                empty.setAttribute("aria-hidden", "true");
                column.appendChild(empty);
                continue;
              }
              const key = dateKey(date);
              const seconds = getStudySeconds(key);
              const button = document.createElement("button");
              button.type = "button";
              button.className = "study-week-day";
              button.dataset.studyDay = key;
              button.dataset.day = key;
              button.dataset.level = String(studyLevel(seconds));
              button.title = `${studyDateLabel(key)} · ${formatHM(seconds)} study time`;
              button.setAttribute(
                "aria-label",
                `${studyDateLabel(key)} · ${formatHM(seconds)} study time`,
              );
              button.setAttribute(
                "aria-pressed",
                String(key === studySelectedDay),
              );
              column.appendChild(button);
            }
            studyWeekGrid.appendChild(column);
          }
          renderStudyDayDetails();
        }

        function renderStudyDayDetails() {
          const heading = $("studyDayHeading");
          const totalEl = $("studyDayTotal");
          const bars = $("studyCourseBars");
          const day = studySelectedDay;
          const coursesWithData = courses.filter(
            (course) => studyWatchByCourse[course.id],
          );
          heading.textContent = `${studyDateLabel(day)} · study time by course`;
          const dayTotal = coursesWithData.reduce(
            (total, course) =>
              total +
              Math.max(
                0,
                Number(studyWatchByCourse[course.id][day]) || 0,
              ),
            0,
          );
          totalEl.textContent = `Total · ${formatHM(dayTotal)}`;
          bars.replaceChildren();

          if (!coursesWithData.length) {
            const message = document.createElement("p");
            message.className = "study-no-data";
            message.textContent =
              "No readable course study history is available for this date.";
            bars.appendChild(message);
            return;
          }

          const values = coursesWithData.map((course) => ({
            course,
            seconds: Math.max(
              0,
              Number(studyWatchByCourse[course.id][day]) || 0,
            ),
          }));
          const maxSeconds = Math.max(...values.map((entry) => entry.seconds), 1);
          values.forEach(({ course, seconds }) => {
            const row = document.createElement("div");
            row.className = "study-course-row";
            const name = document.createElement("span");
            name.className = "study-course-name";
            name.textContent = course.name;
            name.title = course.name;
            const track = document.createElement("div");
            track.className = "study-course-track";
            track.setAttribute("aria-hidden", "true");
            const fill = document.createElement("div");
            fill.className = "study-course-fill";
            fill.style.width = `${(seconds / maxSeconds) * 100}%`;
            track.appendChild(fill);
            const time = document.createElement("span");
            time.className = "study-course-time";
            time.textContent = formatHM(seconds);
            row.append(name, track, time);
            bars.appendChild(row);
          });
        }

        function renderStudyActivity() {
          studyActivity.hidden = courses.length === 0;
          renderStudyMonthStrip();
          if (studyCalendarExpanded) renderStudyYearGrid();
          const includedCount = courses.filter(
            (course) => studyWatchByCourse[course.id],
          ).length;
          $("studyHistoryStatus").textContent = studyHistoryUnavailable.length
            ? `Included ${includedCount} of ${courses.length} courses. Could not read: ${studyHistoryUnavailable.join(", ")}. Reopen those folders to include their history.`
            : `Study time from ${includedCount} loaded course${includedCount === 1 ? "" : "s"}.`;
        }

        async function refreshStudyHistory() {
          const request = ++studyHistoryRequest;
          const byCourse = {};
          const unavailable = [];
          for (const course of courses) {
            if (course.id === activeCourseId) {
              byCourse[course.id] = { ...dailyWatch };
              if (folderProgressSaveBlocked) unavailable.push(course.name);
              continue;
            }
            if (!course.persist || !course.handle) {
              unavailable.push(course.name);
              continue;
            }
            try {
              const permission = await course.handle.queryPermission({
                mode: "read",
              });
              if (permission !== "granted") {
                unavailable.push(course.name);
                continue;
              }
              const result = await loadFolderState(course);
              if (result.status === "missing") {
                byCourse[course.id] = {};
              } else if (result.status === "loaded") {
                byCourse[course.id] = result.state.dailyWatch || {};
              } else {
                unavailable.push(course.name);
                console.warn(
                  `Could not read study history for ${course.name}:`,
                  result.error || result.status,
                );
              }
            } catch (error) {
              unavailable.push(course.name);
              console.warn(
                `Could not read study history for ${course.name}:`,
                error,
              );
            }
          }
          if (request !== studyHistoryRequest) return;
          if (activeCourseId && courses.some((c) => c.id === activeCourseId))
            byCourse[activeCourseId] = { ...dailyWatch };
          studyWatchByCourse = byCourse;
          studyHistoryUnavailable = unavailable;
          renderStudyActivity();
        }

        function renderDashboard() {
          const s = computeStats();
          const course = courses.find((c) => c.id === activeCourseId);
          $("playlistCourseName").textContent = course ? course.name : "Course";
          $("playerTopbarCourse").textContent = course ? course.name : "";
          $("playlistPct").textContent = `${s.pct}%`;
          $("playlistProgressLabel").textContent =
            `Course progress · ${s.completed}/${s.total} videos`;
          $("playlistPct").title =
            "Share of total video length watched (finished videos count in full)";
          $("playlistProgressFill").style.width = `${s.pct}%`;
          $("playlistWatched").textContent = formatHM(s.watchedDuration);
          $("playlistTotal").textContent = formatHM(s.totalDuration);

          const audit = $("durationAudit");
          const recheckBtn = $("recheckDurationsBtn");
          const scanning =
            durationScanState.running &&
            durationScanState.courseId === activeCourseId;
          const missing = Math.max(0, allVideos.length - s.durationKnownCount);
          audit.classList.toggle("warning", !scanning && missing > 0);
          audit.style.cursor = !scanning && missing > 0 ? "pointer" : "default";
          recheckBtn.disabled = scanning || allVideos.length === 0;
          if (!allVideos.length) {
            audit.textContent = "No videos to measure.";
            audit.title = "";
          } else if (scanning) {
            audit.textContent = `Checking durations ${Math.min(durationScanState.checked, durationScanState.total)}/${durationScanState.total} · ${s.durationKnownCount} available so far`;
            audit.title =
              "The total updates as readable video metadata is measured.";
          } else if (missing > 0) {
            audit.textContent = `${s.durationKnownCount}/${allVideos.length} durations available · ${missing} excluded from total`;
            audit.title = allVideos
              .filter(
                (v) => !isValidDuration((progressMap[v.id] || {}).duration),
              )
              .map(
                (v) =>
                  `${v.path || v.name}: ${(progressMap[v.id] || {}).durationError || "duration unavailable"}`,
              )
              .join("\n");
          } else {
            audit.textContent = `Duration metadata verified for all ${allVideos.length} videos.`;
            audit.title =
              "The total is the sum of the duration metadata read from each video file.";
          }
          $("playlistTotalLabel").title =
            missing > 0
              ? `Total includes ${s.durationKnownCount} of ${allVideos.length} videos. ${missing} video(s) with unreadable duration metadata are excluded.`
              : "Sum of the readable durations of all video files.";

          const todaySeconds = getTodayWatchSeconds();
          $("todayWatched").textContent = formatHM(todaySeconds);
          $("dailyGoalLabel").textContent = formatHM(dailyGoalSeconds);
          $("todayProgressFill").style.width =
            `${Math.min(100, dailyGoalSeconds ? (todaySeconds / dailyGoalSeconds) * 100 : 0)}%`;

          if (s.allCompleted && !celebrated) {
            celebrated = true;
            showToast("🎉 Course complete — nicely done!", 4200);
          }
        }

        function getCourseRelativeParts(item) {
          const parts = (item.path || item.name).split("/").filter(Boolean);
          // Folder-picker paths are already relative to the selected course. The
          // fallback directory input includes the course root as its first segment.
          const course = courses.find((c) => c.id === activeCourseId);
          if (course && parts.length > 1 && parts[0] === course.name)
            parts.shift();
          return parts;
        }

        function getModuleName(item) {
          const parts = getCourseRelativeParts(item);
          return parts.length > 1 ? parts[0] : "Course materials";
        }

        function getModuleStats(moduleName) {
          const videos = allVideos.filter(
            (v) => getModuleName(v) === moduleName,
          );
          const documents = allDocuments.filter(
            (v) => getModuleName(v) === moduleName,
          );
          let completed = 0;
          let totalDuration = 0;
          let watchedDuration = 0;
          let durationCount = 0;

          videos.forEach((video) => {
            const p = progressMap[video.id] || {};
            const durationKnown = isValidDuration(p.duration);
            const duration = durationKnown ? p.duration : 0;
            if (durationKnown) {
              durationCount++;
              totalDuration += duration;
            }
            const status = getStatus(video.id);
            if (status === "completed") {
              completed++;
              if (durationKnown) watchedDuration += duration;
            } else if (status === "watching" && durationKnown) {
              const currentTime = Number.isFinite(p.currentTime)
                ? Math.max(0, p.currentTime)
                : 0;
              watchedDuration += Math.min(currentTime, duration);
            }
          });

          const total = videos.length;
          const pct = total ? Math.round((completed / total) * 100) : 0;
          return {
            videos,
            documents,
            total,
            completed,
            remaining: Math.max(0, total - completed),
            pct,
            totalDuration,
            watchedDuration,
            durationCount,
          };
        }

        function renderVideoList() {
          const q = searchQuery.trim().toLowerCase();
          const filteredVideos = allVideos.filter((v) => {
            if (
              q &&
              !v.name.toLowerCase().includes(q) &&
              !v.path.toLowerCase().includes(q)
            )
              return false;
            if (currentFilter !== "all" && getStatus(v.id) !== currentFilter)
              return false;
            return true;
          });
          // Documents are included in All. Completed/Remaining filters apply only to videos.
          const filteredDocuments =
            currentFilter === "all"
              ? allDocuments.filter((v) => {
                  return (
                    !q ||
                    v.name.toLowerCase().includes(q) ||
                    v.path.toLowerCase().includes(q)
                  );
                })
              : [];
          const filtered = [
            ...filteredVideos.map((item) => ({ ...item, listType: "video" })),
            ...filteredDocuments.map((item) => ({
              ...item,
              listType: "document",
            })),
          ].sort((a, b) => naturalCompare(a.path, b.path));

          const prevListScroll = videoListEl.scrollTop;
          videoListEl.innerHTML = "";
          if (!filtered.length) {
            const div = document.createElement("div");
            div.className = "empty-list";
            if (q) div.textContent = "No videos or files match your search.";
            else if (currentFilter !== "all")
              div.textContent = "No videos match this filter.";
            else
              div.textContent =
                "No supported videos, PDFs, TXT, or Markdown files found in this folder.";
            videoListEl.appendChild(div);
            return;
          }

          // Render each top-level course folder as a collapsible module section.
          const groups = new Map();
          filtered.forEach((item) => {
            const groupName = getModuleName(item);
            if (!groups.has(groupName)) groups.set(groupName, []);
            groups.get(groupName).push(item);
          });

          // While searching or filtering, show matches even inside collapsed modules.
          const forceOpen = !!q || currentFilter !== "all";
          const icons = { completed: "✅", watching: "▶", remaining: "⬜" };
          groups.forEach((items, groupName) => {
            // Module progress is always based on all videos in that module, not the
            // current search/filter result. Documents never affect the video count.
            const moduleStats = getModuleStats(groupName);
            const group = document.createElement("details");
            group.className = "module-group";
            group.open = forceOpen || expandedModules.has(groupName);
            group.addEventListener("toggle", () => {
              if (forceOpen) return;
              if (group.open) expandedModules.add(groupName);
              else expandedModules.delete(groupName);
            });

            const heading = document.createElement("summary");
            heading.className = "module-heading";
            const name = document.createElement("span");
            name.className = "module-heading-name";
            name.textContent = groupName;
            heading.appendChild(name);
            if (moduleStats.total > 0) {
              const count = document.createElement("span");
              count.className = "module-heading-progress-label";
              count.textContent = `${moduleStats.completed}/${moduleStats.total}`;
              count.title = `${moduleStats.completed} watched out of ${moduleStats.total} videos`;
              heading.appendChild(count);
            }
            group.appendChild(heading);

            const contents = document.createElement("div");
            contents.className = "module-items";
            items.forEach((item) => {
              const row = document.createElement("div");
              row.className =
                "video-row" +
                (item.listType === "document" ? " resource-row" : "") +
                (item.id === currentVideoId || item.id === currentDocumentId
                  ? " active"
                  : "");
              row.setAttribute("role", "button");
              row.tabIndex = 0;
              row.dataset.id = item.id;
              const parts = getCourseRelativeParts(item);
              const subfolder =
                parts.length > 2 ? parts.slice(1, -1).join(" / ") : "";

              if (item.listType === "document") {
                const extLabel = item.ext.toUpperCase();
                row.innerHTML = `
            <span class="status-icon">${item.ext === "pdf" ? "📕" : "📄"}</span>
            <div class="row-main">
              <div class="row-name">${escapeHtml(item.name)}</div>
              <div class="row-meta">
                ${subfolder ? `<span class="row-dur">${escapeHtml(subfolder)}</span>` : ""}
                <span class="file-type-tag">${escapeHtml(extLabel)}</span>
                <span class="row-dur">Open to read</span>
              </div>
            </div>
          `;
                row.title = `Open ${item.path}`;
                row.addEventListener("click", () => openDocument(item.id));
                row.addEventListener("keydown", (e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    openDocument(item.id);
                  }
                });
              } else {
                const p = progressMap[item.id] || {};
                const status = getStatus(item.id);
                const pct =
                  status === "watching" && p.duration
                    ? Math.min(100, (p.currentTime / p.duration) * 100)
                    : 0;
                row.innerHTML = `
            <span class="status-icon">${icons[status]}</span>
            <div class="row-main">
              <div class="row-name">${escapeHtml(item.name)}</div>
              <div class="row-meta">
                ${subfolder ? `<span class="row-dur">${escapeHtml(subfolder)}</span>` : ""}
                ${status === "watching" ? `<div class="row-progress"><div style="width:${pct}%"></div></div>` : ""}
                <span class="row-dur" title="${escapeHtml(p.durationError || (isValidDuration(p.duration) ? "Duration read from video metadata" : "Duration not measured yet"))}">${isValidDuration(p.duration) ? formatDuration(p.duration) : p.durationStatus === "unavailable" ? "N/A" : "…"}</span>
              </div>
            </div>
          `;
                row.addEventListener("click", () => openVideo(item.id));
                row.addEventListener("keydown", (e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    openVideo(item.id);
                  }
                });
              }
              contents.appendChild(row);
            });
            group.appendChild(contents);
            videoListEl.appendChild(group);
          });
          // Keep the playlist where it was instead of jumping to the top on every refresh.
          videoListEl.scrollTop = prevListScroll;
        }

        function scrollListRowIntoView(id) {
          const row = Array.from(videoListEl.querySelectorAll(".video-row")).find(
            (r) => r.dataset.id === id,
          );
          if (!row) return;
          const viewTop = videoListEl.scrollTop;
          const viewBottom = viewTop + videoListEl.clientHeight;
          if (
            row.offsetTop < viewTop + 50 ||
            row.offsetTop + row.offsetHeight > viewBottom
          )
            videoListEl.scrollTop = Math.max(
              0,
              row.offsetTop - videoListEl.clientHeight / 3,
            );
        }

        /* ================= Document viewer ================= */
        async function openDocument(id) {
          const item = allDocuments.find((x) => x.id === id);
          if (!item) return;
          const request = ++openVideoRequest;
          let file;
          try {
            file = await getFile(item);
          } catch (e) {
            if (request === openVideoRequest)
              showToast(
                "Could not open this document. Check that the file still exists and folder access is available.",
              );
            return;
          }
          if (request !== openVideoRequest || !file) return;

          // Stop any playing video and release its object URL before showing a document.
          currentVideoId = null;
          lastTrackedPlayerTime = null;
          try {
            player.pause();
          } catch (_) {}
          player.removeAttribute("src");
          try {
            player.load();
          } catch (_) {}
          if (currentVideoUrl) {
            URL.revokeObjectURL(currentVideoUrl);
            currentVideoUrl = null;
          }
          closeDocumentViewer();

          currentDocumentId = id;
          const ext = item.ext;
          let displayFile = file;
          if (ext === "pdf" && file.type !== "application/pdf")
            displayFile = file.slice(0, file.size, "application/pdf");
          if (ext !== "pdf" && !file.type)
            displayFile = file.slice(0, file.size, "text/plain;charset=utf-8");
          currentDocumentUrl = URL.createObjectURL(displayFile);

          $("documentTitle").textContent = item.name;
          $("documentPath").textContent = item.path;
          $("openDocumentTab").href = currentDocumentUrl;
          $("downloadDocument").href = currentDocumentUrl;
          $("downloadDocument").download = item.name;
          $("openDocumentTab").hidden = false;
          $("downloadDocument").hidden = false;

          playerEmpty.hidden = true;
          playerWrap.hidden = true;
          documentWrap.hidden = false;
          pdfFrame.hidden = true;
          textDocument.hidden = true;
          textDocument.replaceChildren();

          if (ext === "pdf") {
            pdfFrame.hidden = false;
            pdfFrame.src = currentDocumentUrl;
          } else {
            try {
              const contents = await file.text();
              if (request !== openVideoRequest || currentDocumentId !== id)
                return;
              appendTextWithLinks(textDocument, contents);
              textDocument.hidden = false;
            } catch (e) {
              if (request === openVideoRequest && currentDocumentId === id) {
                textDocument.textContent = `Could not read this text file. ${e && e.message ? e.message : ""}`;
                textDocument.hidden = false;
              }
            }
          }

          nextVideoBtn.disabled = true;
          updateMarkCompleteBtn();
          renderVideoList();
          documentWrap.scrollIntoView({ behavior: "smooth", block: "nearest" });
          showToast(
            ext === "pdf"
              ? "PDF opened in the tracker."
              : "Text file opened in the tracker.",
            1700,
          );
        }

        /* ================= Player ================= */
        async function openVideo(id) {
          const v = allVideos.find((x) => x.id === id);
          if (!v) return;

          const request = ++openVideoRequest;
          let file;
          try {
            file = await getFile(v);
          } catch (e) {
            if (request === openVideoRequest)
              showToast(
                "⚠️ Could not open this file — it may have moved or permission may be missing.",
              );
            return;
          }
          // Ignore an older file request if another item was clicked while it was loading.
          if (request !== openVideoRequest || !file) return;

          closeDocumentViewer();
          // Stop the previous media and release its object URL before switching sources.
          currentVideoId = null;
          lastTrackedPlayerTime = null;
          try {
            player.pause();
          } catch (_) {}
          player.removeAttribute("src");
          try {
            player.load();
          } catch (_) {}
          if (currentVideoUrl) {
            URL.revokeObjectURL(currentVideoUrl);
            currentVideoUrl = null;
          }

          const mediaFile = mediaFileForBrowser(file, v.name);
          const url = URL.createObjectURL(mediaFile);
          currentVideoUrl = url;
          currentVideoId = id;
          $("playerTitle").textContent = v.name;
          playerEmpty.hidden = true;
          playerWrap.hidden = false;

          const onMeta = () => {
            player.removeEventListener("loadedmetadata", onMeta);
            player.removeEventListener("error", onError);
            if (request !== openVideoRequest || currentVideoId !== id) return;
            player.playbackRate = playbackSpeed;

            const p = (progressMap[id] = progressMap[id] || {});
            if (isValidDuration(player.duration)) {
              // The active player's metadata is authoritative for this exact file.
              p.duration = player.duration;
              p.durationStatus = "available";
              delete p.durationError;
            }
            if (
              isValidDuration(player.duration) &&
              Number.isFinite(p.currentTime) &&
              p.currentTime > 0 &&
              !p.completed &&
              p.currentTime < player.duration - 1
            ) {
              try {
                player.currentTime = p.currentTime;
              } catch (_) {}
            }
            updateMarkCompleteBtn();
            updateNextVideoBtn();
            updatePlayerProgressLabel();
            saveProgressNow();
            renderDashboard();
          };
          const onError = () => {
            player.removeEventListener("loadedmetadata", onMeta);
            if (request === openVideoRequest && currentVideoId === id) {
              const message = playbackErrorMessage(file, player.error);
              showToast("⚠️ " + message, 7500);
              $("playerTitle").title = message;
            }
          };

          player.addEventListener("loadedmetadata", onMeta);
          player.addEventListener("error", onError, { once: true });
          player.src = url;
          // load() resets playbackRate to defaultPlaybackRate, so set that first.
          player.defaultPlaybackRate = playbackSpeed;
          player.playbackRate = playbackSpeed;
          player.load();
          player.play().catch(() => {
            // Autoplay may be blocked. If the media element already reports a decode/load
            // error, let its error handler show the real diagnosis instead of masking it.
            if (
              request === openVideoRequest &&
              currentVideoId === id &&
              !player.error
            ) {
              showToast(
                "Video selected. Press Play if it did not start automatically.",
                3200,
              );
            }
          });

          updateMarkCompleteBtn();
          updateNextVideoBtn();
          expandedModules.add(getModuleName(v));
          renderVideoList();
          scrollListRowIntoView(id);
          playerWrap.scrollIntoView({ behavior: "smooth", block: "nearest" });
          // Focus the media element so the study keyboard shortcuts work immediately after selecting a lecture.
          try {
            player.focus({ preventScroll: true });
          } catch (_) {
            try {
              player.focus();
            } catch (__) {}
          }
        }

        function seekBy(seconds) {
          if (!currentVideoId || !Number.isFinite(player.currentTime)) return;
          const current = Math.max(0, player.currentTime || 0);
          const upperBound = isValidDuration(player.duration)
            ? player.duration
            : Number.MAX_SAFE_INTEGER;
          try {
            player.currentTime = Math.min(
              upperBound,
              Math.max(0, current + seconds),
            );
          } catch (_) {
            return;
          }
          lastTrackedPlayerTime = null; // Seeking must not count as watched time.
          updatePlayerProgressLabel();
        }

        function toggleFullscreen() {
          if (!currentVideoId) return;
          try {
            if (document.fullscreenElement || document.webkitFullscreenElement) {
              (document.exitFullscreen || document.webkitExitFullscreen).call(
                document,
              );
              return;
            }
            const request =
              stage.requestFullscreen || stage.webkitRequestFullscreen;
            if (!request) {
              showToast("Fullscreen is not supported in this browser.");
              return;
            }
            const result = request.call(stage);
            if (result && typeof result.catch === "function")
              result.catch(() => showToast("The browser blocked fullscreen."));
          } catch (_) {
            showToast("The browser blocked fullscreen.");
          }
        }

        function setPlaybackSpeed(speed, announce = true) {
          if (!PLAYBACK_SPEEDS.includes(Number(speed))) return;
          playbackSpeed = Number(speed);
          try {
            player.defaultPlaybackRate = playbackSpeed;
            player.playbackRate = playbackSpeed;
          } catch (_) {}
          writePreference(PLAYBACK_SPEED_KEY, playbackSpeed);
          updatePlayerProgressLabel();
          vcUpdate();
          if (announce) showToast(`Playback speed: ${playbackSpeed}×`, 1200);
        }

        function stepPlaybackSpeed(direction) {
          const currentIndex = PLAYBACK_SPEEDS.indexOf(playbackSpeed);
          const nextIndex = Math.max(
            0,
            Math.min(PLAYBACK_SPEEDS.length - 1, currentIndex + direction),
          );
          if (nextIndex !== currentIndex)
            setPlaybackSpeed(PLAYBACK_SPEEDS[nextIndex]);
        }

        function updateMarkCompleteBtn() {
          const p = progressMap[currentVideoId] || {};
          markCompleteBtn.classList.toggle("is-completed", !!p.completed);
          markCompleteBtn.textContent = p.completed
            ? "✅ Completed"
            : "✅ Mark as completed";
        }

        function updateNextVideoBtn() {
          const index = allVideos.findIndex((v) => v.id === currentVideoId);
          const hasNext = index >= 0 && index < allVideos.length - 1;
          nextVideoBtn.disabled = !hasNext;
          nextVideoBtn.title = hasNext
            ? `Play next: ${allVideos[index + 1].name}`
            : "No next video";
        }

        function playNextVideo() {
          const index = allVideos.findIndex((v) => v.id === currentVideoId);
          if (index < 0) return;
          const next = allVideos[index + 1];
          if (!next) {
            showToast("🎉 This is the last video in the course.");
            updateNextVideoBtn();
            return;
          }
          openVideo(next.id);
        }

        function updatePlayerProgressLabel() {
          if (!currentVideoId || !player.duration) {
            $("playerProgress").textContent = "";
            return;
          }
          $("playerProgress").textContent =
            `${formatDuration(player.currentTime)} / ${formatDuration(player.duration)}` +
            (playbackSpeed !== 1 ? ` · ${playbackSpeed}×` : "");
        }

        player.addEventListener("timeupdate", () => {
          if (!currentVideoId) return;
          const nowTime = player.currentTime;
          if (!player.paused && lastTrackedPlayerTime !== null) {
            const delta = nowTime - lastTrackedPlayerTime;
            // Count only normal forward playback. Seeking/jumps are ignored.
            if (delta > 0 && delta <= 5)
              addTodayWatch(delta / (player.playbackRate || 1));
          }
          lastTrackedPlayerTime = nowTime;

          const p = (progressMap[currentVideoId] =
            progressMap[currentVideoId] || {});
          if (Number.isFinite(nowTime) && nowTime >= 0) p.currentTime = nowTime;
          if (isValidDuration(player.duration)) {
            p.duration = player.duration;
            p.durationStatus = "available";
            delete p.durationError;
          }
          p.lastWatched = Date.now();
          if (
            !p.completed &&
            isValidDuration(p.duration) &&
            player.currentTime / p.duration >= COMPLETE_THRESHOLD
          ) {
            p.completed = true;
            updateMarkCompleteBtn();
            renderVideoList();
            renderDashboard();
          }
          updatePlayerProgressLabel();
          scheduleSave();
        });

        player.addEventListener("seeking", () => {
          lastTrackedPlayerTime = null;
        });
        player.addEventListener("pause", () => {
          lastTrackedPlayerTime = null;
          saveProgressNow();
          renderVideoList();
          renderDashboard();
        });
        player.addEventListener("ended", () => {
          lastTrackedPlayerTime = null;
          const endedVideoId = currentVideoId;
          const p = (progressMap[endedVideoId] =
            progressMap[endedVideoId] || {});
          p.completed = true;
          saveProgressNow();
          updateMarkCompleteBtn();
          updateNextVideoBtn();
          renderAll();

          showEndScreen(endedVideoId);
        });

        markCompleteBtn.addEventListener("click", () => {
          if (!currentVideoId) return;
          const p = (progressMap[currentVideoId] =
            progressMap[currentVideoId] || {});
          p.completed = !p.completed;
          if (!p.completed) p.currentTime = 0;
          saveProgressNow();
          updateMarkCompleteBtn();
          renderAll();
        });

        nextVideoBtn.addEventListener("click", playNextVideo);
        fullscreenBtn.addEventListener("click", () => {
          toggleFullscreen();
          // Hand focus back to the video so keyboard shortcuts keep working.
          try {
            player.focus({ preventScroll: true });
          } catch (_) {}
        });
        continueBtn.addEventListener("click", () => {
          const id = continueBtn.dataset.videoId;
          if (id) openVideo(id);
        });
        // Remember volume and mute across lectures and sessions.
        player.addEventListener("volumechange", () => {
          writePreference(VOLUME_KEY, player.volume);
          writePreference(MUTED_KEY, player.muted);
        });

        /* ---- Slim overlay controls (shown only when the mouse is in the bottom strip) ---- */
        let vcDragging = false;
        let vcScrubbing = false;
        function vcShow(on) {
          vcBar.classList.toggle("show", on);
        }
        function vcUpdate() {
          const d = player.duration;
          const t = player.currentTime || 0;
          vcTime.textContent = `${formatDuration(t)} / ${isValidDuration(d) ? formatDuration(d) : "--:--"}`;
          if (!vcScrubbing && isValidDuration(d))
            vcSeek.value = String(Math.round((t / d) * 1000));
          vcSpeed.hidden = playbackSpeed === 1;
          vcSpeed.textContent = `${playbackSpeed}×`;
          vcPlay.textContent = player.paused ? "▶" : "⏸";
          const silent = player.muted || player.volume === 0;
          vcMute.textContent = silent ? "🔇" : "🔊";
          vcVolume.value = String(player.muted ? 0 : player.volume);
        }
        [
          "timeupdate",
          "play",
          "pause",
          "ended",
          "loadedmetadata",
          "durationchange",
          "volumechange",
        ].forEach((evt) => player.addEventListener(evt, vcUpdate));

        stage.addEventListener("mousemove", (e) => {
          const r = stage.getBoundingClientRect();
          vcShow(vcDragging || e.clientY >= r.bottom - 90);
        });
        stage.addEventListener("mouseleave", () => {
          if (!vcDragging) vcShow(false);
        });
        vcBar.addEventListener("pointerdown", () => {
          vcDragging = true;
        });
        document.addEventListener("pointerup", () => {
          if (!vcDragging) return;
          vcDragging = false;
          vcScrubbing = false;
          if (!stage.matches(":hover")) vcShow(false);
          // Hand focus back to the video so keyboard shortcuts keep working.
          try {
            player.focus({ preventScroll: true });
          } catch (_) {}
        });

        function togglePlayPause() {
          if (!currentVideoId) return;
          if (player.paused || player.ended) {
            if (player.ended) {
              try {
                player.currentTime = 0;
              } catch (_) {}
            }
            const r = player.play();
            if (r && typeof r.catch === "function") r.catch(() => {});
          } else {
            player.pause();
          }
        }
        vcPlay.addEventListener("click", togglePlayPause);
        player.addEventListener("click", togglePlayPause);
        player.addEventListener("dblclick", toggleFullscreen);
        $("vcFullscreen").addEventListener("click", toggleFullscreen);
        vcSeek.addEventListener("input", () => {
          const d = player.duration;
          if (!isValidDuration(d)) return;
          vcScrubbing = true;
          try {
            player.currentTime = (Number(vcSeek.value) / 1000) * d;
          } catch (_) {}
          lastTrackedPlayerTime = null; // Scrubbing must not count as watched time.
          vcUpdate();
        });
        vcSeek.addEventListener("change", () => {
          vcScrubbing = false;
        });
        vcVolume.addEventListener("input", () => {
          const v = Number(vcVolume.value);
          player.volume = v;
          player.muted = v === 0;
        });
        vcMute.addEventListener("click", () => {
          if (player.muted || player.volume === 0) {
            player.muted = false;
            if (player.volume === 0) player.volume = 0.5;
          } else {
            player.muted = true;
          }
        });
        vcUpdate();

        /* ---- End-of-video screen: Next button (and 3s auto-play countdown) ---- */
        let endTimer = null;
        function hideEndScreen() {
          clearInterval(endTimer);
          endTimer = null;
          endScreen.hidden = true;
        }
        function showEndScreen(endedId) {
          clearInterval(endTimer);
          endTimer = null;
          const index = allVideos.findIndex((v) => v.id === endedId);
          const next = index >= 0 ? allVideos[index + 1] : null;
          endScreen.hidden = false;
          endCount.hidden = true;
          endCancelBtn.hidden = true;
          if (!next) {
            endTitle.textContent = "🎉 That was the last video in the course";
            endNextBtn.hidden = true;
            return;
          }
          endTitle.textContent = "Lecture finished";
          endNextBtn.textContent = `▶ Next: ${next.name}`;
          endNextBtn.dataset.videoId = next.id;
          endNextBtn.hidden = false;
          if (!autoPlayNext) return;
          let seconds = 3;
          endCount.textContent = `Playing next in ${seconds}s`;
          endCount.hidden = false;
          endCancelBtn.hidden = false;
          endTimer = setInterval(() => {
            seconds--;
            if (seconds > 0) {
              endCount.textContent = `Playing next in ${seconds}s`;
              return;
            }
            clearInterval(endTimer);
            endTimer = null;
            if (currentVideoId === endedId && player.ended) openVideo(next.id);
            else hideEndScreen();
          }, 1000);
        }
        endNextBtn.addEventListener("click", () => {
          const id = endNextBtn.dataset.videoId;
          if (id) openVideo(id);
        });
        endCancelBtn.addEventListener("click", () => {
          clearInterval(endTimer);
          endTimer = null;
          endCount.hidden = true;
          endCancelBtn.hidden = true;
        });
        endReplayBtn.addEventListener("click", () => {
          hideEndScreen();
          try {
            player.currentTime = 0;
          } catch (_) {}
          const r = player.play();
          if (r && typeof r.catch === "function") r.catch(() => {});
          try {
            player.focus({ preventScroll: true });
          } catch (_) {}
        });
        ["play", "seeking", "loadstart", "emptied"].forEach((evt) =>
          player.addEventListener(evt, hideEndScreen),
        );
        autoPlayNextToggle.addEventListener("change", () => {
          autoPlayNext = autoPlayNextToggle.checked;
          writePreference(AUTO_PLAY_NEXT_KEY, autoPlayNext);
          showToast(
            autoPlayNext
              ? "Auto-play next enabled."
              : "Auto-play next disabled.",
            1500,
          );
        });

        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "hidden" && activeCourseId) {
            if (saveTimer) {
              clearTimeout(saveTimer);
              saveTimer = null;
            }
            saveProgressNow({ markDirty: false });
          } else if (document.visibilityState === "visible") {
            reconcileWithFolder();
          }
        });
        window.addEventListener("focus", () => reconcileWithFolder());
        window.addEventListener("pagehide", () => {
          if (activeCourseId)
            void saveProgressNow({ markDirty: false, quiet: true });
        });

        window.addEventListener("beforeunload", (e) => {
          // Warn only when the latest save actually failed (progress would be lost).
          if (lastSaveFailed) {
            e.preventDefault();
            e.returnValue = "";
          }
          // Best-effort final folder write. Regular autosaves and pause/visibility saves
          // limit the amount of progress at risk because browsers do not await unload work.
          if (saveTimer) {
            clearTimeout(saveTimer);
            saveTimer = null;
          }
          if (activeCourseId)
            void saveProgressNow({ markDirty: false, quiet: true });
          if (currentVideoUrl) {
            URL.revokeObjectURL(currentVideoUrl);
            currentVideoUrl = null;
          }
          if (currentDocumentUrl) {
            URL.revokeObjectURL(currentDocumentUrl);
            currentDocumentUrl = null;
          }
        });

        $("dailyGoalBtn").addEventListener("click", () => {
          const currentMinutes = Math.max(1, Math.round(dailyGoalSeconds / 60));
          const input = prompt(
            "Daily learning goal (minutes):",
            String(currentMinutes),
          );
          if (input === null) return;
          const minutes = Number(input);
          if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 24 * 60) {
            showToast("Please enter a goal between 1 and 1440 minutes.");
            return;
          }
          dailyGoalSeconds = Math.round(minutes * 60);
          goalChangedLocally = true;
          saveProgressNow();
          renderDashboard();
        });

        $("recheckDurationsBtn").addEventListener("click", () => {
          if (!activeCourseId || durationScanState.running) return;
          ensureDurations(allVideos, true);
        });

        $("durationAudit").addEventListener("click", () => {
          const unreadable = allVideos.filter(
            (v) => !isValidDuration((progressMap[v.id] || {}).duration),
          );
          if (!unreadable.length) return;
          const report = unreadable
            .map((v) => {
              const p = progressMap[v.id] || {};
              return `• ${v.path || v.name}\n  ${p.durationError || "Duration metadata unavailable"}`;
            })
            .join("\n");
          alert(
            `These videos are excluded from the total because a finite duration could not be read:\n\n${report}\n\nThis does not automatically mean the downloads are broken. The browser may not support the container/codec, or the file may be incomplete. Click Recheck to try again.`,
          );
        });

        /* ================= Playlist/sidebar toggle ================= */
        function setSidebarHidden(hidden) {
          sidebarHidden = hidden;
          mainSectionEl.classList.toggle("sidebar-hidden", hidden);
          const bar = $("playerTopbar");
          if (bar) bar.hidden = !hidden;
        }

        $("toggleSidebarBtn").addEventListener("click", () => {
          setSidebarHidden(false);
        });
        $("hideSidebarBtn").addEventListener("click", () => {
          setSidebarHidden(true);
        });

        studyMonthTrigger.addEventListener("click", async () => {
          studyCalendarExpanded = !studyCalendarExpanded;
          studyCalendarPanel.hidden = !studyCalendarExpanded;
          studyMonthTrigger.setAttribute(
            "aria-expanded",
            String(studyCalendarExpanded),
          );
          if (studyCalendarExpanded) {
            renderStudyYearGrid();
            await refreshStudyHistory();
          }
        });
        $("studyPreviousYear").addEventListener("click", () => {
          studyCalendarYear--;
          studySelectedDay = `${studyCalendarYear}-01-01`;
          renderStudyYearGrid();
        });
        $("studyNextYear").addEventListener("click", () => {
          if (studyCalendarYear >= new Date().getFullYear()) return;
          studyCalendarYear++;
          studySelectedDay = `${studyCalendarYear}-01-01`;
          renderStudyYearGrid();
        });
        studyWeekGrid.addEventListener("click", (event) => {
          const button = event.target.closest("[data-day]");
          if (!button) return;
          studySelectedDay = button.dataset.day;
          studyWeekGrid
            .querySelectorAll("[data-day]")
            .forEach((dayButton) =>
              dayButton.setAttribute(
                "aria-pressed",
                String(dayButton === button),
              ),
            );
          renderStudyDayDetails();
        });

        // Capture playback shortcuts before the browser's native <video> controls.
        // This prevents Space/Arrow keys from being handled twice (once by this app and
        // once by Chrome's media controls), which can make pause/play appear unreliable.
        document.addEventListener(
          "keydown",
          (e) => {
            const target = e.target;

            // Keep the existing sidebar shortcut behavior.
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
              e.preventDefault();
              e.stopImmediatePropagation();
              setSidebarHidden(!sidebarHidden);
              return;
            }

            const isInteractiveTarget =
              target instanceof HTMLElement &&
              target.closest(
                'input, textarea, select, button, a, [contenteditable="true"], [role="button"]',
              );

            // Do not steal keyboard input from fields, links, or buttons. In particular,
            // Space should still activate focused playlist rows and ordinary buttons.
            if (isInteractiveTarget) return;

            if (!currentVideoId || e.ctrlKey || e.metaKey || e.altKey) return;

            const key = e.key.toLowerCase();
            const isSpace = e.code === "Space" || e.key === " ";
            const isToggleKey = isSpace || key === "k";
            const isBackKey = key === "arrowleft" || key === "j";
            const isForwardKey = key === "arrowright" || key === "l";
            const isSlowerKey = key === "[";
            const isFasterKey = key === "]";
            const isFullscreenKey = key === "f";
            const isNextKey = key === "n" && !endScreen.hidden;

            if (
              !(
                isToggleKey ||
                isBackKey ||
                isForwardKey ||
                isSlowerKey ||
                isFasterKey ||
                isFullscreenKey ||
                isNextKey
              )
            )
              return;

            // Handle media shortcuts exactly once. Capture phase + immediate propagation
            // stop prevents native video controls or another listener from duplicating them.
            e.preventDefault();
            e.stopImmediatePropagation();

            // Holding Space/K must not rapidly toggle play/pause on repeated keydown events.
            if ((isToggleKey || isFullscreenKey) && e.repeat) return;

            if (isToggleKey) {
              if (player.paused || player.ended) {
                if (player.ended) {
                  try {
                    player.currentTime = 0;
                  } catch (_) {}
                }
                const playResult = player.play();
                if (playResult && typeof playResult.catch === "function") {
                  playResult.catch(() =>
                    showToast(
                      "Press Play on the video controls to resume.",
                      1800,
                    ),
                  );
                }
              } else {
                player.pause();
              }
            } else if (isBackKey) {
              seekBy(-10);
            } else if (isForwardKey) {
              seekBy(10);
            } else if (isSlowerKey) {
              stepPlaybackSpeed(-1);
            } else if (isFasterKey) {
              stepPlaybackSpeed(1);
            } else if (isFullscreenKey) {
              toggleFullscreen();
            } else if (isNextKey) {
              const id = endNextBtn.dataset.videoId;
              if (id) openVideo(id);
            }
          },
          true,
        );

        /* ================= Search & filter ================= */
        $("searchInput").addEventListener("input", (e) => {
          searchQuery = e.target.value;
          renderVideoList();
        });
        document.querySelectorAll(".filter-tabs button").forEach((btn) => {
          btn.addEventListener("click", () => {
            document
              .querySelectorAll(".filter-tabs button")
              .forEach((b) => b.classList.remove("active"));
            btn.classList.add("active");
            currentFilter = btn.dataset.filter;
            renderVideoList();
          });
        });

        /* ================= Boot: restore saved courses ================= */
        async function boot() {
          if (!fsAccessSupported) {
            renderCourseBar();
            return;
          }
          try {
            const saved = await idbGetAllFolders();
            courses = saved
              .sort((a, b) => a.addedAt - b.addedAt)
              .map((f) => ({
                id: f.id,
                name: f.name,
                handle: f.handle,
                persist: true,
                addedAt: f.addedAt,
              }));
          } catch (e) {
            courses = [];
          }

          renderCourseBar();
          await refreshStudyHistory();

          const lastId = localStorage.getItem(ACTIVE_COURSE_KEY);
          const lastCourse = courses.find((c) => c.id === lastId);
          if (lastCourse) {
            try {
              const perm = await lastCourse.handle.queryPermission({
                mode: "readwrite",
              });
              if (perm === "granted") {
                await selectCourse(lastCourse.id);
              } else {
                // Browsers require a user gesture to request folder permission. The
                // course chip remains available; clicking it re-authorizes access and
                // then reads the folder JSON via selectCourse -> loadProgress.
                placeholder.textContent = `Click “${lastCourse.name}” above to reopen the folder and reload its saved progress.`;
                setProgressSyncStatus(
                  "warning",
                  "Click the course name to restore folder access",
                );
                showToast(
                  "Click the course name to restore its folder progress after granting permission.",
                  5200,
                );
              }
            } catch (e) {
              placeholder.textContent = `Click “${lastCourse.name}” above to reopen the folder and reload its saved progress.`;
              setProgressSyncStatus(
                "warning",
                "Reopen the course to restore folder access",
              );
              console.warn(
                "Could not auto-restore last course; manual folder selection is needed.",
                e,
              );
            }
          }
        }

        document.title = "Video Learning Tracker v25";
        boot();
      })();
