import { supabase } from './supabase';
import { syncPresenceLocation } from '../utils/areaResolver';

export type NotifyType =
  | 'sos' | 'medical' | 'police' | 'fire' | 'report'
  | 'check_in_missed' | 'check_in_reminder' | 'check_in_deadline' | 'sos_ack'
  | 'contact_added' | 'ping' | 'ping_ack';

const TYPE_LABEL: Record<NotifyType, string> = {
  sos: 'SOS Emergency',
  medical: 'Medical Emergency',
  police: 'Police Alert',
  fire: 'Fire Emergency',
  report: 'Safety Report',
  check_in_missed: 'Missed Safe Check-In',
  check_in_reminder: 'Safe Check-In Reminder',
  check_in_deadline: 'Safe Check-In Deadline',
  sos_ack: 'SOS Response',
  contact_added: 'Contact Request',
  ping: 'Check-in Ping',
  ping_ack: 'Ping Acknowledged',
};

type NotifyParams = {
  type: NotifyType;
  latitude?: number | null;
  longitude?: number | null;
  alertId?: string;
  reportId?: string;
  detailsSnippet?: string | null;
};

// Push delivery is handled server-side by the send-push Edge Function,
// which fires automatically via a Database Webhook on every notifications INSERT.

// ─── Private Helpers ─────────────────────────────────────────────────────────

/** Fetches the display name for a user. Falls back to a safe default. */
async function fetchSenderName(userId: string): Promise<string> {
  const { data: profile } = await supabase
    .from('profiles')
    .select('full_name')
    .eq('id', userId)
    .maybeSingle();
  return profile?.full_name?.trim() || 'A Safen contact';
}

/** Returns IDs of all accepted on-app emergency contacts for a user. */
async function getAcceptedContactIds(userId: string): Promise<string[]> {
  const { data: contacts, error } = await supabase
    .from('emergency_contacts')
    .select('contact_user_id')
    .eq('user_id', userId)
    .eq('is_on_app', true)
    .eq('status', 'accepted')
    .not('contact_user_id', 'is', null)
    .limit(100);

  if (error || !contacts || contacts.length === 0) return [];
  return contacts.map(c => c.contact_user_id as string);
}

/**
 * Resolves the current user's session, display name, and accepted contact IDs
 * in parallel. Returns null if there is no authenticated session.
 * Used as a shared foundation for all fan-out notification functions.
 */
async function resolveNotificationContext(): Promise<{
  userId: string;
  senderName: string;
  contactIds: string[];
} | null> {
  const { data: { session } } = await supabase.auth.getSession();
  const user = session?.user;
  if (!user) return null;

  const [senderName, contactIds] = await Promise.all([
    fetchSenderName(user.id),
    getAcceptedContactIds(user.id),
  ]);

  return { userId: user.id, senderName, contactIds };
}


// ─── Public API ────────────────────────────────────────────────────────────────

// Fires an in-app + push notification to every accepted emergency contact.
// Push delivery is handled server-side: inserting a row into `notifications`
// triggers the send-push Edge Function via a Database Webhook automatically.
// The client just writes the row — no direct Expo API calls needed.
export async function notifyEmergencyContacts(params: NotifyParams): Promise<void> {
  try {
    const ctx = await resolveNotificationContext();
    if (!ctx || ctx.contactIds.length === 0) return;
    const { userId, senderName, contactIds } = ctx;

    const label = TYPE_LABEL[params.type];
    const isEmergency = params.type !== 'report';
    const title = isEmergency ? `🚨 ${label}` : `New report from ${senderName}`;
    const body = params.detailsSnippet
      ? `${senderName}: ${params.detailsSnippet}`
      : isEmergency
        ? `${senderName} triggered a ${label.toLowerCase()} and may need help. Tap for details.`
        : `${senderName} filed a safety report near their location.`;

    const rows = contactIds.map(contactId => ({
      recipient_id: contactId,
      sender_id: userId,
      sender_name: senderName,
      type: params.type,
      title,
      body,
      latitude: params.latitude ?? null,
      longitude: params.longitude ?? null,
      alert_id: params.alertId ?? null,
      report_id: params.reportId ?? null,
    }));

    const { error: insertError } = await supabase.from('notifications').insert(rows);
    if (insertError) {
      console.warn('notifyEmergencyContacts: failed to insert notifications', insertError.message);
    }
    // Push is dispatched by the send-push Edge Function via Database Webhook.
  } catch (err) {
    console.warn('notifyEmergencyContacts error:', err);
  }
}

/**
 * Fans out an urgent alert to nearby verified Safen users via `broadcast_community_sos`.
 * Server-side RPC excludes the sender & accepted contacts, applies 3km GPS distance
 * matching on private `user_presence_locations`, and writes first-name + coarse coords
 * (~110m) until a responder taps "I'm Responding" to unlock exact details.
 */
