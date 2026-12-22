"use strict";

const sectionRules = {
  SMB: [
    ["Introduction et microbiologie", /^(introduction aux sciences de la vie|microbiologie)/],
    ["De l’ADN à la protéine", /^(de l adn|adn (a la )?prot)/],
    ["Construction d’une cellule", /^(construction d une cellule|cellule)/],
    ["Transport membranaire", /transport membranaire|canaux ioniques/],
    ["Biochimie et métabolisme", /^(biochimie|metabolisme)/],
    ["Communication intercellulaire", /communication intercellulaire|signalisation|messagers secondaires|molecules d adhesion/],
    ["Tissus", /^(tissus?|organisation des tissus)(?!.*muscl)/],
    ["Organisation des tissus musculaires", /muscl|contraction/],
    ["Mécanismes du développement", /^(mdd|mecanismes du developpement)/],
    ["Génétique et génomique humaine", /^(genetique|heredite|td genetique)/],
    ["Pharmacologie", /pharmacologie/],
    ["Anatomie et TP", /^(anatomie|tp squelette axial|tp osteologie)/],
  ],
  "Cas de liaison": [
    ["Mucoviscidose", /mucoviscidose|maladie chronique sur l enfant/],
    ["Athérosclérose", /atherosclerose/],
  ],
  PSS: [
    ["Introduction et système de santé", /introduction|art du soin|systeme suisse|sante definition|regard clinique/],
    ["Société, cultures et vulnérabilité", /diversite|sante mentale|vulnerabilite|anthropolog/],
    ["Communication et relation de soins", /communicat|relation|placebo/],
    ["Éthique et décision médicale", /ethique|deontologie|droit medical|decision|incertitude|biais/],
    ["Stress et soin de soi", /stress|soin de soi/],
  ],
  MFE: [
    ["Médecine de famille", /^mfe \d|fonctions|raisonnement|prevention au cabinet|decision medicale/],
    ["Cas de liaison BPCO", /cas de liaison|bpco/],
  ],
  "SFO-Physique": [
    ["Mécanique", /cinematique|dynamique|rotations|travail|mecanique|tension de surface|^physique [1-57](?!\d)/],
    ["Ondes", /ondes|^physique 6\b/],
    ["Thermodynamique", /thermodynamique|gaz dissous|^physique (8|9|10)\b/],
    ["Électrostatique", /electrostatique|^physique 11\b/],
  ],
  "SFO-Chimie": [["Chimie générale", /./]],
  "SFO-Statistiques": [
    ["Statistiques descriptives et tests", /introduction|descriptive|estimation|test(s)? statistique|^statistiques pour medecins [1-5]\b/],
    ["Régression et essais cliniques", /regression|essais|etudes de cas|^statistiques pour medecins [6-8]\b/],
    ["Diagnostic, cohortes et survie", /diagnostique|cohorte|transversal|survie|^statistiques pour medecins (9|10|11)\b/],
  ],
  Histologie: [["Tissus épithéliaux", /epithel/], ["Tissus conjonctifs", /conjonct/], ["Tissus musculaires", /muscul/]],
};

const otherSection = "Autres cours";
const importSection = document.querySelector("#import-section");
const importCourse = document.querySelector("#import-course");
const importChoices = document.querySelector("#import-course-choices");
let sectionChosen = false;
let courseChoices = [];
let activeChoice = -1;
let libraryQuery = "";

function sectionFor(entry) {
  const name = normalized((entry.label ?? "") + " " + entry.course);
  return entry.section || sectionRules[entry.category]?.find(([, rule]) => rule.test(name))?.[0] || otherSection;
}

function knownSections(subject) {
  const names = new Set((sectionRules[subject] ?? []).map(([name]) => name));
  for (const entry of [...(data.catalog ?? []), ...data.quizzes]) {
    if (entry.category === subject) names.add(sectionFor(entry));
  }
  names.delete(otherSection);
  return [...names, otherSection];
}

function libraryRoute(...parts) {
  return ["series", ...parts.map(encodeURIComponent)].join("/");
}

function courseLibraryLink(course) {
  const preferred = sectionFor(course);
  const locations = data.quizzes.filter(deck => courseKey(deck) === course.key).map(sectionFor);
  const section = locations.includes(preferred) ? preferred : locations[0] ?? preferred;
  return link(course.label ?? course.course, libraryRoute(course.category, section, course.key), "course-link");
}

