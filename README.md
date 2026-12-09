# sctx-wardley-mapping

Wardley Mapping plugin for [structured-context](https://github.com/mindsocket/structured-context).

Provides schemas, an Online Wardley Maps (OWM) DSL parser, an OWM serializer, layout inference, and lossless round-tripping between `.owm` files and Obsidian-editable Markdown space directories.

## Features

- **Wardley Map Schemas:**
  - `sctx://wardley-mapping/_wardley`: Reusable partial defining the `value_chain` hierarchy, typed relationships, entity `$defs`, and 6 structural and coherence rules.
  - `sctx://wardley-mapping/wardley_map`: Ready-to-use root schema composing the partial.
- **OWM DSL Parser:** Parses `.owm` / `.wm` files using `@miragon/wardley-dsl`, converting elements and edges into structured-context `BaseNode`s with source line tracking.
- **OWM Serializer:** Exports any space conforming to the Wardley schema back to standard Online Wardley Maps DSL (`sctx render <space> wardley-mapping.owm`).
- **Markdown Round-Trip:** Render any `.owm` map to a multi-file Markdown directory (`sctx render <space> markdown.directory --out <dir>`), edit in Obsidian, validate, and render back to equivalent OWM DSL.
- **Map view:** `sctx-map-view://wardley-mapping/wardley-xy` (`map-views/`) plots a map's components by evolution and visibility, with dependencies as lines, in [structured-context-map-views](https://github.com/mindsocket/structured-context-map-views) hosts.
- **Layout Inference:** Automatically infers component visibility coordinates based on value-chain depth when coordinates are omitted, with warning diagnostics.

## Example

[`examples/structured-context.owm`](examples/structured-context.owm) maps the structured-context projects and what they build on. `examples/` is a ready config with this map and the tea shop map as spaces, loading the plugin from this checkout. Run `sctx validate structured-context-ecosystem` from there, or point a map views host such as the navigator at `examples/.sctx/config.json`.

## Model Mapping

| OWM construct | structured-context representation |
|---|---|
| `title`, `style`, `size`, `evolution A->B->C->D`, `annotations [v,m]` | `wardley_map` node, the root of the `value_chain` hierarchy. Body content stores map description. |
| `anchor Name [v, m]` | `anchor` node. Parent is the map via `anchors` on `wardley_map` (`fieldOn: parent`). |
| `component Name [v,m] (method) inertia` | `component` node with `visibility`, `evolution`, `method`, `market`, `ecosystem`, `inertia`. |
| `A->B` / `A->B; label` | `A.dependsOn: ["[[B]]"]`. Edge labels stored in `A.linkLabels: { "B": "label" }`. |
| `A+>B`, `A+'$5'>B` | `A.flowsTo: ["[[B]]"]`. Flow details stored in `A.flowDetails: { "B": { value, bidirectional, label } }`. |
| `evolve A 0.62` / `evolve A->A2 0.62` | `A.evolveTo`, `A.evolvedName`, `A.evolveLabelOffset`. |
| `pipeline A [m1, m2]` / `{ component X [m] }` | Folded into `A.pipeline: { evolutionStart, evolutionEnd }`. Children have `pipelineOf: "[[A]]"`. |
| `note text [v, m]` | `note` node with body `content` storing text. Titles are numbered `Note 1`, `Note 2`, … |
| `annotation n [[v,m],…] text` | `annotation` node with `number` and `positions[]`. Body `content` stores text. |
| `pioneers/settlers/townplanners [v1,m1,v2,m2]` | `attitude` node with `kind`, `visibility`, `evolution`, and `corner2`. |
| `accelerator / deaccelerator Name [v,m]` | `accelerator` node with `direction`. |
| `submap Name [v,m] url(ref)` | `component` with `submap: true` and `url`. |

## Configuration

In your structured-context `config.json`:

```json
{
  "spaces": [
    {
      "name": "tea-shop",
      "path": "maps/tea-shop.owm",
      "schema": "sctx-wardley-mapping/wardley_map.json",
      "plugins": {
        "wardley-mapping": {}
      }
    }
  ]
}
```

## CLI Usage

### Validate an OWM space

```bash
sctx validate tea-shop
```

### Render to OWM DSL

```bash
sctx render tea-shop wardley-mapping.owm
```

### Convert to Markdown space directory

```bash
sctx render tea-shop markdown.directory --out vaults/tea-shop/
```

### Validate and render back to OWM from Markdown

```bash
sctx validate md-tea-shop
sctx render md-tea-shop wardley-mapping.owm
```

## Development

```bash
bun install
bun test
bun run lint
```

## License

[MIT](LICENSE)
