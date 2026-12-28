import { customAlert } from '../../src/utils/customAlert';
import React, { useState, useCallback, useEffect, useRef } from 'react';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { View, Text, StyleSheet, TouchableOpacity, FlatList } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../src/context/ThemeContext';
import type { ThemeColors } from '../../src/constants/Theme';

import { supabase } from '../../src/lib/supabase';
import { showToast } from '../../src/utils/toast';
import { sendContactRequest } from '../../src/lib/notifications';
import { contactEvents, tripEvents, TripSharePayload } from '../../src/lib/events';
import { useShareLiveTrip, TripShareContact } from '../../src/hooks/useShareLiveTrip';
import { ShareTripModal } from '../../src/components/ShareTripModal';
import { ActiveTripShareCard } from '../../src/components/ActiveTripShareCard';
import { ContactDetailsModal, Contact } from '../../src/components/ContactDetailsModal';
import { useContacts } from '../../src/hooks/useContacts';
import { isValidPhone } from '../../src/utils/contactUtils';
import { matchShareContact } from '../../src/utils/contactMatch';
import { isStampFresh, newStamp, onPrefill, takePrefillWithStamp, toContactForm, type PrefillStamp } from '../../src/lib/prefill';
import { ContactCard } from '../../src/components/contacts/ContactCard';
import { ContactListEmptyState } from '../../src/components/contacts/ContactListEmptyState';
import { AddEditContactSheet, FormData, EMPTY_FORM } from '../../src/components/contacts/AddEditContactSheet';
import { DeleteContactModal } from '../../src/components/contacts/DeleteContactModal';

const MAX_CONTACTS = 5;
/** How long a waiting add form holds for the contact count before it gives up and opens. */
const COUNT_WAIT_MS = 5000;
const STILL_LOADING = 'Contacts are still loading. Try again in a moment.';
/** A row from the cache is only a placeholder until the real list arrives. */
const isPlaceholder = (contact: { id: string } | null) => !!contact && /^cached_\d+$/.test(contact.id);

