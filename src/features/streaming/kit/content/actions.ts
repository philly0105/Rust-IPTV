/**
 * The styling hook on action buttons. Pages build the banner's and the preview panel's buttons
 * (Play, More info, My List) themselves, usually from the `@/ui` Button, and a look used to find
 * them through that component's utility classes, which would break silently the day the Button
 * changes. The kit marks each action instead: `data-svc="action"` and `data-variant="primary"` or
 * `"secondary"`, so a look selects `[data-svc='action'][data-variant='primary']`.
 *
 * The variant is the caller's `data-variant` when it gives one, else the Button's own `variant`
 * (`primary` is primary, any other is secondary), else the place in the group: the first action is
 * primary and the rest secondary.
 *
 * An action that shows only an icon (the round My List button) also carries
 * `data-icon-only="true"`, so a look that draws banner buttons as text buttons keeps it square.
 */

import { Children, cloneElement, Fragment, isValidElement, type ReactNode } from 'react';

export type ActionVariant = 'primary' | 'secondary';

interface ActionElementProps {
  'data-svc'?: unknown;
  'data-variant'?: unknown;
  variant?: unknown;
  children?: ReactNode;
}

/** The variant of the action at `index` with these props. */
export function actionVariant(props: ActionElementProps, index: number): ActionVariant {
  const own = props['data-variant'];
  if (own === 'primary' || own === 'secondary') return own;
  if (props.variant === 'primary') return 'primary';
  if (typeof props.variant === 'string') return 'secondary';
  return index === 0 ? 'primary' : 'secondary';
}

/** The nodes with fragments opened, so `<>Play More</>` counts as two actions. */
function flatten(nodes: ReactNode, out: ReactNode[]): ReactNode[] {
  for (const node of Children.toArray(nodes)) {
    if (isValidElement<ActionElementProps>(node) && node.type === Fragment) flatten(node.props.children, out);
    else out.push(node);
  }
  return out;
}

/**
 * The caller's actions with the hook on each element. A caller's own `data-svc` stays (it named
 * the element on purpose); the variant is added either way. Idempotent, so a part may run it on
 * actions a container already marked.
 */
export function actionNodes(nodes: ReactNode): ReactNode {
  if (nodes === null || nodes === undefined || typeof nodes === 'boolean') return nodes;
  const flat = flatten(nodes, []);
  if (flat.length === 0) return null;
  let index = 0;
  return flat.map((node) => {
    if (!isValidElement<ActionElementProps>(node)) return node;
    const at = index++;
    const p = node.props;
    const variant = actionVariant(p, at);
    if (p['data-svc'] !== undefined && p['data-svc'] !== 'action') return p['data-variant'] === variant ? node : cloneElement(node, { 'data-variant': variant });
    if (p['data-svc'] === 'action' && p['data-variant'] === variant) return node;
    return cloneElement(node, { 'data-svc': 'action', 'data-variant': variant });
  });
}

/**
 * The DOM side of the same hook, for an action component that does not pass `data-*` props on to
 * its button: each child of `container` (or the first link or button inside it) gets the hook, by
 * its place in the group, unless it already has one. A `data-variant` that is neither `primary`
 * nor `secondary` is the component's own (My List's round button says `round`) and is replaced,
 * since a look reads the attribute as the action's weight. An action with no visible text beside
 * its icon also gets `data-icon-only="true"`, so a look that draws banner buttons as text buttons
 * can keep it square. Run it after each commit of the container.
 */
export function markActionElements(container: HTMLElement | null): void {
  if (!container) return;
  let index = 0;
  for (const child of Array.from(container.children)) {
    const el = child.matches('a[href], button') ? child : child.querySelector('a[href], button');
    if (!el) continue;
    const at = index++;
    if (!el.hasAttribute('data-svc')) el.setAttribute('data-svc', 'action');
    const variant = el.getAttribute('data-variant');
    if (variant !== 'primary' && variant !== 'secondary') el.setAttribute('data-variant', at === 0 ? 'primary' : 'secondary');
    markIconOnly(el);
  }
}

/** Elements this module marked icon-only, so a later pass may take back only its own mark. */
const markedIconOnly = new WeakSet<Element>();

/** Marks or unmarks an action as icon-only. A caller's own `data-icon-only` is left alone. */
function markIconOnly(el: Element): void {
  const own = el.hasAttribute('data-icon-only') && !markedIconOnly.has(el);
  if (own) return;
  if (isIconOnly(el)) {
    el.setAttribute('data-icon-only', 'true');
    markedIconOnly.add(el);
  } else if (markedIconOnly.has(el)) {
    el.removeAttribute('data-icon-only');
    markedIconOnly.delete(el);
  }
}

/** Text that is not drawn: inside an icon, hidden from sight or kept for screen readers only. */
const UNSEEN_TEXT = 'svg, [aria-hidden="true"], [hidden], .sr-only';

/** An icon and no visible words: the accessible name lives in `aria-label` or hidden text. */
export function isIconOnly(el: Element): boolean {
  if (!el.querySelector('svg, img')) return false;
  const doc = el.ownerDocument;
  const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent?.trim()) continue;
    const parent = node.parentElement;
    if (parent && parent !== el && parent.closest(UNSEEN_TEXT) && el.contains(parent.closest(UNSEEN_TEXT))) continue;
    return false;
  }
  return true;
}
