// Shared Expo push gateway helpers (used by send-push and notify-news).

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_BATCH_SIZE = 100;

export interface ExpoTicket {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: { error?: string };
}

export async function sendInBatches(
  messages: Record<string, unknown>[],
  fetchImpl: typeof fetch = fetch,
): Promise<ExpoTicket[]> {
  const tickets: ExpoTicket[] = [];
  for (let i = 0; i < messages.length; i += EXPO_BATCH_SIZE) {
    const batch = messages.slice(i, i + EXPO_BATCH_SIZE);
    const res = await fetchImpl(EXPO_PUSH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify(batch),
    });
    if (!res.ok) {
      console.error("[expoPush] Expo rejected batch:", await res.text());
      tickets.push(...batch.map(() => ({ status: "error" as const })));
      continue;
    }
    const json = await res.json() as { data: ExpoTicket[] };
    tickets.push(...(json.data ?? []));
  }
  return tickets;
}

/** Recipient ids (index-aligned with tickets) whose token Expo reports as dead. */
export function deadTokenRecipients(recipientIds: string[], tickets: ExpoTicket[]): string[] {
  const deadIds: string[] = [];
  tickets.forEach((ticket, i) => {
    if (ticket.status === "error" && ticket.details?.error === "DeviceNotRegistered") {
      deadIds.push(recipientIds[i]);
    }
  });
  return deadIds;
}
