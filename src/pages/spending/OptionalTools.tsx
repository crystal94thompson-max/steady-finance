import { useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Amount, EmptyState, Notice, StatusBadge } from '../../components/display';
import { DateInput, MoneyInput, SegmentedControl, Select, TextArea, TextInput } from '../../components/fields';
import { Modal } from '../../components/Modal';
import { PRIORITY_OPTIONS } from '../../db/entities';
import { repo } from '../../db/repository';
import type { PurchaseIdea, SpendingChallenge } from '../../db/types';
import { DuplicateError } from '../../finance/actions';
import type { FinanceData } from '../../finance/data';
import { budgetStatus, categoryTree, challengeProgress, hoursLeft, timeLeftLabel, waitLabel } from '../../finance/spending';
import { buyPurchaseIdea, decidePurchase, savePurchaseIdea } from '../../finance/spendingActions';
import { addDays, today as todayISO } from '../../lib/dates';
import { centsToDecimalString, parseMoney } from '../../lib/money';
import { useSettings } from '../../state/SettingsContext';
import { useToast } from '../../state/ToastContext';
import { accountOptions, CategoryDot, categoryName, defaultAccountId, mainCategoryOptions, useSpendingPrefs } from './spendingUi';
import { useUndoToast } from './TransactionDialogs';

// ---------------------------------------------------------------- purchases to think about

const QUESTIONS: Array<{ key: 'planned' | 'ownSimilar' | 'canWait' | 'fitsBudget'; text: string }> = [
  { key: 'planned', text: 'Was this planned?' },
  { key: 'ownSimilar', text: 'Do I already own something similar?' },
  { key: 'canWait', text: 'Can it wait?' },
  { key: 'fitsBudget', text: 'Does it fit my budget?' },
];
const ANSWERS = [{ value: '', label: 'Skip' }, { value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'unsure', label: 'Not sure' }] as const;

export function WaitListView({ data }: { data: FinanceData }) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<PurchaseIdea | null>(null);
  const [buying, setBuying] = useState<PurchaseIdea | null>(null);
  const ideas = data.purchaseIdeas.filter((i) => !i.archived);
  const waiting = ideas.filter((i) => i.status === 'waiting').sort((a, b) => hoursLeft(a) - hoursLeft(b));
  const decided = ideas.filter((i) => i.status !== 'waiting').sort((a, b) => (b.decidedOn ?? '').localeCompare(a.decidedOn ?? ''));
  const skippedTotal = decided.filter((i) => i.status === 'skipped').reduce((s, i) => s + i.priceCents, 0);
  return (
    <section className="stack" aria-labelledby="wait-heading">
      <div className="section-head">
        <h2 id="wait-heading" className="section-title">Thinking about buying</h2>
        <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>Add something</Button>
      </div>
      <p className="muted small">An optional pause before a purchase. Saving an item here records nothing and blocks nothing: you can buy it whenever you decide to.</p>
      {waiting.length === 0 ? (
        <Card><EmptyState icon="clock" title="Nothing on the list">When you feel like buying something, add it here with a waiting period, then decide later.</EmptyState></Card>
      ) : (
        <ul className="bill-cards">
          {waiting.map((i) => <IdeaCard key={i.id} idea={i} data={data} onEdit={() => setEditing(i)} onBuy={() => setBuying(i)} />)}
        </ul>
      )}
      {decided.length > 0 && (
        <CollapsibleSection title="Decided" storageId="spending-wait-decided" defaultOpen={false} headingLevel={3} meta={skippedTotal ? <>Chose not to buy: <Amount cents={skippedTotal} /></> : String(decided.length)}>
          <ul className="occ-payments">
            {decided.map((i) => (
              <li key={i.id}>
                <span>{i.item} · <Amount cents={i.priceCents} /> <span className="muted small">({i.status === 'bought' ? 'bought' : 'decided not to'}{i.decidedOn ? `, ${i.decidedOn}` : ''})</span></span>
                <span className="row">
                  {i.status === 'skipped' && <Button size="sm" variant="ghost" onClick={() => void decidePurchase(i.id, 'waiting')} aria-label={`Put ${i.item} back on the list`}>Put back on the list</Button>}
                  <Button size="sm" variant="ghost" onClick={() => void repo('purchaseIdeas').archive(i.id)} aria-label={`Remove ${i.item}`}>Remove</Button>
                </span>
              </li>
            ))}
          </ul>
        </CollapsibleSection>
      )}
      <IdeaDialog open={adding || editing !== null} idea={editing} data={data} onClose={() => { setAdding(false); setEditing(null); }} />
      <BuyDialog idea={buying} data={data} onClose={() => setBuying(null)} />
    </section>
  );
}

