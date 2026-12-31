(() => {
  const topics = [
    ["arithmetic", "Числа и вычисления", "Numbers and arithmetic"],
    ["percentages", "Проценты", "Percentages"],
    ["equations", "Уравнения", "Equations"],
    ["geometry", "Геометрия", "Geometry"],
    ["measurement", "Измерения", "Measurement"]
  ];
  const topicsFor = locale => topics.map(topic => topic[locale === "en" ? 2 : 1]);
  const course = (slug, exam, title, symbol) => ({
    id: slug, slug, exam, title, shortTitle: title, category: exam,
    symbol, accent: "blue", program: topicsFor("ru"), features: []
  });

  const courses = [
    course("math-foundations", "general", "Основы математики", "∑"),
    course("oge-algebra-2026", "oge", "ОГЭ — демозадания", "О"),
    course("ege-base", "ege-base", "ЕГЭ — базовый уровень", "Б"),
    course("ege-profile", "ege-profile", "ЕГЭ — профильный уровень", "П")
  ];
  courses[0].titles = { en: "Math foundations", ru: courses[0].title };
  courses[1].titles = { en: "OGE practice", ru: courses[1].title };
  courses[2].titles = { en: "EGE basic practice", ru: courses[2].title };
  courses[3].titles = { en: "EGE advanced practice", ru: courses[3].title };

  // Original exercises. The OGE IDs preserve compatibility with the diagnostic.
  const originals = [
    [6, 0, "В саду 53 саженца. За утро посадили 18. Сколько осталось посадить?", "A garden has 53 saplings. 18 were planted in the morning. How many still need planting?", "35"],
    [9, 1, "В коллекции 80 открыток. Какое число составляет 15% от 80?", "A collection has 80 postcards. What is 15% of 80?", "12"],
    [12, 2, "Найдите x, если 4x + 3 = 31.", "Find x if 4x + 3 = 31.", "7"],
    [15, 3, "У прямоугольника стороны 7 и 13 см. Найдите его площадь в см².", "A rectangle has sides of 7 cm and 13 cm. Find its area in cm².", "91"],
    [16, 4, "Турист прошёл 3 км 240 м. Выразите расстояние в метрах.", "A hiker walked 3 km and 240 m. Express the distance in meters.", "3240"]
  ];
  const locale = window.SkatochkaLocale?.language || "ru";
  for (const item of courses) {
    item.title = item.shortTitle = item.titles[locale] || item.title;
    item.program = topicsFor(locale);
  }
  const tasksByCourse = Object.fromEntries(courses.map(item => [item.slug,
    originals.map(([number, topic, ru, en, answer]) => ({
      id: item.exam === "oge" ? `bankv3_${number}_1` : `${item.slug}-${number}`,
      course_id: item.id, exam: item.exam, oge_number: number, number,
      topic: topicsFor(locale)[topic], topicId: topics[topic][0],
      verified_text: locale === "en" ? en : ru, text: locale === "en" ? en : ru,
      source_name: "Skatochka", difficulty: "base", answer_type: "short", answer, title: topicsFor(locale)[topic]
    }))
  ]));
  window.OGE_COURSES = courses;
  window.OGE_TASKS = tasksByCourse;
  window.OGE_TASK_MASTER = Object.values(tasksByCourse).flat();
  window.OGE_VARIANTS = {};
  window.EGE_COURSES = courses.filter(item => item.exam.startsWith("ege-"));
  window.EGE_TASKS = Object.fromEntries(window.EGE_COURSES.map(item => [item.slug, tasksByCourse[item.slug]]));
})();
