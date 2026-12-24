import { FolderOpen, FolderSearch, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { isDesktop } from '@/api/transport';
import { Button } from '@/ui';

/** Desktop only: native folder picker. Undefined when canceled. */
export async function pickDirectoryDesktop(title: string, defaultPath?: string): Promise<string | undefined> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const picked = await open({ title, directory: true, multiple: false, ...(defaultPath ? { defaultPath } : {}) });
  return typeof picked === 'string' && picked.length > 0 ? picked : undefined;
}

/**
 * A folder and what can be done with it. The desktop app picks another, opens it, and goes back to
 * the default (`onReset`, only while one was picked); on a server it is fixed, so it is only named.
 */
export function FolderField({
  id,
  describedBy,
  path,
  busy,
  onChoose,
  onOpen,
  onReset,
  testId,
}: {
  id: string;
  describedBy?: string;
  path: string;
  busy: boolean;
  onChoose: () => void;
  onOpen: () => void;
  onReset?: () => void;
  /** The controls are `<testId>-path`, `-choose` and `-reset`. */
  testId: string;
}) {
  const { t } = useTranslation('settings');
  if (!isDesktop) {
    return (
      <output
        id={id}
        aria-describedby={describedBy}
        // A value, not a field: it cannot be edited here, so no field look, and it wraps rather
        // than cut the path off on a phone (as About's paths do).
        className="block w-full min-w-0 font-mono text-body-sm break-all text-fg"
        dir="ltr"
        data-testid={`${testId}-path`}
      >
        {path || t('downloadsFolderUnknown')}
      </output>
    );
  }
  return (
    <div className="flex w-full flex-wrap items-center gap-2">
      <output
        id={id}
        aria-describedby={describedBy}
        className="block h-11 min-w-0 flex-[1_1_16rem] truncate rounded-lg bg-field px-3.5 font-mono text-body-sm leading-11 text-fg"
        dir="ltr"
        title={path}
        data-testid={`${testId}-path`}
      >
        {path || t('downloadsFolderUnknown')}
      </output>
      <Button icon={<FolderSearch aria-hidden size={18} />} loading={busy} onClick={onChoose} data-testid={`${testId}-choose`}>
        {t('chooseFolder')}
      </Button>
      <Button variant="ghost" icon={<FolderOpen aria-hidden size={18} />} disabled={!path} onClick={onOpen}>
        {t('openFolder')}
      </Button>
      {onReset ? (
        <Button variant="ghost" icon={<RotateCcw aria-hidden size={18} />} disabled={busy} onClick={onReset} data-testid={`${testId}-reset`}>
          {t('useDefaultFolder')}
        </Button>
      ) : null}
    </div>
  );
}
