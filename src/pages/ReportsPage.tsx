import { Card } from '../components/Card';
import { EmptyState } from '../components/display';
import { ModulePage } from './ModulePlaceholder';

export function ReportsPage() {
  return (
    <ModulePage moduleId="reports">
      <Card>
        <EmptyState icon="chart" title="Reports are coming next">
          Once you have added a few weeks of records, this page will show simple summaries in plain language. Your data is already being saved in a way that will support them.
        </EmptyState>
      </Card>
    </ModulePage>
  );
}
