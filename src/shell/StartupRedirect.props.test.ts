import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_SETTINGS, type Settings } from '@/api/types';
import { isKnownPath } from '@/routes';

import { startupTarget } from './StartupRedirect';

afterEach(() => localStorage.clear());

const id = fc.stringMatching(/^[A-Za-z0-9 _-]{1,10}$/);
const restore = (lastRoute: string, showDashboard: boolean): Settings => ({ ...DEFAULT_SETTINGS, startupBehavior: 'restore-last-view', lastRoute, showDashboard });
const fallback = (showDashboard: boolean) => (showDashboard ? '/dashboard' : '/sources');

describe('startupTarget props (354cf684: F-RESTORE-ROUTES, startup reopened screens that no longer exist)', () => {
  it("does not restore a removed source's catch-up archive", () => {
    const run = (gone: string, item: string, kept: string[], dash: boolean) => {
      fc.pre(!kept.includes(gone));
      localStorage.clear();
      const last = `/live/archive/${encodeURIComponent(gone)}/${encodeURIComponent(item)}`;
      expect(startupTarget(restore(last, dash), { sources: kept.map((k) => ({ id: k })) })).toBe(fallback(dash));
    };
    run('gone', 'ch1', ['other'], true);
    fc.assert(fc.property(id, id, fc.array(id, { minLength: 1, maxLength: 4 }), fc.boolean(), run));
  });

  it('does not restore a deleted custom list', () => {
    const run = (gone: string, kept: string[], dash: boolean) => {
      fc.pre(!kept.includes(gone));
      localStorage.clear();
      const last = `/lists/${encodeURIComponent(gone)}`;
      expect(startupTarget(restore(last, dash), { lists: kept.map((k) => ({ id: k })) })).toBe(fallback(dash));
    };
    run('l1', ['l2'], true);
    fc.assert(fc.property(id, fc.array(id, { maxLength: 4 }), fc.boolean(), run));
  });

  it('does not restore a path no route renders, and still restores one that does', () => {
    const run = (segment: string, dash: boolean) => {
      localStorage.clear();
      const dead = `/zz-${segment}/gone`;
      expect(startupTarget(restore(dead, dash), { isKnownPath })).toBe(fallback(dash));
      localStorage.clear();
      expect(startupTarget(restore('/settings/general', dash), { isKnownPath })).toBe('/settings/general');
    };
    run('no-such-page', true);
    fc.assert(fc.property(fc.stringMatching(/^[a-z0-9-]{1,12}$/), fc.boolean(), run));
  });
});
