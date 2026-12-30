"use strict";

// Expo sets appleTeamId before expo-sharing adds its target, which then cannot be signed. Mods run in
// reverse order, so registering this before expo-sharing sets the team again once the target exists.

const { IOSConfig } = require("expo/config-plugins");

module.exports = function withShareExtensionDevelopmentTeam(config) {
  return IOSConfig.DevelopmentTeam.withDevelopmentTeam(config);
};
