/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  testMatch: ['<rootDir>/__tests__/**/*.test.ts'],
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  transform: {
    '^.+\\.ts$': [
      'babel-jest',
      { presets: [['@babel/preset-env', { targets: { node: 'current' } }], '@babel/preset-typescript'] },
    ],
  },
  // core-contract ships TS sources; let babel transform them too.
  transformIgnorePatterns: ['/node_modules/(?!@pocketly/)'],
  // Coverage (M5 Phase 3), with --coverage (CI: yarn test:coverage). The thresholds sit about 3
  // points under the numbers on 2026-12-07 (lines 94.1%, branches 87.9%), so a drop fails CI.
  collectCoverageFrom: ['src/**/*.ts'],
  coverageReporters: ['text-summary', 'json-summary', 'lcov'],
  coverageThreshold: { global: { lines: 91, branches: 85 } },
};
