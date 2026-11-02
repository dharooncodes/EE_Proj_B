// Author:      Wajid Ali Saleem Chaudhry
// Description: Wording helpers shared by the play panels.

// "1 move" / "2 moves" / "free"
export const costLabel = (cost) =>
  cost === 0 ? "free" : `${cost} move${cost === 1 ? "" : "s"}`

// Confidence levels as the API names them, with what players see
export const CONFIDENCE = [
  { value: "unsure", label: "Unsure" },
  { value: "reasonably_confident", label: "Reasonably confident" },
  { value: "certain", label: "Certain" },
]
