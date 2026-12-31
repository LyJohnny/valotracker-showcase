import { describe as group, expect, it, vi } from 'vitest';

vi.mock('./storage', async () => (await import('./test-riot')).fakeStorage);

import { describe, type MapInfo } from './social';
import type { Presence } from './xmpp';

const MAPS: MapInfo[] = [{ displayName: 'Ascent', mapUrl: '/Game/Maps/Ascent/Ascent', listViewIcon: 'ascent.png', splash: null }];
const presence = (data: Record<string, unknown>): Presence => ({ puuid: 'p', resource: 'r', data });
const inGame = { sessionLoopState: 'INGAME', queueId: 'competitive', matchMap: '/Game/Maps/Ascent/Ascent' };

group('a friend in a match', () => {
  it('reads the live score from the party block of the nested payload', () => {
    const s = describe(presence({ matchPresenceData: inGame, partyPresenceData: { partyOwnerMatchScoreAllyTeam: 9, partyOwnerMatchScoreEnemyTeam: 7, partySize: 2 } }), MAPS);
    expect(s).toMatchObject({ state: 'ingame', label: 'Competitive · 9–7', score: [9, 7], map: 'Ascent', partySize: 2 });
    expect(s.progress).toBeCloseTo(9 / 13);
  });

  it('still reads the older flat payload', () => {
    const s = describe(presence({ matchPresenceData: inGame, partyOwnerMatchScoreAllyTeam: 12, partyOwnerMatchScoreEnemyTeam: 4 }), MAPS);
    expect(s).toMatchObject({ score: [12, 4], matchPoint: true });
  });

  it('reads a score kept in the match block', () => {
    const s = describe(presence({ matchPresenceData: { ...inGame, partyOwnerMatchScoreAllyTeam: 3, partyOwnerMatchScoreEnemyTeam: 5 } }), MAPS);
    expect(s.score).toEqual([3, 5]);
  });

  it('takes the map and mode from the party block when the match block lacks them', () => {
    const s = describe(presence({ matchPresenceData: { sessionLoopState: 'INGAME' }, partyPresenceData: { partyOwnerMatchMap: '/Game/Maps/Ascent/Ascent', queueId: 'competitive', partyOwnerMatchScoreAllyTeam: 1, partyOwnerMatchScoreEnemyTeam: 0 } }), MAPS);
    expect(s).toMatchObject({ map: 'Ascent', label: 'Competitive · 1–0' });
  });

  it('says in a match, with no score, when Riot sends none', () => {
    const s = describe(presence({ matchPresenceData: inGame }), MAPS);
    expect(s).toMatchObject({ state: 'ingame', label: 'In a Competitive', score: null, progress: null });
  });
});
