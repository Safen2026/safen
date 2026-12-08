const { withAndroidManifest } = require('expo/config-plugins');

/**
 * Expo config plugin to disable Android Auto Backup (android:allowBackup="false")
 * so sensitive app storage (AsyncStorage caches, auth state) is not backed up
 * or restored across reinstalls.
 */
module.exports = function withDisableAllowBackup(config) {
  return withAndroidManifest(config, (config) => {
    const application = config.modResults.manifest.application?.[0];
    if (application) {
      application.$['android:allowBackup'] = 'false';
    }
    return config;
  });
};
