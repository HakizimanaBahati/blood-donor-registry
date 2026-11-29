# Internationalization (English / Kinyarwanda / French)

The registry supports three interface languages: **English (`en`, default)**,
**Kinyarwanda (`rw`)** and **French (`fr`)**. English remains the default for
server rendering and for any user with no stored preference, so existing
bookmarks, tests and API clients keep their current behaviour.

## Design

- **No locale in the URL.** All routes stay flat (`/donors`, `/requests/new`, …).
  A language preference is client state, not navigation state, so switching
  language never logs the user out and never triggers a page reload.
- **Frontend dictionaries are typed.** `frontend/lib/i18n/en.ts` is the source
  of truth for `TranslationKey`; `rw.ts` and `fr.ts` must match its shape.
  Missing keys fall back to English at runtime. Count-dependent strings use
  nested `one` / `other` keys and `tp()` (French treats `0` as singular).
- **Terminology is tracked** in [`TRANSLATION_TERMINOLOGY.md`](TRANSLATION_TERMINOLOGY.md),
  including items that still need a fluent Kinyarwanda medical-language reviewer.
- **Backend translations use Django gettext.** English msgids stay in source;
  `backend/locale/{rw,fr}/LC_MESSAGES/django.po` hold the translations and the
  compiled `.mo` files are committed so no build step is required at deploy time.
- **The API response shape is unchanged.** Only human-readable strings become
  language-dependent; codes, field names, statuses and eligibility flags stay
  identical.

## Language selection and persistence

`LanguageSelector` is a native `<select>` with an associated `<label>` and
`aria-label`, so it is usable by keyboard and assistive technology. It is
mounted in the authenticated `AppShell` header and on the public login,
auth-callback and reset-password pages.

On selection, `frontend/lib/i18n/locales.ts`:

1. stores the locale in `localStorage` under `bdr_locale`;
2. writes a non-HTTP-only `bdr_locale` cookie (`SameSite=Lax`, one year) as a
   **same-origin best effort** — a cookie set on the Vercel domain is not sent
   to the Render API, so it is never relied on for cross-origin requests;
3. updates `<html lang>` and the module-level locale store;
4. notifies React via `subscribeLocale` (no `window.location` change).

`I18nProvider` uses `useSyncExternalStore(subscribeLocale, getLocale,
getServerLocale)`. During hydration React uses the English server snapshot,
then `restoreLocale()` applies the stored preference. This avoids hydration
mismatches while restoring the choice on later visits. `getLocale()` also reads
the stored value once on demand, so requests started before that effect (for
example the initial profile fetch) still send the correct language. The
provider updates `document.title` and the `<meta name="description">` content;
the server-rendered metadata comes from the same English dictionary keys.

`useI18n()` returns English when called outside `I18nProvider`, keeping
isolated component tests simple. Its `formatDate`, `formatNumber`, `tp` (plural)
and `badgeLabel`/`statusLabel` helpers use the active locale.

## Backend locale negotiation

`backend/config/settings.py` enables `LocaleMiddleware`, declares
`LANGUAGES = [en, rw, fr]`, sets `LOCALE_PATHS` to `backend/locale`, and uses
the `bdr_locale` cookie name. `LocaleMiddleware` is deliberately placed
**before** `CommonMiddleware` so a language is active during URL resolution.
`SessionMiddleware` is not installed: the API is stateless (Supabase JWT auth,
no `request.session` usage, no `django_session` table in the Supabase schema),
and Django 6.1 negotiates locale without session data. No session-based
authentication was introduced. Django therefore resolves the request language
in this order: URL prefix (none used here) → `bdr_locale` cookie →
`Accept-Language` header → `LANGUAGE_CODE` (`en`).

`frontend/lib/api.ts` sends `Accept-Language` on every request:
`en` for English, and `fr,en;q=0.8` / `rw,en;q=0.8` for the other locales. This
is a permitted CORS request header in `django-cors-headers`. User-facing API
strings — validation errors, permission/JWT errors, eligibility explanations
and the uniform error envelope — are wrapped with `gettext`, `gettext_lazy` or
`gettext_lazy` / `ngettext` and translated by the catalogs. Internal exception
details are still never returned to the client.

Kinyarwanda is not shipped as a Django built-in locale, so the project catalog
also supplies its plural rule (`nplurals=2; plural=(n != 1);`) and the
`day`/`days` forms used in eligibility messages. French uses
`plural=(n > 1)`; English falls back to Django's built-in catalogue.

## Maintaining translations

1. **New UI text:** add the English string to `frontend/lib/i18n/en.ts`, then
   add the corresponding nested key to `rw.ts` and `fr.ts`. Use `t("...")` (or
   `tp("format.day", count)` for counts) in the component; do not hardcode
   visible text.
2. **New backend text:** wrap the user-facing string with `_(...)` (import from
   `django.utils.translation`), or `ngettext(...)` for plurals. Add the msgid to
   both `.po` catalogs.
3. **Compile catalogs** after editing any `.po` file (the repository does not
   require `msgfmt`):

   ```powershell
   & '.\.venv\Scripts\python.exe' backend\scripts\compile_translations.py
   ```

   Commit both `.po` and the generated `.mo` files.

4. **Verify** with the commands in `README.md` plus the i18n suites:

   ```powershell
   npm test -- --run __tests__/i18n.test.tsx __tests__/i18n-pages.test.tsx __tests__/api-locale.test.ts
   & '.\.venv\Scripts\python.exe' manage.py test common.tests.test_i18n --noinput
   ```

   (run the frontend command from `frontend/`, the backend command from
   `backend/`).

## Deployment notes

- No new runtime dependency, database column or environment variable is
  required. `Accept-Language` is sent by the frontend and is the authoritative
  channel when the frontend and API are on different domains; the cookie is
  written by the browser and is only useful for same-origin requests. No API
  CORS credential change is needed.
- Because `bdr_locale` is readable by JavaScript, it must not be used for
  authentication or authorisation; it selects presentation language only.
  `LANGUAGE_COOKIE_HTTPONLY=False` is deliberate.
- Pages are prerendered in English and translated after hydration. If a
  deployment requires fully localised server-rendered HTML, that would need
  locale-prefixed routes or per-request rendering and is out of scope here.
- `Intl` handles date/time and number formats. Rendering of the `rw-RW` tag
  depends on the user's browser ICU data; translations and plural rules do not.
