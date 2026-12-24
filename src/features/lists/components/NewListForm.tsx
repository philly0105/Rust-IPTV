/**
 * The "New list" field: name, Create, and the core's rules checked as the user
 * types (empty, too long, a name already taken, the 50-list limit).
 */

import { Plus } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';

import type { Channel, CustomList } from '@/api/types';

import { Button, cn, fieldClass } from '../deps';
import { useListActions } from '../hooks/useListActions';
import { MAX_LISTS, MAX_NAME, errorText, nameProblem } from '../lib/cache';

export interface NewListFormProps {
  lists: readonly CustomList[] | undefined;
  /** The new list starts with this channel. */
  channel?: Channel;
  /** The new list starts with these channels (a whole group); wins over `channel`. */
  channels?: readonly Channel[];
  /** The name the field starts with (a group's name). */
  initialName?: string;
  onCreated?(list: CustomList): void;
  autoFocus?: boolean;
  /** Said under the field until there is an error to say. */
  hint?: string;
  /** The form's id, where its Create button stands outside it (a dialog's foot); without one the button is beside the field. */
  formId?: string;
  className?: string;
}

export function NewListForm({ lists, channel, channels, initialName, onCreated, autoFocus, hint, formId, className }: NewListFormProps) {
  const { t } = useTranslation('lists');
  const actions = useListActions();
  const id = useId();
  const [name, setName] = useState(initialName ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const atLimit = (lists?.length ?? 0) >= MAX_LISTS;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (busy || atLimit) return;
    const problem = nameProblem(name, lists);
    if (problem) {
      setError(t(problem, { max: MAX_NAME }));
      return;
    }
    setBusy(true);
    try {
      const list = await actions.create(name, channels ?? channel);
      setName('');
      setError(null);
      onCreated?.(list);
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  if (atLimit) {
    return (
      <p className={cn('text-body-sm text-fg-muted', className)} role="note">
        {t('errorTooMany', { max: MAX_LISTS })}
      </p>
    );
  }

  return (
    <form id={formId} onSubmit={(e) => void submit(e)} className={cn('flex flex-col gap-1.5', className)} noValidate>
      <label htmlFor={id} className="sr-only">
        {t('newListName')}
      </label>
      <div className="flex items-stretch gap-2">
        <input
          id={id}
          value={name}
          maxLength={MAX_NAME * 2}
          autoComplete="off"
          spellCheck={false}
          data-autofocus={autoFocus ? '' : undefined}
          placeholder={t('newListName')}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? `${id}-says` : undefined}
          onChange={(e) => {
            setName(e.target.value);
            if (error) setError(null);
          }}
          className={fieldClass('md', 'min-w-0 flex-1')}
        />
        {!formId && (
          <Button type="submit" icon={<Plus aria-hidden size={16} />} loading={busy}>
            {t('create')}
          </Button>
        )}
      </div>
      {error ? (
        <p id={`${id}-says`} className="text-body-sm text-danger" role="alert">
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${id}-says`} className="text-body-sm text-fg-muted">
            {hint}
          </p>
        )
      )}
    </form>
  );
}
