import React, { useState, useCallback, useEffect, useRef } from 'react';
import { useFocusEffect } from 'expo-router';
import { View, StyleSheet, KeyboardAvoidingView, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../src/context/ThemeContext';
import type { ThemeColors } from '../../src/constants/Theme';
import { showToast } from '../../src/utils/toast';
import { customAlert } from '../../src/utils/customAlert';
import { isStampFresh, onPrefill, takePrefillWithStamp, type PrefillMap, type PrefillStamp } from '../../src/lib/prefill';
import { useReport } from '../../src/hooks/useReport';
import { useReportMedia } from '../../src/hooks/useReportMedia';
import { useReportLocation } from '../../src/hooks/useReportLocation';
import { useAlertContext } from '../../src/context/AlertContext';
import type { BroadcastScope } from '../../src/utils/broadcastScope';

// Components
import { ReportHeader } from '../../src/components/report/ReportHeader';
import { IncidentTypeSelection, IncidentType } from '../../src/components/report/IncidentTypeSelection';
import { LocationSelection } from '../../src/components/report/LocationSelection';
import { EvidenceCollection } from '../../src/components/report/EvidenceCollection';
import { MediaPreviewModal } from '../../src/components/report/MediaPreviewModal';
import { AudioRecordingModal } from '../../src/components/report/AudioRecordingModal';

export default function ReportScreen() {
  const { colors, isDark } = useTheme();
  const styles = React.useMemo(() => getStyles(colors), [colors]);
  
  // State
  const [step, setStep] = useState(1);
  const [selectedType, setSelectedType] = useState<IncidentType | null>('security');
  const [detailsText, setDetailsText] = useState('');
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [lastSeenAt, setLastSeenAt] = useState<Date | null>(null);
  const [policeReference, setPoliceReference] = useState('');

  // Hooks
  const { broadcastScope: defaultScope } = useAlertContext();
  const [reportScope, setReportScope] = useState<BroadcastScope>(defaultScope);
  const [hasCustomScope, setHasCustomScope] = useState(false);

  React.useEffect(() => {
    if (!hasCustomScope) {
      setReportScope(defaultScope);
    }
  }, [defaultScope, hasCustomScope]);

  const handleSelectScope = useCallback((scope: BroadcastScope) => {
    setReportScope(scope);
    setHasCustomScope(true);
  }, []);

  const { loading, submitReport } = useReport();
  
  const {
    mediaFiles,
    selectedPreview,
    setSelectedPreview,
    recording,
    recordingDuration,
    pulseAnim,
    showError,
    handleTakePhoto,
    handleRecordVideo,
    handlePickLibrary,
    startRecording,
    stopRecording,
    removeMedia,
    clearSelectedPreview,
    clearMedia,
  } = useReportMedia();

  const {
    location,
    address,
    setAddress,
    locationDetails,
    setLocationDetails,
    isFullScreenMap,
    setIsFullScreenMap,
    mapRef,
    fetchCurrentLocation,
    handleRegionChangeComplete,
    geocodeAddress,
    clearLocation,
  } = useReportLocation();

  // Handlers
  const handleBack = useCallback(() => {
    if (step > 1) setStep(step - 1);
  }, [step]);

  const handleNextToLocation = useCallback(() => {
    setStep(2);
    // Auto-fetch location when entering step 2 if we don't have one
    if (!location) {
      fetchCurrentLocation();
    }
  }, [location, fetchCurrentLocation]);

  const handleNextToEvidence = useCallback(() => {
    setStep(3);
  }, []);

  const handleSubmit = useCallback(async () => {
    if (!selectedType) {
      showError('Missing Info', 'Please select an incident type.');
      return;
    }
    const combinedDetails = locationDetails.trim() 
      ? `Location Note: ${locationDetails.trim()}\n\nIncident Details: ${detailsText}`
      : detailsText;

    const result = await submitReport({
      category: selectedType,
      address: address,
      details: combinedDetails,
      isAnonymous,
      broadcastScope: reportScope,
      media: mediaFiles,
      latitude: location?.coords.latitude,
      longitude: location?.coords.longitude,
      lastSeenAt: selectedType === 'missing_person' ? lastSeenAt?.toISOString() ?? null : null,
      policeReference: selectedType === 'missing_person' ? policeReference.trim() : null,
    });

    if (result.ok) {
      showToast({
        title: 'Report Submitted',
        subtitle: result.degraded
          ? 'Report sent. We could not fully verify it, so it may be reviewed.'
          : 'Your report has been securely transmitted.',
        icon: 'checkmark-circle',
      });
      // Reset form immediately
      handleCloseSuccess();
      return;
    }

    switch (result.reason) {
      case 'quality':
        showError('A bit more detail, please', 
          result.strikesLeft <= 1
            ? `${result.feedback}\n\nOne more incomplete report will pause submissions for a short while.`
            : result.feedback
        );
        break;
      case 'paused':
        showError('Submissions paused', 'Too many incomplete reports. Please try again in a little while. SOS still works normally.');
        break;
      case 'gate':
        showError('Missing required information', result.message);
        break;
      default:
        showError('Error', 'Failed to submit report. Please try again.');
    }
  }, [selectedType, locationDetails, detailsText, address, isAnonymous, reportScope, mediaFiles, location, lastSeenAt, policeReference, submitReport, showError]);

  const handleCloseSuccess = useCallback(() => {
    setStep(1);
    setDetailsText('');
    setIsAnonymous(false);
    setHasCustomScope(false);
    setReportScope(defaultScope);
    setSelectedType('security');
    clearMedia();
    clearLocation();
    setLastSeenAt(null);
    setPoliceReference('');
  }, [clearMedia, clearLocation, defaultScope]);

  // A report Mike prepared. It is applied to the existing form only; nothing
  // is submitted until the user presses Submit. A report the user already
  // started is only replaced after they say so.
  const isFocusedRef = useRef(false);
  const applyPrefillRef = useRef<(value: PrefillMap['report'], stamp: PrefillStamp) => void>(() => {});
  applyPrefillRef.current = (value, stamp) => {
    const apply = () => {
      handleCloseSuccess();
      setSelectedType(value.category);
      setDetailsText(value.details);
      const seen = value.lastSeenAt ? new Date(value.lastSeenAt) : null;
      setLastSeenAt(seen && !Number.isNaN(seen.getTime()) ? seen : null);
      setPoliceReference(value.policeReference ?? '');
    };
    const started =
      step > 1 || !!location || mediaFiles.length > 0 || !!detailsText.trim() ||
      !!locationDetails.trim() || !!policeReference.trim() || !!lastSeenAt;
    if (loading || recording) {
      showToast({ title: 'Finish this form first, then ask Mike again.', icon: 'information-circle' });
      return;
    }
    if (!started) {
      apply();
      return;
    }
    // The alert is one shared dialog (back can close it without a button), so a newer prompt simply replaces an older one.
    customAlert(
      'Replace the report you started?',
      'Mike prepared a different report. Replacing it clears what you have entered so far.',
      [
        { text: 'Keep my report', style: 'cancel' },
        {
          text: 'Replace',
          style: 'destructive',
          onPress: () => {
            if (isStampFresh(stamp)) apply();
            else showToast({ title: 'That suggestion expired. Ask Mike again.', icon: 'information-circle' });
          },
        },
      ]
    );
  };

  const takeReportPrefill = useCallback(() => {
    const taken = takePrefillWithStamp('report');
    if (taken) applyPrefillRef.current(taken.value, taken.stamp);
  }, []);

  useFocusEffect(
    useCallback(() => {
      isFocusedRef.current = true;
      takeReportPrefill();
      return () => { isFocusedRef.current = false; };
    }, [takeReportPrefill])
  );

  // A prefill can also arrive while this screen is already open.
  useEffect(
    () => onPrefill('report', () => { if (isFocusedRef.current) takeReportPrefill(); }),
    [takeReportPrefill]
  );

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <KeyboardAvoidingView 
        style={styles.flex} 
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ReportHeader 
          step={step} 
          onBack={handleBack} 
          colors={colors} 
        />
        
        {step === 1 && (
          <IncidentTypeSelection
            selectedType={selectedType}
            onSelectType={setSelectedType}
            onNext={handleNextToLocation}
            colors={colors}
            isDark={isDark}
          />
        )}
        
        {step === 2 && (
          <LocationSelection
            location={location}
            address={address}
            setAddress={setAddress}
            locationDetails={locationDetails}
            setLocationDetails={setLocationDetails}
            isFullScreenMap={isFullScreenMap}
            setIsFullScreenMap={setIsFullScreenMap}
            mapRef={mapRef}
            handleRegionChangeComplete={handleRegionChangeComplete}
            fetchCurrentLocation={fetchCurrentLocation}
            geocodeAddress={geocodeAddress}
            onNext={handleNextToEvidence}
            colors={colors}
          />
        )}
        
        {step === 3 && (
          <EvidenceCollection
            mediaFiles={mediaFiles}
            detailsText={detailsText}
            setDetailsText={setDetailsText}
            isAnonymous={isAnonymous}
            setIsAnonymous={setIsAnonymous}
            broadcastScope={reportScope}
            onSelectScope={handleSelectScope}
            selectedType={selectedType}
            lastSeenAt={lastSeenAt}
            setLastSeenAt={setLastSeenAt}
            policeReference={policeReference}
            setPoliceReference={setPoliceReference}
            handleTakePhoto={handleTakePhoto}
            handleRecordVideo={handleRecordVideo}
            handlePickLibrary={handlePickLibrary}
            startRecording={startRecording}
            removeMedia={removeMedia}
            setSelectedPreview={setSelectedPreview}
            onSubmit={handleSubmit}
            loading={loading}
            colors={colors}
          />
        )}

        <MediaPreviewModal
          selectedPreview={selectedPreview}
          onClose={clearSelectedPreview}
          colors={colors}
        />

        <AudioRecordingModal
          recording={recording}
          recordingDuration={recordingDuration}
          pulseAnim={pulseAnim}
          onStop={stopRecording}
          colors={colors}
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const getStyles = (colors: ThemeColors) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.white,
  },
  flex: {
    flex: 1,
  },
});
