import { CalendarClock, Heart, Info, Play, Star } from 'lucide-react';
import { memo, useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import type { Channel, EpgProgram, SeriesItem, VodItem } from '@/api/types';
import { toggleFavoriteWithUndo } from '@/features/library/lib/favoriteToggle';
import { guideHitLink } from '@/features/live/guide/programmeSearch';
import { plainChannelName } from '@/features/live/lib/channelName';
import { minutesLeft } from '@/features/live/lib/epgTime';
import { MyListButton } from '@/features/mylist/components/MyListButton';
import { airTimeText } from '@/features/recording/lib/schedule';
import { listSeparator } from '@/lib/intl';
import { timeLeftText } from '@/lib/timeLeft';
import { useRoom, type RoomArt } from '@/shell/ambient';
import { Ident } from '@/shell/Ident';
import { Billing, Button, Facts, LiveFact, Poster, WideArt, buttonClass, cn } from '@/ui';

import { usePrefetchIntent, type PrefetchIntent } from '../../hooks/prefetch';
import { useIsFavorite } from '../../hooks/queries';
import { useFormatRuntime } from '../../hooks/useFormatRuntime';
import { menuPosition } from '../../hooks/usePosterMenu';
import { useStartTitle, useTitleAtHand } from '../../hooks/useStartTitle';
import { episodeCode, formatRating } from '../../lib/format';
import { itemLanguage, languageName } from '../../lib/language';
import { detailHref, type SearchHit } from '../../lib/search';
import type { BestAnswer, ProgrammeRow } from '../../lib/searchAnswer';
import { myListTarget } from '../PosterCard';
import { titleArt, titleOf } from '../OpenTitle';
import { isAiring, ProgrammeButtons, type ProgrammeKit } from './ProgrammeRows';

export type AnswerMenu = (pos: { x: number; y: number }) => void;

interface AnswerCardProps {
  /** Its name, which titles the card. */
  name: string;
  /** Edge to edge behind the words. */
  art: ReactNode;
  /** What gives the page its colour. */
  room: RoomArt;
  /** Nothing stands beside it: it runs across the page, and is a little higher. */
  alone: boolean;
  facts: ReactNode[];
  /** What tells it from others of its name, quieter, on a line of its own. */
  more?: ReactNode[];
  /** What can be done with it, the likeliest first. */
  children: ReactNode;
  onMenu?: AnswerMenu | undefined;
  intent?: PrefetchIntent | undefined;
}

/** The answer a page of results opens on: its picture edge to edge, its name as large as a film's, and what most people want with it. */
function AnswerCard({ name, art, room, alone, facts, more = [], children, onMenu, intent }: AnswerCardProps) {
  const id = useId();
  useRoom(room);
  return (
    <section
      aria-labelledby={id}
      data-search-section="best"
      data-testid="search-best"
      onPointerEnter={intent && ((e) => intent.onPointerEnter(e))}
      onPointerLeave={intent && (() => intent.onPointerLeave())}
      onContextMenu={
        onMenu &&
        ((e) => {
          e.preventDefault();
          onMenu(menuPosition(e, e.currentTarget));
        })
      }
      className={cn(
        '@container/card relative isolate flex min-w-0 items-end overflow-hidden rounded-sheet bg-deep room-wash max-sm:min-h-68',
        alone ? 'min-h-92 min-[1700px]:min-h-120' : 'min-h-82',
      )}
    >
      <span aria-hidden className="absolute inset-0 -z-1">
        {art}
        {/* Two shades of the room: one under the last lines, one behind all of the words, gone before the picture's far side. */}
        <span className="absolute inset-0 bg-[linear-gradient(0deg,color-mix(in_oklab,var(--color-deep)_56%,transparent),transparent_52%),linear-gradient(var(--to),color-mix(in_oklab,var(--color-deep)_86%,transparent),color-mix(in_oklab,var(--color-deep)_64%,transparent)_46%,color-mix(in_oklab,var(--color-deep)_16%,transparent)_74%,transparent_92%)] [--to:80deg] rtl:[--to:-80deg]" />
      </span>
      <div className="grid min-w-0 max-w-full gap-3 p-7 @max-[40rem]/card:p-6 max-sm:p-5">
        <Billing as="h2" id={id} text={name} scale={0.62} className="max-w-[34rem]" />
        <div className="grid min-w-0 gap-0.5">
          <Facts items={facts} />
          <Facts small items={more} />
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2">{children}</div>
      </div>
    </section>
  );
}

const main = { 'data-grid-index': 0 } as const;

function TitleAnswer({ hit, others, alone, showSource, onMenu }: { hit: SearchHit; others: readonly SearchHit[]; alone: boolean; showSource: boolean; onMenu?: AnswerMenu | undefined }) {
  const { t, i18n } = useTranslation(['vod', 'shell']);
  const { language } = i18n;
  const item = hit.item as VodItem | SeriesItem;
  const { ref } = item;
  const { sourceKind } = hit;
  const about = titleOf(item);
  const { model, seasonCount, start } = useTitleAtHand(ref, sourceKind);
  const play = useStartTitle();
  const runtime = useFormatRuntime();
  const intent = usePrefetchIntent(sourceKind ? { ref, sourceKind, posterUrl: item.posterUrl, backdropUrl: item.backdropUrl } : null);
  const target = myListTarget(item);
  const wide = item.backdropUrl ?? model?.backdropUrl;
  const rating = formatRating(item.rating ?? model?.rating, language);
  const genres = (item.genres?.length ? item.genres : (model?.genres ?? [])).slice(0, 2).join(listSeparator(language));
  const spoken = itemLanguage(item.title, item.categoryName);
  const code = start?.resume && start.season !== undefined && start.episode !== undefined ? ` ${episodeCode(start.season, start.episode)}` : '';
  const left = start?.resume && start.minutesLeft ? ` · ${timeLeftText(start.minutesLeft, t, language)}` : '';
  const label = start?.resume ? `${t('resume')}${code}${left}` : t('play');
  return (
    <AnswerCard
      name={about.title}
      art={<WideArt title={about.title} wide={wide} poster={item.posterUrl} sourceId={ref.sourceId} width={alone ? 1280 : 720} posterAt="end" eager className="[&_img]:object-[50%_30%]" />}
      room={titleArt({ ...about, backdropUrl: wide })}
      alone={alone}
      onMenu={onMenu}
      intent={intent}
      facts={[
        item.year ?? model?.year,
        ref.contentType === 'movie' ? runtime((item as VodItem).durationSeconds ?? model?.durationSeconds) : seasonCount > 0 && t('seasonCount', { count: seasonCount }),
        rating && (
          <b className="inline-flex items-center gap-1">
            <Star aria-hidden size={13} className="fill-current" />
            {rating}
          </b>
        ),
        genres && <span dir="auto">{genres}</span>,
        spoken && languageName(spoken, language, (g) => t(`languageGroup_${g}`)),
        showSource && <span dir="auto">{others.length > 0 ? t('sourcesCount', { count: others.length + 1 }) : hit.sourceName}</span>,
      ]}
    >
      <Button
        size="lg"
        variant="primary"
        icon={<Play aria-hidden size={18} className="fill-current" />}
        aria-label={`${label}: ${about.title}`}
        disabled={!sourceKind}
        onFocus={intent.onFocus}
        onBlur={intent.onBlur}
        onClick={() =>
          sourceKind &&
          void play({
            ref,
            sourceKind,
            title: item.title,
            ...(item.posterUrl ? { posterUrl: item.posterUrl } : {}),
            ...(item.categoryId ? { categoryId: item.categoryId } : {}),
          })
        }
        {...main}
      >
        {label}
      </Button>
      <MyListButton itemRef={target.itemRef} snapshot={target.snapshot} size="md" />
      <Link to={detailHref(ref) ?? '#'} aria-label={`${t('shell:details')}: ${about.title}`} data-grid-index={1} className={buttonClass('ghost', 'md')}>
        <Info aria-hidden size={18} />
        {t('shell:details')}
      </Link>
    </AnswerCard>
  );
}

function FavoriteButton({ channel, name }: { channel: Channel; name: string }) {
  const { t } = useTranslation('live');
  const on = useIsFavorite(channel.ref);
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="md"
      aria-pressed={on}
      loading={busy}
      icon={<Heart aria-hidden size={18} className={on ? 'fill-current' : undefined} />}
      onClick={() => {
        setBusy(true);
        const snapshot = {
          title: channel.name,
          contentType: channel.ref.contentType,
          ...(channel.logoUrl ? { posterUrl: channel.logoUrl } : {}),
          ...(channel.categoryName ? { subtitle: channel.categoryName } : {}),
        };
        void toggleFavoriteWithUndo(channel.ref, snapshot, name, on).finally(() => setBusy(false));
      }}
    >
      {t(on ? 'favorite' : 'addFavorite')}
    </Button>
  );
}

