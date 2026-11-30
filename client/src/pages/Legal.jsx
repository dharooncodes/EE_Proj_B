// Author:      Wajid Ali Saleem Chaudhry
// Description: /legal/:doc — the placeholder privacy notice, terms,
//              cookie notice, university DPA (compliance C1) and
//              accessibility statement (M3), each under a "needs legal
//              review" banner.

import { Link, useParams } from "react-router"
import { PageHeader } from "../components/PageHeader.jsx"
import { LEGAL_PAGES, TERMS_VERSION } from "../content/legal.js"
import { usePageTitle } from "../lib/usePageTitle.js"
import { NotFound } from "./NotFound.jsx"

// One legal page; unknown names get the normal 404 page
export function Legal() {
  const { doc } = useParams()
  const page = Object.hasOwn(LEGAL_PAGES, doc) ? LEGAL_PAGES[doc] : null
  usePageTitle(page?.title)
  if (!page) return <NotFound />

  return (
    <article className="mx-auto w-full max-w-3xl space-y-6 p-6">
      <PageHeader title={page.title} subtitle={page.summary} />
      <p
        role="note"
        className="rounded-lg border border-danger p-3 text-sm font-semibold
          text-danger"
      >
        Draft. Needs legal review: this page is a placeholder, not final legal
        text.
      </p>
      {page.sections.map((section) => (
        <section key={section.heading} className="space-y-2">
          <h2 className="font-serif text-xl font-bold">{section.heading}</h2>
          {section.paragraphs?.map((text) => (
            <p key={text} className="text-ink-2">
              {text}
            </p>
          ))}
          {section.items && (
            <ul className="list-disc space-y-1 pl-6 text-ink-2">
              {section.items.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          )}
        </section>
      ))}
      <p className="text-xs text-muted">
        {/* The statement is not part of the accepted terms */}
        {doc !== "accessibility" && `Version ${TERMS_VERSION}. `}
        See also the{" "}
        <Link to="/legal/privacy" className="underline hover:text-accent">
          privacy notice
        </Link>
        ,{" "}
        <Link to="/legal/terms" className="underline hover:text-accent">
          terms
        </Link>
        ,{" "}
        <Link to="/legal/cookies" className="underline hover:text-accent">
          cookie notice
        </Link>
        ,{" "}
        <Link to="/legal/dpa" className="underline hover:text-accent">
          university DPA
        </Link>{" "}
        and{" "}
        <Link to="/legal/accessibility" className="underline hover:text-accent">
          accessibility statement
        </Link>
        .
      </p>
    </article>
  )
}