export async function notifyCommunityNearby(params: {
  alertId: string;
  type: NotifyType;
  latitude?: number | null;
  longitude?: number | null;
  detailsSnippet?: string | null;
}): Promise<{ count: number; ok: boolean }> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) return { count: 0, ok: false };

    if (params.latitude != null && params.longitude != null) {
      await syncPresenceLocation(params.latitude, params.longitude);
    }

    const { data, error } = await supabase.rpc('broadcast_community_sos', {
      p_alert_id: params.alertId,
    });

    if (error) {
      console.warn('[notifyCommunityNearby] RPC failed:', error.message);
      return { count: 0, ok: false };
    }

    return { count: typeof data === 'number' ? data : 0, ok: true };
  } catch (err) {
    console.warn('[notifyCommunityNearby] error:', err);
    return { count: 0, ok: false };
  }
}

/**
 * Broadcasts a submitted safety report to nearby community members (3km radius)
 * via the server-side `broadcast_community_report` RPC.
 * Redacts reporter identity (`sender_id` NULL if anonymous, first name otherwise),
 * coarsens coordinates (~110m), rate-limits fan-out, and excludes emergency contacts.
 */
export async function broadcastCommunityReport(params: {
  reportId: string;
  latitude?: number | null;
  longitude?: number | null;
}): Promise<number> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) return 0;

    // Report coordinates are stored directly on the report row; the RPC matches
    // nearby community recipients via 3km Haversine distance and falls back to
    // profiles.last_lga_code automatically when coordinates are absent.
    const { data, error } = await supabase.rpc('broadcast_community_report', {
      p_report_id: params.reportId,
      p_lga_code: null,
    });

    if (error) {
      console.warn('[broadcastCommunityReport] RPC error:', error.message);
      return 0;
    }
    return typeof data === 'number' ? data : 0;
  } catch (err) {
    console.warn('[broadcastCommunityReport] error:', err);
    return 0;
  }
}

/**
 * Sends a cancellation / all-clear notification to emergency contacts and any
 * community recipients who received the original SOS alert.
 */
export async function notifySosCancelled(params: {
  alertId: string;
  hadCommunityBroadcast?: boolean;
}): Promise<void> {
  try {
    const { error } = await supabase.rpc('broadcast_sos_cancelled', {
      p_alert_id: params.alertId,
    });
    if (error) {
      console.warn('[notifySosCancelled] RPC failed:', error.message);
    }
  } catch (err) {
    console.warn('[notifySosCancelled] error:', err);
  }
}


// Fans out to all accepted emergency contacts via the notifications table.
// Push is dispatched automatically by the send-push Edge Function webhook.
export async function notifyCheckInMissed(params: {
  destination: string;
  latitude?: number | null;
  longitude?: number | null;
}): Promise<boolean> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) return false;

    const senderName = await fetchSenderName(user.id);
    const contactIds = await getAcceptedContactIds(user.id);
    if (contactIds.length === 0) {
      console.warn('notifyCheckInMissed: no contacts to notify');
      return true;
    }

    const title = `⚠️ Missed Check-In: ${senderName}`;
    const body = `${senderName} was supposed to check in after heading to ${params.destination} but has not responded. Please check on them.`;

    const rows = contactIds.map(contactId => ({
      recipient_id: contactId,
      sender_id: user.id,
      sender_name: senderName,
      type: 'check_in_missed' as NotifyType,
      title,
      body,
      latitude: params.latitude ?? null,
      longitude: params.longitude ?? null,
    }));

    const { error: insertError } = await supabase.from('notifications').insert(rows);
    if (insertError) {
      console.warn('notifyCheckInMissed: failed to insert notifications', insertError.message);
      return false;
    }
    if (__DEV__) console.log('[SafeCheckIn] Contact notifications sent for missed check-in.');
    return true;
    // Push is dispatched by the send-push Edge Function via Database Webhook.
  } catch (err) {
    console.warn('notifyCheckInMissed error:', err);
    return false;
  }
}

