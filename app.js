"use strict";

const view = document.querySelector("#view");
const notice = document.querySelector("#notice");
const dialog = document.querySelector("#import-dialog");
const importForm = document.querySelector("#import-form");
const importError = document.querySelector("#import-error");
const restoreFile = document.querySelector("#restore-file");
const hosted = document.documentElement.dataset.storage !== "server";
const themeToggle = document.querySelector("#theme-toggle");

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const next = theme === "dark" ? "Clair" : "Sombre";
  themeToggle.textContent = next;
  themeToggle.setAttribute("aria-label", "Thème " + next.toLowerCase());
}

applyTheme(localStorage.getItem("revisions-theme") === "light" ? "light" : "dark");
themeToggle.onclick = () => {
  const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  localStorage.setItem("revisions-theme", theme);
  applyTheme(theme);
};

const ready = { quizzes: [], attempts: [], categories: [] };
let data = ready;
let category = "SMB";
let search = "";
let reviewHistory = false;
let session = JSON.parse(sessionStorage.getItem("revisions-session") || "null");

function element(tag, attributes = {}, ...children) {
  const item = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (value !== undefined) item.setAttribute(key, value);
  }
  item.append(...children.flat());
  return item;
}

function button(label, style, action) {
  const item = element("button", { class: style, type: "button" }, label);
  item.addEventListener("click", action);
  return item;
}

function link(label, target, style) {
  return element("a", { href: "#" + target, class: style }, label);
}

function showNotice(message = "", error = false, undo = null) {
  notice.replaceChildren(element("span", {}, message));
  if (undo) notice.append(button("Annuler", "quiet small", event => {
    changeStudy(undo, event.currentTarget, "Action annulée.");
  }));
  notice.classList.toggle("error", error);
  notice.classList.toggle("undo-notice", Boolean(undo));
  notice.hidden = !message;
}

async function api(path, body) {
  if (hosted) return browserStore(path, body);
  const response = await fetch("/api/" + path, body === undefined ? {} : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function latestAttempts() {
  const latest = new Map();
  for (const attempt of data.attempts) {
    latest.set(attempt.quiz + "/" + attempt.question_id, attempt);
  }
  return [...latest.values()];
}

const needsReview = attempt => !attempt.success || attempt.unsure;
const problemAttempts = () => latestAttempts().filter(needsReview).reverse();

function title(heading, description = "", action = "") {
  const copy = [element("h1", {}, heading)];
  if (description) copy.push(element("p", { class: "muted" }, description));
  return element("header", { class: "page-title" }, element("div", {}, copy), action);
}

function metric(value, label) {
  return element("div", { class: "metric" },
    element("strong", {}, String(value)), element("span", {}, label));
}

function deckCard(deck) {
  const attempts = data.attempts.filter(attempt => attempt.quiz === deck.id);
  const recent = attempts.at(-1)?.run;
  const round = attempts.filter(attempt => attempt.run === recent);
  const hasScore = round.length === deck.questions.length;
  const score = round.filter(attempt => attempt.success).length;
  return element("article", { class: "card" },
    element("div", { class: "card-top" },
      element("span", { class: "pill" }, deck.category),
      element("span", { class: "meta" }, deck.questions.length + " questions")),
    element("h3", {}, deck.course),
    deck.notice ? element("p", { class: "meta" }, deck.notice) : "",
    element("p", { class: "meta" }, hasScore ? `Dernière série · ${score}/${round.length}`
      : round.length ? `${round.length} réponses enregistrées` : "À faire"),
    button("Commencer", "secondary", () => startSession(deck.title, deck.questions.map(question => ({
      quiz: deck.id, question: question.id,
    })))));
}

function openImport() {
  importError.hidden = true;
  document.querySelector("#import-category").replaceChildren(...data.categories.map(value =>
    element("option", { value }, value)));
  importForm.elements.category.value = (location.hash === "#cours" ? courseCategory : category) || "SMB";
  dialog.showModal();
}

function library() {
  const smb = data.quizzes.filter(deck => deck.category === "SMB").length;
  const problems = problemAttempts();
  const toolbar = element("div", { class: "toolbar" });
  const filter = element("select", { "aria-label": "Matière" },
    element("option", { value: "" }, "Toutes les matières"),
    data.categories.map(value => element("option", { value }, value)));
  const searchInput = element("input", { type: "search", placeholder: "Rechercher un cours",
    "aria-label": "Rechercher un cours", value: search });
  const grid = element("div", { class: "deck-grid" });

  function showDecks() {
    const query = search.trim().toLocaleLowerCase("fr");
    const decks = data.quizzes.filter(deck => (!category || category === deck.category) &&
      (deck.course + " " + deck.title).toLocaleLowerCase("fr").includes(query));
    decks.sort((a, b) => a.course.localeCompare(b.course, "fr", { numeric: true }));
    grid.classList.toggle("deck-grid", decks.length > 0);
    grid.replaceChildren(...(decks.length ? decks.map(deckCard) : [
      element("p", { class: "empty" }, "Aucune série pour cette recherche."),
    ]));
  }

  filter.value = category;
  filter.onchange = () => { category = filter.value; showDecks(); };
  searchInput.oninput = () => { search = searchInput.value; showDecks(); };
  toolbar.append(filter, searchInput);
  showDecks();

  const content = [title("Séries de QCM", "Objectif SMB · zéro faute",
    button("Importer un QCM", "primary", openImport)),
  element("div", { class: "metrics" },
    metric(smb, "Séries de SMB"), metric(data.attempts.length, "Réponses enregistrées"),
    metric(problems.length, "Questions à retravailler"))];
  if (hosted && !data.quizzes.length) {
    content.push(element("p", { class: "notice" }, "Tes séries et tes réponses sont sauvegardées dans ce navigateur. ",
      link("Importer un journal existant", "historique")));
  }
  if (session && session.index < session.items.length) {
    content.push(link("Reprendre la série en cours", "session", "secondary"));
  }
  view.replaceChildren(...content, element("h2", {}, "Bibliothèque"), toolbar, grid);
}

const formatDate = date => new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "medium", timeStyle: "short",
}).format(new Date(date));

