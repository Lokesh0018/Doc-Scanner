module.exports = {
  presets: ['module:@react-native/babel-preset'],
  // Must be last. Required by react-native-reanimated 4 (used from Phase 3 for crop/reorder gestures).
  plugins: ['react-native-worklets/plugin'],
};
