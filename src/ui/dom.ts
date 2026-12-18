/** Small helpers for building the page by hand, see ADR-002. */

export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

export function labelled(text: string, control: HTMLElement): HTMLLabelElement {
  const label = element('label', '', text);
  label.append(control);
  return label;
}
