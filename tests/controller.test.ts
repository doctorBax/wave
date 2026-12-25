import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AppStateView } from '../shared/types';
import { Controller } from '../electron/controller';
import { coreBinaryPath, SAMPLE_LINKS } from './helpers';

const binary = coreBinaryPath();

describe.skipIf(!fs.existsSync(binary))('Controller', () => {
  it(
    'imports links and subscriptions, persists state, and fails connect gracefully off-macOS',
    async () => {
      const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave-ctrl-'));
      const subServer = http.createServer((_req, res) => {
        const body = Buffer.from([SAMPLE_LINKS.vlessReality, SAMPLE_LINKS.trojanGrpc].join('\n')).toString(
          'base64',
        );
        res.writeHead(200, { 'Content-Type': 'text/plain', 'profile-title': 'Test Sub' });
        res.end(body);
      });
      await new Promise<void>((r) => subServer.listen(0, '127.0.0.1', r));
      const subPort = (subServer.address() as { port: number }).port;
      const states: AppStateView[] = [];
      const themes: string[] = [];
      const make = (): Controller =>
        new Controller({
          dataDir,
          binaryPath: binary,
          appVersion: '1.0.0-test',
          platform: 'linux',
          sendState: (v) => states.push(v),
          sendTraffic: () => undefined,
          onThemeChange: (t) => themes.push(t),
          pingUrl: 'http://127.0.0.1:9/204',
        });
      let ctrl = make();
      try {
        await ctrl.boot();

        // Manual link paste → "Мои серверы" group, selected automatically
        const r1 = await ctrl.addFromInput(SAMPLE_LINKS.vlessReality);
        expect(r1.ok).toBe(true);
        let view = ctrl.buildView();
        expect(view.subscriptions).toHaveLength(1);
        expect(view.subscriptions[0]).toMatchObject({ id: 'manual', url: null });
        expect(view.subscriptions[0].nodes).toHaveLength(1);
        expect(view.selectedNodeId).toBe(view.subscriptions[0].nodes[0].id);

        // Duplicate paste adds nothing
        const r2 = await ctrl.addFromInput(SAMPLE_LINKS.vlessReality);
        expect(r2).toMatchObject({ ok: true, message: 'Эти серверы уже добавлены' });

        // Second, unique manual link and select it (duplicate links across groups must work)
        expect((await ctrl.addFromInput(SAMPLE_LINKS.vlessWsTls)).ok).toBe(true);
        view = ctrl.buildView();
        expect(view.subscriptions[0].nodes).toHaveLength(2);
        const manualUniqueId = view.subscriptions[0].nodes[1].id;
        expect((await ctrl.selectNode(manualUniqueId)).ok).toBe(true);
        expect(ctrl.buildView().selectedNodeId).toBe(manualUniqueId);

        // Subscription URL → named group with 2 nodes (one duplicates the manual link)
        const r3 = await ctrl.addFromInput(`http://127.0.0.1:${subPort}/sub`);
        expect(r3.ok).toBe(true);
        view = ctrl.buildView();
        expect(view.subscriptions).toHaveLength(2);
        const subView = view.subscriptions.find((s) => s.url)!;
        expect(subView.name).toBe('Test Sub');
        expect(subView.nodes).toHaveLength(2);
        expect(subView.nodes.every((n) => n.protocol === 'vless' || n.protocol === 'trojan')).toBe(true);

        // Invalid input is rejected with a readable message
        const bad = await ctrl.addFromInput('definitely not a link');
        expect(bad.ok).toBe(false);
        if (!bad.ok) expect(bad.error.length).toBeGreaterThan(3);

        // Connect on an unsupported platform fails cleanly: core is up, proxy step refuses
        const conn = await ctrl.connect();
        expect(conn.ok).toBe(false);
        expect(ctrl.buildView().status).toBe('disconnected');
        expect(ctrl.buildView().error).toContain('macOS');

        // Settings update, theme callback
        expect((await ctrl.updateSettings({ theme: 'dark', autoUpdateSubs: false })).ok).toBe(true);
        expect(themes.at(-1)).toBe('dark');
        expect(ctrl.buildView().settings.theme).toBe('dark');

        // Removing the manual group re-selects a remaining node
        expect(ctrl.buildView().selectedNodeId).toBe(manualUniqueId);
        const rm = await ctrl.removeSubscription('manual');
        expect(rm.ok).toBe(true);
        view = ctrl.buildView();
        expect(view.subscriptions.some((s) => s.id === 'manual')).toBe(false);
        expect(view.selectedNodeId).not.toBe(manualUniqueId);
        expect(view.selectedNodeId).toBe(view.subscriptions[0].nodes[0].id);
        expect(view.subscriptions.reduce((n, s) => n + s.nodes.length, 0)).toBe(2);

        // Selecting a node persists
        const target = view.subscriptions[0].nodes[1].id;
        expect((await ctrl.selectNode(target)).ok).toBe(true);
        expect(ctrl.buildView().selectedNodeId).toBe(target);
        expect((await ctrl.selectNode('n-missing')).ok).toBe(false);

        await ctrl.shutdown();

        // A fresh controller restores everything from disk
        ctrl = make();
        await ctrl.boot();
        const restored = ctrl.buildView();
        expect(restored.settings.theme).toBe('dark');
        expect(restored.settings.autoUpdateSubs).toBe(false);
        expect(restored.subscriptions).toHaveLength(1);
        expect(restored.subscriptions[0].nodes).toHaveLength(2);
        expect(restored.selectedNodeId).toBe(target);
        await ctrl.shutdown();
      } finally {
        await ctrl.shutdown().catch(() => undefined);
        subServer.closeAllConnections?.();
        await new Promise<void>((r) => subServer.close(() => r()));
        fs.rmSync(dataDir, { recursive: true, force: true });
      }
    },
    60000,
  );
});
