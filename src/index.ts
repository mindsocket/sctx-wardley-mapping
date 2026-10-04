import { join } from 'node:path';
import type { StructuredContextPlugin } from 'structured-context/api';
import { parseOwm } from './owm/adapter';
import { renderOwm } from './owm/serializer';

export const wardleyMappingPlugin: StructuredContextPlugin = {
  name: 'sctx-wardley-mapping',
  configSchema: {
    type: 'object',
    properties: {
      extensions: { type: 'array', items: { type: 'string' } },
    },
    additionalProperties: false,
  },
  schemasDir: join(import.meta.dir, '../schemas'),
  parse: async (context) => parseOwm(context),
  render: {
    formats: [{ name: 'owm', description: 'Online Wardley Maps DSL format' }],
    render: async (context, graph, options) => {
      if (options.format === 'owm') return renderOwm(context, graph, options);
      throw new Error(`Unknown format: "${options.format}"`);
    },
  },
};

export default wardleyMappingPlugin;
