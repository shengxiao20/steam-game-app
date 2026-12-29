import type { Game, Page } from './index';

export type LibraryStatus = 'owned' | 'wishlist' | 'ignored';
export type Progress = 'backlog' | 'playing' | 'completed' | 'paused' | 'dropped';
export interface LibraryInput {
  version: string;
  status?: LibraryStatus;
  progress?: Progress;
  favorite?: boolean;
  note?: string;
  rating?: number | null;
}
export interface LibraryRecord {
  steamAppid: number;
  status: LibraryStatus | null;
  progress: Progress | null;
  favorite: boolean;
  note: string;
  rating: number | null;
  version: string;
  completedAt: string | null;
  lastViewedAt: string | null;
  viewCount: number | null;
}
export interface LibraryStats { owned: number; playing: number; completed: number; wishlist: number; favorite: number }
export interface LibraryPage extends Page<Game & LibraryRecord> { stats: LibraryStats }
export interface Recommendation extends Game { score: number; reasons: string[] }
export interface Suggestions { items: Recommendation[]; preferences: string[]; personalized: boolean }
