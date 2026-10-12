'use client';

import type { Coach, CoachNote, CoachPick } from '@/lib/coach';

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

const VERDICT: Record<NonNullable<Coach['mmr']['verdict']>, { title: string; text: string }> = {
  above: { title: 'Above your rank', text: 'Wins earn more RR than losses cost, so Riot rates you higher than your rank. Keep winning and you climb quickly.' },
  even: { title: 'Right at your rank', text: 'Wins and losses move about the same RR, so your rank matches your MMR. You climb by winning more than half your games.' },
  below: { title: 'Below your rank', text: 'Losses cost more RR than wins earn, so Riot rates you lower than your rank. Each loss hurts more until your results catch up.' },
};

function Figure({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="stat-figure">
      <b>{value}</b>
      <span>{label}</span>
      {sub && <small>{sub}</small>}
    </div>
  );
}

function Mmr({ mmr }: { mmr: Coach['mmr'] }) {
  const verdict = mmr.verdict ? VERDICT[mmr.verdict] : null;
  return (
    <section>
      <div className="panel coach-mmr">
        <span className="eyebrow">Hidden MMR · last {mmr.games} ranked {mmr.games === 1 ? 'game' : 'games'}</span>
        <h2 className="display">{verdict?.title ?? 'Not enough ranked games yet'}</h2>
        <p>{verdict?.text ?? 'Play a few more ranked games: this needs at least three wins and three losses with RR from Riot.'}</p>
      </div>
      {verdict && (
        <div className="stat-figures stat-grid">
          <Figure label="RR per win" value={`+${mmr.avgWin}`} />
          <Figure label="RR per loss" value={`−${mmr.avgLoss}`} />
          <Figure label="Wins to hold rank" value={`${mmr.breakEven}%`} />
          <Figure label="Your win rate" value={`${mmr.winRate}%`} sub={`${mmr.wins}W – ${mmr.losses}L`} />
          <Figure label="RR per game" value={signed(mmr.perGame ?? 0)} sub="at that win rate" />
          {mmr.lobby && <Figure label="Lobby rank" value={mmr.lobby.tierName} sub={`${signed(mmr.lobby.vsRank)} tiers vs you`} />}
        </div>
      )}
      {verdict && (
        <p className="coach-pace">
          {mmr.toNext !== null
            ? <>At this pace you rank up in about <b>{mmr.toNext}</b> {mmr.toNext === 1 ? 'game' : 'games'}.</>
            : (mmr.perGame ?? 0) < 0
              ? <>At this pace you lose about <b>{Math.abs(mmr.perGame ?? 0)} RR</b> a game. Winning <b>{mmr.breakEven}%</b> would hold your rank.</>
              : <>You&apos;re holding steady.</>}
          {mmr.lobby && Math.abs(mmr.lobby.vsRank) >= 0.5 && (
            <> Your lobbies average <b>{mmr.lobby.tierName}</b>, {mmr.lobby.vsRank > 0 ? 'above' : 'below'} your rank: matchmaking places you by MMR, so that points the same way{mmr.verdict === (mmr.lobby.vsRank > 0 ? 'below' : 'above') ? ' (the RR read disagrees, so take both loosely)' : ''}.</>
          )}
        </p>
      )}
    </section>
  );
}

function Acts({ acts }: { acts: Coach['acts'] }) {
  if (acts.length === 0) return null;
  return (
    <section>
      <div className="section-head"><h2 className="display">Rank by act</h2><span className="countdown"><small>{acts.length} acts · oldest first</small></span></div>
      <div className="coach-acts" role="list">
        {acts.map(a => (
          <div key={a.id} className="coach-act" role="listitem" title={`${a.name}: ended ${a.tierName}, peaked ${a.peakName} · ${a.wins}W of ${a.games}`}>
            {a.icon ? <img src={a.icon} alt="" loading="lazy" decoding="async" /> : <span className="stat-bar-blank" aria-hidden />}
            <b>{a.tierName}</b>
            <small>{a.name}</small>
            {a.peakName !== a.tierName && <small>Peak {a.peakName}</small>}
          </div>
        ))}
      </div>
    </section>
  );
}

