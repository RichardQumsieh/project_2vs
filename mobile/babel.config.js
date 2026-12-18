module.exports = function (api) {
  api.cache(true);
  return {
    // babel-preset-expo (~58) automatically loads react-native-worklets/plugin;
    // adding react-native-reanimated/plugin here ran the worklets plugin twice.
    presets: ["babel-preset-expo"],
  };
};
