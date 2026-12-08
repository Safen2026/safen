import { customAlert } from '../utils/customAlert';
import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, Modal, TouchableOpacity, Linking, Image, ActivityIndicator } from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import type { ThemeColors } from '../constants/Theme';
import { sendPing } from '../lib/notifications';
import { tripEvents } from '../lib/events';
import { supabase } from '../lib/supabase';
import { ICECardModal } from './medical-profile/ICECardModal';
import { EMPTY_PROFILE, type MedicalProfile } from '../types/medical';

export type Contact = {
  id: string;
  name: string;
  phone: string;
  relationship: string | null;
  is_on_app: boolean;
  contact_user_id: string | null;
  status?: string;
  avatar_url?: string;
  is_protector?: boolean;
};

interface ContactDetailsModalProps {
  visible: boolean;
  contact: Contact | null;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

export const ContactDetailsModal = ({ visible, contact, onClose, onEdit, onDelete }: ContactDetailsModalProps) => {
  const { colors } = useTheme();
  const styles = React.useMemo(() => getStyles(colors), [colors]);
  const [imageViewerVisible, setImageViewerVisible] = useState(false);
  const [iceVisible, setIceVisible] = useState(false);
  const [iceLoading, setIceLoading] = useState(false);
  const [iceProfile, setIceProfile] = useState<MedicalProfile>(EMPTY_PROFILE);

  useEffect(() => {
    if (!visible) {
      setIceVisible(false);
      setIceLoading(false);
    }
  }, [visible, contact?.id]);

  if (!contact) return null;

  const canViewIceCard = Boolean(
    contact.is_on_app &&
    contact.contact_user_id &&
    (!contact.status || contact.status === 'accepted')
  );

  const handleViewIceCard = async () => {
    if (!contact.contact_user_id || iceLoading) return;
    setIceLoading(true);
    try {
      const { data, error } = await supabase
        .from('medical_profiles')
        .select('blood_type, height_cm, weight_kg, is_organ_donor, allergies, conditions, medications, doctor_name, doctor_phone, doctor_hospital')
        .eq('user_id', contact.contact_user_id)
        .maybeSingle();

      if (error || !data) {
        customAlert('Unavailable', `Could not load ${contact.name}'s ICE card right now.`);
        return;
      }

      const mapped: MedicalProfile = {
        blood_type: data.blood_type ?? null,
        height_cm: data.height_cm ?? null,
        weight_kg: data.weight_kg ?? null,
        is_organ_donor: Boolean(data.is_organ_donor),
        allergies: Array.isArray(data.allergies) ? data.allergies : [],
        conditions: Array.isArray(data.conditions) ? data.conditions : [],
        medications: Array.isArray(data.medications) ? data.medications : [],
        doctor_name: data.doctor_name ?? null,
        doctor_phone: data.doctor_phone ?? null,
        doctor_hospital: data.doctor_hospital ?? null,
      };

      const hasAnyData = Boolean(
        mapped.blood_type ||
        mapped.is_organ_donor ||
        mapped.allergies.length > 0 ||
        mapped.conditions.length > 0 ||
        mapped.medications.length > 0 ||
        mapped.doctor_name
      );

      if (!hasAnyData) {
        customAlert('No ICE Card Yet', `${contact.name} hasn't filled out their medical ICE card yet.`);
        return;
      }

      setIceProfile(mapped);
      setIceVisible(true);
    } catch {
      customAlert('Unavailable', `Could not load ${contact.name}'s ICE card right now.`);
    } finally {
      setIceLoading(false);
    }
  };

  const getSanitizedPhone = () => contact.phone.replace(/[^\d+]/g, '');

  const handleCall = () => {
    const phone = getSanitizedPhone();
    if (!phone) {
      customAlert('Invalid number', 'This contact does not have a valid phone number.');
      return;
    }
    Linking.openURL(`tel:${phone}`);
  };

  const handleSMS = () => {
    const phone = getSanitizedPhone();
    if (!phone) {
      customAlert('Invalid number', 'This contact does not have a valid phone number.');
      return;
    }
    Linking.openURL(`sms:${phone}`);
  };

  const handlePing = async () => {
    if (!contact.contact_user_id) {
      customAlert('Cannot Ping', 'This contact is not verified on Safen.');
      return;
    }
    const success = await sendPing(contact.contact_user_id);
    if (success) {
      customAlert('Ping Sent', `A check-in ping was successfully sent to ${contact.name}.`);
    } else {
      customAlert('Error', 'Failed to send ping. Please try again later.');
    }
  };

  const handleShareTrip = () => {
    if (!contact?.contact_user_id) {
      customAlert('Not on Safen', 'Live location sharing only works with contacts who are on Safen.');
      return;
    }
    onClose();
    // Emit event -> Network tab listens and opens ShareTripModal directly
    tripEvents.emitShareTrip({
      contactUserId: contact.contact_user_id,
      contactName: contact.name,
      contactId: contact.id,
      avatarUrl: contact.avatar_url,
    });
  };

  return (
    <>
    <Modal visible={visible && !iceVisible} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <TouchableOpacity style={styles.overlay} activeOpacity={1} onPress={onClose}>
        <TouchableOpacity style={styles.modalContent} activeOpacity={1}>
          
          <View style={styles.header}>
            <TouchableOpacity 
              style={styles.closeBtn} 
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close Contact Details"
            >
              <Ionicons name="close" size={24} color={colors.text.secondary} />
            </TouchableOpacity>
            <TouchableOpacity 
              style={styles.avatar}
              activeOpacity={contact.avatar_url ? 0.8 : 1}
              onPress={() => {
                if (contact.avatar_url) setImageViewerVisible(true);
              }}
              accessibilityRole="button"
              accessibilityLabel={contact.avatar_url ? "View Fullscreen Avatar" : undefined}
              disabled={!contact.avatar_url}
            >
              {contact.avatar_url ? (
                <Image source={{ uri: contact.avatar_url }} style={styles.avatarImage} />
              ) : (
                <Ionicons name="person" size={40} color={colors.white} />
              )}
            </TouchableOpacity>
            <View style={styles.headerText}>
              <Text style={styles.name}>{contact.name}</Text>
              <Text style={styles.phone}>{contact.phone}</Text>
              {contact.relationship ? <Text style={styles.relationship}>{contact.relationship}</Text> : null}
            </View>
          </View>

          <View style={styles.statusRow}>
            {contact.is_on_app ? (
              <View style={[styles.badge, { backgroundColor: colors.status.safeBackground }]}>
                <Ionicons name="checkmark-circle" size={16} color={colors.status.safeText} />
                <Text style={[styles.badgeText, { color: colors.status.safeText }]}>Verified on Safen</Text>
              </View>
            ) : (
              <View style={[styles.badge, { backgroundColor: colors.border }]}>
                <Ionicons name="time" size={16} color={colors.text.secondary} />
                <Text style={[styles.badgeText, { color: colors.text.secondary }]}>Pending Invite</Text>
              </View>
            )}
          </View>

          <View style={styles.quickActions}>
            <TouchableOpacity 
              style={styles.quickBtn} 
              onPress={handleCall}
              accessibilityRole="button"
              accessibilityLabel={`Call ${contact.name}`}
            >
              <View style={[styles.quickIcon, { backgroundColor: colors.primary + '15' }]}>
                <Ionicons name="call" size={24} color={colors.primary} />
              </View>
              <Text style={styles.quickLabel}>Call</Text>
            </TouchableOpacity>
            
            <TouchableOpacity 
              style={styles.quickBtn} 
              onPress={handleSMS}
              accessibilityRole="button"
              accessibilityLabel={`Send Message to ${contact.name}`}
            >
              <View style={[styles.quickIcon, { backgroundColor: colors.primary + '15' }]}>
                <Ionicons name="chatbubble" size={24} color={colors.primary} />
              </View>
              <Text style={styles.quickLabel}>Message</Text>
            </TouchableOpacity>

            {contact.is_on_app && contact.is_protector && (
              <TouchableOpacity 
                style={styles.quickBtn} 
                onPress={handlePing}
                accessibilityRole="button"
                accessibilityLabel={`Send Ping to ${contact.name}`}
              >
                <View style={[styles.quickIcon, { backgroundColor: '#F59E0B15' }]}>
                  <Ionicons name="notifications" size={24} color="#F59E0B" />
                </View>
                <Text style={styles.quickLabel}>Ping</Text>
              </TouchableOpacity>
            )}
          </View>

          {contact.is_on_app && (
            <TouchableOpacity 
              style={styles.premiumAction} 
              onPress={handleShareTrip}
              accessibilityRole="button"
              accessibilityLabel="Share Live Trip"
            >
              <View style={styles.premiumIconBox}>
                <Ionicons name="navigate" size={24} color={colors.primary} />
              </View>
              <View style={styles.premiumText}>
                <Text style={styles.premiumTitle}>Share Live Trip</Text>
                <Text style={styles.premiumSub}>Share your location temporarily</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={colors.text.secondary} />
            </TouchableOpacity>
          )}

          {canViewIceCard && (
            <TouchableOpacity 
              style={styles.premiumAction} 
              onPress={handleViewIceCard}
              disabled={iceLoading}
              accessibilityRole="button"
              accessibilityLabel={`View ${contact.name}'s Medical ICE Card`}
            >
              <View style={[styles.premiumIconBox, { backgroundColor: '#DC262618' }]}>
                <MaterialCommunityIcons name="shield-cross" size={22} color="#DC2626" />
              </View>
              <View style={styles.premiumText}>
                <Text style={styles.premiumTitle}>Medical ICE Card</Text>
                <Text style={styles.premiumSub}>Blood type, allergies & emergency medical info</Text>
              </View>
              {iceLoading ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Ionicons name="chevron-forward" size={20} color={colors.text.secondary} />
              )}
            </TouchableOpacity>
          )}

          {!contact.is_protector && (
            <View style={styles.manageSection}>
              <TouchableOpacity 
                style={styles.manageBtn} 
                onPress={() => { onClose(); onEdit(); }}
                accessibilityRole="button"
                accessibilityLabel="Edit Contact Details"
                activeOpacity={0.7}
              >
                <View style={styles.manageIconBox}>
                  <Ionicons name="pencil" size={18} color={colors.text.secondary} />
                </View>
                <Text style={styles.manageText}>Edit Contact Details</Text>
                <Ionicons name="chevron-forward" size={18} color={colors.text.secondary} />
              </TouchableOpacity>
              
              <TouchableOpacity 
                style={[styles.manageBtn, { borderBottomWidth: 0 }]} 
                onPress={() => { onClose(); onDelete(); }}
                accessibilityRole="button"
                accessibilityLabel="Remove Contact"
                activeOpacity={0.7}
              >
                <View style={[styles.manageIconBox, { backgroundColor: '#DC262615' }]}>
                  <Ionicons name="trash-outline" size={18} color="#DC2626" />
                </View>
                <Text style={[styles.manageText, { color: '#DC2626' }]}>Remove Contact</Text>
              </TouchableOpacity>
            </View>
          )}

        </TouchableOpacity>
      </TouchableOpacity>

      {/* Fullscreen Image Viewer Modal */}
      <Modal visible={imageViewerVisible} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setImageViewerVisible(false)}>
        <TouchableOpacity style={styles.imageViewerOverlay} activeOpacity={1} onPress={() => setImageViewerVisible(false)} accessibilityRole="button" accessibilityLabel="Close Fullscreen Avatar">
          <TouchableOpacity 
            style={styles.imageViewerCloseBtn} 
            onPress={() => setImageViewerVisible(false)}
            accessibilityRole="button"
            accessibilityLabel="Close Fullscreen Avatar"
          >
            <Ionicons name="close" size={32} color="#FFF" />
          </TouchableOpacity>
          {contact.avatar_url && (
            <Image source={{ uri: contact.avatar_url }} style={styles.fullscreenImage} resizeMode="contain" />
          )}
        </TouchableOpacity>
      </Modal>
    </Modal>

