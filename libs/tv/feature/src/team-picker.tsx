import { useState } from 'preact/hooks';
import {
    followsTeam,
    readTeams,
    TEAM_SUGGESTIONS,
    toggleTeam,
} from '@iptvnator/shared/interfaces';
import { restoreFocus } from '@iptvnator/tv/ui';

/** Mimet "Takımını takip et": inside "Bugünkü maçlar". */
export function TeamPicker({ changed }: { changed: () => void }) {
    const [open, setOpen] = useState(false);
    const [name, setName] = useState('');
    const [note, setNote] = useState('');
    const teams = readTeams(window.localStorage);
    const toggle = (team: string) => {
        const before = followsTeam(teams, team);
        const on = toggleTeam(window.localStorage, team);
        setNote(
            on
                ? `${team} takip ediliyor. Maçından 5 dakika önce haber vereceğim.`
                : before
                  ? `${team} artık takip edilmiyor.`
                  : 'En fazla altı takım takip edebilirsin.'
        );
        changed();
    };
    const others = teams.filter((t) => !followsTeam(TEAM_SUGGESTIONS, t));
    return (
        <div class="team-picker">
            <button
                data-focus="team-open"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
            >
                {teams.length
                    ? `✓ Takımların: ${teams.join(', ')}`
                    : 'Takımını seç, maçını haber vereyim'}
            </button>
            {open ? (
                <div class="team-choices">
                    {TEAM_SUGGESTIONS.concat(others).map((team) => {
                        const on = followsTeam(teams, team);
                        return (
                            <button
                                key={team}
                                class={on ? 'is-on' : ''}
                                aria-pressed={on}
                                data-focus={`team-${team}`}
                                onClick={() => {
                                    toggle(team);
                                    // A typed team leaves the list again.
                                    if (on && others.indexOf(team) >= 0)
                                        restoreFocus('team-name');
                                }}
                            >
                                {on ? `✓ ${team}` : team}
                            </button>
                        );
                    })}
                    <input
                        type="text"
                        aria-label="Başka takım"
                        placeholder="Başka takım"
                        data-focus="team-name"
                        value={name}
                        onInput={(e) => setName(e.currentTarget.value)}
                    />
                    <button
                        data-focus="team-add"
                        disabled={
                            name.trim().length < 2 || followsTeam(teams, name)
                        }
                        onClick={() => {
                            toggle(name.trim());
                            setName('');
                            restoreFocus('team-name');
                        }}
                    >
                        Ekle
                    </button>
                </div>
            ) : null}
            {note ? <p role="status">{note}</p> : null}
        </div>
    );
}
