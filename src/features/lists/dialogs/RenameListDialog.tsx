/** A new name for one list, from its menu. "Manage lists" renames in place, next to the others. */

import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, Dialog, Input } from '../deps';
import { useListActions } from '../hooks/useListActions';
import { useLists } from '../hooks/useLists';
import { MAX_NAME, errorText, nameProblem } from '../lib/cache';

export function RenameListDialog({ listId, onClose }: { listId: string; onClose(): void }) {
  const { t } = useTranslation('lists');
  const lists = useLists();
  const actions = useListActions();
  const list = lists.data?.find((l) => l.id === listId);
  const form = useId();
  const [name, setName] = useState(list?.name ?? '');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  if (!list) return null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const problem = nameProblem(name, lists.data, list.id);
    if (problem) {
      setError(t(problem, { max: MAX_NAME }));
      return;
    }
    setBusy(true);
    try {
      if (await actions.rename(list, name)) onClose();
    } catch (err) {
      setError(errorText(err, t));
    }
    setBusy(false);
  };

  const title = t('renameLabel', { list: list.name });
  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      size="sm"
      testId="list-rename"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common:cancel')}
          </Button>
          <Button type="submit" form={form} variant="primary" loading={busy}>
            {t('common:save')}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={(e) => void submit(e)} noValidate>
        <Input
          value={name}
          onValueChange={(next) => {
            setName(next);
            setError(undefined);
          }}
          aria-label={title}
          hint={t('nameHint', { max: MAX_NAME })}
          error={error}
          maxLength={MAX_NAME * 2}
          autoComplete="off"
          spellCheck={false}
          data-autofocus=""
          onFocus={(e) => e.currentTarget.select()}
        />
      </form>
    </Dialog>
  );
}
