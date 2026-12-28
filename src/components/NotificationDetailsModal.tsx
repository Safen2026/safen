import { customAlert } from '../utils/customAlert';
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  View, Text, StyleSheet, Modal, TouchableOpacity,
  ActivityIndicator, Image, ScrollView,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import type { ThemeColors } from '../constants/Theme';
import { AppNotification } from '../hooks/useNotifications';
import { supabase } from '../lib/supabase';
import { notifyContactRequestResult, sendPingAck } from '../lib/notifications';
import { Shadows } from '../constants/Theme';
import { getMediaType } from '../utils/mediaUtils';
import { openCoordinateInMaps, openSafeHttpUrl } from '../utils/location';
import { MediaList } from './history/MediaList';
import { SnapshotList } from './history/SnapshotList';
import { ICECardModal } from './medical-profile/ICECardModal';
import { EMPTY_PROFILE, type MedicalProfile } from '../types/medical';
import { fetchMedicalIceProfile, shouldShowAlertIceCard } from '../lib/medicalIce';

interface NotificationDetailsModalProps {
  visible: boolean;
  notification: AppNotification | null;
  onClose: () => void;
  onStatusChange?: () => void;
}

type AlertDetails = {
  latitude?: number | null;
  longitude?: number | null;
  description?: string | null;
  media_paths?: string[] | null;
  reporterName?: string | null;
  reportCategory?: string | null;
};

