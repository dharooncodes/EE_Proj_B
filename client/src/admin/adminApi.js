// Author:      Wajid Ali Saleem Chaudhry
// Description: Server data for the admin command centre — platform
//              counts, organisations and their retention periods, every
//              user's role and org, and the audit log.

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

// One page of audit rows, optionally one action group and one org
// (blank = all); the previous page stays on screen while loading
export const useAudit = (group, org, page) =>
  useQuery({
    queryKey: keys.adminAudit(group, org, page),
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page) })
      if (group) params.set("group", group)
      if (org) params.set("org", org)
      return api(`/admin/audit?${params}`)
    },
    placeholderData: keepPreviousData,
  })

// An admin write: every admin view may have changed. The refetch is not
// awaited: it can remove the row that made the write, and then that
// row's own onSuccess (the confirmation) would never run.
function useAdminWrite(request) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: request,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: keys.admin })
    },
  })
}

// Provision { name, orgAdminEmail? }; resolves to the new org. With an
// email, fails with REAUTH_REQUIRED (403) without a recent password.
export const useCreateOrg = () =>
  useAdminWrite((body) => api("/admin/orgs", { method: "POST", body }))

// Put user userId in { role, organizationId }. Making an admin or org
// admin fails with REAUTH_REQUIRED (403) without a recent password.
export const usePlaceUser = () =>
  useAdminWrite(({ userId, role, organizationId }) =>
    api(`/admin/users/${userId}`, {
      method: "PATCH",
      body: { role, organizationId },
    }),
  )

// Remove user userId's authenticators and end their sessions (M4).
// Fails with REAUTH_REQUIRED (403) without a recent password.
export const useResetMfa = () =>
  useAdminWrite((userId) =>
    api(`/admin/users/${userId}/mfa-reset`, { method: "POST" }),
  )

// Set university orgId's idle period in days (null = platform default)
export const useSetRetention = () =>
  useAdminWrite(({ orgId, idleDays }) =>
    api(`/admin/orgs/${orgId}/retention`, {
      method: "PUT",
      body: { idleDays },
    }),
  )

// Delete university orgId after its exact name was typed (H2);
// resolves to { name, members, cases, attemptsOnCases }
export const useDeleteOrg = () =>
  useAdminWrite(({ orgId, confirmName }) =>
    api(`/admin/orgs/${orgId}`, { method: "DELETE", body: { confirmName } }),
  )
