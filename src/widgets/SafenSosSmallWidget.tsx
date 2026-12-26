import React from 'react';
import { FlexWidget, TextWidget } from 'react-native-android-widget';
import { WIDGET_COLORS, WIDGET_LINKS } from './constants';

export interface SafenSosSmallWidgetProps {
  contactsCount?: number | null;
}

/**
 * Compact 2x2 Android Home Screen widget designed for instant SOS access
 * with calm, high-contrast SAFEN visual hierarchy.
 */
export function SafenSosSmallWidget({ contactsCount }: SafenSosSmallWidgetProps) {
  const statusSubtitle =
    typeof contactsCount === 'number' && contactsCount > 0
      ? `${contactsCount} contact${contactsCount === 1 ? '' : 's'} ready`
      : 'Quick access ready';

  return (
    <FlexWidget
      clickAction="OPEN_URI"
      clickActionData={{ uri: WIDGET_LINKS.home }}
      accessibilityLabel="Open SAFEN SOS"
      style={{
        height: 'match_parent',
        width: 'match_parent',
        flexDirection: 'column',
        justifyContent: 'space-between',
        backgroundColor: WIDGET_COLORS.forestBottom,
        backgroundGradient: {
          from: WIDGET_COLORS.forestTop,
          to: WIDGET_COLORS.forestBottom,
          orientation: 'TL_BR',
        },
        borderRadius: 24,
        borderWidth: 1,
        borderColor: WIDGET_COLORS.forestBorder,
        padding: 14,
      }}
    >
      {/* Brand + live readiness dot */}
      <FlexWidget
        style={{
          width: 'match_parent',
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <FlexWidget
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: WIDGET_COLORS.mintChipBg,
            borderRadius: 999,
            paddingHorizontal: 8,
            paddingVertical: 4,
            flexGap: 5,
          }}
        >
          <FlexWidget
            style={{
              width: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: WIDGET_COLORS.statusDot,
            }}
          />
          <TextWidget
            text="SAFEN"
            style={{
              fontSize: 10,
              fontWeight: '700',
              letterSpacing: 0.8,
              color: WIDGET_COLORS.mint,
            }}
          />
        </FlexWidget>
      </FlexWidget>

      {/* Calm protection status */}
      <FlexWidget
        style={{
          flexDirection: 'column',
          flexGap: 2,
          marginVertical: 4,
        }}
      >
        <TextWidget
          text="Protected"
          style={{
            fontSize: 17,
            fontWeight: '800',
            color: WIDGET_COLORS.white,
          }}
        />
        <TextWidget
          text={statusSubtitle}
          style={{
            fontSize: 11,
            fontWeight: '500',
            color: WIDGET_COLORS.mutedMint,
          }}
        />
      </FlexWidget>

      {/* Primary SOS action pill */}
      <FlexWidget
        clickAction="OPEN_URI"
        clickActionData={{ uri: WIDGET_LINKS.home }}
        style={{
          width: 'match_parent',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: WIDGET_COLORS.sosRed,
          borderRadius: 999,
          paddingVertical: 9,
          borderWidth: 1,
          borderColor: WIDGET_COLORS.sosBorder,
        }}
      >
        <TextWidget
          text="OPEN SOS"
          style={{
            fontSize: 12,
            fontWeight: '800',
            letterSpacing: 0.6,
            color: WIDGET_COLORS.white,
          }}
        />
      </FlexWidget>
    </FlexWidget>
  );
}
