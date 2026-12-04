#!/usr/bin/env node
import { readFileSync } from 'node:fs';

import { createGenerateImageTool } from '../lib/generate-image-tool.mjs';
import { serveToolsOverStdio } from '../lib/mcp-stdio-server.mjs';

const manifest = JSON.parse(readFileSync(new URL('../kimi.plugin.json', import.meta.url), 'utf8'));

serveToolsOverStdio({
  name: manifest.name,
  version: manifest.version,
  tools: [createGenerateImageTool({ userAgent: `${manifest.name}/${manifest.version}` })],
});
