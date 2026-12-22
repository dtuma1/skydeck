/**
 * Claude Code's `PermissionRequest` hook (fork plan unit 4, S2 8.2.10): the body it sends, what a
 * page is shown of it, and the replies it takes. Pure. The fields are Claude Code 2.1.355's.
 */
import { isAgentId } from './chat-types.ts';
import { isSessionId } from './session-id.ts';

type Json = Record<string, unknown>;

/** The most characters of a tool's input a page gets. */
export const MAX_INPUT = 8000;
/** The most characters of each other field of a Bash input a page gets. */
export const MAX_FIELD = 2000;
const MAX_SUMMARY = 160;
const SUMMARY_KEYS = ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'description'];

export const DENY_MESSAGE = 'The user denied this tool call';

/** One option of a question as the page shows it. */
export interface PromptOption {
  label: string;
  description: string | null;
}

/** One question of an AskUserQuestion. */
export interface PromptQuestion {
  question: string;
  header: string | null;
  multiSelect: boolean;
  options: PromptOption[];
}

/** What a page answers to one question of an AskUserQuestion, in the question's order. */
export interface QuestionAnswer {
  /** The labels of the picked options, each once. */
  labels: string[];
  /** The user's own answer, or null. */
  other: string | null;
  /** A note to Claude on this question, or null. */
  note: string | null;
}

/** What a page is shown of a request. */
export type RequestView =
  | {
      kind: 'permission';
      tool: string;
      summary: string;
      /** The Bash command, else the input as JSON, cut at 8,000 characters. */
      input: string;
      /** How many characters were cut, of the input and of every field. */
      more: number;
      description: string | null;
      /** A Bash input's other fields, a value as JSON unless a text; each cut at 2,000. */
      fields: { key: string; value: string }[];
      /** A Bash command that asks to run outside the sandbox. */
      unsandboxed: boolean;
      /** A shown text held a character that can hide or reorder text, written as `<U+XXXX>`. */
      hidden: boolean;
      /** False when anything was cut or hidden: Allow is not offered, the terminal shows it all. */
      allow: boolean;
      /** The rules Allow always would keep, one line each; empty: it is not offered. */
      always: string[];
    }
  | { kind: 'question'; questions: PromptQuestion[] };

/** A request of a session's main agent or subagent. */
export interface PermissionRequest {
  session: string;
  agent: string | null;
  agentType: string | null;
  /** Null when no page can answer it (ExitPlanMode, a question it cannot show). */
  view: RequestView | null;
  /** The body's own tool input and suggestions: only this module's replies read them. */
  raw: { input: Json; suggestions: Json[] };
}

/** The JSON body a request is answered with. */
export type HookReply =
  | Record<string, never>
  | { hookSpecificOutput: { hookEventName: 'PermissionRequest'; decision: Json } };

/** The reply that leaves the dialog to the terminal. */
export const NO_DECISION: HookReply = {};

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';

const MODES: Readonly<Record<string, string>> = {
  acceptEdits: 'accept edits',
  bypassPermissions: 'bypass permissions',
  plan: 'plan mode',
  default: 'ask for each tool',
};
const DESTINATIONS: Readonly<Record<string, string>> = {
  session: 'this session',
  localSettings: 'local settings',
  projectSettings: 'project settings',
  userSettings: 'user settings',
};

const wordOf = (table: Readonly<Record<string, string>>, key: unknown): string | undefined =>
  isText(key) && Object.hasOwn(table, key) ? table[key] : undefined;

/** What a permission suggestion does, in words; null when it is not a kind this describes exactly. */
export function suggestionText(s: Json): string | null {
  const destination = wordOf(DESTINATIONS, s['destination']);
  if (destination === undefined) return null;
  const where = ` (${destination})`;
  const rules = s['rules'];
  const directories = s['directories'];
  const behavior = s['behavior'];
  if (s['type'] === 'addRules' && Array.isArray(rules) && rules.length > 0) {
    if (!['allow', 'deny', 'ask'].includes(String(behavior))) return null;
    const names: string[] = [];
    for (const r of rules) {
      if (!isRecord(r) || !isText(r['toolName'])) return null;
      const content = r['ruleContent'];
      if (content !== undefined && !isText(content)) return null;
      names.push(content === undefined ? r['toolName'] : `${r['toolName']}(${content})`);
    }
    return `always ${String(behavior)} ${names.join(', ')}${where}`;
  }
  if (s['type'] === 'addDirectories' && Array.isArray(directories) && directories.length > 0) {
    if (!directories.every(isText)) return null;
    return `always allow access to ${directories.join(', ')}${where}`;
  }
  const mode = wordOf(MODES, s['mode']);
  if (s['type'] === 'setMode' && mode !== undefined) return `switch to ${mode}${where}`;
  return null;
}

