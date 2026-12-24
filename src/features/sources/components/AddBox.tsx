import { PencilLine, Plus } from 'lucide-react';
import { useId, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { isDesktop } from '@/api/transport';
import { Button, SHEET, cn } from '@/ui';

import type { SourceDraft } from '../lib/draft';
import { usePasteBox } from '../lib/usePasteBox';
import { ChooseFileButton, PasteField } from './PasteField';

export interface AddBoxProps {
  title: string;
  /** What is said before the line on what to paste. */
  lead?: string;
  /** The heading's level. */
  as?: 'h2' | 'h3';
  /** Everything is there: add this source. */
  onAdd: (draft: SourceDraft) => void;
  /** "Enter the details myself", with what the box holds so far. */
  onByHand: (draft: SourceDraft | null) => void;
  /** Under the buttons, in the same sheet. */
  children?: ReactNode;
  className?: string;
}

/**
 * The first thing on the Sources page and on a new user's Home: one box for whatever the provider
 * sent. It says what it recognised and asks only for what is missing. The host empties it with a
 * new `key` once the source is added; until then the text stays, also after a cancelled import.
 */
export function AddBox({ title, lead, as: Heading = 'h2', onAdd, onByHand, children, className }: AddBoxProps) {
  const { t } = useTranslation('sources');
  const box = usePasteBox();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();
  return (
    <form
      aria-labelledby={titleId}
      noValidate
      className={cn(SHEET, 'flex flex-col px-5 pt-5 pb-5 @2xl:px-8 @2xl:pt-7 @2xl:pb-7', className)}
      onSubmit={(e) => {
        e.preventDefault();
        const draft = box.take();
        if (draft && box.ready) onAdd(draft);
      }}
      data-testid="add-box"
    >
      <Heading id={titleId} className="text-title text-fg">
        {title}
      </Heading>
      <p className="mt-1 mb-4.5 max-w-[60rem] text-body text-pretty text-fg-muted">
        {lead ? `${lead} ` : ''}
        {t('addBoxLead')}
        {/* A finger has nothing to drop. */}
        <span className="pointer-coarse:hidden"> {t('addBoxDrop')}</span>
      </p>
      <PasteField box={box} fieldRef={fieldRef} />
      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-4">
        <Button
          type="submit"
          variant="primary"
          size="lg"
          icon={<Plus aria-hidden size={20} strokeWidth={2.5} />}
          disabled={!box.ready}
          className="max-sm:w-full"
          data-testid="add-box-submit"
        >
          {t('addSourceSubmit')}
        </Button>
        <div className="flex flex-wrap items-center gap-2">
          <ChooseFileButton box={box} />
          <Button icon={<PencilLine aria-hidden size={18} />} onClick={() => onByHand(box.take())} data-testid="sources-add">
            {t('addByHand')}
          </Button>
        </div>
        <p className="min-w-0 flex-[1_1_18rem] text-body-sm text-balance text-fg-muted">{t(isDesktop ? 'onboardPrivacyDesktop' : 'onboardPrivacyServer')}</p>
      </div>
      {children}
    </form>
  );
}
