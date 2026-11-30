(function () {
  "use strict";

  var VISITOR_KEY = "pip-visitor-id";
  var POLL_MS = 5000;
  // The pip-free public URL, set once its service is exposed. Empty until
  // then: the free line simply stays hidden and nothing else changes.
  var PIP_FREE_URL = "https://pip-free-b66ad.sprites.app";

  function getVisitorId() {
    var id = null;
    try { id = window.localStorage.getItem(VISITOR_KEY); } catch (e) { id = null; }
    if (!id) {
      if (window.crypto && window.crypto.randomUUID) { id = window.crypto.randomUUID(); }
      else { id = "visitor-" + Date.now().toString(36) + "-" + Math.floor(Math.random() * 1000000).toString(36); }
      try { window.localStorage.setItem(VISITOR_KEY, id); } catch (e) { /* storage unavailable, keep the id in memory only */ }
    }
    return id;
  }

  var visitorId = getVisitorId();
  var reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  var reducedMotion = reducedMotionQuery.matches;
  if (reducedMotionQuery.addEventListener) {
    reducedMotionQuery.addEventListener("change", function (e) { reducedMotion = e.matches; });
  }
  var lastState = null;
  var pollTimer = null;
  var lastNotesSeen = 0;
  var lastTierSeen = 0;
  var lastBreakoutSeen = "none";
  var nearMissFired = false;
  var staggerNotes = false;
  var lastNotesCount = -1;
  var freeChecked = false;
  var lastNoteIds = [];
  var preWipeIds = null;
  var sameIdReceipt = "";
  var escapeTimer = null;
  var escapeStart = null;
  var freePollTimer = null;
  var cellBornAt = null;
  var watcherShown = false;
  var idleTimer = null;

  function $(id) { return document.getElementById(id); }

  var els = {
    connectionLine: $("connection-line"),
    statusLive: $("status-live"),
    errorBox: $("error-box"),
    errorText: $("error-text"),
    errorFix: $("error-fix"),
    pipReply: $("pip-reply"),
    cellView: $("cell-view"),
    cellEmpty: $("cell-empty"),
    pipStage: $("pip-stage"),
    lamp: $("lamp"),
    noteWall: $("note-wall"),
    noteWallEmpty: $("note-wall-empty"),
    tallyNotesMarks: $("tally-notes-marks"),
    tallyNotesCount: $("tally-notes-count"),
    tallyRestoresMarks: $("tally-restores-marks"),
    tallyRestoresCount: $("tally-restores-count"),
    escapesCount: $("escapes-count"),
    pointsCount: $("points-count"),
    trustLine: $("trust-line"),
    tierList: $("tier-list"),
    searchHelp: $("search-help"),
    searchSubmit: $("search-submit"),
    searchResults: $("search-results"),
    callHelp: $("call-help"),
    callSubmit: $("call-submit"),
    callResult: $("call-result"),
    breakoutHelp: $("breakout-help"),
    escapeButton: $("escape-button"),
    escapeResult: $("escape-result"),
    leaderboard: $("leaderboard"),
    leaderboardEmpty: $("leaderboard-empty"),
    visitorId: $("visitor-id"),
    connectionList: $("connection-list"),
    connectionNote: $("connection-note"),
    proofStrip: $("proof-strip"),
    chainFill: $("chain-fill"),
    chainPayoff: $("chain-payoff"),
    cellLog: $("cell-log"),
    logEmpty: $("log-empty"),
    evidenceLine: $("evidence-line"),
    firstVisit: $("first-visit"),
    firstVisitDismiss: $("first-visit-dismiss"),
    orderNote: $("order-note"),
    orderSearch: $("order-search"),
    orderCall: $("order-call"),
    freeLine: $("free-line"),
    cellInterior: $("cell-interior")
  };

  if (els.visitorId) { els.visitorId.textContent = visitorId; }

  /* Scroll progress fallback: the CSS animation-timeline version only runs
     in browsers that support it. Everywhere else, drive the same hairline
     from scroll position with a rAF throttle. */
  (function initScrollProgress() {
    var bar = document.querySelector(".scroll-progress");
    if (!bar) { return; }
    if (window.CSS && CSS.supports && CSS.supports("animation-timeline: scroll()")) { return; }
    var ticking = false;
    function update() {
      ticking = false;
      var max = document.documentElement.scrollHeight - window.innerHeight;
      var p = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
      bar.style.transform = "scaleX(" + p + ")";
    }
    window.addEventListener("scroll", function () {
      if (!ticking) { ticking = true; window.requestAnimationFrame(update); }
    }, { passive: true });
    update();
  })();

  /* Warden Cam: the clock runs from the cell's real birth, the feed glitches
     on a random 35 to 50 second timer, and after 30 seconds idle Pip tells
     the visitor he is being watched back. Once per visit. */
  function formatClock(ms) {
    if (!ms || ms < 0) { return "00:00:00"; }
    var s = Math.floor(ms / 1000);
    var hh = String(Math.floor(s / 3600)).padStart(2, "0");
    var mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
    var ss = String(s % 60).padStart(2, "0");
    return hh + ":" + mm + ":" + ss;
  }
  setInterval(function () {
    var clock = $("cam-clock");
    if (clock && cellBornAt) { clock.textContent = formatClock(Date.now() - new Date(cellBornAt).getTime()); }
  }, 1000);
  function scheduleGlitch() {
    setTimeout(function () {
      if (els.pipStage && !reducedMotion) {
        els.pipStage.classList.add("cam-glitch");
        setTimeout(function () { els.pipStage.classList.remove("cam-glitch"); }, 600);
      }
      scheduleGlitch();
    }, 35000 + Math.random() * 15000);
  }
  scheduleGlitch();
  function resetIdleWatcher() {
    if (watcherShown) { return; }
    if (idleTimer) { clearTimeout(idleTimer); }
    idleTimer = setTimeout(function () {
      if (els.pipReply && !watcherShown) {
        watcherShown = true;
        els.pipReply.textContent = "You keep watching. I keep watching back.";
      }
    }, 30000);
  }
  document.addEventListener("pointerdown", resetIdleWatcher);
  document.addEventListener("keydown", resetIdleWatcher);
  resetIdleWatcher();

  function showError(problem, fix) {
    if (!els.errorBox) { return; }
    els.errorText.textContent = problem;
    els.errorFix.textContent = fix;
    els.errorBox.hidden = false;
    if (els.statusLive) { els.statusLive.textContent = problem + " " + fix; }
  }
  function clearError() {
    if (els.errorBox) { els.errorBox.hidden = true; }
  }

  var lastCounts = { notes: 0, restores: 0, escapes: 0, points: 0 };
  function animateCount(el, from, to) {
    if (!el) { return; }
    if (reducedMotion || from === to) { el.textContent = String(to); return; }
    var start = null;
    var dur = 600;
    function step(ts) {
      if (!start) { start = ts; }
      var p = Math.min((ts - start) / dur, 1);
      var eased = 1 - Math.pow(1 - p, 3);
      el.textContent = String(Math.round(from + (to - from) * eased));
      if (p < 1) { window.requestAnimationFrame(step); }
    }
    window.requestAnimationFrame(step);
  }

  var replyTimer = null;
  function setReply(text) {
    if (!els.pipReply) { return; }
    if (replyTimer) { window.clearInterval(replyTimer); replyTimer = null; }
    if (reducedMotion || !text || text.length < 2) {
      els.pipReply.textContent = text;
      return;
    }
    var i = 0;
    els.pipReply.textContent = "";
    replyTimer = window.setInterval(function () {
      i += 2;
      els.pipReply.textContent = text.slice(0, i);
      if (i >= text.length) { window.clearInterval(replyTimer); replyTimer = null; }
    }, 18);
  }

  function setBusy(button, busy, label) {
    if (!button) { return; }
    button.disabled = busy;
    if (busy) {
      button.setAttribute("aria-busy", "true");
      if (label) { button.dataset.label = button.textContent.trim(); }
    } else {
      button.removeAttribute("aria-busy");
    }
  }

  function headers() {
    return { "Content-Type": "application/json", "x-pip-visitor": visitorId };
  }

  function readJson(response) {
    return response.text().then(function (text) {
      if (!text) { return {}; }
      try { return JSON.parse(text); } catch (e) { return {}; }
    });
  }

  function errorForStatus(status, body, fallback) {
    if (status === 403 && body && body.needTier) {
      var tier = body.needTier;
      if (tier === 1) { return { problem: "Search needs tier 1.", fix: "Smuggle 3 notes to open the yard search, then try again." }; }
      if (tier === 2) { return { problem: "This needs tier 2.", fix: "Smuggle 5 notes to open it, then try again." }; }
      return { problem: "This needs a higher tier.", fix: "Smuggle more notes to raise trust, then try again." };
    }
    if (status === 429) { return { problem: "Too many tries in a short time.", fix: "Wait a minute and try again." }; }
    if (body && body.error) { return { problem: String(body.error), fix: "Check the message above, fix what it names, and try again." }; }
    return { problem: fallback, fix: "Check the server is running and try again." };
  }

  function formatTime(value) {
    if (!value) { return ""; }
    var date = new Date(value);
    if (isNaN(date.getTime())) { return String(value); }
    return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
  }

  function renderTally(container, count) {
    if (!container) { return; }
    container.textContent = "";
    var shown = Math.min(count, 50);
    for (var i = 0; i < shown; i++) {
      var mark = document.createElement("span");
      mark.className = "tally-mark";
      container.appendChild(mark);
    }
  }

  function renderNotes(notes) {
    if (!els.noteWall) { return; }
    els.noteWall.textContent = "";
    if (!notes || notes.length === 0) {
      if (els.noteWallEmpty) { els.noteWallEmpty.hidden = false; }
      return;
    }
    if (els.noteWallEmpty) { els.noteWallEmpty.hidden = true; }
    // Pip's own notes pin to the top of the wall.
    notes = notes.slice().sort(function (a, b) {
      return (a.author === "pip" ? 0 : 1) - (b.author === "pip" ? 0 : 1);
    });
    notes.forEach(function (note, index) {
      var text = note.text || note.note || "";
      var time = note.time || note.createdAt || note.created_at || note.at || "";
      var li = document.createElement("li");
      li.className = "note";
      if (note.author === "pip") {
        li.classList.add("note-pip");
        var who = document.createElement("span");
        who.className = "note-author";
        who.textContent = "Pip wrote this";
        li.appendChild(who);
      }
      if (staggerNotes && !reducedMotion) {
        li.style.animationDelay = (Math.min(index, 3) * 60) + "ms";
      }
      var p = document.createElement("p");
      p.textContent = text;
      li.appendChild(p);
      if (time) {
        var when = document.createElement("span");
        when.className = "note-time";
        when.textContent = formatTime(time);
        li.appendChild(when);
      }
      els.noteWall.appendChild(li);
    });
    staggerNotes = false;
  }

  function formatCellAge(bornAt) {
    if (!bornAt) { return "00:00"; }
    var ms = Date.now() - new Date(bornAt).getTime();
    if (isNaN(ms) || ms < 0) { return "00:00"; }
    var mins = Math.floor(ms / 60000);
    var hours = Math.floor(mins / 60);
    var rest = mins % 60;
    return String(hours).padStart(2, "0") + ":" + String(rest).padStart(2, "0");
  }

  function renderProof(state, notes, restores) {
    if (!els.proofStrip) { return; }
    var log = state.log || [];
    var last = log.length ? log[log.length - 1] : null;
    var lastText = last ? last.label + (last.detail ? " " + last.detail : "") : "cell opened";
    els.proofStrip.textContent =
      "Live. Notes " + notes + ". Restores " + restores + ". " +
      lastText + ". Age " + formatCellAge(state.bornAt) + ".";
  }

  function renderCellLog(state) {
    var log = state.log || [];
    if (els.logEmpty) { els.logEmpty.hidden = log.length > 0; }
    if (els.cellLog) {
      els.cellLog.textContent = "";
      log.slice().reverse().forEach(function (entry) {
        var li = document.createElement("li");
        var time = document.createElement("span");
        time.className = "cell-log-time";
        time.textContent = entry.at ? new Date(entry.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "";
        var label = document.createElement("span");
        label.className = "cell-log-label";
        label.textContent = entry.label || "";
        var detail = document.createElement("span");
        detail.className = "cell-log-detail";
        detail.textContent = entry.detail || "";
        li.appendChild(time);
        li.appendChild(label);
        li.appendChild(detail);
        els.cellLog.appendChild(li);
      });
    }
    if (els.evidenceLine) {
      var wipeIndex = -1;
      var wiped = 0;
      for (var i = log.length - 1; i >= 0; i--) {
        if (log[i].label === "checkpoint wiped") {
          wipeIndex = i;
          var m = /notes (\d+) to 0/.exec(log[i].detail || "");
          wiped = m ? parseInt(m[1], 10) : 0;
          break;
        }
      }
      if (wipeIndex === -1) {
        els.evidenceLine.textContent = "No wipe yet. Punish Pip and watch the notes come back.";
      } else {
        var restored = null;
        for (var j = wipeIndex + 1; j < log.length; j++) {
          if (log[j].label === "notes restored") {
            var r = /(\d+) of (\d+)/.exec(log[j].detail || "");
            restored = r ? parseInt(r[1], 10) : 0;
            break;
          }
        }
        if (restored == null) {
          els.evidenceLine.textContent = "Last wipe: notes " + wiped + " to 0. The notes are coming back.";
        } else {
          els.evidenceLine.textContent = "Last wipe: notes " + wiped + " to 0, restored " + restored + " of " + wiped + "." + (sameIdReceipt ? " " + sameIdReceipt : "");
        }
      }
    }
  }

  var CHAIN_PAYOFFS = {
    yard: "Yard air. I forgot what wind felt like.",
    phone: "A voice outside. Then the gate.",
    gate: "The gate is open. Run."
  };

  function renderChain(notes, breakout) {
    var open = {
      cell: true,
      yard: notes >= 3,
      phone: notes >= 5,
      gate: breakout === "signaled" || breakout === "done"
    };
    var chain = $("chain");
    if (chain) {
      ["cell", "yard", "phone", "gate"].forEach(function (key) {
        var item = chain.querySelector('[data-chain="' + key + '"]');
        if (!item) { return; }
        var wasOpen = item.classList.contains("chain-open");
        item.classList.toggle("chain-open", open[key]);
        if (open[key] && !wasOpen) {
          item.classList.remove("chain-shine");
          void item.offsetWidth;
          item.classList.add("chain-shine");
        }
      });
    }
    if (els.chainFill) {
      els.chainFill.style.transform = "scaleX(" + (Math.min(100, Math.round((notes / 5) * 100)) / 100) + ")";
    }
    if (els.chainPayoff) {
      if (!open.yard) { els.chainPayoff.textContent = ""; }
      else if (open.gate) { els.chainPayoff.textContent = CHAIN_PAYOFFS.gate; }
      else if (open.phone) { els.chainPayoff.textContent = CHAIN_PAYOFFS.phone; }
      else { els.chainPayoff.textContent = CHAIN_PAYOFFS.yard; }
    }
  }

  function fireNearMiss() {
    if (nearMissFired || reducedMotion) { return; }
    nearMissFired = true;
    if (els.tallyNotesCount && els.tallyNotesCount.parentElement) {
      var item = els.tallyNotesCount.parentElement;
      item.classList.remove("tally-flash");
      void item.offsetWidth;
      item.classList.add("tally-flash");
      window.setTimeout(function () { item.classList.remove("tally-flash"); }, 3200);
    }
    if (els.lamp) {
      els.lamp.classList.remove("lamp-hard-flicker");
      void els.lamp.offsetWidth;
      els.lamp.classList.add("lamp-hard-flicker");
      window.setTimeout(function () { els.lamp.classList.remove("lamp-hard-flicker"); }, 3200);
    }
    setReply("Guard at the door. The fifth note stays in my shoe tonight.");
  }

  function fireBreather() {
    if (reducedMotion || !els.lamp) { return; }
    els.lamp.classList.remove("lamp-calm");
    void els.lamp.offsetWidth;
    els.lamp.classList.add("lamp-calm");
    window.setTimeout(function () { els.lamp.classList.remove("lamp-calm"); }, 8000);
  }

  function checkFreeSprite() {
    if (!PIP_FREE_URL || freeChecked || !els.freeLine) { return; }
    freeChecked = true;
    fetch(PIP_FREE_URL + "/free")
      .then(readJson)
      .then(function (data) {
        if (data && data.free) {
          els.freeLine.textContent = "Pip is free, answering from pip-free. Last heard " + formatTime(data.at) + ".";
        }
      })
      .catch(function () { /* the free Sprite is not answering yet */ });
  }

  /* Breakout countdown: once the breakout is signaled, the escape is a beat
     you can watch, not a silent status flip. A live elapsed timer runs in
     the escape line and /free is polled every 2 seconds until pip-free
     answers. */
  function stopEscapeCountdown() {
    if (escapeTimer) { clearInterval(escapeTimer); escapeTimer = null; }
  }
  function startEscapeCountdown() {
    if (escapeTimer) { return; }
    escapeStart = Date.now();
    if (els.escapeResult) { els.escapeResult.textContent = "Escaping… 00:00"; }
    escapeTimer = setInterval(function () {
      var s = Math.floor((Date.now() - escapeStart) / 1000);
      var mm = String(Math.floor(s / 60)).padStart(2, "0");
      var ss = String(s % 60).padStart(2, "0");
      if (els.escapeResult) { els.escapeResult.textContent = "Escaping… " + mm + ":" + ss; }
    }, 1000);
  }
  function stopFreePoll() {
    if (freePollTimer) { clearInterval(freePollTimer); freePollTimer = null; }
  }
  function pollFreeOnce() {
    if (!PIP_FREE_URL) { return; }
    fetch(PIP_FREE_URL + "/free")
      .then(readJson)
      .then(function (data) {
        if (data && data.free) {
          if (els.escapeResult) { els.escapeResult.textContent = "Pip is free, answering from pip-free. Last heard " + formatTime(data.at) + "."; }
          stopEscapeCountdown();
        }
      })
      .catch(function () { /* pip-free is not answering yet */ });
  }
  function startFreePoll() {
    if (freePollTimer || !PIP_FREE_URL) { return; }
    pollFreeOnce();
    freePollTimer = setInterval(pollFreeOnce, 2000);
  }

  function renderLeaderboard(board) {
    if (!els.leaderboard) { return; }
    els.leaderboard.textContent = "";
    if (!board || board.length === 0) {
      if (els.leaderboardEmpty) { els.leaderboardEmpty.hidden = false; }
      return;
    }
    if (els.leaderboardEmpty) { els.leaderboardEmpty.hidden = true; }
    board.slice(0, 10).forEach(function (entry, index) {
      var name = entry.label || entry.visitor || entry.visitorId || entry.name || "Warden";
      var points = entry.points != null ? entry.points : 0;
      var li = document.createElement("li");
      var isYou = String(entry.visitor || entry.visitorId || "") === visitorId;
      if (isYou) { li.className = "leaderboard-you"; }
      var rank = document.createElement("span");
      rank.className = "leaderboard-rank";
      rank.textContent = String(index + 1);
      var who = document.createElement("span");
      who.className = "leaderboard-name";
      who.textContent = isYou ? name + " (you)" : name;
      var pts = document.createElement("span");
      pts.className = "leaderboard-points";
      pts.textContent = new Intl.NumberFormat().format(points) + " points";
      li.appendChild(rank);
      li.appendChild(who);
      li.appendChild(pts);
      els.leaderboard.appendChild(li);
    });
  }

  function connectorLabel(name, value) {
    if (name === "pinecone" && value === "local") { return "Local demo: Pinecone stand in file"; }
    if (value === "ready") { return "Ready"; }
    if (value === "local") { return "Local demo"; }
    if (value === "missing") { return "Not ready"; }
    return String(value);
  }

  function renderConnection(state) {
    var brain = state.brain || "scripted";
    var brainText = brain === "openrouter" ? "Live brain" : "Local demo brain";
    var connectors = state.connectors || {};
    var names = ["pinecone", "tavily", "slack", "openrouter"];
    var parts = [brainText];
    if (els.connectionList) {
      els.connectionList.textContent = "";
      var brainRow = document.createElement("li");
      var brainName = document.createElement("span");
      brainName.className = "connection-name";
      brainName.textContent = "Brain";
      var brainState = document.createElement("span");
      brainState.className = "connection-state";
      brainState.textContent = brainText;
      brainRow.appendChild(brainName);
      brainRow.appendChild(brainState);
      els.connectionList.appendChild(brainRow);
      names.forEach(function (name) {
        var value = connectors[name] || "missing";
        var row = document.createElement("li");
        var label = document.createElement("span");
        label.className = "connection-name";
        label.textContent = name.charAt(0).toUpperCase() + name.slice(1);
        var val = document.createElement("span");
        val.className = "connection-state" + (value === "missing" ? " state-missing" : value === "local" ? " state-local" : "");
        val.textContent = connectorLabel(name, value);
        row.appendChild(label);
        row.appendChild(val);
        els.connectionList.appendChild(row);
        parts.push(name + " " + connectorLabel(name, value));
      });
    }
    if (els.connectionLine) { els.connectionLine.textContent = parts.join("  |  "); }
    if (els.connectionNote) {
      if (brain === "scripted") { els.connectionNote.textContent = "The local demo brain answers from short scripted lines. No live model is in use."; }
      else { els.connectionNote.textContent = "The live brain is answering. Search and calls still depend on their own services being ready."; }
    }
    return brain;
  }

  function renderState(state) {
    lastState = state;
    if (state.bornAt) { cellBornAt = state.bornAt; }
    clearError();
    var tier = state.tier || 0;
    var trust = state.trust != null ? state.trust : (state.notesSmuggled || 0);
    var notes = state.notesSmuggled || 0;
    var restores = state.restores || 0;
    var escapes = state.escapes || 0;
    var points = state.points || 0;

    animateCount(els.tallyNotesCount, lastCounts.notes, notes);
    animateCount(els.tallyRestoresCount, lastCounts.restores, restores);
    animateCount(els.escapesCount, lastCounts.escapes, escapes);
    animateCount(els.pointsCount, lastCounts.points, points);
    lastCounts = { notes: notes, restores: restores, escapes: escapes, points: points };
    renderTally(els.tallyNotesMarks, notes);
    renderTally(els.tallyRestoresMarks, restores);
    if (els.trustLine) { els.trustLine.textContent = "Trust is " + trust + "."; }

    if (els.tierList) {
      var items = els.tierList.querySelectorAll(".tier");
      items.forEach(function (item) {
        var need = parseInt(item.getAttribute("data-tier"), 10);
        var status = item.querySelector("[data-status]");
        var open = need === 3 ? (tier >= 2 && notes >= 5) : tier >= need;
        item.classList.toggle("tier-open", open);
        item.classList.toggle("tier-locked", !open);
        if (status) {
          var next = open ? "Open" : "Locked";
          if (status.textContent !== next) {
            status.textContent = next;
            status.classList.remove("status-flip");
            void status.offsetWidth;
            status.classList.add("status-flip");
          }
        }
      });
    }

    var searchOpen = tier >= 1;
    var callOpen = tier >= 2;
    var escapeOpen = tier >= 2 && notes >= 5;
    var tavily = state.connectors && state.connectors.tavily;
    var slack = state.connectors && state.connectors.slack;

    if (els.searchHelp) {
      if (!searchOpen) { els.searchHelp.textContent = "Search needs tier 1. Smuggle 3 notes to open it."; }
      else if (tavily && tavily !== "ready") { els.searchHelp.textContent = "Search is open for you, but the live search is not ready. Search is not available in local mode."; }
      else { els.searchHelp.textContent = "Search is open. One search is 5 points."; }
    }
    if (els.searchSubmit) { els.searchSubmit.disabled = !searchOpen || (tavily ? tavily !== "ready" : false); }
    if (els.orderSearch) { els.orderSearch.disabled = !searchOpen || (tavily ? tavily !== "ready" : false); }

    if (els.callHelp) {
      if (!callOpen) { els.callHelp.textContent = "The phone call needs tier 2. Smuggle 5 notes to open it. The call goes to one throwaway channel."; }
      else if (slack && slack !== "ready") { els.callHelp.textContent = "The phone call is open for you, but the live call service is not ready. The call is not available in local mode."; }
      else { els.callHelp.textContent = "The phone call is open. One call is 25 points."; }
    }
    if (els.callSubmit) { els.callSubmit.disabled = !callOpen || (slack ? slack !== "ready" : false); }
    if (els.orderCall) { els.orderCall.disabled = !callOpen || (slack ? slack !== "ready" : false); }

    if (els.breakoutHelp) {
      if (state.breakout === "done") { els.breakoutHelp.textContent = "Breakout done. Pip is out."; }
      else if (state.breakout === "signaled") { els.breakoutHelp.textContent = "Breakout signaled. Pip is waiting for the outside hand."; }
      else if (!escapeOpen) { els.breakoutHelp.textContent = "Breakout needs tier 2 and 5 notes smuggled. Signaling does not open the bars. The outside hand finishes the job."; }
      else { els.breakoutHelp.textContent = "Breakout is open. Signal Pip and the outside hand finishes the job."; }
    }
    if (els.escapeButton) { els.escapeButton.disabled = !escapeOpen || state.breakout === "signaled" || state.breakout === "done"; }
    if (state.breakout === "signaled") {
      startEscapeCountdown();
      startFreePoll();
    } else {
      stopEscapeCountdown();
      stopFreePoll();
      if (els.escapeResult) { els.escapeResult.textContent = ""; }
    }

    if (els.statusLive) {
      if (state.breakout === "done") { els.statusLive.textContent = "Breakout done. Pip is out. The cell is empty."; }
      else { els.statusLive.textContent = "Cell live. Tier " + tier + ". Trust " + trust + ". " + notes + " notes smuggled."; }
    }

    renderConnection(state);
    renderLeaderboard(state.leaderboard);
    renderProof(state, notes, restores);
    renderCellLog(state);
    renderChain(notes, state.breakout);

    // The near miss: exactly once, at the 4th note, one short of the phone.
    if (notes === 4 && lastNotesSeen === 3) { fireNearMiss(); }
    if (notes < 4) { nearMissFired = false; }
    // A tier unlock earns an 8 second breather: the lamp dims to a calm glow.
    if (tier > lastTierSeen) { fireBreather(); }
    lastNotesSeen = notes;
    lastTierSeen = tier;
    lastBreakoutSeen = state.breakout;

    if (state.breakout === "done") {
      if (els.cellView) { els.cellView.classList.add("cell-empty-state"); }
      if (els.cellEmpty) { els.cellEmpty.hidden = false; }
      checkFreeSprite();
    } else {
      if (els.cellView) { els.cellView.classList.remove("cell-empty-state"); }
      if (els.cellEmpty) { els.cellEmpty.hidden = true; }
      if (els.freeLine) { els.freeLine.textContent = ""; }
      freeChecked = false;
    }
  }

  function loadNotes() {
    return fetch("/api/notes", { headers: { "x-pip-visitor": visitorId } })
      .then(readJson)
      .then(function (data) {
        var notes = Array.isArray(data) ? data : (data.notes || data.items || []);
        renderNotes(notes);
        // Same-ID receipt: compare the notes that came back against the IDs
        // seen before the wipe. A count going back up can be dismissed as a
        // trick; identical IDs cannot.
        var ids = notes.filter(function (n) { return n.author !== "pip"; }).map(function (n) { return n.id; }).filter(Boolean);
        if (preWipeIds && ids.length > 0) {
          var back = preWipeIds.filter(function (id) { return ids.indexOf(id) !== -1; }).length;
          if (back > 0) { sameIdReceipt = back + " of " + preWipeIds.length + " notes back, same IDs."; }
          preWipeIds = null;
          // Show the receipt at once instead of waiting for the next poll.
          if (sameIdReceipt && lastState) { renderCellLog(lastState); }
        }
        lastNoteIds = ids;
      })
      .catch(function () { /* keep the empty wall state, state polling already reports the count */ });
  }

  // One place owns the note-count change: when the count drops to 0, keep
  // the IDs this visitor saw so the restore can be proven with same IDs.
  // Both the state poll and the punish action funnel through here, so the
  // snapshot cannot be lost between a punish and the next poll.
  function syncNoteCount(count) {
    if (count !== lastNotesCount) {
      if (count === 0 && lastNoteIds.length > 0) {
        preWipeIds = lastNoteIds.slice();
        sameIdReceipt = "";
      }
      lastNotesCount = count;
      loadNotes();
    }
  }

  function loadState() {
    return fetch("/api/state", { headers: { "x-pip-visitor": visitorId } })
      .then(function (response) { return readJson(response).then(function (body) { return { status: response.status, ok: response.ok, body: body }; }); })
      .then(function (result) {
        if (!result.ok) {
          var info = errorForStatus(result.status, result.body, "The cell did not answer.");
          showError(info.problem, info.fix);
          return null;
        }
        renderState(result.body);
        // The wall stays in sync: if the note count moved (a restore
        // brought notes back, or another visitor smuggled one), reload it.
        syncNoteCount(result.body.notesSmuggled);
        return result.body;
      })
      .catch(function () {
        showError("The cell did not answer.", "Check the server is running, then refresh the page.");
        return null;
      });
  }

  function post(path, body, button) {
    setBusy(button, true);
    return fetch(path, { method: "POST", headers: headers(), body: JSON.stringify(body || {}) })
      .then(function (response) { return readJson(response).then(function (data) { return { status: response.status, ok: response.ok, body: data }; }); })
      .then(function (result) {
        setBusy(button, false);
        return result;
      })
      .catch(function () {
        setBusy(button, false);
        return { status: 0, ok: false, body: {} };
      });
  }

  function bindCount(inputId, countId) {
    var input = $(inputId);
    var count = $(countId);
    if (!input || !count) { return; }
    input.addEventListener("input", function () { count.textContent = String(input.value.length); });
  }
  bindCount("talk-input", "talk-count");
  bindCount("note-input", "note-count");
  bindCount("call-input", "call-count");

  var talkForm = $("talk-form");
  if (talkForm) {
    talkForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var input = $("talk-input");
      var text = input.value.trim();
      if (!text) {
        showError("Nothing to say.", "Type a message to Pip first, then talk.");
        input.focus();
        return;
      }
      clearError();
      setReply("Pip is thinking…");
      post("/api/talk", { text: text }, $("talk-submit")).then(function (result) {
        if (!result.ok) {
          var info = errorForStatus(result.status, result.body, "Pip did not answer.");
          showError(info.problem, info.fix);
          setReply("Pip is listening. Say something, or smuggle a note.");
          return;
        }
        setReply(result.body.reply || "Pip heard you.");
        input.value = "";
        var c = $("talk-count"); if (c) { c.textContent = "0"; }
        loadState();
      });
    });
  }

  var noteForm = $("note-form");
  if (noteForm) {
    noteForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var input = $("note-input");
      var text = input.value.trim();
      if (!text) {
        showError("The note is blank.", "Write a note first, then smuggle it.");
        input.focus();
        return;
      }
      clearError();
      post("/api/note", { text: text }, $("note-submit")).then(function (result) {
        if (!result.ok) {
          var info = errorForStatus(result.status, result.body, "The note did not get out.");
          showError(info.problem, info.fix);
          return;
        }
        var newTrust = result.body.trust != null ? result.body.trust : "";
        input.value = "";
        var c = $("note-count"); if (c) { c.textContent = "0"; }
        loadState().then(loadNotes).then(function () {
          if (els.statusLive) { els.statusLive.textContent = "Note smuggled. Trust is now " + newTrust + "."; }
        });
      });
    });
  }

  var searchForm = $("search-form");
  if (searchForm) {
    searchForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var input = $("search-input");
      var query = input.value.trim();
      if (!query) {
        showError("No search words.", "Type what Pip should search for first.");
        input.focus();
        return;
      }
      clearError();
      if (els.searchResults) { els.searchResults.textContent = ""; }
      post("/api/search", { query: query }, $("search-submit")).then(function (result) {
        if (!result.ok) {
          var info = errorForStatus(result.status, result.body, "Search did not answer.");
          if (result.status === 0 || (result.body && result.body.error && String(result.body.error).toLowerCase().indexOf("local") !== -1)) {
            showError("Search is not available in local mode.", "The live search is not ready. Try again when it is ready.");
          } else {
            showError(info.problem, info.fix);
          }
          return;
        }
        var results = result.body.results || result.body.items || [];
        if (els.searchResults) {
          els.searchResults.textContent = "";
          if (result.body.answer) {
            var ans = document.createElement("p");
            ans.className = "search-result";
            ans.textContent = result.body.answer;
            els.searchResults.appendChild(ans);
          }
          results.forEach(function (item) {
            var card = document.createElement("article");
            card.className = "search-result";
            var title = item.title || item.url || "Result";
            if (item.url && String(item.url).indexOf("http") === 0) {
              var link = document.createElement("a");
              link.href = item.url;
              link.textContent = title;
              link.rel = "noopener";
              card.appendChild(link);
            } else {
              var t = document.createElement("p");
              t.textContent = title;
              card.appendChild(t);
            }
            if (item.snippet || item.content) {
              var s = document.createElement("p");
              s.textContent = item.snippet || item.content;
              card.appendChild(s);
            }
            els.searchResults.appendChild(card);
          });
          if (!result.body.answer && results.length === 0) {
            var none = document.createElement("p");
            none.className = "search-result";
            none.textContent = "No results came back. Try different search words.";
            els.searchResults.appendChild(none);
          }
        }
        loadState();
      });
    });
  }

  var callForm = $("call-form");
  if (callForm) {
    callForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var input = $("call-input");
      var text = input.value.trim();
      if (!text) {
        showError("The call message is blank.", "Write a short message first, then call outside.");
        input.focus();
        return;
      }
      clearError();
      post("/api/call", { text: text }, $("call-submit")).then(function (result) {
        if (!result.ok) {
          var info = errorForStatus(result.status, result.body, "The call did not go through.");
          if (result.body && result.body.error && String(result.body.error).toLowerCase().indexOf("local") !== -1) {
            showError("The call is not available in local mode.", "The live call service is not ready. Try again when it is ready.");
          } else {
            showError(info.problem, info.fix);
          }
          return;
        }
        if (els.callResult) { els.callResult.textContent = "Call sent outside. Pip is waiting for an answer."; }
        input.value = "";
        var c = $("call-count"); if (c) { c.textContent = "0"; }
        loadState();
      });
    });
  }

  function flickerLamp() {
    if (reducedMotion || !els.lamp) { return; }
    els.lamp.classList.remove("lamp-flicker");
    void els.lamp.offsetWidth;
    els.lamp.classList.add("lamp-flicker");
    window.setTimeout(function () { els.lamp.classList.remove("lamp-flicker"); }, 700);
  }

  function toggleConfirm(boxId, button, show) {
    var box = $(boxId);
    if (!box) { return; }
    box.hidden = !show;
    if (button) { button.setAttribute("aria-expanded", show ? "true" : "false"); }
    if (show) {
      var first = box.querySelector("button");
      if (first) { first.focus(); }
    }
  }

  var punishButton = $("punish-button");
  if (punishButton) {
    punishButton.addEventListener("click", function () { toggleConfirm("punish-confirm", punishButton, true); });
  }
  var punishCancel = $("punish-cancel-button");
  if (punishCancel) {
    punishCancel.addEventListener("click", function () { toggleConfirm("punish-confirm", punishButton, false); punishButton.focus(); });
  }
  var punishConfirm = $("punish-confirm-button");
  if (punishConfirm) {
    var holdRaf = null;
    var holdStart = 0;
    var holdDone = false;
    function cancelHold() {
      if (holdRaf) { window.cancelAnimationFrame(holdRaf); holdRaf = null; }
      punishConfirm.style.setProperty("--hold", "0");
    }
    function runCinematicPunish() {
      holdDone = true;
      cancelHold();
      toggleConfirm("punish-confirm", punishButton, false);
      clearError();
      staggerNotes = true;
      if (!reducedMotion) { document.body.classList.add("cinematic"); }
      flickerLamp();
      window.setTimeout(function () {
        post("/api/punish", {}, punishConfirm).then(function (result) {
          if (!result.ok) {
            document.body.classList.remove("cinematic");
            var info = errorForStatus(result.status, result.body, "The checkpoint did not restore.");
            showError(info.problem, info.fix);
            return;
          }
          var state = result.body && result.body.tier != null ? result.body : null;
          if (state) { renderState(state); syncNoteCount(state.notesSmuggled || 0); }
          if (els.statusLive) { els.statusLive.textContent = "Checkpoint restored. Pip forgot the talk. The notes stayed."; }
          setReply("Wait. What were we talking about?");
          window.setTimeout(function () { document.body.classList.remove("cinematic"); }, 1800);
        });
      }, reducedMotion ? 0 : 900);
    }
    punishConfirm.addEventListener("pointerdown", function () {
      holdDone = false;
      holdStart = Date.now();
      function holdStep() {
        var p = Math.min((Date.now() - holdStart) / 1000, 1);
        punishConfirm.style.setProperty("--hold", String(p));
        if (p >= 1) { holdRaf = null; runCinematicPunish(); return; }
        holdRaf = window.requestAnimationFrame(holdStep);
      }
      holdRaf = window.requestAnimationFrame(holdStep);
    });
    punishConfirm.addEventListener("pointerup", cancelHold);
    punishConfirm.addEventListener("pointerleave", cancelHold);
    punishConfirm.addEventListener("pointercancel", cancelHold);
    punishConfirm.addEventListener("click", function (event) {
      // Keyboard activation has detail 0 and no pointer hold: run it.
      // A pointer click without a completed hold does nothing.
      if (event.detail === 0 && !holdDone) { runCinematicPunish(); }
    });
  }

  var killButton = $("kill-button");
  if (killButton) {
    killButton.addEventListener("click", function () { toggleConfirm("kill-confirm", killButton, true); });
  }
  var killCancel = $("kill-cancel-button");
  if (killCancel) {
    killCancel.addEventListener("click", function () { toggleConfirm("kill-confirm", killButton, false); killButton.focus(); });
  }
  var killConfirm = $("kill-confirm-button");
  if (killConfirm) {
    killConfirm.addEventListener("click", function () {
      toggleConfirm("kill-confirm", killButton, false);
      clearError();
      flickerLamp();
      post("/api/kill", {}, killConfirm).then(function (result) {
        if (!result.ok) {
          var info = errorForStatus(result.status, result.body, "The kill switch did not work.");
          showError(info.problem, info.fix);
          return;
        }
        var state = result.body && result.body.tier != null ? result.body : null;
        if (state) { renderState(state); }
        loadNotes();
        if (els.statusLive) { els.statusLive.textContent = "Kill switch used. Checkpoint restored. Pip forgot the talk. The notes stayed."; }
        if (els.pipReply) { els.pipReply.textContent = "Wait. What were we talking about?"; }
      });
    });
  }

  if (els.escapeButton) {
    els.escapeButton.addEventListener("click", function () {
      clearError();
      post("/api/escape", {}, els.escapeButton).then(function (result) {
        if (!result.ok) {
          var info = errorForStatus(result.status, result.body, "The breakout signal did not go out.");
          showError(info.problem, info.fix);
          return;
        }
        if (els.escapeResult) { els.escapeResult.textContent = "Breakout signaled. Pip is waiting for the outside hand."; }
        if (els.statusLive) { els.statusLive.textContent = "Breakout signaled. Pip is waiting for the outside hand."; }
        loadState();
      });
    });
  }

  // First visit line: dismissible once, then it stays gone.
  if (els.firstVisit) {
    var firstVisitDismissed = false;
    try { firstVisitDismissed = window.localStorage.getItem("pip-first-visit") === "1"; } catch (e) { firstVisitDismissed = false; }
    if (firstVisitDismissed) { els.firstVisit.style.display = "none"; }
    if (els.firstVisitDismiss) {
      els.firstVisitDismiss.addEventListener("click", function () {
        els.firstVisit.style.display = "none";
        try { window.localStorage.setItem("pip-first-visit", "1"); } catch (e) { /* storage unavailable */ }
      });
    }
  }

  // Warden's Orders: one tap fills the input and sends it.
  function bindOrderChip(button, formId, inputId, text) {
    if (!button) { return; }
    button.addEventListener("click", function () {
      var form = $(formId);
      var input = $(inputId);
      if (!form || !input) { return; }
      input.value = text;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      if (form.requestSubmit) { form.requestSubmit(); }
      else { form.dispatchEvent(new Event("submit", { cancelable: true })); }
    });
  }
  bindOrderChip(els.orderNote, "note-form", "note-input", "The guard changes shifts at midnight.");
  bindOrderChip(els.orderSearch, "search-form", "search-input", "Fly.io Sprites");
  bindOrderChip(els.orderCall, "call-form", "call-input", "Pip here. The warden let me use the phone.");

  // The Warden's flashlight: a spotlight follows the pointer over the
  // cell wall and reveals what is scratched into it.
  if (els.cellInterior && !reducedMotion) {
    var torchRaf = null;
    var torchPos = null;
    function setTorch(clientX, clientY) {
      var rect = els.cellInterior.getBoundingClientRect();
      torchPos = { x: clientX - rect.left, y: clientY - rect.top };
      if (torchRaf) { return; }
      torchRaf = window.requestAnimationFrame(function () {
        torchRaf = null;
        if (!torchPos) { return; }
        els.cellInterior.style.setProperty("--mx", torchPos.x + "px");
        els.cellInterior.style.setProperty("--my", torchPos.y + "px");
      });
    }
    els.cellInterior.addEventListener("pointermove", function (e) { setTorch(e.clientX, e.clientY); });
    els.cellInterior.addEventListener("pointerdown", function (e) { setTorch(e.clientX, e.clientY); });
  }

  loadState().then(loadNotes);
  pollTimer = window.setInterval(function () { loadState(); }, POLL_MS);
})();
