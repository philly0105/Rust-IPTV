import { useState, type ReactNode } from 'react';

import { ChannelLogo, measureLogo } from '@/features/live/components/ChannelLogo';
import { cn, identTones, nameSeed, Poster, useArtSeed, useImageChain } from '@/ui';

export interface IdentProps {
  /** The channel's name: the tint of one with no logo. */
  name: string;
  logo?: string | null | undefined;
  /** Drawn large and faint for a channel with no logo. */
  number?: number | null | undefined;
  sourceId?: string | undefined;
  /** Across the top of a page, with the logo at the inline end, clear of the words. */
  hero?: boolean;
  /** Without the logo, for a card that shows it elsewhere: the colour alone. */
  bare?: boolean;
  className?: string;
}

/** The most a small logo is blown up: past it, it only gets blurry. */
const LOGO_GROWTH = 2.5;

function IdentLogo({ src, sourceId, hero }: { src: string; sourceId?: string | undefined; hero: boolean }) {
  const image = useImageChain([src], sourceId, hero ? 512 : 224);
  const [seen, setSeen] = useState<{ url: string; height: number; plate: boolean } | null>(null);
  if (!image.url) return null;
  const known = seen?.url === image.url ? seen : null;
  return (
    <img
      key={image.url}
      src={image.url}
      alt=""
      draggable={false}
      decoding="async"
      loading={hero ? 'eager' : 'lazy'}
      referrerPolicy="no-referrer"
      onError={image.onError}
      onLoad={(e) => {
        const img = e.currentTarget;
        // Dark ink on nothing would sink into the card, so it gets a light plate, as in every list.
        setSeen({ url: image.url!, height: img.naturalHeight, plate: measureLogo(img).plate === 'light' });
      }}
      style={known ? { maxHeight: hero ? `min(17vw, 34vh, ${known.height * LOGO_GROWTH}px)` : `min(100%, ${known.height * LOGO_GROWTH}px)` } : undefined}
      className={cn('object-contain', hero ? 'h-[min(17vw,34vh)] max-w-[34vw]' : 'size-full', !known && 'opacity-0', known?.plate && 'rounded-md bg-white/92 p-[3%]')}
    />
  );
}

/**
 * A channel's own card, for what has no picture of its own: its logo on the logo's colour, lit from
 * one corner, as a station ident is. The colour comes from the logo through the image cache, and
 * from the name while there is none.
 */
export function Ident({ name, logo, number, sourceId, hero = false, bare = false, className }: IdentProps) {
  const read = useArtSeed(logo, sourceId);
  // Until the logo has been read the card stays plain: a tint that turned into another looked like a fault.
  const tones = logo && read === undefined ? null : identTones(read ?? nameSeed(name));
  return (
    <span
      aria-hidden
      data-ident=""
      className={cn('absolute inset-0 block overflow-hidden bg-surface-2', className)}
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
              ? 'end-[9vw] top-[38%] -translate-y-1/2 justify-end max-sm:start-0 max-sm:end-0 max-sm:justify-center'
              : 'inset-0 justify-center px-[24%] py-[16%]',
          )}
        >
          <IdentLogo src={logo} sourceId={sourceId} hero={hero} />
        </span>
      ) : number ? (
        <span
          className={cn(
            'absolute leading-[0.8] font-bold tracking-[-0.06em] text-white/16 tabular',
            hero ? 'end-[5vw] top-[40%] -translate-y-1/2 text-[min(26vw,52vh)]' : 'end-[6%] top-1/2 -translate-y-1/2 text-[length:44cqh]',
          )}
        >
          {number}
        </span>
      ) : null}
    </span>
  );
}

export interface ShotProps extends Omit<IdentProps, 'hero' | 'bare' | 'className'> {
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
      fallback={<Ident name={name} logo={logo} number={number} sourceId={sourceId} className="[container-type:size]" />}
      className={cn('group/shot bg-hover after:hidden', className)}
    >
      {children}
    </Poster>
  );
}
