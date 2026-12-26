import 'expo-router/entry';
import { Platform } from 'react-native';
import Constants from 'expo-constants';

// Register Android home-screen widget task handler only in native builds (not Expo Go).
if (Platform.OS === 'android' && Constants.appOwnership !== 'expo') {
  try {
    const { registerWidgetTaskHandler } = require('react-native-android-widget');
    const { widgetTaskHandler } = require('./src/widgets/widgetTaskHandler');
    registerWidgetTaskHandler(widgetTaskHandler);
  } catch {
    // Ignore when native module is unavailable during tests or non-widget dev shells.
  }
}
