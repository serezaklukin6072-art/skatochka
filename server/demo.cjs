const demoPassphrase = "demo-local-only";

function seedDemo(store) {
  store.transaction(() => {
    const teacher = store.setup({ name: "Alex Demo", login: "demo-teacher", password: demoPassphrase });
    const courses = store.bank.window.OGE_COURSES.map(course => course.slug);
    const student = store.rpc(teacher.id, "createStudent", [{
      name: "Robin Demo", login: "demo-student", password: demoPassphrase,
      className: "Demo class", fullAccess: true, courseSlugs: courses
    }]);
    const group = store.rpc(teacher.id, "createGroup", [{
      name: "Demo math group", studentIds: [student.id], courseSlugs: courses
    }]);
    const date = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const courseSlug = "math-foundations";
    const taskIds = store.bank.window.OGE_TASKS[courseSlug].map(task => task.id);
    const work = store.rpc(teacher.id, "createHomeworkAssignment", [{
      title: "Math foundations practice", courseSlug, taskIds,
      groupIds: [group.id], dueDate: date
    }]);
    store.rpc(student.id, "recordAttempt", [{
      courseSlug, taskId: taskIds[1], assignmentId: work.id, value: "12"
    }]);
    store.setStorage(teacher.id, "tochka-schedule-events-v1", JSON.stringify([{
      id: "demo-math-lesson", title: "Math study session", date, time: "16:00",
      duration: 45, participantType: "group", groupId: group.id, course: courseSlug
    }]));
  });
}

module.exports = { seedDemo };
