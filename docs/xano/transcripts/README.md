# Transcripts: the Xano side

Workspace 2 (school operations), API group **Transcripts**, canonical
`sfa-transcripts`. It sits beside `toddle_term_grades`, which this year's
grades come from. Everything here is an addition: no existing table, endpoint
or record changes.

Not created yet. To set up:

1. Make a random key of 32 or more characters. Put its SHA-256 in
   `guard.xs` where it says `KEY_SHA256`, and the key itself in Apply's Vercel
   project as `XANO_TRANSCRIPTS_KEY`. Never commit the key.
2. Create the two tables (`tables.xs`), the guard (`guard.xs`), the API group,
   then the four endpoints (`endpoints.xs`).
3. Check that each endpoint refuses a request without the key before any grade
   is saved.

`transcripts` holds one row per student, with everything staff typed as one
JSON value (shape: `lib/transcript/schema.ts`). Letters, GPA and credits are
worked out by `lib/transcript/rules.ts` and never stored.

`transcript_log` only grows. `saved` keeps the copy a save replaced;
`printed` keeps what an official copy showed, its signer's name and title included.
