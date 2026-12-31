# Editorial dossier composition

An author can add sections, dated events and photos in the existing dossier
editor. No new storage or separate publication is introduced. Existing prose,
source references, relationship bindings and story version behavior are retained.

- A standalone paragraph beginning with `## ` is an authored section title
  in biography/family, or group title in relationships.
- In biography/family a paragraph beginning `YYYY-MM-DD — Event title`
  presents a dated event; following lines are its description. The editor
  inserts a valid date from the existing themed date picker. The authored order
  is preserved; no automatic chronology or classification is inferred.
- A separate paragraph with `[[photo:ID]]` is an illustration, optionally
  followed on the next line by a caption. Use the gallery chooser, not an
  external URL.
- An existing relationship paragraph can contain one standalone
  `[[portrait:ID]]` line below its `Name — relationship` heading. The portrait
  chooser is part of the existing relationship binding editor; removal leaves
  the ordinary linked avatar or monogram. Group headings do not create links.
- A maximum of 12 image references per dossier version is accepted, within
  existing field and total payload limits. All references must be non-trashed
  image records in the same phone's gallery. Publication does not grant access
  to a private album. Reader responses remove inaccessible illustration blocks (including their
  captions) and unavailable portrait marker IDs, and provide only currently
  authorized image references. The media endpoint
  checks permission again. Authors may remove unavailable markers in the
  editor; no original is deleted by removing a marker.
- Translations preserve authored block order, dates and photo references.
  Heading labels and captions may be translated. The original source
  fingerprint and explicit publication remain unchanged by translation.
- Optional cover during phone creation uses a private album and the existing
  avatar assignment contract. Creation and media upload are separate writes:
  on cover failure, the created phone remains, the UI refreshes the catalogue
  and reports that the cover was not assigned. No automatic replay of a
  failed or ambiguous creation/upload is performed. Existing avatar and
  original-media access rules still apply.

These are explicit author choices. The renderer does not rewrite legacy
prose or generate relationships, events, or artwork. The format is compatible
with existing SQLite/PostgreSQL versioned dossier fields; no schema upgrade
or new media retention rule is needed.
