export * from './library';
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
export interface GenreOption extends NamedItem { ids: number[] }
export interface Filters { genres: GenreOption[]; platforms: NamedItem[] }
export interface Game {
  steamAppid: number;
  name: string | null;
  isReleased: boolean | null;
  releaseDate: string | null;
  isFree: boolean | null;
  sourcePrice: string | null;
  sourcePriceCurrency: string | null;
  priceStatus: 'free' | 'paid' | 'unavailable' | null;
  totalReviews: number;
  positivePercentage: string | null;
}
export interface SourceReview { text: string | null; sourceFile: string }
export interface GameDetail extends Game {
  sourceReview: SourceReview | null;
  achievementCount: number | null;
  metacriticScore: number | null;
  dlcCount: number | null;
  steamStoreAvailable: boolean | null;
  positiveReviews: number;
  negativeReviews: number;
  reviewScoreDescription: string | null;
  developers: string[];
  publishers: string[];
  genres: string[];
  categories: string[];
  platforms: string[];
  tags: { name: string; votes: number | null }[];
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
export interface Thread extends ThreadSummary { body: string; gameName: string | null }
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
export interface SeckillStatus {
  campaignId: string;
  steamAppid: number;
  gameName: string | null;
  capacity: number;
  remaining: number;
  claimed: boolean;
  claimedCode: string | null;
  orderId: string | null;
}
export interface SeckillClaimResult {
  status: 'claimed' | 'already_claimed' | 'sold_out';
  code: string | null;
  orderId: string | null;
}
