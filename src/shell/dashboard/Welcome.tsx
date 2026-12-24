/**
 * Home before there is a source: the whole window in an evening light, what the app is for in one
 * sentence, and the Sources page's own box, which takes whatever the provider sent. The Add source
 * dialog opens right here, over Home, so cancelling leaves the user where they were
 * (SH-cancel-returns). The first source, once added, opens on its own channels (or its movies or
 * shows when it has none; SS-6), one click from playing.
 *
 * While the dialog is open it reports the import itself (progress, then "Added"), so the shell's
 * import toasts are held back meanwhile, as they are on the Sources page.
 */

import { CalendarClock, Clapperboard, Trophy, type LucideIcon } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { AddBox } from '@/features/sources/components/AddBox';
import type { AddSourceInitial } from '@/features/sources/components/AddSourceDialog';
import { BackupHint } from '@/features/sources/components/Onboarding';
import type { RoomSeed } from '@/ui/room';

import { useRoom } from '../ambient';
import { holdImportToasts } from '../effects';
import { sourceHomePath } from '../railLinks';
import { WelcomeLights } from './WelcomeLights';

// The add flow (forms, import progress) loads when it is opened, not with Home's chunk.
const AddSourceDialog = lazy(() => import('@/features/sources/components/AddSourceDialog').then((m) => ({ default: m.AddSourceDialog })));

/** The room by lamplight. The pages after this one keep it until the first artwork lends its own colour. */
const EVENING: RoomSeed = { c: 0.055, h: 48 };

/** What the app does with a source, in a line each. */
const POINTS: readonly { icon: LucideIcon; text: string }[] = [
  { icon: CalendarClock, text: 'welcomePointLive' },
  { icon: Clapperboard, text: 'welcomePointResume' },
  { icon: Trophy, text: 'welcomePointGames' },
];

/** `onAddingChange`: the add dialog opened or closed (Home keeps the welcome up while it is open). */
export function Welcome({ onAddingChange }: { onAddingChange?: (adding: boolean) => void }) {
  const { t } = useTranslation(['shell', 'sources']);
  const navigate = useNavigate();
  useRoom({ seed: EVENING });
  // What the dialog opened with; kept while it closes, so its exit shows the same form.
  const [request, setRequest] = useState<AddSourceInitial | null>(null);
  const [open, setOpen] = useState(false);
  // A new key empties the box: what was pasted goes once its source is added, and not before.
  const [boxKey, setBoxKey] = useState(0);
  const add = (initial: AddSourceInitial) => {
    setRequest(initial);
    setOpen(true);
    onAddingChange?.(true);
  };
  const close = () => {
    setOpen(false);
    onAddingChange?.(false);
  };
  // The dialog shows its source's import progress and toasts its own success: without the hold the
  // shell added a progress toast over it and a second success toast ("This source is ready").
  useEffect(() => (open ? holdImportToasts() : undefined), [open]);
  return (
    // The lights go up behind the bar; what is taller than the window scrolls, it is not squeezed.
    <div className="@container relative isolate -mt-(--top-bar) flex min-h-[calc(100%+var(--top-bar))] shrink-0 flex-col justify-center pt-(--top-bar)" data-testid="dashboard-welcome">
      <WelcomeLights />
      <div className="flex w-full max-w-[54rem] flex-col px-(--page-gutter) py-8 max-sm:py-5">
        <h2 className="text-display text-balance text-fg max-sm:text-headline">{t('welcomeHeading')}</h2>
        <p className="mt-2 max-w-[42rem] text-body text-pretty text-fg-muted @2xl:text-title-sm @2xl:font-normal">{t('welcomeLead')}</p>
        <AddBox
          key={boxKey}
          as="h3"
          title={t('sources:onboardTitle')}
          onAdd={(draft) => add({ draft, start: true })}
          onByHand={(draft) => add(draft ? { draft } : { kind: 'xtream' })}
          className="mt-7 max-sm:mt-5"
        />
        <BackupHint className="mt-4 px-1" />
        <ul className="mt-7 grid gap-x-8 gap-y-3 px-1 @3xl:grid-cols-3">
          {POINTS.map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-start gap-3 text-body-sm text-pretty text-fg-muted">
              <Icon aria-hidden size={20} className="shrink-0 text-fg" />
              {t(text)}
            </li>
          ))}
        </ul>
      </div>
      {request && (
        <Suspense fallback={null}>
          <AddSourceDialog
            open={open}
            initial={request}
            onClose={close}
            onAdded={(source, first) => {
              setBoxKey((k) => k + 1);
              if (first) navigate(sourceHomePath(source));
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
