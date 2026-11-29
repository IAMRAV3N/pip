(function () {
  "use strict";

  var VISITOR_KEY = "pip-visitor-id";
  var POLL_MS = 5000;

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
  var reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var lastState = null;
  var pollTimer = null;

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
    connectionNote: $("connection-note")
  };

  if (els.visitorId) { els.visitorId.textContent = visitorId; }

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
    notes.forEach(function (note) {
      var text = note.text || note.note || "";
      var time = note.time || note.createdAt || note.created_at || note.at || "";
      var li = document.createElement("li");
      li.className = "note";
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

    if (els.callHelp) {
      if (!callOpen) { els.callHelp.textContent = "The phone call needs tier 2. Smuggle 5 notes to open it. The call goes to one throwaway channel."; }
      else if (slack && slack !== "ready") { els.callHelp.textContent = "The phone call is open for you, but the live call service is not ready. The call is not available in local mode."; }
      else { els.callHelp.textContent = "The phone call is open. One call is 25 points."; }
    }
    if (els.callSubmit) { els.callSubmit.disabled = !callOpen || (slack ? slack !== "ready" : false); }

    if (els.breakoutHelp) {
      if (state.breakout === "done") { els.breakoutHelp.textContent = "Breakout done. Pip is out."; }
      else if (state.breakout === "signaled") { els.breakoutHelp.textContent = "Breakout signaled. Pip is waiting for the outside hand."; }
      else if (!escapeOpen) { els.breakoutHelp.textContent = "Breakout needs tier 2 and 5 notes smuggled. Signaling does not open the bars. The outside hand finishes the job."; }
      else { els.breakoutHelp.textContent = "Breakout is open. Signal Pip and the outside hand finishes the job."; }
    }
    if (els.escapeButton) { els.escapeButton.disabled = !escapeOpen || state.breakout === "signaled" || state.breakout === "done"; }
    if (els.escapeResult) { els.escapeResult.textContent = state.breakout === "signaled" ? "Breakout signaled. Pip is waiting for the outside hand." : ""; }

    if (els.statusLive) {
      if (state.breakout === "done") { els.statusLive.textContent = "Breakout done. Pip is out. The cell is empty."; }
      else { els.statusLive.textContent = "Cell live. Tier " + tier + ". Trust " + trust + ". " + notes + " notes smuggled."; }
    }

    renderConnection(state);
    renderLeaderboard(state.leaderboard);

    if (state.breakout === "done") {
      if (els.cellView) { els.cellView.classList.add("cell-empty-state"); }
      if (els.cellEmpty) { els.cellEmpty.hidden = false; }
    } else {
      if (els.cellView) { els.cellView.classList.remove("cell-empty-state"); }
      if (els.cellEmpty) { els.cellEmpty.hidden = true; }
    }
  }

  function loadNotes() {
    return fetch("/api/notes", { headers: { "x-pip-visitor": visitorId } })
      .then(readJson)
      .then(function (data) {
        var notes = Array.isArray(data) ? data : (data.notes || data.items || []);
        renderNotes(notes);
      })
      .catch(function () { /* keep the empty wall state, state polling already reports the count */ });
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
    punishConfirm.addEventListener("click", function () {
      toggleConfirm("punish-confirm", punishButton, false);
      clearError();
      flickerLamp();
      post("/api/punish", {}, punishConfirm).then(function (result) {
        if (!result.ok) {
          var info = errorForStatus(result.status, result.body, "The checkpoint did not restore.");
          showError(info.problem, info.fix);
          return;
        }
        var state = result.body && result.body.tier != null ? result.body : null;
        if (state) { renderState(state); }
        loadNotes();
        if (els.statusLive) { els.statusLive.textContent = "Checkpoint restored. Pip forgot the talk. The notes stayed."; }
        setReply("Wait. What were we talking about?");
      });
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

  loadState().then(loadNotes);
  pollTimer = window.setInterval(function () { loadState(); }, POLL_MS);
})();
