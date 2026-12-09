export const gutter = 8;
const relativeTime = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function button(text, className, action) {
  const node = element('button', className, text);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

export function closeButton(label, action) {
  const node = button('×', 'adg-comment-close', action);
  node.setAttribute('aria-label', label);
  return node;
}

export function authorName(author) {
  return author?.kind === 'user' ? 'You' : (author?.name ?? author ?? 'Unknown');
}

export function timeLabel(value) {
  const node = element('time', 'adg-comment-meta');
  const date = new Date(value);
  if (!value || !Number.isFinite(+date)) return node;
  node.dateTime = date.toISOString();
  node.title = date.toLocaleString();
  const seconds = (+date - Date.now()) / 1000;
  const [unit, duration] = [
    ['year', 31536000],
    ['month', 2592000],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ].find(([, duration]) => Math.abs(seconds) >= duration) ?? ['second', 1];
  node.textContent = relativeTime.format(Math.trunc(seconds / duration), unit);
  return node;
}

export function messageMeta(message) {
  const node = element('div', 'adg-comment-message-meta');
  node.append(element('strong', null, authorName(message.author)), timeLabel(message.at));
  if (message.editedAt) node.append(element('span', 'adg-comment-meta', 'Edited'));
  return node;
}

export function label(thread) {
  return thread.target?.label || thread.anchor?.frame || thread.anchor?.source || thread.anchor?.chapter || 'Board';
}

export function secondaryTarget(thread) {
  const primary = label(thread);
  const detail = thread.target?.displayName;
  return detail && detail !== primary ? detail : '';
}

export function replyCount(thread) {
  const count = Math.max(0, thread.messages.length - 1);
  return `${count} ${count === 1 ? 'reply' : 'replies'}`;
}

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function position(node, x, y) {
  node.style.left = `${x}px`;
  node.style.top = `${y}px`;
}

export function setStatus(node, text = '') {
  node.textContent = text;
  node.hidden = !text;
}

export function makeStateBadge(state = 'changed') {
  const node = element('span', 'adg-comment-changed', state === 'missing' ? 'Missing' : 'Changed');
  node.dataset.state = state;
  return node;
}

export function editor(placeholder, action, onSubmit) {
  const form = element('form', 'adg-comment-editor');
  const field = element('textarea');
  field.placeholder = placeholder;
  field.setAttribute('aria-label', placeholder);
  field.maxLength = 10000;
  field.rows = 3;
  const status = element('p', 'adg-comment-error');
  status.setAttribute('role', 'alert');
  status.hidden = true;
  const submit = element('button', 'adg-comment-action adg-comment-primary', action);
  submit.type = 'submit';
  submit.disabled = true;
  submit.title = '⌘↩';
  submit.setAttribute('aria-keyshortcuts', 'Meta+Enter Control+Enter');
  const actions = element('div', 'adg-comment-editor-actions');
  actions.append(submit);
  form.append(field, status, actions);
  let pending = false;
  function update() {
    submit.disabled = pending || !field.value.trim();
  }
  field.addEventListener('input', update);
  field.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    form.requestSubmit();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    pending = true;
    field.readOnly = true;
    setStatus(status);
    update();
    try {
      await onSubmit(field.value);
    } catch (error) {
      setStatus(status, error.message || 'Could not save the comment.');
    } finally {
      pending = false;
      field.readOnly = false;
      update();
    }
  });
  return { form, field, actions, update, pending: () => pending };
}
