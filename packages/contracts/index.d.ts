export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}
export interface User {
  id: string;
  username: string;
  role: 'user' | 'admin';
}
export interface Session { user: User | null }
export interface NamedItem { id: number; name: string }
export interface Filters { genres: NamedItem[]; platforms: NamedItem[] }
export interface Game {
  steamAppid: number;
  name: string;
  isReleased: boolean;
  releaseDate: string | null;
  isFree: boolean;
  sourceInitialPriceUsd: string;
  totalReviews: number;
  positivePercentage: string;
}
export interface GameDetail extends Game {
  achievementCount: number;
  metacriticScore: number;
  positiveReviews: number;
  negativeReviews: number;
  reviewScoreDescription: string;
  developers: string[];
  publishers: string[];
  genres: string[];
  categories: string[];
  platforms: string[];
  additionalContent: string[];
}
export interface Author { id: string; username: string }
export interface ThreadSummary {
  id: string;
  steamAppid: number;
  title: string;
  author: Author;
  createdAt: string;
  updatedAt: string;
  replyCount: number;
}
export interface Thread extends ThreadSummary { body: string; gameName: string }
export interface Reply {
  id: string;
  threadId: string;
  body: string;
  author: Author;
  createdAt: string;
  updatedAt: string;
}
export interface ThreadInput { title: string; body: string }
export interface ReplyInput { body: string }
export interface Credentials { username: string; password: string }
export interface ApiError { statusCode: number; message: string | string[]; error?: string }
