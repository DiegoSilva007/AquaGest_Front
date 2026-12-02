const svgNamespace = 'http://www.w3.org/2000/svg';

function iconId(name) {
  return `icon-${name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`;
}

export function createIcon(name, size = 18, className = '') {
  const svg = document.createElementNS(svgNamespace, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  if (className) svg.setAttribute('class', className);

  const use = document.createElementNS(svgNamespace, 'use');
  use.setAttribute('href', `#${iconId(name)}`);
  svg.append(use);
  return svg;
}

export function setIcon(use, name) {
  use.setAttribute('href', `#${iconId(name)}`);
}

export function cloneTemplate(id) {
  const template = document.getElementById(id);
  if (!(template instanceof HTMLTemplateElement)) {
    throw new Error(`O template HTML "${id}" não existe.`);
  }
  return template.content.cloneNode(true);
}

export function focusError(form, errors) {
  const name = Object.keys(errors)[0];
  requestAnimationFrame(() => form.elements.namedItem(name)?.focus());
}
