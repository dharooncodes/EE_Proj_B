// Author:      Wajid Ali Saleem Chaudhry
// Description: The caller's profile (GET /me), creating it on first
//              login (POST /me, S22 terms acceptance), their display
//              name and display settings, joining or leaving a
//              university, and deleting the account (DELETE /me, S21).

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { api } from "../lib/api.js"
import { keys } from "../lib/queries.js"

export const PROFILE_KEY = ["me"]

// The signed-in player's profile; error code PROFILE_REQUIRED if none
export function useProfile() {
  return useQuery({ queryKey: PROFILE_KEY, queryFn: () => api("/me") })
}

// Create the profile, recording that the terms were accepted
export function useCreateProfile() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      api("/me", { method: "POST", body: { acceptedTerms: true } }),
    onSuccess: (profile) => queryClient.setQueryData(PROFILE_KEY, profile),
  })
}

// Set or clear (blank) the display name shown in member lists
export function useUpdateProfile() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (displayName) =>
      api("/me", { method: "PATCH", body: { displayName } }),
    onSuccess: (profile) => queryClient.setQueryData(PROFILE_KEY, profile),
  })
}

// Change display settings ({ ecgEnabled } and/or { font }); the
// profile is updated straight away so the page reacts before the
// server answers, and put back if the save fails
export function useUpdateSettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (changes) =>
      api("/me/settings", { method: "PATCH", body: changes }),
    onMutate: async (changes) => {
      await queryClient.cancelQueries({ queryKey: PROFILE_KEY })
      const before = queryClient.getQueryData(PROFILE_KEY)
      if (before) {
        queryClient.setQueryData(PROFILE_KEY, { ...before, ...changes })
      }
      return { before }
    },
    onError: (_error, _changes, context) => {
      if (context?.before) {
        queryClient.setQueryData(PROFILE_KEY, context.before)
      }
    },
    onSuccess: (profile) => queryClient.setQueryData(PROFILE_KEY, profile),
  })
}

// A change of org: new profile, and the case library it can see
function useOrgChange(request) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: request,
    onSuccess: (profile) => {
      queryClient.setQueryData(PROFILE_KEY, profile)
      queryClient.invalidateQueries({ queryKey: keys.disciplines })
      queryClient.invalidateQueries({ queryKey: ["cases"] })
    },
  })
}

// Join a university with its code (as typed)
export const useJoinOrg = () =>
  useOrgChange((code) => api("/me/org", { method: "POST", body: { code } }))

// Leave the caller's university
export const useLeaveOrg = () =>
  useOrgChange(() => api("/me/org", { method: "DELETE" }))

// Delete the caller's account for good. Fails with REAUTH_REQUIRED
// (403) when the password wasn't typed in the last 10 minutes.
export function useDeleteAccount() {
  return useMutation({ mutationFn: () => api("/me", { method: "DELETE" }) })
}
