/**
 * The chat message model of the fork's chat view (docs/plans/chat-view.md; S2 8.2.9): the wire
 * model of agent-sesh-manager's `ChatMessage`, unchanged, so that its renderer ports line by line.
 * Imports nothing, as `session-id.ts` does, so that the page's type check can read it through
 * `protocol.ts`.
 *
 * `v` is the transcript version at which a message last changed: a tool result changes the tool
 * call written before it, and a command line can replace the text typed before it.
 */

const AGENT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** Whether `text` can name a subagent's transcript, `agent-<id>.jsonl`: no path separator in it. */
export function isAgentId(text: string): boolean {
  return AGENT_ID.test(text);
}

export interface ChatImage {
  /** The type the transcript row names; null when the row has no base64 bytes of a served type. */
  mime: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | null;
  /** The decoded size in bytes, null with `mime`. The bytes themselves are never sent. */
  size: number | null;
}

export interface CompactMetadata {
  trigger: 'manual' | 'auto';
  preTokens: number;
  postTokens?: number;
}

export interface QuestionOption {
  label: string;
  description?: string;
  preview?: string;
  [key: string]: unknown;
}

export interface Question {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options: QuestionOption[];
  [key: string]: unknown;
}

interface Base {
  id: string;
  v: number;
  ts: number | null;
}

export interface UserMessage extends Base {
  role: 'user';
  text: string;
  images?: ChatImage[];
}

export interface AgentMessage extends Base {
  role: 'agent';
  text: string;
  model?: string;
}

export type SystemKind = 'compact' | 'notice' | 'command' | 'output' | 'interrupted' | 'error';

export interface SystemMessage extends Base {
  role: 'system';
  kind: SystemKind;
  text: string;
  detail?: string;
  compact?: CompactMetadata;
}

export interface ThinkingMessage extends Base {
  role: 'thinking';
  text: string;
  more: number;
}

export interface ToolMessage extends Base {
  role: 'tool';
  name: string;
  summary: string;
  input: string;
  inputMore: number;
  result: string | null;
  resultMore?: number;
  isError?: boolean;
  questions?: Question[];
  agentId?: string;
}

export type ChatMessage =
  UserMessage | AgentMessage | SystemMessage | ThinkingMessage | ToolMessage;
