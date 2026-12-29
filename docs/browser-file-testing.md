# Browser file testing: upload and download

The native Browser-only MVP is for deliberately registered **synthetic fixtures** in an authorized Environment. It is not a general filesystem service or automatic Postman/cURL multipart import. Protected/isolated execution and native scoped CI/recurring file actions fail closed in this candidate; use the [capability matrix](visual-quality.md).

## Upload file

1. Select the Check's project and Environment. In **Upload file**, register an actual small synthetic fixture and confirm that it contains no confidential or personal data. Choose the registered exact asset reference and real file input locator.
2. Supported single-file types are UTF-8 `.txt` (text/plain), `.csv` (text/csv) and valid JSON `.json` (application/json). Maximum 256 KiB; safe exact basename only. No path, URL, symlink, directory or arbitrary host file. The asset version is immutable; its name, size, hash and expiry are visible in metadata. Owners/Editors can register; Owner can revoke.
3. Explicitly approve the synthetic upload for the current asset, Scope revision and Check definition. Selecting a file can itself submit data. At most one POST is allowed after input assignment at the literal approved mutation URL; a separately submitted form needs that URL and an explicit authorized one-shot run; do not authorize a write during Discovery. Add an independent application assertion (for example **Specification accepted** and expected filename) to prove the application received the file, rather than treating successful selection as evidence of server acceptance.
4. Scope revoked, wrong/expired or unregistered fixture, different project or invalid type/name is unavailable/ERROR, not a hidden upload. No recurring or automatically retried write operation.

Limits: 32 active assets/4 MiB per project, 256 history entries, expiry 1–30 days (default seven), revoked/expired content cleared; old metadata removed after 90 days. Do not register credentials or actual confidential customer documents.

## Download and assert

Select the exact approved click target and enter the **expected** filename, nonempty/size bounds and optional lower-case SHA-256. The runner starts waiting for a real browser download event before acting. It verifies finished file bytes against the specified assertions without opening/executing the file and reports safe size/match flags only. Download caps at 1 MiB; exact safe filename (up to 100 characters), no arbitrary host path, no saved body. MIME is **NOT VERIFIED**, not guessed from suffix. Eligible transfers require finite uncompressed non-chunked Content-Length and safe attachment or anchored target. Blob/data, redirects, frames, popups, workers, WebSocket and unapproved origins are not supported. Browser suggestions may themselves be sanitized by Chromium; specify the expected safe filename and enforce it.

A wrong filename/size/hash is a functional FILE_ASSERTION failure; timeout/cancellation/unsupported origin/invalid runtime is an error. Download clicks can themselves mutate a target; existing scope/method rules remain in force. Temporary files are cleaned and no raw payload is exported to AI/CI. A Check supports at most one upload and one download; use separate Checks in a Suite for other types of steps.

Synthetic fixture example: `specification.txt`, 89 bytes, SHA-256 `101368712c577e5f03a8e68940ff76f7542bb06f522a56fd9ed2d63577798b5f`. See [the fixture](../scripts/fixtures/v080/README.md) for controlled local test setup. Do not use the test fixture's network addresses in a production deployment.

References: [Playwright file input](https://playwright.dev/docs/input), [downloads](https://playwright.dev/docs/downloads).