    <ICECardModal
      visible={iceVisible}
      profile={iceProfile}
      userName={contact.name}
      onClose={() => setIceVisible(false)}
    />
    </>
  );
};

const getStyles = (colors: ThemeColors) => StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  modalContent: { backgroundColor: colors.white, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, paddingBottom: 40 },
  header: { alignItems: 'center', marginBottom: 24, paddingTop: 12 },
  avatar: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#9CA3AF',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
    overflow: 'hidden',
  },
  avatarImage: {
    width: '100%',
    height: '100%',
  },
  headerText: { alignItems: 'center' },
  name: { fontSize: 24, fontWeight: 'bold', color: colors.text.primary, marginBottom: 4, textAlign: 'center' },
  phone: { fontSize: 16, color: colors.text.secondary, marginBottom: 6, textAlign: 'center' },
  relationship: { fontSize: 14, color: colors.primary, fontWeight: '600', backgroundColor: colors.primary + '15', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, overflow: 'hidden' },
  closeBtn: { position: 'absolute', top: 0, right: 0, padding: 4, zIndex: 10 },
  statusRow: { flexDirection: 'row', justifyContent: 'center', marginBottom: 24 },
  badge: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12, gap: 6 },
  badgeText: { fontSize: 14, fontWeight: '600' },
  quickActions: { flexDirection: 'row', justifyContent: 'space-around', marginBottom: 32, borderBottomWidth: 1, borderBottomColor: colors.border, paddingBottom: 24 },
  quickBtn: { alignItems: 'center', gap: 8 },
  quickIcon: { width: 56, height: 56, borderRadius: 28, justifyContent: 'center', alignItems: 'center' },
  quickLabel: { fontSize: 14, fontWeight: '500', color: colors.text.primary },
  premiumAction: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.background, padding: 16, borderRadius: 16, marginBottom: 16 },
  premiumIconBox: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primary + '20', justifyContent: 'center', alignItems: 'center', marginRight: 14 },
  premiumText: { flex: 1 },
  premiumTitle: { fontSize: 16, fontWeight: 'bold', color: colors.text.primary, marginBottom: 2 },
  premiumSub: { fontSize: 13, color: colors.text.secondary },
  manageSection: { backgroundColor: colors.background, borderRadius: 16, overflow: 'hidden' },
  manageBtn: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: colors.border },
  manageIconBox: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.white, justifyContent: 'center', alignItems: 'center', marginRight: 14 },
  manageText: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.text.primary },
  imageViewerOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.95)', justifyContent: 'center', alignItems: 'center' },
  fullscreenImage: { width: '100%', height: '80%' },
  imageViewerCloseBtn: { position: 'absolute', top: 50, right: 20, zIndex: 10, padding: 8 },
});
