import { request } from "./api";
import type { ChatPlaylist, ChatPlaylistItemInput } from "./chat-playlists-logic";

export * from "./chat-playlists-logic";

export const playlistsApi = {
  list: (conversationId: string) =>
    request<{ playlists: ChatPlaylist[] }>(
      `/conversations/${encodeURIComponent(conversationId)}/playlists`,
    ),

  create: (
    conversationId: string,
    body: {
      name: string;
      description?: string;
      sortByVotes?: boolean;
      initialItem?: ChatPlaylistItemInput;
    },
  ) =>
    request<{ playlist: ChatPlaylist }>(
      `/conversations/${encodeURIComponent(conversationId)}/playlists`,
      { method: "POST", body: JSON.stringify(body) },
    ),

  get: (playlistId: string) =>
    request<{ playlist: ChatPlaylist }>(`/playlists/${encodeURIComponent(playlistId)}`),

  update: (
    playlistId: string,
    body: { name?: string; description?: string | null; sortByVotes?: boolean },
  ) =>
    request<{ playlist: ChatPlaylist }>(`/playlists/${encodeURIComponent(playlistId)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  remove: (playlistId: string) =>
    request<{ deleted: true }>(`/playlists/${encodeURIComponent(playlistId)}`, {
      method: "DELETE",
    }),

  addItem: (playlistId: string, item: ChatPlaylistItemInput) =>
    request<{ itemId: string; playlist: ChatPlaylist }>(
      `/playlists/${encodeURIComponent(playlistId)}/items`,
      { method: "POST", body: JSON.stringify(item) },
    ),

  removeItem: (playlistId: string, itemId: string) =>
    request<{ playlist: ChatPlaylist }>(
      `/playlists/${encodeURIComponent(playlistId)}/items/${encodeURIComponent(itemId)}`,
      { method: "DELETE" },
    ),

  reorder: (playlistId: string, itemIds: string[]) =>
    request<{ playlist: ChatPlaylist }>(
      `/playlists/${encodeURIComponent(playlistId)}/reorder`,
      { method: "PUT", body: JSON.stringify({ itemIds }) },
    ),

  toggleVote: (playlistId: string, itemId: string) =>
    request<{ voted: boolean; playlist: ChatPlaylist }>(
      `/playlists/${encodeURIComponent(playlistId)}/items/${encodeURIComponent(itemId)}/vote`,
      { method: "POST", body: JSON.stringify({}) },
    ),
};
