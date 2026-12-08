import { CollapsibleSection } from '../../components/CollapsibleSection';
import { PageHeader } from '../../components/display';
import { SCHEMA_VERSION } from '../../db/database';
import { ActivityHistory } from './ActivityHistory';
import { DataSettings, DemoModeCard } from './DataSettings';
import { DisplaySettings } from './DisplaySettings';
import { ConsistencySettings, PersonalizationSettings, PrioritySettings } from './PersonalizationSettings';
import { FinancialPrioritiesSettings, NeedsConfirmation, PersonalSetupImport, ProfileSettings } from './PersonalSetup';
import { PrivacySettings } from './PrivacySettings';
import { ReminderSettings } from './ReminderSettings';

export function SettingsPage() {
  return (
    <div className="page stack">
      <PageHeader title="Settings" icon="settings" description="Changes save automatically." />
      <CollapsibleSection title="Profile and personal setup" storageId="settings-profile" defaultOpen={false}>
        <div className="stack">
          <ProfileSettings />
          <NeedsConfirmation />
          <PersonalSetupImport />
        </div>
      </CollapsibleSection>
      <CollapsibleSection title="Financial priorities" storageId="settings-fin-priorities" defaultOpen={false}>
        <FinancialPrioritiesSettings />
      </CollapsibleSection>
      <CollapsibleSection title="Display and comfort" storageId="settings-display">
        <DisplaySettings />
      </CollapsibleSection>
      <CollapsibleSection title="Personalization" storageId="settings-personal" defaultOpen={false}>
        <PersonalizationSettings />
      </CollapsibleSection>
      <CollapsibleSection title="Priorities and focus" storageId="settings-priorities" defaultOpen={false}>
        <PrioritySettings />
      </CollapsibleSection>
      <CollapsibleSection title="Progress and consistency" storageId="settings-consistency" defaultOpen={false} optional>
        <ConsistencySettings />
      </CollapsibleSection>
      <CollapsibleSection title="Reminders and checklists" storageId="settings-reminders" defaultOpen={false}>
        <ReminderSettings />
      </CollapsibleSection>
      <CollapsibleSection title="Privacy and security" storageId="settings-privacy" defaultOpen={false}>
        <PrivacySettings />
      </CollapsibleSection>
      <CollapsibleSection title="Data and backup" storageId="settings-data" defaultOpen={false}>
        <DataSettings />
      </CollapsibleSection>
      <CollapsibleSection title="Demo mode" storageId="settings-demo" defaultOpen={false} optional>
        <DemoModeCard />
      </CollapsibleSection>
      <CollapsibleSection title="Activity history" storageId="settings-activity" defaultOpen={false} optional>
        <ActivityHistory />
      </CollapsibleSection>
      <p className="muted small">Steady version {__APP_VERSION__} · database version {SCHEMA_VERSION} · all data stored on this device.</p>
    </div>
  );
}
