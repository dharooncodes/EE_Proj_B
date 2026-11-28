// Author:      Wajid Ali Saleem Chaudhry
// Description: Counted nouns in plain English ("1 member", "3 cases").

// "n word" with an "s" added unless n is exactly 1
export const counted = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`
