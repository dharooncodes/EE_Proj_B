// Author:      Wajid Ali Saleem Chaudhry
// Description: Leaderboard page — the caller's own board (public or
//              their university's), all-time or the last 30 days.

import { useState } from "react"
import { Link } from "react-router"
import { TableScroll } from "../components/TableScroll.jsx"
import { useProfile } from "../auth/profile.js"
import { LoadError, Loading } from "../components/Loading.jsx"
import { PageHeader } from "../components/PageHeader.jsx"
import { useLeaderboard, useLeaderboardSettings } from "../lib/queries.js"

const PERIODS = [
  ["all", "All time"],
  ["30d", "Last 30 days"],
]

const NOTICE =
  "rounded-2xl border border-dashed border-line-strong bg-panel p-8 " +
  "text-center"

// All time / last 30 days buttons
function PeriodChoice({ period, onChange }) {
  return (
    <div
      role="group"
      aria-label="Period"
      className="inline-flex overflow-hidden rounded-lg border
        border-line-strong text-sm font-bold"
    >
      {PERIODS.map(([id, label]) => (
        <button
          key={id}
          type="button"
          aria-pressed={period === id}
          onClick={() => onChange(id)}
          className={`min-h-11 px-5 transition first:border-r
            first:border-line-strong ${
              period === id ? "bg-accent text-on-accent" : "text-ink-2"
            }`}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

// Rank, nickname and points; the viewer's row is marked "You"
function Board({ rows }) {
  return (
    <TableScroll
      label="Leaderboard table"
      className="rounded-2xl border border-line bg-panel"
    >
      <table className="w-full text-left">
        <caption className="sr-only">Players ranked by points</caption>
        <thead className="text-xs uppercase tracking-wider text-muted">
          <tr className="border-b border-line">
            <th scope="col" className="px-4 py-3">
              Rank
            </th>
            <th scope="col" className="px-4 py-3">
              Player
            </th>
            <th scope="col" className="px-4 py-3 text-right">
              Points
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.nickname}
              className={`border-b border-line last:border-0 ${
                row.isMe ? "bg-accent-2-soft" : ""
              }`}
            >
              <td className="px-4 py-3 font-mono">{row.rank}</td>
              <td className="px-4 py-3">
                {row.nickname}
                {row.isMe && (
                  <span
                    className="ml-2 rounded-full border border-accent-2 px-2
                      text-xs font-bold uppercase"
                  >
                    You
                  </span>
                )}
              </td>
              <td className="px-4 py-3 text-right font-mono">{row.score}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  )
}

// Why a player isn't on the board: not listed, or no points yet
function MyPlace({ listed, rows }) {
  if (!listed) {
    return (
      <p className="rounded-xl border border-line bg-panel p-4 text-sm">
        You&apos;re not on this board.{" "}
        <Link to="/settings" className="text-accent hover:underline">
          Choose to appear in Settings
        </Link>
        .
      </p>
    )
  }
  if (rows.some((row) => row.isMe)) return null
  return (
    <p className="text-sm text-muted">
      You&apos;ll appear here once you score points in this period.
    </p>
  )
}

// The board for one period, for an open board
function Rankings({ settings, isPlayer }) {
  const [period, setPeriod] = useState("all")
  const board = useLeaderboard(period)

  return (
    <div className="space-y-4">
      <PeriodChoice period={period} onChange={setPeriod} />
      {board.isPending && <Loading />}
      {board.isError && (
        <LoadError
          message="Could not load the leaderboard."
          onRetry={() => board.refetch()}
        />
      )}
      {board.data && (
        <>
          {isPlayer && (
            <MyPlace listed={settings.listed} rows={board.data.rows} />
          )}
          {board.data.rows.length > 0 ? (
            <Board rows={board.data.rows} />
          ) : (
            <p className={NOTICE}>
              No scores here yet.{" "}
              <Link to="/disciplines" className="text-accent hover:underline">
                Pick a case
              </Link>
              .
            </p>
          )}
        </>
      )}
    </div>
  )
}

// The page: picks the off, loading or ranked view
export function Leaderboard() {
  const profile = useProfile()
  const settings = useLeaderboardSettings()
  const university = profile.data?.organization?.name
  const subtitle =
    settings.data?.board === "org"
      ? `Top scores at ${university ?? "your university"}`
      : "Top scores among public players"

  return (
    <section className="mx-auto w-full max-w-5xl p-6">
      <PageHeader title="Leader" accent="board" subtitle={subtitle} />
      {(profile.isPending || settings.isPending) && <Loading />}
      {(profile.isError || settings.isError) && (
        <LoadError
          message="Could not load the leaderboard."
          onRetry={() => {
            profile.refetch()
            settings.refetch()
          }}
        />
      )}
      {settings.data && !settings.data.enabled && (
        <div className={NOTICE}>
          <p className="font-serif text-2xl font-bold">Leaderboard is off</p>
          <p className="mt-2 text-muted">
            Your university hasn&apos;t turned its leaderboard on.
          </p>
        </div>
      )}
      {settings.data?.enabled && profile.data && (
        <Rankings
          settings={settings.data}
          isPlayer={profile.data.role === "player"}
        />
      )}
    </section>
  )
}
