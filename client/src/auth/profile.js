// Author:      Wajid Ali Saleem Chaudhry
// Description: The caller's profile (GET /me) and creating it on
//              first login (POST /me, S22 terms acceptance).

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { api } from "../lib/api.js"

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
