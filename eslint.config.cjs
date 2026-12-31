module.exports = [
  { ignores: ["assets/vendor/**", "playwright-report/**", "test-results/**"] },
  {
    files: ["**/*.js", "**/*.cjs"],
    rules: {
      "no-dupe-args": "error",
      "no-dupe-keys": "error",
      "no-duplicate-case": "error",
      "no-unreachable": "error",
      "valid-typeof": "error",
    },
  },
];