/** On a channel's card the logo stands at the far end, clear of the words. */
const LOGO_AT = 'top-7 end-8 h-28 w-46 max-sm:top-5 max-sm:end-5 max-sm:h-16 max-sm:w-28';

function ChannelArt({ still, channel, alone }: { still: string | undefined; channel: { name: string; logo: string | undefined; number: number | undefined; sourceId: string }; alone: boolean }) {
  return (
    <Poster
      src={still}
      sourceId={channel.sourceId}
      alt=""
      label={channel.name}
      aspect="wide"
      width={alone ? 1280 : 720}
      eager
      fallback={<Ident name={channel.name} logo={channel.logo} number={channel.number} sourceId={channel.sourceId} logoAt={LOGO_AT} className="[container-type:size]" />}
      className="absolute inset-0 h-full rounded-none after:hidden [&_img]:object-[50%_30%]"
    />
  );
}

function ChannelAnswer({
  hit,
  program,
  kit,
  strip,
  alone,
  showSource,
  onPlay,
  onMenu,
}: {
  hit: SearchHit;
  /** On air now; null once the guide has said there is nothing. */
  program: EpgProgram | null | undefined;
  kit: ProgrammeKit;
  strip: boolean;
  alone: boolean;
  showSource: boolean;
  onPlay: (c: Channel, hit: SearchHit) => void;
  onMenu?: AnswerMenu | undefined;
}) {
  const { t, i18n } = useTranslation(['live', 'vod', 'common']);
  const channel = hit.item as Channel;
  const { ref, logoUrl, number } = channel;
  const name = plainChannelName(channel.name, strip);
  const link = program && guideHitLink({ ref, channelName: channel.name, program });
  return (
    <AnswerCard
      name={name}
      art={<ChannelArt still={program?.icon} channel={{ name: channel.name, logo: logoUrl, number, sourceId: ref.sourceId }} alone={alone} />}
      room={{ url: program?.icon ?? logoUrl ?? null, sourceId: ref.sourceId, name: channel.name }}
      alone={alone}
      onMenu={onMenu}
      facts={[
        channel.isRadio ? t('radio') : <LiveFact />,
        program ? (
          <b dir="auto" data-testid="search-channel-now">
            {program.title}
          </b>
        ) : (
          program === null && !channel.isRadio && t('noGuideShort')
        ),
        program && timeLeftText(minutesLeft(program, kit.now), t, i18n.language),
      ]}
      more={[number !== undefined && t('channelNumberHit', { number }), showSource && <span dir="auto">{hit.sourceName}</span>]}
    >
      <Button
        size="lg"
        variant="primary"
        icon={<Play aria-hidden size={18} className="fill-current" />}
        aria-label={`${t(channel.isRadio ? 'play' : 'watchLive')}: ${name}`}
        disabled={!hit.sourceKind}
        onClick={() => onPlay(channel, hit)}
        {...main}
      >
        {t(channel.isRadio ? 'play' : 'watchLive')}
      </Button>
      <FavoriteButton channel={channel} name={name} />
      {link && (
        <Link to={link.to} state={link.state} data-grid-index={1} className={buttonClass('ghost', 'md')}>
          <CalendarClock aria-hidden size={18} />
          {t('openGuide')}
        </Link>
      )}
    </AnswerCard>
  );
}

