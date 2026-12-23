/**
 * The development gallery of the streaming kit and its looks (`/streaming/preview/:serviceId`,
 * `?state=ready|loading|empty|error`). It shows a look's chrome around every gallery section, from
 * fixture data only: no RPC, no network, artwork drawn in the page. Registered only in development
 * builds, outside the shell, so nothing of the app's own frame sits around the look.
 *
 * `/streaming/preview/_default` shows the reference look itself, so the kit's own parts can be
 * seen with no service look on top. It wears a service's name (`?brand=<service id>`, the first
 * service by default), as it does when it stands in for a missing look.
 */

import { Component, useLayoutEffect, useMemo, useState, type ErrorInfo, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';

import { isServiceId, SERVICE_IDS, SERVICE_NAMES, type ServiceId } from '@/api/types';
import { PHONE_QUERY } from '@/shell/navigation';
import { useMediaQuery } from '@/shell/useMediaQuery';
import { toast, ToastViewport } from '@/ui';

import { ServiceChrome } from '../chrome/ServiceChrome';
import type { ChromeNavItem } from '../chrome/types';
import { ServiceThemeProvider, useLoadedTheme } from '../loader/context';
import { isReferenceTheme } from '../loader/load';
import type { ServiceTheme } from '../theme';
import { PageSkeleton } from '../states/States';
import { GALLERY_STATES, type GalleryContext, type GallerySection, type GalleryState } from './types';

const SECTION_MODULES = import.meta.glob<{ section?: GallerySection }>('./sections/*.tsx', { eager: true });

function isSection(value: unknown): value is GallerySection {
  if (typeof value !== 'object' || value === null) return false;
  const s = value as Partial<Record<keyof GallerySection, unknown>>;
  return typeof s.id === 'string' && typeof s.title === 'string' && typeof s.order === 'number' && typeof s.render === 'function';
}

/** Every section file's export, by order; a file without a usable `section` is skipped. */
export function gallerySections(): GallerySection[] {
  return Object.values(SECTION_MODULES)
    .map((m) => m.section)
    .filter(isSection)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

function parseState(value: string | null): GalleryState {
  return GALLERY_STATES.find((s) => s === value) ?? 'ready';
}

/** The gallery id that shows the reference look, the folder name of `services/_default`. */
export const REFERENCE_GALLERY_ID = '_default';

/** The look's attributes on <html> while the gallery shows, as the takeover sets them; the app's own come back after. */
function useDocumentLook(service: string | null): void {
  useLayoutEffect(() => {
    if (!service) return;
    const html = document.documentElement;
    const saved = { service: html.getAttribute('data-service'), theme: html.getAttribute('data-theme'), oled: html.getAttribute('data-oled') };
    html.setAttribute('data-service', service);
    html.setAttribute('data-theme', 'dark');
    html.removeAttribute('data-oled');
    return () => {
      const put = (name: string, value: string | null) => (value === null ? html.removeAttribute(name) : html.setAttribute(name, value));
      put('data-service', saved.service);
      put('data-theme', saved.theme);
      put('data-oled', saved.oled);
    };
  }, [service]);
}

interface BoundaryProps {
  id: string;
  children: ReactNode;
}

/** One broken section shows its error in place instead of blanking the whole gallery. */
class SectionBoundary extends Component<BoundaryProps, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Shown in place by render(); nothing to report from a development page.
  }

  override render() {
    if (this.state.error) {
      return (
        <p role="alert" data-gallery-section-error={this.props.id} className="rounded-lg border border-edge bg-surface px-4 py-3 text-sm text-danger">
          Section "{this.props.id}" failed to render: {this.state.error.message}
        </p>
      );
    }
    return this.props.children;
  }
}

export function GalleryPage() {
  const { serviceId } = useParams();
  const [params] = useSearchParams();
  const reference = serviceId === REFERENCE_GALLERY_ID;
  const brand = params.get('brand');
  const service = reference ? (isServiceId(brand) ? brand : SERVICE_IDS[0]) : isServiceId(serviceId) ? serviceId : null;
  // The reference look's tokens match any `data-service`, and no service look's rules match this one.
  useDocumentLook(reference ? REFERENCE_GALLERY_ID : service);
  if (!service) {
    return (
      <main className="grid h-dvh place-items-center bg-bg p-6 text-fg">
        <h1 className="text-title">
          No service called "{serviceId}". Use one of the twelve service ids, or {REFERENCE_GALLERY_ID} for the reference look.
        </h1>
      </main>
    );
  }
  return reference ? <ReferenceGallery service={service} /> : <ServiceGallery service={service} />;
}

function ServiceGallery({ service }: { service: ServiceId }) {
  const { theme } = useLoadedTheme(service);
  return <Gallery service={service} theme={theme} reference={!!theme && isReferenceTheme(theme)} />;
}

/** The reference look in `service`'s reference brand, loaded straight from its folder. */
function ReferenceGallery({ service }: { service: ServiceId }) {
  const [theme, setTheme] = useState<ServiceTheme | null>(null);
  useLayoutEffect(() => {
    let live = true;
    void Promise.all([import('../../services/_default'), import('../../services/_default/brand')]).then(([look, brand]) => {
      if (live) setTheme(look.referenceTheme(brand.referenceBrand(service)));
    });
    return () => {
      live = false;
    };
  }, [service]);
  return <Gallery service={service} theme={theme} reference referenceOnly />;
}