// Sends a one-time critically-low-battery heads-up to all accepted emergency contacts
// during an active Safe Check-In. Push is dispatched via the send-push webhook.
export async function notifyLowBatteryCheckIn(params: {
  destination: string;
  batteryPercent: number;
  latitude?: number | null;
  longitude?: number | null;
}): Promise<boolean> {
  try {
    const ctx = await resolveNotificationContext();
    if (!ctx || ctx.contactIds.length === 0) return false;
    const { userId, senderName, contactIds } = ctx;

    const pct = Math.max(1, Math.min(100, Math.round(params.batteryPercent)));
    const title = `🔋 ${senderName}'s battery is at ${pct}%`;
    const body = `Phone battery is critically low during a Safe Check-In to ${params.destination}. Tap to view last known location.`;

    const rows = contactIds.map(contactId => ({
      recipient_id: contactId,
      sender_id: userId,
      sender_name: senderName,
      type: 'report' as NotifyType,
      title,
      body,
      latitude: params.latitude ?? null,
      longitude: params.longitude ?? null,
    }));

    const { error: insertError } = await supabase.from('notifications').insert(rows);
    if (insertError) {
      console.warn('notifyLowBatteryCheckIn: failed to insert notifications', insertError.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('notifyLowBatteryCheckIn error:', err);
    return false;
  }
}


// Inserts a self-notification for the user at T-5 so they see a reminder on
// the Notifications screen even in Expo Go (where local push doesn't fire).
export async function notifyCheckInReminder(destination: string): Promise<void> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) return;
    const name = await fetchSenderName(user.id);
    await supabase.from('notifications').insert({
      recipient_id: user.id,
      sender_id: user.id,
      sender_name: name,
      type: 'check_in_reminder',
      title: '⏰ Check-In Reminder',
      body: `You have 5 minutes left to confirm you're safe at ${destination}. Tap to check in now.`,
    });
  } catch (err) {
    console.warn('notifyCheckInReminder error:', err);
  }
}

// Inserts a self-notification at the exact deadline (T+0) so the user gets
// an urgent alert on their Notifications screen in Expo Go.
export async function notifyCheckInDeadline(destination: string): Promise<void> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) return;
    const name = await fetchSenderName(user.id);
    await supabase.from('notifications').insert({
      recipient_id: user.id,
      sender_id: user.id,
      sender_name: name,
      type: 'check_in_deadline',
      title: '🚨 Check-In Deadline Reached',
      body: `Your safe check-in for ${destination} has expired. Confirm you're safe now, or your contacts will be alerted in 5 minutes.`,
    });
  } catch (err) {
    console.warn('notifyCheckInDeadline error:', err);
  }
}

// Fired when a user adds another Safen user as an emergency contact.
// This is a direct 1:1 notification (not a fan-out), so it's kept
// separate from notifyEmergencyContacts above.
export async function notifyContactAdded(recipientId: string, adderName: string): Promise<void> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) return;

    const { error } = await supabase.from('notifications').insert({
      recipient_id: recipientId,
      sender_id: user.id,
      sender_name: adderName,
      type: 'contact_added',
      title: `${adderName} added you`,
      body: `${adderName} added you as an emergency contact on Safen. You'll be notified if they ever trigger an alert or file a report.`,
    });

    if (error) console.warn('notifyContactAdded failed:', error.message);
  } catch (err) {
    console.warn('notifyContactAdded error:', err);
  }
}

export async function sendContactRequest(recipientId: string, adderName: string, contactId: string): Promise<void> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) return;

    const { error } = await supabase.from('notifications').insert({
      recipient_id: recipientId,
      sender_id: user.id,
      sender_name: adderName,
      type: 'contact_added',
      title: 'Contact Request',
      body: `${adderName} wants to add you as an emergency contact.`
    });

    if (error) console.warn('sendContactRequest failed:', error.message);
  } catch (err) {
    console.warn('sendContactRequest error:', err);
  }
}

export async function notifyContactRequestResult(recipientId: string, myName: string, action: 'accepted' | 'rejected'): Promise<void> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) return;

    const title = action === 'accepted' ? 'Request Accepted' : 'Request Declined';
    const body = action === 'accepted' 
      ? `${myName} accepted your emergency contact request.` 
      : `${myName} declined your emergency contact request.`;

    const { error } = await supabase.from('notifications').insert({
      recipient_id: recipientId,
      sender_id: user.id,
      sender_name: myName,
      type: 'contact_added',
      title,
      body,
    });

    if (error) console.warn('notifyContactRequestResult failed:', error.message);
  } catch (err) {
    console.warn('notifyContactRequestResult error:', err);
  }
}

export async function sendPing(recipientId: string): Promise<boolean> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) return false;

    const senderName = await fetchSenderName(user.id);

    const { error } = await supabase.from('notifications').insert({
      recipient_id: recipientId,
      sender_id: user.id,
      sender_name: senderName,
      type: 'ping',
      title: 'Check-in Ping',
      body: `${senderName} sent you a check-in ping to make sure you're safe.`
    });

    if (error) {
      console.warn('sendPing failed:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('sendPing error:', err);
    return false;
  }
}