function resultLabel(attempt) {
  return element("span", { class: "pill " + (!attempt.success ? "wrong" : attempt.unsure ? "unsure" : "") },
    !attempt.success ? "Erreur" : attempt.unsure ? "Juste avec doute" : "Juste");
}

function feedback(attempt) {
  const items = attempt.options.map((text, index) => {
    const chosen = attempt.selected.includes(index);
    const correct = attempt.correct.includes(index);
    let status;
    if (attempt.type === "vf") {
      status = `Attendu : ${correct ? "vrai" : "faux"} · Ta réponse : ${chosen ? "vrai" : "faux"}`;
    } else {
      status = `${correct ? "Juste" : "Faux"} · ${chosen ? "cochée" : "non cochée"}`;
    }
    const reason = attempt.rationales[index];
    return element("li", {},
      element("span", { class: "question-text" }, text), " ",
      element("strong", { class: chosen === correct ? "right" : "wrong" }, status),
      reason ? element("div", { class: "muted question-text" }, reason) : "");
  });
  return element("div", { class: "feedback" }, resultLabel(attempt),
    element("ul", {}, items),
    attempt.explanation ? element("p", { class: "question-text" }, attempt.explanation) : "");
}

async function exportJournal() {
  try {
    const journal = await api("backup");
    const file = new Blob([JSON.stringify(journal, null, 2)], { type: "application/json" });
    const href = URL.createObjectURL(file);
    const download = element("a", { href, download: "journal-revisions.json" });
    document.body.append(download);
    download.click();
    download.remove();
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  } catch (failure) {
    showNotice(failure.message, true);
  }
}

restoreFile.onchange = async () => {
  const [file] = restoreFile.files;
  restoreFile.value = "";
  if (!file) return;
  try {
    const result = await api("restore", JSON.parse(await file.text()));
    data = await api("state");
    render();
    showNotice(`Journal importé. ${result.added} réponse(s) ajoutée(s).`);
  } catch (failure) {
    showNotice(failure.message, true);
  }
};

