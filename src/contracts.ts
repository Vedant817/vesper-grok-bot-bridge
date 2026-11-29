import type { Permission } from './safety.js';
/** Validation failed before any instruction could be submitted to a native worker. */
export class InstructionNotSubmittedError extends Error {}
/** A previously pending native request was withdrawn or already answered. */
export class PendingRequestResolvedError extends Error {
  constructor(readonly requestId: string) {
    super('Unknown or already answered request: pending request resolved');
    this.name = 'PendingRequestResolvedError';
  }
}
/** Result of an owner verifier command; output is already redacted by the caller. */
export interface Verification { passed: boolean; output: string }
/** Terminal outcome of one bounded legacy supervisor run. */
export interface RunResult { state: 'completed' | 'stopped' | 'failed'; reason: string; turns: number }
export type ToolCallStatus = 'pending' | 'in_progress' | 'paused' | 'completed' | 'failed' | 'cancelled';
export interface ToolCallEvent {
  type: 'tool_call';
  id: string;
  name: string;
  kind?: string;
  status: ToolCallStatus;
  /** Bounded, redacted summary; never a raw round-trip payload. */
  args?: string;
  /** Bounded, redacted summary; never a raw round-trip payload. */
  result?: string;
  locations?: { path: string; line?: number }[];
}
export interface PlanEvent {
  type: 'plan';
  entries: { content: string; status?: string; priority?: string }[];
}
export interface UsageEvent {
  type: 'usage';
  contextUsed?: number;
  contextSize?: number;
  inputTokens?: number;
  outputTokens?: number;
  cost?: { amount: number; currency: string };
}
export interface NoticeEvent {
  type: 'notice';
  severity: 'info' | 'warning' | 'error';
  title: string;
  description?: string;
}
export interface CommandsEvent {
  type: 'commands';
  commands: { name: string; description?: string }[];
}
export interface ModeEvent {
  type: 'mode';
  currentModeId: string;
}
export type WorkerEvent =
  | { type: 'output'; text: string }
  | { type: 'question'; id: string; question: string; options?: string[]; allowCustomAnswer?: boolean }
  | { type: 'permission'; id: string; request: Permission }
  | ToolCallEvent
  | PlanEvent
  | UsageEvent
  | NoticeEvent
  | CommandsEvent
  | ModeEvent
  | { type: 'pendingResolved'; id: string }
  | { type: 'completed'; summary: string }
  | { type: 'failed'; error: string };
export interface Worker {
  readonly nativeSessionId?: string;
  start(cwd: string, task: string): Promise<void>;
  next(signal: AbortSignal): Promise<WorkerEvent>;
  respond(id: string, response: { allow: boolean; answer?: string }): Promise<void>;
  steer(message: string): Promise<void>;
  cancel(): Promise<void>;
  close(): Promise<void>;
}
export interface Reasoner {
  answer(question: string, context: string, options?: string[], signal?: AbortSignal): Promise<string>;
  evaluate(goal: string, evidence: string, signal?: AbortSignal): Promise<{ accept: boolean; feedback: string }>;
}
