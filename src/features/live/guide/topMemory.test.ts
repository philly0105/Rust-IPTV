import { renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';

import type { Channel } from '@/api/types';

import { leftTopChoice, useKeepTopChoice } from './topMemory';

it('leaves the top of an open guide to the page that takes its place, and forgets it with the guide', () => {
  const lead = { list: 'a||', channel: { name: 'One' } as Channel, row: 3 };
  const guide = renderHook(() => useKeepTopChoice('a||', { picked: null, lead }));
  expect(leftTopChoice()).toEqual({ list: 'a||', picked: null, lead });
  guide.unmount();
  expect(leftTopChoice()).toBeNull();
});
