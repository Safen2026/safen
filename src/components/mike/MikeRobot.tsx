import React from 'react';
import { View, type ViewStyle } from 'react-native';

// Mike's robot, drawn with plain views (the app has no SVG library). Green, as approved.
// `calm` is the face used wherever the SOS and 112 bar shows: level eyes and no smile.
const GREEN = '#148A46';
const GREEN_DARK = '#0B6B35';
const SHELL = '#F4F7F8';
const SHELL_EDGE = '#C9D4D8';
const VISOR = '#0B1A26';
const GLOW = '#8CF5DC';

interface MikeRobotProps {
  size: number;
  calm?: boolean;
}

export default function MikeRobot({ size: s, calm = false }: MikeRobotProps) {
  const box = (left: number, top: number, width: number, height: number, style: ViewStyle): ViewStyle => ({
    position: 'absolute',
    left: left * s,
    top: top * s,
    width: width * s,
    height: height * s,
    ...style,
  });
  const line = Math.max(1.5, s * 0.03);
  const eye = (left: number): ViewStyle =>
    calm
      ? box(left, 0.36, 0.13, 0, { borderTopWidth: line, borderColor: GLOW, borderRadius: line })
      : box(left, 0.31, 0.13, 0.07, {
          borderTopWidth: line,
          borderLeftWidth: line,
          borderRightWidth: line,
          borderColor: GLOW,
          borderTopLeftRadius: s * 0.07,
          borderTopRightRadius: s * 0.07,
        });

  return (
    <View
      style={{ width: s, height: s }}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      testID={calm ? 'mike-robot-calm' : 'mike-robot'}
    >
      {/* body */}
      <View style={box(0.17, 0.7, 0.66, 0.34, { backgroundColor: GREEN, borderTopLeftRadius: s * 0.3, borderTopRightRadius: s * 0.3 })} />
      <View style={box(0.3, 0.76, 0.4, 0.28, { backgroundColor: SHELL, borderTopLeftRadius: s * 0.2, borderTopRightRadius: s * 0.2 })} />
      <View style={box(0.43, 0.82, 0.14, 0.14, { backgroundColor: GREEN, borderRadius: s * 0.07 })} />
      {/* ears */}
      <View style={box(0.04, 0.28, 0.13, 0.25, { backgroundColor: GREEN, borderRadius: s * 0.065 })} />
      <View style={box(0.83, 0.28, 0.13, 0.25, { backgroundColor: GREEN, borderRadius: s * 0.065 })} />
      {/* antenna */}
      <View style={box(0.485, 0.0, 0.03, 0.08, { backgroundColor: GREEN_DARK })} />
      <View style={box(0.455, -0.02, 0.09, 0.09, { backgroundColor: GREEN, borderRadius: s * 0.045 })} />
      {/* head */}
      <View
        style={box(0.12, 0.06, 0.76, 0.66, {
          backgroundColor: SHELL,
          borderRadius: s * 0.3,
          borderWidth: Math.max(1, s * 0.012),
          borderColor: SHELL_EDGE,
        })}
      />
      <View style={box(0.27, 0.07, 0.46, 0.08, { backgroundColor: GREEN, borderTopLeftRadius: s * 0.2, borderTopRightRadius: s * 0.2 })} />
      {/* visor and face */}
      <View style={box(0.2, 0.18, 0.6, 0.42, { backgroundColor: VISOR, borderRadius: s * 0.17 })} />
      <View style={eye(0.3)} />
      <View style={eye(0.57)} />
      {calm ? (
        <View style={box(0.44, 0.49, 0.12, 0, { borderTopWidth: line, borderColor: GLOW, borderRadius: line })} />
      ) : (
        <View
          style={box(0.41, 0.44, 0.18, 0.08, {
            borderBottomWidth: line,
            borderLeftWidth: line,
            borderRightWidth: line,
            borderColor: GLOW,
            borderBottomLeftRadius: s * 0.09,
            borderBottomRightRadius: s * 0.09,
          })}
        />
      )}
    </View>
  );
}