function IdeaCard({ idea, data, onEdit, onBuy }: { idea: PurchaseIdea; data: FinanceData; onEdit: () => void; onBuy: () => void }) {
  const { settings, date } = useSettings();
  const [prefs] = useSpendingPrefs();
  const { notify } = useToast();
  const left = hoursLeft(idea);
  const goal = data.goals.find((g) => g.id === idea.goalId);
  const category = data.categories.find((c) => c.id === idea.categoryId);
  const budget = category && !category.archived ? budgetStatus(category, data, { today: todayISO(), weekStartsOn: settings.weekStartsOn, warnAtBps: prefs.warnAtBps }) : null;
  const answered = QUESTIONS.filter((q) => idea.answers?.[q.key]);
  return (
    <li className="bill-card">
      <div className="bill-card-head">
        <h3 className="bill-card-title">{idea.item}</h3>
        <StatusBadge tone={left > 0 ? 'neutral' : 'success'} icon="clock">{timeLeftLabel(left)}</StatusBadge>
      </div>
      <p className="bill-card-amount"><Amount cents={idea.priceCents} /></p>
      <p className="muted small">Waiting {waitLabel(idea.waitHours)}{idea.intendedDate ? ` · thinking of ${date(idea.intendedDate)}` : ''}{idea.priority ? ` · ${idea.priority} priority` : ''}</p>
      {idea.reason && <p className="small">{idea.reason}</p>}
      {budget && budget.budgetedCents > 0 && <p className="small"><CategoryDot category={category} /> {category!.name}: <Amount cents={Math.max(0, budget.remainingCents)} /> left this period.</p>}
      {goal && <p className="small">Related goal: {goal.name} (<Amount cents={goal.savedCents} /> of <Amount cents={goal.targetCents} /> saved)</p>}
      {answered.length > 0 && <ul className="small idea-answers">{answered.map((q) => <li key={q.key}>{q.text} <strong>{ANSWERS.find((a) => a.value === idea.answers?.[q.key])?.label}</strong></li>)}</ul>}
      {idea.link && <p className="small"><a href={idea.link} target="_blank" rel="noreferrer noopener">Open link</a></p>}
      <div className="bill-card-actions">
        <Button size="sm" onClick={onBuy} aria-label={`I bought it: ${idea.item}`}>I bought it</Button>
        <Button size="sm" variant="ghost" onClick={() => void decidePurchase(idea.id, 'skipped').then(() => notify(`Okay. ${idea.item} is off the list.`, { tone: 'info' }))} aria-label={`Not buying ${idea.item}`}>Not buying</Button>
        <Button size="sm" variant="ghost" onClick={onEdit} aria-label={`Edit ${idea.item}`}>Edit</Button>
      </div>
    </li>
  );
}

function IdeaDialog({ open, idea, data, onClose }: { open: boolean; idea: PurchaseIdea | null; data: FinanceData; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title={idea ? `Edit ${idea.item}` : 'Something to think about'} description="Only the item, price and waiting period are needed. Nothing is recorded as spent." size="md">
      {open && <IdeaForm key={idea?.id ?? 'new'} idea={idea} data={data} onDone={onClose} />}
    </Modal>
  );
}

