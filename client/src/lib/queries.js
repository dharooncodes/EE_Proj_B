// Author:      Wajid Ali Saleem Chaudhry
// Description: Server data for the player pages — query hooks over
//              our API, and starting/resuming an attempt.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "react-router"
import { api } from "./api.js"

// --- Keys ---

export const keys = {
  disciplines: ["disciplines"],
  cases: (slug) => ["cases", slug],
  stats: ["me", "stats"],
  // leaderboards prefixes both periods
  leaderboards: ["leaderboard"],
  leaderboard: (period) => ["leaderboard", period],
  leaderboardSettings: ["me", "leaderboard"],
  sessions: ["sessions"],
  session: (id) => ["session", id],
  caseDetail: (id) => ["case", id],
  categories: ["hypothesis-categories"],
  // Authoring: authorLists is the prefix of every authorCases key
  authorLists: ["author", "cases"],
  authorCases: (status) => ["author", "cases", status ?? "all"],
  authorCase: (id) => ["author", "case", id],
  caseHistory: (id) => ["author", "case", id, "history"],
  casePreview: (id) => ["author", "case", id, "preview"],
  // The org admin's own org and its members
  org: ["org"],
  orgMembers: ["org", "members"],
  // Case problem report queues (H5); reports prefixes every page
  reports: ["reports"],
  reportPage: (status, page) => ["reports", status, page],
  // Internal admins: every key starts with "admin"
  admin: ["admin"],
  adminStats: ["admin", "stats"],
  adminOrgs: ["admin", "orgs"],
  adminUsers: (query, page) => ["admin", "users", query, page],
  adminAudit: (group, org, page) => ["admin", "audit", group, org, page],
}

// --- Reads ---

// The discipline grid with visible case counts
export const useDisciplines = () =>
  useQuery({
    queryKey: keys.disciplines,
    queryFn: () => api("/disciplines"),
  })

// One discipline's cases
export const useCases = (slug) =>
  useQuery({
    queryKey: keys.cases(slug),
    queryFn: () => api(`/cases?discipline=${encodeURIComponent(slug)}`),
  })

// Total score, streak and cases completed
export const useStats = () =>
  useQuery({ queryKey: keys.stats, queryFn: () => api("/me/stats") })

// Every attempt the player has made, newest first
export const useSessions = () =>
  useQuery({ queryKey: keys.sessions, queryFn: () => api("/sessions") })

// The caller's own board for "all" or "30d". If it was switched off
// since the settings were read, they are read again.
export function useLeaderboard(period) {
  const queryClient = useQueryClient()
  return useQuery({
    queryKey: keys.leaderboard(period),
    queryFn: async () => {
      try {
        return await api(`/leaderboard?period=${period}`)
      } catch (error) {
        if (error.code === "LEADERBOARD_OFF") {
          queryClient.invalidateQueries({
            queryKey: keys.leaderboardSettings,
          })
        }
        throw error
      }
    },
  })
}

// Their nickname, whether listed, which board and whether it is open
export const useLeaderboardSettings = () =>
  useQuery({
    queryKey: keys.leaderboardSettings,
    queryFn: () => api("/me/leaderboard"),
  })

// --- Writes ---

// A change to the caller's own row: keep the reply, refresh the boards
function useLeaderboardWrite(request) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: request,
    onSuccess: (settings) => {
      queryClient.setQueryData(keys.leaderboardSettings, settings)
      queryClient.invalidateQueries({ queryKey: keys.leaderboards })
    },
    // The player moved since the page loaded: show their board now
    onError: (error) => {
      if (error.code === "BOARD_CHANGED") {
        queryClient.invalidateQueries({ queryKey: keys.leaderboardSettings })
      }
    },
  })
}

// Roll a new generated nickname
export const useRollNickname = () =>
  useLeaderboardWrite(() => api("/me/leaderboard/nickname", { method: "POST" }))

// Show or hide the player: { listed, boardOrgId } of the board shown
export const useSetListed = () =>
  useLeaderboardWrite((body) => api("/me/leaderboard", { method: "PUT", body }))

// Start (or resume) an attempt at a case, then open it. Pass a case
// id, or { caseId, practice: true } to replay a finished case.
export function useStartSession() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  return useMutation({
    mutationFn: (target) =>
      api("/sessions", {
        method: "POST",
        body: typeof target === "string" ? { caseId: target } : target,
      }),
    onSuccess: (session) => {
      queryClient.setQueryData(keys.session(session.id), session)
      queryClient.invalidateQueries({ queryKey: keys.sessions })
      navigate(`/play/${session.id}`)
    },
  })
}
