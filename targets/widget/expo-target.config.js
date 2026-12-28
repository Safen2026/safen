/** @type {import('@bacons/apple-targets/app.plugin').Config} */
module.exports = {
  type: 'widget',
  name: 'SafenWidget',
  displayName: 'SAFEN Safety',
  bundleIdentifier: '.widget',
  deploymentTarget: '16.0',
  icon: '../../assets/logo.png',
  frameworks: ['SwiftUI', 'WidgetKit'],
};