function history(review, course = null) {
  const backupActions = element("div", { class: "actions" },
    button("Exporter le journal", "secondary", exportJournal),
    hosted ? button("Importer un journal", "secondary", () => restoreFile.click()) : "");
  const matches = attempt => !course || courseKey(attempt) === course;
  const pending = problemAttempts().filter(matches);
  const failures = data.attempts.filter(attempt => matches(attempt) && !attempt.success).reverse();
  const showPast = reviewHistory || (course && !pending.length);
  const attempts = review ? (showPast ? failures : pending) : data.attempts.slice().reverse();
  const replay = [...new Map(attempts.map(attempt => [
    attempt.quiz + "/" + attempt.question_id, { quiz: attempt.quiz, question: attempt.question_id },
  ])).values()];
  const list = element("div", { class: "log" });
  for (const attempt of attempts) {
    list.append(element("details", { class: "log-entry" },
      element("summary", {}, resultLabel(attempt), attempt.course),
      element("p", { class: "meta" }, attempt.category + " · " + formatDate(attempt.date)),
      element("p", { class: "question-text" }, attempt.question),
      feedback(attempt)));
  }
  const filters = element("div", { class: "toolbar" });
  if (review) {
    for (const [label, mode] of [["À reprendre", false], ["Toutes les erreurs", true]]) {
      const toggle = button(label, "secondary", () => { reviewHistory = mode; render(); });
      toggle.setAttribute("aria-pressed", String(Boolean(showPast) === mode));
      if (course && !pending.length && !mode) toggle.disabled = true;
      filters.append(toggle);
    }
    if (course) filters.append(link("Retour aux cours", "cours", "quiet"));
  }
  const selectedCourse = course ? allCourses().find(item => item.key === course) : null;
  const courseName = selectedCourse?.label ?? selectedCourse?.course;
  view.replaceChildren(title(review ? "À retravailler" : "Historique",
    review ? courseName || "Retrouve les questions ratées et celles réussies avec un doute."
      : "Toutes tes réponses, avec leur correction.",
    review ? (attempts.length ? button("Rejouer les questions", "primary", () =>
      startSession("Questions à retravailler", replay)) : "") : backupActions),
  ...(review ? [filters] : []),
  attempts.length ? list : element("p", { class: "empty" },
    review ? "Aucune question dans cette vue." : "Tes réponses apparaîtront ici."));
}

function saveSession() {
  sessionStorage.setItem("revisions-session", JSON.stringify(session));
}

function startSession(titleText, items) {
  if (session && session.index < session.items.length &&
      !window.confirm("Remplacer la série en cours ? Tes réponses déjà validées resteront dans l’historique.")) return;
  session = { id: crypto.randomUUID(), title: titleText, items, index: 0 };
  saveSession();
  if (location.hash === "#session") render();
  else location.hash = "session";
}

function sessionResults() {
  const attempts = data.attempts.filter(attempt => attempt.run === session.id);
  const right = attempts.filter(attempt => attempt.success).length;
  const uncertain = attempts.filter(attempt => attempt.success && attempt.unsure).length;
  view.replaceChildren(title("Série terminée", session.title),
    element("div", { class: "metrics" }, metric(`${right}/${attempts.length}`, "Bonnes réponses"),
      metric(attempts.length - right, "Erreurs"), metric(uncertain, "Justes avec doute")),
    element("div", { class: "actions" }, link("Retour aux séries", "series", "secondary"),
      link("Voir mes erreurs", "erreurs", "primary")));
}

function optionLabel(index) {
  return String.fromCharCode(65 + index);
}

