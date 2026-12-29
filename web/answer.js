import {
  ANSWER_MAX_CHARS,
  ANSWER_TEXTS,
  SETTLE_MS,
  agentLine,
  answerNote,
  answersOf,
  emptyDraft,
  moreLine,
  permissionOptions,
  pick,
  shownPrompt,
  titleOf,
  typeOther,
} from './answer-text.js';

import { slotOf } from './keys.js';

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
 * @param {EventTarget | null} node
 * @returns {boolean} whether `node` is in a terminal itself, not in its find bar
 */
export const inXterm = (node) => node instanceof Element && node.closest('.xterm') !== null;

/** @typedef {'chat' | 'terminal'} AnswerPlace */

/**
 * @typedef {object} AnswerPlaces
 * @property {HTMLElement} chat `#chat`: the panel sits above its composer
 * @property {HTMLElement} terminal `#terminal`: the panel covers its lower part
 * @property {HTMLElement} cover `#answer-cover`, which holds the panel over the terminal
 */

/**
 * The answer panel: a held permission request or AskUserQuestion of the session shown, answered
 * from the page, in the chat or over the terminal. What is picked and typed stays in memory.
 * @param {AnswerPlaces} places
 * @param {AnswerDeps} deps
 */
export function createAnswerPanel(places, deps) {
  const host = /** @type {HTMLElement} */ (element('section', 'answer'));
  host.hidden = true;
  host.tabIndex = -1;
  host.setAttribute('aria-label', ANSWER_TEXTS.label);
  const inChat = document.createComment('answer');
  places.chat.append(inChat, host);

  /** @type {Map<string, QuestionDraft[]>} */
  const drafts = new Map();
  /** @type {Map<string, 'allow' | 'allow-always'>} */
  const choices = new Map();
  let place = /** @type {AnswerPlace} */ ('chat');
  /** @type {Map<string, { sending: boolean, note: string | null, answered: boolean }>} */
  const states = new Map();
  let session = /** @type {string | null} */ (null);
  let shown = /** @type {PromptPayload | null} */ (null);
  /** @type {HTMLButtonElement[]} */
  let actions = [];
  let status = /** @type {HTMLElement | null} */ (null);
  let settling = false;
  /** @type {(() => void)[]} */
  let syncs = [];
  /** @type {(() => void) | null} */
  let undoDigits = null;
  /** @type {HTMLInputElement | null} */
  let digitPick = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let settleTimer = null;

  function measure() {
    const height = host.hidden || place !== 'chat' ? 0 : host.offsetHeight;
    places.chat.style.setProperty('--answer-height', `${height}px`);
    places.cover.style.setProperty('--covered-height', `${places.terminal.offsetHeight}px`);
  }
  const sizes = new ResizeObserver(measure);
  sizes.observe(host);
  sizes.observe(places.terminal);

  /** Holds back every yes until SETTLE_MS pass with no other call: a new prompt, or typing meant for elsewhere. */
  function settle() {
    if (settleTimer !== null) {
      clearTimeout(settleTimer);
    }
    settling = true;
    settleTimer = setTimeout(() => {
      settleTimer = null;
      settling = false;
      paintState();
    }, SETTLE_MS);
    paintState();
  }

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
    host.toggleAttribute('data-settling', settling);
    const ready = decisionOf(shown) !== null;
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
   * @returns {AnswerDecision | null} what the primary button sends; null while nothing is picked
   */
  function decisionOf(prompt) {
    if (prompt.kind === 'question') {
      const answers = answersOf(prompt.questions, draftOf(prompt));
      return answers === null ? null : { kind: 'answers', answers };
    }
    const kind = choices.get(prompt.id);
    return kind === undefined ? null : { kind };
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
    const options = permissionOptions(prompt);
    if (options.length > 0) {
      const box = element('div', 'answer-options');
      box.setAttribute('role', 'radiogroup');
      box.setAttribute('aria-label', titleOf(prompt));
      for (const [index, { kind, text }] of options.entries()) {
        const { label, input } = optionRow(index + 1, text, null);
        input.type = 'radio';
        input.name = `answer-${prompt.id}`;
        input.value = kind;
        const sync = () => {
          input.checked = choices.get(prompt.id) === kind;
        };
        sync();
        syncs.push(sync);
        input.addEventListener('change', () => {
          undoDigits = null;
          choices.set(prompt.id, kind);
          paintState();
        });
        box.appendChild(label);
      }
      parts.push(box);
    }
    return parts;
  }

  /**
   * @param {number} number
   * @param {string} text
   * @param {string | null} description
   * @returns {{ label: HTMLElement, input: HTMLInputElement }}
   */
  function optionRow(number, text, description) {
    const label = element('label', 'answer-option');
    const input = /** @type {HTMLInputElement} */ (element('input', 'answer-pick'));
    const words = element('span', 'answer-option-text');
    const line = element('span', 'answer-option-label');
    line.append(element('span', 'answer-option-number', `${number}. `), text);
    words.appendChild(line);
    if (description !== null) {
      words.appendChild(element('span', 'answer-option-description', description));
    }
    label.append(input, words);
    return { label, input };
  }

  /**
   * @param {PromptPayload} prompt
   * @returns {HTMLElement}
   */
  function actionRow(prompt) {
    const question = prompt.kind === 'question';
    const row = element('div', 'answer-actions');
    const terminal = button('answer-link answer-terminal', ANSWER_TEXTS.terminal);
    terminal.addEventListener('click', () => void send(prompt, { kind: 'terminal' }));
    const no = button(
      'answer-button answer-deny',
      question ? ANSWER_TEXTS.cancel : ANSWER_TEXTS.no,
    );
    no.title = ANSWER_TEXTS.noTitle;
    no.addEventListener('click', () => void send(prompt, { kind: 'deny' }));
    row.append(terminal, no);
    if (question || prompt.allow) {
      const primary = button(
        'answer-button answer-primary',
        question ? ANSWER_TEXTS.submit : ANSWER_TEXTS.yes,
      );
      primary.dataset.yes = 'yes';
      primary.dataset.submit = 'yes';
      primary.addEventListener('click', submit);
      row.appendChild(primary);
    }
    actions = [...row.querySelectorAll('button')];
    return row;
  }

  function submit() {
    const decision = shown === null || settling ? null : decisionOf(shown);
    if (shown !== null && decision !== null) {
      void send(shown, decision);
    }
  }

  places.cover.addEventListener('mousedown', (event) => {
    if (event.target === places.cover) {
      event.preventDefault();
      host.focus();
    }
  });

  host.addEventListener(
    'click',
    (event) => {
      if (settling && event.target instanceof Element && event.target.closest('.answer-option')) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    true,
  );

  host.addEventListener('keydown', (event) => {
    const target = event.target;
    if (shown === null || !(target instanceof HTMLElement)) {
      return;
    }
    const inField = target.matches('.answer-other, .answer-note');
    const chord = event.ctrlKey || event.altKey || event.metaKey;
    const digit = slotOf(event);
    const presses =
      event.key === ' ' &&
      (undoDigits === null || target !== digitPick) &&
      target.matches('.answer-pick, .answer-code, button');
    const erases = event.key === 'Backspace' || event.key === 'Delete';
    const stray = ((event.key.length === 1 && !chord) || erases) && digit === null && !presses;
    if (!inField && (settling || stray)) {
      if (stray) {
        undoDigits?.();
        undoDigits = null;
        host.focus();
      }
      settle();
      if (!chord && (event.key.length === 1 || event.key === 'Enter' || event.key === 'Escape')) {
        event.preventDefault();
      }
      return;
    }
    if (event.isComposing || event.keyCode === 229 || chord) {
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!event.repeat && !settling) {
        void send(shown, { kind: 'deny' });
      }
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !(target instanceof HTMLButtonElement)) {
      event.preventDefault();
      if (!event.repeat) {
        submit();
      }
      return;
    }
    if (digit === null || inField) {
      return;
    }
    event.preventDefault();
    if (event.repeat) {
      return;
    }
    const box =
      target.closest('.answer-question') ?? host.querySelector('.answer-question') ?? host;
    const input = box.querySelectorAll('.answer-pick')[digit - 1];
    if (input instanceof HTMLInputElement) {
      const undo = undoDigits ?? restorer(shown);
      input.focus();
      input.click();
      undoDigits = undo;
      digitPick = input;
    }
  });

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
      undoDigits = null;
      const all = draftOf(prompt);
      const draft = all[index];
      if (draft !== undefined) {
        all[index] = change(draft);
      }
      sync();
    };
    for (const [at, option] of question.options.entries()) {
      const { label, input } = optionRow(at + 1, option.label, option.description);
      input.type = question.multiSelect ? 'checkbox' : 'radio';
      input.name = name;
      input.value = option.label;
      input.addEventListener('change', () =>
        update((draft) => pick(question, draft, option.label)),
      );
      inputs.push(input);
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
    syncs.push(sync);
    sync();
    return box;
  }

  /**
   * @param {PromptPayload} prompt
   * @returns {() => void} puts the picks back as they are now
   */
  function restorer(prompt) {
    const choice = choices.get(prompt.id);
    const draft = structuredClone(drafts.get(prompt.id));
    return () => {
      if (choice === undefined) {
        choices.delete(prompt.id);
      } else {
        choices.set(prompt.id, choice);
      }
      if (draft !== undefined) {
        drafts.set(prompt.id, draft);
      }
      for (const sync of syncs) {
        sync();
      }
    };
  }

  /** @param {PromptPayload} prompt */
  function build(prompt) {
    actions = [];
    syncs = [];
    undoDigits = null;
    const head = element('div', 'answer-head');
    head.appendChild(element('h2', 'answer-title', titleOf(prompt)));
    const agent = agentLine(prompt);
    if (agent !== null) {
      head.appendChild(element('span', 'answer-agent', agent));
    }
    if (prompt.kind === 'permission' && prompt.summary !== '' && prompt.summary !== prompt.input) {
      head.appendChild(element('span', 'answer-summary', prompt.summary));
    }
    const body = element('div', 'answer-body');
    body.append(
      ...(prompt.kind === 'permission'
        ? permissionBody(prompt)
        : prompt.questions.map((question, index) => questionBox(prompt, question, index))),
    );
    const row = actionRow(prompt);
    status = element('p', 'answer-status');
    status.setAttribute('role', 'status');
    host.replaceChildren(head, body, status, row);
    paintState();
  }

  return {
    /**
     * Shows the prompt `prompt` of the session `id` (null: none, hidden) at `at`. The keyboard
     * moves to the panel itself, never to a button, when a new prompt shows while the chat or the
     * terminal it covers has it; what says yes waits (`settle`).
     * @param {string | null} id
     * @param {PromptPayload | null} prompt
     * @param {AnswerPlace} at
     */
    show(id, prompt, at) {
      session = id;
      const active = document.activeElement;
      const hadKeyboard =
        host.contains(active) ||
        (places[at].contains(active) && (at === 'chat' || inXterm(active)));
      if (at !== place) {
        place = at;
        if (at === 'chat') {
          inChat.after(host);
        } else {
          places.cover.appendChild(host);
        }
      }
      places.cover.hidden = at === 'chat' || id === null || prompt === null;
      const next = id === null || prompt === null ? null : shownPrompt(prompt);
      if (next?.id === shown?.id) {
        measure();
        return;
      }
      shown = next;
      host.hidden = next === null;
      if (settleTimer !== null) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
      settling = false;
      if (next === null) {
        host.replaceChildren();
        actions = [];
        status = null;
        return;
      }
      build(next);
      measure();
      settle();
      if (hadKeyboard) {
        host.focus();
      }
    },
    /**
     * Forgets what was typed for prompts that are no longer held.
     * @param {ReadonlySet<string>} held
     */
    keep(held) {
      for (const id of [...drafts.keys(), ...states.keys(), ...choices.keys()]) {
        if (!held.has(id)) {
          choices.delete(id);
          drafts.delete(id);
          states.delete(id);
        }
      }
    },
    /** @returns {boolean} whether the panel covers the terminal and took the keyboard for it */
    focusOverTerminal() {
      if (place !== 'terminal' || host.hidden) {
        return false;
      }
      if (!host.contains(document.activeElement)) {
        host.focus();
      }
      return host.contains(document.activeElement);
    },
    /** @returns {boolean} whether a field or button of the panel has the keyboard */
    holdsKeyboard() {
      return host.contains(document.activeElement);
    },
  };
}
