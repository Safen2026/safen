/**
 * Report screen: a prefilled report opens the existing form already filled
 * in. Nothing is submitted until the user presses Submit, and a report the
 * user already started is only replaced when they say so.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import ReportScreen from '../../app/(tabs)/report';
import { clearPrefills, setPrefill } from '../../src/lib/prefill';
import { customAlert } from '../../src/utils/customAlert';
import { showToast } from '../../src/utils/toast';

jest.setTimeout(30000);

let mockFocused = true;
let mockMedia: { uri: string }[] = [];
let mockLocation: unknown = null;
let mockAddress = 'Fetching location...'; // what the real hook starts with
let mockLoading = false;
const mockSubmitReport = jest.fn();
const mockClearMedia = jest.fn();
const mockClearLocation = jest.fn();

jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void | (() => void)) =>
    jest.requireActual('react').useEffect(() => (mockFocused ? callback() : undefined), [callback, mockFocused]),
}));
jest.mock('../../src/context/ThemeContext', () => ({
  useTheme: () => ({ colors: { white: '#fff' }, isDark: false }),
}));
jest.mock('../../src/context/AlertContext', () => ({ useAlertContext: () => ({ broadcastScope: 'both' }) }));
jest.mock('../../src/hooks/useReport', () => ({
  useReport: () => ({ loading: mockLoading, submitReport: mockSubmitReport }),
}));
jest.mock('../../src/hooks/useReportMedia', () => ({
  useReportMedia: () => ({
    mediaFiles: mockMedia, selectedPreview: null, setSelectedPreview: jest.fn(), recording: null,
    recordingDuration: 0, pulseAnim: {}, showError: jest.fn(), handleTakePhoto: jest.fn(),
    handleRecordVideo: jest.fn(), handlePickLibrary: jest.fn(), startRecording: jest.fn(),
    stopRecording: jest.fn(), removeMedia: jest.fn(), clearSelectedPreview: jest.fn(), clearMedia: mockClearMedia,
  }),
}));
jest.mock('../../src/hooks/useReportLocation', () => ({
  useReportLocation: () => ({
    location: mockLocation, address: mockAddress, setAddress: jest.fn(), locationDetails: '',
    setLocationDetails: jest.fn(), isFullScreenMap: false, setIsFullScreenMap: jest.fn(), mapRef: { current: null },
    fetchCurrentLocation: jest.fn(), handleRegionChangeComplete: jest.fn(), geocodeAddress: jest.fn(),
    clearLocation: mockClearLocation,
  }),
}));
jest.mock('../../src/utils/customAlert', () => ({ customAlert: jest.fn(), customAlertRef: { current: null } }));
jest.mock('../../src/utils/toast', () => ({ showToast: jest.fn(), toastRef: { current: null } }));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../../src/components/report/ReportHeader', () => ({ ReportHeader: () => null }));
jest.mock('../../src/components/report/MediaPreviewModal', () => ({ MediaPreviewModal: () => null }));
jest.mock('../../src/components/report/AudioRecordingModal', () => ({ AudioRecordingModal: () => null }));
jest.mock('../../src/components/report/LocationSelection', () => {
  const { TouchableOpacity } = jest.requireActual('react-native');
  return { LocationSelection: ({ onNext }: { onNext: () => void }) => <TouchableOpacity accessibilityLabel="To evidence" onPress={onNext} /> };
});
jest.mock('../../src/components/report/IncidentTypeSelection', () => {
  const { Text, TouchableOpacity, View } = jest.requireActual('react-native');
  return {
    IncidentTypeSelection: ({ selectedType, onSelectType, onNext }: { selectedType: string; onSelectType: (t: string) => void; onNext: () => void }) => (
      <View>
        <Text testID="type">{selectedType}</Text>
        <TouchableOpacity accessibilityLabel="Pick fire" onPress={() => onSelectType('fire')} />
        <TouchableOpacity accessibilityLabel="To location" onPress={onNext} />
      </View>
    ),
  };
});
jest.mock('../../src/components/report/EvidenceCollection', () => {
  const { Text, TextInput, TouchableOpacity, View } = jest.requireActual('react-native');
  return {
    EvidenceCollection: (p: {
      detailsText: string; setDetailsText: (t: string) => void; lastSeenAt: Date | null; policeReference: string;
      selectedType: string; onSubmit: () => void;
    }) => (
      <View>
        <Text testID="shown">{JSON.stringify({
          type: p.selectedType, details: p.detailsText, lastSeenAt: p.lastSeenAt?.toISOString() ?? null, police: p.policeReference,
        })}</Text>
        <TextInput accessibilityLabel="Details" value={p.detailsText} onChangeText={p.setDetailsText} />
        <TouchableOpacity accessibilityLabel="Submit" onPress={p.onSubmit} />
      </View>
    ),
  };
});

const MISSING = {
  category: 'missing_person' as const,
  details: 'Chidi, about 8, blue school uniform',
  lastSeenAt: '2026-12-20T14:30:00.000Z',
  policeReference: 'Yaba station, ref 123',
};
const shown = () => JSON.parse(screen.getByTestId('shown').props.children as string);
const goToStep3 = async () => {
  await fireEvent.press(screen.getByLabelText('To location'));
  await fireEvent.press(screen.getByLabelText('To evidence'));
};
const replacePrompt = () => (customAlert as jest.Mock).mock.calls.find((c) => c[0] === 'Replace the report you started?');
const press = async (label: string) => {
  const button = replacePrompt()[2].find((b: { text: string }) => b.text === label);
  await act(async () => button.onPress?.());
};

beforeEach(() => {
  jest.clearAllMocks();
  clearPrefills();
  mockFocused = true;
  mockMedia = [];
  mockLocation = null;
  mockAddress = 'Fetching location...';
  mockLoading = false;
});

describe('report prefill', () => {
  it('sets the type at step 1', async () => {
    setPrefill('report', MISSING);
    await render(<ReportScreen />);
    expect(screen.getByTestId('type').props.children).toBe('missing_person');
    expect(customAlert).not.toHaveBeenCalled();
  });

  it('shows details, last seen time and police reference at step 3', async () => {
    setPrefill('report', MISSING);
    await render(<ReportScreen />);
    await goToStep3();
    expect(shown()).toEqual({ type: 'missing_person', details: MISSING.details, lastSeenAt: MISSING.lastSeenAt, police: MISSING.policeReference });
  });

  it('leaves last seen and police reference empty when Mike gave none', async () => {
    setPrefill('report', { ...MISSING, lastSeenAt: null, policeReference: null });
    await render(<ReportScreen />);
    await goToStep3();
    expect(shown()).toMatchObject({ lastSeenAt: null, police: '' });
  });

  it('leaves last seen empty when the time is not a date', async () => {
    setPrefill('report', { ...MISSING, lastSeenAt: 'tomorrow-ish' });
    await render(<ReportScreen />);
    await goToStep3();
    expect(shown()).toMatchObject({ type: 'missing_person', lastSeenAt: null });
  });

  it('applies to a fresh form with the location hook\'s placeholder address, without asking', async () => {
    mockAddress = 'Fetching location...';
    setPrefill('report', MISSING);
    await render(<ReportScreen />);
    expect(customAlert).not.toHaveBeenCalled();
    expect(screen.getByTestId('type').props.children).toBe('missing_person');
  });

  it('opens when the prefill arrives while the screen is already open', async () => {
    await render(<ReportScreen />);
    await act(async () => setPrefill('report', MISSING));
    expect(screen.getByTestId('type').props.children).toBe('missing_person');
  });

  it('does not apply while the Report tab is not focused', async () => {
    mockFocused = false;
    setPrefill('report', MISSING);
    await render(<ReportScreen />);
    expect(screen.getByTestId('type').props.children).toBe('security');
  });

  it('submits nothing by itself, and only the Submit press sends the report', async () => {
    mockSubmitReport.mockResolvedValue({ ok: true });
    setPrefill('report', MISSING);
    await render(<ReportScreen />);
    await goToStep3();
    expect(mockSubmitReport).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('Submit'));
    expect(mockSubmitReport).toHaveBeenCalledTimes(1);
    expect(mockSubmitReport).toHaveBeenCalledWith(expect.objectContaining({ category: 'missing_person', details: MISSING.details }));
  });
});

describe('a report the user already started', () => {
  const started = async () => {
    await render(<ReportScreen />);
    await goToStep3();
    await fireEvent.changeText(screen.getByLabelText('Details'), 'my own words');
  };

  it('asks before replacing typed text, and declining keeps every field', async () => {
    await started();
    await act(async () => setPrefill('report', MISSING));
    expect(replacePrompt()).toBeDefined();
    expect(shown()).toMatchObject({ type: 'security', details: 'my own words' });
    await press('Keep my report');
    expect(shown()).toMatchObject({ type: 'security', details: 'my own words' });
    expect(mockClearMedia).not.toHaveBeenCalled();
    expect(mockClearLocation).not.toHaveBeenCalled();
  });

  it('drops the declined prefill instead of offering it again', async () => {
    await started();
    await act(async () => setPrefill('report', MISSING));
    await press('Keep my report');
    (customAlert as jest.Mock).mockClear();
    await act(async () => {}); // nothing is waiting
    expect(customAlert).not.toHaveBeenCalled();
    expect(shown().details).toBe('my own words');
  });

  it('replaces the report and returns to step 1 when the user agrees', async () => {
    await started();
    await act(async () => setPrefill('report', MISSING));
    await press('Replace');
    expect(screen.getByTestId('type').props.children).toBe('missing_person');
    expect(mockClearMedia).toHaveBeenCalled();
    expect(mockClearLocation).toHaveBeenCalled();
    await goToStep3();
    expect(shown()).toMatchObject({ details: MISSING.details, police: MISSING.policeReference });
    expect(mockSubmitReport).not.toHaveBeenCalled();
  });

  it('asks when the user is past step 1 even with nothing typed', async () => {
    await render(<ReportScreen />);
    await fireEvent.press(screen.getByLabelText('To location'));
    await act(async () => setPrefill('report', MISSING));
    expect(replacePrompt()).toBeDefined();
  });

  it('asks when there is media', async () => {
    mockMedia = [{ uri: 'file://a.jpg' }];
    setPrefill('report', MISSING);
    await render(<ReportScreen />);
    expect(replacePrompt()).toBeDefined();
    expect(screen.getByTestId('type').props.children).toBe('security');
  });

  it('asks when there is a location', async () => {
    mockLocation = { coords: { latitude: 6.5, longitude: 3.3 } };
    setPrefill('report', MISSING);
    await render(<ReportScreen />);
    expect(replacePrompt()).toBeDefined();
  });

  it('does not replace anything while a report is being submitted', async () => {
    mockLoading = true;
    setPrefill('report', MISSING);
    await render(<ReportScreen />);
    expect(screen.getByTestId('type').props.children).toBe('security');
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Finish this form first, then ask Mike again.' }));
  });
});
