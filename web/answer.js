import {
  ANSWER_MAX_CHARS,
  ANSWER_TEXTS,
  SETTLE_MS,
  agentLine,
  answerNote,
  answersOf,
  emptyDraft,
  moreLine,
  pick,
  shownPrompt,
  titleOf,
  typeOther,
} from './answer-text.js';

/** @import { AnswerDecision, PromptPayload, PromptQuestion, ResultMessage } from '../src/window/protocol.ts' */
/** @import { QuestionDraft } from './answer-text.js' */

/**
 * @typedef {object} AnswerDeps
 * @property {(session: string, prompt: string, decision: AnswerDecision) => Promise<Pick<ResultMessage, 'ok' | 'error'>>} answer
 *   the server's `answer` act
 * @property {string} lost the error of an act the lost connection ended
 */

/**
 * @param {string} tag
 * @param {string} className
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

/**
 * @param {string} className
 * @param {string} text
 * @returns {HTMLButtonElement}
 */
function button(className, text) {
  const node = /** @type {HTMLButtonElement} */ (element('button', className, text));
  node.type = 'button';
  return node;
}

/**
 * The answer panel above the composer: a held permission request or AskUserQuestion of the
 * session the chat shows, answered from the page. What is picked and typed stays in memory.
 * @param {HTMLElement} root `#chat`
 * @param {AnswerDeps} deps
 */
