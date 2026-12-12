import { dataFetch, hasAccessKey, isUnauthorized } from './auth.js';
import { icon, hydrateIcons } from './icons.js';
import { instanceCloseButton } from './instance-actions.js';

const reviews = document.querySelector('#reviews');
const reviewSection = document.querySelector('.review-section');
const reviewToggle = document.querySelector('#reviews-toggle');
const recentLimit = 3;
const taskPath = /^\/p\/[\w-]+\/review\/task-([a-f0-9]{64})\.html$/;
const reviewPhases = { proposal: 'Proposal', implementation: 'Implementation', comparison: 'Comparison' };
const projects = document.querySelector('#projects');
const projectSection = document.querySelector('.project-section');
const projectCount = document.querySelector('#project-count');
const instanceCount = document.querySelector('#instance-count');
const instances = document.querySelector('#instances');
const liveSection = document.querySelector('.live-section');
const error = document.querySelector('#error');
const rescan = document.querySelector('#rescan');
const searchBox = document.querySelector('#hub-search');
const searchInput = document.querySelector('#hub-search-input');
const searchKey = document.querySelector('#hub-search-key');
const searchClear = document.querySelector('#hub-search-clear');
const themeButton = document.querySelector('#hub-theme');
const themeMenu = document.querySelector('#hub-theme-menu');
const media = matchMedia('(prefers-color-scheme: dark)');
const themeMeta = {
  system: { icon: 'monitor', label: 'System' },
  light: { icon: 'sun', label: 'Light' },
  dark: { icon: 'moon', label: 'Dark' },
};

let reviewData = [];
let reviewRequest;
let projectData = [];
let instanceData = [];
let rootData = [];
let rescanning = false;
let themePreference = 'system';

function readStoredTheme() {
  try {
    const saved = localStorage.getItem('adg-theme');
    return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system';
  } catch {
    return 'system';
  }
}
function applyTheme(nextPreference = readStoredTheme()) {
  themePreference =
    nextPreference === 'light' || nextPreference === 'dark' || nextPreference === 'system' ? nextPreference : 'system';
  const resolved = themePreference === 'system' ? (media.matches ? 'dark' : 'light') : themePreference;
  document.documentElement.dataset.themePreference = themePreference;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = resolved;
  const meta = themeMeta[themePreference];
  if (themeButton) {
    themeButton.setAttribute('aria-label', `Theme: ${meta.label}`);
    themeButton.title = `Theme: ${meta.label}`;
    const holder = themeButton.querySelector('[data-icon]');
    if (holder) {
      holder.dataset.icon = meta.icon;
      holder.innerHTML = icon(meta.icon, 16);
    }
  }
  if (themeMenu) {
    for (const choice of themeMenu.querySelectorAll('[data-theme-choice]')) {
      const selected = choice.dataset.themeChoice === themePreference;
      choice.setAttribute('aria-checked', String(selected));
      choice.tabIndex = selected ? 0 : -1;
    }
  }
}
hydrateIcons();
applyTheme();
media.addEventListener('change', () => {
  if (themePreference === 'system') applyTheme('system');
});
window.addEventListener('storage', event => {
  if (event.key === 'adg-theme') applyTheme();
});
if (themeMenu && themeButton) {
  const choices = [...themeMenu.querySelectorAll('[data-theme-choice]')];
  themeMenu.addEventListener('toggle', event => {
    themeButton.setAttribute('aria-expanded', String(event.newState === 'open'));
  });
  themeMenu.addEventListener('click', event => {
    const choice = event.target.closest('[data-theme-choice]')?.dataset.themeChoice;
    if (!choice) return;
    try {
      localStorage.setItem('adg-theme', choice);
    } catch {}
    applyTheme(choice);
    themeMenu.hidePopover();
    themeButton.focus({ preventScroll: true });
  });
  themeMenu.addEventListener('keydown', event => {
    if (event.key === 'Tab') {
      themeMenu.hidePopover();
      themeButton.focus({ preventScroll: true });
      return;
    }
    const index = choices.indexOf(document.activeElement);
    const direction = {
      ArrowDown: index + 1,
      ArrowRight: index + 1,
      ArrowUp: index - 1,
      ArrowLeft: index - 1,
      Home: 0,
      End: choices.length - 1,
    }[event.key];
    if (direction === undefined) return;
    event.preventDefault();
    const next = choices.at(direction % choices.length);
    for (const choice of choices) choice.tabIndex = choice === next ? 0 : -1;
    next.focus();
  });
  themeButton.addEventListener('keydown', event => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' '].includes(event.key)) return;
    event.preventDefault();
    if (!themeMenu.matches(':popover-open')) themeButton.click();
    const next =
      event.key === 'ArrowDown' || event.key === 'Home'
        ? choices[0]
        : event.key === 'ArrowUp' || event.key === 'End'
          ? choices.at(-1)
          : themeMenu.querySelector('[aria-checked="true"]');
    next.focus();
  });
}

