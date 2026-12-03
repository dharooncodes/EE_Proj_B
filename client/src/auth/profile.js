// Author:      Wajid Ali Saleem Chaudhry
// Description: The caller's profile (GET /me), creating it on first
//              login (POST /me, S22 terms acceptance) or accepting
//              changed terms again (L1), their display name, pronouns,
//              picture and display settings, joining or leaving a
//              university, and deleting the account (DELETE /me, S21).

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { MIN_AGE } from "../components/AgeCheckbox.jsx"
import { TERMS_VERSION } from "../content/legal.js"
import { api } from "../lib/api.js"
import { keys } from "../lib/queries.js"

export const PROFILE_KEY = ["me"]

// The signed-in player's profile; error code PROFILE_REQUIRED if none
export function useProfile() {
  return useQuery({ queryKey: PROFILE_KEY, queryFn: () => api("/me") })
}

// Create the profile, recording that the terms were accepted and the
// minimum age confirmed (C2)
export function useCreateProfile() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      api("/me", {
        method: "POST",
        body: {
          acceptedTerms: true,
          termsVersion: TERMS_VERSION,
          confirmedMinAge: MIN_AGE,
        },
      }),
    onSuccess: (profile) => queryClient.setQueryData(PROFILE_KEY, profile),
  })
}

// Accept the current terms and minimum age again (L1), for a profile
// whose needsTermsAcceptance is set; minAge = the server's minimum
export function useAcceptTerms(minAge = MIN_AGE) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      api("/me/accept-terms", {
        method: "POST",
        body: {
          acceptedTerms: true,
          termsVersion: TERMS_VERSION,
          confirmedMinAge: minAge,
        },
      }),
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

// Set or clear (blank) the pronouns shown next to the name
export function useUpdatePronouns() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (pronouns) =>
      api("/me/pronouns", { method: "PATCH", body: { pronouns } }),
    onSuccess: (profile) => queryClient.setQueryData(PROFILE_KEY, profile),
  })
}

// Upload a profile picture (an image Blob, already shrunk)
export function useUploadAvatar() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (image) => api("/me/avatar", { method: "PUT", raw: image }),
    onSuccess: (profile) => queryClient.setQueryData(PROFILE_KEY, profile),
  })
}

// Remove the profile picture (back to initials)
export function useRemoveAvatar() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api("/me/avatar", { method: "DELETE" }),
    onSuccess: (profile) => queryClient.setQueryData(PROFILE_KEY, profile),
  })
}

// Read a Blob as a data: URL (allowed by the page's img-src)
const toDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })

// The profile picture as a data: URL, or undefined when there is none.
// Fetched with the token (an <img> can't send one) and keyed by when
// it last changed, so a new upload is fetched once.
export function useAvatarImage(profile) {
  const version = profile?.avatarUpdatedAt
  return useQuery({
    queryKey: ["avatar", version],
    queryFn: async () => toDataUrl(await api("/me/avatar", { as: "blob" })),
    enabled: Boolean(version),
    staleTime: Infinity,
  }).data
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
      // A move also changes which board they see and unlists them
      queryClient.invalidateQueries({ queryKey: keys.leaderboardSettings })
      queryClient.removeQueries({ queryKey: keys.leaderboards })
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
