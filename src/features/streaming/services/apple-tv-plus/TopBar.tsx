/*
 * The kit's top bar inside a frost layer. Once the page scrolls, Apple TV+ keeps its bar
 * translucent and blurs the posters passing under it rather than painting it solid. Frost exists
 * only as the glass-blur class in markup, so this wrapper is the one thing CSS cannot reach: it
 * takes the class while the bar is scrolled, and theme.css tints it.
 */

import type { ReactElement } from 'react';

import { TopBar as KitTopBar, type TopBarProps } from '../../kit';

export function AppleTopBar(props: TopBarProps): ReactElement {
  const frosted = props.overlay && props.scrolled;
  return (
    <div data-atv="bar-frost" data-frosted={frosted ? '' : undefined} className={frosted ? 'glass-blur' : undefined}>
      <KitTopBar {...props} />
    </div>
  );
}