/** What Allow always keeps, a line each; empty when any suggestion is not described exactly. */
function alwaysOf(suggestions: readonly Json[]): string[] {
  const texts = suggestions.map(suggestionText);
  return texts.every(isText) ? texts : [];
}

function summaryOf(input: Json): string {
  const key =
    SUMMARY_KEYS.find((k) => typeof input[k] === 'string') ??
    Object.keys(input).find((k) => typeof input[k] === 'string');
  return key === undefined ? '' : String(input[key]).split('\n')[0]!.slice(0, MAX_SUMMARY);
}

const HIDING = /(?![\n\t])[\p{Cc}\p{Cf}]/gu;
const HIDES = new RegExp(HIDING.source, 'u');

/**
 * `text` with each character that can hide or reorder what a page shows (a control character but
 * LF and tab, a format character such as a bidirectional control) written as `<U+XXXX>`.
 */
export const visibleText = (text: string): string =>
  text.replace(
    HIDING,
    (c) => `<U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`,
  );

/** The most questions, and options of one question, a page's answer carries: Claude Code's own. */
export const MAX_QUESTIONS = 4;
export const MAX_OPTIONS = 4;
/** The most UTF-8 bytes of an option's label a page's answer carries. */
export const MAX_LABEL_BYTES = 4096;

const utf8 = new TextEncoder();
const hides = (value: unknown): boolean => isText(value) && HIDES.test(value);
const isOption = (o: unknown): o is Json & { label: string } =>
  isRecord(o) &&
  isText(o['label']) &&
  o['label'].isWellFormed() &&
  utf8.encode(o['label']).length <= MAX_LABEL_BYTES &&
  !hides(o['label']) &&
  !hides(o['description']);

/**
 * The questions of an AskUserQuestion input; null when a page cannot answer every one of them in
 * full: a malformed question or option, a label twice, more than a page's answer carries, or a
 * text with a character that can hide or reorder what is shown.
 */
export function questionsOf(input: Json): PromptQuestion[] | null {
  const questions = input['questions'];
  if (!Array.isArray(questions) || questions.length === 0) return null;
  if (questions.length > MAX_QUESTIONS) return null;
  const out: PromptQuestion[] = [];
  for (const q of questions) {
    if (!isRecord(q) || !isText(q['question']) || !Array.isArray(q['options'])) return null;
    if (hides(q['question']) || hides(q['header'])) return null;
    const options: unknown[] = q['options'];
    if (options.length === 0 || options.length > MAX_OPTIONS || !options.every(isOption)) {
      return null;
    }
    if (new Set(options.map((o) => o.label)).size !== options.length) return null;
    out.push({
      question: q['question'],
      header: isText(q['header']) ? q['header'] : null,
      multiSelect: q['multiSelect'] === true,
      options: options.map((o) => ({
        label: o.label,
        description: isText(o['description']) ? o['description'] : null,
      })),
    });
  }
  const texts = new Set(out.map((q) => q.question));
  return texts.size === out.length ? out : null;
}

/** A value as a page shows it: a text as it is, anything else as JSON. */
const shown = (value: unknown): string => (isText(value) ? value : JSON.stringify(value));

