import { useCallback, useState, type ReactNode } from 'react';

import { ChannelLogo, measureLogo, type LogoReading } from '@/features/live/components/ChannelLogo';
import { cn, gateImage, identTones, nameSeed, Poster, useArtSeed, useImageChain } from '@/ui';

export interface IdentProps {
  /** The channel's name: the tint of one with no logo. */
  name: string;
  logo?: string | null | undefined;
  /** Drawn large and faint for a channel with no logo. */
  number?: number | null | undefined;
  sourceId?: string | undefined;
  /**
   * Across the top of a page, with the logo at the inline end, clear of the words. `--ident-at` is how far
   * down its middle is, `--ident-h` how tall it may be where the page gives it less than the picture has.
   */
  hero?: boolean;
  /** Without the logo, for a card that shows it elsewhere: the colour alone. */
  bare?: boolean;
  /** Classes for the place the logo fills on a card with words over it. In the middle without. */
  logoAt?: string | undefined;
  className?: string;
}

/** The most a small logo is blown up: past it, it only gets blurry. */
const LOGO_GROWTH = 2.5;

function IdentLogo({ src, sourceId, hero, placed }: { src: string; sourceId?: string | undefined; hero: boolean; /** In a place of its own, which it fills. */ placed: boolean }) {
  const image = useImageChain([src], sourceId, hero ? 512 : 224);
  const { url } = image;
  const [seen, setSeen] = useState<{ url: string; ratio: number; height: number; reading: LogoReading } | null>(null);
  // At the top of a page it loads at once. On a card it takes its turn with every other picture
  // (imageGate.ts sets the `src`), and a card that is only flung past asks for nothing.
  const gate = useCallback((el: HTMLImageElement | null) => (el && url ? gateImage(el, url, hero) : undefined), [url, hero]);
  if (!url) return null;
  const known = seen?.url === url ? seen : null;
  // The box is the logo's own shape, so its corners and its plate are the logo's.
  const height = known && Math.round(known.height * LOGO_GROWTH);
  const [most, wide] = placed ? [100, 100] : [66, 50];
  return (
    <img
      key={url}
      ref={gate}
      alt=""
      draggable={false}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={image.onError}
      onLoad={(e) => {
        const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
        setSeen({ url, ratio: w && h ? w / h : 1, height: h || 224, reading: measureLogo(e.currentTarget) });
      }}
      style={
        known
          ? { aspectRatio: String(known.ratio), height: hero ? `min(17vw, 34vh, var(--ident-h, 34vh), ${34 / known.ratio}vw, ${height}px)` : `min(${most}cqh, ${wide / known.ratio}cqw, ${height}px)` }
          : undefined
      }
      className={cn(
        'object-contain',
        !known && 'size-full opacity-0',
        known?.reading.solid && 'rounded-[min(12%,1.25rem)]',
        // Dark ink on nothing would sink into the card, so it gets a light plate, as in every list.
        known?.reading.plate === 'light' && 'rounded-md bg-white/92 p-[3%]',
      )}
    />
  );
}

/**
 * A channel's own card, for what has no picture of its own: its logo on the logo's colour, lit from
 * one corner, as a station ident is. The colour comes from the logo through the image cache, and
 * from the name while there is none.
 */
export function Ident({ name, logo, number, sourceId, hero = false, bare = false, logoAt, className }: IdentProps) {
  const read = useArtSeed(logo, sourceId);
  // Until the logo has been read the card stays plain: a tint that turned into another looked like a fault.
  const tones = logo && read === undefined ? null : identTones(read ?? nameSeed(name));
  return (
    <span
      aria-hidden
      data-ident=""
      className={cn('absolute inset-0 block overflow-hidden bg-surface-2 [container-type:size]', className)}
      style={
        tones
          ? {
              background: hero
                ? `radial-gradient(90% 120% at 74% 20%, ${tones[0]}, ${tones[1]} 72%)`
                : `radial-gradient(120% 130% at 25% 0%, ${tones[0]}, ${tones[1]} 78%)`,
            }
          : undefined
      }
    >
      {bare ? null : logo ? (
        <span
          className={cn(
            'absolute flex items-center',
            hero
              ? 'end-[9vw] top-[var(--ident-at,38%)] -translate-y-1/2 justify-end max-sm:start-0 max-sm:end-0 max-sm:justify-center'
              : (logoAt && cn('[container-type:size]', logoAt)) || 'inset-0 justify-center',
          )}
        >
          <IdentLogo src={logo} sourceId={sourceId} hero={hero} placed={!!logoAt} />
        </span>
      ) : number ? (
        <span
          className={cn(
            'absolute leading-[0.8] font-bold tracking-[-0.06em] text-white/16 tabular',
            hero ? 'end-[5vw] top-[var(--ident-at,40%)] -translate-y-1/2 text-[min(26vw,52vh,calc(var(--ident-h,52vh)*1.35))]' : 'end-[6%] top-1/2 -translate-y-1/2 text-[length:44cqh]',
          )}
        >
          {number}
        </span>
      ) : null}
    </span>
  );
}

export interface ShotProps extends Omit<IdentProps, 'hero' | 'bare' | 'logoAt' | 'className'> {
  /** The programme's own picture, when the guide has one. */
  still?: string | null | undefined;
  /** CSS px it is drawn at. */
  width?: number;
  className?: string;
  children?: ReactNode;
}

/**
 * The channel's logo in a corner of a {@link Shot} (its child), because a programme's picture could be any
 * channel's. It goes while the shot is the channel's own card, which shows the logo already.
 */
export function ShotLogo({ name, logo, sourceId, size, className }: Pick<ShotProps, 'name' | 'logo' | 'sourceId'> & { size: number; className?: string }) {
  if (!logo) return null;
  return <ChannelLogo src={logo} name={name} size={size} sourceId={sourceId} className={cn('absolute rounded-[28%] group-has-data-ident/shot:hidden', className)} />;
}

/** A small 16:9 still of what a channel airs: the programme's picture, or the channel's own card. */
export function Shot({ still, name, logo, number, sourceId, width, className, children }: ShotProps) {
  return (
    <Poster
      src={still}
      sourceId={sourceId}
      alt=""
      label={name}
      aspect="wide"
      width={width}
      fallback={<Ident name={name} logo={logo} number={number} sourceId={sourceId} />}
      className={cn('group/shot bg-hover after:hidden', className)}
    >
      {children}
    </Poster>
  );
}
