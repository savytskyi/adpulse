const unit = require('./jest.config');

module.exports = {
  ...unit,
  testMatch: ['<rootDir>/src/__tests__/integration/**/*.test.ts'],
  testPathIgnorePatterns: ['/node_modules/'],
  setupFilesAfterEnv: ['<rootDir>/src/__tests__/integration/setup.ts'],
};
