/** Property tests for Settings > Downloads' two "other sources" switches (DownloadMirrorRows). */
import { cleanup, render, screen } from '@testing-library/react';
import fc from 'fast-check';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import type { Settings } from '@/api/types';
import settings from '@/i18n/en/settings.json';

import { DownloadMirrorRows } from './DownloadConnectionsRows';

const i18n = i18next.createInstance();
void i18n.use(initReactI18next).init({ lng: 'en', ns: ['settings'], defaultNS: 'settings', resources: { en: { settings } }, interpolation: { escapeValue: false }, initAsync: false });

afterEach(cleanup);

/** The stored pair as the core may send it: either flag true, false or missing. */
const stored = fc.record({ mirrors: fc.option(fc.boolean(), { nil: undefined }), equivalent: fc.option(fc.boolean(), { nil: undefined }) });

function renderRows(mirrors: boolean | undefined, equivalent: boolean | undefined) {
  const s = { downloadUseMirrors: mirrors, downloadAllowEquivalent: equivalent } as Settings;
  render(
    <I18nextProvider i18n={i18n}>
      <DownloadMirrorRows settings={s} update={() => Promise.resolve(true)} />
    </I18nextProvider>,
  );
  return screen.getByTestId('toggle-downloadAllowEquivalent');
}

describe('DownloadMirrorRows: Allow equivalent copies', () => {
  it('cannot be changed while Use other sources is off', () => {
    fc.assert(
      fc.property(stored, ({ mirrors, equivalent }) => {
        cleanup();
        const toggle = renderRows(mirrors, equivalent);
        expect((toggle as HTMLButtonElement).disabled).toBe(mirrors === false);
      }),
      { examples: [[{ mirrors: false, equivalent: true }]] },
    );
  });

  it('shows on only when both switches are on, so a stored choice never reads as active with mirrors off', () => {
    fc.assert(
      fc.property(stored, ({ mirrors, equivalent }) => {
        cleanup();
        const toggle = renderRows(mirrors, equivalent);
        expect(toggle.getAttribute('aria-checked')).toBe(String(mirrors !== false && equivalent === true));
      }),
      { examples: [[{ mirrors: false, equivalent: true }]] },
    );
  });
});
