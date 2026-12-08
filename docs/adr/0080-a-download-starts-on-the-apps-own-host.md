# 0080 — A download starts on the app's own host

Amends ADR 0039 item 5.

## Context

ADR 0039 sends a download with `Sec-Fetch-Site: cross-site` to „Archiv porad“
and serves every other one. `same-site` covers any other host of the same
registrable domain, such as another site of the school. A page there can
embed `<img src="https://<app>/porada/<datum>/dokument/pdf">`; the browser
sends the SameSite=Lax session cookie, and the app writes an audited
`document.downloaded` in the reader's name. CORP keeps the bytes from that
page, so nothing leaks, but the audit log records a download nobody made.

Every link the app itself offers is on its own host, so a real download is
`same-origin`, or `none` when typed or opened from a bookmark.

## Decision

1. **`same-site` is treated as `cross-site`**: a 303 to „Archiv porad“, with
   no file and no audit row.
2. **A request without the header is still served**, as ADR 0039 says: an old
   browser keeps working.

## Consequences

- A link to a download from another school site lands on the archive, where
  the reader clicks the file once more.
