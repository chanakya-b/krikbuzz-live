import { z } from 'zod';
import type { BallFacts, MatchState } from './engine';
import { BUCKETS, type Bucket } from './predictions';

export const signupSchema = z.object({
  name: z.string().trim().min(2, 'Enter at least 2 characters').max(40, 'Use 40 characters or fewer'),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address')),
  // bcrypt ignores everything past 72 bytes.
  password: z.string().min(8, 'Use at least 8 characters')
    .refine((p) => new TextEncoder().encode(p).length <= 72, 'Use 72 bytes or fewer'),
});
export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address')),
  password: z.string().min(1, 'Enter your password').max(200),
});
export const predictionSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(20),
  bucket: z.enum(BUCKETS),
});
export const CHAT_MAX = 280;
export const chatSchema = z.object({
  text: z.string().trim().min(1, 'Write a message first').max(CHAT_MAX, `Use ${CHAT_MAX} characters or fewer`),
});
export const askSchema = z.object({
  question: z.string().trim().min(2, 'Ask a question first').max(300, 'Use 300 characters or fewer'),
});
const OUTCOMES = ['dot', '1', '2', '3', '4', '6', 'wicket', 'wide', 'no_ball'] as const;
export const simulateSchema = z.object({
  action: z.enum(['start', 'stop', 'ball', 'reset']).default('ball'),
  count: z.number().int().min(1).max(36).default(1),
  outcome: z.enum(OUTCOMES).optional(),
});
export type SimulateInput = z.infer<typeof simulateSchema>;

export interface UserDto { id: string; name: string; email: string; role: 'fan' | 'admin' }
export interface AuthResponse { token: string; user: UserDto }

export type TextSource = 'ai' | 'fallback';
export interface CommentaryDto { text: string; source: TextSource }
export interface BallDto extends BallFacts {
  id: string;
  matchId: string;
  seq: number;
  timestamp: string;
  commentary: CommentaryDto | null;
}
export interface TeamDto { name: string; short: string }
export interface MatchDto {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  teams: { A: TeamDto; B: TeamDto };
  status: 'scheduled' | 'live' | 'completed';
  format: string;
  venue: string;
  currentInnings: number;
  cycle: number;
  cycleStartSeq: number;
  lastSeq: number;
  simulator: 'running' | 'stopped';
  score: {
    battingTeam: string;
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
    target: number | null;
    requiredRunRate: number | null;
  };
  state: MatchState;
}
export interface PredictionDto {
  id: string;
  cycle: number;
  innings: number;
  over: number;
  bucket: Bucket;
  status: 'pending' | 'settled' | 'void';
  points: number | null;
  actualRuns: number | null;
}
export interface LeaderboardRow {
  rank: number;
  userId: string;
  name: string;
  points: number;
  correct: number;
  settled: number;
  recent: number[];
}
export interface ChatDto { id: string; userId: string; name: string; text: string; createdAt: string }
export interface SummaryDto {
  cycle: number;
  innings: number;
  overview: string;
  highlights: string[];
  source: TextSource;
}
export interface AskResponse { answer: string; source: TextSource }
export interface ApiErrorBody { error: { code: string; message: string; fields?: Record<string, string> } }

export type ServerEvent =
  | { type: 'hello'; matchId: string; since: number; lastSeq: number }
  | { type: 'ball'; seq: number; matchId: string; ball: BallDto; match?: MatchDto }
  | { type: 'replay_complete'; lastSeq: number; count: number }
  | { type: 'match'; match: MatchDto }
  | { type: 'commentary'; matchId: string; ballSeq: number; commentary: CommentaryDto }
  | { type: 'chat'; matchId: string; message: ChatDto }
  | { type: 'over_complete'; matchId: string; cycle: number; innings: number; over: number; runs: number; bucket: Bucket }
  | { type: 'summary'; matchId: string; summary: SummaryDto }
  | { type: 'pong' };