async function api(url, init) {
  const response = await dataFetch(url, init);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function glyph(name, size = 16) {
  const node = element('span');
  node.innerHTML = icon(name, size);
  return node.firstElementChild;
}
function relativeTime(value) {
  const date = new Date(value);
  if (!value || !Number.isFinite(date.getTime())) return '—';
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) {
    const hours = Math.floor(seconds / 3600);
    return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  }
  const days = Math.floor(seconds / 86400);
  if (days < 7) return `${days} ${days === 1 ? 'day' : 'days'} ago`;
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
  });
}
function proxyReason(reason) {
  if (reason === 'proxy-auth-unsupported') return 'Update ADG to proxy';
  if (reason === 'health-unavailable') return 'Viewer not responding';
  return 'Proxy unavailable';
}
function formatCounts(project) {
  if (project.sourceCount == null && project.frameCount == null) return '—';
  const s = project.sourceCount ?? 0;
  const sources = `${s} ${s === 1 ? 'source' : 'sources'}`;
  if (project.frameCount == null) return sources;
  const f = project.frameCount;
  return `${sources} · ${f} ${f === 1 ? 'frame' : 'frames'}`;
}
function change(project, phone = false) {
  const node = element('span', phone ? 'phone-change' : 'hub-change desktop-change');
  if (project.lastDesignChange?.dirty) {
    const dot = element('span', 'hub-dirty');
    dot.setAttribute('role', 'img');
    dot.setAttribute('aria-label', 'Uncommitted design changes');
    dot.title = 'Uncommitted design changes';
    node.append(dot);
  }
  const time = element('span', '', relativeTime(project.lastDesignChange?.committedAt));
  if (project.lastDesignChange?.committedAt) time.title = project.lastDesignChange.committedAt;
  node.append(time);
  return node;
}
function git(branch, head) {
  const node = element('div', 'hub-git');
  const text = branch || (head ? 'HEAD' : '—');
  const label = element('span', '', text);
  label.title = branch || (head ? 'Detached HEAD' : '');
  node.append(glyph('git-branch', 13), label);
  if (head) node.append(element('code', '', head));
  return node;
}
function destination(name, url, kind) {
  const node = element('div', 'hub-name');
  const title = element(url ? 'a' : 'span', 'hub-title', name);
  if (url) title.href = url;
  if (kind) node.append(glyph(kind, 17));
  node.append(title);
  title.title = name;
  if (url) {
    const arrow = glyph('arrow-up-right', 14);
    arrow.classList.add('hub-external');
    node.append(arrow);
  }
  return node;
}
function projectTone(slug) {
  const tones = [-40, 30, 108, 0, -105];
  let index = 0;
  for (const c of slug) index = (index * 31 + c.codePointAt(0)) % tones.length;
  return String(tones[index]);
}
function projectFolder(name, slug) {
  const folder = element('span', 'project-folder');
  folder.setAttribute('aria-hidden', 'true');
  folder.style.setProperty('--turn', projectTone(slug || name));
  const words = name
    .trim()
    .split(/[\s._/-]+/u)
    .filter(Boolean);
  const letters = words
    .slice(0, 3)
    .map(word => Array.from(word)[0])
    .join('')
    .toUpperCase();
  const initials = Array.from(letters)
    .slice(0, /^[A-Z0-9]+$/.test(letters) ? 3 : 2)
    .join('');
  folder.append(element('span', initials.length > 2 ? 'initials' : '', initials));
  return folder;
}
function reviewLink(review) {
  const link = element('a', 'review-link');
  link.href = hasAccessKey() ? '/?' + new URLSearchParams({ review: review.url }) : review.url;
  link.title = [review.title, review.summary].filter(Boolean).join(' — ');
  const cover = element('span', 'review-cover');
  cover.setAttribute('aria-hidden', 'true');
  cover.style.setProperty('--turn', projectTone(review.slug || review.project));
  if (/^data:image\/(png|jpe?g|webp|avif|gif);base64,/i.test(review.thumbnail)) {
    const image = element('img');
    image.alt = '';
    image.addEventListener('error', () => cover.replaceChildren(projectFolder(review.project, review.slug)));
    image.src = review.thumbnail;
    cover.append(image);
  } else {
    cover.append(projectFolder(review.project, review.slug));
  }
  const body = element('span', 'review-body');
  const byline = element('span', 'review-byline');
  const time = element('time', '', relativeTime(review.updatedAt));
  time.dateTime = time.title = review.updatedAt;
  byline.append(element('span', '', review.project), time);
  const detail = element('span', 'review-detail');
  detail.append(
    element('span', 'review-phase', reviewPhases[review.phase]),
    element('span', '', `${review.items} ${review.items === 1 ? 'item' : 'items'}`),
  );
  if (review.attention > 0) {
    const attention = element('span', 'review-attention', String(review.attention));
    attention.prepend(glyph('circle-alert', 13));
    attention.title = `${review.attention} ${review.attention === 1 ? 'item needs' : 'items need'} attention`;
    attention.setAttribute('role', 'img');
    attention.setAttribute('aria-label', attention.title);
    detail.append(attention);
  }
  body.append(byline, element('strong', '', review.title), detail);
  link.append(cover, body);
  return link;
}
function renderReviews(query) {
  const matches = reviewData.filter(review =>
    matchesQuery([review.title, review.project, review.slug, review.summary, review.phase], query),
  );
  const expanded = reviewToggle.getAttribute('aria-expanded') === 'true';
  reviewSection.hidden = matches.length === 0;
  reviewToggle.hidden = Boolean(query) || matches.length <= recentLimit;
  reviewToggle.firstElementChild.textContent = expanded ? 'Show less' : `Show all ${matches.length}`;
  const visible = expanded || query ? matches : matches.slice(0, recentLimit);
  reviews.replaceChildren(...visible.map(reviewLink));
}
async function refreshReviews() {
  reviewRequest?.abort();
  const request = new AbortController();
  reviewRequest = request;
  let rows;
  try {
    const response = await dataFetch('/api/reviews', { signal: request.signal });
    if (response.ok) rows = await response.json();
  } catch {
    rows = [];
  }
  if (request.signal.aborted || isUnauthorized()) return;
  reviewData = Array.isArray(rows)
    ? rows.filter(row => {
        return (
          typeof row?.url === 'string' &&
          taskPath.test(row.url) &&
          typeof row.title === 'string' &&
          typeof row.project === 'string' &&
          typeof row.slug === 'string' &&
          Object.hasOwn(reviewPhases, row.phase)
        );
      })
    : [];
  updateSearch();
  renderReviews(searchInput.value.trim().toLowerCase());
  updateSectionVisibility();
}
function projectRow(project) {
  const incompatible = project.compatibility?.compatible === false;
  const row = element('div', 'project-row');
  const columns = element('div', 'project-columns');
  const identity = element('div', 'project-identity');
  const name = destination(project.name, incompatible || project.error ? null : project.url);
  name.append(change(project, true));
  const path = project.design || project.path;
  const pathNode = element('div', 'hub-path', path);
  pathNode.title = path;
  identity.append(projectFolder(project.name, project.slug), name, pathNode);
  columns.append(
    identity,
    git(project.branch, project.head),
    element('div', 'hub-counts', formatCounts(project)),
    change(project),
  );
  row.append(columns);
  if (incompatible || project.error) {
    const warning = element('div', 'hub-warning');
    warning.append(glyph('circle-alert', 14));
    if (incompatible)
      warning.append(
        element('span', '', 'Version incompatible'),
        element(
          'span',
          'hub-warning-detail',
          `Requires ADG ${project.compatibility.requires?.replace(/>=/g, '≥')} · hub ${project.compatibility.version}`,
        ),
      );
    else warning.append(element('span', '', project.error));
    row.append(warning);
  }
  return row;
}
function instanceRow(instance) {
  const row = element('div', 'instance-row');
  const identity = element('div', 'instance-identity');
  identity.append(
    destination(
      instance.projectName ?? instance.name ?? instance.id,
      instance.proxyable ? (instance.url ?? `/i/${encodeURIComponent(instance.id)}/`) : null,
      'radio',
    ),
  );
  const meta = element('div', 'hub-git instance-meta');
  if (instance.branch) {
    const branchLabel = element('span', '', instance.branch);
    branchLabel.title = instance.branch;
    branchLabel.className = 'instance-branch';
    meta.append(glyph('git-branch', 13), branchLabel);
  }
  if (instance.port != null) meta.append(element('code', '', `:${instance.port}`));
  if (instance.directory) {
    const dir = element('span', 'instance-dir', instance.directory);
    dir.title = instance.directory;
    meta.append(dir);
  }
  const started = element('span', 'instance-start', `Started ${relativeTime(instance.startedAt)}`);
  started.title = instance.startedAt || '';
  identity.append(meta, started);
  row.append(identity);
  if (!instance.proxyable) {
    const warning = element('span', 'instance-warning', proxyReason(instance.reason));
    warning.prepend(glyph('circle-alert', 14));
    row.append(warning);
  }
  if (instance.stoppable) {
    row.classList.add('instance-row-closeable');
    row.append(
      instanceCloseButton(
        instance,
        'instance-close',
        () => {
          error.hidden = true;
          instanceData = instanceData.filter(item => item !== instance);
          renderLists();
          (
            instances.querySelector('a, button') ?? (rescan.disabled ? document.querySelector('#projects a') : rescan)
          )?.focus({ preventScroll: true });
        },
        report,
      ),
    );
  }
  return row;
}
function empty(title, detail) {
  const node = element('div', 'hub-list hub-empty');
  const copy = element('div');
  copy.append(element('h3', '', title), element('p', '', detail));
  node.append(glyph('folders', 24), copy);
  return node;
}
function matchesQuery(fields, query) {
  if (!query) return true;
  return fields.some(value => value && String(value).toLowerCase().includes(query));
}
function updateRescanState() {
  rescan.disabled = rescanning || rootData.length === 0;
  rescan.toggleAttribute('data-loading', rescanning);
  rescan.title = !rescanning && rootData.length === 0 ? 'No roots registered' : '';
  rescan.replaceChildren(
    glyph(rescanning ? 'loader-circle' : 'refresh-cw', 14),
    element('span', '', rescanning ? 'Rescanning…' : 'Rescan'),
  );
}
function updateSearch() {
  searchBox.hidden = !projectData.length && !instanceData.length && !reviewData.length && !searchInput.value;
  searchInput.placeholder = reviewData.length ? 'Search the Hub…' : 'Find project or instance…';
  searchInput.setAttribute(
    'aria-label',
    reviewData.length ? 'Search reviews, projects or instances' : 'Find project or instance',
  );
}
function updateSectionVisibility() {
  projectSection.hidden =
    Boolean(searchInput.value.trim()) &&
    !projects.querySelector('.project-row') &&
    (!liveSection.hidden || !reviewSection.hidden);
}
function renderLists() {
  updateSearch();
  const query = searchInput.value.trim().toLowerCase();
  renderReviews(query);
  const filteredProjects = projectData.filter(project =>
    matchesQuery([project.name, project.design, project.path, project.branch, project.head], query),
  );
  const filteredInstances = instanceData.filter(instance =>
    matchesQuery(
      [
        instance.projectName,
        instance.name,
        instance.id,
        instance.directory,
        instance.branch,
        instance.port != null ? `:${instance.port}` : '',
      ],
      query,
    ),
  );

  projectCount.textContent = filteredProjects.length || '';
  instanceCount.textContent = filteredInstances.length || '';
  if (filteredProjects.length) {
    projects.className = 'hub-list';
    const header = element('div', 'project-columns project-header');
    header.append(...['Name', 'Branch', 'Designs', 'Last change'].map(label => element('span', '', label)));
    projects.replaceChildren(header, ...filteredProjects.map(projectRow));
  } else if (query) {
    projects.className = '';
    projects.replaceChildren(empty('No matches', `Nothing matched “${searchInput.value.trim()}”.`));
  } else {
    projects.className = '';
    projects.replaceChildren(
      empty(
        rootData.length ? 'No projects found' : 'No roots registered',
        rootData.length
          ? `No design sources found in the ${rootData.length} registered ${rootData.length === 1 ? 'root' : 'roots'}.`
          : 'Run adg root add <dir> to register a workspace.',
      ),
    );
  }

  instances.className = 'hub-list';
  instances.replaceChildren(...filteredInstances.map(instanceRow));
  liveSection.hidden = !filteredInstances.length;
  updateSectionVisibility();
}
async function refresh() {
  [projectData, instanceData, rootData] = await Promise.all([
    api('api/projects'),
    api('api/instances'),
    api('api/roots'),
  ]);
  updateRescanState();
  renderLists();
  void refreshReviews();
}
function report(failure) {
  if (isUnauthorized()) return;
  error.textContent = failure.message;
  error.hidden = false;
}
function pending(value) {
  rescanning = value;
  updateRescanState();
}

