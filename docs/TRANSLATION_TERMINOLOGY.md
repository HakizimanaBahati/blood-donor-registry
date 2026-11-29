# Translation terminology checklist (en / rw / fr)

This checklist records the vocabulary used by the current catalogs and the items
that still need sign-off from a **fluent Kinyarwanda medical-language reviewer**.
It is a maintenance aid, not a claim of certified medical translation.

## Canonical vocabulary

| English concept | Kinyarwanda (current) | French (current) | Status |
|---|---|---|---|
| Blood donor | `umuteranku` / `abateranku` | `donneur` | Consistent. Kinyarwanda word form needs reviewer sign-off. |
| Blood donation | `itangwa ry'amaraso` (provisional) | `don` | **Needs Kinyarwanda reviewer** — see below. |
| Last donation date | `itariki y'itangwa ry'amaraso rya nyuma` | `date du dernier don` | Revised; Kinyarwanda term provisional. |
| Donor eligibility | `kujuje ibisabwa` | `éligibilité` / `éligible` | Consistent. |
| Blood request | `icyifuzo` / `ibyifuzo` | `demande de sang` / `demande` | HTTP/API "request" uses `ubusabe` (rw) and `requête` (fr). |
| Blood inventory / units | `ibice` | `unités` | `ibice` is generic; reviewer may prefer a blood-unit term. |
| Hospital | `ibitaro` | `hôpital` | Consistent. Keep literal IDs (`hospital_id`, `ID y'ibitaro`, `ID de l'hôpital`). |
| Access token | `talisimu yo kwinjira` | `jeton d'accès` | Needs Kinyarwanda reviewer for `talisimu`. |
| Authentication / sign-in | `kwinjira` / `ubwemezo` | `authentification` / `connexion` | Keep the distinction between auth and sign-in. |
| Clinical screening | `isuzuma rya klinike` (provisional) | `examen clinique` | **Needs Kinyarwanda medical reviewer.** |
| Preliminary registry screening | `isuzuma ry'ibanze rya rejisitiri` | `contrôle préliminaire du registre` | Distinguish from clinical screening. |
| 90-day rule | `itegeko ry'iminsi 90` | `règle des 90 jours` | Consistent. |
| Password reset | `gusimbuza ijambobanga` | `réinitialisation du mot de passe` | French unified; Kinyarwanda phrase needs reviewer preference check. |
| JWT audience / issuer / subject | `uwagenewe` / `uwayikoreye` / `umwirondoro (sub)` | `audience` / `émetteur` / `champ sub` | Aligned across frontend and backend. |

## Consistency rules

1. Keep placeholders verbatim: `%(count)s`, `%(unit)s`, `%(types)s`, `{count}`,
   `{name}`, `{type}`, `{units}`, `{hospital}`, `{page}`, `{pageCount}`, `{total}`.
2. Never translate codes, field names, enum values, `Django`, `API`, `JWT`,
   `Bearer`, `true`/`false`, `hospital_id` or `public.profiles`.
3. Use `tp()` for count-dependent UI strings. French treats `0` as singular;
   Kinyarwanda treats only `1` as singular. Backend plurals use the `.po`
   `Plural-Forms` header (`fr: n > 1`, `rw: n != 1`).
4. "Blood request" (`icyifuzo` / `demande`) and "HTTP request"
   (`ubusabe` / `requête`) are different concepts; do not reuse one term for both.
5. Eligibility is a **registry rule**, not a clinical assessment. Never present a
   server-computed 90-day result as medical clearance; both locales must retain
   the "clinical screening still required" clause.

## Items requiring a fluent Kinyarwanda medical-language reviewer

These were corrected from clearly wrong or misleading wording, but the chosen
replacements are provisional and should be confirmed before clinical use:

- The noun for "donation". Earlier catalogs mixed `iteka` ("story/history") and
  `ikigeranyo` (not a donation term). `itangwa ry'amaraso` is now used
  consistently; confirm the accepted clinical/administrative term.
- `guteranka` (backend) versus `guteranku` (older frontend tagline). The verb
  form and the donor noun `umuteranku` need one approved spelling.
- `isuzuma rya klinike` for "clinical screening" and `isuzuma ry'ibanze rya
  rejisitiri` for "preliminary registry screening".
- `talisimu` for "token"; confirm it is the accepted technical loanword and not
  confused with its everyday meaning.
- The wait phrasing `Tegereza %(count)s %(unit)s.` now avoids the ungrammatical
  adjective `andi` before both singular `umunsi` and plural `iminsi`. Confirm the
  natural phrasing for "wait N more days".
- `Incye` for "Overview", `mu bikorwa nyabyo` for "in production", and the
  password-recovery phrase `gusimbuza ijambobanga` are fluentness choices, not
  correctness fixes.
- `ibice` for blood "units" and `ibimenyetso` for password "characters".

## French items for a native reviewer (lower priority)

- `Jours depuis le dernier don` was aligned with `Dernier don`; confirm whether
  "depuis la dernière prise de sang" is preferred.
- "Signed-in identity" is rendered as `identité connectée`; a clearer phrase may
  be `identité de la session ouverte`.
- JWT `subject` uses `champ sub` in the UI and `sujet` in an API error. Prefer
  one formulation; the HTTP header name `Authorization` is intentionally left
  untranslated.
- Nav `Demandes` is correct but `Demandes de sang` is more explicit.

## Review log

- Both catalogs were reviewed string-by-string against the English sources on
  2026-11-29. Meaning-changing errors (permission wording reversed, wrong
  donation noun, wrong "contact details" wording, inconsistent donor term,
  French `donateur`, `Type sanguin`, `public cible`) were corrected and the
  `.mo` files regenerated with `backend/scripts/compile_translations.py`.
