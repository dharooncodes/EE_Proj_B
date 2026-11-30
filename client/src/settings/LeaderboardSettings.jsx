// Author:      Wajid Ali Saleem Chaudhry
// Description: The Settings page's leaderboard section — a player's
//              generated nickname and whether they appear on the board.

import { SECONDARY_BUTTON } from "../components/buttonStyle.js"
import { LoadError, Loading } from "../components/Loading.jsx"
import { Switch } from "../components/Switch.jsx"
import { errorText } from "../lib/errors.js"
import {
  useLeaderboardSettings,
  useRollNickname,
  useSetListed,
} from "../lib/queries.js"

// Who would see the player's row on each board
const AUDIENCE = {
  public: "Other players on the public leaderboard",
  org: "Students and staff at your university",
}

// The current nickname with a button to roll another
function Nickname({ nickname, onRoll, busy }) {
  return (
    <div>
      <p className="text-sm font-bold">Your leaderboard name</p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <p role="status" className="font-mono text-xl">
          {nickname ?? "No name yet"}
        </p>
        <button
          type="button"
          onClick={() => !busy && onRoll()}
          aria-disabled={busy || undefined}
          className={`${SECONDARY_BUTTON} aria-disabled:opacity-50`}
        >
          {nickname ? "New name" : "Get a name"}
        </button>
      </div>
      <p className="mt-2 text-sm text-muted">
        Names are generated at random, never from your details.
      </p>
    </div>
  )
}

// Nickname and opt-in; render for players only
export function LeaderboardSettings() {
  const settings = useLeaderboardSettings()
  const roll = useRollNickname()
  const listed = useSetListed()
  const error = roll.error ?? listed.error

  if (settings.isPending) return <Loading />
  if (settings.isError) {
    return (
      <LoadError
        message="Could not load your leaderboard settings."
        onRetry={() => settings.refetch()}
      />
    )
  }
  const { nickname, board, boardOrgId, enabled } = settings.data

  return (
    <div className="mt-4 space-y-5">
      <Nickname
        nickname={nickname}
        busy={roll.isPending}
        onRoll={() => {
          listed.reset()
          roll.mutate()
        }}
      />
      <Switch
        id="listed"
        label="Show me on the leaderboard"
        help={
          nickname
            ? `${AUDIENCE[board]} see this name and your score. ` +
              "Nothing else about you is shown."
            : "Get a name first."
        }
        on={settings.data.listed}
        onChange={(value) => {
          roll.reset()
          listed.mutate({ listed: value, boardOrgId })
        }}
        disabled={!nickname}
        busy={listed.isPending}
      />
      {!enabled && (
        <p className="text-sm text-muted">
          Your university hasn&apos;t turned its leaderboard on yet. Your choice
          is saved for when it does.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          Not saved: {errorText(error)}
        </p>
      )}
    </div>
  )
}
