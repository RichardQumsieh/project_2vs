import { request } from "./api";

export type MusicSource = "youtube" | "sophia" | "device";
export type MusicSurface = "studio" | "chat_card" | "listen_together";
export type MusicProfileVisibility = "everyone" | "contacts" | "only_me";
export type MusicProfileRange = "4w" | "all";

export type PlayUploadEvent = {
  clientEventId: string;
  source: MusicSource;
  surface: MusicSurface;
  trackKey?: string;
  videoId?: string | null;
  sharedTrackId?: string | null;
  title: string;
  artist: string;
  artworkUrl?: string | null;
  genre?: string | null;
  mood?: string | null;
  durationMs?: number | null;
  playedMs: number;
  playedAt: string;
};

export type PinnedSong = {
  trackKey: string | null;
  source: string;
  videoId: string | null;
  sharedTrackId: string | null;
  title: string;
  artist: string;
  artworkUrl: string | null;
  note: string | null;
  pinnedWeekStart: string | null;
};

export type MusicProfileSettings = {
  historyPaused: boolean;
  profileVisibility: MusicProfileVisibility;
  shareNowPlaying: boolean;
  pinnedSong: PinnedSong | null;
};

export type LiveNowPlaying = {
  title: string;
  artist: string;
  source: string;
  videoId: string | null;
  artworkUrl: string | null;
  updatedAt: string;
};

export type TopSongSummary = {
  trackKey: string;
  source: string;
  videoId: string | null;
  sharedTrackId: string | null;
  title: string;
  artist: string;
  artworkUrl: string | null;
  playCount: number;
  totalPlayedMs: number;
};

export type TopArtistSummary = {
  artist: string;
  playCount: number;
  totalPlayedMs: number;
  topTrackTitle: string;
  artworkUrl: string | null;
};

export type TasteItem = {
  label: string;
  percent: number;
  count: number;
};

export type TasteSummary = {
  genres: TasteItem[];
  moods: TasteItem[];
  topVibe: string | null;
};

export type ListeningStreak = {
  currentDays: number;
  longestDays: number;
  activeDays: number;
};

export type RecentShareItem = {
  trackId: string;
  title: string;
  artist: string;
  genre: string | null;
  durationMs: number | null;
  sharedAt: string;
};

export type VisibleMusicProfile = {
  visible: true;
  range: MusicProfileRange;
  settings?: MusicProfileSettings;
  visibility?: MusicProfileVisibility;
  nowPlaying: LiveNowPlaying | null;
  pinnedSong: PinnedSong | null;
  stats: {
    totalPlays: number;
    totalMinutes: number;
    uniqueTracks: number;
  };
  streak: ListeningStreak;
  topSongs: TopSongSummary[];
  topArtists: TopArtistSummary[];
  taste: TasteSummary;
  recentShares: RecentShareItem[];
  recaps: {
    weeklyAvailable: boolean;
    yearlyAvailable: boolean;
    yearlyYear: number;
  };
};

export type HiddenMusicProfile = {
  visible: false;
  reason: "private" | "contacts_only";
  visibility: MusicProfileVisibility;
};

export type MusicProfileResponse = VisibleMusicProfile | HiddenMusicProfile;

export type SharedFriendSummary = {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  shareCount: number;
};

export type WeeklyRecap = {
  kind: "weekly";
  weekKey: string;
  periodStart: string;
  periodEnd: string;
  totalPlays: number;
  totalMinutes: number;
  uniqueTracks: number;
  topSongs: TopSongSummary[];
  topArtists: TopArtistSummary[];
  streak: ListeningStreak;
  taste: TasteSummary;
  mostSharedFriend: SharedFriendSummary | null;
  totalShares: number;
  peakDay: string | null;
};

export type QuarterlyTastePoint = {
  quarter: "Q1" | "Q2" | "Q3" | "Q4";
  topGenre: string | null;
  topMood: string | null;
  minutes: number;
  plays: number;
};

export type YearlyRecap =
  | {
      kind: "yearly";
      year: number;
      available: false;
      unlocksAt: string;
    }
  | {
      kind: "yearly";
      year: number;
      available: true;
      totalPlays: number;
      totalMinutes: number;
      uniqueTracks: number;
      topSongs: TopSongSummary[];
      topArtists: TopArtistSummary[];
      streak: ListeningStreak;
      taste: TasteSummary;
      mostSharedFriend: SharedFriendSummary | null;
      totalShares: number;
      firstSongOfYear: {
        title: string;
        artist: string;
        source: string;
        artworkUrl: string | null;
        playedAt: string;
      } | null;
      tasteEvolution: QuarterlyTastePoint[];
    };

export const musicProfileApi = {
  uploadPlays: (plays: PlayUploadEvent[]) =>
    request<{ accepted: number; skipped: number; paused: boolean }>("/music/plays", {
      method: "POST",
      body: JSON.stringify({ plays }),
    }),

  updateNowPlaying: (input: {
    playing: boolean;
    source?: MusicSource;
    videoId?: string | null;
    title?: string;
    artist?: string;
    artworkUrl?: string | null;
  }) =>
    request<{ live: boolean }>("/music/now-playing", {
      method: "PUT",
      body: JSON.stringify(input),
    }),

  getSettings: () => request<{ settings: MusicProfileSettings }>("/music/profile/settings"),

  updateSettings: (patch: {
    historyPaused?: boolean;
    profileVisibility?: MusicProfileVisibility;
    shareNowPlaying?: boolean;
  }) =>
    request<{ settings: MusicProfileSettings }>("/music/profile/settings", {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  pinSong: (
    song: {
      trackKey?: string;
      source: MusicSource;
      videoId?: string | null;
      sharedTrackId?: string | null;
      title: string;
      artist: string;
      artworkUrl?: string | null;
      note?: string | null;
    } | null,
  ) =>
    request<{ settings: MusicProfileSettings }>("/music/profile/pin", {
      method: "PUT",
      body: JSON.stringify(song === null ? { clear: true } : song),
    }),

  clearHistory: () =>
    request<{ cleared: number }>("/music/plays", {
      method: "DELETE",
    }),

  me: (range: MusicProfileRange = "4w") =>
    request<VisibleMusicProfile>("/music/profile/me?range=" + encodeURIComponent(range)),

  user: (userId: string, range: MusicProfileRange = "4w") =>
    request<MusicProfileResponse>(
      "/users/" + encodeURIComponent(userId) + "/music-profile?range=" + encodeURIComponent(range),
    ),

  weeklyRecap: (week?: string) =>
    request<{ recap: WeeklyRecap }>(
      "/music/recap/weekly" + (week ? "?week=" + encodeURIComponent(week) : ""),
    ),

  yearlyRecap: (year?: number) =>
    request<{ recap: YearlyRecap }>(
      "/music/recap/yearly" + (year ? "?year=" + encodeURIComponent(String(year)) : ""),
    ),
};
