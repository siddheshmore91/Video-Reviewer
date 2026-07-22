(function () {
  "use strict";

  const CATEGORIES = ["Subtitle", "Translation", "Audio", "Animation", "Timing", "Graphics",
    "Branding", "Overlay", "Typography", "Color", "Voice Over", "Sync", "Other"];
  const SEVERITIES = ["Low", "Medium", "High", "Critical"];
  const STORAGE_KEY = "videoQaReviewer.project.v1";
  const DRIFT_TOLERANCE_SEC = 0.15;

  const el = (id) => document.getElementById(id);

  const sourceVideo = el("sourceVideo");
  const targetVideo = el("targetVideo");
  const sourcePanel = el("sourcePanel");
  const targetPanel = el("targetPanel");

  const playPauseBtn = el("playPauseBtn");
  const stopBtn = el("stopBtn");
  const restartBtn = el("restartBtn");
  const prevFrameBtn = el("prevFrameBtn");
  const nextFrameBtn = el("nextFrameBtn");
  const speedSelect = el("speedSelect");
  const timecodeReadout = el("timecodeReadout");
  const frameReadout = el("frameReadout");
  const syncReadout = el("syncReadout");
  const timelineSlider = el("timelineSlider");
  const timelineFill = el("timelineFill");
  const timelinePins = el("timelinePins");
  const screenshotBtn = el("screenshotBtn");
  const addCommentBtn = el("addCommentBtn");

  const commentsList = el("commentsList");
  const emptyHint = el("emptyHint");
  const searchInput = el("searchInput");
  const filterBtn = el("filterBtn");
  const filterPopover = el("filterPopover");
  const categoryFilter = el("categoryFilter");
  const severityFilter = el("severityFilter");
  const clearFiltersBtn = el("clearFiltersBtn");

  const projectNameInput = el("projectName");
  const exportCsvBtn = el("exportCsvBtn");
  const exportJsonBtn = el("exportJsonBtn");
  const settingsBtn = el("settingsBtn");

  const modalBackdrop = el("commentModalBackdrop");
  const modalContext = el("modalContext");
  const modalCategory = el("modalCategory");
  const modalSeverity = el("modalSeverity");
  const modalReviewer = el("modalReviewer");
  const modalText = el("modalText");
  const modalSaveBtn = el("modalSaveBtn");
  const modalCancelBtn = el("modalCancelBtn");

  let state = {
    projectName: "Untitled Project",
    reviewerName: "",
    assumedFps: 30,
    comments: []
  };

  let pendingCapture = null; // { timestamp, frameNumber } captured when the Add Comment modal opened
  let isUserSeeking = false;
  let referenceVideo = null; // whichever of source/target currently drives the timeline

  // ==================== PERSISTENCE ====================
  // Only comments/settings are persisted - a browser can't re-open a local
  // video file across a reload without the user re-picking it (no filesystem
  // access), so video selection itself isn't restored.

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        state = Object.assign(state, saved);
      }
    } catch (err) {
      console.warn("Could not load saved project from localStorage", err);
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.warn("Could not save project to localStorage", err);
    }
  }

  // ==================== SETUP ====================

  function populateSelect(select, values, includeAllOption) {
    select.innerHTML = "";
    if (includeAllOption) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = includeAllOption;
      select.appendChild(opt);
    }
    values.forEach((v) => {
      const opt = document.createElement("option");
      opt.value = v;
      opt.textContent = v;
      select.appendChild(opt);
    });
  }

  function init() {
    loadState();
    projectNameInput.value = state.projectName;

    populateSelect(categoryFilter, CATEGORIES, "All categories");
    populateSelect(severityFilter, SEVERITIES, "All severities");
    populateSelect(modalCategory, CATEGORIES, null);
    populateSelect(modalSeverity, SEVERITIES, null);
    modalSeverity.value = "Medium";

    renderComments();
    renderPins();
    wireEvents();
  }

  // ==================== VIDEO LOADING ====================

  function loadVideoFile(videoEl, panelEl, file) {
    if (!file) return;
    const url = URL.createObjectURL(file);
    videoEl.removeAttribute("crossorigin"); // local blob URL - not relevant, but keep state consistent with loadVideoUrl
    videoEl.src = url;
    panelEl.classList.add("loaded");

    videoEl.addEventListener("loadedmetadata", () => {
      updateTimelineRange();
    }, { once: true });
  }

  // ==================== LOAD FROM URL (OneDrive / Drive / Dropbox / any direct link) ====================
  //
  // A cloud-drive "share" link almost never points straight at the video
  // bytes - it points at an HTML preview page. These are best-effort,
  // pattern-based conversions to each service's known direct/download
  // endpoint. If a link doesn't match anything recognized, it's passed
  // through as-is (works fine for any already-direct URL, self-hosted or
  // otherwise). None of this can guarantee a particular service won't be
  // slow to serve the file - actual playback smoothness depends on your
  // connection and how fast that host serves range requests, not on this
  // app - but standard <video> playback already streams/buffers
  // progressively and seeks via HTTP range requests, which is the same
  // mechanism a native OneDrive video preview uses.
  function resolveVideoUrl(rawUrl) {
    const trimmed = rawUrl.trim();
    if (!trimmed) return trimmed;

    let u;
    try {
      u = new URL(trimmed);
    } catch (err) {
      return trimmed; // Not a well-formed absolute URL - let the <video> element's own error event report it.
    }

    const host = u.hostname.toLowerCase();

    // OneDrive personal (onedrive.live.com): share links carry resid (+ authkey);
    // /download is the direct-media endpoint for the same file.
    if (host.includes("onedrive.live.com")) {
      const resid = u.searchParams.get("resid") || u.searchParams.get("id");
      const authkey = u.searchParams.get("authkey");
      if (resid) {
        let direct = "https://onedrive.live.com/download?resid=" + encodeURIComponent(resid);
        if (authkey) direct += "&authkey=" + encodeURIComponent(authkey);
        return direct;
      }
      return trimmed; // Already a /download link, or a shape we don't recognize - use as given.
    }

    // 1drv.ms short links redirect to a onedrive.live.com URL - the <video>
    // element follows redirects itself (this is plain HTTP navigation, not a
    // cross-origin fetch() read), so passing it through as-is works.
    if (host === "1drv.ms") {
      return trimmed;
    }

    // OneDrive for Business / SharePoint ("...-my.sharepoint.com/:v:/...").
    if (host.includes("sharepoint.com")) {
      if (!u.searchParams.has("download")) {
        u.searchParams.set("download", "1");
      }
      return u.toString();
    }

    // Google Drive: /file/d/FILE_ID/view -> uc?export=download&id=FILE_ID.
    // Note: Drive shows an interstitial "can't scan for viruses" page instead
    // of the file for larger videos - if playback fails, download the file
    // and use "Open Source/Target" instead.
    if (host.includes("drive.google.com")) {
      const match = trimmed.match(/\/d\/([^/]+)/);
      const fileId = match ? match[1] : u.searchParams.get("id");
      return fileId ? "https://drive.google.com/uc?export=download&id=" + fileId : trimmed;
    }

    // Dropbox: ?dl=0 (preview page) -> ?dl=1 (direct content).
    if (host.includes("dropbox.com")) {
      u.searchParams.set("dl", "1");
      return u.toString();
    }

    return trimmed; // Anything else - assume it's already a direct, playable video URL.
  }

  function loadVideoUrl(videoEl, panelEl, rawUrl, label) {
    const resolved = resolveVideoUrl(rawUrl);
    if (!resolved) return;

    // Deliberately NOT setting crossOrigin="anonymous": most cloud-drive direct
    // links don't send CORS headers, and requesting CORS on a host that
    // doesn't support it makes some browsers refuse to load the video at all.
    // Leaving it off maximizes playback compatibility; the one cost is that
    // "Capture frame" can't read pixels back out of a cross-origin video
    // (browser security, not something this app can bypass) - handled with a
    // clear message at capture time rather than blocking playback here.
    videoEl.removeAttribute("crossorigin");
    videoEl.src = resolved;
    panelEl.classList.remove("load-error");
    panelEl.classList.add("loaded");

    videoEl.addEventListener("loadedmetadata", () => {
      updateTimelineRange();
    }, { once: true });

    videoEl.addEventListener("error", () => {
      panelEl.classList.remove("loaded");
      alert(
        label + " video could not be loaded from that link.\n\n" +
        "Make sure it's shared as \u201cAnyone with the link\u201d (not restricted to specific " +
        "people) and points at a playable video file, not a folder. If it's a very large file, " +
        "some services (Google Drive especially) block direct streaming and require downloading " +
        "the file instead - use \u201cOpen Source/Target\u201d for those."
      );
    }, { once: true });
  }

  function setupUrlLoader(inputId, buttonId, videoEl, panelEl, label) {
    const input = el(inputId);
    const button = el(buttonId);
    const trigger = () => {
      if (input.value.trim()) {
        loadVideoUrl(videoEl, panelEl, input.value, label);
      }
    };
    button.addEventListener("click", trigger);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") trigger();
    });
  }

  function setupFileInput(inputId, videoEl, panelEl) {
    el(inputId).addEventListener("change", (e) => {
      const file = e.target.files[0];
      loadVideoFile(videoEl, panelEl, file);
    });
  }

  function setupDropZone(panelEl, videoEl) {
    panelEl.addEventListener("dragover", (e) => {
      e.preventDefault();
      panelEl.classList.add("drag-over");
    });
    panelEl.addEventListener("dragleave", () => panelEl.classList.remove("drag-over"));
    panelEl.addEventListener("drop", (e) => {
      e.preventDefault();
      panelEl.classList.remove("drag-over");
      const file = e.dataTransfer.files && e.dataTransfer.files[0];
      if (file && file.type.startsWith("video/")) {
        loadVideoFile(videoEl, panelEl, file);
      }
    });
  }

  function anyVideoLoaded() {
    return sourcePanel.classList.contains("loaded") || targetPanel.classList.contains("loaded");
  }

  function getReferenceVideo() {
    return sourcePanel.classList.contains("loaded") ? sourceVideo : targetVideo;
  }

  // ==================== TRANSPORT ====================

  function updateTimelineRange() {
    referenceVideo = getReferenceVideo();
    const duration = referenceVideo.duration;
    if (duration && isFinite(duration)) {
      timelineSlider.max = String(Math.round(duration * 1000));
    }
  }

  function togglePlayPause() {
    if (!anyVideoLoaded()) return;
    const playing = !sourceVideo.paused || !targetVideo.paused;
    if (playing) {
      sourceVideo.pause();
      targetVideo.pause();
      playPauseBtn.innerHTML = "&#9654;";
    } else {
      if (sourcePanel.classList.contains("loaded")) sourceVideo.play();
      if (targetPanel.classList.contains("loaded")) targetVideo.play();
      playPauseBtn.innerHTML = "&#10074;&#10074;";
    }
  }

  function stopPlayback() {
    sourceVideo.pause();
    targetVideo.pause();
    sourceVideo.currentTime = 0;
    targetVideo.currentTime = 0;
    playPauseBtn.innerHTML = "&#9654;";
    updateReadouts(0);
  }

  function restartPlayback() {
    seekBoth(0);
  }

  function seekBoth(seconds) {
    if (sourcePanel.classList.contains("loaded")) sourceVideo.currentTime = seconds;
    if (targetPanel.classList.contains("loaded")) targetVideo.currentTime = seconds;
    updateReadouts(seconds);
  }

  function stepFrame(delta) {
    if (!anyVideoLoaded()) return;
    sourceVideo.pause();
    targetVideo.pause();
    playPauseBtn.innerHTML = "&#9654;";

    const frameDuration = 1 / state.assumedFps;
    const ref = getReferenceVideo();
    const newTime = Math.max(0, ref.currentTime + delta * frameDuration);
    seekBoth(newTime);
  }

  function updateReadouts(seconds) {
    timecodeReadout.textContent = formatTimecode(seconds);
    const frame = Math.round(seconds * state.assumedFps);
    frameReadout.textContent = "Frame " + frame;

    const max = Number(timelineSlider.max) || 1;
    if (!isUserSeeking) {
      timelineSlider.value = String(Math.round(seconds * 1000));
    }
    const pct = Math.min(100, (Number(timelineSlider.value) / max) * 100);
    timelineFill.style.width = pct + "%";
  }

  function formatTimecode(seconds) {
    seconds = Math.max(0, seconds || 0);
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `00:${pad(m)}:${pad(s)}`;
  }

  function updateSyncReadout() {
    if (!sourcePanel.classList.contains("loaded") || !targetPanel.classList.contains("loaded")) {
      syncReadout.textContent = "Sync: —";
      syncReadout.className = "readout";
      return;
    }
    const drift = Math.abs(sourceVideo.currentTime - targetVideo.currentTime) * 1000;
    syncReadout.textContent = "Sync: \u0394 " + Math.round(drift) + "ms";
    syncReadout.className = "readout " + (drift <= 150 ? "sync-ok" : "sync-bad");
  }

  // Drift correction: Source is the reference clock (falls back to Target if
  // only Target is loaded), same convention as the desktop app.
  function correctDrift() {
    if (!sourcePanel.classList.contains("loaded") || !targetPanel.classList.contains("loaded")) return;
    if (sourceVideo.paused && targetVideo.paused) return;

    const drift = sourceVideo.currentTime - targetVideo.currentTime;
    if (Math.abs(drift) > DRIFT_TOLERANCE_SEC) {
      targetVideo.currentTime = sourceVideo.currentTime;
    }
  }

  // ==================== TIMELINE ====================

  function onTimelineInput() {
    isUserSeeking = true;
    const seconds = Number(timelineSlider.value) / 1000;
    seekBoth(seconds);
  }

  function onTimelineChange() {
    isUserSeeking = false;
  }

  // ==================== COMMENTS ====================

  function openAddCommentModal() {
    if (!anyVideoLoaded()) {
      alert("Open a source and/or target video first.");
      return;
    }
    sourceVideo.pause();
    targetVideo.pause();
    playPauseBtn.innerHTML = "&#9654;";

    const ref = getReferenceVideo();
    pendingCapture = {
      timestamp: ref.currentTime,
      frameNumber: Math.round(ref.currentTime * state.assumedFps)
    };

    modalContext.textContent = formatTimecode(pendingCapture.timestamp) + " (frame " + pendingCapture.frameNumber + ")";
    modalCategory.value = "Other";
    modalSeverity.value = "Medium";
    modalReviewer.value = state.reviewerName || "";
    modalText.value = "";
    modalBackdrop.hidden = false;
    modalText.focus();
  }

  function closeModal() {
    modalBackdrop.hidden = true;
    pendingCapture = null;
  }

  function saveComment() {
    const text = modalText.value.trim();
    if (!text) {
      modalText.focus();
      return;
    }

    state.reviewerName = modalReviewer.value.trim();

    const comment = {
      id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random())),
      timestamp: pendingCapture.timestamp,
      frameNumber: pendingCapture.frameNumber,
      category: modalCategory.value,
      severity: modalSeverity.value,
      text,
      reviewer: state.reviewerName,
      createdAt: new Date().toISOString()
    };

    state.comments.push(comment);
    state.comments.sort((a, b) => a.timestamp - b.timestamp);
    saveState();
    renderComments();
    renderPins();
    closeModal();
  }

  function deleteComment(id) {
    state.comments = state.comments.filter((c) => c.id !== id);
    saveState();
    renderComments();
    renderPins();
  }

  function jumpToComment(comment) {
    seekBoth(comment.timestamp);
  }

  function getFilteredComments() {
    const search = searchInput.value.trim().toLowerCase();
    const category = categoryFilter.value;
    const severity = severityFilter.value;

    return state.comments.filter((c) => {
      if (category && c.category !== category) return false;
      if (severity && c.severity !== severity) return false;
      if (search && !c.text.toLowerCase().includes(search)) return false;
      return true;
    });
  }

  function renderComments() {
    const filtered = getFilteredComments();
    commentsList.innerHTML = "";
    emptyHint.style.display = state.comments.length === 0 ? "block" : "none";

    filtered.forEach((comment) => {
      const li = document.createElement("li");
      li.className = "comment-card";
      li.dataset.severity = comment.severity;

      const meta = document.createElement("div");
      meta.className = "meta";

      const time = document.createElement("span");
      time.className = "time";
      time.textContent = formatTimecode(comment.timestamp) + " \u00b7 " + comment.category + " \u00b7 " + comment.severity;
      meta.appendChild(time);

      const del = document.createElement("button");
      del.className = "delete-btn";
      del.textContent = "\u2715";
      del.title = "Delete comment";
      del.addEventListener("click", (e) => {
        e.stopPropagation();
        deleteComment(comment.id);
      });
      meta.appendChild(del);

      const text = document.createElement("div");
      text.className = "text";
      text.textContent = comment.text;

      const reviewer = document.createElement("div");
      reviewer.className = "reviewer";
      reviewer.textContent = comment.reviewer || "(no reviewer name)";

      li.appendChild(meta);
      li.appendChild(text);
      li.appendChild(reviewer);

      li.addEventListener("dblclick", () => jumpToComment(comment));

      commentsList.appendChild(li);
    });
  }

  function renderPins() {
    timelinePins.innerHTML = "";
    const max = Number(timelineSlider.max) || 1;
    const maxSeconds = max / 1000;
    if (!maxSeconds) return;

    state.comments.forEach((comment) => {
      const pin = document.createElement("div");
      pin.className = "timeline-pin";
      pin.dataset.severity = comment.severity;
      pin.style.left = Math.min(100, (comment.timestamp / maxSeconds) * 100) + "%";
      pin.title = formatTimecode(comment.timestamp) + " - " + comment.category + " - " + comment.severity + "\n" + comment.text;
      pin.addEventListener("click", (e) => {
        e.stopPropagation();
        jumpToComment(comment);
      });
      timelinePins.appendChild(pin);
    });
  }

  // ==================== EXPORT ====================

  function downloadBlob(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function csvEscape(value) {
    value = String(value == null ? "" : value);
    if (/[",\n\r]/.test(value)) {
      return '"' + value.replace(/"/g, '""') + '"';
    }
    return value;
  }

  function exportCsv() {
    const rows = [
      ["Project", state.projectName],
      ["Reviewer", state.reviewerName],
      ["Date", new Date().toLocaleString()],
      [],
      ["Timestamp", "Frame", "Category", "Severity", "Comment", "Reviewer"]
    ];
    state.comments.forEach((c) => {
      rows.push([formatTimecode(c.timestamp), c.frameNumber, c.category, c.severity, c.text, c.reviewer]);
    });
    const csv = rows.map((r) => r.map(csvEscape).join(",")).join("\r\n");
    downloadBlob(csv, safeFileName(state.projectName) + "-QA-Report.csv", "text/csv;charset=utf-8");
  }

  function exportJson() {
    const payload = {
      project: state.projectName,
      reviewer: state.reviewerName,
      exportedAt: new Date().toISOString(),
      comments: state.comments
    };
    downloadBlob(JSON.stringify(payload, null, 2), safeFileName(state.projectName) + "-QA-Report.json", "application/json");
  }

  function safeFileName(name) {
    return (name || "Untitled").replace(/[\\/:*?"<>|]/g, "_");
  }

  // ==================== SCREENSHOT ====================

  function captureFrame(videoEl) {
    const canvas = document.createElement("canvas");
    canvas.width = videoEl.videoWidth;
    canvas.height = videoEl.videoHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function captureScreenshots() {
    if (!anyVideoLoaded()) {
      alert("Open a source and/or target video first.");
      return;
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const hasSource = sourcePanel.classList.contains("loaded");
    const hasTarget = targetPanel.classList.contains("loaded");

    let sourceCanvas = null;
    let targetCanvas = null;

    if (hasSource) {
      sourceCanvas = captureFrame(sourceVideo);
      downloadCanvas(sourceCanvas, "Source_" + stamp + ".png");
    }
    if (hasTarget) {
      targetCanvas = captureFrame(targetVideo);
      downloadCanvas(targetCanvas, "Target_" + stamp + ".png");
    }
    if (sourceCanvas && targetCanvas) {
      const height = Math.max(sourceCanvas.height, targetCanvas.height);
      const leftWidth = sourceCanvas.width * (height / sourceCanvas.height);
      const rightWidth = targetCanvas.width * (height / targetCanvas.height);
      const combined = document.createElement("canvas");
      combined.width = Math.round(leftWidth + rightWidth);
      combined.height = height;
      const ctx = combined.getContext("2d");
      ctx.drawImage(sourceCanvas, 0, 0, leftWidth, height);
      ctx.drawImage(targetCanvas, leftWidth, 0, rightWidth, height);
      downloadCanvas(combined, "SplitView_" + stamp + ".png");
    }
  }

  function downloadCanvas(canvas, filename) {
    try {
      canvas.toBlob((blob) => {
        if (!blob) {
          showCaptureError();
          return;
        }
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      }, "image/png");
    } catch (err) {
      showCaptureError();
    }
  }

  function showCaptureError() {
    alert(
      "Could not capture this frame.\n\n" +
      "Videos loaded from a URL (OneDrive, Drive, Dropbox, etc.) commonly block frame capture " +
      "for cross-origin security reasons, even though playback itself works fine. Local files " +
      "opened via \u201cOpen Source/Target\u201d always support capture."
    );
  }

  // ==================== SETTINGS ====================

  function openSettings() {
    const reviewer = prompt("Reviewer name (used on new comments):", state.reviewerName || "");
    if (reviewer !== null) {
      state.reviewerName = reviewer.trim();
    }
    const fps = prompt("Assumed frame rate (used for frame stepping/frame numbers):", String(state.assumedFps));
    if (fps !== null && !isNaN(Number(fps)) && Number(fps) > 0) {
      state.assumedFps = Number(fps);
    }
    saveState();
  }

  // ==================== EVENTS ====================

  function wireEvents() {
    setupFileInput("sourceFileInput", sourceVideo, sourcePanel);
    setupFileInput("targetFileInput", targetVideo, targetPanel);
    setupDropZone(sourcePanel, sourceVideo);
    setupDropZone(targetPanel, targetVideo);
    setupUrlLoader("sourceUrlInput", "loadSourceUrlBtn", sourceVideo, sourcePanel, "Source");
    setupUrlLoader("targetUrlInput", "loadTargetUrlBtn", targetVideo, targetPanel, "Target");

    playPauseBtn.addEventListener("click", togglePlayPause);
    stopBtn.addEventListener("click", stopPlayback);
    restartBtn.addEventListener("click", restartPlayback);
    prevFrameBtn.addEventListener("click", () => stepFrame(-1));
    nextFrameBtn.addEventListener("click", () => stepFrame(1));

    speedSelect.addEventListener("change", () => {
      const rate = Number(speedSelect.value);
      sourceVideo.playbackRate = rate;
      targetVideo.playbackRate = rate;
    });

    sourceVideo.addEventListener("timeupdate", () => {
      if (!sourcePanel.classList.contains("loaded")) return;
      updateReadouts(sourceVideo.currentTime);
      updateSyncReadout();
      correctDrift();
    });
    targetVideo.addEventListener("timeupdate", () => {
      if (sourcePanel.classList.contains("loaded")) return; // Source is the reference clock when present
      updateReadouts(targetVideo.currentTime);
      updateSyncReadout();
    });
    sourceVideo.addEventListener("ended", () => { playPauseBtn.innerHTML = "&#9654;"; });
    targetVideo.addEventListener("ended", () => { playPauseBtn.innerHTML = "&#9654;"; });

    timelineSlider.addEventListener("input", onTimelineInput);
    timelineSlider.addEventListener("change", onTimelineChange);

    addCommentBtn.addEventListener("click", openAddCommentModal);
    modalCancelBtn.addEventListener("click", closeModal);
    modalSaveBtn.addEventListener("click", saveComment);
    modalBackdrop.addEventListener("click", (e) => {
      if (e.target === modalBackdrop) closeModal();
    });

    searchInput.addEventListener("input", renderComments);
    categoryFilter.addEventListener("change", renderComments);
    severityFilter.addEventListener("change", renderComments);
    filterBtn.addEventListener("click", () => { filterPopover.hidden = !filterPopover.hidden; });
    clearFiltersBtn.addEventListener("click", () => {
      searchInput.value = "";
      categoryFilter.value = "";
      severityFilter.value = "";
      renderComments();
      filterPopover.hidden = true;
    });
    document.addEventListener("click", (e) => {
      if (!filterPopover.hidden && !filterPopover.contains(e.target) && e.target !== filterBtn) {
        filterPopover.hidden = true;
      }
    });

    projectNameInput.addEventListener("change", () => {
      state.projectName = projectNameInput.value.trim() || "Untitled Project";
      saveState();
    });

    exportCsvBtn.addEventListener("click", exportCsv);
    exportJsonBtn.addEventListener("click", exportJson);
    screenshotBtn.addEventListener("click", captureScreenshots);
    settingsBtn.addEventListener("click", openSettings);

    document.addEventListener("keydown", (e) => {
      const tag = (e.target.tagName || "").toLowerCase();
      const isTyping = tag === "input" || tag === "textarea" || tag === "select";

      if (!modalBackdrop.hidden) {
        if (e.key === "Escape") closeModal();
        if (e.ctrlKey && e.key === "Enter") saveComment();
        return;
      }

      if (isTyping) return;

      if (e.code === "Space") {
        e.preventDefault();
        togglePlayPause();
      } else if (e.key === "ArrowLeft") {
        stepFrame(-1);
      } else if (e.key === "ArrowRight") {
        stepFrame(1);
      } else if (e.key === "m" || e.key === "M") {
        openAddCommentModal();
      } else if (e.ctrlKey && (e.key === "e" || e.key === "E")) {
        e.preventDefault();
        exportCsv();
      }
    });
  }

  init();
})();
