import { cn } from './cn';
import { TINT, tintVars } from './tint';

/**
 * A title with no poster, as a poster: its name, large, on its own colour. Posters carry no caption,
 * so this is what names it.
 */
export function NameTile({ title, className }: { title: string; className?: string }) {
  return (
    <span aria-hidden data-poster-fallback="" data-name-tile="" className={cn('absolute inset-0 flex items-end [container-type:inline-size]', TINT, className)} style={tintVars(title)}>
      <span
        dir="auto"
        className="line-clamp-6 w-full px-[9%] pt-[9%] pb-[10%] text-match-parent text-[length:clamp(0.75rem,13.5cqi,2.25rem)] leading-[1.06] font-bold tracking-[-0.03em] text-balance [overflow-wrap:anywhere] [word-break:normal]"
      >
        {title}
      </span>
    </span>
  );
}