export function createAnswerPanel(root, deps) {
  const host = /** @type {HTMLElement} */ (element('section', 'answer'));
  host.hidden = true;
  host.tabIndex = -1;
  host.setAttribute('aria-label', ANSWER_TEXTS.label);
  root.appendChild(host);

  /** @type {Map<string, QuestionDraft[]>} */
  const drafts = new Map();
  /** @type {Map<string, { sending: boolean, note: string | null, answered: boolean }>} */
  const states = new Map();
  let session = /** @type {string | null} */ (null);
  let shown = /** @type {PromptPayload | null} */ (null);
  /** @type {HTMLButtonElement[]} */
  let actions = [];
  let status = /** @type {HTMLElement | null} */ (null);
  let settling = false;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let settleTimer = null;

  new ResizeObserver(() => {
    root.style.setProperty('--answer-height', host.hidden ? '0px' : `${host.offsetHeight}px`);
  }).observe(host);

  /** @param {string} id */
  const stateOf = (id) => states.get(id) ?? { sending: false, note: null, answered: false };

  function paintState() {
    if (shown === null || status === null) {
      return;
    }
    const now = stateOf(shown.id);
    const line = now.answered
      ? ANSWER_TEXTS.answered
      : now.sending
        ? ANSWER_TEXTS.sending
        : now.note;
    status.textContent = line ?? '';
    status.hidden = line === null;
    status.dataset.kind = now.note !== null && !now.sending && !now.answered ? 'error' : 'info';
    host.setAttribute('aria-busy', String(now.sending));
    const ready = shown.kind !== 'question' || answersOf(shown.questions, draftOf(shown)) !== null;
    for (const action of actions) {
      const yes = action.dataset.yes === 'yes';
      action.disabled =
        now.sending ||
        now.answered ||
        (yes && settling) ||
        (action.dataset.submit === 'yes' && !ready);
    }
  }

  /** @param {Extract<PromptPayload, { kind: 'question' }>} prompt */
  function draftOf(prompt) {
    const draft = drafts.get(prompt.id) ?? emptyDraft(prompt.questions);
    drafts.set(prompt.id, draft);
    return draft;
  }

  /**
   * @param {PromptPayload} prompt
   * @param {AnswerDecision} decision
   */
  async function send(prompt, decision) {
    const to = session;
    const now = stateOf(prompt.id);
    if (to === null || now.sending || now.answered) {
      return;
    }
    states.set(prompt.id, { sending: true, note: null, answered: false });
    paintState();
    const result = await deps.answer(to, prompt.id, decision);
    const note = answerNote(result, deps.lost);
    states.set(prompt.id, { sending: false, note, answered: note === null });
    paintState();
  }

  /**
   * @param {Extract<PromptPayload, { kind: 'permission' }>} prompt
   * @returns {HTMLElement[]}
   */
  function permissionBody(prompt) {
    const parts = [];
    if (prompt.unsandboxed) {
      parts.push(element('p', 'answer-warning', ANSWER_TEXTS.unsandboxed));
    }
    if (prompt.description !== null) {
      parts.push(element('p', 'answer-description', prompt.description));
    }
    const code = element('pre', 'answer-code');
    code.textContent = prompt.input;
    code.tabIndex = 0;
    code.setAttribute('aria-label', `${prompt.tool} input`);
    parts.push(code);
    if (prompt.fields.length > 0) {
      const list = element('dl', 'answer-fields');
      for (const field of prompt.fields) {
        list.append(
          element('dt', 'answer-field-key', field.key),
          element('dd', 'answer-field-value', field.value),
        );
      }
      parts.push(list);
    }
    const more = moreLine(prompt.more);
    if (more !== null) {
      parts.push(element('p', 'answer-more', more));
    }
    if (prompt.hidden) {
      parts.push(element('p', 'answer-warning answer-hidden', ANSWER_TEXTS.hidden));
    }
    const row = element('div', 'answer-actions');
    if (prompt.allow) {
      const allow = button('answer-button answer-primary', ANSWER_TEXTS.allow);
      allow.dataset.yes = 'yes';
      allow.addEventListener('click', () => void send(prompt, { kind: 'allow' }));
      row.appendChild(allow);
    }
    if (prompt.allow && prompt.always.length > 0) {
      const always = button('answer-button answer-always', ANSWER_TEXTS.always);
      always.dataset.yes = 'yes';
      always.title = prompt.always.join('\n');
      always.setAttribute('aria-describedby', 'answer-rules');
      always.addEventListener('click', () => void send(prompt, { kind: 'allow-always' }));
      row.appendChild(always);
    }
    const deny = button('answer-button answer-deny', ANSWER_TEXTS.deny);
    deny.addEventListener('click', () => void send(prompt, { kind: 'deny' }));
    row.appendChild(deny);
    if (!prompt.allow) {
      const terminal = button('answer-button answer-terminal', ANSWER_TEXTS.terminal);
      terminal.addEventListener('click', () => void send(prompt, { kind: 'terminal' }));
      row.appendChild(terminal);
    }
    parts.push(row);
    if (prompt.allow && prompt.always.length > 0) {
      const rules = element('p', 'answer-rules', `Allow always: ${prompt.always.join('; ')}`);
      rules.id = 'answer-rules';
      parts.push(rules);
    }
    actions = [...row.querySelectorAll('button')];
    return parts;
  }

  /**
   * @param {Extract<PromptPayload, { kind: 'question' }>} prompt
   * @param {PromptQuestion} question
   * @param {number} index
   * @returns {HTMLElement}
   */
  function questionBox(prompt, question, index) {
    const box = /** @type {HTMLFieldSetElement} */ (element('fieldset', 'answer-question'));
    const legend = element('legend', 'answer-legend');
    if (question.header !== null) {
      legend.appendChild(element('span', 'answer-header', question.header));
    }
    legend.appendChild(element('span', 'answer-text', question.question));
    box.appendChild(legend);
    box.appendChild(
      element(
        'p',
        'answer-hint',
        question.multiSelect ? ANSWER_TEXTS.pickMany : ANSWER_TEXTS.pickOne,
      ),
    );
    const name = `answer-${prompt.id}-${index}`;
    /** @type {HTMLInputElement[]} */
    const inputs = [];
    const other = /** @type {HTMLInputElement} */ (element('input', 'answer-other'));
    const sync = () => {
      const draft = draftOf(prompt)[index];
      for (const input of inputs) {
        input.checked = draft?.labels.includes(input.value) ?? false;
      }
      if (draft !== undefined && other.value !== draft.other) {
        other.value = draft.other;
      }
      paintState();
    };
    /** @param {(draft: QuestionDraft) => QuestionDraft} change */
    const update = (change) => {
      const all = draftOf(prompt);
      const draft = all[index];
      if (draft !== undefined) {
        all[index] = change(draft);
      }
      sync();
    };
    for (const option of question.options) {
      const label = element('label', 'answer-option');
      const input = /** @type {HTMLInputElement} */ (element('input', 'answer-pick'));
      input.type = question.multiSelect ? 'checkbox' : 'radio';
      input.name = name;
      input.value = option.label;
      input.addEventListener('change', () =>
        update((draft) => pick(question, draft, option.label)),
      );
      inputs.push(input);
      const words = element('span', 'answer-option-text');
      words.appendChild(element('span', 'answer-option-label', option.label));
      if (option.description !== null) {
        words.appendChild(element('span', 'answer-option-description', option.description));
      }
      label.append(input, words);
      box.appendChild(label);
    }
    other.type = 'text';
    other.maxLength = ANSWER_MAX_CHARS;
    other.placeholder = ANSWER_TEXTS.other;
    other.setAttribute('aria-label', `${ANSWER_TEXTS.other}: ${question.question}`);
    other.addEventListener('input', () =>
      update((draft) => typeOther(question, draft, other.value)),
    );
    const note = /** @type {HTMLInputElement} */ (element('input', 'answer-note'));
    note.type = 'text';
    note.maxLength = ANSWER_MAX_CHARS;
    note.placeholder = ANSWER_TEXTS.note;
    note.setAttribute('aria-label', `${ANSWER_TEXTS.note}: ${question.question}`);
    note.value = draftOf(prompt)[index]?.note ?? '';
    note.addEventListener('input', () => update((draft) => ({ ...draft, note: note.value })));
    box.append(other, note);
    sync();
    return box;
  }

  /**
   * @param {Extract<PromptPayload, { kind: 'question' }>} prompt
   * @returns {HTMLElement[]}
   */
  function questionBody(prompt) {
    const parts = prompt.questions.map((question, index) => questionBox(prompt, question, index));
    const row = element('div', 'answer-actions');
    const submit = button('answer-button answer-primary', ANSWER_TEXTS.submit);
    submit.dataset.submit = 'yes';
    submit.dataset.yes = 'yes';
    submit.addEventListener('click', () => {
      const answers = answersOf(prompt.questions, draftOf(prompt));
      if (answers !== null) {
        void send(prompt, { kind: 'answers', answers });
      }
    });
    const deny = button('answer-button answer-deny', ANSWER_TEXTS.deny);
    deny.addEventListener('click', () => void send(prompt, { kind: 'deny' }));
    row.append(submit, deny);
    actions = [submit, deny];
    return [...parts, row];
  }

  /** @param {PromptPayload} prompt */
  function build(prompt) {
    actions = [];
    const head = element('div', 'answer-head');
    head.appendChild(element('h2', 'answer-title', titleOf(prompt)));
    const agent = agentLine(prompt);
    if (agent !== null) {
      head.appendChild(element('span', 'answer-agent', agent));
    }
    if (prompt.kind === 'permission' && prompt.summary !== '' && prompt.summary !== prompt.input) {
      head.appendChild(element('span', 'answer-summary', prompt.summary));
    }
    const body = prompt.kind === 'permission' ? permissionBody(prompt) : questionBody(prompt);
    status = element('p', 'answer-status');
    status.setAttribute('role', 'status');
    host.replaceChildren(head, ...body, status);
    paintState();
  }

  return {
    /**
     * Shows the prompt `prompt` of the session `id` (null: none, hidden). The keyboard moves to
     * the panel itself, never to a button, when a new prompt shows while the chat has it; the
     * buttons that say yes wait SETTLE_MS after each new prompt.
     * @param {string | null} id
     * @param {PromptPayload | null} prompt
     */
    show(id, prompt) {
      session = id;
      const next = id === null || prompt === null ? null : shownPrompt(prompt);
      if (next?.id === shown?.id) {
        return;
      }
      const hadKeyboard = root.contains(document.activeElement);
      shown = next;
      host.hidden = next === null;
      if (settleTimer !== null) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
      settling = next !== null;
      if (next === null) {
        host.replaceChildren();
        actions = [];
        status = null;
        return;
      }
      build(next);
      settleTimer = setTimeout(() => {
        settleTimer = null;
        settling = false;
        paintState();
      }, SETTLE_MS);
      if (hadKeyboard) {
        host.focus();
      }
    },
    /**
     * Forgets what was typed for prompts that are no longer held.
     * @param {ReadonlySet<string>} held
     */
    keep(held) {
      for (const id of [...drafts.keys(), ...states.keys()]) {
        if (!held.has(id)) {
          drafts.delete(id);
          states.delete(id);
        }
      }
    },
    /** @returns {boolean} whether a field or button of the panel has the keyboard */
    holdsKeyboard() {
      return host.contains(document.activeElement);
    },
  };
}
