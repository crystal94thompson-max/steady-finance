import { Card } from '../../components/Card';
import { SegmentedControl, Select, TextInput, Toggle } from '../../components/fields';
import { useSettings } from '../../state/SettingsContext';
import { useEffect, useState } from 'react';

const CURRENCIES = [
  { value: 'USD', label: 'US dollar ($)' },
  { value: 'CAD', label: 'Canadian dollar ($)' },
  { value: 'AUD', label: 'Australian dollar ($)' },
  { value: 'NZD', label: 'New Zealand dollar ($)' },
  { value: 'GBP', label: 'British pound (£)' },
  { value: 'EUR', label: 'Euro (€)' },
];

const LOCALES = [
  { value: 'en-US', label: 'English (United States)' },
  { value: 'en-CA', label: 'English (Canada)' },
  { value: 'en-GB', label: 'English (United Kingdom)' },
  { value: 'en-AU', label: 'English (Australia)' },
  { value: 'en-NZ', label: 'English (New Zealand)' },
  { value: 'en-IE', label: 'English (Ireland)' },
];

export function DisplaySettings() {
  const { settings, update, money, date } = useSettings();
  const [name, setName] = useState(settings.displayName);
  useEffect(() => setName(settings.displayName), [settings.displayName]);

  return (
    <div className="stack">
      <Card title="Appearance" headingLevel={3}>
        <div className="stack">
          <SegmentedControl
            label="Theme"
            value={settings.theme}
            onChange={(theme) => update({ theme })}
            options={[
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
              { value: 'system', label: 'Match device' },
            ]}
          />
          <SegmentedControl
            label="Text size"
            value={settings.textSize}
            onChange={(textSize) => update({ textSize })}
            options={[
              { value: 'standard', label: 'Standard' },
              { value: 'large', label: 'Large' },
              { value: 'larger', label: 'Larger' },
            ]}
          />
          <SegmentedControl
            label="Spacing"
            value={settings.density}
            onChange={(density) => update({ density })}
            options={[
              { value: 'comfortable', label: 'Roomy' },
              { value: 'compact', label: 'Compact' },
            ]}
          />
          <SegmentedControl
            label="Motion and animation"
            value={settings.reduceMotion}
            onChange={(reduceMotion) => update({ reduceMotion })}
            options={[
              { value: 'system', label: 'Match device' },
              { value: 'on', label: 'Reduce' },
              { value: 'off', label: 'Normal' },
            ]}
          />
        </div>
      </Card>

      <Card title="About you" headingLevel={3}>
        <form
          className="row"
          style={{ alignItems: 'flex-end' }}
          onSubmit={(e) => {
            e.preventDefault();
            update({ displayName: name.trim() });
          }}
        >
          <div style={{ flex: '1 1 16rem' }}>
            <TextInput label="What should the app call you?" value={name} onChange={setName} help="Used in the greeting on the Dashboard." autoComplete="given-name" />
          </div>
          <button type="submit" className="btn btn-secondary btn-md" disabled={name.trim() === settings.displayName}>
            Save name
          </button>
        </form>
      </Card>

      <Card title="Money and dates" headingLevel={3} description={`Preview: ${money(123456)} · ${date('2026-03-14')}`}>
        <div className="form-grid">
          <Select label="Currency" showOptional={false} value={settings.currency} options={CURRENCIES} onChange={(currency) => update({ currency })} />
          <Select label="Number and date format" showOptional={false} value={settings.locale} options={LOCALES} onChange={(locale) => update({ locale })} />
          <Select
            label="Week starts on"
            showOptional={false}
            value={String(settings.weekStartsOn)}
            options={[
              { value: '0', label: 'Sunday' },
              { value: '1', label: 'Monday' },
            ]}
            onChange={(v) => update({ weekStartsOn: v === '1' ? 1 : 0 })}
          />
        </div>
      </Card>

      <Card title="Privacy on screen" headingLevel={3}>
        <Toggle
          label="Hide amounts"
          help="Blurs money amounts so people nearby cannot read them. Hover or focus an amount to see it. Also available from the eye button at the top."
          checked={settings.hideAmounts}
          onChange={(hideAmounts) => update({ hideAmounts })}
        />
      </Card>
    </div>
  );
}
