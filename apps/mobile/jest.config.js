module.exports = {
  preset: '@react-native/jest-preset',
  setupFiles: ['<rootDir>/jest.setup.js'],
  moduleNameMapper: {
    '^@pocketly/core-impl$': '@pocketly/core-js',
    // Tests always include the benchmark harness (perf bundles do; release bundles don't).
    '^@pocketly/bench-app$': '<rootDir>/src/bench/index.ts',
    '^@pocketly/bench-impl$': '@pocketly/core-js-bench',
    // Demo bundles' developer tools; StoreBuild.test maps it to disabled.ts, as store bundles do.
    '^@pocketly/dev-tools$': '<rootDir>/src/devtools/index.ts',
  },
  transform: {
    // lucide-react-native ships per-icon ES modules (.mjs).
    '^.+\\.mjs$': 'babel-jest',
  },
  // Coverage (M5 Phase 3), with --coverage (CI: yarn test:coverage); the benchmark harness is left
  // out. The thresholds sit about 3 points under the numbers on 2026-12-07 (lines 88.3%, branches
  // 78.8%), so a drop fails CI.
  collectCoverageFrom: ['src/**/*.{ts,tsx}', '!src/bench/**'],
  coverageReporters: ['text-summary', 'json-summary', 'lcov'],
  coverageThreshold: { global: { lines: 85, branches: 75 } },
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?|@react-navigation|@shopify/flash-list|@pocketly|lucide-react-native|react-native-svg|react-native-screens)/)',
  ],
};