function ProgrammeAnswer({ row, kit, alone }: { row: ProgrammeRow; kit: ProgrammeKit; alone: boolean }) {
  const { t, i18n } = useTranslation(['live', 'library', 'common']);
  const { hit } = row;
  const { program, ref } = hit;
  const airing = isAiring(row, kit.now);
  const link = guideHitLink(hit);
  return (
    <AnswerCard
      name={program.title}
      art={<ChannelArt still={program.icon} channel={{ name: hit.channelName, logo: hit.logoUrl, number: hit.channelNumber, sourceId: ref.sourceId }} alone={alone} />}
      room={{ url: program.icon ?? hit.logoUrl ?? null, sourceId: ref.sourceId, name: hit.channelName }}
      alone={alone}
      facts={[
        airing ? <LiveFact /> : <span className="inline-block first-letter:uppercase">{airTimeText(row.at, kit.now, t, i18n.language)}</span>,
        <b dir="auto">{kit.channelIn(hit)}</b>,
        airing && timeLeftText((row.end - kit.now) / 60_000, t, i18n.language),
        program.category && <span dir="auto">{program.category}</span>,
      ]}
    >
      {!airing && (
        <Link to={link.to} state={link.state} aria-label={`${t('library:scheduledOpenGuide')}: ${program.title}`} className={buttonClass('primary', 'lg')} {...main}>
          <CalendarClock aria-hidden size={18} />
          {t('library:scheduledOpenGuide')}
        </Link>
      )}
      <ProgrammeButtons hit={hit} kit={kit} place="card" />
      {airing && (
        <Link to={link.to} state={link.state} data-grid-index={1} className={buttonClass('ghost', 'md')}>
          <CalendarClock aria-hidden size={18} />
          {t('openGuide')}
        </Link>
      )}
    </AnswerCard>
  );
}

