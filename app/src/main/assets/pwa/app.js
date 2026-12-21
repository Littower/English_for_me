"use strict";

(() => {
  const PROGRESS_STORAGE_KEY = "sentence_skills_progress_v1";
  const THEME_STORAGE_KEY = "sentence_skills_theme_v1";
  const CONTENT_URL = "./content.json";
  const OPTION_LETTERS = ["A", "B", "C", "D"];
  const SVG_NS = "http://www.w3.org/2000/svg";

  const state = {
    themes: [],
    themeById: new Map(),
    questions: [],
    mastered: new Set(),
    missed: new Set(),
    view: "home", // home | lesson | drill | results
    activeThemeId: null,
    selectedTopic: "all",
    drill: null,
    lastOpener: null,
    modalOpen: false,
    modalReturnFocus: null,
    errorMessage: null
  };

  const els = {
    root: document.getElementById("app-root"),
    announcer: document.getElementById("status-announcer"),
    brandButton: document.getElementById("brand-button"),
    themeToggle: document.getElementById("theme-toggle"),
    offlineIndicator: document.getElementById("offline-indicator"),
    resetModal: document.getElementById("reset-modal"),
    resetCancelBtn: document.getElementById("reset-cancel-btn"),
    resetConfirmBtn: document.getElementById("reset-confirm-btn")
  };

  /* ---------- Utilities ---------- */

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined && text !== null) {
      node.textContent = String(text);
    }
    return node;
  }

  function svgIcon(paths, size = 18) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    paths.forEach((d) => {
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", d);
      svg.appendChild(path);
    });
    return svg;
  }

  function announce(message) {
    els.announcer.textContent = "";
    window.setTimeout(() => {
      els.announcer.textContent = message;
    }, 20);
  }

  function makeQuestionKey(question) {
    return `${question.theme}::${question.topic}::${question.prompt}`;
  }

  function shuffle(items) {
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function capitalizeLabel(text) {
    if (!text) {
      return "";
    }
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function focusViewHeading() {
    window.requestAnimationFrame(() => {
      const heading = els.root.querySelector("h1");
      if (heading) {
        heading.setAttribute("tabindex", "-1");
        heading.focus({ preventScroll: true });
      }
      window.scrollTo({ top: 0, behavior: "auto" });
    });
  }

  /* ---------- Storage ---------- */

  function safeReadStorage(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function safeWriteStorage(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Ignore storage quota or private browsing errors gracefully.
    }
  }

  function loadProgress() {
    state.mastered.clear();
    state.missed.clear();
    const raw = safeReadStorage(PROGRESS_STORAGE_KEY);
    if (!raw) {
      return;
    }
    try {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.mastered)) {
        parsed.mastered.forEach((k) => {
          if (typeof k === "string") {
            state.mastered.add(k);
          }
        });
      }
      if (parsed && Array.isArray(parsed.missed)) {
        parsed.missed.forEach((k) => {
          if (typeof k === "string" && !state.mastered.has(k)) {
            state.missed.add(k);
          }
        });
      }
    } catch {
      // Ignore malformed stored progress.
    }
  }

  function saveProgress() {
    const payload = {
      mastered: Array.from(state.mastered),
      missed: Array.from(state.missed)
    };
    safeWriteStorage(PROGRESS_STORAGE_KEY, JSON.stringify(payload));
  }

  function pruneProgressToContent() {
    const validKeys = new Set(state.questions.map((q) => q._key));
    let changed = false;
    Array.from(state.mastered).forEach((k) => {
      if (!validKeys.has(k)) {
        state.mastered.delete(k);
        changed = true;
      }
    });
    Array.from(state.missed).forEach((k) => {
      if (!validKeys.has(k) || state.mastered.has(k)) {
        state.missed.delete(k);
        changed = true;
      }
    });
    if (changed) {
      saveProgress();
    }
  }

  /* ---------- Color Scheme ---------- */

  function isDarkActive() {
    const explicit = document.documentElement.getAttribute("data-theme");
    if (explicit === "dark") {
      return true;
    }
    if (explicit === "light") {
      return false;
    }
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  }

  function syncThemeButton() {
    const dark = isDarkActive();
    els.themeToggle.setAttribute("aria-pressed", String(dark));
    els.themeToggle.setAttribute(
      "aria-label",
      dark ? "Switch to light mode" : "Switch to dark mode"
    );
  }

  function applyStoredTheme() {
    const saved = safeReadStorage(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark") {
      document.documentElement.setAttribute("data-theme", saved);
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
    syncThemeButton();
  }

  function toggleTheme() {
    const next = isDarkActive() ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    safeWriteStorage(THEME_STORAGE_KEY, next);
    syncThemeButton();
    if (window.AndroidBridge && typeof window.AndroidBridge.onThemeChanged === "function") {
      window.AndroidBridge.onThemeChanged(next === "dark");
    }
    announce(`Switched to ${next} mode`);
  }

  /* ---------- Data helpers ---------- */

  function getQuestionsForTheme(themeId) {
    return state.questions.filter((q) => q.theme === themeId);
  }

  function getTopicsForTheme(themeId) {
    const topics = [];
    const seen = new Set();
    state.questions.forEach((q) => {
      if (q.theme === themeId && q.topic && !seen.has(q.topic)) {
        seen.add(q.topic);
        topics.push(q.topic);
      }
    });
    return topics;
  }

  function countStats(list) {
    let mastered = 0;
    let missed = 0;
    list.forEach((q) => {
      if (state.mastered.has(q._key)) {
        mastered += 1;
      } else if (state.missed.has(q._key)) {
        missed += 1;
      }
    });
    return {
      total: list.length,
      mastered,
      missed,
      pct: list.length > 0 ? Math.round((mastered / list.length) * 100) : 0
    };
  }

  function getAllMissedQuestions() {
    return state.questions.filter((q) => state.missed.has(q._key));
  }

  /* ---------- Reusable UI builders ---------- */

  function createProgressBar(value, max, label, thin = false) {
    const progress = document.createElement("progress");
    progress.className = "skill-progress";
    if (thin) {
      progress.classList.add("is-thin");
    }
    if (max > 0 && value >= max) {
      progress.classList.add("is-complete");
    }
    progress.max = Math.max(1, max);
    progress.value = Math.min(Math.max(0, value), progress.max);
    progress.setAttribute("aria-label", label);
    return progress;
  }

  function createBackButton(label, onClick) {
    const btn = el("button", "btn-back");
    btn.type = "button";
    btn.appendChild(svgIcon(["M15 18l-6-6 6-6"], 18));
    btn.appendChild(el("span", "", label));
    btn.addEventListener("click", onClick);
    return btn;
  }

  /* ---------- Navigation & Drill setup ---------- */

  function navigateHome() {
    state.view = "home";
    state.activeThemeId = null;
    state.drill = null;
    render();
    focusViewHeading();
  }

  function openLesson(themeId, resetTopic = true) {
    state.view = "lesson";
    state.activeThemeId = themeId;
    if (resetTopic) {
      state.selectedTopic = "all";
    }
    state.drill = null;
    render();
    focusViewHeading();
  }

  function buildDrillItem(question) {
    const taggedOptions = question.options.map((text, idx) => ({
      text,
      isCorrect: idx === question.answer
    }));
    const shuffledOptions = shuffle(taggedOptions);
    const answerIndex = shuffledOptions.findIndex((item) => item.isCorrect);
    return {
      question,
      options: shuffledOptions.map((item) => item.text),
      answerIndex
    };
  }

  function startDrill(config) {
    const source = config.questions;
    if (!source || source.length === 0) {
      return;
    }
    const items = shuffle(source).map(buildDrillItem);
    state.drill = {
      mode: config.mode, // theme | mixed | mistakes
      title: config.title,
      returnView: config.returnView, // home | lesson
      returnThemeId: config.returnThemeId || null,
      returnTopic: config.returnTopic || "all",
      sourceQuestions: source.slice(),
      items,
      index: 0,
      selectedIndex: null,
      answered: false,
      correctCount: 0,
      missedInRound: []
    };
    state.view = "drill";
    render();
    focusViewHeading();
  }

  function recordAnswer(choiceIndex) {
    const drill = state.drill;
    if (!drill || drill.answered) {
      return;
    }
    const current = drill.items[drill.index];
    const isCorrect = choiceIndex === current.answerIndex;
    drill.selectedIndex = choiceIndex;
    drill.answered = true;

    const key = current.question._key;
    if (isCorrect) {
      drill.correctCount += 1;
      state.mastered.add(key);
      state.missed.delete(key);
    } else {
      drill.missedInRound.push(current.question);
      state.mastered.delete(key);
      state.missed.add(key);
    }
    saveProgress();

    render();
    const verdict = isCorrect
      ? "Correct."
      : `Not quite. The best answer is ${OPTION_LETTERS[current.answerIndex]}: ${current.options[current.answerIndex]}.`;
    announce(`${verdict} ${current.question.explanation}`);

    window.requestAnimationFrame(() => {
      const nextBtn = els.root.querySelector("#drill-next-btn");
      if (nextBtn) {
        nextBtn.focus({ preventScroll: false });
      }
    });
  }

  function advanceDrill() {
    const drill = state.drill;
    if (!drill || !drill.answered) {
      return;
    }
    if (drill.index + 1 < drill.items.length) {
      drill.index += 1;
      drill.selectedIndex = null;
      drill.answered = false;
      render();
      focusViewHeading();
    } else {
      state.view = "results";
      render();
      focusViewHeading();
    }
  }

  function exitDrill() {
    const drill = state.drill;
    if (!drill) {
      navigateHome();
      return;
    }
    if (drill.returnView === "lesson" && drill.returnThemeId) {
      openLesson(drill.returnThemeId, false);
    } else {
      navigateHome();
    }
  }

  /* ---------- Views ---------- */

  function renderHome() {
    const stack = el("div", "view-stack");
    const overall = countStats(state.questions);
    const allMissed = getAllMissedQuestions();

    // Hero mastery card
    const hero = el("section", "hero-card");
    const heroTop = el("div", "hero-top");
    const titleBox = el("div");
    titleBox.appendChild(el("p", "eyebrow", "GRE & GMAT Writing Guide"));
    titleBox.appendChild(el("h1", "page-title", "Master clear, persuasive sentences"));
    titleBox.appendChild(
      el(
        "p",
        "page-subtitle",
        "Study eight core writing themes offline, practice targeted drills, and review missed items anytime."
      )
    );
    const statPill = el("div", "hero-stat-pill");
    statPill.appendChild(el("span", "hero-pct", `${overall.pct}%`));
    statPill.appendChild(el("span", "hero-pct-label", "Mastered"));
    heroTop.appendChild(titleBox);
    heroTop.appendChild(statPill);
    hero.appendChild(heroTop);

    hero.appendChild(
      createProgressBar(
        overall.mastered,
        overall.total,
        `Overall mastery: ${overall.mastered} of ${overall.total} questions mastered`
      )
    );

    const statsRow = el("div", "stats-row");
    const sMastered = el("span", "stat-item");
    sMastered.appendChild(el("strong", "", String(overall.mastered)));
    sMastered.appendChild(document.createTextNode(` of ${overall.total} mastered`));

    const sMissed = el("span", "stat-item");
    sMissed.appendChild(el("strong", "", String(overall.missed)));
    sMissed.appendChild(document.createTextNode(" to review"));

    const sThemes = el("span", "stat-item");
    sThemes.appendChild(el("strong", "", String(state.themes.length)));
    sThemes.appendChild(document.createTextNode(" themes"));

    statsRow.appendChild(sMastered);
    statsRow.appendChild(sMissed);
    statsRow.appendChild(sThemes);
    hero.appendChild(statsRow);

    // Quick actions
    const actions = el("div", "action-grid");
    const mixedBtn = el("button", "btn btn-primary");
    mixedBtn.type = "button";
    mixedBtn.appendChild(svgIcon(["M16 3h5v5", "M4 20L21 3", "M21 16v5h-5", "M15 15l6 6", "M4 4l5 5"], 18));
    mixedBtn.appendChild(el("span", "", "Mixed round"));
    mixedBtn.appendChild(el("span", "count-pill", String(Math.min(12, state.questions.length))));
    mixedBtn.addEventListener("click", () => {
      const roundSize = Math.min(12, state.questions.length);
      const selected = shuffle(state.questions).slice(0, roundSize);
      startDrill({
        mode: "mixed",
        title: "Mixed round",
        questions: selected,
        returnView: "home"
      });
    });

    const reviewBtn = el("button", "btn btn-secondary");
    reviewBtn.type = "button";
    reviewBtn.disabled = allMissed.length === 0;
    reviewBtn.appendChild(svgIcon(["M3 12a9 9 0 1 0 3-6.7L3 8", "M3 3v5h5"], 18));
    reviewBtn.appendChild(el("span", "", "Review mistakes"));
    reviewBtn.appendChild(el("span", "count-pill", String(allMissed.length)));
    reviewBtn.setAttribute(
      "aria-label",
      allMissed.length === 0
        ? "Review mistakes, none currently missed"
        : `Review ${allMissed.length} missed ${allMissed.length === 1 ? "question" : "questions"}`
    );
    reviewBtn.addEventListener("click", () => {
      startDrill({
        mode: "mistakes",
        title: "Review mistakes",
        questions: allMissed,
        returnView: "home"
      });
    });

    const resetBtn = el("button", "btn btn-ghost");
    resetBtn.type = "button";
    resetBtn.disabled = overall.mastered === 0 && overall.missed === 0;
    resetBtn.textContent = "Reset progress";
    resetBtn.addEventListener("click", () => openResetModal(resetBtn));

    actions.appendChild(mixedBtn);
    actions.appendChild(reviewBtn);
    actions.appendChild(resetBtn);
    hero.appendChild(actions);

    stack.appendChild(hero);

    // Theme heading
    const headingRow = el("div", "section-heading-row");
    headingRow.appendChild(el("h2", "section-title", "Eight study themes"));
    headingRow.appendChild(el("span", "section-meta", `${state.questions.length} questions total`));
    stack.appendChild(headingRow);

    // Theme grid
    const grid = el("div", "theme-grid");
    state.themes.forEach((theme, idx) => {
      const qs = getQuestionsForTheme(theme.id);
      const stats = countStats(qs);
      const topics = getTopicsForTheme(theme.id);

      const card = el("button", "theme-card");
      card.type = "button";
      card.setAttribute(
        "aria-label",
        `${theme.title}. ${stats.mastered} of ${stats.total} questions mastered.${stats.missed > 0 ? ` ${stats.missed} missed.` : ""}`
      );
      card.addEventListener("click", () => openLesson(theme.id, true));

      const head = el("div", "theme-card-head");
      head.appendChild(el("span", "theme-index", String(idx + 1)));

      const group = el("div", "theme-title-group");
      group.appendChild(el("h3", "theme-card-title", theme.title));
      const summaryLine =
        topics.length > 1
          ? `${theme.summary} (${topics.length} topics)`
          : theme.summary;
      group.appendChild(el("p", "theme-card-summary", summaryLine));
      head.appendChild(group);

      const chevron = el("span", "theme-card-chevron");
      chevron.appendChild(svgIcon(["M9 18l6-6-6-6"], 18));
      head.appendChild(chevron);
      card.appendChild(head);

      const progWrap = el("div", "progress-track");
      const progRow = el("div", "theme-progress-row");
      const leftText = el(
        "span",
        stats.total > 0 && stats.mastered === stats.total ? "is-done-text" : "",
        `${stats.mastered}/${stats.total} mastered`
      );
      const rightText = el(
        "span",
        stats.missed > 0 ? "is-missed-text" : "",
        stats.missed > 0 ? `${stats.missed} to review` : `${stats.pct}%`
      );
      progRow.appendChild(leftText);
      progRow.appendChild(rightText);
      progWrap.appendChild(progRow);
      progWrap.appendChild(
        createProgressBar(
          stats.mastered,
          stats.total,
          `${theme.title} progress: ${stats.pct}%`,
          true
        )
      );
      card.appendChild(progWrap);

      grid.appendChild(card);
    });

    stack.appendChild(grid);
    return stack;
  }

  function renderLesson() {
    const theme = state.themeById.get(state.activeThemeId);
    if (!theme) {
      return renderHome();
    }

    const themeQuestions = getQuestionsForTheme(theme.id);
    const topics = getTopicsForTheme(theme.id);
    const hasTopicFilters = topics.length > 1;
    if (!hasTopicFilters || (state.selectedTopic !== "all" && !topics.includes(state.selectedTopic))) {
      state.selectedTopic = "all";
    }

    const filteredQuestions =
      state.selectedTopic === "all"
        ? themeQuestions
        : themeQuestions.filter((q) => q.topic === state.selectedTopic);
    const filteredStats = countStats(filteredQuestions);
    const filteredMissed = filteredQuestions.filter((q) => state.missed.has(q._key));

    const stack = el("div", "view-stack");
    stack.appendChild(createBackButton("All themes", navigateHome));

    // Lesson header + bullets
    const card = el("section", "surface-card");
    const themeIndex = state.themes.findIndex((t) => t.id === theme.id) + 1;
    card.appendChild(el("p", "eyebrow", `Theme ${themeIndex} of ${state.themes.length}`));
    card.appendChild(el("h1", "page-title", theme.title));
    card.appendChild(el("p", "page-subtitle", theme.summary));

    const list = el("ul", "lesson-list");
    theme.lesson.forEach((bullet) => {
      const li = el("li", "lesson-item");
      const sepIdx = bullet.indexOf(": ");
      if (sepIdx > 0 && sepIdx < 48) {
        li.appendChild(el("span", "lesson-lead", `${bullet.slice(0, sepIdx + 1)} `));
        li.appendChild(document.createTextNode(bullet.slice(sepIdx + 2)));
      } else {
        li.textContent = bullet;
      }
      list.appendChild(li);
    });
    card.appendChild(list);
    stack.appendChild(card);

    // Practice & topic filter card
    const practiceCard = el("section", "surface-card view-stack");

    if (hasTopicFilters) {
      const filterWrap = el("div", "filter-section");
      filterWrap.appendChild(el("h2", "section-title", "Filter by topic"));
      const chips = el("div", "chip-group");
      chips.setAttribute("role", "group");
      chips.setAttribute("aria-label", `${theme.title} topics`);

      const allStats = countStats(themeQuestions);
      const allChip = el("button", "filter-chip");
      allChip.type = "button";
      allChip.setAttribute("aria-pressed", String(state.selectedTopic === "all"));
      allChip.appendChild(el("span", "", "All topics"));
      allChip.appendChild(el("span", "chip-count", `${allStats.mastered}/${allStats.total}`));
      allChip.addEventListener("click", () => {
        state.selectedTopic = "all";
        render();
        announce(`Showing all ${allStats.total} ${theme.title} questions`);
      });
      chips.appendChild(allChip);

      topics.forEach((topic) => {
        const tQs = themeQuestions.filter((q) => q.topic === topic);
        const tStats = countStats(tQs);
        const chip = el("button", "filter-chip");
        chip.type = "button";
        chip.setAttribute("aria-pressed", String(state.selectedTopic === topic));
        chip.appendChild(el("span", "", capitalizeLabel(topic)));
        chip.appendChild(el("span", "chip-count", `${tStats.mastered}/${tStats.total}`));
        chip.addEventListener("click", () => {
          state.selectedTopic = topic;
          render();
          announce(`Filtered to ${topic}: ${tStats.mastered} of ${tStats.total} mastered`);
        });
        chips.appendChild(chip);
      });

      filterWrap.appendChild(chips);
      practiceCard.appendChild(filterWrap);
    }

    const progWrap = el("div", "progress-track");
    const progRow = el("div", "theme-progress-row");
    const scopeLabel =
      state.selectedTopic === "all" ? theme.title : capitalizeLabel(state.selectedTopic);
    progRow.appendChild(el("span", "", `${scopeLabel} mastery`));
    progRow.appendChild(
      el("span", "", `${filteredStats.mastered}/${filteredStats.total} (${filteredStats.pct}%)`)
    );
    progWrap.appendChild(progRow);
    progWrap.appendChild(
      createProgressBar(
        filteredStats.mastered,
        filteredStats.total,
        `${scopeLabel} mastery: ${filteredStats.pct}%`,
        true
      )
    );
    practiceCard.appendChild(progWrap);

    const actions = el("div", "lesson-actions");
    const startBtn = el("button", "btn btn-primary");
    startBtn.type = "button";
    const drillLabel =
      state.selectedTopic === "all"
        ? `Start ${theme.title} drill`
        : `Practice ${state.selectedTopic}`;
    startBtn.appendChild(el("span", "", drillLabel));
    startBtn.appendChild(el("span", "count-pill", String(filteredQuestions.length)));
    startBtn.addEventListener("click", () => {
      startDrill({
        mode: "theme",
        title: state.selectedTopic === "all" ? theme.title : `${theme.title}: ${capitalizeLabel(state.selectedTopic)}`,
        questions: filteredQuestions,
        returnView: "lesson",
        returnThemeId: theme.id,
        returnTopic: state.selectedTopic
      });
    });
    actions.appendChild(startBtn);

    if (filteredMissed.length > 0) {
      const reviewBtn = el("button", "btn btn-secondary");
      reviewBtn.type = "button";
      reviewBtn.appendChild(el("span", "", "Review missed"));
      reviewBtn.appendChild(el("span", "count-pill", String(filteredMissed.length)));
      reviewBtn.addEventListener("click", () => {
        startDrill({
          mode: "mistakes",
          title: `Missed in ${scopeLabel}`,
          questions: filteredMissed,
          returnView: "lesson",
          returnThemeId: theme.id,
          returnTopic: state.selectedTopic
        });
      });
      actions.appendChild(reviewBtn);
    }

    practiceCard.appendChild(actions);
    stack.appendChild(practiceCard);
    return stack;
  }

  function renderDrill() {
    const drill = state.drill;
    if (!drill || drill.items.length === 0) {
      return renderHome();
    }

    const item = drill.items[drill.index];
    const q = item.question;
    const total = drill.items.length;
    const position = drill.index + 1;

    const stack = el("div", "view-stack");

    // Top bar
    const topBar = el("div", "drill-topbar");
    const backLabel = drill.returnView === "lesson" ? "Back to lesson" : "All themes";
    topBar.appendChild(createBackButton(backLabel, exitDrill));

    const metaRight = el("div", "drill-meta-right");
    metaRight.appendChild(el("span", "", drill.title));
    metaRight.appendChild(el("span", "count-pill", `${position} / ${total}`));
    topBar.appendChild(metaRight);
    stack.appendChild(topBar);

    stack.appendChild(
      createProgressBar(
        drill.answered ? position : drill.index,
        total,
        `Drill progress: question ${position} of ${total}`,
        true
      )
    );

    // Question card
    const card = el("section", "question-card");
    const topicText = q.topic ? capitalizeLabel(q.topic) : (state.themeById.get(q.theme)?.title || q.theme);
    const badgeRow = el("div");
    badgeRow.appendChild(el("span", "topic-badge", topicText));
    card.appendChild(badgeRow);

    const promptHeading = el("h1", "prompt-text", q.prompt);
    card.appendChild(promptHeading);

    const optionsWrap = el("div", "options-list");
    optionsWrap.setAttribute("role", "group");
    optionsWrap.setAttribute("aria-label", "Answer choices");

    item.options.forEach((optText, idx) => {
      const btn = el("button", "option-button");
      btn.type = "button";
      btn.disabled = drill.answered;

      let stateLabel = null;
      if (drill.answered) {
        if (idx === item.answerIndex) {
          btn.classList.add("is-correct");
          stateLabel = "Correct";
        } else if (idx === drill.selectedIndex) {
          btn.classList.add("is-wrong");
          stateLabel = "Your choice";
        } else {
          btn.classList.add("is-dimmed");
        }
      }

      btn.appendChild(el("span", "option-letter", OPTION_LETTERS[idx] || String(idx + 1)));
      btn.appendChild(el("span", "option-copy", optText));
      if (stateLabel) {
        btn.appendChild(el("span", "option-state", stateLabel));
      }

      btn.addEventListener("click", () => recordAnswer(idx));
      optionsWrap.appendChild(btn);
    });
    card.appendChild(optionsWrap);

    if (drill.answered) {
      const wasCorrect = drill.selectedIndex === item.answerIndex;
      const feedback = el("div", `feedback-card ${wasCorrect ? "is-correct" : "is-wrong"}`);
      feedback.setAttribute("role", "status");
      feedback.appendChild(
        el(
          "p",
          "feedback-verdict",
          wasCorrect ? "Correct — added to mastered" : "Not quite — saved to Review mistakes"
        )
      );
      feedback.appendChild(el("p", "feedback-explanation", q.explanation));
      card.appendChild(feedback);

      const nextRow = el("div", "drill-next-row");
      const nextBtn = el("button", "btn btn-primary");
      nextBtn.id = "drill-next-btn";
      nextBtn.type = "button";
      const isLast = drill.index + 1 >= total;
      nextBtn.appendChild(el("span", "", isLast ? "See results" : "Next question"));
      nextBtn.appendChild(svgIcon(["M5 12h14", "M12 5l7 7-7 7"], 18));
      nextBtn.addEventListener("click", advanceDrill);
      nextRow.appendChild(nextBtn);
      card.appendChild(nextRow);
    } else {
      card.appendChild(el("p", "shortcut-hint", "Tip: press keys 1–4 to answer"));
    }

    stack.appendChild(card);
    return stack;
  }

  function renderResults() {
    const drill = state.drill;
    if (!drill) {
      return renderHome();
    }

    const total = drill.items.length;
    const accuracy = total > 0 ? Math.round((drill.correctCount / total) * 100) : 0;

    const stack = el("div", "view-stack");
    const hero = el("section", "surface-card results-hero");
    hero.appendChild(el("p", "eyebrow", "Round complete"));
    hero.appendChild(el("h1", "page-title", drill.title));
    hero.appendChild(el("p", "results-score", `${drill.correctCount} / ${total}`));
    hero.appendChild(el("p", "results-accuracy", `${accuracy}% accuracy`));
    const message =
      drill.missedInRound.length === 0
        ? "Clean sweep! Every question in this round is marked mastered."
        : `${drill.missedInRound.length} ${drill.missedInRound.length === 1 ? "item was" : "items were"} saved to Review mistakes.`;
    hero.appendChild(el("p", "page-subtitle", message));
    stack.appendChild(hero);

    const actions = el("div", "lesson-actions");
    if (drill.missedInRound.length > 0) {
      const reviewBtn = el("button", "btn btn-primary");
      reviewBtn.type = "button";
      reviewBtn.appendChild(el("span", "", "Practice missed items"));
      reviewBtn.appendChild(el("span", "count-pill", String(drill.missedInRound.length)));
      reviewBtn.addEventListener("click", () => {
        startDrill({
          mode: "mistakes",
          title: `Review: ${drill.title}`,
          questions: drill.missedInRound.slice(),
          returnView: drill.returnView,
          returnThemeId: drill.returnThemeId,
          returnTopic: drill.returnTopic
        });
      });
      actions.appendChild(reviewBtn);
    }

    const retryBtn = el("button", drill.missedInRound.length === 0 ? "btn btn-primary" : "btn btn-secondary");
    retryBtn.type = "button";
    retryBtn.textContent = "Practice again";
    retryBtn.addEventListener("click", () => {
      startDrill({
        mode: drill.mode,
        title: drill.title,
        questions: drill.sourceQuestions.slice(),
        returnView: drill.returnView,
        returnThemeId: drill.returnThemeId,
        returnTopic: drill.returnTopic
      });
    });
    actions.appendChild(retryBtn);

    if (drill.returnView === "lesson" && drill.returnThemeId) {
      const lessonBtn = el("button", "btn btn-secondary");
      lessonBtn.type = "button";
      lessonBtn.textContent = "Back to lesson";
      lessonBtn.addEventListener("click", () => openLesson(drill.returnThemeId, false));
      actions.appendChild(lessonBtn);
    }

    const homeBtn = el("button", "btn btn-ghost");
    homeBtn.type = "button";
    homeBtn.textContent = "Home";
    homeBtn.addEventListener("click", navigateHome);
    actions.appendChild(homeBtn);

    stack.appendChild(actions);

    if (drill.missedInRound.length > 0) {
      const missedCard = el("section", "surface-card");
      missedCard.appendChild(el("h2", "section-title", "Missed in this round"));
      const list = el("ul", "missed-summary-list");
      drill.missedInRound.forEach((q) => {
        const li = el("li", "missed-summary-item");
        li.appendChild(el("p", "missed-summary-topic", q.topic || state.themeById.get(q.theme)?.title || q.theme));
        li.appendChild(el("p", "missed-summary-prompt", q.prompt));
        li.appendChild(el("p", "missed-summary-answer", `Best answer: ${q.options[q.answer]}`));
        list.appendChild(li);
      });
      missedCard.appendChild(list);
      stack.appendChild(missedCard);
    }

    return stack;
  }

  function renderError(message) {
    const panel = el("section", "state-panel");
    panel.setAttribute("role", "alert");
    panel.appendChild(el("h1", "state-title", "Could not load study content"));
    panel.appendChild(el("p", "state-copy", message));
    const retryBtn = el("button", "btn btn-primary", "Try again");
    retryBtn.type = "button";
    retryBtn.addEventListener("click", boot);
    panel.appendChild(retryBtn);
    return panel;
  }

  function render() {
    els.root.textContent = "";
    if (state.errorMessage) {
      els.root.appendChild(renderError(state.errorMessage));
      return;
    }

    let viewNode;
    if (state.view === "lesson") {
      viewNode = renderLesson();
    } else if (state.view === "drill") {
      viewNode = renderDrill();
    } else if (state.view === "results") {
      viewNode = renderResults();
    } else {
      viewNode = renderHome();
    }
    els.root.appendChild(viewNode);
  }

  /* ---------- In-page Reset Modal ---------- */

  function openResetModal(triggerEl) {
    state.modalOpen = true;
    state.modalReturnFocus = triggerEl || document.activeElement;
    els.resetModal.hidden = false;
    window.requestAnimationFrame(() => {
      els.resetCancelBtn.focus();
    });
  }

  function closeResetModal() {
    if (!state.modalOpen) {
      return;
    }
    state.modalOpen = false;
    els.resetModal.hidden = true;
    if (state.modalReturnFocus && typeof state.modalReturnFocus.focus === "function") {
      state.modalReturnFocus.focus();
    }
    state.modalReturnFocus = null;
  }

  function confirmResetProgress() {
    state.mastered.clear();
    state.missed.clear();
    saveProgress();
    closeResetModal();
    render();
    announce("All study progress has been reset.");
  }

  /* ---------- Offline & Service Worker ---------- */

  function updateOfflineBadge() {
    const isOffline = typeof navigator.onLine === "boolean" && !navigator.onLine;
    els.offlineIndicator.hidden = !isOffline;
  }

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) {
      return;
    }
    const isLocalhost =
      window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
    const isAndroidLocalOrigin = window.location.hostname === "sentence-skills.local";
    if (isAndroidLocalOrigin) {
      return;
    }
    if (window.location.protocol === "https:" || isLocalhost) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js").catch(() => {
          // Offline caching will retry on the next visit.
        });
      });
    }
  }

  /* ---------- Events & Native Hooks ---------- */

  function handleKeyDown(event) {
    if (state.modalOpen) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeResetModal();
      } else if (event.key === "Tab") {
        const focusables = [els.resetCancelBtn, els.resetConfirmBtn];
        const currentIdx = focusables.indexOf(document.activeElement);
        if (event.shiftKey && currentIdx <= 0) {
          event.preventDefault();
          focusables[focusables.length - 1].focus();
        } else if (!event.shiftKey && currentIdx === focusables.length - 1) {
          event.preventDefault();
          focusables[0].focus();
        }
      }
      return;
    }

    if (state.view === "drill" && state.drill) {
      if (!state.drill.answered && ["1", "2", "3", "4"].includes(event.key)) {
        const idx = Number(event.key) - 1;
        if (idx < state.drill.items[state.drill.index].options.length) {
          event.preventDefault();
          recordAnswer(idx);
        }
      } else if (
        state.drill.answered &&
        event.key === "Enter" &&
        document.activeElement &&
        document.activeElement.tagName !== "BUTTON"
      ) {
        event.preventDefault();
        advanceDrill();
      }
    }
  }

  window.handleAppBack = function handleAppBack() {
    if (state.modalOpen) {
      closeResetModal();
      return true;
    }
    if (state.view === "drill" || state.view === "results") {
      exitDrill();
      return true;
    }
    if (state.view === "lesson") {
      navigateHome();
      return true;
    }
    return false;
  };

  window.applySystemInsets = function applySystemInsets(top, right, bottom, left) {
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty("--inset-top", `${Math.max(0, Number(top) || 0)}px`);
    rootStyle.setProperty("--inset-right", `${Math.max(0, Number(right) || 0)}px`);
    rootStyle.setProperty("--inset-bottom", `${Math.max(0, Number(bottom) || 0)}px`);
    rootStyle.setProperty("--inset-left", `${Math.max(0, Number(left) || 0)}px`);
  };

  /* ---------- Bootstrap ---------- */

  function validateContent(data) {
    if (!data || !Array.isArray(data.themes) || !Array.isArray(data.questions)) {
      throw new Error("content.json is missing themes or questions arrays.");
    }
    if (data.themes.length === 0 || data.questions.length === 0) {
      throw new Error("content.json contains no study data.");
    }
  }

  async function boot() {
    state.errorMessage = null;
    try {
      const response = await fetch(CONTENT_URL, { cache: "no-cache" });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} while loading content.json.`);
      }
      const data = await response.json();
      validateContent(data);

      state.themes = data.themes;
      state.themeById.clear();
      data.themes.forEach((t) => {
        state.themeById.set(t.id, t);
      });

      state.questions = data.questions
        .filter(
          (q) =>
            q &&
            typeof q.theme === "string" &&
            typeof q.prompt === "string" &&
            Array.isArray(q.options) &&
            q.options.length >= 2 &&
            typeof q.answer === "number" &&
            q.answer >= 0 &&
            q.answer < q.options.length &&
            typeof q.explanation === "string"
        )
        .map((q) => ({
          theme: q.theme,
          topic: typeof q.topic === "string" ? q.topic : "",
          prompt: q.prompt,
          options: q.options.slice(),
          answer: q.answer,
          explanation: q.explanation,
          _key: makeQuestionKey(q)
        }));

      loadProgress();
      pruneProgressToContent();
      state.view = "home";
      render();
    } catch (err) {
      state.errorMessage =
        err && err.message
          ? `Unable to read local content.json (${err.message}). If opening from file://, serve this folder over HTTP or HTTPS.`
          : "Unable to read local content.json.";
      render();
    }
  }

  /* ---------- Init listeners ---------- */

  applyStoredTheme();
  updateOfflineBadge();
  registerServiceWorker();

  els.brandButton.addEventListener("click", navigateHome);
  els.themeToggle.addEventListener("click", toggleTheme);
  els.resetCancelBtn.addEventListener("click", closeResetModal);
  els.resetConfirmBtn.addEventListener("click", confirmResetProgress);
  els.resetModal.addEventListener("click", (event) => {
    if (event.target === els.resetModal) {
      closeResetModal();
    }
  });

  window.addEventListener("keydown", handleKeyDown);
  window.addEventListener("online", updateOfflineBadge);
  window.addEventListener("offline", updateOfflineBadge);

  if (window.matchMedia) {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", syncThemeButton);
    }
  }

  boot();
})();
