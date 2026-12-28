import test from 'node:test';
import assert from 'node:assert/strict';
import {
    applySharedValues,
    isTeamMatch,
    markTeamsLooked,
    MatchFinder,
    parseSettingValue,
    readReminders,
    readTeams,
    remindTeamMatches,
    sharedValueTags,
    SYNC_SETTING_TEAMS,
    TEAM_LIMIT,
    TEAM_LOOK_MS,
    teamMatchesFirst,
    teamsDue,
    toggleReminder,
    toggleTeam,
    watchSyncKeyClass,
    type FoundMatch,
} from '@iptvnator/shared/interfaces';

const HOUR = 3_600_000;
const now = new Date(2026, 11, 28, 12).getTime();

function store() {
    const data: Record<string, string> = {};
    return {
        getItem: (k: string) => data[k] ?? null,
        setItem: (k: string, v: string) => void (data[k] = v),
        removeItem: (k: string) => void delete data[k],
    };
}
function guide(...titles: [string, number][]): FoundMatch<string>[] {
    const finder = new MatchFinder<string>(now);
    finder.add(
        '7',
        titles.map(([title, hours]) => ({
            title,
            start: now + hours * HOUR,
            end: now + (hours + 2) * HOUR,
        })),
        'Örnek Spor 1'
    );
    return finder.list();
}
const reminder = (m: FoundMatch<string>) => ({
    channelId: m.channels[0],
    channelName: 'Örnek Spor 1',
    title: m.title,
    start: m.start,
    end: m.end,
});

test('teams are kept, taken off and limited', () => {
    const s = store();
    assert.equal(toggleTeam(s, 'Galatasaray'), true);
    assert.equal(toggleTeam(s, '  Real   Madrid '), true);
    assert.deepEqual(readTeams(s), ['Galatasaray', 'Real Madrid']);
    assert.equal(toggleTeam(s, 'GALATASARAY'), false);
    assert.deepEqual(readTeams(s), ['Real Madrid']);
    for (let i = 0; i < 9; i++) toggleTeam(s, `Takım ${i}`);
    assert.equal(readTeams(s).length, TEAM_LIMIT);
    assert.equal(toggleTeam(s, ' '), false);
});

test('a team is known by its words, without its youth side', () => {
    const match = (home: string, away: string) => ({ home, away });
    assert.ok(isTeamMatch(match('Kayserispor', 'BEŞİKTAŞ'), ['Beşiktaş']));
    assert.ok(isTeamMatch(match('Fenerbahçe Beko', 'Efes'), ['Fenerbahçe']));
    assert.ok(!isTeamMatch(match('Galatasaray U19', 'Efes'), ['Galatasaray']));
    assert.ok(!isTeamMatch(match('Atletico Madrid', 'Betis'), ['Real Madrid']));
    assert.ok(!isTeamMatch(match('Konyaspor', 'Rizespor'), []));
});

test('a team match gets one reminder, and none again once removed', () => {
    const s = store();
    toggleTeam(s, 'Galatasaray');
    const found = guide(
        ['Süper Lig: Galatasaray - Konyaspor', 7],
        ['Süper Lig: Rizespor - Kayserispor', 4]
    );
    assert.equal(remindTeamMatches(s, found, reminder, now), 1);
    assert.equal(remindTeamMatches(s, found, reminder, now), 0);
    const [set] = readReminders(s, now);
    assert.match(set.title, /Galatasaray/);
    toggleReminder(s, set, now);
    assert.equal(remindTeamMatches(s, found, reminder, now), 0);
    assert.equal(readReminders(s, now).length, 0);
    assert.match(teamMatchesFirst(found, ['Galatasaray'])[0].title, /Galata/);
});

test('a reminder of another device on another channel is enough', () => {
    const s = store();
    toggleTeam(s, 'Galatasaray');
    const found = guide(['Süper Lig: Galatasaray - Konyaspor', 7]);
    toggleReminder(s, { ...reminder(found[0]), channelId: '99' }, now);
    assert.equal(remindTeamMatches(s, found, reminder, now), 0);
    assert.equal(readReminders(s, now).length, 1);
});

test('the guide is read a few times a day, and at once for a new team', () => {
    const s = store();
    assert.equal(teamsDue(s, now), false);
    toggleTeam(s, 'Galatasaray');
    assert.equal(teamsDue(s, now), true);
    markTeamsLooked(s, now);
    assert.equal(teamsDue(s, now + HOUR), false);
    assert.equal(teamsDue(s, now + TEAM_LOOK_MS), true);
    toggleTeam(s, 'Beşiktaş');
    assert.equal(teamsDue(s, now + HOUR), true);
});

test('teams travel through the sync as a setting', () => {
    const a = store();
    const b = store();
    toggleTeam(a, 'Galatasaray');
    const [item] = sharedValueTags(a);
    assert.equal(item.key, SYNC_SETTING_TEAMS);
    assert.equal(watchSyncKeyClass(item.key), 'setting');
    assert.equal(parseSettingValue({ v: item.tag }), item.tag);
    applySharedValues(b, [
        { key: item.key, tag: item.tag } as Parameters<
            typeof applySharedValues
        >[1][number],
    ]);
    assert.deepEqual(readTeams(b), ['Galatasaray']);
});
