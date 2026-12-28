# JSON Schema and contract testing

The v0.7.0 candidate uses the native JSON Schema response assertion on an HTTP action, not a second API executor or separate schema service. The supported bounded validator interface is documented below; measured acceptance is recorded separately.

Choose an explicit expected HTTP status. In the native Check Editor, select an HTTP Request step, open **Assertions**, add **JSON Schema**, choose **Draft-07** or **2020-12**, and supply the schema definition in the JSON editor. Alternatively select the reviewed schema associated with the expected OpenAPI operation/status using **Use declared JSON Schema** in the import preview. A schema describes structure. Keep business behavior (for example a specific product price) and HTTP status as independent assertions.

Illustrative schema for a staged product response:

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "required": ["name", "price"],
  "properties": {
    "name": {"type": "string"},
    "price": {"type": "number", "minimum": 0}
  },
  "additionalProperties": false
}
```

Example matching data is `{"name":"Fixture product","price":3200}`; `{"name":"Fixture product","price":"3200"}` violates the expected numeric type. A separate business assertion might require the actual price to equal 3200.

## Safe validation behavior

- Configure a bounded supported schema and validate it before saving/execution. Unsupported dialects/keywords, external references or invalid schema configuration must be explicit, not disguised by an empty permissive schema.
- Validate the actual parsed response without mutating it (no type coercion, automatic defaults or removal of properties). A missing required property, type violation or unparseable JSON for a JSON assertion is a functional failure; schema-validator/configuration problems, bounded timeouts and infrastructure errors must never be treated as PASS.
- Exports should show safe schema error information such as a field path/keyword without the original secret values. Avoid placing sensitive examples or actual credentials inside the schema definition.
- Review status, schema and business expectations independently; schema-conforming JSON with the wrong status or price is not a passing test.
- The native execution revision and [CI verdict contract](ci-execution.md) determine final reporting: complete successful execution exit 0; confirmed assertion violation exit 1; runtime/policy/incomplete/error exit 2. The release acceptance records measured results and actual JUnit/Allure evidence. For a schema-bearing step, any failed assertion (including status) suppresses captures so dependent assertions cannot use a misleading value. Standalone generated Playwright export refuses Checks using the native contract assertion (HTTP 409) because it cannot enforce this contract; use the native saved Check/Suite and CI/CLI instead.
- The model may assist with a draft based on a deliberately supplied safe contract; an inferred schema based on one response is an unconfirmed suggestion. The human chooses the actual expected contract.

## Supported validator subset

The native assertion shape is `{"type":"jsonSchema","dialect":"draft-07","schema":{...}}`, with optional `dialect` defaulting to Draft-07; also accepts `2020-12`. The top-level schema is a JSON object; Boolean subschemas can be accepted where the selected dialect supports them. Ajv 8.20.0 and ajv-formats 3.0.1 are pinned. Validation is synchronous in the isolated bounded worker; no remote loader or user-defined keyword is available.

- Common keywords: `type`, `required`, `properties`, `enum`, `const`, `items`, `contains`, numeric/string/array/object size constraints, `additionalProperties`, `propertyNames`, `pattern`, bounded `patternProperties`, `allOf`, `anyOf`, `oneOf`, `not`, `if`/`then`/`else` and ordinary annotations. Default/example annotations never modify response data.
- Dialect-specific subsets: Draft-07 `definitions`, tuple `items`/`additionalItems`, `dependencies`; 2020-12 `$defs`/`definitions`, `prefixItems`, `minContains`/`maxContains`, `dependentRequired`/`dependentSchemas`, `unevaluatedItems`/`unevaluatedProperties`.
- Local reference pointers are bounded to `#/definitions/...` or `#/$defs/...`; no recursion, dynamic/external references, URI fetch, custom keyword or unsupported dialect. Draft-07 reference siblings that would lose assertions are rejected; use a reviewed composition.
- Formats: date, time, date-time, email, uuid, uri, uri-reference, hostname, ipv4, ipv6, int32, int64, float and double. Unknown formats fail schema configuration.

Limits: 4 schema assertions per HTTP action; per schema 32 KiB, depth 24, 1,500 JSON nodes, 160 schema nodes, 512 expanded schema nodes, 32 references, 256-character regexes and at most 32 alternatives/tuple items. Response validation limits are 1 MiB, depth 32 and 20,000 JSON nodes. Save/import validates bounded shape, dialect/meta-schema and reference DAG. Before sending the HTTP request, full schema compilation runs in a short-lived worker with a 2-second wall deadline and 64 MiB heap. Response evaluation has a separate worker with the same limits; only the first safe error is emitted. Oversized, overly complex or timed-out validation is not PASS. Safe diagnostics report the first failing keyword and only declared safe property names; unknown or sensitive response keys and array indexes are masked.

OpenAPI 3.0 Schema Object `nullable` is not identical to JSON Schema 2020-12; see [OpenAPI import](api-import-openapi.md) for the separate conversion subset.

References: [JSON Schema Draft-07](https://json-schema.org/draft-07), [2020-12](https://json-schema.org/draft/2020-12), [Ajv security considerations](https://ajv.js.org/security.html) and [OpenAPI import](api-import-openapi.md).
