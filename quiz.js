"use strict";

const savingRuns = new Set();

function questionKey(quiz, question) {
  return JSON.stringify([quiz, question]);
}

function draftReady(question, draft) {
  if (!draft) return false;
  return question.type === "vf"
    ? draft.answers.length === question.options.length && draft.answers.every(value => typeof value === "boolean")
    : draft.answers.length > 0;
}

function savedChoices(question, draft) {
  return question.type === "vf"
    ? draft.answers.flatMap((answer, index) => answer ? [index] : [])
    : draft.answers;
}

function quizQuestion(entry, { draft, disabled, update, correct }) {
  const { question, index } = entry;
  const vf = question.type === "vf";
  const single = question.type === "single";
  const capture = { answers: draft?.answers.slice() ?? (vf ? question.options.map(() => null) : []),
    unsure: draft?.unsure ?? false };
  const submit = element("button", { class: "secondary", type: "submit",
    disabled: disabled || !draftReady(question, capture) ? "" : undefined }, "Corriger");
  const save = () => {
    submit.disabled = disabled || !draftReady(question, capture);
    update({ answers: capture.answers.slice(), unsure: capture.unsure });
  };
  const options = element("div", { class: "options", role: "group", "aria-label": vf ? "Affirmations" : "Propositions" });

  question.options.forEach((text, optionIndex) => {
    const letter = element("span", { class: "option-index", "aria-hidden": "true" }, optionLabel(optionIndex));
    if (vf) {
      const prompt = "statement-" + index + "-" + optionIndex;
      const choices = [true, false].map(value => {
        const input = element("input", { type: "radio", name: prompt,
          checked: capture.answers[optionIndex] === value ? "" : undefined,
          disabled: disabled ? "" : undefined });
        input.onchange = () => {
          capture.answers[optionIndex] = value;
          save();
        };
        return element("label", { class: "segment" }, input, element("span", {}, value ? "Vrai" : "Faux"));
      });
      options.append(element("div", { class: "statement" }, letter,
        element("span", { class: "question-text", id: prompt }, text),
        element("div", { class: "segments", role: "group", "aria-labelledby": prompt }, choices)));
      return;
    }
    const input = element("input", { class: "choice-input", type: single ? "radio" : "checkbox",
      name: "option-" + index, disabled: disabled ? "" : undefined,
      checked: capture.answers.includes(optionIndex) ? "" : undefined });
    input.onchange = () => {
      if (single) capture.answers = [optionIndex];
      else if (input.checked) capture.answers.push(optionIndex);
      else capture.answers = capture.answers.filter(choice => choice !== optionIndex);
      save();
    };
    options.append(element("label", { class: "answer-choice selectable" }, input, letter,
      element("span", { class: "question-text" }, text)));
  });

  const unsure = element("input", { type: "checkbox", checked: capture.unsure ? "" : undefined,
    disabled: disabled ? "" : undefined });
  unsure.onchange = () => { capture.unsure = unsure.checked; save(); };
  const form = element("form", {}, options, element("div", { class: "quiz-question-actions" },
    element("label", { class: "uncertain" }, unsure, "J’hésite"), submit));
  form.onsubmit = event => {
    event.preventDefault();
    if (draftReady(question, capture)) correct();
  };
  return form;
}