function correctedChoices(question, attempt) {
  const multipleStatements = question.type === "vf";
  return question.options.map((text, index) => {
    const chosen = attempt.selected.includes(index);
    const correct = attempt.correct.includes(index);
    const grade = multipleStatements
      ? (chosen === correct ? "right" : "wrong")
      : correct ? "right" : chosen ? "wrong" : "";
    const verdict = multipleStatements
      ? `Ta réponse : ${chosen ? "vrai" : "faux"} · Attendu : ${correct ? "vrai" : "faux"}`
      : correct ? (chosen ? "✓ Bonne réponse · ton choix" : "✓ Bonne réponse") : chosen ? "× Ton choix" : "";
    const reason = attempt.rationales[index];
    return element("div", { class: `answer-choice corrected ${grade}` },
      element("span", { class: "option-index", "aria-hidden": "true" }, optionLabel(index)),
      element("div", { class: "choice-copy" },
        element("div", { class: "question-text" }, text),
        verdict ? element("strong", { class: "verdict" }, verdict) : "",
        reason && grade ? element("p", { class: "question-text rationale" }, reason) : ""));
  });
}

function sessionPage() {
  if (!session) {
    library();
    return;
  }
  if (session.index >= session.items.length) {
    sessionResults();
    return;
  }
  const current = session.items[session.index];
  const deck = data.quizzes.find(deck => deck.id === current.quiz);
  const question = deck?.questions.find(question => question.id === current.question);
  if (!question) {
    view.replaceChildren(title("Question indisponible"), link("Retour aux séries", "series", "secondary"));
    return;
  }
  const single = question.type === "single";
  const vf = question.type === "vf";
  const options = element("div", { class: "options" });
  const form = element("form", {});
  const correction = data.attempts.find(attempt => attempt.run === session.id &&
    attempt.quiz === deck.id && attempt.question_id === question.id);
  if (correction) {
    options.append(...correctedChoices(question, correction));
    const status = element("div", { class: "correction-note", role: "status", tabindex: "-1" },
      resultLabel(correction),
      correction.explanation ? element("p", { class: "question-text" }, correction.explanation) : "");
    form.append(options, status, element("div", { class: "quiz-actions" },
      button(session.index + 1 === session.items.length ? "Voir le résultat" : "Question suivante →",
        "primary", () => {
          session.index += 1;
          saveSession();
          render();
          const heading = view.querySelector("h1");
          heading?.focus();
          window.scrollTo(0, 0);
        })));
  } else {
    const error = element("p", { class: "form-error", role: "alert", hidden: "" });
    const unsure = element("input", { type: "checkbox", name: "unsure" });
    const submit = element("button", { class: "primary", type: "submit" }, "Valider mes réponses");
    let saving = false;

    async function record(selected) {
      if (saving) return;
      saving = true;
      error.hidden = true;
      form.setAttribute("aria-busy", "true");
      const run = session.id;
      const controls = [...form.querySelectorAll("input, button")];
      controls.forEach(control => { control.disabled = true; });
      try {
        const attempt = await api("answer", {
          run, quiz: deck.id, question: question.id, selected, unsure: unsure.checked,
        });
        if (!data.attempts.some(item => item.run === run && item.quiz === attempt.quiz &&
          item.question_id === attempt.question_id)) data.attempts.push(attempt);
        if (location.hash === "#session" && session.id === run) {
          render();
          view.querySelector(".correction-note").focus({ preventScroll: true });
        } else {
          updateNav();
        }
      } catch (failure) {
        error.textContent = failure.message;
        error.hidden = false;
        controls.forEach(control => { control.disabled = false; });
        if (single) {
          const picked = options.querySelector("input:checked");
          if (picked) { picked.checked = false; picked.focus(); }
        }
        saving = false;
        form.removeAttribute("aria-busy");
      }
    }

    question.options.forEach((text, index) => {
      if (vf) {
        const promptId = "statement-" + index;
        const choices = ["Vrai", "Faux"].map((label, value) =>
          element("label", { class: "segment" },
            element("input", { type: "radio", name: "statement-" + index,
              value: String(value), required: "" }), element("span", {}, label)));
        options.append(element("div", { class: "statement" },
          element("span", { class: "option-index", "aria-hidden": "true" }, optionLabel(index)),
          element("span", { class: "question-text", id: promptId }, text),
          element("div", { class: "segments", role: "group", "aria-labelledby": promptId }, choices)));
        return;
      }
      const input = element("input", { class: "choice-input", type: single ? "radio" : "checkbox",
        name: "option", value: String(index) });
      if (single) input.onchange = () => { if (input.checked) record([index]); };
      options.append(element("label", { class: "answer-choice selectable" },
        input, element("span", { class: "option-index", "aria-hidden": "true" }, optionLabel(index)),
        element("span", { class: "question-text" }, text)));
    });

    options.setAttribute("role", "group");
    options.setAttribute("aria-label", vf ? "Affirmations" : "Propositions");
    form.append(element("div", { class: "quiz-instructions" },
      element("span", {}, single ? "Une seule réponse" : vf ? "Vrai ou faux pour chaque affirmation" : "Plusieurs réponses possibles"),
      element("label", { class: "uncertain" }, unsure, "J’hésite")),
    options, error);
    if (!single) form.append(element("div", { class: "quiz-actions" }, submit));
    form.onsubmit = event => {
      event.preventDefault();
      if (single) return;
      const selected = vf
        ? [...form.querySelectorAll('.segments input[value="0"]')].flatMap((field, index) => field.checked ? [index] : [])
        : [...form.querySelectorAll(".choice-input:checked")].map(field => Number(field.value));
      if (!vf && !selected.length) {
        error.textContent = "Sélectionne au moins une réponse.";
        error.hidden = false;
        return;
      }
      record(selected);
    };
  }
  view.replaceChildren(element("div", { class: "session-wrap" },
    element("div", { class: "session-top" }, link("← Séries", "series", "quiet"),
      element("span", { class: "meta" }, `${session.index + 1} / ${session.items.length}`)),
    element("progress", { value: session.index + Number(Boolean(correction)),
      max: session.items.length, "aria-label": "Progression" }),
    element("article", { class: "session" },
      element("p", { class: "meta" }, deck.category + " · " + deck.course),
      element("h1", { class: "question-text", tabindex: "-1" }, question.text),
      deck.notice ? element("p", { class: "meta" }, deck.notice) : "", form)));
}

