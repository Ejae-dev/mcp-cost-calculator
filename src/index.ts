#!/usr/bin/env node

import * as fs from 'fs';
import * as path from 'path';

interface Tool {
  name: string;
  description?: string;
  inputSchema?: {
    type: string;
    properties?: Record<string, unknown>;
    required?: string[];
  };
}

interface MCPServerConfig {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  tools?: Tool[];
}

interface MCPConfig {
  mcpServers?: Record<string, MCPServerConfig>;
}

interface ModelPricing {
  name: string;
  inputPer1M: number;
  outputPer1M: number;
}

const MODELS: ModelPricing[] = [
  { name: 'gpt-4o', inputPer1M: 2.50, outputPer1M: 10.00 },
  { name: 'gpt-4o-mini', inputPer1M: 0.15, outputPer1M: 0.60 },
  { name: 'claude-3.5-sonnet', inputPer1M: 3.00, outputPer1M: 15.00 },
  { name: 'claude-3-opus', inputPer1M: 15.00, outputPer1M: 75.00 },
  { name: 'claude-3.5-haiku', inputPer1M: 0.80, outputPer1M: 4.00 },
];

const CHARS_PER_TOKEN = 4;
const BASE_TOOL_OVERHEAD = 150;
const SCHEMA_PROPERTY_OVERHEAD = 50;

function estimateToolTokens(tool: Tool): number {
  let tokens = BASE_TOOL_OVERHEAD;
  tokens += Math.ceil((tool.name?.length || 0) / CHARS_PER_TOKEN);
  tokens += Math.ceil((tool.description?.length || 0) / CHARS_PER_TOKEN);

  if (tool.inputSchema?.properties) {
    const propCount = Object.keys(tool.inputSchema.properties).length;
    tokens += propCount * SCHEMA_PROPERTY_OVERHEAD;

    const schemaStr = JSON.stringify(tool.inputSchema);
    tokens += Math.ceil(schemaStr.length / CHARS_PER_TOKEN);
  }

  return tokens;
}

function estimateServerOverhead(serverName: string, config: MCPServerConfig): { name: string; tools: number; tokens: number } {
  const baseOverhead = 100;
  let totalTokens = baseOverhead;
  let toolCount = 0;

  if (config.tools) {
    toolCount = config.tools.length;
    for (const tool of config.tools) {
      totalTokens += estimateToolTokens(tool);
    }
  } else {
    const knownServers: Record<string, { tools: number; avgTokensPerTool: number }> = {
      'filesystem': { tools: 11, avgTokensPerTool: 300 },
      'github': { tools: 25, avgTokensPerTool: 400 },
      'slack': { tools: 15, avgTokensPerTool: 350 },
      'postgres': { tools: 8, avgTokensPerTool: 400 },
      'sqlite': { tools: 6, avgTokensPerTool: 350 },
      'puppeteer': { tools: 12, avgTokensPerTool: 350 },
      'brave-search': { tools: 2, avgTokensPerTool: 300 },
      'fetch': { tools: 1, avgTokensPerTool: 250 },
      'memory': { tools: 4, avgTokensPerTool: 250 },
      'sequential-thinking': { tools: 1, avgTokensPerTool: 200 },
      'everything': { tools: 2, avgTokensPerTool: 200 },
      'time': { tools: 2, avgTokensPerTool: 150 },
    };

    const serverKey = Object.keys(knownServers).find(k =>
      serverName.toLowerCase().includes(k) ||
      config.command?.toLowerCase().includes(k) ||
      config.args?.some(a => a.toLowerCase().includes(k))
    );

    if (serverKey) {
      const estimate = knownServers[serverKey];
      toolCount = estimate.tools;
      totalTokens += estimate.tools * estimate.avgTokensPerTool;
    } else {
      toolCount = 5;
      totalTokens += 5 * 300;
    }
  }

  return { name: serverName, tools: toolCount, tokens: totalTokens };
}

function formatCost(cost: number): string {
  if (cost < 0.01) return `$${cost.toFixed(4)}`;
  if (cost < 1) return `$${cost.toFixed(3)}`;
  return `$${cost.toFixed(2)}`;
}

function printUsage(): void {
  console.log(`
mcp-cost-calculator - Estimate LLM token costs for MCP server configurations

Usage:
  mcp-cost [config-file]     Analyze MCP config file (JSON)
  mcp-cost --help            Show this help

Examples:
  mcp-cost ~/.claude/claude_desktop_config.json
  mcp-cost ./mcp-config.json

The tool estimates context overhead from MCP tool definitions and calculates
costs across popular LLM models. Inspired by @JThreeDot's insight that
connecting many MCP servers simultaneously balloons LLM costs.

Output shows:
  - Per-server token overhead (tool count + schema complexity)
  - Total context tokens added by MCP tools
  - Cost per request for different models
  - Monthly cost estimates (assuming 100 requests/day)
`);
}