export async function sendPingAck(recipientId: string): Promise<boolean> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) return false;

    const myName = await fetchSenderName(user.id);

    const { error } = await supabase.from('notifications').insert({
      recipient_id: recipientId,
      sender_id: user.id,
      sender_name: myName,
      type: 'ping_ack',
      title: 'Ping Acknowledged',
      body: `${myName} acknowledged your check-in ping and is safe.`
    });

    if (error) {
      console.warn('sendPingAck failed:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('sendPingAck error:', err);
    return false;
  }
}



// ─── SOS Acknowledgement ──────────────────────────────────────────────────────
// Called when an emergency contact taps a response button on an SOS notification.
// 1. Upserts a row into alert_acknowledgements (idempotent).
// 2. Sends a return notification to the SOS sender.

export type SosAckResponse = 'on_my_way' | 'calling_you' | 'alerting_authorities' | 'cant_help';

const ACK_LABEL: Record<SosAckResponse, { emoji: string; label: string; body: (name: string) => string }> = {
  on_my_way:             { emoji: '🚗', label: 'On My Way',             body: (n) => `${n} is on their way to help you.` },
  calling_you:           { emoji: '📞', label: 'Calling You',           body: (n) => `${n} is calling you right now.` },
  alerting_authorities:  { emoji: '🚨', label: 'Alerting Authorities',  body: (n) => `${n} is contacting emergency services on your behalf.` },
  cant_help:             { emoji: '❌', label: "Can't Help",            body: (n) => `${n} has seen your alert but is unable to respond right now.` },
};

export async function sendSosAcknowledgement(params: {
  alertId: string;
  alertOwnerId: string; // the user_id who triggered the SOS
  response: SosAckResponse;
}): Promise<boolean> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) return false;

    // ── Run all guards in parallel to minimise round-trip latency ────────────
    // 1. Relationship guard — only an accepted contact of the SOS owner can ack.
    // 2. Alert status — must still be 'active' (prevent post-cancel responses).
    // 3. Profile — responder's display name for the return notification.
    const [
      { data: contactRow, error: guardError },
      { data: alertRow,   error: alertErr   },
      { data: profile                        },
    ] = await Promise.all([
      supabase
        .from('emergency_contacts')
        .select('id')
        .eq('user_id', params.alertOwnerId)
        .eq('contact_user_id', user.id)
        .eq('status', 'accepted')
        .maybeSingle(),
      supabase
        .from('alerts')
        .select('status')
        .eq('id', params.alertId)
        .maybeSingle(),
      supabase
        .from('profiles')
        .select('full_name')
        .eq('id', user.id)
        .maybeSingle(),
    ]);

    if (guardError) {
      console.warn('[SosAck] relationship guard query failed:', guardError.message);
      return false;
    }
    if (!contactRow) {
      console.warn('[SosAck] rejected: responder is not an accepted contact of the SOS owner.');
      return false;
    }

    if (alertErr) {
      console.warn('[SosAck] alert status check failed:', alertErr.message);
      return false;
    }
    if (!alertRow || alertRow.status !== 'active') {
      console.warn('[SosAck] rejected: alert is no longer active (status:', alertRow?.status ?? 'not found', ')');
      return false;
    }
    // ─────────────────────────────────────────────────────────────────────────

    const myName = profile?.full_name?.trim() || 'Your contact';
    const meta = ACK_LABEL[params.response];


    // 1. Upsert acknowledgement row (idempotent — contact can change response)
    const { error: upsertError } = await supabase
      .from('alert_acknowledgements')
      .upsert(
        { alert_id: params.alertId, contact_id: user.id, response: params.response },
        { onConflict: 'alert_id,contact_id' }
      );

    if (upsertError) {
      console.warn('[SosAck] upsert failed:', upsertError.message);
      return false;
    }

    // 2. Send return notification to the SOS owner
    const { error: notifyError } = await supabase.from('notifications').insert({
      recipient_id: params.alertOwnerId,
      sender_id: user.id,
      sender_name: myName,
      type: 'sos_ack' as NotifyType, 
      title: `${meta.emoji} ${myName} — ${meta.label}`,
      body: meta.body(myName),
      alert_id: params.alertId,
    });

    if (notifyError) {
      console.warn('[SosAck] notify failed:', notifyError.message);
    }

    // 3. Insert into Live SOS Feed (sos_events) so it appears in the timeline
    const { error: eventError } = await supabase.from('sos_events').insert({
      alert_id: params.alertId,
      event_type: 'contact_ack',
      message: `${myName}: ${meta.label}`,
      actor_id: user.id
    });

    if (eventError) {
      console.warn('[SosAck] feed insert failed:', eventError.message);
    }

    return true;
  } catch (err) {
    console.warn('[SosAck] error:', err);
    return false;
  }
}
