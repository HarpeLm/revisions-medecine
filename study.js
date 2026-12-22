"use strict";

const examDay = "2027-01-08";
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
  for (const entry of [...(data.catalog ?? []), ...data.quizzes, ...Object.values(data.study ?? {})]) {
    const key = courseKey(entry);
    if (!courses.has(key)) courses.set(key, { key, course: entry.course, category: entry.category });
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

async function changeStudy(body, control, success, update = render) {
  control.disabled = true;
  try {
    const result = await api("study", body);
    data.study = result.study;
    update();
    showNotice(success);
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
    if (task.done) record(task).revisions++;
  }
  for (const attempt of problemAttempts()) record(attempt).pending++;
  return stats;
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
      normalized(course.course).includes(normalized(courseSearch)));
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
          element("th", { scope: "row" }, course.course),
          element("td", {}, element("span", { class: "count right" }, String(right))),
          element("td", {}, element("span", { class: "count wrong" }, String(wrong))),
          element("td", {}, element("strong", {}, String(total)),
            total ? element("span", { class: "score-bar", "aria-hidden": "true" },
              element("progress", { value: right, max: total, tabindex: "-1" })) : ""),
          element("td", {}, element("span", { class: revisions ? "pill" : "pill neutral" },
            revisions ? `✓ ${revisions}` : "0")),
          element("td", {},
            element("div", { class: "row-actions" },
              button("✓ Révisé", "secondary small", event => changeStudy({
                action: "add", tasks: [newStudyTask(course, calendarKey(), true)],
              }, event.currentTarget, "Révision cochée dans le planning.")),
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

function suggestedPlan(courses) {
  const days = [];
  for (const cursor = new Date(); calendarKey(cursor) < examDay; cursor.setDate(cursor.getDate() + 1)) {
    days.push(calendarKey(cursor));
  }
  if (!days.length) throw new Error("La date de l’examen blanc est passée.");
  const groups = [
    courses.filter(course => course.category === "SMB"),
    courses.filter(course => course.category === "Cas de liaison"),
    courses.filter(course => !["SMB", "Cas de liaison"].includes(course.category)),
  ];
  return groups.flatMap(group => group.map((course, index) => ({
    id: "plan-" + course.key,
    course: course.course,
    category: course.category,
    day: days[Math.floor(index * days.length / group.length)],
    done: false,
  })));
}

function planningPage() {
  const courses = allCourses();
  const tasks = Object.values(data.study ?? {}).sort((a, b) =>
    a.day.localeCompare(b.day) || data.categories.indexOf(a.category) - data.categories.indexOf(b.category) ||
    courseOrder.compare(a.course, b.course));
  const complete = tasks.filter(task => task.done).length;
  const planned = new Set(tasks.map(courseKey));
  const missing = courses.filter(course => !planned.has(course.key));
  const schedule = element("div", { class: "planning-list" });
  const scope = element("select", { "aria-label": "Afficher les séances" },
    element("option", { value: "pending" }, "À faire"),
    element("option", { value: "all" }, "Toutes les séances"),
    element("option", { value: "done" }, "Révisées"));
  scope.value = planningScope;

  const add = element("form", { class: "toolbar plan-form" });
  const courseField = element("select", { required: "", "aria-label": "Cours à planifier" },
    element("option", { value: "" }, "Choisir un cours"),
    courses.map(course => element("option", { value: course.key }, course.category + " · " + course.course)));
  const dayField = element("input", { type: "date", required: "", value: calendarKey(), "aria-label": "Date de révision" });
  const submit = element("button", { class: "secondary", type: "submit" }, "Ajouter au planning");
  add.append(courseField, dayField, submit);
  add.onsubmit = event => {
    event.preventDefault();
    const course = courses.find(entry => entry.key === courseField.value);
    if (!course) return;
    changeStudy({ action: "add", tasks: [newStudyTask(course, dayField.value)] }, submit, "Séance ajoutée.");
  };

  function showTasks() {
    const filtered = tasks.filter(task => planningScope === "all" ||
      (planningScope === "done" ? task.done : !task.done));
    schedule.replaceChildren();
    for (const [day, group] of Map.groupBy(filtered, task => task.day)) {
      const rows = group.map(task => {
        const checkbox = element("input", { type: "checkbox", checked: task.done ? "" : undefined });
        checkbox.onchange = async () => {
          const done = checkbox.checked;
          const saved = await changeStudy({ action: "toggle", id: task.id, done }, checkbox,
            done ? "Révision cochée. Le compteur du cours est à jour." : "Révision décochée.");
          if (!saved) checkbox.checked = !done;
        };
        return element("label", { class: "task-row" }, checkbox,
          element("span", { class: "task-course" }, task.course),
          element("span", { class: "pill" }, task.category),
          task.done ? element("span", { class: "pill" }, "Révisé") : "");
      });
      const heading = day === calendarKey() ? "Aujourd’hui · " + dayLabel(day) : dayLabel(day);
      schedule.append(element("section", { class: "course-panel" }, element("h2", {}, heading), rows));
    }
    if (!filtered.length) schedule.append(element("p", { class: "empty" }, "Aucune séance dans cette vue."));
  }

  scope.onchange = () => { planningScope = scope.value; showTasks(); };
  showTasks();
  const generate = button("Proposer un planning", "primary", event => {
    if (!missing.length) {
      showNotice("Tous les cours ont déjà une séance.");
      return;
    }
    try {
      const suggested = suggestedPlan(missing);
      changeStudy({ action: "add", tasks: suggested }, event.currentTarget,
        `${suggested.length} séances ajoutées jusqu’au 7 janvier.`);
    } catch (failure) {
      showNotice(failure.message, true);
    }
  });
  view.replaceChildren(title("Planning", "Coche une séance terminée pour incrémenter le compteur du cours.", courses.length ? generate : ""),
    element("div", { class: "metrics" }, metric(tasks.length, "Séances prévues"),
      metric(complete, "Séances cochées"), metric(tasks.length - complete, "Séances restantes")),
    ...(courses.length ? [element("h2", {}, "Planifier une révision"), add] : []),
    element("div", { class: "toolbar" }, scope), schedule);
}
