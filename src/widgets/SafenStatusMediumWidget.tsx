import React from 'react';
import { FlexWidget, TextWidget } from 'react-native-android-widget';
import { WIDGET_COLORS, WIDGET_LINKS } from './constants';

export interface SafenStatusMediumWidgetProps {
  contactsCount?: number | null;
}

const QUICK_TILES = [
  { label: 'Contacts', uri: WIDGET_LINKS.contacts, accessibilityLabel: 'Open trusted contacts' },
  { label: 'Updates', uri: WIDGET_LINKS.updates, accessibilityLabel: 'Open safety updates' },
  { label: 'Report', uri: WIDGET_LINKS.report, accessibilityLabel: 'Open incident report' },
] as const;

/**
 * Rich 4x2 Android Home Screen widget featuring live readiness status,
 * a high-contrast SOS pill, and 3 balanced quick-launch shortcuts.
 */
export function SafenStatusMediumWidget({ contactsCount }: SafenStatusMediumWidgetProps) {
  const statusSubtitle =
    typeof contactsCount === 'number' && contactsCount > 0
      ? `${contactsCount} trusted contact${contactsCount === 1 ? '' : 's'} · Ready`
      : 'Emergency shield · Ready';

  return (
    <FlexWidget
      clickAction="OPEN_URI"
      clickActionData={{ uri: WIDGET_LINKS.home }}
      accessibilityLabel="SAFEN protection status widget"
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
        padding: 16,
      }}
    >
      {/* Top row: Brand status + prominent SOS trigger */}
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
            flexDirection: 'column',
            flexGap: 2,
          }}
        >
          <FlexWidget
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              flexGap: 6,
            }}
          >
            <FlexWidget
              style={{
                width: 8,
                height: 8,
                borderRadius: 4,
                backgroundColor: WIDGET_COLORS.statusDot,
              }}
            />
            <TextWidget
              text="SAFEN · Protected"
              style={{
                fontSize: 16,
                fontWeight: '800',
                color: WIDGET_COLORS.white,
              }}
            />
          </FlexWidget>
          <TextWidget
            text={statusSubtitle}
            style={{
              fontSize: 12,
              fontWeight: '500',
              color: WIDGET_COLORS.mutedMint,
            }}
          />
        </FlexWidget>

        <FlexWidget
          clickAction="OPEN_URI"
          clickActionData={{ uri: WIDGET_LINKS.home }}
          accessibilityLabel="Open SAFEN SOS"
          style={{
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: WIDGET_COLORS.sosRed,
            borderRadius: 999,
            paddingHorizontal: 18,
            paddingVertical: 10,
            borderWidth: 1,
            borderColor: WIDGET_COLORS.sosBorder,
          }}
        >
          <TextWidget
            text="SOS"
            style={{
              fontSize: 13,
              fontWeight: '800',
              letterSpacing: 0.8,
              color: WIDGET_COLORS.white,
            }}
          />
        </FlexWidget>
      </FlexWidget>

      {/* Bottom row: 3 airy quick-launch pills */}
      <FlexWidget
        style={{
          width: 'match_parent',
          flexDirection: 'row',
          flexGap: 8,
        }}
      >
        {QUICK_TILES.map((tile) => (
          <FlexWidget
            key={tile.label}
            clickAction="OPEN_URI"
            clickActionData={{ uri: tile.uri }}
            accessibilityLabel={tile.accessibilityLabel}
            style={{
              flex: 1,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: WIDGET_COLORS.tileBg,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: WIDGET_COLORS.tileBorder,
              paddingVertical: 10,
              paddingHorizontal: 6,
            }}
          >
            <TextWidget
              text={tile.label}
              style={{
                fontSize: 12,
                fontWeight: '700',
                color: WIDGET_COLORS.white,
              }}
            />
          </FlexWidget>
        ))}
      </FlexWidget>
    </FlexWidget>
  );
}
