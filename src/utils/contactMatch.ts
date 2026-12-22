import type { Contact } from '../components/ContactDetailsModal';

/**
 * Finds the one person a trip can be shared with, from a name Mike suggested.
 * Only accepted contacts who are on Safen count, because only they can see a
 * shared trip. The saved name must contain the text (case and surrounding
 * spaces ignored); the relationship is never used, since "sister" and
 * "Sibling" could pick the wrong person. Anything but exactly one match is
 * null, so the user chooses for themselves.
 */
export function matchShareContact(contacts: Contact[], name: string | null): Contact | null {
  const wanted = typeof name === 'string' ? name.trim().toLowerCase() : '';
  if (!wanted) return null;
  const matches = contacts.filter(
    (c) =>
      c.status === 'accepted' &&
      c.is_on_app &&
      !!c.contact_user_id &&
      c.name.toLowerCase().includes(wanted)
  );
  return matches.length === 1 ? matches[0] : null;
}
