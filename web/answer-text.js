/** @import { PromptPayload, PromptQuestion, QuestionAnswer, ResultMessage } from '../src/window/protocol.ts' */

/** How long the buttons that say yes wait after a new prompt shows. */
export const SETTLE_MS = 500;

/** The most UTF-16 units of an own answer or a note: at 3 UTF-8 bytes each, within the answer's 8 KiB. */
export const ANSWER_MAX_CHARS = 2730;

export const ANSWER_TEXTS = {
  label: 'Claude asks',
  asks: 'Claude asks',
  yes: 'Yes',
  no: 'No',
  cancel: 'Cancel',
  noTitle: 'Answer no and stop Claude',
  terminal: 'Answer in the terminal',
  unsandboxed: 'Runs outside the sandbox',
  hidden:
    'It holds characters that can hide or reorder text, shown as <U+…>. Deny it, or answer it in the terminal.',
  submit: 'Submit',
  other: 'Your own answer',
  note: 'Note to Claude (optional)',
  pickOne: 'Pick one',
  pickMany: 'Pick one or more',
  sending: 'Sending…',
  answered: 'Answered. Claude goes on.',
  notSent: 'The answer did not go',
  lost: 'The connection dropped during the answer. Look at the terminal.',
};

const HIDING = /(?![\n\t])[\p{Cc}\p{Cf}]/gu;

/**
 * `text` with each character that can hide or reorder what is shown (a control character but LF
 * and tab, a format character such as a bidirectional control) written as `<U+XXXX>`, as the
 * server's `visibleText` does.
 * @param {string} text
 * @returns {string}
 */
export function visibleText(text) {
  return text.replace(
    HIDING,
    (c) => `<U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}>`,
  );
}

/**
 * The prompt as the panel shows it: every text through `visibleText`; a permission that held such
 * a character is `hidden` and offers no Allow, whatever the server said.
 * @param {PromptPayload} prompt
 * @returns {PromptPayload}
 */
export function shownPrompt(prompt) {
  let hiding = false;
  /** @param {string} text */
  const seen = (text) => {
    const out = visibleText(text);
    hiding ||= out !== text;
    return out;
  };
  /** @param {string | null} text */
  const maybe = (text) => (text === null ? null : seen(text));
  const agentType = maybe(prompt.agentType);
  if (prompt.kind === 'question') {
    const questions = prompt.questions.map((q) => ({
      ...q,
      question: seen(q.question),
      header: maybe(q.header),
      options: q.options.map((o) => ({ label: seen(o.label), description: maybe(o.description) })),
    }));
    return { ...prompt, agentType, questions };
  }
  const shown = {
    ...prompt,
    agentType,
    tool: seen(prompt.tool),
    summary: seen(prompt.summary),
    input: seen(prompt.input),
    description: maybe(prompt.description),
    fields: prompt.fields.map((f) => ({ key: seen(f.key), value: seen(f.value) })),
    always: prompt.always.map(seen),
  };
  const hidden = prompt.hidden || hiding;
  return hidden ? { ...shown, hidden, allow: false, always: [] } : shown;
}

/**
 * The panel's title.
 * @param {PromptPayload} prompt
 * @returns {string}
 */
export function titleOf(prompt) {
  return prompt.kind === 'permission' ? `Allow ${prompt.tool}?` : ANSWER_TEXTS.asks;
}

/**
 * The numbered options of a permission request: none when the panel may not allow it.
 * @param {Extract<PromptPayload, { kind: 'permission' }>} prompt
 * @returns {{ kind: 'allow' | 'allow-always', text: string }[]}
 */
export function permissionOptions(prompt) {
  if (!prompt.allow) {
    return [];
  }
  /** @type {{ kind: 'allow' | 'allow-always', text: string }[]} */
  const options = [{ kind: 'allow', text: ANSWER_TEXTS.yes }];
  if (prompt.always.length > 0) {
    options.push({ kind: 'allow-always', text: `Yes, and ${prompt.always.join('; ')}` });
  }
  return options;
}

/**
 * The line that names the subagent that asks; null for the main agent.
 * @param {PromptPayload} prompt
 * @returns {string | null}
 */
export function agentLine(prompt) {
  return prompt.agent === null ? null : `asked by ${prompt.agentType ?? 'a subagent'}`;
}

/**
 * The line under a cut input.
 * @param {number} more
 * @returns {string | null}
 */
export function moreLine(more) {
  return more > 0
    ? `… ${more} more characters, not shown. Answer it in the terminal to see it all.`
    : null;
}

/**
 * @typedef {object} QuestionDraft
 * @property {string[]} labels the picked options, in the options' order
 * @property {string} other
 * @property {string} note
 */

/**
 * A draft with nothing picked, for each question.
 * @param {PromptQuestion[]} questions
 * @returns {QuestionDraft[]}
 */
export function emptyDraft(questions) {
  return questions.map(() => ({ labels: [], other: '', note: '' }));
}

/**
 * The draft after a click on an option: a single-choice question takes it alone and drops its own
 * answer; a multi-choice one turns it on or off.
 * @param {PromptQuestion} question
 * @param {QuestionDraft} draft
 * @param {string} label
 * @returns {QuestionDraft}
 */
export function pick(question, draft, label) {
  if (!question.multiSelect) {
    return { ...draft, labels: [label], other: '' };
  }
  const on = draft.labels.includes(label);
  const labels = question.options
    .map((option) => option.label)
    .filter((one) => (one === label ? !on : draft.labels.includes(one)));
  return { ...draft, labels };
}

/**
 * The draft after its own answer was typed: in a single-choice question it replaces the pick.
 * @param {PromptQuestion} question
 * @param {QuestionDraft} draft
 * @param {string} other
 * @returns {QuestionDraft}
 */
export function typeOther(question, draft, other) {
  const labels = question.multiSelect || other.trim() === '' ? draft.labels : [];
  return { ...draft, labels, other };
}

/**
 * The answers to send, or null while a question has no answer.
 * @param {PromptQuestion[]} questions
 * @param {QuestionDraft[]} drafts
 * @returns {QuestionAnswer[] | null}
 */
export function answersOf(questions, drafts) {
  /** @type {QuestionAnswer[]} */
  const answers = [];
  for (const [i, question] of questions.entries()) {
    const draft = drafts[i];
    if (draft === undefined) {
      return null;
    }
    const other = draft.other.trim();
    const count = draft.labels.length + (other === '' ? 0 : 1);
    if (count === 0 || (!question.multiSelect && count !== 1)) {
      return null;
    }
    const note = draft.note.trim();
    answers.push({
      labels: draft.labels,
      other: other === '' ? null : other,
      note: note === '' ? null : note,
    });
  }
  return answers;
}

/**
 * The panel's line after an answer: null for one the server took.
 * @param {Pick<ResultMessage, 'ok' | 'error'>} result
 * @param {string} lost the error of an act the lost connection ended
 * @returns {string | null}
 */
export function answerNote(result, lost) {
  if (result.ok) {
    return null;
  }
  if (result.error === lost) {
    return ANSWER_TEXTS.lost;
  }
  const error = result.error ?? 'try again';
  return `${ANSWER_TEXTS.notSent}: ${error}.`;
}