reviewToggle.addEventListener('click', () => {
  reviewToggle.setAttribute('aria-expanded', String(reviewToggle.getAttribute('aria-expanded') !== 'true'));
  renderReviews('');
});
searchInput.addEventListener('input', () => {
  if (window.scrollY) window.scrollTo(0, 0);
  const hasValue = Boolean(searchInput.value);
  searchClear.hidden = !hasValue;
  searchKey.hidden = hasValue;
  renderLists();
});
searchClear.addEventListener('click', () => {
  searchInput.value = '';
  searchClear.hidden = true;
  searchKey.hidden = false;
  renderLists();
  searchInput.focus();
});
searchInput.addEventListener('keydown', event => {
  if (event.key === 'Escape' && searchInput.value) {
    event.preventDefault();
    searchClear.click();
  }
});
document.addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f' && !searchBox.hidden && !isUnauthorized()) {
    event.preventDefault();
    if (themeMenu.matches(':popover-open')) themeMenu.hidePopover();
    searchInput.focus();
    searchInput.select();
  }
});

rescan.addEventListener('click', async () => {
  const restoreFocus = document.activeElement === rescan;
  pending(true);
  error.hidden = true;
  try {
    await api('api/rescan', { method: 'POST' });
    await refresh();
  } catch (failure) {
    report(failure);
  } finally {
    pending(false);
    if (restoreFocus && document.activeElement === document.body) rescan.focus({ preventScroll: true });
  }
});
// Key-protected reports need an Authorization header. Keep the shared address and
// the report's own hash navigation in the top-level document without exposing the key.
async function openReview(path) {
  projectSection.hidden = true;
  const digest = taskPath.exec(path)?.[1];
  if (!digest) throw new Error('Invalid review link.');
  const response = await dataFetch(path, { headers: { Accept: 'application/vnd.adg.task+json' } });
  if (!response.ok) throw new Error(`Cannot open this review (HTTP ${response.status}).`);
  if (!crypto.subtle) throw new Error('Open the Hub over HTTPS to verify this review.');
  const wrapped = response.headers.get('Content-Type')?.startsWith('application/json');
  const data = wrapped ? await response.json() : null;
  const bytes = data ? new TextEncoder().encode(data.archive) : await response.arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('') !== digest)
    throw new Error('The review has changed. Open the latest version from the Hub.');
  let html = new TextDecoder().decode(bytes);
  if (data) {
    // Keep the original digest check above. Only insert JSON from those exact bytes into the current shell.
    const tag = '<script type="application/json" id="adg-task-v1">';
    const start = html.indexOf(tag),
      end = html.indexOf('</script>', start + tag.length);
    if (start < 0 || end < 0 || !data.player.includes(tag + '</script>')) throw new Error('Invalid review data.');
    const payload = html.slice(start + tag.length, end).replaceAll('<', '\\u003c');
    html = data.player.replace(tag, () => tag + payload);
  }
  document.open();
  document.write(html);
  document.close();
  const offline = document.getElementById('offline');
  if (data && offline) {
    offline.href = URL.createObjectURL(new Blob([bytes], { type: 'text/html' }));
    offline.download = 'task-' + digest + '.html';
  }
}
const reviewPath = new URLSearchParams(location.search).get('review');
try {
  if (reviewPath) await openReview(reviewPath);
  else await refresh();
} catch (failure) {
  report(failure);
  if (reviewPath) error.append(' ', Object.assign(element('a', '', 'Back to Hub'), { href: '/' }));
}
