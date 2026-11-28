// Author:      Wajid Ali Saleem Chaudhry
// Description: Saving data the API sent as a file on the user's device.

// Data export file name with the UTC date, matching the API's own
export const exportFileName = (now = new Date()) =>
  `diagnosis-unknown-data-${now.toISOString().slice(0, 10)}.json`

// University export file name: its id and the UTC date, as the API's
export const orgExportFileName = (orgId, now = new Date()) =>
  `org-export-${orgId}-${now.toISOString().slice(0, 10)}.json`

// Hand a Blob to the browser as a download, then free its URL
export function saveBlob(blob, fileName) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = fileName
  document.body.append(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
