import { useLayoutEffect, useRef, type FocusEvent } from 'react';

/**
 * For a row, a grid or a picture whose parts come and go. When the part with the focus goes (Remove in
 * its menu, which hands focus back to it first), focus would fall to <body> and the next Tab start at the
 * top of the page. It goes to `heir(lost, at)` instead, `at` being the place in line of the part that
 * held it, else to the page's main region. Focus that has moved on to something else stays there.
 *
 * The handlers go on the element whose children the parts are.
 */
export function useKeepFocus(heir: (lost: HTMLElement, at: number) => HTMLElement | null | undefined) {
  const held = useRef<{ el: HTMLElement; at: number } | null>(null);
  // After every commit, any of which can take the element away. It reads no layout.
  useLayoutEffect(() => {
    const was = held.current;
    if (!was || was.el.isConnected) return;
    held.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    (heir(was.el, was.at) ?? document.getElementById('main'))?.focus({ preventScroll: true });
  });
  return {
    onFocus: (e: FocusEvent<HTMLElement>) => {
      const el = e.target;
      held.current = { el, at: [...e.currentTarget.children].findIndex((part) => part.contains(el)) };
    },
    onBlur: (e: FocusEvent<HTMLElement>) => {
      // Focus left for good. A menu one of the parts opened counts too: it hands focus back when it closes.
      if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) held.current = null;
    },
  };
}