function analyzeConfig(configPath: string): void {
  let config: MCPConfig;

  try {
    const content = fs.readFileSync(configPath, 'utf-8');
    config = JSON.parse(content);
  } catch (err) {
    console.error(`Error reading config: ${(err as Error).message}`);
    process.exit(1);
  }

  const servers = config.mcpServers;
  if (!servers || Object.keys(servers).length === 0) {
    console.log('No MCP servers found in config.');
    return;
  }

  console.log('\n╔══════════════════════════════════════════════════════════════╗');
  console.log('║              MCP Cost Calculator                             ║');
  console.log('╚══════════════════════════════════════════════════════════════╝\n');

  console.log(`Config: ${path.basename(configPath)}`);
  console.log(`Servers: ${Object.keys(servers).length}\n`);

  console.log('┌─────────────────────────────────────────────────────────────┐');
  console.log('│ Server Overhead Breakdown                                   │');
  console.log('├────────────────────────────┬──────────┬─────────────────────┤');
  console.log('│ Server                     │ Tools    │ Est. Tokens         │');
  console.log('├────────────────────────────┼──────────┼─────────────────────┤');

  const serverEstimates: Array<{ name: string; tools: number; tokens: number }> = [];

  for (const [name, serverConfig] of Object.entries(servers)) {
    const estimate = estimateServerOverhead(name, serverConfig);
    serverEstimates.push(estimate);

    const nameCol = estimate.name.padEnd(26).slice(0, 26);
    const toolsCol = String(estimate.tools).padStart(6);
    const tokensCol = estimate.tokens.toLocaleString().padStart(17);

    console.log(`│ ${nameCol} │ ${toolsCol}   │ ${tokensCol}   │`);
  }

  console.log('└────────────────────────────┴──────────┴─────────────────────┘\n');

  const totalTools = serverEstimates.reduce((sum, s) => sum + s.tools, 0);
  const totalTokens = serverEstimates.reduce((sum, s) => sum + s.tokens, 0);

  console.log('┌─────────────────────────────────────────────────────────────┐');
  console.log('│ Totals                                                      │');
  console.log('├─────────────────────────────────────────────────────────────┤');
  console.log(`│ Total tools: ${String(totalTools).padStart(4)}                                          │`);
  console.log(`│ Total context overhead: ${totalTokens.toLocaleString().padStart(8)} tokens                   │`);
  console.log('└─────────────────────────────────────────────────────────────┘\n');

  console.log('┌─────────────────────────────────────────────────────────────┐');
  console.log('│ Cost Per Request (MCP overhead only)                        │');
  console.log('├─────────────────────────┬───────────────┬───────────────────┤');
  console.log('│ Model                   │ Per Request   │ Monthly (100/day) │');
  console.log('├─────────────────────────┼───────────────┼───────────────────┤');

  for (const model of MODELS) {
    const costPerRequest = (totalTokens / 1_000_000) * model.inputPer1M;
    const monthlyRequests = 100 * 30;
    const monthlyCost = costPerRequest * monthlyRequests;

    const modelCol = model.name.padEnd(21);
    const perReqCol = formatCost(costPerRequest).padStart(11);
    const monthlyCol = formatCost(monthlyCost).padStart(15);

    console.log(`│ ${modelCol}   │ ${perReqCol}   │ ${monthlyCol}   │`);
  }

  console.log('└─────────────────────────┴───────────────┴───────────────────┘\n');

  if (serverEstimates.length > 3) {
    console.log('💡 Tip: You have many MCP servers connected. Consider using a');
    console.log('   proxy server pattern to reduce context overhead. See:');
    console.log('   https://github.com/anthropics/mcp-proxy\n');
  }

  const highOverhead = serverEstimates.filter(s => s.tokens > 2000);
  if (highOverhead.length > 0) {
    console.log('⚠️  High overhead servers:');
    for (const server of highOverhead) {
      console.log(`   - ${server.name}: ${server.tokens.toLocaleString()} tokens`);
    }
    console.log('');
  }
}

const args = process.argv.slice(2);

if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
  printUsage();
  process.exit(0);
}

const configPath = args[0];
const resolvedPath = path.isAbsolute(configPath)
  ? configPath
  : path.resolve(process.cwd(), configPath);

if (!fs.existsSync(resolvedPath)) {
  console.error(`Config file not found: ${resolvedPath}`);
  process.exit(1);
}

analyzeConfig(resolvedPath);
