// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests that a problem's field path is put into words
//              (compliance M3).

import { describe, expect, it } from "vitest"
import { problemLabel } from "./editorShared.js"

describe("problemLabel", () => {
  // Every shape of path the form and the server send
  it.each([
    ["patientAge", "Age"],
    ["vitals", "Vital signs"],
    ["actions[1]", "Action 2"],
    ["actions[1].cost", "Action 2: Cost in moves"],
    ["timeline[0].storyDay", "Event 1: Day"],
    ["history[2].body", "History section 3: Text"],
    ["symptoms[0].revealedBy", "Symptom 1: Revealed by"],
  ])("words %s", (path, words) => {
    expect(problemLabel(path)).toBe(words)
  })

  // A path the list doesn't know is better shown than hidden
  it("keeps what it doesn't know", () => {
    expect(problemLabel("somethingNew")).toBe("somethingNew")
    expect(problemLabel("constructor")).toBe("constructor")
    expect(problemLabel("vitals[0].colour")).toBe("Vital sign 1: colour")
  })
})
