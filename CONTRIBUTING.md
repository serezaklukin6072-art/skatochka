# Contributing

Use Node.js 24 and run `npm ci`, then `npm run check`. Install Chromium with `npx playwright install chromium` and run `npm run test:e2e` for browser integration. Use `npm run format` for maintained test and configuration files.

Start with an issue that describes the learner or teacher workflow and expected behavior. Keep changes focused, add regression coverage for changed behavior, and include reproducible test commands in the PR. Report bugs using synthetic data. Include the provenance and license of any new dependency or asset.

We welcome contributions to translations, accessibility, testing and documentation. For translations start with `locale.js`, then move strings from the relevant feature into the message dictionary. Verify both languages in a fresh browser session.

Project-wide licensing is pending owner approval. Discuss external contributions after the repository is published with the agreed license.
