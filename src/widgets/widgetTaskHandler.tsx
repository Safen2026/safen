import React from 'react';
import type { WidgetTaskHandlerProps } from 'react-native-android-widget';
import { WIDGET_NAMES } from './constants';
import { SafenSosSmallWidget } from './SafenSosSmallWidget';
import { SafenStatusMediumWidget } from './SafenStatusMediumWidget';

export async function widgetTaskHandler(props: WidgetTaskHandlerProps) {
  const widgetInfo = props.widgetInfo;
  const widgetName = widgetInfo.widgetName;

  switch (props.widgetAction) {
    case 'WIDGET_ADDED':
    case 'WIDGET_UPDATE':
    case 'WIDGET_RESIZED': {
      if (widgetName === WIDGET_NAMES.smallSos) {
        props.renderWidget(<SafenSosSmallWidget />);
      } else if (widgetName === WIDGET_NAMES.mediumStatus) {
        props.renderWidget(<SafenStatusMediumWidget />);
      }
      break;
    }
    case 'WIDGET_DELETED':
    case 'WIDGET_CLICK':
    default:
      break;
  }
}
