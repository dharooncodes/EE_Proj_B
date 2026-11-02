// Author:      Wajid Ali Saleem Chaudhry
// Description: Server data for the org admin's portal — their org,
//              its join code and its members.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { api } from "../lib/api.js"
import { keys } from "../lib/queries.js"

// The org with its join code and member counts
export const useOwnOrg = () =>
  useQuery({ queryKey: keys.org, queryFn: () => api("/org") })

// Everyone in the org, by name
export const useMembers = () =>
  useQuery({ queryKey: keys.orgMembers, queryFn: () => api("/org/members") })

// A membership write: refresh the org (counts) and its members
function useOrgWrite(request) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: request,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.org }),
  })
}

// Replace the join code (the reply is the org with its new code)
export function useRotateCode() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api("/org/join-code", { method: "POST" }),
    onSuccess: (org) => queryClient.setQueryData(keys.org, org),
  })
}

// Make member userId a player or an author
export const useSetMemberRole = () =>
  useOrgWrite(({ userId, role }) =>
    api(`/org/members/${userId}`, { method: "PATCH", body: { role } }),
  )

// Remove member userId from the org
export const useRemoveMember = () =>
  useOrgWrite((userId) => api(`/org/members/${userId}`, { method: "DELETE" }))