// ─── Main Component ───────────────────────────────────────────────────────────
const NotificationDetailsModalComponent = ({
  visible, notification, onClose, onStatusChange,
}: NotificationDetailsModalProps) => {
  const { colors } = useTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [details, setDetails] = useState<AlertDetails | null>(null);
  const [expandedImage, setExpandedImage] = useState<string | null>(null);
  const [iceVisible, setIceVisible] = useState(false);
  const [iceLoading, setIceLoading] = useState(false);
  const [iceProfile, setIceProfile] = useState<MedicalProfile>(EMPTY_PROFILE);

  const notificationRef = useRef(notification);
  notificationRef.current = notification;

  const isEmergencyAlert =
    notification?.type === 'sos' ||
    notification?.type === 'medical' ||
    notification?.type === 'police' ||
    notification?.type === 'fire';

  const doFetch = useCallback(async (notif: AppNotification, isRefresh: boolean) => {
    isRefresh ? setRefreshing(true) : setLoading(true);
    try {
      let fetched: AlertDetails | null = null;

      if (notif.type === 'report' && notif.report_id) {
        const { data, error } = await supabase.rpc('get_community_report_details', {
          p_report_id: notif.report_id,
        });
        if (error) console.warn('[Modal] report fetch error:', error.message);
        const row = Array.isArray(data) ? data[0] : data;
        if (row) {
          fetched = {
            latitude: row.latitude,
            longitude: row.longitude,
            description: row.address
              ? `${row.address}${row.description ? '\n' + row.description : ''}`
              : row.description,
            media_paths: row.media_paths,
            reporterName: row.reporter_name ?? null,
            reportCategory: row.category ?? null,
          };
        }
      } else if (notif.alert_id) {
        const { data, error } = await supabase
          .from('alerts')
          .select('latitude, longitude, description, media_paths')
          .eq('id', notif.alert_id)
          .limit(1);
        if (error) console.warn('[Modal] alert fetch error:', error.message);
        if (data && data.length > 0) {
          const row = data[0];
          fetched = {
            latitude: row.latitude,
            longitude: row.longitude,
            description: row.description,
            media_paths: row.media_paths,
          };
        }
      }

      setDetails(fetched);
    } catch (err) {
      console.error('[Modal] fetchEmergencyDetails error:', err);
    } finally {
      isRefresh ? setRefreshing(false) : setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!visible) {
      setIceVisible(false);
      setIceLoading(false);
      return;
    }
    if (!notification) return;
    setDetails(null);
    setIceVisible(false);
    setIceLoading(false);
    const needsFetch =
      notification.type === 'sos' ||
      notification.type === 'medical' ||
      notification.type === 'police' ||
      notification.type === 'fire' ||
      (notification.type === 'report' && !!notification.report_id);
    if (needsFetch) {
      void doFetch(notification, false);
    }
  }, [visible, notification?.id, notification?.type, notification?.report_id, doFetch]);

  const handleViewIceCard = useCallback(async () => {
    const current = notificationRef.current;
    if (!current?.sender_id || iceLoading) return;
    const senderLabel = details?.reporterName ?? current.sender_name ?? 'this contact';
    setIceLoading(true);
    try {
      const result = await fetchMedicalIceProfile(current.sender_id);
      if (result.status === 'error') {
        customAlert('Unavailable', `Could not load ${senderLabel}'s ICE card right now.`);
        return;
      }
      if (result.status === 'empty') {
        customAlert('No ICE Card Yet', `${senderLabel} hasn't filled out their medical ICE card yet.`);
        return;
      }
      setIceProfile(result.profile);
      setIceVisible(true);
    } finally {
      setIceLoading(false);
    }
  }, [details?.reporterName, iceLoading]);

  const handleRefresh = useCallback(() => {
    if (notificationRef.current) void doFetch(notificationRef.current, true);
  }, [doFetch]);

  const handleAction = useCallback(async (action: 'accepted' | 'declined') => {
    if (!notification || notification.type !== 'contact_added' || !notification.sender_id) return;
    setLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user;
      if (user) {
        const { error: rpcErr } = await supabase.rpc('respond_to_contact_request', {
          p_sender_id: notification.sender_id,
          p_action: action,
        });
        if (rpcErr) {
          throw rpcErr;
        }
        const { data: profile } = await supabase
          .from('profiles')
          .select('full_name')
          .eq('id', user.id)
          .maybeSingle();
        const fullName = profile?.full_name?.trim() || 'A Safen user';
        await notifyContactRequestResult(
          notification.sender_id,
          fullName,
          action === 'accepted' ? 'accepted' : 'rejected',
        );
        await supabase.from('notifications').delete().eq('id', notification.id);
        onStatusChange?.();
        onClose();
      }
    } catch {
      customAlert('Error', 'Could not process request');
    }
    setLoading(false);
  }, [notification, onClose, onStatusChange]);

  const handleViewMap = useCallback(() => {
    const lat = details?.latitude ?? notification?.latitude;
    const lng = details?.longitude ?? notification?.longitude;
    const sender = notification?.sender_name?.trim();
    if (lat && lng) {
      let label = sender ? `${sender}'s Location` : 'Emergency Location';
      if (notification?.type === 'sos') {
        label = sender ? `${sender}'s SOS` : 'SOS Emergency';
      } else if (notification?.type === 'medical') {
        label = sender ? `${sender}'s Medical Emergency` : 'Medical Emergency';
      } else if (notification?.type === 'fire') {
        label = sender ? `${sender}'s Fire Emergency` : 'Fire Emergency';
      } else if (notification?.type === 'police') {
        label = sender ? `${sender}'s Security Alert` : 'Security Alert';
      } else if (notification?.type === 'check_in_missed') {
        label = sender ? `${sender} Missed Check-In` : 'Missed Check-In';
      } else if (notification?.type === 'report') {
        label = notification?.title?.trim() || (sender ? `${sender}'s Location` : 'Safety Report');
      }

      onClose();
      void openCoordinateInMaps(lat, lng, label);
    } else {
      customAlert('Location Unavailable', 'No coordinates were attached to this alert.');
    }
  }, [
    details?.latitude,
    details?.longitude,
    notification?.latitude,
    notification?.longitude,
    notification?.sender_name,
    notification?.type,
    notification?.title,
    onClose,
  ]);

  const handleAcknowledgePing = useCallback(async () => {
    if (!notification || !notification.sender_id) return;
    setLoading(true);
    try {
      await sendPingAck(notification.sender_id);
      await supabase.from('notifications').delete().eq('id', notification.id);
      onStatusChange?.();
      onClose();
    } catch {
      customAlert('Error', 'Could not send acknowledgement');
    }
    setLoading(false);
  }, [notification, onClose, onStatusChange]);

  const handleOpenMedia = useCallback(async (url: string) => {
    await openSafeHttpUrl(
      url,
      () => customAlert('Security Alert', 'This media link is not secure and cannot be opened.'),
      () => customAlert('Cannot Open', 'Your device cannot open this media file.'),
    );
  }, []);

  const handleCloseExpandedImage = useCallback(() => setExpandedImage(null), []);

  const { images, videos, audios } = useMemo(() => {
    const mediaPaths = details?.media_paths ?? [];
    const imgs: string[] = [];
    const vids: string[] = [];
    const auds: string[] = [];
    mediaPaths.forEach(u => {
      const type = getMediaType(u);
      if (type === 'image') imgs.push(u);
      else if (type === 'video') vids.push(u);
      else auds.push(u);
    });
    return { images: imgs, videos: vids, audios: auds };
  }, [details?.media_paths]);

  if (!notification) return null;

  const isContactAdded = notification.type === 'contact_added' && !!notification.sender_id;
  const isPing = notification.type === 'ping';
  const isPingAck = notification.type === 'ping_ack';
  const isCheckInMissed = notification.type === 'check_in_missed';

  const hasLocation = !!(details?.latitude ?? notification?.latitude);
  const hasEvidence = images.length > 0 || videos.length > 0 || audios.length > 0;
  const canViewIceCard = shouldShowAlertIceCard({
    type: notification.type,
    sender_id: notification.sender_id,
    is_community_broadcast: notification.is_community_broadcast,
    reportCategory: details?.reportCategory ?? null,
  });

  return (
    <>
    <Modal visible={visible && !iceVisible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.modalContent} accessibilityRole="alert" aria-live="polite">
          {/* Header */}
          <View style={styles.header}>
            <Text style={styles.title}>
              {isContactAdded
                  ? 'Contact Request'
                  : isPing
                    ? 'Check-in Ping'
                    : isPingAck
                      ? 'Ping Acknowledged'
                      : notification.type === 'report'
                        ? (notification.report_id
                            ? (notification.is_community_broadcast ? 'Community Report' : 'Safety Report')
                            : 'Live Location')
                        : 'Emergency Details'}
            </Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} accessibilityRole="button" accessibilityLabel="Close modal">
              <Ionicons name="close" size={24} color={colors.text.secondary} />
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent} bounces={false} showsVerticalScrollIndicator={false}>
            {/* Sender */}
            <View style={styles.senderRow}>
              <View style={styles.avatar}>
                <Ionicons name="person" size={24} color={colors.white} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.senderName} numberOfLines={1}>{details?.reporterName ?? notification.sender_name ?? 'Someone'}</Text>
                <Text style={styles.notificationTime}>{new Date(notification.created_at).toLocaleString()}</Text>
              </View>
            </View>

            {/* Notification body */}
            <View style={styles.detailsBox}>
              <Text style={styles.notificationBody}>{notification.body}</Text>

              {!isContactAdded && !isPing && !isPingAck && loading && (
                <View style={styles.loadingRow} aria-live="polite">
                  <ActivityIndicator color={colors.primary} size="small" />
                  <Text style={styles.loadingText}>Loading details…</Text>
                </View>
              )}

              {/* Extra context from alert/report */}
              {!isContactAdded && !isPing && !isPingAck && !loading && details?.description && (
                <View style={[styles.detailRow, { marginTop: 14 }]}>
                  <Ionicons name="document-text-outline" size={16} color={colors.text.secondary} />
                  <Text style={styles.detailText}>{details.description}</Text>
                </View>
              )}
            </View>

            {/* ── Evidence section (SOS / Emergency only) ── */}
            {isEmergencyAlert && !loading && (
              <View style={styles.evidenceSection}>
                <View style={styles.evidenceHeader}>
                  <View style={styles.evidenceTitleRow}>
                    <MaterialCommunityIcons name="shield-search" size={18} color={colors.primary} />
                    <Text style={styles.evidenceTitle}>Emergency Evidence</Text>
                  </View>
                  <TouchableOpacity
                    style={[styles.refreshBtn, refreshing && styles.refreshingBtn]}
                    onPress={handleRefresh}
                    disabled={refreshing}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel="Refresh evidence"
                    aria-busy={refreshing}
                  >
                    {refreshing
                      ? <ActivityIndicator size="small" color={colors.primary} />
                      : <>
                          <Ionicons name="refresh" size={14} color={colors.primary} />
                          <Text style={styles.refreshBtnText}>Refresh</Text>
                        </>
                    }
                  </TouchableOpacity>
                </View>

                {!hasEvidence && !refreshing && (
                  <View style={styles.noEvidenceBox} aria-live="polite">
                    <MaterialCommunityIcons name="clock-outline" size={28} color={colors.text.secondary} />
                    <Text style={styles.noEvidenceTitle}>Evidence uploading…</Text>
                    <Text style={styles.noEvidenceBody}>
                      Audio and video are recorded and uploaded in real-time chunks. Tap Refresh to check for new uploads.
                    </Text>
                  </View>
                )}

                <MediaList items={videos} label={`📹 Video (${videos.length})`} clipName="Video Clip" iconName="videocam" color="#2563EB" onOpen={handleOpenMedia} />
                <MediaList items={audios} label={`🎙️ Audio (${audios.length} clip${audios.length > 1 ? 's' : ''})`} clipName="Audio Clip" iconName="mic" color="#EA580C" onOpen={handleOpenMedia} />
                <SnapshotList images={images} label={`📷 Snapshots (${images.length})`} onExpand={setExpandedImage} />
              </View>
            )}

            {/* Report media */}
            {notification.type === 'report' && !loading && hasEvidence && (
              <View style={styles.evidenceSection}>
                <MediaList items={videos} label={`📹 Video (${videos.length})`} clipName="Video Clip" iconName="videocam" color="#2563EB" onOpen={handleOpenMedia} />
                <MediaList items={audios} label={`🎙️ Audio (${audios.length} clip${audios.length > 1 ? 's' : ''})`} clipName="Audio Clip" iconName="mic" color="#EA580C" onOpen={handleOpenMedia} />
                <SnapshotList images={images} label="📎 Attached Photos" onExpand={setExpandedImage} />
              </View>
            )}

            {/* Medical ICE Card (accepted contacts only: SOS, Medical quick-pick, Medical reports) */}
            {canViewIceCard && (
              <TouchableOpacity
                style={styles.iceCardBtn}
                onPress={handleViewIceCard}
                disabled={iceLoading}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel={`View ${details?.reporterName ?? notification.sender_name ?? 'contact'}'s Medical ICE Card`}
                aria-busy={iceLoading}
              >
                <View style={styles.iceIconBox}>
                  <Ionicons name="medkit-outline" size={20} color="#E02B2B" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.iceCardTitle}>Medical ICE Card</Text>
                  <Text style={styles.iceCardSub}>Blood type, allergies &amp; emergency medical info</Text>
                </View>
                {iceLoading ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Ionicons name="chevron-forward" size={18} color={colors.text.secondary} />
                )}
              </TouchableOpacity>
            )}

            {/* Actions */}
            <View style={styles.actions}>
              {isContactAdded ? (
                <>
                  <TouchableOpacity style={[styles.actionBtn, styles.acceptBtn]} onPress={() => handleAction('accepted')} disabled={loading} accessibilityRole="button">
                    <Ionicons name="checkmark" size={20} color="#fff" />
                    <Text style={styles.btnTextLight}>Accept</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.actionBtn, styles.declineBtn]} onPress={() => handleAction('declined')} disabled={loading} accessibilityRole="button">
                    <Ionicons name="close" size={20} color={colors.text.primary} />
                    <Text style={styles.btnTextDark}>Decline</Text>
                  </TouchableOpacity>
                </>
              ) : isPing ? (
                <TouchableOpacity style={[styles.actionBtn, styles.acceptBtn]} onPress={handleAcknowledgePing} disabled={loading} accessibilityRole="button">
                  {loading ? <ActivityIndicator color="#fff" /> : <Ionicons name="checkmark-circle" size={20} color="#fff" />}
                  <Text style={styles.btnTextLight}>I'm Safe</Text>
                </TouchableOpacity>
              ) : isPingAck ? (
                <TouchableOpacity style={[styles.actionBtn, styles.declineBtn]} onPress={onClose} accessibilityRole="button">
                  <Text style={styles.btnTextDark}>Dismiss</Text>
                </TouchableOpacity>
              ) : isCheckInMissed ? (
                <>
                  {hasLocation && (
                    <TouchableOpacity style={[styles.actionBtn, styles.mapBtn]} onPress={handleViewMap} accessibilityRole="button">
                      <Ionicons name="map" size={20} color="#fff" />
                      <Text style={styles.btnTextLight}>View on Map</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity style={[styles.actionBtn, styles.declineBtn]} onPress={onClose} accessibilityRole="button">
                    <Text style={styles.btnTextDark}>Dismiss</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <TouchableOpacity
                  style={[styles.actionBtn, styles.mapBtn, !hasLocation && styles.disabledBtn]}
                  onPress={handleViewMap}
                  disabled={!hasLocation}
                  accessibilityRole="button"
                >
                  <Ionicons name="map" size={20} color="#fff" />
                  <Text style={styles.btnTextLight}>View on Map</Text>
                </TouchableOpacity>
              )}
            </View>
          </ScrollView>
        </View>
      </View>

      {/* Full-screen image viewer */}
      <Modal visible={!!expandedImage} transparent animationType="fade" onRequestClose={handleCloseExpandedImage}>
        <View style={styles.imageViewer}>
          <TouchableOpacity style={styles.imageViewerClose} onPress={handleCloseExpandedImage} accessibilityRole="button" accessibilityLabel="Close image">
            <Ionicons name="close" size={30} color="#fff" />
          </TouchableOpacity>
          {expandedImage ? <Image source={{ uri: expandedImage }} style={styles.imageViewerImg} resizeMode="contain" /> : null}
        </View>
      </Modal>
    </Modal>

    <ICECardModal
      visible={iceVisible}
      profile={iceProfile}
      userName={details?.reporterName ?? notification.sender_name ?? 'Contact'}
      onClose={() => setIceVisible(false)}
    />
    </>
  );
};

