// Author:      Wajid Ali Saleem Chaudhry
// Description: Server data for authoring — the case list, one case's
//              editor document, saving, deleting and status changes.
//              Every write puts the server's answer into the cache.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { api } from "../lib/api.js"
import { keys } from "../lib/queries.js"

// --- Reads ---

// Cases the caller may author or review, optionally one status
export const useAuthorCases = (status) =>
  useQuery({
    queryKey: keys.authorCases(status),
    queryFn: () => api(`/author/cases${status ? `?status=${status}` : ""}`),
  })

// One case's full document, answer included
export const useAuthorCase = (id) =>
  useQuery({
    queryKey: keys.authorCase(id),
    queryFn: () => api(`/author/cases/${id}`),
    enabled: Boolean(id),
  })

// Who changed the case's status, when, and why (only while wanted)
export const useCaseHistory = (id, enabled = true) =>
  useQuery({
    queryKey: keys.caseHistory(id),
    queryFn: () => api(`/author/cases/${id}/history`),
    enabled,
  })

// The case as players will see it, all unlocked, with the answer
export const useCasePreview = (id) =>
  useQuery({
    queryKey: keys.casePreview(id),
    queryFn: () => api(`/author/cases/${id}/preview`),
  })

// --- Writes ---

// A write whose reply is the case's new document: cache it, and mark
// the lists, its history and its preview stale
function useCaseWrite(request) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: request,
    onSuccess: (doc) => {
      queryClient.setQueryData(keys.authorCase(doc.id), doc)
      queryClient.invalidateQueries({ queryKey: keys.authorLists })
      queryClient.invalidateQueries({ queryKey: keys.caseHistory(doc.id) })
      queryClient.invalidateQueries({ queryKey: keys.casePreview(doc.id) })
    },
  })
}

// Start a draft from a save body (no version)
export const useCreateCase = () =>
  useCaseWrite((body) => api("/author/cases", { method: "POST", body }))

// Save the whole document over the draft (body carries its version)
export const useSaveCase = (id) =>
  useCaseWrite((body) => api(`/author/cases/${id}`, { method: "PUT", body }))

// Move the case to status `to`, with a note when sending it back;
// attest = the no-patient-information tick, needed to submit/publish
export const useChangeStatus = (id) =>
  useCaseWrite(({ to, note = null, attest = false }) =>
    api(`/author/cases/${id}/status`, {
      method: "POST",
      body: { to, note, attestNoPatientData: attest },
    }),
  )

// The university admin approves an in-review case for the public
// library (H4); agree = accepted the content licence in the dialog
export const useGivePublicConsent = (id) =>
  useCaseWrite(({ agree }) =>
    api(`/author/cases/${id}/public-consent`, {
      method: "POST",
      body: { agreeLicence: agree },
    }),
  )

// Record who clinically reviewed the case and when (H6); allowed in
// any status, so a published case can be re-reviewed in place
export const useRecordClinicalReview = (id) =>
  useCaseWrite(({ name, credentials, reviewedOn }) =>
    api(`/author/cases/${id}/clinical-review`, {
      method: "PUT",
      body: {
        reviewerName: name,
        reviewerCredentials: credentials,
        reviewedOn,
      },
    }),
  )

// Delete a draft nobody has played. Its cached document is left to
// expire: removing it while the editor still shows it would refetch
// the deleted case before the page moves on.
export function useDeleteCase(id) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api(`/author/cases/${id}`, { method: "DELETE" }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: keys.authorLists }),
  })
}
