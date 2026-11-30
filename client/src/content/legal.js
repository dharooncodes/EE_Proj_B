// Author:      Wajid Ali Saleem Chaudhry
// Description: Placeholder legal pages: privacy notice, terms of
//              use, cookie and storage notice, university DPA template
//              (compliance C1) and accessibility statement (M3). NOT
//              final: every page carries a "needs legal review" banner
//              until a lawyer signs off.

// TODO: legal review of every page before any real user signs up

// Must equal server/app/domain/terms.py TERMS_VERSION; bump both when
// the privacy, terms, cookie or DPA page or the disclaimer changes. The
// accessibility statement is not something users accept: no bump.
export const TERMS_VERSION = "2026-11-30-draft"

// Shown in square brackets wherever a lawyer or the company must fill
// something in
const COMPANY = "[Company legal name]"
const CONTACT = "[privacy contact email]"
const ACCESS_CONTACT = "[accessibility contact email]"

// Each page: title, a one-line summary and sections of paragraphs or
// bullet lists ({ heading, paragraphs?, items? })
export const LEGAL_PAGES = {
  privacy: {
    title: "Privacy notice",
    summary:
      "What personal data Diagnosis Unknown holds, why, for how long, " +
      "and your rights.",
    sections: [
      {
        heading: "Who we are",
        paragraphs: [
          `${COMPANY} runs Diagnosis Unknown. For people who sign up ` +
            "themselves, we are the data controller. Contact: " +
            `${CONTACT}.`,
          "If you joined through your university, the university is " +
            "the controller of your data and we process it on its " +
            "instructions. Ask your university first; we will help it " +
            "answer you.",
        ],
      },
      {
        heading: "What we collect",
        items: [
          "Account: email address, password (held by our login provider; " +
            "we never see it), role and university, if any.",
          "Profile, if you add them: display name, pronouns, profile " +
            "picture, display settings.",
          "Play: the cases you play, the moves you make, your notes and " +
            "questions, your answers, confidence and scores.",
          "Leaderboard, if you use it: a generated nickname once you " +
            "ask for one and, while you choose to appear, when you " +
            "switched it on and your points. Others who can see your " +
            "board are shown the nickname and points and nothing else; " +
            "a university's board is seen only by its own members.",
          "Records: when you accepted these terms and which version, and " +
            "that you confirmed you are 16 or over. We never ask for your " +
            "date of birth.",
          "Security: sign-in events with IP address (kept 90 days) and " +
            "short-lived rate-limit counters.",
        ],
      },
      {
        heading: "Why, and our legal basis",
        items: [
          "To provide the game you signed up for (contract).",
          "Showing you on a leaderboard: because you switched it on " +
            "(consent; switch it off in Settings at any time).",
          "To keep the service secure and stop abuse (legitimate " +
            "interests).",
          "To keep proof of what you agreed to and delete idle accounts " +
            "(legal obligation).",
          "Your profile picture: because you chose to upload it (consent; " +
            "remove it at any time).",
        ],
      },
      {
        heading: "How long we keep it",
        items: [
          "Your account and play history: until you delete your account.",
          "Idle accounts: deleted after 2 years without activity, with an " +
            "email warning at least 30 days before. For a university's " +
            "members we set the period it asks for, from 1 to 6 years.",
          "Sign-ups never completed: 30 days. Sign-in security logs: 90 " +
            "days.",
        ],
      },
      {
        heading: "Who we share it with",
        paragraphs: [
          "Only the suppliers that run the service for us, listed in our " +
            "sub-processor list: database and login (Supabase, London), " +
            "hosting (Fly.io, London), bot protection (Cloudflare " +
            "Turnstile) and email delivery. We do not sell data, show " +
            "adverts or use analytics trackers. ARIA, the in-game " +
            "assistant, follows fixed rules and does not send your text " +
            "to any AI service.",
          "Data is hosted in the UK. Where a supplier is based in the US, " +
            "we rely on [UK IDTA / EU SCCs / Data Privacy Framework].",
        ],
      },
      {
        heading: "Your rights",
        items: [
          "Correct your details on your Profile page.",
          "Delete your account from your Profile page at any time.",
          `Get a copy of your data, or object or complain: email ${CONTACT}.`,
          "You can complain to the Information Commissioner's Office " +
            "(ico.org.uk) or your local data protection authority.",
        ],
      },
    ],
  },

  terms: {
    title: "Terms of use",
    summary: "The rules for using Diagnosis Unknown.",
    sections: [
      {
        heading: "The service",
        paragraphs: [
          `Diagnosis Unknown is an educational game run by ${COMPANY}. ` +
            "By creating an account you agree to these terms and to the " +
            "disclaimer.",
        ],
      },
      {
        heading: "Not medical advice",
        paragraphs: [
          "Cases are fictional or anonymised and simplified for teaching. " +
            "Nothing here is medical advice or a substitute for clinical " +
            "judgement, supervision or local guidelines. Do not use it to " +
            "make decisions about real patients.",
        ],
      },
      {
        heading: "Who can use it",
        items: [
          "You must be 16 or over.",
          "One account per person. Keep your password to yourself.",
          "University accounts are also subject to your university's " +
            "rules.",
        ],
      },
      {
        heading: "Fair use",
        items: [
          "Do not try to break, overload or get around the game's rules " +
            "or security.",
          "Do not upload anything unlawful or offensive as a profile " +
            "picture.",
          "Case authors must never include identifiable patient " +
            "information, and confirm this before every submission and " +
            "publication.",
        ],
      },
      {
        heading: "Content",
        paragraphs: [
          "We own the cases we write. A university owns the cases it " +
            "writes; a university case only joins the public library with " +
            "the university's and our approval, under [licence terms].",
        ],
      },
      {
        heading: "Ending your account",
        paragraphs: [
          "You can delete your account at any time. We may suspend " +
            "accounts that break these terms.",
        ],
      },
      {
        heading: "Liability and law",
        paragraphs: [
          "[Limitation of liability, changes to these terms and governing " +
            "law: to be written by a lawyer.]",
        ],
      },
    ],
  },

  cookies: {
    title: "Cookie and storage notice",
    summary: "What Diagnosis Unknown stores in your browser, and why.",
    sections: [
      {
        heading: "No tracking",
        paragraphs: [
          "We use no analytics, advertising or other non-essential " +
            "cookies, so we do not ask for cookie consent. If that ever " +
            "changes, we will ask before anything non-essential loads.",
        ],
      },
      {
        heading: "What we store",
        items: [
          "Sign-in session (diagnosis-unknown-auth): keeps you signed in. " +
            "Strictly necessary; removed when you sign out.",
          "Theme (theme) and display settings (ui-settings): remember the " +
            "choices you made. Kept until you clear them.",
          "Cloudflare Turnstile: security cookies that check you are not a " +
            "bot when you sign up or sign in. Strictly necessary.",
        ],
      },
    ],
  },

  dpa: {
    title: "University data processing agreement",
    summary:
      "Template terms for universities that enrol students (UK/EU GDPR " +
      "Article 28, FERPA).",
    sections: [
      {
        heading: "Roles",
        paragraphs: [
          "The university is the controller of its staff and students' " +
            `personal data on Diagnosis Unknown. ${COMPANY} is its ` +
            "processor and acts only on the university's documented " +
            "instructions, which are this agreement and the university's " +
            "use of the service.",
        ],
      },
      {
        heading: "Our commitments (Article 28)",
        items: [
          "Process the data only to provide the service.",
          "Keep it confidential; staff with access are bound to " +
            "confidentiality.",
          "Keep it secure: encryption in transit, least-privilege " +
            "database access, row-level security, tenant isolation, audit " +
            "logs.",
          "Use only the sub-processors on our published list, and tell " +
            "the university before adding or changing one.",
          "Help the university answer data subject requests and with " +
            "data protection impact assessments.",
          "Tell the university without undue delay after becoming aware " +
            "of a personal data breach.",
          "At the end of the contract, return the university's data " +
            "(export) and then delete its cases, students and their " +
            "progress.",
          "Provide the information needed to show compliance, and allow " +
            "audits on reasonable notice.",
        ],
      },
      {
        heading: "The data",
        items: [
          "Subjects: the university's students and staff.",
          "Data: account, profile, play history and scores, staff case " +
            "authoring records.",
          "Retention: idle member accounts are deleted after the period " +
            "the university instructs, from 1 to 6 years; by default " +
            "2 years.",
          "Location: London, UK, for all tenants.",
        ],
      },
      {
        heading: "Sharing cases in the public library",
        paragraphs: [
          "A university's cases stay within the university unless its " +
            "organisation admin approves one for the public library in " +
            "the service. Each approval is recorded (who and when) and " +
            "covers that version only: if the case is edited, it must be " +
            "approved again. By approving, the university grants " +
            `${COMPANY} a [licence terms: scope, duration, attribution, ` +
            "withdrawal] to show the case to all players. The university " +
            "keeps ownership and can ask for the case to be unpublished.",
        ],
      },
      {
        heading: "US universities (FERPA)",
        paragraphs: [
          "Student scores and attempts are education records. We act as " +
            "a school official with a legitimate educational interest, " +
            "under the university's direct control, and do not disclose " +
            "education records to third parties except as this agreement " +
            "allows.",
        ],
      },
      {
        heading: "Signatures",
        paragraphs: [
          "[Parties, term, liability, governing law and signature blocks: " +
            "to be written by a lawyer.]",
        ],
      },
    ],
  },

  // Claim only what has been tested; update after each new round
  accessibility: {
    title: "Accessibility statement",
    summary:
      "How accessible Diagnosis Unknown is, what we have and have not " +
      "tested, and how to report a problem.",
    sections: [
      {
        heading: "About this statement",
        paragraphs: [
          `This statement covers the Diagnosis Unknown website, run by ` +
            `${COMPANY}.`,
        ],
      },
      {
        heading: "What you can do",
        items: [
          "Switch between a dark and a light theme.",
          'Turn off the moving background line with the "Pause ' +
            'animation" button at the foot of the page. The line also ' +
            "stays still if your device is set to reduce motion.",
          "When signed in, choose another font in Settings, including " +
            "Atkinson Hyperlegible (made for low vision) and Lexend.",
          'Use the "Skip to content" link to move past the page header ' +
            "with a keyboard.",
        ],
      },
      {
        heading: "How accessible it is",
        paragraphs: [
          "We aim to meet level AA of the Web Content Accessibility " +
            "Guidelines (WCAG) 2.2. We have not yet confirmed that the " +
            "website fully meets it, because parts of it have not been " +
            "tested. We fixed the faults found in our latest checks.",
          "[Formal compliance status and list of content that is not " +
            "accessible: to be confirmed by a lawyer.]",
        ],
      },
      {
        heading: "What we have tested",
        paragraphs: [
          "These were our own checks, not an independent audit. We ran " +
            "them on a test copy of the website. Automated tools find only " +
            "some accessibility problems.",
        ],
        items: [
          "Automated checks of the main pages in a Chromium browser, in " +
            "both themes, including colour contrast and target size.",
          "The same pages at a width of 320 pixels, checking that the " +
            "page itself does not scroll sideways. Wide tables scroll " +
            "inside their own box.",
          "That the item with keyboard focus is not completely hidden " +
            "behind another part of the page.",
          "Using the student pages and case editor with a keyboard, and " +
            "zoomed to 200%.",
        ],
      },
      {
        heading: "What we have not tested",
        items: [
          "Screen readers. The website has not been tested with a screen " +
            "reader, including NVDA or VoiceOver, so we do not know how " +
            "well it works with them.",
          "The live version of the bot check shown when you sign up or " +
            "sign in.",
          "Using the review queue, university portal and admin centre " +
            "with a keyboard or zoomed in. These had automated checks only.",
          "Parts of the admin centre, used only by our own staff, have had " +
            "no checks.",
          "Phones and other touch devices, high contrast modes, custom " +
            "text spacing and fonts other than the default.",
          "Speech recognition software, screen magnifiers and browsers " +
            "that are not based on Chromium.",
        ],
      },
      {
        heading: "Report a problem or ask for another format",
        paragraphs: [
          "If something does not work for you, or you need information in " +
            `another format, email ${ACCESS_CONTACT}. Tell us the page, ` +
            "what went wrong and any assistive technology you use. We aim " +
            "to reply within [number] working days.",
          "If you joined through your university, you can also ask its " +
            "disability or accessibility team.",
        ],
      },
      {
        heading: "If you are unhappy with our reply",
        paragraphs: [
          "[Complaints and enforcement route, including whether the Public " +
            "Sector Bodies Accessibility Regulations 2018 apply: to be " +
            "confirmed by a lawyer.]",
        ],
      },
      {
        heading: "When this was prepared",
        paragraphs: [
          "This statement was prepared on 30 November 2026. The checks " +
            "above were last carried out on 30 November 2026.",
        ],
      },
    ],
  },
}

// Footer and sign-up links, in display order
export const LEGAL_LINKS = [
  { doc: "privacy", label: "Privacy" },
  { doc: "terms", label: "Terms" },
  { doc: "cookies", label: "Cookies" },
  { doc: "accessibility", label: "Accessibility" },
]