function IdeaForm({ idea, data, onDone }: { idea: PurchaseIdea | null; data: FinanceData; onDone: () => void }) {
  const [prefs] = useSpendingPrefs();
  const { notify } = useToast();
  const [item, setItem] = useState(idea?.item ?? '');
  const [price, setPrice] = useState(idea ? centsToDecimalString(idea.priceCents) : '');
  const [wait, setWait] = useState(String(idea?.waitHours ?? prefs.defaultWaitHours));
  const [customDays, setCustomDays] = useState('');
  const [reason, setReason] = useState(idea?.reason ?? '');
  const [priority, setPriority] = useState(idea?.priority ?? '');
  const [intendedDate, setIntendedDate] = useState(idea?.intendedDate ?? '');
  const [link, setLink] = useState(idea?.link ?? '');
  const [goalId, setGoalId] = useState(idea?.goalId ?? '');
  const [categoryId, setCategoryId] = useState(idea?.categoryId ?? '');
  const [answers, setAnswers] = useState<Record<string, string>>({ ...(idea?.answers ?? {}) });
  const [error, setError] = useState<string | null>(null);
  const waitOptions = [...new Set([...prefs.waitOptions, ...(idea ? [idea.waitHours] : [])])].sort((a, b) => a - b);
  const hours = wait === 'custom' ? Number(customDays) * 24 : Number(wait);
  const save = async () => {
    try {
      if (wait === 'custom' && !(Number(customDays) > 0)) return setError('Enter how many days to wait.');
      await savePurchaseIdea({
        item, priceCents: parseMoney(price), waitHours: hours, reason, priority: (priority || null) as PurchaseIdea['priority'], intendedDate: intendedDate || null, link: link.trim(),
        goalId: goalId || null, categoryId: categoryId || null, answers: Object.fromEntries(Object.entries(answers).filter(([, v]) => v)) as PurchaseIdea['answers'],
      }, idea?.id);
      notify(idea ? 'Saved.' : `${item.trim()} is on the list. Nothing was recorded as spent.`);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved.');
    }
  };
  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="form-grid">
        <TextInput label="Item" required value={item} onChange={(v) => { setItem(v); setError(null); }} />
        <MoneyInput label="Price" required value={price} onChange={(raw) => { setPrice(raw); setError(null); }} />
        <Select label="Waiting period" required value={wait} onChange={setWait} options={[...waitOptions.map((h) => ({ value: String(h), label: waitLabel(h) })), { value: 'custom', label: 'Custom' }]} />
        {wait === 'custom' && <TextInput label="Days to wait" inputMode="numeric" value={customDays} onChange={(v) => setCustomDays(v.replace(/\D/g, ''))} />}
        <Select label="Priority" value={priority} onChange={setPriority} options={PRIORITY_OPTIONS} placeholder="Not set" />
        <DateInput label="Thinking of buying on" value={intendedDate} onChange={setIntendedDate} />
        <Select label="Category" value={categoryId} onChange={setCategoryId} options={mainCategoryOptions(data.categories, categoryId)} placeholder="Not set" />
        <Select label="Related savings goal" value={goalId} onChange={setGoalId} options={data.goals.filter((g) => !g.archived).map((g) => ({ value: g.id, label: g.name }))} placeholder="None" />
        <TextInput label="Link" type="url" value={link} onChange={setLink} />
      </div>
      <TextArea label="Why I want it" value={reason} onChange={setReason} rows={2} />
      <fieldset className="stack-sm idea-questions">
        <legend className="section-subtitle">Questions to think about (optional)</legend>
        {QUESTIONS.map((q) => <SegmentedControl key={q.key} label={q.text} value={(answers[q.key] ?? '') as '' | 'yes' | 'no' | 'unsure'} onChange={(v) => setAnswers((a) => ({ ...a, [q.key]: v }))} options={[...ANSWERS]} />)}
      </fieldset>
      {error && <Notice tone="warning" title={error} />}
      <div className="form-actions">
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
        <Button variant="primary" type="submit">{idea ? 'Save' : 'Add to the list'}</Button>
      </div>
    </form>
  );
}

function BuyDialog({ idea, data, onClose }: { idea: PurchaseIdea | null; data: FinanceData; onClose: () => void }) {
  return (
    <Modal open={idea !== null} onClose={onClose} title="Record the purchase" description="This adds it to your spending. You can do this at any time." size="sm">
      {idea && <BuyForm key={idea.id} idea={idea} data={data} onDone={onClose} />}
    </Modal>
  );
}

