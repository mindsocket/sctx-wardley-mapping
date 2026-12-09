# sctx-wardley-mapping

A structured-context plugin for Wardley maps: it parses Online Wardley Maps (OWM) DSL into nodes, renders a space back to OWM, and ships the Wardley schemas and the `wardley-xy` map view.

## Checks

```bash
bun test && bun run typecheck && bun run lint
bun run check:hygiene     # knip and jscpd: unused code and dependencies, duplicated code
```

`bun install` sets up lefthook: pre-commit runs biome and the typecheck, pre-push runs lint, typecheck and tests on the pushed commits.

## Principles

- **The round trip is the contract.** Parsing OWM and rendering it back keeps every construct the README's model mapping lists. A new construct needs the parser, the serializer, the schema and a round-trip test. A construct the parser can't represent is reported, never dropped.
- **Use structured-context's terms and types.** Import from `structured-context/api` and `structured-context/types`, and derive types (`Pick`, `Parameters`) instead of restating them. Element types come from `@miragon/wardley-schema-model`; `@miragon/wardley-dsl` does not re-export them.
- **Follow structured-context's plugin contract.** The peer range in `package.json` names the structured-context versions the plugin works with. When a structured-context release changes the plugin interface, update the code, raise the range and check a real map with `sctx validate`.
- **Export only what another module imports.** The plugin's surface is the default export of `src/index.ts`.
- **Comments say what the code can't.** A reason, a constraint, a trap.
- **Tests assert the behaviour they name** and prove something no other test does. Derive expected values from the fixture. Don't re-test what the JSON Schema enforces.
- **Fix the pattern, not the line.** When a review names a habit, find every instance.
- **No private data.** This repo is public. Fixtures and examples come from public or synthetic maps.

Work and open questions are tracked as GitHub issues on this repo.

## Trying it locally

A space loads the plugin from the plugins folder of the config that defines it: `.sctx/plugins/` beside a project's config, or `~/.config/structured-context/plugins/` for the global config. Symlink this repo there as `sctx-wardley-mapping`. Then point a space at an `.owm` file, with `"schema": "sctx-wardley-mapping/wardley_map.json"` and `"plugins": { "wardley-mapping": {} }`.

## Releases

Releases go through the `/release <major|minor|patch>` skill, which dispatches `.github/workflows/release.yml` on `main` to bump, tag, and publish to npm.

## Definition of done

Review and update with any change:

| Change | Check |
|---|---|
| OWM construct or schema field | README model mapping; parser, serializer and round-trip test; `map-views/wardley-xy.json5` if it names the field |
| Rule | Its `description` reads as the violation message |
| Anything user-visible | `README.md` |
| `examples/` | `sctx validate` on it reports no rule violations |
