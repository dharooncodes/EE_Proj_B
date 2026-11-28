// Author:      Wajid Ali Saleem Chaudhry
// Description: Server data for case problem reports (H5): a player
//              files one; handlers page, resolve and reopen theirs.

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { api } from "../lib/api.js"
import { keys } from "../lib/queries.js"

// Report { category, details } on caseId; resolves to { id }
export const useReportCase = (caseId) =>
  useMutation({
    mutationFn: (body) =>
      api(`/cases/${caseId}/reports`, { method: "POST", body }),
  })

// One page of the caller's open or resolved reports, newest first;
// the previous page stays on screen while the next one loads
export const useReports = (status, page) =>
  useQuery({
    queryKey: keys.reportPage(status, page),
    queryFn: () => api(`/reports?status=${status}&page=${page}`),
    placeholderData: keepPreviousData,
  })

// Resolve { id, note? } or reopen { id }; both queues refresh
function useReportMove(path, toBody) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (args) =>
      api(`/reports/${args.id}/${path}`, {
        method: "POST",
        body: toBody(args),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.reports }),
  })
}

// Mark { id, note? } resolved
export const useResolveReport = () =>
  useReportMove("resolve", ({ note }) => ({ note: note || null }))

// Put { id } back in the open queue
export const useReopenReport = () => useReportMove("reopen", () => undefined)