function libraryCourses(subject, section) {
  const courses = new Map();
  const catalog = allCourses().filter(course => course.category === subject);
  for (const course of catalog) {
    if (sectionFor(course) === section) courses.set(course.key, { ...course, decks: [] });
  }
  for (const deck of data.quizzes) {
    if (deck.category !== subject || sectionFor(deck) !== section) continue;
    const key = courseKey(deck);
    if (!courses.has(key)) courses.set(key, { ...(catalog.find(course => course.key === key) ?? deck), key, decks: [] });
    courses.get(key).decks.push(deck);
  }
  return [...courses.values()].sort((a, b) => byTimetable(a, b));
}

function matchingCourses(subject, query) {
  const words = normalized(query).split(" ").filter(Boolean);
  return allCourses().filter(course => {
    const name = normalized([course.label, course.course, sectionFor(course)].filter(Boolean).join(" "));
    return course.category === subject && words.every(word => name.includes(word));
  });
}

function exactImportCourse() {
  const subject = importForm.elements.category.value;
  const query = normalized(importCourse.value);
  return matchingCourses(subject, query).find(course =>
    normalized(course.course) === query || normalized(course.label ?? "") === query);
}

function updateImportSections(selected = "") {
  const subject = importForm.elements.category.value;
  importSection.replaceChildren(element("option", { value: "" }, "Choisir un chapitre"),
    ...knownSections(subject).map(section => element("option", { value: section }, section)));
  importSection.value = selected;
}

function closeCourseChoices() {
  importChoices.hidden = true;
  importCourse.setAttribute("aria-expanded", "false");
  importCourse.removeAttribute("aria-activedescendant");
  activeChoice = -1;
}

function highlightCourseChoice(index) {
  activeChoice = index;
  for (const [i, option] of [...importChoices.children].entries()) {
    option.setAttribute("aria-selected", String(i === index));
  }
  if (index < 0) importCourse.removeAttribute("aria-activedescendant");
  else {
    const option = importChoices.children[index];
    importCourse.setAttribute("aria-activedescendant", option.id);
    option.scrollIntoView({ block: "nearest" });
  }
}

function chooseImportCourse(course) {
  importCourse.value = course.course;
  const section = sectionFor(course);
  if (![...importSection.options].some(option => option.value === section)) {
    importSection.append(element("option", { value: section }, section));
  }
  importSection.value = section;
  sectionChosen = true;
  closeCourseChoices();
  importCourse.focus();
}

function showImportCourses(infer = false) {
  const subject = importForm.elements.category.value;
  const query = importCourse.value;
  const selected = importSection.value;
  const matches = matchingCourses(subject, query);
  if (infer && !sectionChosen) {
    const exact = exactImportCourse();
    const sections = new Set(matches.map(sectionFor));
    const inferred = sectionFor({ category: subject, course: query });
    importSection.value = exact ? sectionFor(exact) : sections.size === 1 ? [...sections][0]
      : inferred !== otherSection ? inferred : "";
  }
  courseChoices = matches.filter(course => query.trim() || !selected || sectionFor(course) === selected);
  courseChoices.sort((a, b) => Number(sectionFor(b) === importSection.value) -
    Number(sectionFor(a) === importSection.value) || byTimetable(a, b));
  courseChoices = courseChoices.slice(0, 10);
  if (!courseChoices.length) return closeCourseChoices();
  importChoices.replaceChildren(...courseChoices.map((course, index) => {
    const option = element("li", { id: "import-course-option-" + index, role: "option", "aria-selected": "false" },
      element("span", {}, course.label ?? course.course), element("small", {}, sectionFor(course)));
    option.addEventListener("pointerdown", event => event.preventDefault());
    option.addEventListener("click", () => chooseImportCourse(course));
    return option;
  }));
  activeChoice = -1;
  importChoices.hidden = false;
  importCourse.setAttribute("aria-expanded", "true");
  importCourse.removeAttribute("aria-activedescendant");
}

importCourse.addEventListener("focus", () => showImportCourses());
importCourse.addEventListener("input", () => showImportCourses(true));
dialog.addEventListener("close", closeCourseChoices);
importCourse.addEventListener("keydown", event => {
  if (event.key === "Escape" && !importChoices.hidden) {
    event.preventDefault();
    closeCourseChoices();
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    if (importChoices.hidden) showImportCourses();
    if (importChoices.hidden) return;
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    const next = activeChoice < 0 && step < 0 ? courseChoices.length - 1
      : Math.max(0, Math.min(courseChoices.length - 1, activeChoice + step));
    highlightCourseChoice(next);
  } else if (event.key === "Enter" && !importChoices.hidden && courseChoices[activeChoice]) {
    event.preventDefault();
    chooseImportCourse(courseChoices[activeChoice]);
  }
});
importForm.elements.category.addEventListener("change", () => {
  importCourse.value = "";
  sectionChosen = false;
  updateImportSections();
  closeCourseChoices();
});
importSection.addEventListener("change", () => {
  sectionChosen = Boolean(importSection.value);
  closeCourseChoices();
});

