# Share links (TRE-170)

## Why

Hand files on a host (first use: clio's data disk) to somebody with no Trekker account — a file, several
files or a whole folder — either publicly or behind a password, until a date the issuer picks.

## Decided with the owner (2026-12-16)

- Entry point: select entries in the explorer, right-click, **share link…**, a modal.
- The modal asks **public or password**, and **when the link expires** (1 h, 1 day, 7 days, 30 days or a
  custom date; a minute to a year).
- One file downloads as itself; several files or a folder download as **one zip** built on the fly.
- A protected link asks for the password **before** anything is shown or downloaded.
- Approach: **stored links** (option 1), not an extension of TRE-66's stateless signed links — a password
  hash inside a URL can be cracked offline by whoever holds the URL, and a stateless link cannot be revoked.

## Approaches considered

1. **Stored links (chosen).** `ShareLinks` row: random 128-bit id (the URL), resolved paths, bcrypt hash,
   expiry, revocation, download counter. Short URLs, per-link revoke, the hash never leaves the server.
2. Extend TRE-66's HMAC tokens with paths and a password hash. No table, but long URLs, no revocation and an
   offline-crackable hash. Rejected.
3. A separate file-sharing app on clio. Duplicates the guard, the zip streaming and the audit log. Rejected.

## Design

- **API, issuer side** (`/api/shares`, session + CSRF): `POST` create (audited `share.created`, destructive,
  `LIMITS.shareCreate`), `GET` list (newest 200), `DELETE /:id` revoke (audited `share.revoked`).
- **API, recipient side** (`/api/s/:id`, no session): `GET` what the link holds (a protected link reveals only
  that it is protected and its expiry), `POST /unlock` checks the password and reveals the names,
  `GET /download` for a public link, `POST /download` (form-encoded password) for a protected one, so the
  browser streams the file to disk itself.
- **Access check:** `DownloadService.plan` with the **issuer's** id, at creation and again on every download —
  roots, denylist and account removal all apply to links already handed out.
- **Limits:** every recipient route spends `LIMITS.shareAccess` per IP; every password check spends
  `LIMITS.sharePassword` per link (20 per 15 min), which bounds a guess spread across addresses.
- **Audit:** each download opens a `share.used` row against the issuer before the first byte, with the IP.
- **Zip:** `zipTrees` builds one archive from several roots, each relative to its own parent;
  `DownloadService.bundle` re-walks directories with the denylist applied, as `archive` does. Two roots with
  the same name are refused at creation.
- **Front:** `share` action in the registry (any selection), `ShareModal` (form, then link and password to
  copy), **Shared links** in the account menu (copy, revoke), public page `/s/[id]`.

## Builder's calls

- Password at least 8 characters (bcrypt's 72-byte ceiling enforced); a generator offers four 4-character groups.
- Expired and revoked links answer 410 with a sentence; unknown ids 404.
- The link and password are shown in the modal (unlike TRE-66, which never prints its URL): the issuer asked
  for them explicitly and has to paste them somewhere.
