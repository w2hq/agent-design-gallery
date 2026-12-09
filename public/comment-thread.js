import { viewerBase } from './view-route.js';
import {
  authorName,
  button,
  clamp,
  closeButton,
  editor,
  element,
  gutter,
  label,
  makeStateBadge,
  messageMeta,
  position,
  secondaryTarget,
  setStatus,
} from './comment-elements.js';

function makeConfirmBar(promptText, onConfirm, onCancel) {
  const bar = element('div', 'adg-comment-confirm');
  const text = element('span', 'adg-comment-confirm-label', promptText);
  const actions = element('div', 'adg-comment-confirm-actions');
  const cancel = button('Cancel', 'adg-comment-action', onCancel);
  const confirm = button('Delete', 'adg-comment-action adg-comment-danger-button', async () => {
    confirm.disabled = true;
    cancel.disabled = true;
    try {
      await onConfirm();
    } finally {
      if (bar.isConnected) {
        confirm.disabled = false;
        cancel.disabled = false;
      }
    }
  });
  actions.append(cancel, confirm);
  bar.append(text, actions);
  return { bar, confirm };
}

export function createCommentThread({
  id,
  from,
  layer,
  readThread,
  mutate,
  render,
  close,
  draftText,
  saveDraft,
  submitReply,
}) {
  let menu = null;

  function closeMenu(restore = false) {
    if (!menu) return false;
    const previous = menu;
    menu = null;
    previous.list.remove();
    previous.button.setAttribute('aria-expanded', 'false');
    if (restore) previous.button.focus({ preventScroll: true });
    return true;
  }

  function renderMenu() {
    if (!menu) return;
    const anchor = menu.button.getBoundingClientRect();
    const bounds = menu.button.closest('.adg-comment-messages')?.getBoundingClientRect();
    if (bounds && (anchor.bottom <= bounds.top || anchor.top >= bounds.bottom)) {
      closeMenu();
      return;
    }
    const { offsetWidth, offsetHeight } = menu.list;
    const y = anchor.bottom + offsetHeight + gutter <= window.innerHeight ? anchor.bottom : anchor.top - offsetHeight;
    position(
      menu.list,
      clamp(anchor.right - offsetWidth, gutter, window.innerWidth - offsetWidth - gutter),
      clamp(y, gutter, window.innerHeight - offsetHeight - gutter),
    );
  }

  function makeMenu(name, actions) {
    const wrapper = element('div', 'adg-comment-menu-wrapper');
    const items = element('div', 'adg-comment-menu');
    const trigger = button('⋯', 'adg-comment-close', () => {
      if (menu?.button === trigger) {
        closeMenu();
        return;
      }
      closeMenu();
      menu = { wrapper, list: items, button: trigger };
      trigger.setAttribute('aria-expanded', 'true');
      layer.append(items);
      renderMenu();
      items.firstElementChild?.focus({ preventScroll: true });
    });
    trigger.setAttribute('aria-label', name);
    trigger.setAttribute('aria-expanded', 'false');
    for (const [title, action, destructive] of actions) {
      items.append(
        button(title, destructive ? 'adg-comment-danger' : null, () => {
          closeMenu(true);
          action(trigger);
        }),
      );
    }
    wrapper.append(trigger);
    return wrapper;
  }

  function commentURL(thread) {
    const current = new URL(window.location.href);
    const url = thread.link ? new URL(thread.link) : new URL(current.href);
    const reviewPage = document.querySelector('#review-page');
    const onReview = Boolean(reviewPage && !reviewPage.hidden);
    if (onReview && current.searchParams.has('base')) url.searchParams.set('base', current.searchParams.get('base'));
    else url.searchParams.delete('base');
    url.pathname = viewerBase(url.pathname);
    for (const parameter of ['scope', 'group', 'asset', 'frame', 'element']) url.searchParams.delete(parameter);
    url.searchParams.set('comment', thread.number);
    url.hash = '';
    return url.href;
  }

  function cancelConfirm(view, restore = false) {
    if (!view?.confirm) return false;
    const previous = view.confirm;
    view.confirm = null;
    if (previous.row) {
      delete previous.row.dataset.content;
      view.threadMessages = null;
    } else {
      previous.bar.remove();
    }
    if (restore && previous.trigger?.isConnected) previous.trigger.focus({ preventScroll: true });
    return true;
  }

  function confirmDeleteThread(view, trigger) {
    stopEditing(view);
    cancelConfirm(view, false);
    const { bar, confirm } = makeConfirmBar(
      'Delete thread?',
      () => view.safely(() => mutate('delete-thread', { id: view.id })),
      () => {
        cancelConfirm(view, true);
        render();
      },
    );
    view.confirm = { kind: 'thread', bar, trigger };
    view.messages.before(bar);
    render();
    confirm.focus({ preventScroll: true });
  }

  function confirmDeleteMessage(view, thread, message, row, trigger) {
    stopEditing(view);
    cancelConfirm(view, false);
    const { bar, confirm } = makeConfirmBar(
      'Delete message?',
      async () => {
        await view.safely(() => mutate('delete', { id: thread.id, messageId: message.id }));
        if (view.confirm?.messageId === message.id) cancelConfirm(view, false);
      },
      () => {
        cancelConfirm(view, true);
        render();
      },
    );
    view.confirm = { kind: 'message', messageId: message.id, row, bar, trigger };
    row.append(bar);
    render();
    confirm.focus({ preventScroll: true });
  }

  const view = createCard();

  function createCard() {
    const node = element('section', 'adg-comment-card adg-comment-thread');
    node.tabIndex = -1;
    const title = element('h2');
    const targetLabel = element('p', 'adg-comment-target adg-comment-meta');
    targetLabel.hidden = true;
    const stale = makeStateBadge();
    const messages = element('div', 'adg-comment-messages');
    messages.tabIndex = 0;
    messages.setAttribute('aria-label', 'Messages');
    messages.addEventListener('scroll', renderMenu);
    node.addEventListener('scroll', renderMenu);
    const resolution = element('p', 'adg-comment-resolution adg-comment-meta');
    const status = element('p', 'adg-comment-error');
    status.setAttribute('role', 'alert');
    status.hidden = true;
    const safely = async action => {
      setStatus(status);
      status.classList.remove('adg-comment-copied');
      try {
        await action();
      } catch (error) {
        setStatus(status, error.message || 'Could not update the thread.');
      }
      if (node.isConnected) render();
    };
    const actions = makeMenu('Thread actions', [
      [
        'Copy link',
        () =>
          void safely(async () => {
            await navigator.clipboard.writeText(commentURL(readThread()));
            status.classList.add('adg-comment-copied');
            setStatus(status, 'Link copied.');
          }),
      ],
      ['Delete thread', trigger => confirmDeleteThread(view, trigger), true],
    ]);
    const dismiss = closeButton('Close thread', close);
    const heading = element('header', 'adg-comment-card-header');
    heading.append(title, stale, actions, dismiss);
    const reply = editor('Reply…', 'Reply', message => submitReply(message, reply));
    reply.field.value = draftText;
    reply.update();
    reply.field.addEventListener('input', () => saveDraft(reply.field.value));
    const resolve = button('Resolve', 'adg-comment-action', async () => {
      resolve.disabled = true;
      await safely(async () => {
        const action = readThread()?.status === 'resolved' ? 'reopen' : 'resolve';
        await mutate(action, { id });
      });
      resolve.disabled = false;
    });
    reply.actions.prepend(resolve);
    node.append(heading, targetLabel, messages, resolution, status, reply.form);
    return {
      id,
      from,
      node,
      title,
      targetLabel,
      stale,
      messages,
      resolution,
      reply,
      resolve,
      safely,
      threadMessages: null,
      edit: null,
      confirm: null,
    };
  }

  function updateCard(view, thread, state) {
    const title = `#${thread.number} ${label(thread)}`;
    if (view.title.textContent !== title) {
      view.title.textContent = title;
      view.node.setAttribute('aria-label', title);
    }
    const detail = secondaryTarget(thread);
    view.targetLabel.hidden = !detail;
    if (view.targetLabel.textContent !== detail) view.targetLabel.textContent = detail;
    view.stale.hidden = !state;
    if (state) {
      view.stale.textContent = state === 'missing' ? 'Missing' : 'Changed';
      view.stale.dataset.state = state;
    }
    const resolved = thread.status === 'resolved';
    view.resolve.textContent = resolved ? 'Reopen' : 'Resolve';
    view.resolution.hidden = !resolved;
    const resolution = resolved ? `Resolved by ${authorName(thread.resolvedBy)}` : '';
    if (view.resolution.textContent !== resolution) view.resolution.textContent = resolution;
    if (view.threadMessages === thread.messages) return;
    view.threadMessages = thread.messages;
    const nearEnd = view.messages.scrollHeight - view.messages.scrollTop - view.messages.clientHeight < 24;
    const scrollTop = view.messages.scrollTop;
    const rows = new Map([...view.messages.children].map(node => [node.dataset.messageId, node]));
    if (menu && view.messages.contains(menu.wrapper)) closeMenu();
    let previous = null;
    for (const message of thread.messages) {
      const row = rows.get(message.id) ?? element('article', 'adg-comment-message');
      rows.delete(message.id);
      row.dataset.messageId = message.id;
      const content = JSON.stringify(message);
      const locked = view.edit?.id === message.id || view.confirm?.messageId === message.id;
      if (!locked && row.dataset.content !== content) {
        row.dataset.content = content;
        const meta = messageMeta(message);
        if (message.author?.kind === 'user')
          meta.append(
            makeMenu('Message actions', [
              ['Edit', () => editMessage(view, message, row)],
              ['Delete', trigger => confirmDeleteMessage(view, thread, message, row, trigger), true],
            ]),
          );
        row.replaceChildren(meta, element('p', 'adg-comment-message-text', message.text));
      }
      if (row !== (previous ? previous.nextElementSibling : view.messages.firstElementChild))
        view.messages.insertBefore(row, previous ? previous.nextElementSibling : view.messages.firstElementChild);
      previous = row;
    }
    for (const [id, row] of rows) {
      if (view.edit?.id === id) view.edit = null;
      if (view.confirm?.messageId === id) view.confirm = null;
      row.remove();
    }
    view.messages.scrollTop = nearEnd ? view.messages.scrollHeight : scrollTop;
  }

  function stopEditing(view) {
    if (!view.edit) return false;
    delete view.edit.row.dataset.content;
    view.edit = null;
    view.threadMessages = null;
    render();
    return true;
  }

  function editMessage(view, message, row) {
    cancelConfirm(view, false);
    stopEditing(view);
    const input = editor('Edit message', 'Save', async text => {
      await mutate('edit', { id: view.id, messageId: message.id, message: text });
      if (view.edit?.id === message.id) stopEditing(view);
    });
    input.field.value = message.text;
    input.update();
    input.actions.prepend(button('Cancel', 'adg-comment-action', () => stopEditing(view)));
    view.edit = { id: message.id, row };
    row.replaceChildren(messageMeta(message), input.form);
    input.field.focus({ preventScroll: true });
    render();
  }

  return {
    id,
    from,
    node: view.node,
    reply: view.reply,
    closeMenu,
    renderMenu,
    update: (thread, state) => updateCard(view, thread, state),
    cancelConfirm: restore => cancelConfirm(view, restore),
    stopEditing: () => stopEditing(view),
    dismissMenuOutside(target) {
      if (menu && !menu.wrapper.contains(target) && !menu.list.contains(target)) closeMenu();
    },
  };
}