function openImport(location = {}) {
  importForm.reset();
  importError.hidden = true;
  const subject = importForm.elements.category;
  subject.replaceChildren(...data.categories.map(value => element("option", { value }, value)));
  subject.value = location.subject || courseCategory || "SMB";
  importCourse.value = location.course ?? "";
  sectionChosen = Boolean(location.section);
  updateImportSections(location.section);
  closeCourseChoices();
  dialog.showModal();
}

function collectionLink(name, target, total, unit = "QCM") {
  return element("li", {}, element("a", { class: "collection-link", href: "#" + target },
    element("span", { class: "collection-name" }, name),
    element("span", { class: "meta" }, `${total} ${unit}`),
    element("span", { class: "collection-arrow", "aria-hidden": "true" }, "›")));
}

function library([subject, section, key] = []) {
  const validSubject = data.categories.includes(subject);
  const validSection = validSubject && knownSections(subject).includes(section);
  const courses = validSection ? libraryCourses(subject, section) : [];
  const selected = courses.find(course => course.key === key);
  const context = { subject: validSubject ? subject : "", section: validSection ? section : "", course: selected?.course };
  const crumb = element("nav", { class: "breadcrumbs", "aria-label": "Emplacement" },
    validSubject ? link("Séries", "series") : "",
    validSection ? link(subject, libraryRoute(subject)) : "",
    selected ? link(section, libraryRoute(subject, section)) : "");
  const heading = selected?.label ?? selected?.course ?? (validSection ? section : validSubject ? subject : "Séries de QCM");
  const content = [
    ...(validSubject ? [crumb] : []),
    title(heading, "", button("Importer un QCM", "primary", () => openImport(context))),
  ];

  if (!validSubject) {
    const search = element("input", { type: "search", placeholder: "Rechercher un cours ou un chapitre",
      "aria-label": "Rechercher un cours ou un chapitre", value: libraryQuery });
    const results = element("ul", { class: "collection" });
    function updateResults() {
      if (!normalized(libraryQuery)) {
        results.replaceChildren(...data.categories.map(category => collectionLink(category, libraryRoute(category),
          data.quizzes.filter(deck => deck.category === category).length)));
        return;
      }
      const matches = data.categories.flatMap(category => matchingCourses(category, libraryQuery));
      results.replaceChildren(...matches.flatMap(course => {
        const locations = new Map();
        for (const deck of data.quizzes) {
          if (courseKey(deck) !== course.key) continue;
          const section = sectionFor(deck);
          locations.set(section, (locations.get(section) ?? 0) + 1);
        }
        if (!locations.size) locations.set(sectionFor(course), 0);
        return [...locations].map(([section, count]) => collectionLink(course.label ?? course.course,
          libraryRoute(course.category, section, course.key), count, "QCM · " + course.category + " / " + section));
      }));
      if (!matches.length) results.append(element("li", { class: "empty" }, "Aucun cours trouvé."));
    }
    search.oninput = () => { libraryQuery = search.value; updateResults(); };
    updateResults();
    if (hosted && !data.quizzes.length) content.push(element("p", { class: "notice" },
      "Tu peux remettre tes cours dans cette bibliothèque depuis ton journal. ",
      link("Importer un journal existant", "historique")));
    if (session && session.index < session.items.length) content.push(link("Reprendre la série en cours", "session", "secondary"));
    content.push(element("div", { class: "toolbar" }, search), results);
  } else if (!validSection) {
    content.push(element("ul", { class: "collection" }, knownSections(subject).map(name =>
      collectionLink(name, libraryRoute(subject, name),
        data.quizzes.filter(deck => deck.category === subject && sectionFor(deck) === name).length))));
  } else if (!selected) {
    content.push(courses.length ? element("ul", { class: "collection" }, courses.map(course =>
      collectionLink(course.label ?? course.course, libraryRoute(subject, section, course.key), course.decks.length)))
      : element("p", { class: "empty" }, "Aucun cours ni QCM dans ce chapitre."));
  } else {
    content.push(selected.decks.length ? element("div", { class: "deck-grid" }, selected.decks.map(deckCard))
      : element("p", { class: "empty" }, "Aucune série pour ce cours."));
  }
  view.replaceChildren(...content);
}
