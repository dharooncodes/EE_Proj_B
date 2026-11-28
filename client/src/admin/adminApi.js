// Author:      Wajid Ali Saleem Chaudhry
// Description: Server data for the admin command centre — platform
//              counts, organisations and every user's role and org.

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { api } from "../lib/api.js"
import { keys } from "../lib/queries.js"

// Orgs, users by role, cases by status, attempts in progress
export const useStats = () =>
  useQuery({ queryKey: keys.adminStats, queryFn: () => api("/admin/stats") })

// Every organisation with its member count
export const useOrgs = () =>
  useQuery({ queryKey: keys.adminOrgs, queryFn: () => api("/admin/orgs") })

// One page of users matching query (blank = everyone); the previous
// page stays on screen while the next one loads
export const useUsers = (query, page) =>
  useQuery({
    queryKey: keys.adminUsers(query, page),
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page) })
      if (query) params.set("q", query)
      return api(`/admin/users?${params}`)
    },
    placeholderData: keepPreviousData,
  })

// An admin write: every admin view may have changed
function useAdminWrite(request) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: request,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.admin }),
  })
}

// Provision { name, orgAdminEmail? }; resolves to the new org
export const useCreateOrg = () =>
  useAdminWrite((body) => api("/admin/orgs", { method: "POST", body }))

// Put user userId in { role, organizationId }
export const usePlaceUser = () =>
  useAdminWrite(({ userId, role, organizationId }) =>
    api(`/admin/users/${userId}`, {
      method: "PATCH",
      body: { role, organizationId },
    }),
  )

// Delete university orgId after its exact name was typed (H2);
// resolves to { name, members, cases, attemptsOnCases }
export const useDeleteOrg = () =>
  useAdminWrite(({ orgId, confirmName }) =>
    api(`/admin/orgs/${orgId}`, { method: "DELETE", body: { confirmName } }),
  )
