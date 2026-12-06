import { StatusBadge } from '../../components/display';
import type { PaycheckPrefs } from '../../db/settings';
import type { AllocationGroup, PaycheckAllocation } from '../../db/types';
import type { AllocationState } from '../../finance/allocations';
import type { FinanceData } from '../../finance/data';
import { PAYCHECK_STATUS_LABELS, type PaycheckStatus, type PaycheckView } from '../../finance/income';
import { useSettings } from '../../state/SettingsContext';

export { useUndoToast } from '../spending/TransactionDialogs';

/** Paycheck preferences and a setter that sends only what changed. */
export function usePaycheckPrefs(): [PaycheckPrefs & { savingsMode: 'one' | 'split' }, (changes: Partial<PaycheckPrefs>) => void] {
  const { settings, update } = useSettings();
  // How savings are shared out comes from the Savings settings.
  return [{ ...settings.paycheck, savingsMode: settings.savings.fundingMode }, (changes) => void update({ paycheck: changes })];
}

const STATUS_TONE: Record<PaycheckStatus, 'neutral' | 'info' | 'warning' | 'success'> = {
  upcoming: 'neutral', received: 'info', partial: 'warning', allocated: 'success', reconciled: 'success',
};
const STATUS_ICON = { upcoming: 'clock', received: 'info', partial: 'info', allocated: 'check', reconciled: 'check' } as const;

export function PaycheckStatusBadge({ status }: { status: PaycheckStatus }) {
  return <StatusBadge tone={STATUS_TONE[status]} icon={STATUS_ICON[status]}>{PAYCHECK_STATUS_LABELS[status]}</StatusBadge>;
}

/** "Job · Dec 4" */
export function paycheckTitle(p: PaycheckView, date: (d: string) => string): string {
  return `${p.name}, ${date(p.expectedDate)}`;
}

/** Where an allocation's money stands: held, a plan, or already used. */
export function allocationStateLabel(s: AllocationState | undefined, money: (c: number) => string): string {
  if (!s) return '';
  if (s.allocation.settledAt) return 'Done';
  if (s.usedCents >= s.allocation.amountCents) return 'Paid';
  const parts: string[] = [];
  if (s.reservedCents > 0) parts.push(`${money(s.reservedCents)} set aside`);
  if (s.plannedCents > 0) parts.push(`${money(s.plannedCents)} planned`);
  if (s.usedCents > 0) parts.push(`${money(s.usedCents)} paid`);
  if (s.extraCents > 0) parts.push(`${money(s.extraCents)} more than needed`);
  return parts.join(' · ');
}

export interface TargetOption { value: string; label: string; group: AllocationGroup; targetType: PaycheckAllocation['targetType']; targetId: string | null }

/** Everything an amount can be set aside for: bills, debts, envelopes and goals (value = "type:id"). */
export function targetOptions(data: FinanceData): TargetOption[] {
  const live = <T extends { archived: number }>(rows: T[]) => rows.filter((r) => !r.archived);
  return [
    ...live(data.bills).map((b) => ({ value: `bill:${b.id}`, label: `Bill: ${b.name}`, group: 'bills' as const, targetType: 'bill' as const, targetId: b.id })),
    ...live(data.debts).map((d) => ({ value: `debt:${d.id}`, label: `Debt: ${d.name}`, group: 'debts' as const, targetType: 'debt' as const, targetId: d.id })),
    ...live(data.envelopes).map((e) => ({
      value: `envelope:${e.id}`, label: `Envelope: ${e.name}`, targetType: 'envelope' as const, targetId: e.id,
      group: (e.purpose === 'buffer' ? 'buffer' : e.purpose === 'extra_debt' ? 'extra_debt' : e.purpose === 'sinking' ? 'savings' : e.essential ? 'essentials' : 'discretionary') as AllocationGroup,
    })),
    ...live(data.goals).map((g) => ({ value: `goal:${g.id}`, label: `Savings: ${g.name}`, group: 'savings' as const, targetType: 'goal' as const, targetId: g.id })),
  ];
}

export function accountName(data: FinanceData, id: string | null | undefined): string | null {
  return id ? data.accounts.find((a) => a.id === id)?.name ?? null : null;
}