function BuyForm({ idea, data, onDone }: { idea: PurchaseIdea; data: FinanceData; onDone: () => void }) {
  const [prefs] = useSpendingPrefs();
  const undoToast = useUndoToast();
  const [amount, setAmount] = useState(centsToDecimalString(idea.priceCents));
  const [accountId, setAccountId] = useState(defaultAccountId(data, prefs.preferredAccountId));
  const [categoryId, setCategoryId] = useState(idea.categoryId ?? '');
  const [when, setWhen] = useState(todayISO());
  const [error, setError] = useState<string | null>(null);
  const [dupe, setDupe] = useState(false);
  const save = async (allow = false) => {
    if (!accountId) return setError('Choose the account or card you paid with.');
    try {
      const { undo } = await buyPurchaseIdea(idea.id, { amountCents: parseMoney(amount) ?? 0, accountId, categoryId: categoryId || null, date: when, allowDuplicate: allow });
      undoToast(`Recorded ${idea.item}.`, undo);
      onDone();
    } catch (e) {
      if (e instanceof DuplicateError) setDupe(true);
      else setError(e instanceof Error ? e.message : 'That could not be saved.');
    }
  };
  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <MoneyInput label="Amount paid" required value={amount} onChange={(raw) => setAmount(raw)} />
      <Select label="Account" required value={accountId} onChange={setAccountId} options={accountOptions(data.accounts)} placeholder="Choose an account" />
      <Select label="Category" value={categoryId} onChange={setCategoryId} options={mainCategoryOptions(data.categories, categoryId)} placeholder="No category" />
      <DateInput label="Date" value={when} onChange={setWhen} />
      {dupe && <Notice tone="warning" title="An identical entry is already recorded" actions={<Button size="sm" onClick={() => void save(true)}>Add anyway</Button>} />}
      {error && <Notice tone="warning" title={error} />}
      <div className="form-actions">
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
        <Button variant="primary" type="submit">Record purchase</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- no-spend challenges

const DAY_TEXT = { 'no-spend': 'No spending', spent: 'Spent', today: 'Today, so far no spending', future: 'Still to come' } as const;

export function ChallengesView({ data }: { data: FinanceData }) {
  const { date } = useSettings();
  const [adding, setAdding] = useState(false);
  const today = todayISO();
  const challenges = data.spendingChallenges.filter((c) => !c.archived).sort((a, b) => b.startDate.localeCompare(a.startDate));
  const current = challenges.filter((c) => c.endDate >= today);
  const past = challenges.filter((c) => c.endDate < today);
  return (
    <section className="stack" aria-labelledby="ns-heading">
      <div className="section-head">
        <h2 id="ns-heading" className="section-title">No-spend challenges</h2>
        <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>Start a challenge</Button>
      </div>
      <p className="muted small">Pick the categories that count. Essentials you allow never break a day. A day with spending is just a day; your total and best streak stay.</p>
      {current.length === 0 && <Card><EmptyState icon="sparkle" title="No challenge running">Try a few days or a week without spending in one or two categories.</EmptyState></Card>}
      {current.map((c) => <ChallengeCard key={c.id} challenge={c} data={data} />)}
      {past.length > 0 && (
        <CollapsibleSection title="Earlier challenges" storageId="spending-past-challenges" defaultOpen={false} headingLevel={3} meta={String(past.length)}>
          <ul className="occ-payments">
            {past.map((c) => {
              const p = challengeProgress(c, data.transactions, data.categories, today);
              return <li key={c.id}><span>{c.name} <span className="muted small">({date(c.startDate)} – {date(c.endDate)})</span></span><span>{p.noSpendDays} of {p.totalDays} no-spend days · best streak {p.bestStreak}</span></li>;
            })}
          </ul>
        </CollapsibleSection>
      )}
      <ChallengeDialog open={adding} data={data} onClose={() => setAdding(false)} />
    </section>
  );
}

function ChallengeCard({ challenge, data }: { challenge: SpendingChallenge; data: FinanceData }) {
  const { date, settings } = useSettings();
  const { notify } = useToast();
  const p = challengeProgress(challenge, data.transactions, data.categories, todayISO());
  const counted = challenge.categoryIds.length ? challenge.categoryIds.map((id) => categoryName(id, data.categories)).join(', ') : 'All spending categories';
  const allowed = challenge.allowedCategoryIds.map((id) => categoryName(id, data.categories));
  const offset = (() => { const d = new Date(`${challenge.startDate}T00:00:00`).getDay(); return (d - settings.weekStartsOn + 7) % 7; })();
  return (
    <Card title={challenge.name} headingLevel={3} description={`${date(challenge.startDate)} – ${date(challenge.endDate)}`}
      actions={<Button size="sm" variant="ghost" onClick={() => void repo('spendingChallenges').update(challenge.id, { endDate: todayISO() < challenge.startDate ? challenge.startDate : todayISO() }).then(() => notify('Challenge ended. Your progress is kept.', { tone: 'info' }))}>End now</Button>}>
      <div className="grid grid-stats">
        <div className="stat-mini"><span className="muted small">No-spend days</span><strong>{p.noSpendDays} of {p.daysSoFar}</strong></div>
        <div className="stat-mini"><span className="muted small">Current streak</span><strong>{p.currentStreak} {p.currentStreak === 1 ? 'day' : 'days'}</strong></div>
        <div className="stat-mini"><span className="muted small">Best streak</span><strong>{p.bestStreak} {p.bestStreak === 1 ? 'day' : 'days'}</strong></div>
      </div>
      <div className="ns-weekdays" aria-hidden="true">
        {Array.from({ length: 7 }, (_, i) => <span key={i}>{['S', 'M', 'T', 'W', 'T', 'F', 'S'][(i + settings.weekStartsOn) % 7]}</span>)}
      </div>
      <ol className="ns-calendar" aria-label={`${challenge.name} day by day`}>
        {Array.from({ length: offset }, (_, i) => <li key={`pad-${i}`} className="ns-day ns-pad" aria-hidden="true" />)}
        {p.days.map((d) => (
          <li key={d.date} className={`ns-day ns-${d.state}`}>
            <span className="ns-date">{Number(d.date.slice(8))}</span>
            <span className="ns-mark" aria-hidden="true">{d.state === 'no-spend' ? '✓' : d.state === 'spent' ? '•' : ''}</span>
            <span className="visually-hidden">{date(d.date)}: {DAY_TEXT[d.state]}</span>
          </li>
        ))}
      </ol>
      <p className="small muted">Counts: {counted}.{allowed.length ? ` Allowed: ${allowed.join(', ')}.` : ''} Essential categories and entries marked essential never count.</p>
    </Card>
  );
}

function ChallengeDialog({ open, data, onClose }: { open: boolean; data: FinanceData; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Start a no-spend challenge" size="md">
      {open && <ChallengeForm data={data} onDone={onClose} />}
    </Modal>
  );
}

function ChallengeForm({ data, onDone }: { data: FinanceData; onDone: () => void }) {
  const { notify } = useToast();
  const [name, setName] = useState('No-spend week');
  const [start, setStart] = useState(todayISO());
  const [end, setEnd] = useState(addDays(todayISO(), 6));
  const [counted, setCounted] = useState<string[]>([]);
  const [allowed, setAllowed] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const cats = categoryTree(data.categories).map((n) => n.category);
  const toggle = (list: string[], set: (v: string[]) => void, id: string) => set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const save = async () => {
    if (!name.trim()) return setError('Give the challenge a name.');
    if (!end || end < start) return setError('The end date must be on or after the start.');
    await repo('spendingChallenges').create({ name: name.trim(), startDate: start, endDate: end, categoryIds: counted, allowedCategoryIds: allowed } as never);
    notify(`${name.trim()} has started.`);
    onDone();
  };
  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <TextInput label="Name" required value={name} onChange={setName} />
      <div className="form-grid">
        <DateInput label="Starts" required value={start} onChange={setStart} />
        <DateInput label="Ends" required value={end} onChange={setEnd} />
      </div>
      <fieldset className="stack-sm">
        <legend className="section-subtitle">Categories that count</legend>
        <p className="muted small">Leave all unticked to count every spending category.</p>
        {cats.map((c) => <label key={c.id} className="checkbox-row"><input type="checkbox" checked={counted.includes(c.id)} onChange={() => toggle(counted, setCounted, c.id)} />{c.name}</label>)}
      </fieldset>
      <fieldset className="stack-sm">
        <legend className="section-subtitle">Approved essentials (never break a day)</legend>
        {cats.map((c) => <label key={c.id} className="checkbox-row"><input type="checkbox" checked={allowed.includes(c.id) || Boolean(c.isEssential)} disabled={Boolean(c.isEssential)} onChange={() => toggle(allowed, setAllowed, c.id)} />{c.name}{c.isEssential ? ' (essential)' : ''}</label>)}
      </fieldset>
      {error && <Notice tone="warning" title={error} />}
      <div className="form-actions">
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
        <Button variant="primary" type="submit">Start</Button>
      </div>
    </form>
  );
}