export interface BestAnswerCardProps {
  answer: BestAnswer;
  kit: ProgrammeKit;
  alone: boolean;
  /** Several sources are searched, so an answer names its own. */
  showSource: boolean;
  strip: boolean;
  /** What a channel airs now. */
  program: EpgProgram | null | undefined;
  onPlayChannel: (c: Channel, hit: SearchHit) => void;
  /** A title's menu, or a channel's. */
  onTitleMenu: (hit: SearchHit, pos: { x: number; y: number }) => void;
  onChannelMenu: (hit: SearchHit, pos: { x: number; y: number }) => void;
}

/** The likeliest answer, large. Memoized: typing in the field re-renders the page, not the card. */
export const BestAnswerCard = memo(function BestAnswerCard({ answer, kit, alone, showSource, strip, program, onPlayChannel, onTitleMenu, onChannelMenu }: BestAnswerCardProps) {
  if (answer.kind === 'title') return <TitleAnswer key={answer.hit.key} hit={answer.hit} others={answer.others} alone={alone} showSource={showSource} onMenu={(pos) => onTitleMenu(answer.hit, pos)} />;
  if (answer.kind === 'channel') {
    return (
      <ChannelAnswer
        key={answer.hit.key}
        hit={answer.hit}
        program={program}
        kit={kit}
        strip={strip}
        alone={alone}
        showSource={showSource}
        onPlay={onPlayChannel}
        onMenu={(pos) => onChannelMenu(answer.hit, pos)}
      />
    );
  }
  return <ProgrammeAnswer key={answer.row.key} row={answer.row} kit={kit} alone={alone} />;
});
