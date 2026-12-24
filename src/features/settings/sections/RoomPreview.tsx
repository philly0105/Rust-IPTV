import { cn } from '@/ui';
import type { RoomColors } from '@/ui/room';

/** A mask, not a colour of its own: the picture fades out and the room behind it shows. */
const MELT = 'linear-gradient(#000 25%, transparent)';

/**
 * The app in miniature, in one room: a picture that melts into it, the bar of places over the
 * picture, a name and the two kinds of button. The room is not the one on screen, so its colours
 * come in as values and not from the tokens.
 *
 * `picture` paints the picture; left out, it is in the room's own light.
 */
export function RoomPreview({ room, picture, small = false, className }: { room: RoomColors; picture?: string; small?: boolean; className?: string }) {
  return (
    <span aria-hidden className={cn('absolute inset-0 block', className)} style={{ backgroundColor: room.bg }}>
      <span
        className="absolute inset-x-0 top-0 h-3/4"
        style={{ backgroundImage: picture ?? `linear-gradient(115deg, ${room.light}, ${room.lift} 62%, ${room.deep})`, maskImage: MELT }}
      />
      <span className={cn('absolute inset-x-[28%] top-[9%] flex rounded-full p-[1.5%]', small ? 'h-[17%]' : 'h-[13%]')} style={{ backgroundColor: room.deep }}>
        <span className="h-full w-2/5 rounded-full" style={{ backgroundColor: room.pale }} />
      </span>
      {small ? null : <span className="absolute start-[8%] bottom-[33%] h-[9%] w-[42%] rounded-full" style={{ backgroundColor: 'var(--color-fg)' }} />}
      <span className={cn('absolute start-[8%] bottom-[11%] flex w-3/5 gap-[5%]', small ? 'h-[18%]' : 'h-[14%]')}>
        <span className="h-full w-[34%] rounded-full" style={{ backgroundColor: 'var(--color-fg)' }} />
        <span className="h-full w-[34%] rounded-full" style={{ backgroundColor: room.deep }} />
      </span>
    </span>
  );
}
