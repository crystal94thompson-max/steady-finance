import type { HTMLAttributes, ReactNode } from 'react';

interface CardProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  tone?: 'default' | 'subtle' | 'blush' | 'sage';
  as?: 'section' | 'div' | 'article';
  headingLevel?: 2 | 3;
}

export function Card({ title, description, actions, tone = 'default', as: Tag = 'section', headingLevel = 2, className, children, ...rest }: CardProps) {
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <Tag className={`card card-${tone} ${className ?? ''}`} {...rest}>
      {(title || actions) && (
        <header className="card-header">
          <div className="stack-sm" style={{ gap: 'var(--space-1)' }}>
            {title && <Heading className="card-title">{title}</Heading>}
            {description && <p className="muted small">{description}</p>}
          </div>
          {actions && <div className="row">{actions}</div>}
        </header>
      )}
      {children}
    </Tag>
  );
}
