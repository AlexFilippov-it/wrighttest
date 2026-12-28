# Import a Postman Collection v2.1

The v0.7.0 candidate imports a bounded Postman v2.1 request-definition subset; acceptance results are measured separately.

Export a Collection v2.1 JSON file from Postman. The format can contain nested folders, requests, variable declarations, examples and event scripts. WrightTest's goal is to preview supported request definitions and create native HTTP Checks, not reproduce Postman's script runtime. See the [official v2.1 format](https://schema.postman.com/collection/v2.1.0).

Example synthetic collection:

```json
{
  "info": {
    "name": "Products fixture",
    "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"
  },
  "variable": [
    {"key": "baseUrl", "value": "https://staging.example.test"}
  ],
  "item": [
    {
      "name": "Catalog",
      "item": [
        {
          "name": "List products",
          "request": {
            "method": "GET",
            "header": [{"key":"Accept","value":"application/json"}],
            "url": "{{baseUrl}}/products"
          }
        }
      ]
    }
  ]
}
```

In the preview, inspect the request order, generated Check name, Environment and any unresolved variable placeholders. The example parses as GET with **Needs configuration** for the normalized `BASEURL` variable: a literal collection variable value is deliberately not copied into project/environment storage. Configure its authorized staging value separately. Select only operations you intend to test. Supply missing values through the existing native variable model and separate credential store; do not transfer exported environment secrets automatically. Review inherited authentication and body handling, because unsupported or ambiguous definitions may need manual setup. The bounded subset handles nested folders, declared request order, collection/folder/request variable references, structured/raw URL forms, enabled repeated query/header entries, Basic/Bearer/header API key with inheritance, raw JSON, raw text by configured secret reference and URL-encoded body fields. Variables are normalized and scope-qualified where relevant; their actual values are not imported automatically. Disabled fields are omitted. An arbitrary collection/environment export is not a trusted secret source.

For business logic, create a native status or JSON path assertion, a reviewed [JSON Schema](contract-testing.md) or an explicit typed capture. Where sequential steps actually depend on a prior response, bind the native capture to the downstream steps rather than relying on imported scripts or guessed connections.

## Deliberate incompatibilities

Collection/folder/request pre-request and test scripts are never executed or translated into runnable arbitrary JavaScript. Dynamic variables, OAuth flows, file/multipart, unsupported authentication types, and ambiguous variable or URL constructs must be surfaced as blockers or warnings rather than silently ignored. Imported example responses do not prove a future Check will pass. Use the native Check Editor to replace essential script logic with supported assertions, captures and approved explicit operations.

See [API import](api-import.md), [migration limitations](api-migration-limitations.md) and [Postman's own import/export guide](https://learning.postman.com/docs/getting-started/importing-and-exporting/importing-data). WrightTest does not claim complete Postman compatibility.
