/** A team by itself: its emblem on a disc of its colour, where the emblem reads on any ground. */

import { useTranslation } from 'react-i18next';
import { Pencil, Plus, X } from 'lucide-react';

import { Button, IconButton, cn, toast } from '../deps';
import { leagueOfKey, setFollowed, useFollowedTeams, useTeamLooks, type TeamLook } from '../hooks/useFollowedTeams';
import { teamTone } from '../lib/colors';
import { LEAGUES } from '../lib/types';
import { TeamMark } from './MatchArt';

export function TeamDisc({ team, className }: { team: TeamLook; className?: string }) {
  return (
    <span aria-hidden className={cn('grid size-9 shrink-0 place-items-center rounded-full', className)} style={{ background: teamTone(team) }}>
      <TeamMark team={team} className="size-[70%]" letters="text-[0.6875rem]" />
    </span>
  );
}

/** The followed teams in a row, each with a way out, and the way to more of them. */
export function MyTeams({ onEdit }: { onEdit(): void }) {
  const { t } = useTranslation('sports');
  const followed = useFollowedTeams();
  const looks = useTeamLooks();
  // One without a look has had no game on screen since it was followed: the picker has it once it plays.
  const teams = [...followed]
    .flatMap((key) => {
      const look = looks.get(key);
      return look ? [{ key, look }] : [];
    })
    .sort((a, b) => LEAGUES.indexOf(leagueOfKey(a.key)) - LEAGUES.indexOf(leagueOfKey(b.key)) || a.look.displayName.localeCompare(b.look.displayName));
  const drop = (key: string, look: TeamLook) => {
    setFollowed(key, false);
    toast({
      id: 'sports-unfollow',
      title: t('unfollowed', { team: look.displayName }),
      action: { label: t('lists:undo'), onClick: () => setFollowed(key, true, look) },
    });
  };
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="sports-followed">
      <ul className="contents" aria-label={t('myTeams')}>
        {teams.map(({ key, look }) => (
          <li key={key} className="flex h-11 min-w-0 items-center gap-2.5 rounded-control ps-1.5 pe-1 pill-dark" data-team={key}>
            <TeamDisc team={look} className="size-8" />
            <span dir="auto" className="min-w-0 truncate text-ui font-semibold text-fg" title={look.displayName}>
              {look.shortDisplayName}
            </span>
            <IconButton variant="ghost" size="sm" label={t('unfollowTeam', { team: look.displayName })} icon={<X aria-hidden size={14} />} onClick={() => drop(key, look)} data-testid="sports-unfollow" />
          </li>
        ))}
      </ul>
      <Button icon={teams.length > 0 ? <Pencil aria-hidden size={16} /> : <Plus aria-hidden size={16} />} onClick={onEdit} data-testid="sports-edit-teams">
        {t(teams.length > 0 ? 'editTeams' : 'pickTeams')}
      </Button>
    </div>
  );
}