function viewOf(
  tool: string,
  input: Json,
  suggestions: readonly Json[],
  agentType: string | null,
): RequestView | null {
  if (tool === 'ExitPlanMode') return null;
  if (tool === 'AskUserQuestion') {
    const questions = questionsOf(input);
    return questions === null ? null : { kind: 'question', questions };
  }
  const { command, description, ...rest } = input;
  const bash = tool === 'Bash' && isText(command);
  let more = 0;
  let hidden = agentType !== null && HIDES.test(agentType);
  const seen = (text: string): string => {
    hidden ||= HIDES.test(text);
    return visibleText(text);
  };
  const cut = (text: string, most: number): string => {
    more += Math.max(0, text.length - most);
    return seen(text.slice(0, most));
  };
  const full = bash ? command : JSON.stringify(input, null, 2);
  const shownInput = cut(full, MAX_INPUT);
  const fields = bash
    ? Object.entries(rest).map(([key, value]) => ({
        key: cut(key, MAX_SUMMARY),
        value: cut(shown(value), MAX_FIELD),
      }))
    : [];
  const shownDescription =
    bash && description !== undefined ? cut(shown(description), MAX_FIELD) : null;
  const shownTool = seen(tool);
  const summary = seen(summaryOf(input));
  const always = alwaysOf(suggestions).map(seen);
  const allow = more === 0 && !hidden;
  return {
    kind: 'permission',
    tool: shownTool,
    summary,
    input: shownInput,
    more,
    description: shownDescription,
    fields,
    unsandboxed: bash && rest['dangerouslyDisableSandbox'] === true,
    hidden,
    allow,
    always: allow ? always : [],
  };
}

/** The request a hook body holds, or null when it is not a PermissionRequest of a session. */
export function parsePermissionRequest(body: unknown): PermissionRequest | null {
  if (!isRecord(body) || body['hook_event_name'] !== 'PermissionRequest') return null;
  const session = body['session_id'];
  const tool = body['tool_name'];
  const agent = body['agent_id'] ?? null;
  if (typeof session !== 'string' || !isSessionId(session)) return null;
  if (typeof tool !== 'string' || tool === '' || tool.length > 1024) return null;
  if (agent !== null && (typeof agent !== 'string' || !isAgentId(agent))) return null;
  const typed = body['agent_type'];
  const agentType = typeof typed === 'string' ? typed.slice(0, MAX_SUMMARY) : null;
  const input = isRecord(body['tool_input']) ? body['tool_input'] : {};
  const offered = body['permission_suggestions'];
  const suggestions = Array.isArray(offered) ? offered.filter(isRecord) : [];
  return {
    session,
    agent,
    agentType: agentType === null ? null : visibleText(agentType),
    view: viewOf(tool, input, suggestions, agentType),
    raw: { input, suggestions },
  };
}

const decided = (decision: Json): HookReply => ({
  hookSpecificOutput: { hookEventName: 'PermissionRequest', decision },
});

/** Allow, once. */
export const allowReply = (): HookReply => decided({ behavior: 'allow' });

/** Allow, and keep every rule Claude offered. */
export const allowAlwaysReply = (request: PermissionRequest): HookReply =>
  decided({ behavior: 'allow', updatedPermissions: request.raw.suggestions });

/** Deny and interrupt: Claude Code shows `Interrupted`. */
export const denyReply = (): HookReply =>
  decided({ behavior: 'deny', message: DENY_MESSAGE, interrupt: true });

/**
 * The answers of an AskUserQuestion: labels joined by ", ", keyed by the question's text; null when
 * they do not fit its questions.
 */
export function answersReply(
  request: PermissionRequest,
  answers: readonly QuestionAnswer[],
): HookReply | null {
  if (request.view?.kind !== 'question') return null;
  const { questions } = request.view;
  if (answers.length !== questions.length) return null;
  const byQuestion: [string, string][] = [];
  const annotations: [string, { notes: string }][] = [];
  for (const [i, q] of questions.entries()) {
    const answer = answers[i]!;
    const known = new Set(q.options.map((o) => o.label));
    if (!answer.labels.every((label) => known.has(label))) return null;
    const other = answer.other?.trim() ?? '';
    const picks = [...answer.labels, ...(other === '' ? [] : [other])];
    if (picks.length === 0 || (!q.multiSelect && picks.length !== 1)) return null;
    byQuestion.push([q.question, picks.join(', ')]);
    const note = answer.note?.trim() ?? '';
    if (note !== '') annotations.push([q.question, { notes: note }]);
  }
  const updatedInput: Json = { ...request.raw.input, answers: Object.fromEntries(byQuestion) };
  if (annotations.length > 0) updatedInput['annotations'] = Object.fromEntries(annotations);
  return decided({ behavior: 'allow', updatedInput });
}