function sessionPage() {
  const active = session;
  if (!active) {
    library();
    return;
  }
  if (active.index >= active.items.length) {
    sessionResults();
    return;
  }

  const decks = new Map(data.quizzes.map(deck => [deck.id, deck]));
  const attempts = new Map(data.attempts.filter(attempt => attempt.run === active.id).map(attempt =>
    [questionKey(attempt.quiz, attempt.question_id), attempt]));
  const entries = active.items.flatMap((item, index) => {
    const deck = decks.get(item.quiz);
    const question = deck?.questions.find(question => question.id === item.question);
    return question ? [{ index, deck, question, key: questionKey(deck.id, question.id) }] : [];
  });
  if (!entries.length) {
    view.replaceChildren(title("Questions indisponibles"), link("Retour aux séries", active.returnTo ?? "series", "secondary"));
    return;
  }

  active.drafts ??= {};
  const busy = savingRuns.has(active.id);
  const readyEntries = () => entries.filter(item => !attempts.has(item.key) && draftReady(item.question, active.drafts[item.key]));
  const corrected = entries.filter(entry => attempts.has(entry.key)).length;
  const total = entries.length;
  const counter = element("span", { class: "meta", role: "status" });
  const gradeAll = button("Corriger tout", "primary", () => grade(readyEntries()));
  const results = button("Voir le résultat", "primary", () => {
    active.index = active.items.length;
    saveSession();
    render();
    window.scrollTo(0, 0);
  });
  const progress = element("progress", { value: corrected, max: total, "aria-label": "Questions corrigées" });
  const list = element("div", { class: "quiz-list" });

  function refreshActions() {
    const ready = readyEntries().length;
    counter.textContent = busy ? "Correction en cours…" : `${corrected}/${total} corrigées · ${ready} à corriger`;
    gradeAll.disabled = busy || !ready;
    gradeAll.hidden = corrected === total;
    results.hidden = corrected !== total;
  }

  async function grade(selected) {
    if (!selected.length || savingRuns.has(active.id)) return;
    savingRuns.add(active.id);
    for (const control of view.querySelectorAll(".quiz-list input, .quiz-list button, .quiz-footer button")) {
      control.disabled = true;
    }
    counter.textContent = "Correction en cours…";
    let error = "";
    try {
      for (const entry of selected) {
        const draft = active.drafts[entry.key];
        const attempt = await api("answer", {
          run: active.id, quiz: entry.deck.id, question: entry.question.id,
          position: entry.index + 1, selected: savedChoices(entry.question, draft), unsure: draft.unsure,
        });
        if (!data.attempts.some(item => item.run === active.id && questionKey(item.quiz, item.question_id) === entry.key)) {
          data.attempts.push(attempt);
        }
        delete active.drafts[entry.key];
      }
    } catch (failure) {
      error = "Correction interrompue. " + failure.message;
    } finally {
      savingRuns.delete(active.id);
      if (session === active) saveSession();
      if (session === active && location.hash === "#session") {
        render();
        if (error) showNotice(error, true);
        else if (selected.length === 1 && active.openQuestion === selected[0].index) {
          view.querySelector(".quiz-item[open] .correction-note")?.focus({ preventScroll: true });
        }
      } else {
        updateNav();
      }
    }
  }

  for (const entry of entries) {
    const { index, deck, question, key } = entry;
    const correction = attempts.get(key);
    const currentDraft = active.drafts[key];
    const state = element("span", { class: "pill neutral" }, "À faire");
    function refreshState(draft) {
      state.textContent = draftReady(question, draft) ? "À corriger"
        : (draft?.answers.some(answer => answer !== null) ? "À compléter" : "À faire");
    }
    refreshState(currentDraft);
    const details = element("details", { class: "quiz-item", name: "quiz-" + active.id,
      open: active.openQuestion === index ? "" : undefined });
    details.append(element("summary", {},
      element("span", { class: "quiz-number" }, "Question " + (index + 1)),
      element("span", { class: "quiz-preview", "aria-hidden": "true" }, question.text),
      correction ? resultLabel(correction) : state));
    details.ontoggle = () => {
      if (!details.isConnected || session !== active) return;
      if (details.open) active.openQuestion = index;
      else if (active.openQuestion === index) active.openQuestion = null;
      saveSession();
    };

    const content = element("div", { class: "quiz-panel" },
      element("p", { class: "meta" }, deck.category + " · " + deck.course),
      element("h2", { class: "question-text" }, question.text));
    if (deck.notice) content.append(element("p", { class: "meta" }, deck.notice));
    if (correction) {
      content.append(element("div", { class: "options" }, correctedChoices(question, correction)),
        element("div", { class: "correction-note", tabindex: "-1" }, resultLabel(correction),
          correction.explanation ? element("p", { class: "question-text" }, correction.explanation) : ""));
    } else {
      content.append(element("p", { class: "meta" }, question.type === "single" ? "Une seule réponse"
        : question.type === "vf" ? "Vrai ou faux pour chaque affirmation" : "Plusieurs réponses possibles"),
      quizQuestion(entry, { draft: currentDraft, disabled: busy, update(draft) {
        active.drafts[key] = draft;
        saveSession();
        refreshState(draft);
        refreshActions();
      }, correct: () => grade([entry]) }));
    }
    details.append(content);
    list.append(details);
  }

  refreshActions();
  view.replaceChildren(element("div", { class: "quiz-sheet" },
    element("header", {},
      link("← Séries", active.returnTo ?? "series", "quiet"),
      title(active.title, `${total} question${total === 1 ? "" : "s"}`),
      progress),
    total < active.items.length ? element("p", { class: "notice" }, "Certaines questions de cette série sont indisponibles.") : "",
    list, element("div", { class: "quiz-footer" }, counter, gradeAll, results)));
}
