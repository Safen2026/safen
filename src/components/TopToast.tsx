import React, { useRef } from 'react';
import { Animated, View, Text, StyleSheet, Easing, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';

type IoniconsName = React.ComponentProps<typeof Ionicons>['name'];

export interface TopToastRef {
  show: (options: { title: string; subtitle?: string; icon?: IoniconsName; duration?: number; onPress?: () => void }) => void;
}

export const TopToast = React.memo(React.forwardRef<TopToastRef>((_, ref) => {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const toastAnim = useRef(new Animated.Value(-150)).current;

  const [config, setConfig] = React.useState<{
    title: string;
    subtitle?: string;
    icon?: IoniconsName;
    duration: number;
    onPress?: () => void;
  }>({
    title: '',
    icon: 'checkmark-circle',
    duration: 3500,
  });

  React.useImperativeHandle(ref, () => ({
    show: (options) => {
      setConfig({
        title: options.title,
        subtitle: options.subtitle,
        icon: options.icon || 'checkmark-circle',
        duration: options.duration || 3500,
        onPress: options.onPress,
      });

      toastAnim.setValue(-150);
      Animated.sequence([
        Animated.spring(toastAnim, {
          toValue: 0,
          useNativeDriver: true,
          tension: 60,
          friction: 8,
        }),
        Animated.delay(options.duration || 3500),
        Animated.timing(toastAnim, {
          toValue: -150,
          duration: 350,
          useNativeDriver: true,
          easing: Easing.in(Easing.ease),
        }),
      ]).start(() => {
        setConfig((prev) => ({ ...prev, title: '' }));
      });
    }
  }));

  // If there's no title, don't render anything
  if (!config.title) return null;

  const handlePress = () => {
    toastAnim.stopAnimation();
    toastAnim.setValue(-150);
    setConfig((prev) => ({ ...prev, title: '', onPress: undefined }));
    config.onPress?.();
  };

  const body = (
    <>
      <View style={[styles.toastIconBg, { backgroundColor: colors.status.safeBackground }]}>
        <Ionicons name={config.icon ?? 'checkmark-circle'} size={22} color={colors.status.safeText} />
      </View>
      <View style={styles.toastTextCol}>
        <Text style={[styles.toastTitle, { color: colors.text.primary }]}>{config.title}</Text>
        {!!config.subtitle && (
          <Text style={[styles.toastSub, { color: colors.text.secondary }]}>{config.subtitle}</Text>
        )}
      </View>
    </>
  );

  return (
    <Animated.View
      pointerEvents={config.onPress ? 'auto' : 'none'}
      style={[
        styles.toastContainer,
        {
          backgroundColor: colors.background === '#F8F9FA' ? '#D1D5DB' : colors.white,
          borderColor: colors.background === '#F8F9FA' ? '#9CA3AF' : colors.border,
          shadowColor: colors.status.safeText,
          top: Math.max(insets.top, 20) + 10,
          transform: [{ translateY: toastAnim }],
          zIndex: 9999,
        },
      ]}
    >
      {config.onPress ? (
        <Pressable
          onPress={handlePress}
          accessibilityRole="button"
          accessibilityLabel={config.title}
          style={styles.toastPressable}
        >
          {body}
        </Pressable>
      ) : (
        body
      )}
    </Animated.View>
  );
}));

const styles = StyleSheet.create({
  toastContainer: {
    position: 'absolute',
    alignSelf: 'center',
    width: '90%',
    maxWidth: 400,
    borderRadius: 20,
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 16,
    paddingHorizontal: 16,
    borderWidth: 1,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.15,
    shadowRadius: 20,
    elevation: 10,
  },
  toastPressable: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  toastIconBg: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  toastTextCol: {
    flex: 1,
  },
  toastTitle: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  toastSub: {
    fontSize: 13,
    marginTop: 2,
  },
});