const NAV: readonly { id: ChromeNavItem['id']; label: string }[] = [
  { id: 'home', label: 'Home' },
  { id: 'series', label: 'Series' },
  { id: 'movies', label: 'Movies' },
  { id: 'my-list', label: 'My List' },
];

interface GalleryProps {
  service: ServiceId;
  theme: ServiceTheme | null;
  /** The reference look is on show. */
  reference: boolean;
  /** It was asked for by name (`_default`), not standing in for a missing look. */
  referenceOnly?: boolean;
}

function Gallery({ service, theme, reference, referenceOnly = false }: GalleryProps) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const phone = useMediaQuery(PHONE_QUERY);
  const [query, setQuery] = useState('');
  const state = parseState(params.get('state'));
  const at = params.get('nav') ?? 'home';
  const name = SERVICE_NAMES[service];
  const sections = useMemo(gallerySections, []);

  const linkWith = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    next.set(key, value);
    return `?${next.toString()}`;
  };
  const nav: ChromeNavItem[] = NAV.map((n) => ({ ...n, to: linkWith('nav', n.id), current: at === n.id }));

  const body = !theme ? (
    <PageSkeleton label="Loading the look" />
  ) : (
    <ServiceThemeProvider theme={theme}>
      <ServiceChrome
        service={service}
        nav={nav}
        search={{
          value: query,
          onChange: setQuery,
          onSubmit: (q) => toast({ title: `Search ${name} for "${q}"`, variant: 'info' }),
          label: `Search ${name}`,
          placeholder: 'Titles, people, genres',
          current: at === 'search',
          to: linkWith('nav', 'search'),
        }}
        exit={{ label: 'Exit preview', onClick: () => (window.history.length > 1 ? navigate(-1) : navigate('/')) }}
        labels={{ navigation: `${name} sections`, back: 'Back', search: 'Search' }}
        phone={phone}
      >
        <div data-gallery-scroller="" className="h-full overflow-x-clip overflow-y-auto">
          <GalleryIntro service={service} reference={reference} referenceOnly={referenceOnly} state={state} linkWith={linkWith} />
          <div className="flex flex-col gap-14 pb-16">
            {sections.map((s) => (
              <section
                key={s.id}
                id={s.id}
                data-gallery-section={s.id}
                aria-labelledby={`gallery-${s.id}`}
                className="flex min-w-0 flex-col gap-4"
              >
                <h2 id={`gallery-${s.id}`} className="px-(--page-gutter) text-title-sm text-fg-muted">
                  {s.title}
                </h2>
                <SectionBoundary id={s.id}>{s.render({ service, theme, state, phone } satisfies GalleryContext)}</SectionBoundary>
              </section>
            ))}
          </div>
        </div>
      </ServiceChrome>
    </ServiceThemeProvider>
  );

  return (
    <div data-streaming-gallery={referenceOnly ? REFERENCE_GALLERY_ID : service} className="flex h-dvh min-h-0 flex-col overflow-hidden bg-bg font-sans text-fg">
      <h1 className="sr-only">{referenceOnly ? 'Reference look gallery' : `${name} look gallery`}</h1>
      {body}
      <ToastViewport />
    </div>
  );
}

function GalleryIntro({
  service,
  reference,
  referenceOnly,
  state,
  linkWith,
}: {
  service: ServiceId;
  reference: boolean;
  referenceOnly: boolean;
  state: GalleryState;
  linkWith: (key: string, value: string) => string;
}) {
  return (
    <div
      data-gallery-intro=""
      className="mb-10 flex flex-col gap-4 bg-[linear-gradient(160deg,var(--color-surface-3),var(--color-bg)_70%)] px-(--page-gutter) pt-[calc(var(--svc-top-bar-offset,0px)+2rem)] pb-8"
    >
      <p className="max-w-[40rem] text-body text-fg-muted">
        {referenceOnly
          ? `The reference look: the kit's own parts with no service look on top, wearing ${SERVICE_NAMES[service]}'s name as it does when it stands in for a missing look. Everything below is drawn from fixture data.`
          : reference
          ? `${SERVICE_NAMES[service]} has no look of its own yet, so the reference look stands in. Everything below is drawn from fixture data.`
          : `The ${SERVICE_NAMES[service]} look. Everything below is drawn from fixture data.`}
      </p>
      <nav aria-label="Content state" className="flex flex-wrap gap-2">
        {GALLERY_STATES.map((s) => (
          <Link
            key={s}
            to={linkWith('state', s)}
            aria-current={s === state ? 'true' : undefined}
            className="inline-flex h-8 items-center rounded-md border border-edge px-3 text-sm text-fg-muted hover:bg-hover hover:text-fg aria-[current=true]:bg-selected aria-[current=true]:text-fg"
          >
            {s}
          </Link>
        ))}
      </nav>
    </div>
  );
}
