// Author:      Wajid Ali Saleem Chaudhry
// Description: Inline reminder not to type identifiable patient
//              information, shown where free text is written
//              (compliance H11; AttestDialog is the formal check).

export const NO_PHI_AUTHOR =
  "Don't include anything that could identify a real patient, such as " +
  "a name, date of birth, address, postcode, NHS or record number, " +
  "exact dates, or an age over 89. Use fictional or fully anonymised " +
  "details."

export const NO_PHI_NOTES =
  "Notes are for this practice case. Don't add details of real patients."

// One muted line; pass id so a field can point aria-describedby here
export function NoPhiReminder({ id, text = NO_PHI_AUTHOR }) {
  return (
    <p id={id} className="text-xs leading-relaxed text-muted">
      {text}
    </p>
  )
}
