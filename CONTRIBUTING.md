# Contributing

Use Node 26.13.1. Install dependencies with `npm ci` and `npm ci --prefix examples/shipping`. Run `npm test`, `npm run test:demo`, `npm run test:adapters` and `npm run test:package` before submitting a change.

For Python changes, activate a CPython 3.11+ environment containing `pytest==9.2.0` and `cosmic-ray==8.9.0`, or set `BLINDSPOT_PYTHON` to its absolute interpreter path. Run `npm run test:python`. With pip, uv and Poetry on PATH, `npm run test:python-envs` creates three fresh projects and installs their test dependencies.

For a behavior change, include a small fixture with an explicit requirement and a negative control. For a verification change, retain the source hash, original engine status and attribution in the evidence. Both operating-system gates exercise the actual local engines.

For a bug report, include the command, versions, smallest reproducible project and the outcome you expected. Inspect reports for private source and test code before sharing excerpts. [Security reporting](SECURITY.md)

If you try `bootstrap` on your own module, tell us which requirement or example you supplied, which preview state you saw, and one generated expectation you accepted or changed and why. A small anonymized example is enough. [Share feedback](https://github.com/timeqx/blindspot/issues)
