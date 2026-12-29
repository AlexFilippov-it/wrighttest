# Visual regression: Compare screenshot

Add **Compare screenshot** to a Browser-only Check after navigation and business assertions. Use a stable viewport preset or a unique element locator. Use only a permitted synthetic ordinary capture; protected/authenticated/sensitive execution does not automatically grant picture retention. Choose a deliberate test state and avoid unnecessary animations or variable text.

## Establish a baseline

1. Save the Check with its Environment, approved scope, target element or viewport, any deliberately dynamic mask selectors, and explicit thresholds.
2. Run directly as a human from the ordinary Check. The first valid capture has **Baseline required**, not a passing comparison.
3. In the saved step or Run details open **Baseline management**. Review the actual PNG and profile, then as Owner select **Approve baseline** and provide a reason. The active baseline and its separate immutable version are recorded with SHA-256, author/time and revision.
4. Repeat the same saved Check, without calling a model. Review the actual version, different pixel count, ratio and **Baseline / Actual / Diff** evidence if eligible. Visual failure uses `VISUAL_MISMATCH`; missing/incompatible baseline and engine errors never count as a successful comparison.
5. On a deliberate visual change, review the candidate reason and approve a new version only when genuinely expected. The prior version and historic result remain unchanged. An Owner can explicitly activate a compatible previous version; a different definition, scope revision or incompatible render profile requires new review.

## Reproducibility

- Pixelmatch 7.1.0 (ISC), PNGJS 7.0.0 (MIT), both pinned, run locally. The default maximum changed-pixel ratio is 0; a ratio equal to the allowed threshold passes. Pixel threshold 0.1 is separate perceptual sensitivity, not a permitted percentage of changed pixels. The comparator is deterministic for the same captured bytes/profile. Never choose a higher threshold just because a test failed.
- Unique mask selectors (up to 8, combined at most 25% of captured area) are filled black during capture. Mask only known dynamic content; a mask is not security redaction. Avoid masking the asserted region or meaningful UI.
- The capture profile binds Chromium version, platform/architecture, device preset, viewport, DPR, image dimensions, region, selectors, masks, scope revision, comparison settings and preceding expanded Check definition. PNG capture disables animations/hides caret, bounds font readiness and uses CSS pixel scale. A different profile does not get rescaled or cropped into a match.
- At most four visual steps per Check, maximum 1920 × 1080/4 MiB PNG, bounded screenshot/font/comparison time; decode/compare worker 64 MiB old heap and 3-second deadline. Captures expire after 14 days with project count/byte quotas. Approved versions are separate durable references, subject to quota (30 baseline families, 10 versions per family, 64 MiB baseline storage); they do not silently expire when ordinary candidate images expire. Retain the application's approved baseline storage with its database in backups.
- Access to picture evidence is session/project/environment scoped and revalidated, including scope and verified file identity. No raw image export to AI, CI or MCP. Restricted and unavailable evidence is explicit; do not promise comparison in an isolated/private session. See the [capability matrix](visual-quality.md).

Reference: [Playwright visual comparisons](https://playwright.dev/docs/test-snapshots), [screenshots](https://playwright.dev/docs/screenshots), [pixelmatch](https://github.com/mapbox/pixelmatch).

For the independently approved narrow **v0.9 automated visual** path, use a newly generated compatible, explicitly reviewed ordinary reference on the same pinned renderer and existing isolated permission; no protected image export or automatic baseline promotion. See [Continuous Quality matrix](continuous-quality.md#automated-visual-reference).