export const NotificationDetailsModal = React.memo(NotificationDetailsModalComponent);

const getStyles = (colors: ThemeColors) => StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  modalContent: { width: '100%', backgroundColor: colors.white, borderRadius: 20, overflow: 'hidden', maxHeight: '90%', ...Shadows.lg },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 20, borderBottomWidth: 1, borderBottomColor: colors.border },
  title: { fontSize: 18, fontWeight: '800', color: colors.text.primary },
  closeBtn: { padding: 4 },
  body: { flexShrink: 1 },
  bodyContent: { padding: 20, paddingBottom: 28 },
  senderRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 16, gap: 12 },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.primary, justifyContent: 'center', alignItems: 'center', flexShrink: 0 },
  senderName: { fontSize: 16, fontWeight: '700', color: colors.text.primary, marginBottom: 2 },
  notificationTime: { fontSize: 12, color: colors.text.secondary },
  detailsBox: { backgroundColor: colors.background, padding: 16, borderRadius: 14, marginBottom: 16 },
  notificationBody: { fontSize: 15, color: colors.text.primary, lineHeight: 22 },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 16 },
  loadingText: { fontSize: 13, color: colors.text.secondary },
  detailRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  detailText: { fontSize: 13, color: colors.text.secondary, flex: 1, lineHeight: 18 },

  // Evidence section
  evidenceSection: { marginBottom: 16, borderRadius: 14, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  evidenceHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12, backgroundColor: colors.background, borderBottomWidth: 1, borderBottomColor: colors.border },
  evidenceTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  evidenceTitle: { fontSize: 14, fontWeight: '700', color: colors.text.primary },
  refreshBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: colors.primary + '60', backgroundColor: colors.primary + '0D', minWidth: 80, justifyContent: 'center' },
  refreshingBtn: { opacity: 0.7 },
  refreshBtnText: { fontSize: 13, fontWeight: '600', color: colors.primary },
  noEvidenceBox: { alignItems: 'center', padding: 24, gap: 8 },
  noEvidenceTitle: { fontSize: 14, fontWeight: '700', color: colors.text.primary },
  noEvidenceBody: { fontSize: 13, color: colors.text.secondary, textAlign: 'center', lineHeight: 18 },

  // Medical ICE Card row
  iceCardBtn: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: '#E02B2B33', backgroundColor: '#E02B2B0A', marginBottom: 16 },
  iceIconBox: { width: 38, height: 38, borderRadius: 12, backgroundColor: '#E02B2B14', justifyContent: 'center', alignItems: 'center' },
  iceCardTitle: { fontSize: 14, fontWeight: '700', color: colors.text.primary },
  iceCardSub: { fontSize: 12, color: colors.text.secondary, marginTop: 1 },

  // Actions
  actions: { flexDirection: 'row', gap: 10, marginTop: 4, flexWrap: 'wrap' },
  actionBtn: { flex: 1, flexDirection: 'row', paddingVertical: 13, borderRadius: 12, justifyContent: 'center', alignItems: 'center', gap: 6 },
  acceptBtn: { backgroundColor: '#00875A' },
  declineBtn: { backgroundColor: colors.border },
  mapBtn: { backgroundColor: colors.primary },
  disabledBtn: { opacity: 0.45 },
  btnTextLight: { color: '#fff', fontWeight: '700', fontSize: 15 },
  btnTextDark: { color: colors.text.primary, fontWeight: '700', fontSize: 15 },

  // Image viewer
  imageViewer: { flex: 1, backgroundColor: 'rgba(0,0,0,0.93)', justifyContent: 'center', alignItems: 'center' },
  imageViewerClose: { position: 'absolute', top: 44, right: 20, zIndex: 10, padding: 8 },
  imageViewerImg: { width: '100%', height: '80%' },
});
