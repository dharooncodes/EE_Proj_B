// Author:      Wajid Ali Saleem Chaudhry
// Description: Round profile picture — the uploaded photo when there
//              is one, else the player's initials. Decorative: the
//              name is always written next to it or in a label.

import { useAvatarImage } from "../auth/profile.js"

// Up to two initials from the display name, else the email's first
// letter; "?" while the profile loads
function initials(profile) {
  const name = profile?.displayName?.trim()
  if (name) {
    const words = name.split(/\s+/)
    const letters = words.length > 1 ? words[0][0] + words.at(-1)[0] : name[0]
    return letters.toUpperCase()
  }
  return profile?.email?.[0]?.toUpperCase() ?? "?"
}

// <Avatar profile={profile} className="h-10 w-10 text-sm" />
export function Avatar({ profile, className = "h-10 w-10 text-sm" }) {
  const image = useAvatarImage(profile)
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center overflow-hidden
        rounded-full bg-field font-extrabold text-ink ${className}`}
    >
      {image ? (
        <img src={image} alt="" className="h-full w-full object-cover" />
      ) : (
        initials(profile)
      )}
    </span>
  )
}
