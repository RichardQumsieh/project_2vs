/** Types for the Help & support API. */
export type SupportMessageView = {
  id: string;
  authorRole: "user" | "admin";
  body: string;
  hasScreenshot: boolean;
  createdAt: string;
};

export type SupportTicketSummary = {
  id: string;
  reference: string;
  type: string;
  category: string;
  status: "open" | "awaiting_user" | "resolved";
  language: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  unread: boolean;
  preview?: string;
};

export type SupportTicketDetail = SupportTicketSummary & { messages: SupportMessageView[] };
