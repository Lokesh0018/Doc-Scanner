const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');
const path = require('path');

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const blocked = ['server', 'web'].map(
  d => new RegExp(`^${escape(path.resolve(__dirname, d))}[\\\\/].*`),
);

/**
 * The mobile app lives at the repo root; the backend (server/) and web app (web/) are separate
 * npm projects that Metro must never bundle or watch (TECHNICAL_DECISIONS D-23).
 * @type {import('@react-native/metro-config').MetroConfig}
 */
const config = {
  resolver: { blockList: blocked },
};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
