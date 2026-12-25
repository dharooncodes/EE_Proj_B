// Author:      Wajid Ali Saleem Chaudhry
// Description: The password step in a dialog of its own, for actions
//              that start from a button on the page rather than from a
//              dialog (saving a role, exporting a university).

import { Modal } from "../components/Modal.jsx"
import { useProfile } from "./profile.js"
import { Reauthenticate } from "./Reauthenticate.jsx"

// Ask for the password while open; closing returns focus to the button
export function PasswordDialog({
  open,
  purpose,
  confirmLabel,
  onClose,
  onConfirmed,
}) {
  const { data: profile } = useProfile()
  return (
    <Modal open={open} onClose={onClose} title="Enter your password">
      <Reauthenticate
        email={profile?.email}
        purpose={purpose}
        confirmLabel={confirmLabel}
        onCancel={onClose}
        onConfirmed={onConfirmed}
      />
    </Modal>
  )
}
