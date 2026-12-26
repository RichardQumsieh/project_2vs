import React, { createContext, useContext } from "react";
import type { AlbumChatPayload } from "../../frontend/lib/chat-payload";
import type { MediaGalleryItem } from "./media-viewer-model";

export type ChatMediaContextValue = {
  openViewer: (messageId: string, mediaId: string) => void;
  openAlbum: (messageId: string, payload: AlbumChatPayload, fromMe: boolean) => void;
  replyToMedia: (item: MediaGalleryItem, text: string) => Promise<void>;
  forwardMedia: (item: MediaGalleryItem) => void;
  isStarred: (messageId: string) => boolean;
  toggleStar: (messageId: string) => void;
  deleteMessage: (messageId: string) => void;
  sendGeneratedPhoto: (dataUrl: string, caption?: string) => Promise<void>;
  /**
   * Tapping a reply quote: scroll to the quoted message (by its id or logical id) and highlight it.
   * Returns false when that message is not loaded, so the quote can show its full text instead.
   */
  showQuotedMessage?: (messageId: string) => boolean;
};

export const ChatMediaContext = createContext<ChatMediaContextValue | null>(null);

export function useChatMedia(): ChatMediaContextValue | null {
  return useContext(ChatMediaContext);
}
