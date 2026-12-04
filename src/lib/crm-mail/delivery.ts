// Pure decision policy: a missing response is NOT proof that Gmail rejected a send.
export function replyRecipients(message: {
  from_address: string;
  reply_to_addresses?: string[];
  to_addresses: string[];
  cc_addresses: string[];
}, ownAddress: string, all: boolean) {
  const own = ownAddress.toLowerCase();
  const unique = (addresses: string[]) => [...new Set(addresses.map(a => a.toLowerCase()))].filter(a => a !== own);
  const outgoing = message.from_address.toLowerCase() === own;
  const target = outgoing ? message.to_addresses : message.reply_to_addresses?.length ? message.reply_to_addresses : [message.from_address];
  const to = unique([...target, ...(all ? message.to_addresses : [])]);
  return { to_addresses: to, cc_addresses: all ? unique(message.cc_addresses).filter(a => !to.includes(a)) : [] };
}
export function sendFailure(
  status: number | null,
  attempts: number,
): "scheduled" | "failed" | "uncertain" {
  if (status === 429) return attempts < 3 ? "scheduled" : "failed";
  if (status !== null && status >= 400 && status < 500) return "failed";
  return "uncertain";
}
export type MailIdentity = {
  account_id: string | null;
  vendor_id: string | null;
  opportunity_id: string | null;
  proposal_id: string | null;
};
export function uniqueThreadLink(rows: MailIdentity[]): MailIdentity | null {
  if (!rows.length) return null;
  const keys = rows.map((r) =>
    JSON.stringify([
      r.account_id,
      r.vendor_id,
      r.opportunity_id,
      r.proposal_id,
    ]),
  );
  return new Set(keys).size === 1 ? rows[0] : null;
}
