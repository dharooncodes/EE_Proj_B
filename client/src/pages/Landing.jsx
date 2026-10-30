// Author:      Wajid Ali Saleem Chaudhry
// Description: Landing page hero from index.html (the sign-in modal
//              is added with auth).

// Title, tagline and the scrolling ECG trace
export function Landing() {
  return (
    <section
      className="relative flex flex-1 flex-col items-center justify-center
        overflow-hidden px-6 text-center"
    >
      <div
        aria-hidden="true"
        className="ecg-line absolute inset-x-0 top-1/2 -z-10
          -translate-y-1/2"
      />
      <h1 className="mb-4 font-serif text-5xl uppercase tracking-wide">
        Diagnosis <span className="neon-text font-sans font-bold">Unknown</span>
      </h1>
      <p className="max-w-xl text-sm uppercase tracking-widest text-muted">
        A clinical reasoning game for medical trainees
      </p>
    </section>
  )
}
