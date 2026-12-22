"use strict";

const browserStore = (() => {
  const categories = ["SMB", "Cas de liaison", "PSS", "SFO-Chimie", "SFO-Physique",
    "SFO-Statistiques", "MFE", "Histologie", "Autre"];
  let database;

  function openDatabase() {
    if (!database) {
      database = new Promise((resolve, reject) => {
        const request = indexedDB.open("revisions-medecine", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("journal");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(new Error("Le navigateur ne permet pas d’ouvrir le journal."));
      });
    }
    return database;
  }

  async function access(mode, action) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const writable = mode === "readwrite";
      const transaction = db.transaction("journal", mode);
      const store = transaction.objectStore("journal");
      const request = store.get("state");
      let result;
      let error;
      request.onsuccess = () => {
        const state = request.result || { quizzes: {}, attempts: [] };
        try {
          result = action(state);
          if (writable) store.put(state, "state");
        } catch (failure) {
          error = failure;
          transaction.abort();
        }
      };
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(error || transaction.error || new Error("Échec de la sauvegarde."));
    });
  }

  const clean = value => String(value ?? "").trim();
  const validText = value => typeof value === "string" && value.trim().length > 0;
  const isFlag = value => {
    const flag = clean(value).toLowerCase();
    if (["true", "1", "vrai", "yes"].includes(flag)) return true;
    if (["false", "0", "faux", "no", ""].includes(flag)) return false;
    throw new Error(`Marqueur de correction inconnu : ${value}.`);
  };

  function csvRows(source) {
    const header = source.split(/\r?\n/, 1)[0];
    const delimiter = [",", ";", "\t"].sort((a, b) => header.split(b).length - header.split(a).length)[0];
    const rows = [];
    let field = "";
    let row = [];
    let quoted = false;
    let closed = false;
    for (let i = 0; i < source.length; i++) {
      const char = source[i];
      if (quoted) {
        if (char === '"' && source[i + 1] === '"') { field += '"'; i++; }
        else if (char === '"') { quoted = false; closed = true; }
        else field += char;
      } else if (char === delimiter || char === "\n" || char === "\r") {
        row.push(field);
        field = "";
        closed = false;
        if (char !== delimiter) {
          if (char === "\r" && source[i + 1] === "\n") i++;
          if (row.some(Boolean)) rows.push(row);
          row = [];
        }
      } else if (char === '"' && !field && !closed) {
        quoted = true;
      } else if (closed || char === '"') {
        throw new Error("Le fichier CSV contient un champ mal délimité.");
      } else {
        field += char;
      }
    }
    if (quoted) throw new Error("Le fichier CSV contient un guillemet non fermé.");
    if (row.length || field || closed) rows.push([...row, field]);
    return rows;
  }

  function parseCsv(content) {
    const [header = [], ...rows] = csvRows(content);
    const fields = header.map(field => clean(field).toLowerCase());
    const indexes = fields.flatMap(field => {
      const match = /^option(\d+)$/.exec(field);
      return match && fields.includes("flag" + match[1]) ? [match[1]] : [];
    }).sort((a, b) => Number(a) - Number(b));
    if (!fields.includes("question") || indexes.length < 2) {
      throw new Error("Utilise un CSV de QCM Notebook2Anki avec les colonnes Question, Option1, Flag1, etc.");
    }
    return rows.map((row, i) => {
      if (row.length !== fields.length) throw new Error(`Ligne CSV ${i + 2} : nombre de colonnes incorrect.`);
      const get = name => clean(row[fields.indexOf(name)]);
      return {
        question: get("question"),
        answerOptions: indexes.filter(index => get("option" + index)).map(index => ({
          text: get("option" + index), isCorrect: get("flag" + index), rationale: get("rationale" + index),
        })),
      };
    });
  }

  async function parseDeck({ filename, content, course, category }) {
    const extension = filename.split(".").at(-1).toLowerCase();
    const source = content.replace(/^\uFEFF/, "");
    const raw = extension === "csv" ? parseCsv(source) : JSON.parse(source);
    const rows = Array.isArray(raw) ? raw : raw?.questions || raw?.quiz;
    if (!Array.isArray(rows) || !rows.length) throw new Error("Le fichier ne contient aucune question.");
    const questions = rows.map((row, index) => {
      const text = clean(row?.question || row?.text);
      const choices = row?.answerOptions || row?.options;
      if (!text || !Array.isArray(choices) || choices.length < 2) {
        throw new Error(`Question ${index + 1} : il faut un énoncé et au moins deux propositions.`);
      }
      const options = choices.map(item => ({
        text: clean(item?.text), correct: isFlag(item?.isCorrect ?? item?.correct),
        rationale: clean(item?.rationale ?? item?.explanation),
      }));
      const correct = options.filter(option => option.correct).length;
      if (options.some(option => !option.text) || !correct) {
        throw new Error(`Question ${index + 1} : vérifie les propositions et la réponse juste.`);
      }
      return { id: String(index + 1), type: correct > 1 ? "multi" : "single",
        text, options, explanation: clean(row.explanation) };
    });
    const input = JSON.stringify([category, course, questions]);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
    const id = [...new Uint8Array(digest).slice(0, 12)].map(n => n.toString(16).padStart(2, "0")).join("");
    return { id, title: clean(raw?.title) || filename.replace(/\.[^.]+$/, ""), category, course, questions };
  }

  function answer(state, body) {
    const deck = state.quizzes[body.quiz];
    const question = deck?.questions.find(item => item.id === body.question);
    if (!question) throw new Error("Cette question est introuvable.");
    const key = item => item.run === body.run && item.quiz === body.quiz && item.question_id === body.question;
    const prior = state.attempts.find(key);
    if (prior) return prior;
    const selected = body.selected.slice().sort((a, b) => a - b);
    const correct = question.options.flatMap((option, index) => option.correct ? [index] : []);
    const result = {
      run: body.run, quiz: deck.id, quiz_title: deck.title, course: deck.course, category: deck.category,
      question_id: question.id, question: question.text, type: question.type,
      options: question.options.map(option => option.text), selected, correct,
      success: JSON.stringify(selected) === JSON.stringify(correct), unsure: body.unsure,
      explanation: question.explanation, rationales: question.options.map(option => option.rationale),
      date: new Date().toISOString(),
    };
    if (Number.isInteger(body.position) && body.position >= 1) result.position = body.position;
    state.attempts.push(result);
    return result;
  }

  function changeStudy(state, body) {
    const study = state.study ??= {};
    const updated = new Date().toISOString();
    if (body.action === "add" || body.action === "schedule") {
      for (const task of body.tasks) {
        const previous = study[task.id];
        if (previous && (body.action === "add" || previous.done || previous.removed)) continue;
        study[task.id] = { ...task, updated };
      }
    } else {
      const task = study[body.id];
      if (!task) throw new Error("Séance introuvable.");
      const changes = body.action === "toggle" ? { done: body.done } : { removed: body.action === "remove" };
      study[task.id] = { ...task, ...changes, updated };
    }
    return { study };
  }

  function checkBackup(backup) {
    const invalid = () => { throw new Error("Sélectionne un journal JSON exporté depuis le site de révision."); };
    if (!backup?.quizzes || Array.isArray(backup.quizzes) || typeof backup.quizzes !== "object"
      || !Array.isArray(backup.attempts)) invalid();
    if (backup.catalog !== undefined && (!Array.isArray(backup.catalog) ||
      backup.catalog.some(entry => !validText(entry?.course) || !categories.includes(entry.category)))) invalid();
    if (backup.study !== undefined) {
      if (!backup.study || Array.isArray(backup.study) || typeof backup.study !== "object") invalid();
      for (const [id, task] of Object.entries(backup.study)) {
        if (id !== task?.id || !/^(?:plan-|[0-9a-f]{8}-)/.test(id) || id.length > 300 ||
          !validText(task.course) || !categories.includes(task.category) || typeof task.done !== "boolean" ||
          !/^\d{4}-\d{2}-\d{2}$/.test(task.day) || !Number.isFinite(Date.parse(task.day)) ||
          !Number.isFinite(Date.parse(task.updated))) invalid();
      }
    }
    const types = ["single", "multi", "vf"];
    for (const [id, deck] of Object.entries(backup.quizzes)) {
      if (!/^[\da-f]{24}$/.test(id) || deck?.id !== id || !validText(deck.course)
        || !validText(deck.title) || !categories.includes(deck.category)
        || (deck.section !== undefined && (!validText(deck.section) || deck.section.length > 80))
        || !Array.isArray(deck.questions) || !deck.questions.length) invalid();
      const ids = new Set();
      for (const question of deck.questions) {
        if (!validText(question?.id) || ids.has(question.id) || !validText(question.text)
          || !types.includes(question.type) || !Array.isArray(question.options) || question.options.length < 2
          || question.options.some(option => !validText(option?.text) || typeof option.correct !== "boolean")) invalid();
        ids.add(question.id);
      }
    }
    for (const attempt of backup.attempts) {
      const deck = backup.quizzes[attempt?.quiz];
      if (!deck?.questions.some(question => question.id === attempt.question_id)
        || !validText(attempt.run) || !validText(attempt.course) || !validText(attempt.question)
        || !types.includes(attempt.type) || !Array.isArray(attempt.options)
        || !attempt.options.every(validText) || !Array.isArray(attempt.rationales)
        || ![attempt.selected, attempt.correct].every(values => Array.isArray(values) &&
          values.every(index => Number.isInteger(index) && index >= 0 && index < attempt.options.length))
        || typeof attempt.success !== "boolean" || typeof attempt.unsure !== "boolean"
        || !Number.isFinite(Date.parse(attempt.date))) invalid();
    }
  }

  function restore(state, backup) {
    state.catalog ??= [];
    state.study ??= {};
    const courseKey = entry => JSON.stringify([entry.category, entry.course]);
    const courses = new Map(state.catalog.map(entry => [courseKey(entry), entry]));
    for (const entry of backup.catalog ?? []) {
      const key = courseKey(entry);
      courses.set(key, { ...courses.get(key), ...entry });
    }
    state.catalog = [...courses.values()];
    for (const [id, task] of Object.entries(backup.study ?? {})) {
      if (!state.study[id] || Date.parse(task.updated) > Date.parse(state.study[id].updated)) state.study[id] = task;
    }
    for (const [id, deck] of Object.entries(backup.quizzes)) {
      const current = state.quizzes[id];
      if (!current) state.quizzes[id] = deck;
      else if (deck.section && (!current.section || Date.parse(deck.sectionUpdated) > Date.parse(current.sectionUpdated))) {
        state.quizzes[id] = { ...current, section: deck.section, sectionUpdated: deck.sectionUpdated };
      }
    }
    const key = attempt => JSON.stringify([attempt.run, attempt.quiz, attempt.question_id]);
    const existing = new Set(state.attempts.map(key));
    let added = 0;
    for (const attempt of backup.attempts) {
      if (existing.has(key(attempt))) continue;
      state.attempts.push(attempt);
      existing.add(key(attempt));
      added++;
    }
    state.attempts.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
    return { added };
  }

  return async (path, body) => {
    if (path === "backup") return access("readonly", state => state);
    if (path === "state") return access("readonly", state => ({
      quizzes: Object.values(state.quizzes).map(deck => ({
        ...deck, questions: deck.questions.map(question => ({
          id: question.id, type: question.type, text: question.text,
          options: question.options.map(option => option.text),
        })),
      })), attempts: state.attempts, categories, catalog: state.catalog ?? [], study: state.study ?? {},
    }));
    if (path === "study") return access("readwrite", state => changeStudy(state, body));
    if (path === "answer") return access("readwrite", state => answer(state, body));
    if (path === "restore") {
      checkBackup(body);
      return access("readwrite", state => restore(state, body));
    }
    if (path === "import") {
      if (!/\.(json|csv)$/i.test(body.filename)) throw new Error("Sélectionne un fichier JSON ou CSV.");
      if (!validText(body.course)) throw new Error("Indique le nom du cours.");
      const section = body.section === undefined ? "" : clean(body.section);
      if (body.section !== undefined && (!section || section.length > 80)) throw new Error("Choisis un chapitre.");
      const deck = await parseDeck({ ...body, course: body.course.trim() });
      return access("readwrite", state => {
        const previous = state.quizzes[deck.id];
        const moved = Boolean(previous && section && section !== previous.section);
        if (!previous || moved) {
          const updated = previous ?? deck;
          if (section) {
            updated.section = section;
            updated.sectionUpdated = new Date().toISOString();
          }
          state.quizzes[deck.id] = updated;
        }
        return { id: deck.id, duplicate: Boolean(previous), moved };
      });
    }
    throw new Error("Action indisponible.");
  };
})();