export default function ContactsScreen() {
  const { colors } = useTheme();
  const styles = React.useMemo(() => getStyles(colors), [colors]);
  const router = useRouter();
  const { openAdd } = useLocalSearchParams<{ openAdd?: string }>();

  const { contacts, protectingContacts, loading, fetchContacts } = useContacts();

  const [activeTab, setActiveTab] = useState<'my_contacts' | 'protecting'>('my_contacts');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  const [sheetVisible, setSheetVisible] = useState(false);
  const [selectedContact, setSelectedContact] = useState<Contact | null>(null);
  const [editingContact, setEditingContact] = useState<Contact | null>(null);
  // Which contact the sheet shows right now, readable from a save that finishes later.
  const shownContactRef = useRef<Contact | null>(null);
  shownContactRef.current = editingContact;
  const [initialForm, setInitialForm] = useState<FormData>(EMPTY_FORM);
  const [shareTripContact, setShareTripContact] = useState<TripShareContact | null>(null);
  const [showShareModal, setShowShareModal] = useState(false);

  const {
    session: shareSession,
    remainingStr,
    isActive: isShareActive,
    isStarting: isShareStarting,
    isEnding: isShareEnding,
    startSharing,
    stopSharing,
    extendSharing,
  } = useShareLiveTrip();

  React.useEffect(() => {
    return tripEvents.onShareTrip((payload: TripSharePayload) => {
      setShareTripContact({
        id: payload.contactId,
        contactUserId: payload.contactUserId,
        name: payload.contactName,
        avatarUrl: payload.avatarUrl,
      });
      setShowShareModal(true);
    });
  }, []);

  const handleShareClose = useCallback(() => setShowShareModal(false), []);
  const handleShareStart = useCallback(async (durationMinutes: number, licensePlate?: string | null) => {
    if (!shareTripContact) return;
    setShowShareModal(false);
    // A new share replaces the current one, so its contact is told it stopped.
    if (isShareActive) await stopSharing(false);
    if (licensePlate) {
      await startSharing(shareTripContact.contactUserId, shareTripContact.name, durationMinutes, licensePlate);
    } else {
      await startSharing(shareTripContact.contactUserId, shareTripContact.name, durationMinutes);
    }
  }, [shareTripContact, startSharing, isShareActive, stopSharing]);
  const handleStopSharing = useCallback(() => stopSharing(false), [stopSharing]);

  const [deleteModal, setDeleteModal] = useState<{ visible: boolean; contact: Contact | null }>({
    visible: false, contact: null,
  });

  // An add-form request (the openAdd route, or a contact Mike prepared) waits
  // here until the count of contacts is known: from a cache that has data, from
  // the first finished fetch (even a failed one), or after a few seconds so an
  // offline user is not stuck. `loading` alone is not enough, because it turns
  // false after an EMPTY cache read, before the network has answered.
  const [pendingAdd, setPendingAdd] = useState<{ form: FormData; fromMike: boolean; stamp: PrefillStamp } | null>(null);
  const [firstFetchDone, setFirstFetchDone] = useState(false);
  const [waitedLongEnough, setWaitedLongEnough] = useState(false);
  const isFocusedRef = useRef(false);
  const [isFocused, setIsFocused] = useState(false);

  const takeContactPrefill = useCallback(() => {
    const taken = takePrefillWithStamp('contact');
    if (taken) setPendingAdd({ form: toContactForm(taken.value), fromMike: true, stamp: taken.stamp });
  }, []);

  useFocusEffect(
    useCallback(() => {
      isFocusedRef.current = true;
      setIsFocused(true);
      Promise.resolve(fetchContacts())
        .catch(() => {})
        .finally(() => setFirstFetchDone(true));
      if (openAdd === 'true') {
        setPendingAdd({ form: EMPTY_FORM, fromMike: false, stamp: newStamp() });
        router.setParams({ openAdd: undefined });
      }
      takeContactPrefill();
      return () => {
        isFocusedRef.current = false;
        setIsFocused(false);
      };
    }, [fetchContacts, openAdd, router, takeContactPrefill])
  );

  // A prefill can also arrive while this screen is already open.
  useEffect(
    () => onPrefill('contact', () => { if (isFocusedRef.current) takeContactPrefill(); }),
    [takeContactPrefill]
  );

  // A trip share Mike prepared waits for the contact list, then opens the
  // existing share sheet for the one matching contact. Nothing starts until
  // the user presses a duration in that sheet.
  const [pendingShare, setPendingShare] = useState<{ name: string | null; stamp: PrefillStamp } | null>(null);
  const takeShareTripPrefill = useCallback(() => {
    const taken = takePrefillWithStamp('shareTrip');
    if (taken) setPendingShare({ name: taken.value?.contactName ?? null, stamp: taken.stamp });
  }, []);
  useFocusEffect(takeShareTripPrefill);
  useEffect(
    () => onPrefill('shareTrip', () => { if (isFocusedRef.current) takeShareTripPrefill(); }),
    [takeShareTripPrefill]
  );

  const openAddWith = useCallback((form: FormData) => {
    if (contacts.length >= MAX_CONTACTS) {
      customAlert('Limit Reached', `You can only add up to ${MAX_CONTACTS} emergency contacts.`);
      return;
    }
    setEditingContact(null);
    setInitialForm(form);
    setSheetVisible(true);
  }, [contacts.length]);

  const openAddSheet = useCallback(() => openAddWith(EMPTY_FORM), [openAddWith]);

  const countKnown = !loading && (firstFetchDone || waitedLongEnough || contacts.length > 0);

  useEffect(() => {
    if ((!pendingAdd && !pendingShare) || countKnown) return;
    const timer = setTimeout(() => setWaitedLongEnough(true), COUNT_WAIT_MS);
    return () => clearTimeout(timer);
  }, [pendingAdd, pendingShare, countKnown]);

  useEffect(() => {
    // Only while this tab is on screen: a waiting form never opens over another tab.
    if (!pendingAdd || !countKnown || !isFocused) return;
    setPendingAdd(null);
    // A form that waited more than 2 minutes, or across a sign-out, is dropped.
    if (!isStampFresh(pendingAdd.stamp)) return;
    // A form the user already has open is never replaced.
    if (sheetVisible) {
      showToast({
        title: pendingAdd.fromMike ? 'Finish this form first, then ask Mike again.' : 'Finish this form first.',
        icon: 'information-circle',
      });
      return;
    }
    openAddWith(pendingAdd.form);
  }, [pendingAdd, countKnown, isFocused, sheetVisible, openAddWith]);

  useEffect(() => {
    if (!pendingShare || !countKnown || !isFocused) return;
    setPendingShare(null);
    if (!isStampFresh(pendingShare.stamp)) return;
    if (showShareModal) {
      showToast({ title: 'Finish this form first, then ask Mike again.', icon: 'information-circle' });
      return;
    }
    const match = matchShareContact(contacts, pendingShare.name);
    if (!match) {
      showToast({ title: 'Choose who to share your trip with', icon: 'information-circle' });
      return;
    }
    const open = () => {
      setShareTripContact({
        id: match.id,
        contactUserId: match.contact_user_id as string,
        name: match.name,
        avatarUrl: match.avatar_url,
      });
      setShowShareModal(true);
    };
    if (!isShareActive) {
      open();
      return;
    }
    // Declining does nothing: the current share goes on as it is.
    customAlert(
      "You're already sharing your trip",
      `You're sharing your trip with ${shareSession?.contactName ?? 'a contact'}. Sharing again stops that share first. Nothing changes unless you choose how long to share on the next screen.`,
      [
        { text: 'Keep current share', style: 'cancel' },
        { text: 'Stop and share again', onPress: open },
      ]
    );
  }, [pendingShare, countKnown, isFocused, showShareModal, contacts, isShareActive, shareSession?.contactName]);

  const openEditSheet = useCallback((contact: Contact) => {
    setSelectedContact(null);
    setEditingContact(contact);
    setInitialForm({ name: contact.name, phone: contact.phone, relationship: contact.relationship ?? '' });
    setSheetVisible(true);
  }, []);

  const validateForm = useCallback((form: FormData): string | null => {
    if (!form.name.trim()) return 'Please enter a name.';
    if (!isValidPhone(form.phone)) return 'Please enter a valid 11-digit phone number.';
    return null;
  }, []);

  const handleNotOnAppConfirm = useCallback((form: FormData, editing: Contact | null) => {
    // Checked before asking, so the user is not asked about a save that cannot happen yet.
    if (isPlaceholder(editing)) {
      showToast({ title: STILL_LOADING, icon: 'information-circle' });
      return;
    }
    customAlert(
      'Not on Safen',
      `This number isn't registered on Safen yet. You can still save them — they'll be automatically verified once they join the app. Save anyway?`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Save Anyway', onPress: () => persistContactRef.current(form, false, null, editing) },
      ]
    );
  }, []);

  const persistContact = async (form: FormData, isOnApp: boolean, contactUserId: string | null, editingContact: Contact | null) => {
    // A row from the cache is only a placeholder until the real list arrives.
    if (isPlaceholder(editingContact)) {
      showToast({ title: STILL_LOADING, icon: 'information-circle' });
      return;
    }
    setSaving(true);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setSaving(false); return; }

    const payload = {
      name: form.name.trim(),
      phone: form.phone.trim(),
      relationship: form.relationship.trim() || null,
      is_on_app: isOnApp,
      contact_user_id: contactUserId,
    };

    let newContactId: string | null = null;

    if (editingContact) {
      const { error } = await supabase
        .from('emergency_contacts')
        .update(payload)
        .eq('id', editingContact.id);

      setSaving(false);
      if (error) { customAlert('Error', error.message); return; }
    } else {
      const { data: existing } = await supabase
        .from('emergency_contacts')
        .select('id, status')
        .eq('user_id', user.id)
        .eq('phone', payload.phone)
        .maybeSingle();

      if (existing) {
        setSaving(false);

        if (existing.status === 'accepted') {
          customAlert('Already Added', `${form.name.trim()} is already in your safety network.`);
          return;
        }

        if (existing.status === 'pending') {
          customAlert('Request Pending', `A request has already been sent to ${form.name.trim()}. They haven't responded yet.`);
          return;
        }

        const { error } = await supabase
          .from('emergency_contacts')
          .update({ ...payload, status: 'pending' })
          .eq('id', existing.id);

        if (error) { customAlert('Error', error.message); return; }
        newContactId = existing.id;
      } else {
        // The list on screen can be stale (cache, slow network, another device),
        // so the real count is checked just before a NEW contact is saved.
        const { count } = await supabase
          .from('emergency_contacts')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', user.id);
        if (typeof count === 'number' && count >= MAX_CONTACTS) {
          setSaving(false);
          customAlert('Limit Reached', `You can only add up to ${MAX_CONTACTS} emergency contacts.`);
          return;
        }

        const { data: newContact, error } = await supabase
          .from('emergency_contacts')
          .insert({ ...payload, user_id: user.id, status: 'pending' })
          .select()
          .single();

        setSaving(false);
        if (error) { customAlert('Error', error.message); return; }
        if (newContact) newContactId = newContact.id;
      }
    }

    // Only close the sheet this save belongs to: the user may have opened another contact meanwhile.
    if ((shownContactRef.current?.id ?? null) === (editingContact?.id ?? null)) setSheetVisible(false);
    await fetchContacts();
    
    showToast({
      title: editingContact ? 'Contact Updated' : (isOnApp ? 'Request Sent' : 'Contact Added'),
      subtitle: editingContact
        ? 'Your changes have been saved.'
        : (isOnApp
            ? `A contact request has been sent to ${form.name}. They will be added to your contacts once they accept.`
            : `${form.name} has been saved. They'll be auto-verified once they join Safen.`),
      icon: 'checkmark-circle',
    });

    if (isOnApp && contactUserId && contactUserId !== editingContact?.contact_user_id) {
      const myName = user.user_metadata?.full_name || user.user_metadata?.first_name || 'A Safen user';
      const contactIdToUse = editingContact?.id || newContactId;
      if (contactIdToUse) {
        sendContactRequest(contactUserId, myName, contactIdToUse);
      }
    }
  };

  // handleNotOnAppConfirm and handleSaveContact are created once, so they must
  // call the CURRENT persistContact: the first render's copy still thinks no
  // contact is being edited, which sent every edit down the "new contact" path.
  const persistContactRef = useRef(persistContact);
  persistContactRef.current = persistContact;

  const handleSaveContact = useCallback(async (form: FormData, resolvedStatus: 'on_app' | 'not_on_app', contactUserId: string | null, editing: Contact | null) => {
    const errorMsg = validateForm(form);
    if (errorMsg) {
      customAlert('Missing Info', errorMsg);
      return;
    }
    await persistContactRef.current(form, resolvedStatus === 'on_app', contactUserId, editing);
  }, [validateForm]);

  const handleDeleteConfirm = useCallback(async () => {
    if (!deleteModal.contact) return;
    const contact = deleteModal.contact;
    setDeleting(contact.id);
    setDeleteModal({ visible: false, contact: null });

    await supabase.from('emergency_contacts').delete().eq('id', contact.id);


    setDeleting(null);
    await fetchContacts();
    contactEvents.emitRefresh();
  }, [deleteModal.contact, fetchContacts]);

  const activeContactsList = React.useMemo(() => contacts.filter(c => c.status === 'accepted' || !c.status), [contacts]);
  const pendingContactsList = React.useMemo(() => contacts.filter(c => c.status === 'pending' || c.status === 'declined'), [contacts]);

  const handleDeleteRequest = useCallback((contact: Contact) => {
    setDeleteModal({ visible: true, contact });
  }, []);

  const handleCloseSheet = useCallback(() => {
    setSheetVisible(false);
  }, []);

  const handleCancelDelete = useCallback(() => {
    setDeleteModal({ visible: false, contact: null });
  }, []);

  const handleCloseDetails = useCallback(() => {
    setSelectedContact(null);
  }, []);

  const handleEditRequest = useCallback(() => {
    if (selectedContact) openEditSheet(selectedContact);
  }, [selectedContact, openEditSheet]);

  const handleDeleteDetailsRequest = useCallback(() => {
    if (selectedContact) setDeleteModal({ visible: true, contact: selectedContact });
  }, [selectedContact]);

  const renderContactCard = useCallback(({ item }: { item: Contact }) => (
    <ContactCard
      item={item}
      colors={colors}
      deletingId={deleting}
      onPress={setSelectedContact}
      onDeleteRequest={handleDeleteRequest}
    />
  ), [colors, deleting, setSelectedContact, handleDeleteRequest]);

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.headerTitle} accessibilityRole="header">Emergency Contacts</Text>
          <Text style={styles.headerSubtitle}>
            {activeTab === 'my_contacts' 
              ? `${contacts.length}/${MAX_CONTACTS} contacts added` 
              : `${protectingContacts.length} people added you`}
          </Text>
        </View>
        {activeTab === 'my_contacts' && contacts.length < MAX_CONTACTS && (
          <TouchableOpacity style={styles.addBtn} onPress={openAddSheet} accessibilityRole="button" accessibilityLabel="Add Contact">
            <Ionicons name="add" size={22} color={colors.white} />
          </TouchableOpacity>
        )}
      </View>

      <View style={styles.segmentContainer}>
        <TouchableOpacity 
          style={[styles.segmentTab, activeTab === 'my_contacts' && styles.segmentTabActive]}
          onPress={() => setActiveTab('my_contacts')}
          accessibilityRole="button"
          accessibilityLabel="My Contacts Tab"
          accessibilityState={{ selected: activeTab === 'my_contacts' }}
        >
          <Text style={[styles.segmentText, activeTab === 'my_contacts' && styles.segmentTextActive]}>My Contacts</Text>
        </TouchableOpacity>
        <TouchableOpacity 
          style={[styles.segmentTab, activeTab === 'protecting' && styles.segmentTabActive]}
          onPress={() => setActiveTab('protecting')}
          accessibilityRole="button"
          accessibilityLabel="Protecting Tab"
          accessibilityState={{ selected: activeTab === 'protecting' }}
        >
          <Text style={[styles.segmentText, activeTab === 'protecting' && styles.segmentTextActive]}>Protecting</Text>
        </TouchableOpacity>
      </View>

      {isShareActive && shareSession && (
        <View style={{ marginBottom: 12 }}>
          <ActiveTripShareCard
            contactName={shareSession.contactName}
            remainingStr={remainingStr}
            isEnding={isShareEnding}
            onStopSharing={handleStopSharing}
            onExtend={extendSharing}
          />
        </View>
      )}

      {/* Legend */}
      {(activeTab === 'my_contacts' ? contacts : protectingContacts).length > 0 && (
        <View style={styles.legendRow}>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: colors.status.safeText }]} />
            <Text style={styles.legendText}>On Safen — receives in-app alerts</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: '#9CA3AF' }]} />
            <Text style={styles.legendText}>Not on app yet</Text>
          </View>
        </View>
      )}

      {loading ? (
        <View style={styles.loadingContainer}>
          <Text style={styles.loadingText}>Loading contacts...</Text>
        </View>
      ) : activeTab === 'protecting' ? (
        <FlatList
          contentContainerStyle={protectingContacts.length === 0 ? styles.emptyListContent : styles.listContent}
          data={protectingContacts}
          keyExtractor={item => item.id}
          renderItem={renderContactCard}
          ListEmptyComponent={<ContactListEmptyState type="protecting" colors={colors} />}
          showsVerticalScrollIndicator={false}
          initialNumToRender={10}
          maxToRenderPerBatch={5}
          windowSize={5}
          removeClippedSubviews
        />
      ) : (
        <FlatList
          contentContainerStyle={
            activeContactsList.length === 0 && pendingContactsList.length === 0
              ? styles.emptyListContent
              : styles.listContent
          }
          data={activeContactsList}
          keyExtractor={item => item.id}
          renderItem={renderContactCard}
          ListEmptyComponent={
            pendingContactsList.length === 0
              ? <ContactListEmptyState type="my_contacts" colors={colors} maxContacts={MAX_CONTACTS} onAddContact={openAddSheet} />
              : null
          }
          ListFooterComponent={
            pendingContactsList.length > 0 ? (
              <View style={{ marginTop: 24 }}>
                <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text.primary, marginBottom: 12, paddingHorizontal: 4 }}>Sent Requests</Text>
                <FlatList
                  data={pendingContactsList}
                  keyExtractor={item => item.id}
                  renderItem={renderContactCard}
                  scrollEnabled={false}
                />
              </View>
            ) : null
          }
          showsVerticalScrollIndicator={false}
          initialNumToRender={10}
          maxToRenderPerBatch={5}
          windowSize={5}
          removeClippedSubviews
        />
      )}

      {/* Add / Edit bottom sheet */}
      <AddEditContactSheet
        visible={sheetVisible}
        editingContact={editingContact}
        initialForm={initialForm}
        colors={colors}
        saving={saving}
        onClose={handleCloseSheet}
        onSave={handleSaveContact}
        onNotOnAppConfirm={handleNotOnAppConfirm}
        validateForm={validateForm}
      />

      {/* Delete confirmation */}
      <DeleteContactModal
        visible={deleteModal.visible}
        contact={deleteModal.contact}
        colors={colors}
        onCancel={handleCancelDelete}
        onConfirm={handleDeleteConfirm}
      />

      <ContactDetailsModal 
        visible={!!selectedContact}
        contact={selectedContact}
        onClose={handleCloseDetails}
        onEdit={handleEditRequest}
        onDelete={handleDeleteDetailsRequest}
      />
      <ShareTripModal
        visible={showShareModal}
        contact={shareTripContact}
        isStarting={isShareStarting}
        onClose={handleShareClose}
        onStart={handleShareStart}
      />
    </SafeAreaView>
  );
}

const getStyles = (colors: ThemeColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12,
  },
  headerTitle: { fontSize: 26, fontWeight: '800', color: colors.text.primary },
  headerSubtitle: { fontSize: 13, color: colors.text.secondary, marginTop: 2 },
  addBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primary, justifyContent: 'center', alignItems: 'center' },

  segmentContainer: { flexDirection: 'row', marginHorizontal: 20, marginBottom: 16, backgroundColor: colors.border, borderRadius: 12, padding: 4 },
  segmentTab: { flex: 1, paddingVertical: 10, alignItems: 'center', borderRadius: 10 },
  segmentTabActive: { backgroundColor: colors.white, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.1, shadowRadius: 2, elevation: 2 },
  segmentText: { fontSize: 14, fontWeight: '600', color: colors.text.secondary },
  segmentTextActive: { color: colors.text.primary },

  legendRow: { paddingHorizontal: 20, paddingBottom: 12, gap: 6 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { fontSize: 12, color: colors.text.secondary },

  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
  loadingText: { fontSize: 15, color: colors.text.secondary },

  listContent: { paddingHorizontal: 20, paddingBottom: 32, gap: 12 },
  emptyListContent: { flex: 1 },
});