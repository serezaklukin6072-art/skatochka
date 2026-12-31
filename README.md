# Skatochka

[Русский](README.ru.md)

![Skatochka — workspace for teachers and students](docs/banner.svg)

Skatochka is a self-hosted learning workspace for teachers, tutors and students. Teachers can organize learners into groups, assign practice, schedule lessons and review results. Students can complete assignments, view lesson times and practice multiplication.

This repository contains the first pre-release of Skatochka. The demo uses fictional accounts and original exercises.

## Quick start

With Docker and Docker Compose installed, run:

```sh
docker compose up -d --build
```

Open [localhost:4174](http://localhost:4174/). Sign in as `demo-teacher` or `demo-student` with `demo-local-only`. The command starts a private SQLite volume on the first run and binds the published port to loopback. Use it with demonstration data.

For development with Node.js 24, set `SKATOCHKA_DEMO=1` and run `node server/server.cjs`. See [installation and operations](docs/OPERATIONS.md) for shell examples, separate instance setup and backup.

## Features

| Area | Current scope |
| --- | --- |
| Accounts | One teacher/owner and teacher-created student and linked parent accounts |
| Coursework | Groups, original practice bank, assignments, short-answer grading, attempt history and manual review |
| Lesson planning | Individual and group lessons, recurrence, time zones, resource links and attachments |
| Progress | Teacher statistics, student progress and diagnostic exercises |
| Games | Multiplication training and seasonal points |
| Curriculum | General mathematics and OGE/EGE practice examples, using original questions |
| Languages | Russian workspace; English sign-in, navigation and demo exercise text |
| Deferred | Shared whiteboard, graphing and geometry tools, team competitions, general-purpose test authoring and complete English UI |

Demo answer keys are visible in the static practice bank. Use it for scored practice where answer secrecy is unnecessary.

## Demo screenshots

![Teacher workspace with a fictional class](docs/screenshots/skatochka-teacher-home.png)

[Student workspace](docs/screenshots/skatochka-student-home.png) · [Teacher statistics](docs/screenshots/skatochka-statistics.png) · [Mobile schedule](docs/screenshots/skatochka-mobile-schedule.png) · [Multiplication game](docs/screenshots/skatochka-multiplication.png)

[Lesson walkthrough](docs/screenshots/skatochka-lesson-walkthrough.gif) · [Times tables walkthrough](docs/screenshots/skatochka-times-tables-walkthrough.gif)

## Project information

- [Architecture and data model](ARCHITECTURE.md)
- [API reference](docs/API.md)
- [Local and VPS setup, upgrades and backups](docs/OPERATIONS.md)
- [Contributing](CONTRIBUTING.md), [support](SUPPORT.md) and [security](SECURITY.md)
- [Changelog](CHANGELOG.md) and [roadmap](ROADMAP.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)

Skatochka is available under the [Apache License 2.0](LICENSE). Lucide carries its own [third-party terms](THIRD_PARTY_NOTICES.md).
