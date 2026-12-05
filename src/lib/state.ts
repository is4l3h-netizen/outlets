/**
 * The four independent state machines from the plan (order, payment attempt,
 * fulfillment, campaign). Every transition is validated against these tables
 * and recorded in state_transition with its reason and source.
 */
import type { Tx } from "@/db/client";
import { stateTransition } from "@/db/schema";

export const MACHINES = {
  order: {
    pending_payment: ["paid", "expired", "cancelled"],
    awaiting_cod: ["paid", "cancelled"], // cash collected on delivery, or cancelled / refused at the door
    expired: ["paid"], // a late capture on an expired order whose stock could be re-committed
    paid: ["partially_refunded", "refunded"],
    partially_refunded: ["partially_refunded", "refunded"],
    cancelled: [],
    refunded: [],
  },
  payment_attempt: {
    initiated: ["authorized", "captured", "failed", "unknown"],
    authorized: ["captured", "failed"],
    unknown: ["captured", "failed"],
    captured: ["disputed"],
    failed: [],
    disputed: [],
  },
  fulfillment: {
    unfulfilled: ["label_created", "digital_delivered", "ready_for_pickup", "not_required"],
    label_created: ["in_transit"],
    in_transit: ["delivered", "returned"],
    delivered: [],
    returned: [],
    digital_delivered: [],
    ready_for_pickup: ["delivered"],
    not_required: [],
  },
  campaign: {
    sandbox_only: ["pending_review"],
    pending_review: ["live", "sandbox_only"],
    live: ["suspended", "closed"],
    suspended: ["live", "closed"],
    closed: ["reported"],
    reported: [],
  },
} as const satisfies Record<string, Record<string, readonly string[]>>;

export type Machine = keyof typeof MACHINES;

export function canTransition(machine: Machine, from: string, to: string): boolean {
  const table = MACHINES[machine] as Record<string, readonly string[]>;
  return (table[from] ?? []).includes(to);
}

export class InvalidTransition extends Error {
  constructor(machine: string, from: string, to: string) {
    super(`invalid ${machine} transition ${from} → ${to}`);
  }
}

export async function recordTransition(
  tx: Tx,
  args: { storeId: string; machine: Machine; entityId: string; from: string | null; to: string; reason: string; source: string },
) {
  if (args.from !== null && !canTransition(args.machine, args.from, args.to)) {
    throw new InvalidTransition(args.machine, args.from, args.to);
  }
  await tx.insert(stateTransition).values({
    storeId: args.storeId,
    machine: args.machine,
    entityId: args.entityId,
    fromState: args.from,
    toState: args.to,
    reason: args.reason,
    source: args.source,
  });
}
