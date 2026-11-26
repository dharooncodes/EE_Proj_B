// Author:      Wajid Ali Saleem Chaudhry
// Description: One line icon per discipline, picked by slug, drawn on a
//              24px grid in the current text colour. Disciplines
//              without their own icon yet get a plain medical cross.

// SVG path for a circle, so every icon fits in one <path>
const circle = (x, y, r) =>
  `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`

const CROSS = "M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"

// Slug -> path data (slugs from the disciplines seed migration)
const ICONS = {
  "internal-medicine":
    "M5 3v5a5 5 0 0 0 10 0V3M10 13v2.5a4.5 4.5 0 0 0 9 0V13" +
    circle(19, 11, 2),
  geriatrics: "M9 21V8a4 4 0 0 1 8 0v1.5M7 21h4",
  cardiology:
    "M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.3a4.3 4.3 0 0 1 7.5 " +
    "2.5C19.5 15.4 12 20 12 20zM12 7.3V3.5M15 4.5l-3 2",
  "emergency-medicine":
    "M7 18v-6a5 5 0 0 1 10 0v6M5 18h14v3H5zM12 2.5v1.5M4 6l1.1 1.1" +
    "M20 6l-1.1 1.1",
  pediatrics: circle(9, 9, 5) + "M12.5 12.5L19 19M17 21l4-4",
  neurology:
    "M12 5a3 3 0 0 0-5.8 1A3 3 0 0 0 4 11a3 3 0 0 0 1.5 5A3 3 0 0 0 10 " +
    "19a2 2 0 0 0 2-1V5zM12 5a3 3 0 0 1 5.8 1A3 3 0 0 1 20 11a3 3 0 0 " +
    "1-1.5 5A3 3 0 0 1 14 19a2 2 0 0 1-2-1",
  dermatology:
    "M3 8c2-1.5 4 1.5 6 0s4-1.5 6 0 4 1.5 6 0M3 13h18M3 18h18M14 5v9.5" +
    circle(14, 16, 1.5),
  psychiatry:
    "M15 21v-3h2a2 2 0 0 0 2-2v-2l2-1-2-3.5A7 7 0 1 0 7 15.5V21" +
    "M11 9.5a1.6 1.6 0 1 1 1.6 1.6",
  pulmonology:
    "M12 4v8M12 12l-3-2M12 12l3-2M9 8c-3 0-5 5-5 9a2 2 0 0 0 3 2l2-1V8z" +
    "M15 8c3 0 5 5 5 9a2 2 0 0 1-3 2l-2-1V8z",
  oncology:
    "M12 3a3 3 0 0 0-3 3c0 2 1.5 4 3 6.5C13.5 10 15 8 15 6a3 3 0 0 0-3-3z" +
    "M9.5 10L5 20l3-1 1.5 3L14 13M14.5 10L19 20l-3-1-1.5 3L10 13",
  ophthalmology:
    "M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z" + circle(12, 12, 3),
  hematology:
    "M12 3s-6 6.5-6 11a6 6 0 0 0 12 0c0-4.5-6-11-6-11z" +
    "M9.5 15a2.5 2.5 0 0 0 2.5 2.5",
  orthopedics:
    "M15.5 8.5l-7 7" +
    circle(16.5, 5.5, 2) +
    circle(18.5, 7.5, 2) +
    circle(5.5, 16.5, 2) +
    circle(7.5, 18.5, 2),
  "infectious-disease":
    circle(12, 12, 5) +
    "M12 7V4.5M12 17v2.5M7 12H4.5M17 12h2.5" +
    circle(12, 3.5, 1) +
    circle(12, 20.5, 1) +
    circle(3.5, 12, 1) +
    circle(20.5, 12, 1),
  gastroenterology: "M9 3v4a4 4 0 0 0 4 4h1a5 5 0 0 1 0 10H9a5 5 0 0 1-5-5",
  nephrology:
    "M15 4c-4 0-7 3-7 8s3 8 7 8 5-2 5-4-2-2.5-2-4 2-2 2-4-1-4-5-4zM8 12H4",
  endocrinology:
    "M12 8v9M12 10c-1-3-3-5-5-5s-3 2-3 5 1 7 4 7 4-3 4-7z" +
    "M12 10c1-3 3-5 5-5s3 2 3 5-1 7-4 7-4-3-4-7z",
  otolaryngology:
    "M7 9a5 5 0 0 1 10 0c0 3-3 4-3 7a3 3 0 0 1-6 0" +
    "M10 9a2 2 0 0 1 4 0c0 1.5-2 2-2 3",
  "obstetrics-gynecology":
    "M3 11h10V3a8 8 0 0 1 8 8 5 5 0 0 1-5 5H8a5 5 0 0 1-5-5z" +
    circle(8, 20, 1.5) +
    circle(16, 20, 1.5),
  "general-surgery": "M21 3l-9.5 9.5M11.5 12.5L3 21c4 0 8-2 10.5-4.5z",
  radiology:
    "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 " +
    "2-2zM12 6v12M8 9h8M8 12h8M9 15h6",
  "intensive-care":
    "M3 7v12M3 15h18v4M21 15v-3a3 3 0 0 0-3-3h-8v6" + circle(6.5, 11.5, 1.5),
  "family-medicine":
    "M3 11l9-7 9 7v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM12 11v6M9 14h6",
  anesthesiology:
    "M7 10a5 5 0 0 1 10 0v2a5 5 0 0 1-10 0zM12 17v4M9 21h6M4 9l3 2" +
    "M20 9l-3 2",
  "medical-genetics":
    "M8 3c0 5 8 6 8 9s-8 4-8 9M16 3c0 5-8 6-8 9s8 4 8 9M9 6h6M9 18h6" +
    "M10 12h4",
  "sleep-medicine":
    "M19 14.5A7.5 7.5 0 1 1 9.5 5a6 6 0 0 0 9.5 9.5zM15 3h4l-4 4h4",
  immunology:
    "M12 3l8 3v6c0 4.5-3.5 8-8 9-4.5-1-8-4.5-8-9V6zM12 8.5v7M8.5 12h7",
  pathology:
    "M5 21h14M8 21v-2h8v2M13 4l3 3-5 5-3-3zM11.5 12A5 5 0 0 1 16 19" +
    "M15 5l2-2",
  "preventive-medicine":
    "M14 4l6 6M17 7l-9 9-3-3 9-9M6.5 14.5L3 18M10 10l2 2M12 8l2 2",
  "palliative-care":
    "M3 15h4l5 3 6-2a1.5 1.5 0 0 0-1-3h-4M7 15v5H3M12 11s-3.5-2-3.5-4.5" +
    "a2 2 0 0 1 3.5-1.2 2 2 0 0 1 3.5 1.2C15.5 9 12 11 12 11z",
  "sports-medicine": circle(12, 14, 7) + "M12 14v-4M10 3h4M12 3v4M18 6l1.5-1.5",
  "vascular-surgery": "M12 21v-9M12 12L6 6M12 12l6-6M6 6V3M18 6V3M6 6H3M18 6h3",
}

// Decorative icon for a discipline; className sets size and colour
export function SpecialtyIcon({ slug, className = "h-7 w-7" }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d={ICONS[slug] ?? CROSS} />
    </svg>
  )
}
