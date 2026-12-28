# Import a cURL request

The v0.7.0 candidate uses a bounded parser for a static subset of cURL. See [API Import](api-import.md) for preview, selection, creation and run approval; the release report records measured acceptance.

Paste a single, static URL command, not shell code. A representative synthetic request is:

```bash
curl -X GET 'https://staging.example.test/products?category=tools&category=parts' -H 'Accept: application/json'
```

This text is intended for import preview, not execution against the example domain. Inspect the two repeated query entries and the request method. Choose HTTP 200 explicitly where that is the fixture's required behavior; add the price assertion or approved schema in the Check Editor. Do not infer the expected response merely from the method.

A representative body-bearing input is:

```bash
curl 'https://staging.example.test/orders' -H 'Content-Type: application/json' --data-raw '{"productId":"fixture-1","quantity":1}'
```

Review implicit POST behavior, content type and JSON data in the preview. Creation does not run the request or authorize a write. Use an approved synthetic staging operation with explicit human consent when testing creation. For authentication, enter a reference to a separately stored secret instead of a literal token.

## Candidate format boundary

The parser supports one static HTTP(S) URL (positional or `--url`), single/double quoting, ordinary escaped characters and backslash line continuation. Supported methods: GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS. Supported flags are:

- `-X`/`--request`, `-H`/`--header`, `-u`/`--user` with username:password (credential references only), and `--url`.
- `-d`/`--data`, `--data-raw`, named `--data-urlencode name=value` (not files); body defaults to POST unless explicit method or `-G`/`--get`. JSON requires a JSON media type; ordinary form-urlencoded bodies map to native fields. Unstructured text bodies require an explicitly configured reference rather than storing arbitrary text.
- `-G`/`--get` moves body-form fields into query, preserving repeated names; conflicting explicit non-GET method is rejected. `-s`/`--silent` and `-S`/`--show-error` are accepted as no-op command-line presentation flags.
- Bearer/Basic headers and sensitive fields become named secret references, not imported secret values. Other non-standard headers can conservatively require explicit secret-variable configuration.

Options outside this allowlist, multiple URLs/commands, conflicting explicit methods or duplicate structured authentication, invalid JSON/body media or other unsupported constructs cause a visible diagnostic. This is intentionally not the complete cURL command-line language.

Do not use file payloads, `@path`, environment or command substitution, redirection, pipelines, shell scripts, output files, remote URL expansion or multi-command invocations. WrightTest does not execute cURL during import and does not resolve or contact the destination. Credential literals must never become stored source text, raw AI prompt content or exported report metadata.

Reference: [official cURL option documentation](https://curl.se/docs/manpage.html); it defines cURL behavior, **not** WrightTest's complete supported subset.
