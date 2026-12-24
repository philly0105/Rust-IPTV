import { useTranslation } from 'react-i18next';

import type { CatchupOverrideType } from '@/api/types';
import { Input, Select, type SelectOption } from '@/ui';

import { CATCHUP_DAYS_MAX, CATCHUP_OVERRIDE_TYPES, CATCHUP_TEMPLATE_MAX, type CatchupDraft, type DraftErrors } from '../lib/draft';
import { Field } from './Field';
import { Disclosure } from './parts';

function isOverrideType(v: string): v is CatchupOverrideType {
  return CATCHUP_OVERRIDE_TYPES.some((t) => t === v);
}

/**
 * Guide slice: catch-up override for every live channel of an M3U source. Collapsed unless an
 * override is set or a field has an error, like the request headers above it.
 */
export function CatchupOverrideFields({
  value,
  onChange,
  errors,
  disabled,
}: {
  value: CatchupDraft;
  onChange: (next: CatchupDraft) => void;
  errors: DraftErrors;
  disabled?: boolean;
}) {
  const { t } = useTranslation('sources');
  const templateError = errors['m3u.catchup.template'];
  const daysError = errors['m3u.catchup.days'];
  const hasError = Boolean(templateError || daysError);
  const options: SelectOption[] = [
    { value: '', label: t('catchupTypePlaylist') },
    { value: 'default', label: t('catchupTypeDefault') },
    { value: 'append', label: t('catchupTypeAppend') },
    { value: 'shift', label: t('catchupTypeShift') },
    { value: 'flussonic', label: t('catchupTypeFlussonic') },
    { value: 'xc', label: t('catchupTypeXc') },
    { value: 'none', label: t('catchupTypeNone') },
  ];
  const fieldsOn = value.type !== '' && value.type !== 'none';
  return (
    <Disclosure label={t('catchupOverride')} note={value.type !== '' ? t('catchupOverrideSet') : undefined} open={value.type !== '' || hasError} testId="catchup-override">
      <p className="text-body-sm text-fg-muted">{t('catchupOverrideHint')}</p>
      <Select
        label={t('catchupType')}
        options={options}
        value={value.type}
        disabled={disabled}
        onValueChange={(v) => onChange({ ...value, type: isOverrideType(v) ? v : '' })}
        data-testid="catchup-type"
      />
      {fieldsOn ? (
        <>
          <Field
            label={t('catchupTemplate')}
            optional
            optionalLabel={t('optional')}
            hint={t('catchupTemplateHint')}
            error={templateError ? t(templateError, { max: CATCHUP_TEMPLATE_MAX }) : null}
          >
            {(p) => (
              <Input
                {...p}
                value={value.template}
                disabled={disabled}
                autoComplete="off"
                spellCheck={false}
                dir="ltr"
                maxLength={CATCHUP_TEMPLATE_MAX}
                placeholder="?utc={utc}&lutc={lutc}"
                onChange={(e) => onChange({ ...value, template: e.target.value })}
                data-testid="catchup-template"
              />
            )}
          </Field>
          <Field
            label={t('catchupDays')}
            optional
            optionalLabel={t('optional')}
            hint={t('catchupDaysHint')}
            error={daysError ? t(daysError, { max: CATCHUP_DAYS_MAX }) : null}
          >
            {(p) => (
              <Input
                {...p}
                value={value.days}
                disabled={disabled}
                inputMode="numeric"
                autoComplete="off"
                className="w-28"
                placeholder="7"
                onChange={(e) => onChange({ ...value, days: e.target.value })}
                data-testid="catchup-days"
              />
            )}
          </Field>
        </>
      ) : null}
    </Disclosure>
  );
}
