import { Link } from 'react-router-dom';
import { EmptyState, PageHeader } from '../components/display';

export function NotFoundPage() {
  return (
    <div className="page stack">
      <PageHeader title="Page not found" />
      <EmptyState icon="info" title="This page does not exist" action={<Link className="btn btn-primary btn-md" to="/">Go to Dashboard</Link>}>
        The link may be out of date. Nothing has been changed.
      </EmptyState>
    </div>
  );
}
