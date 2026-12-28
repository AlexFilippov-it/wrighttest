# Import an OpenAPI description

The v0.7.0 candidate imports a bounded subset of OpenAPI 3.0.x and 3.1.x in local JSON/YAML. Swagger 2.0, complete Schema Object compatibility and full OpenAPI 3.x tooling are not claimed.

Supply a bounded static JSON or YAML document. Inspect each operation's method/path, required inputs, environment/server selection, declared status codes and optional response contract. Use an authorized staging Environment. A specification URL is not permission to download a remote schema or send an endpoint request.

Illustrative synthetic OpenAPI 3.1 document:

```yaml
openapi: 3.1.0
info:
  title: Products fixture
  version: 1.0.0
servers:
  - url: https://staging.example.test
paths:
  /products:
    get:
      operationId: listProducts
      responses:
        '200':
          description: Product list
          content:
            application/json:
              schema:
                type: object
                required: [items]
                properties:
                  items:
                    type: array
                    items:
                      $ref: '#/components/schemas/Product'
components:
  schemas:
    Product:
      type: object
      required: [name, price]
      properties:
        name:
          type: string
        price:
          type: number
```

1. Preview the operation, review the resolved target and exact inputs. Do not treat examples/defaults as production credentials or guaranteed values. Resolve missing path/query/body data manually.
2. Explicitly choose expected HTTP status 200 for this fixture. If several statuses are declared, select the requirement that the Check should enforce; do not install a generic successful 2xx expectation for every imported operation.
3. Select the reviewed response schema for that status and media type. Confirm the contract and business assertions. Local document references may be supported only within the bounded implemented subset; remote URLs, external files, custom YAML types and unsupported schema constructs are not fetched or executed.
4. Create only the selected native Checks, then separately approve and run them. The existing passive Security Catalog OpenAPI import remains separate: selecting a Security Catalog endpoint does not itself create or execute a functional test.

## Supported conversion boundaries

The candidate recognizes HTTP operations from paths, a single static server URL when no Environment base URL is provided; a selected Environment base URL overrides the specification server, and a missing/relative/ambiguous server requires that binding. Changing the Environment base after preview invalidates the approval, required scalar path/query/header parameters with bounded supported serialization and a JSON request payload using explicit required-field placeholders or a safe supplied example. Optional parameters/bodies are not guessed and are marked in diagnostics. Complex array/object serialization, unsupported parameter locations/authentication/media types and ambiguous security combinations are not silently converted. Basic/Bearer and header API keys can map to explicit native credential references; OAuth and query API keys are not automatically authorized.

A selectable response is an exact declared status (not a default or wildcard). The JSON media/schema must be supported for the contract checkbox; an unsupported declared response schema is visibly identified. If the person explicitly creates a status-only Check for such a response, that Check contains the status expectation but is not a contract test and must not be reported as one. Local JSON pointers are bounded and non-recursive, external refs/remote URLs/files are rejected, and YAML is restricted to safe core parsing without aliases, custom tags or merges. The schema converter uses the separate native validator; in the supported 3.0 subset, nullable scalar types become a type union and boolean exclusive bounds are adapted to the Draft-07 representation. 3.1 uses the 2020-12 subset. OpenAPI document/schema annotations/examples/defaults are not automatic runtime assertions. Unsupported schemas do not become permissive contracts.

Official references: [OpenAPI 3.0.4](https://spec.openapis.org/oas/v3.0.4.html), [OpenAPI 3.1.0](https://spec.openapis.org/oas/v3.1.0.html), and [JSON Schema contracts](contract-testing.md).
