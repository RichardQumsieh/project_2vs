export type RequestStatus = "accepted" | "pending" | "declined";

export function canListConversation(input: {
  initiatedByUserId: string | null;
  hasMessages: boolean;
  userId: string;
  type?: "DIRECT" | "GROUP";
  requestStatus?: RequestStatus | string | null;
}) {
  if (input.type === "GROUP") return true;
  if (input.requestStatus === "declined") return false;
  if (input.requestStatus === "pending") {
    // Pending incoming requests live in the Requests list, not the main inbox.
    // The initiator sees their outgoing request in their own list.
    return input.initiatedByUserId === input.userId;
  }
  return input.hasMessages || input.initiatedByUserId === input.userId;
}

export function isIncomingMessageRequest(input: {
  type?: "DIRECT" | "GROUP";
  requestStatus?: RequestStatus | string | null;
  initiatedByUserId: string | null;
  hasMessages: boolean;
  userId: string;
}) {
  if (input.type === "GROUP") return false;
  if (input.requestStatus !== "pending") return false;
  if (!input.initiatedByUserId || input.initiatedByUserId === input.userId) return false;
  return true;
}
