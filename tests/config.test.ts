import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildSingBoxConfig, CORE_VERSION, defaultNodeId } from '../electron/core/config';
import { coreBinaryPath, nodesFromLinks, SAMPLE_LINKS } from './helpers';

const VLESS = SAMPLE_LINKS.vlessReality;
const TROJAN = SAMPLE_LINKS.trojanGrpc;

describe('buildSingBoxConfig', () => {
  const nodes = nodesFromLinks([VLESS, TROJAN]);

  it('wires selector, mixed inbound, clash api and route', () => {
    const cfg = buildSingBoxConfig({
      nodes,
      selectedId: nodes[1].id,
      mixedPort: 11111,
      apiPort: 22222,
      apiSecret: 'sec',
    }) as Record<string, any>;
    expect(cfg.log).toEqual({ level: 'warn', timestamp: true });
    expect(cfg.experimental.clash_api).toEqual({
      external_controller: '127.0.0.1:22222',
      secret: 'sec',
    });
    expect(cfg.inbounds).toEqual([
      { type: 'mixed', tag: 'mixed-in', listen: '127.0.0.1', listen_port: 11111, sniff: true },
    ]);
    expect(cfg.outbounds[0]).toEqual({
      type: 'selector',
      tag: 'proxy',
      outbounds: [nodes[0].id, nodes[1].id],
      default: nodes[1].id,
    });
    expect(cfg.outbounds[1]).toMatchObject({ type: 'vless', tag: nodes[0].id, server: '203.0.113.10' });
    expect(cfg.outbounds[2]).toMatchObject({ type: 'trojan', tag: nodes[1].id, server: 'trojan.example.com' });
    expect(cfg.outbounds[3]).toEqual({ type: 'direct', tag: 'direct' });
    expect(cfg.outbounds).toHaveLength(4);
    expect(cfg.route).toEqual({ rules: [], final: 'proxy', auto_detect_interface: false });
  });

  it('falls back to the first node when the selection is missing', () => {
    const cfg = buildSingBoxConfig({
      nodes,
      selectedId: 'n-does-not-exist',
      mixedPort: 1,
      apiPort: 2,
      apiSecret: 's',
    }) as Record<string, any>;
    expect(cfg.outbounds[0].default).toBe(nodes[0].id);
    expect(defaultNodeId(nodes, null)).toBe(nodes[0].id);
    expect(defaultNodeId(nodes, nodes[1].id)).toBe(nodes[1].id);
    expect(defaultNodeId([], 'x')).toBeNull();
  });

  it('refuses to build an empty config', () => {
    expect(() =>
      buildSingBoxConfig({ nodes: [], selectedId: null, mixedPort: 1, apiPort: 2, apiSecret: 's' }),
    ).toThrow();
  });
});

const binary = coreBinaryPath();
describe.skipIf(!fs.existsSync(binary))('sing-box check accepts every generated outbound', () => {
  it(`validates a config with all supported protocols (core ${CORE_VERSION})`, () => {
    expect(CORE_VERSION).toBe('1.8.14');
    const links = Object.values(SAMPLE_LINKS);
    const nodes = nodesFromLinks(links);
    expect(nodes).toHaveLength(links.length);
    const cfg = buildSingBoxConfig({
      nodes,
      selectedId: nodes[0].id,
      mixedPort: 23456,
      apiPort: 23457,
      apiSecret: 'test-secret',
    });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave-cfg-'));
    try {
      const file = path.join(dir, 'config.json');
      fs.writeFileSync(file, JSON.stringify(cfg, null, 2));
      const r = spawnSync(binary, ['check', '-c', file], { encoding: 'utf8', timeout: 20000 });
      if (r.status !== 0) throw new Error(`sing-box check failed:\n${r.stderr}\n${r.stdout}`);
      expect(r.status).toBe(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
