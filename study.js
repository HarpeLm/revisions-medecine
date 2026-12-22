"use strict";

const finalReview = "2027-01-07";
const excludedSubjects = new Set(["PSS", "MFE"]);
const mainSubjects = new Set(["SMB", "Histologie", "Cas de liaison"]);
const secondarySubjects = new Set(["SFO-Chimie", "SFO-Physique", "SFO-Statistiques"]);
const courseOrder = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });
let courseCategory = "SMB";
let courseSearch = "";
let planningScope = "pending";

function normalized(text) {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, " ").trim();
}

function courseKey(entry) {
  const name = normalized(entry.course);
  if (entry.category === "Cas de liaison") return JSON.stringify([entry.category, name]);
  if (entry.category === "PSS") return JSON.stringify([entry.category, name.replace(/ \d{2}$/, "")]);
  if (entry.category === "SFO-Physique") {
    return JSON.stringify([entry.category, name.replace(/^physique \d+ /, "")]);
  }
  const numbered = /^([a-z][a-z ]* \d+)\b/.exec(name);
  return JSON.stringify([entry.category, numbered?.[1] ?? name]);
}

function allCourses() {
  const courses = new Map();
  for (const entry of [...(data.catalog ?? []), ...data.quizzes, ...Object.values(data.study ?? {}).filter(task => !task.removed)]) {
    const key = courseKey(entry);
    if (!courses.has(key)) courses.set(key, { ...entry, key });
  }
  return [...courses.values()].sort((a, b) => courseOrder.compare(a.course, b.course));
}

