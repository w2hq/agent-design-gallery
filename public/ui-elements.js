import { icon } from './icons.js';

export function makeRow(name, label, count, className = 'tree-row') {
  const button = document.createElement('button');
  button.className = className;
  button.type = 'button';
  button.innerHTML = icon(name, 14);
  const text = document.createElement('span');
  text.textContent = label;
  button.append(text);
  if (count !== undefined) {
    const detail = document.createElement('span');
    detail.className = 'count';
    detail.textContent = count;
    button.append(detail);
  }
  return button;
}