function Picks({ title, note, rows }: { title: string; note: string; rows: CoachPick[] }) {
  if (rows.length === 0) return null;
  return (
    <section>
      <div className="section-head"><h2 className="display">{title}</h2><span className="countdown"><small>{note}</small></span></div>
      <div className="stat-bars">
        {rows.map(row => (
          <div key={row.name} className="stat-bar">
            {row.icon ? <img src={row.icon} alt="" loading="lazy" decoding="async" /> : <span className="stat-bar-blank" aria-hidden />}
            <span className="stat-bar-name">{row.name}</span>
            <span className="stat-bar-win">{row.winRate}%</span>
            <span className="stat-bar-nums">{row.games} played · {row.kd.toFixed(2)} K/D · {row.acs} ACS</span>
            <span className="stat-bar-track" aria-hidden><span className={row.winRate >= 50 ? 'up' : 'down'} style={{ width: `${row.winRate}%` }} /></span>
          </div>
        ))}
      </div>
    </section>
  );
}

function Maps({ maps }: { maps: Coach['maps'] }) {
  if (maps.length === 0) return null;
  return (
    <section>
      <div className="section-head"><h2 className="display">Maps</h2><span className="countdown"><small>best first · who to play</small></span></div>
      <div className="stat-bars">
        {maps.map((m, i) => (
          <div key={m.name} className="stat-bar coach-map">
            {m.art ? <img src={m.art} alt="" loading="lazy" decoding="async" /> : <span className="stat-bar-blank" aria-hidden />}
            <span className="stat-bar-name">{m.name}{i === 0 && maps.length > 1 && <em className="coach-tag up">Best</em>}{i === maps.length - 1 && maps.length > 1 && <em className="coach-tag down">Worst</em>}</span>
            <span className="stat-bar-win">{m.winRate}%</span>
            <span className="stat-bar-nums">
              {m.games} played{m.best ? <> · play <b>{m.best.name}</b> ({m.best.winRate}% over {m.best.games})</> : ''}
            </span>
            <span className="stat-bar-track" aria-hidden><span className={m.winRate >= 50 ? 'up' : 'down'} style={{ width: `${m.winRate}%` }} /></span>
          </div>
        ))}
      </div>
    </section>
  );
}

function Guns({ guns, picks }: { guns: Coach['guns']; picks: string[] }) {
  if (guns.length === 0) return null;
  return (
    <section>
      <div className="section-head"><h2 className="display">Guns</h2><span className="countdown"><small>rounds you started holding each</small></span></div>
      {picks.map(p => <p key={p} className="notice coach-pick">{p}</p>)}
      <div className="stat-bars">
        {guns.map(g => (
          <div key={g.name} className="stat-bar stat-weapon">
            {g.icon ? <img src={g.icon} alt="" loading="lazy" decoding="async" /> : <span className="stat-bar-blank" aria-hidden />}
            <span className="stat-bar-name">{g.name}</span>
            <span className="stat-bar-win">{g.kpr.toFixed(2)} <small>kills/rd</small></span>
            <span className="stat-bar-nums">{g.rounds} rounds · {g.roundWin}% won · survived {g.survival}%</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function Notes({ title, tone, notes }: { title: string; tone: 'up' | 'down'; notes: CoachNote[] }) {
  if (notes.length === 0) return null;
  return (
    <section>
      <div className="section-head"><h2 className="display">{title}</h2></div>
      <div className="coach-notes">
        {notes.map(n => (
          <div key={n.title} className={`coach-note ${tone}`}>
            <b>{n.title}</b>
            <p>{n.detail}</p>
            <p className="coach-tip">{n.tip}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

export default function CoachView({ coach }: { coach: Coach }) {
  const { sample } = coach;
  const nothing = coach.focusAgents.length + coach.maps.length + coach.guns.length + coach.strengths.length + coach.fixes.length === 0;
  return (
    <div className="coach">
      <p className="result-count">
        From your last {sample.matches} ranked {sample.matches === 1 ? 'match' : 'matches'}
        {sample.detailed < sample.matches && `, ${sample.detailed} with round-by-round data (guns, sides and lobby comparisons use those)`}. Not affected by the act and playlist filters.
      </p>
      <Mmr mmr={coach.mmr} />
      <div className="coach-cols">
        <div>
          <Notes title="What to fix" tone="down" notes={coach.fixes} />
          <Notes title="What's working" tone="up" notes={coach.strengths} />
          <Picks title="Play more" note="best win rate, luck discounted" rows={coach.focusAgents} />
          <Picks title="Play less" note="costing you games" rows={coach.dropAgents} />
        </div>
        <div>
          <Maps maps={coach.maps} />
          <Guns guns={coach.guns} picks={coach.gunPicks} />
        </div>
      </div>
      {nothing && <p className="loading">Play some ranked games and this fills in.</p>}
      <Acts acts={coach.acts} />
      <p className="footnote">Riot never shows MMR, not even to tracker sites. This reads it from how much RR your wins and losses move and from the ranks of your lobbies. Advice compares you with the other nine players in your own matches.</p>
    </div>
  );
}