function calendarKey(date = new Date()) {
  const pad = number => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function dayLabel(day) {
  return new Intl.DateTimeFormat("fr-FR", {
    weekday: "long", day: "numeric", month: "long", timeZone: "UTC",
  }).format(new Date(day + "T12:00:00Z"));
}

function newStudyTask(course, day, done = false) {
  return { id: crypto.randomUUID(), course: course.course, category: course.category, day, done };
}

async function changeStudy(body, control, success, undo = null) {
  control.disabled = true;
  try {
    const result = await api("study", body);
    data.study = result.study;
    render();
    showNotice(success, false, undo);
    return true;
  } catch (failure) {
    showNotice(failure.message, true);
    return false;
  } finally {
    control.disabled = false;
  }
}

function courseStats() {
  const stats = new Map();
  function record(entry) {
    const key = courseKey(entry);
    if (!stats.has(key)) stats.set(key, { right: 0, wrong: 0, revisions: 0, pending: 0 });
    return stats.get(key);
  }
  for (const attempt of data.attempts) {
    record(attempt)[attempt.success ? "right" : "wrong"]++;
  }
  for (const task of Object.values(data.study ?? {})) {
    if (task.done && !task.removed) record(task).revisions++;
  }
  for (const attempt of problemAttempts()) record(attempt).pending++;
  return stats;
}

function markCourseRevised(course, control) {
  const planned = Object.values(data.study ?? {}).filter(task =>
    !task.done && !task.removed && courseKey(task) === course.key).sort((a, b) => a.day.localeCompare(b.day));
  const pending = planned.find(task => task.day === calendarKey()) ?? planned[0];
  if (pending) {
    return changeStudy({ action: "toggle", id: pending.id, done: true }, control,
      "Révision cochée dans le planning.", { action: "toggle", id: pending.id, done: false });
  }
  const task = newStudyTask(course, calendarKey(), true);
  return changeStudy({ action: "add", tasks: [task] }, control, "Révision enregistrée.",
    { action: "remove", id: task.id });
}

function coursesPage() {
  const courses = allCourses();
  const stats = courseStats();
  const categories = element("select", { "aria-label": "Matière" },
    element("option", { value: "" }, "Toutes les matières"),
    data.categories.map(name => element("option", { value: name }, name)));
  const query = element("input", { type: "search", placeholder: "Rechercher un cours",
    "aria-label": "Rechercher un cours", value: courseSearch });
  const panels = element("div", { class: "course-panels" });
  categories.value = courseCategory;

  function showCourses() {
    const filtered = courses.filter(course => (!courseCategory || course.category === courseCategory || (courseCategory === "SMB" && course.category === "Histologie")) &&
      normalized((course.label ?? "") + " " + course.course).includes(normalized(courseSearch)));
    const zero = { right: 0, wrong: 0, revisions: 0, pending: 0 };
    const tables = Map.groupBy(filtered, course => course.category);
    const totals = filtered.reduce((sum, course) => {
      const current = stats.get(course.key) ?? zero;
      sum.right += current.right;
      sum.wrong += current.wrong;
      sum.revised += Number(current.revisions > 0);
      return sum;
    }, { right: 0, wrong: 0, revised: 0 });
    panels.replaceChildren(element("div", { class: "metrics", "aria-label": "Bilan de la sélection" },
      metric(filtered.length, "Cours"), metric(totals.right, "Réponses justes"),
      metric(totals.wrong, "Réponses fausses"), metric(totals.revised, "Cours révisés")));
    for (const [module, entries] of tables) {
      const table = element("table", { class: "course-table", "aria-label": module },
        element("thead", {}, element("tr", {},
          ["Cours", "Justes", "Fausses", "Total", "Révisions", "Actions"].map(label =>
            element("th", { scope: "col" }, label)))));
      const tbody = element("tbody");
      for (const course of entries) {
        const { right, wrong, revisions, pending } = stats.get(course.key) ?? zero;
        const total = right + wrong;
        const row = element("tr", {},
          element("th", { scope: "row" }, courseLibraryLink(course),
            course.support === "missing" ? element("span", { class: "support-tag" }, "Support à retrouver") : ""),
          element("td", {}, element("span", { class: "count right" }, String(right))),
          element("td", {}, element("span", { class: "count wrong" }, String(wrong))),
          element("td", {}, element("strong", {}, String(total)),
            total ? element("span", { class: "score-bar", "aria-hidden": "true" },
              element("progress", { value: right, max: total, tabindex: "-1" })) : ""),
          element("td", {}, element("span", { class: revisions ? "pill" : "pill neutral" },
            revisions ? `✓ ${revisions}` : "0")),
          element("td", {},
            element("div", { class: "row-actions" },
              button("✓ Révisé", "secondary small", event => markCourseRevised(course, event.currentTarget)),
              wrong || pending ? link(pending ? `Questions (${pending} à revoir)` : "Revoir les erreurs",
                "erreurs/" + encodeURIComponent(course.key), "quiet small") : "")));
        tbody.append(row);
      }
      table.append(tbody);
      panels.append(element("section", { class: "course-panel" },
        element("h2", {}, module, " ", element("span", { class: "section-count" }, String(entries.length))),
        element("div", { class: "table-scroll", tabindex: "0" }, table)));
    }
    if (!filtered.length) {
      panels.append(element("p", { class: "empty" }, courses.length ? "Aucun cours pour cette recherche." :
        "Importe une série ou ton journal pour obtenir la liste de tes cours."));
    }
  }

  categories.onchange = () => { courseCategory = categories.value; showCourses(); };
  query.oninput = () => { courseSearch = query.value; showCourses(); };
  showCourses();
  view.replaceChildren(title("Mes cours", "",
    button("Importer un QCM", "primary", openImport)),
  element("div", { class: "toolbar" }, categories, query), panels);
}

function byTimetable(a, b) {
  return (a.taught ?? "9999").localeCompare(b.taught ?? "9999") ||
    (a.rank ?? 999) - (b.rank ?? 999) || courseOrder.compare(a.course, b.course);
}

function suggestedPlan(courses, start = new Date()) {
  const available = courses.filter(course => mainSubjects.has(course.category) || secondarySubjects.has(course.category));
  const days = [];
  for (const cursor = new Date(start); calendarKey(cursor) < finalReview; cursor.setDate(cursor.getDate() + 1)) {
    days.push(calendarKey(cursor));
  }
  if (!days.length && calendarKey(start) === finalReview) days.push(finalReview);
  if (!days.length) throw new Error("La période de révision est terminée.");
  const groups = [
    available.filter(course => mainSubjects.has(course.category)),
    available.filter(course => secondarySubjects.has(course.category)),
  ];
  return groups.flatMap(group => group.sort(byTimetable).map((course, index) => ({
    id: "plan-" + course.key,
    course: course.course,
    category: course.category,
    day: days[Math.floor(index * days.length / group.length)],
    done: false,
  })));
}

function planningPage() {
  const courses = allCourses().filter(course => !excludedSubjects.has(course.category));
  const byKey = new Map(courses.map(course => [course.key, course]));
  const tasks = Object.values(data.study ?? {}).filter(task => !excludedSubjects.has(task.category)).sort((a, b) =>
    a.day.localeCompare(b.day) || Number(mainSubjects.has(b.category)) - Number(mainSubjects.has(a.category)) ||
    byTimetable(byKey.get(courseKey(a)) ?? a, byKey.get(courseKey(b)) ?? b));
  const active = tasks.filter(task => !task.removed);
  const complete = active.filter(task => task.done).length;
  const schedule = element("div", { class: "planning-list" });
  const scope = element("select", { "aria-label": "Afficher les séances" },
    element("option", { value: "pending" }, "À faire"),
    element("option", { value: "all" }, "Toutes les séances"),
    element("option", { value: "done" }, "Révisées"),
    element("option", { value: "removed" }, "Retirées"));
  scope.value = planningScope;

  const add = element("form", { class: "toolbar plan-form" });
  const courseField = element("select", { required: "", "aria-label": "Cours à planifier" },
    element("option", { value: "" }, "Choisir un cours"),
    courses.map(course => element("option", { value: course.key }, course.category + " · " + (course.label ?? course.course))));
  const dayField = element("input", { type: "date", required: "", value: calendarKey(), "aria-label": "Date de révision" });
  const submit = element("button", { class: "secondary", type: "submit" }, "Ajouter au planning");
  add.append(courseField, dayField, submit);
  add.onsubmit = event => {
    event.preventDefault();
    const course = byKey.get(courseField.value);
    if (!course) return;
    const task = newStudyTask(course, dayField.value);
    changeStudy({ action: "add", tasks: [task] }, submit, "Séance ajoutée.", { action: "remove", id: task.id });
  };

  function showTasks() {
    const filtered = planningScope === "removed" ? tasks.filter(task => task.removed) :
      active.filter(task => planningScope === "all" || (planningScope === "done" ? task.done : !task.done));
    schedule.replaceChildren();
    for (const [day, group] of Map.groupBy(filtered, task => task.day)) {
      const rows = group.map(task => {
        const course = byKey.get(courseKey(task));
        const name = course?.label ?? task.course;
        const checkbox = element("input", { type: "checkbox", checked: task.done ? "" : undefined,
          "aria-label": (task.done ? "Décocher la révision de " : "Marquer comme révisé : ") + name });
        checkbox.onchange = async () => {
          const done = checkbox.checked;
          const saved = await changeStudy({ action: "toggle", id: task.id, done }, checkbox,
            done ? "Révision cochée." : "Révision décochée.", { action: "toggle", id: task.id, done: !done });
          if (!saved) checkbox.checked = !done;
        };
        const toggleRemove = button(task.removed ? "Restaurer" : "Retirer", "quiet small", event =>
          changeStudy({ action: task.removed ? "restore" : "remove", id: task.id }, event.currentTarget,
            task.removed ? "Séance restaurée." : "Séance retirée.",
            { action: task.removed ? "remove" : "restore", id: task.id }));
        const display = element("span", { class: "task-course" }, course ? courseLibraryLink(course) : name,
          course?.support === "missing" ? element("span", { class: "support-tag" }, "Support à retrouver") : "");
        const info = element("span", { class: task.done && !task.removed ? "pill" : "pill neutral" },
          task.done && !task.removed ? "Révisé" : task.category);
        return element("div", { class: "task-row" },
          element("div", { class: "task-main" }, task.removed ? "" : checkbox, display), info, toggleRemove);
      });
      const heading = day === calendarKey() ? "Aujourd’hui · " + dayLabel(day) : dayLabel(day);
      schedule.append(element("section", { class: "course-panel" }, element("h2", {}, heading), rows));
    }
    if (!filtered.length) schedule.append(element("p", { class: "empty" }, "Aucune séance dans cette vue."));
  }

  scope.onchange = () => { planningScope = scope.value; showTasks(); };
  showTasks();
  const generate = button("Mettre à jour le planning", "primary", event => {
    try {
      const alreadyDone = new Set(active.filter(task => task.done).map(courseKey));
      const suggested = suggestedPlan(courses.filter(course => !alreadyDone.has(course.key)));
      if (!suggested.length) {
        showNotice("Tous les cours prévus sont déjà révisés.");
        return;
      }
      changeStudy({ action: "schedule", tasks: suggested }, event.currentTarget, "Planning remis dans l’ordre des cours.");
    } catch (failure) {
      showNotice(failure.message, true);
    }
  });
  const mainTotal = courses.filter(course => course.category === "SMB" || course.category === "Histologie").length;
  view.replaceChildren(title("Planning", "Priorité SMB. Cas de liaison et SFO en complément.", courses.length ? generate : ""),
    element("div", { class: "metrics" }, metric(mainTotal, "Cours SMB et TP d’histologie"),
      metric(complete, "Séances cochées"), metric(active.length - complete, "Séances restantes")),
    element("p", { class: "plan-review" }, element("strong", {}, "7 janvier"),
      " · QCM mixtes et reprise des erreurs ", link("À retravailler", "erreurs", "quiet small")),
    ...(courses.length ? [element("h2", {}, "Planifier une révision"), add] : []),
    element("div", { class: "toolbar" }, scope), schedule);
}
