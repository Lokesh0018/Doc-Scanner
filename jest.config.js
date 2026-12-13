module.exports = {
  preset: '@react-native/jest-preset',
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/server/', '<rootDir>/web/'],
  modulePathIgnorePatterns: ['<rootDir>/server/', '<rootDir>/web/'],
};
