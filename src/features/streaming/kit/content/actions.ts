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
 * its button: each child of `container` (or the first link or button inside it) that has no hook
 * yet gets one, by its place in the group. Run it after each commit of the container.
 */
export function markActionElements(container: HTMLElement | null): void {
  if (!container) return;
  let index = 0;
  for (const child of Array.from(container.children)) {
    const el = child.matches('a[href], button') ? child : child.querySelector('a[href], button');
    if (!el) continue;
    const at = index++;
    if (!el.hasAttribute('data-svc')) el.setAttribute('data-svc', 'action');
    if (!el.hasAttribute('data-variant')) el.setAttribute('data-variant', at === 0 ? 'primary' : 'secondary');
  }
}
