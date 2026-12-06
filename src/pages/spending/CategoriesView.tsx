import { useState } from 'react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { Amount, EmptyState, Notice, StatusBadge } from '../../components/display';
import { Select, TextInput } from '../../components/fields';
import { RecordFormModal } from '../../components/RecordForm';
import { CATEGORY_COLOR_OPTIONS, ENTITIES } from '../../db/entities';
import { repo } from '../../db/repository';
import type { Category } from '../../db/types';
import type { FinanceData } from '../../finance/data';
import { budgetAmount, categoryTree, DEFAULT_SPENDING_CATEGORIES, PERIOD_LABELS } from '../../finance/spending';
import { addDefaultCategories, archiveCategory, createCategory, moveCategory } from '../../finance/spendingActions';
import { useToast } from '../../state/ToastContext';
import { CategoryDot } from './spendingUi';
import { useUndoToast } from './TransactionDialogs';

export function CategoriesView({ data }: { data: FinanceData }) {
  const { notify } = useToast();
  const undoToast = useUndoToast();
  const [edit, setEdit] = useState<Category | null>(null);
  const [addingUnder, setAddingUnder] = useState<string | null>(null);
  const tree = categoryTree(data.categories);
  const archived = data.categories.filter((c) => c.archived && c.kind === 'expense');
  const names = new Set(data.categories.filter((c) => !c.archived).map((c) => c.name.toLowerCase()));
  const missingDefaults = DEFAULT_SPENDING_CATEGORIES.filter((d) => !names.has(d.name.toLowerCase())).length;
  const used = (id: string) => data.transactions.filter((t) => !t.archived && (t.categoryId === id || t.subcategoryId === id)).length;

  const archive = async (c: Category) => {
    const undo = await archiveCategory(c.id);
    undoToast(`Archived ${c.name}. Its ${used(c.id)} past ${used(c.id) === 1 ? 'entry keeps' : 'entries keep'} the category.`, undo);
  };

  return (
    <section className="stack" aria-labelledby="cats-heading">
      <div className="section-head">
        <h2 id="cats-heading" className="section-title">Spending categories</h2>
        {missingDefaults > 0 && (
          <Button onClick={() => void addDefaultCategories().then((n) => notify(n ? `Added ${n} suggested categories. Rename or archive any you do not need.` : 'You already have them all.'))}>
            Add suggested categories ({missingDefaults})
          </Button>
        )}
      </div>
      <p className="muted small">Rename, reorder, colour or archive any category. Archiving hides it from new entries; past entries keep their category.</p>
      <NewCategory parentId={null} onDone={() => undefined} />
      {tree.length === 0 ? (
        <Card><EmptyState icon="list" title="No spending categories yet">Add your own, or start with the suggested list (Groceries, Dining out, Transportation and more). No budgets are set until you choose to.</EmptyState></Card>
      ) : (
        <ul className="cat-tree">
          {tree.map(({ category: c, children }, i) => (
            <li key={c.id} className="card cat-node">
              <CategoryLine category={c} first={i === 0} last={i === tree.length - 1} count={used(c.id)} onEdit={setEdit} onArchive={archive} />
              {children.length > 0 && (
                <ul className="cat-children" aria-label={`Subcategories of ${c.name}`}>
                  {children.map((s, j) => <li key={s.id}><CategoryLine category={s} first={j === 0} last={j === children.length - 1} count={used(s.id)} onEdit={setEdit} onArchive={archive} /></li>)}
                </ul>
              )}
              {addingUnder === c.id ? <NewCategory parentId={c.id} parentName={c.name} onDone={() => setAddingUnder(null)} /> : (
                <Button size="sm" variant="ghost" icon="plus" onClick={() => setAddingUnder(c.id)} aria-label={`Add subcategory to ${c.name}`}>Add subcategory</Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {archived.length > 0 && (
        <CollapsibleSection title="Archived categories" storageId="spending-archived-cats" defaultOpen={false} headingLevel={3} meta={String(archived.length)}>
          <ul className="occ-payments">
            {archived.map((c) => (
              <li key={c.id}><span className="row-inline"><CategoryDot category={c} />{c.name} <span className="muted small">({used(c.id)} entries)</span></span>
                <Button size="sm" variant="ghost" icon="restore" onClick={() => void repo('categories').restore(c.id).then(() => notify(`Restored ${c.name}.`))} aria-label={`Restore ${c.name}`}>Restore</Button></li>
            ))}
          </ul>
        </CollapsibleSection>
      )}
      <RecordFormModal entity={ENTITIES.categories} record={edit ?? undefined} open={edit !== null} onClose={() => setEdit(null)} title={edit ? `Edit ${edit.name}` : ''} />
    </section>
  );
}

function CategoryLine({ category: c, first, last, count, onEdit, onArchive }: { category: Category; first: boolean; last: boolean; count: number; onEdit: (c: Category) => void; onArchive: (c: Category) => void }) {
  const budget = budgetAmount(c);
  return (
    <div className="cat-line">
      <span className="cat-line-name"><CategoryDot category={c} /><strong>{c.name}</strong></span>
      <span className="cat-line-meta small muted">
        {budget > 0 && <><Amount cents={budget} /> a {PERIOD_LABELS[c.budgetPeriod ?? 'monthly']}{c.rollover ? ', unused carries over' : ''} · </>}
        {count} {count === 1 ? 'entry' : 'entries'}
        {c.isEssential && <> · <StatusBadge tone="neutral">Essential</StatusBadge></>}
      </span>
      <span className="row cat-line-actions">
        <Button size="sm" variant="ghost" icon="chevronUp" disabled={first} onClick={() => void moveCategory(c.id, -1)} label={`Move ${c.name} up`} />
        <Button size="sm" variant="ghost" icon="chevronDown" disabled={last} onClick={() => void moveCategory(c.id, 1)} label={`Move ${c.name} down`} />
        <Button size="sm" variant="ghost" icon="edit" onClick={() => onEdit(c)} aria-label={`Edit ${c.name}`}>Edit</Button>
        <Button size="sm" variant="ghost" icon="archive" onClick={() => onArchive(c)} aria-label={`Archive ${c.name}`}>Archive</Button>
      </span>
    </div>
  );
}

function NewCategory({ parentId, parentName, onDone }: { parentId: string | null; parentName?: string; onDone: () => void }) {
  const { notify } = useToast();
  const [name, setName] = useState('');
  const [color, setColor] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    try {
      const c = await createCategory({ name, parentId, color: color || null });
      notify(`Added ${c.name}${parentName ? ` under ${parentName}` : ''}.`);
      setName('');
      setColor('');
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That could not be saved.');
    }
  };
  return (
    <form className="new-category" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <TextInput label={parentName ? `New subcategory of ${parentName}` : 'New category'} value={name} onChange={(v) => { setName(v); setError(null); }} placeholder={parentName ? 'e.g. Coffee' : 'e.g. Hobbies'} showOptional={false} />
      <Select label="Colour" value={color} onChange={setColor} options={CATEGORY_COLOR_OPTIONS} placeholder="No colour" />
      <Button type="submit" icon="plus">{parentName ? 'Add subcategory' : 'Add category'}</Button>
      {parentName && <Button variant="ghost" onClick={onDone}>Cancel</Button>}
      {error && <Notice tone="warning" title={error} />}
    </form>
  );
}