function updateNav() {
  document.querySelector("#nav-count").textContent = problemAttempts().length || "";
}

function render() {
  if (data === ready) return;
  const [page, course] = (location.hash.slice(1) || "cours").split("/");
  for (const name of ["cours", "planning", "series", "erreurs", "historique"]) {
    const item = document.querySelector("#nav-" + name);
    if (name === page) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  updateNav();
  if (page === "session") sessionPage();
  else if (page === "erreurs" || page === "historique") history(page === "erreurs", course ? decodeURIComponent(course) : null);
  else if (page === "cours") coursesPage();
  else if (page === "planning") planningPage();
  else library();
}

importForm.onsubmit = async event => {
  event.preventDefault();
  const field = importForm.elements;
  const file = field.file.files[0];
  const submit = importForm.querySelector('button[type="submit"]');
  const cancel = document.querySelector("#close-import");
  importError.hidden = true;
  submit.disabled = true;
  cancel.disabled = true;
  try {
    if (file.size > 7_000_000) throw new Error("Choisis un fichier de moins de 7 Mo.");
    const result = await api("import", {
      filename: file.name, content: await file.text(), course: field.course.value,
      category: field.category.value,
    });
    data = await api("state");
    category = field.category.value;
    courseCategory = category;
    search = "";
    importForm.reset();
    dialog.close();
    showNotice(result.duplicate ? "Cette série est déjà dans la bibliothèque." : "La série a été importée.");
    render();
  } catch (failure) {
    importError.textContent = failure.message;
    importError.hidden = false;
  } finally {
    submit.disabled = false;
    cancel.disabled = false;
  }
};

document.querySelector("#close-import").onclick = () => dialog.close();
dialog.addEventListener("cancel", event => {
  if (importForm.querySelector('button[type="submit"]').disabled) event.preventDefault();
});
window.addEventListener("hashchange", () => { reviewHistory = false; showNotice(); render(); window.scrollTo(0, 0); });
api("state").then(state => { data = state; render(); }).catch(error => {
  view.replaceChildren(element("p", { class: "empty" }, "Impossible de charger le journal."));
  showNotice(error.message, true);
});
