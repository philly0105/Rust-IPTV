import './states.css';

import type { ReactElement, ReactNode } from 'react';

import { Button } from '@/ui';

/**
 * A way forward in an empty or error panel. Its button carries `data-svc="action"` with
 * `data-variant="primary"` (an empty panel's `action`, an error panel's `retry`) or `"secondary"`
 * (the other one): the hooks a look styles buttons by everywhere in the kit.
 */
export interface PanelAction {
  label: string;
  onClick(): void;
}

export interface PageSkeletonProps {
  /** 'home': a banner and rows. 'grid': a title line and a grid of posters. */
  variant?: 'home' | 'grid';
  /** Accessible name of the busy region ("Loading"). Omit when another element already announces it. */
  label?: string;
  className?: string;
}

const ROW_CARDS = 7;

/**
 * The page area while a look or a page's first data loads: the shapes of the page to come, in the
 * look's skeleton colours. Shimmer runs only where motion is allowed.
 */
export function PageSkeleton({ variant = 'home', label, className }: PageSkeletonProps): ReactElement {
  return (
    <div
      data-svc="page-skeleton"
      data-variant={variant}
      className={className}
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-busy="true"
      aria-hidden={label ? undefined : true}
    >
      {variant === 'home' ? (
        <>
          <div data-svc="skeleton-hero">
            <div data-svc="skeleton-hero-copy">
              <span data-svc="skeleton-block" data-shape="title" />
              <span data-svc="skeleton-block" data-shape="line" />
              <span data-svc="skeleton-block" data-shape="line-short" />
              <span data-svc="skeleton-actions">
                <span data-svc="skeleton-block" data-shape="button" />
                <span data-svc="skeleton-block" data-shape="button" />
              </span>
            </div>
          </div>
          {[0, 1].map((row) => (
            <div key={row} data-svc="skeleton-row">
              <span data-svc="skeleton-block" data-shape="heading" />
              <div data-svc="skeleton-cards">
                {Array.from({ length: ROW_CARDS }, (_, i) => (
                  <span key={i} data-svc="skeleton-block" data-shape="card" />
                ))}
              </div>
            </div>
          ))}
        </>
      ) : (
        <div data-svc="skeleton-grid-page">
          <span data-svc="skeleton-block" data-shape="heading" />
          <div data-svc="skeleton-grid">
            {Array.from({ length: 18 }, (_, i) => (
              <span key={i} data-svc="skeleton-block" data-shape="card" />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export interface EmptyPanelProps {
  title: string;
  description?: ReactNode;
  /** The way forward (another language, the Home tab, leaving the takeover). */
  action?: PanelAction;
  /** A second way out, drawn like the error panel's second action so one look's "Exit" is one control. */
  secondaryAction?: PanelAction;
  /** A Lucide icon at size 24 or 28, drawn in the look's accent mark. */
  icon?: ReactNode;
  /** 'page' centres in the page area; 'inline' sits in a row's place. */
  size?: 'page' | 'inline';
  className?: string;
}

/** Nothing to show here, with the way forward. Takes every word through props. */
export function EmptyPanel({ title, description, action, secondaryAction, icon, size = 'page', className }: EmptyPanelProps): ReactElement {
  return (
    <section data-svc="empty-panel" data-size={size} className={className} aria-label={title}>
      {icon && (
        <div data-svc="panel-icon" aria-hidden>
          {icon}
        </div>
      )}
      <h2 data-svc="panel-title">{title}</h2>
      {description && <p data-svc="panel-description">{description}</p>}
      {(action || secondaryAction) && (
        <div data-svc="panel-actions">
          {action && (
            <Button variant="primary" onClick={action.onClick} data-svc="action" data-variant="primary">
              {action.label}
            </Button>
          )}
          {secondaryAction && (
            <Button variant="secondary" onClick={secondaryAction.onClick} data-svc="action" data-variant="secondary">
              {secondaryAction.label}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

export interface ErrorPanelProps {
  title: string;
  description?: ReactNode;
  retry?: PanelAction & { busy?: boolean };
  /** Another way out besides Retry (leave the takeover). */
  action?: PanelAction;
  icon?: ReactNode;
  size?: 'page' | 'inline';
  className?: string;
}

/** Something failed: what happened, Retry, and another way out. Announced as an alert. */
export function ErrorPanel({ title, description, retry, action, icon, size = 'page', className }: ErrorPanelProps): ReactElement {
  return (
    <section data-svc="error-panel" data-size={size} className={className} role="alert">
      {icon && (
        <div data-svc="panel-icon" aria-hidden>
          {icon}
        </div>
      )}
      <h2 data-svc="panel-title">{title}</h2>
      {description && <p data-svc="panel-description">{description}</p>}
      {(retry || action) && (
        <div data-svc="panel-actions">
          {retry && (
            <Button variant="primary" onClick={retry.onClick} loading={retry.busy} data-svc="action" data-variant="primary">
              {retry.label}
            </Button>
          )}
          {action && (
            <Button variant="secondary" onClick={action.onClick} data-svc="action" data-variant="secondary">
              {action.label}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
