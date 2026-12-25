import path from 'node:path';
import type { NodeInfo } from '../shared/types';
import { parseSubscriptionBody } from '../electron/profiles/subscription';
import { nodeIdFor } from '../electron/profiles/subscription';

export const TEST_UUID = '11111111-2222-3333-4444-555555555555';
export const TEST_PBK = 'xK9yQm2vR7tLpN4wZs8bC1dE5fG6hJ0kL3mN7oP9qRs';

export function coreBinaryPath(): string {
  const plat = process.platform === 'win32' ? 'win' : process.platform;
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const exe = process.platform === 'win32' ? 'sing-box.exe' : 'sing-box';
  return path.resolve(process.cwd(), 'resources', 'core', `${plat}-${arch}`, exe);
}

export function nodesFromLinks(links: string[], subId = 'test'): NodeInfo[] {
  const parsed = parseSubscriptionBody(links.join('\n'));
  return parsed.nodes.map((p) => ({
    id: nodeIdFor(p.raw),
    name: p.name,
    protocol: p.protocol,
    server: p.server,
    port: p.port,
    subId,
    raw: p.raw,
    outbound: p.outbound,
    ping: null,
    pingAt: null,
  }));
}

export const SAMPLE_LINKS = {
  vlessReality: `vless://${TEST_UUID}@203.0.113.10:443?encryption=none&flow=xtls-rprx-vision&security=reality&sni=www.microsoft.com&fp=chrome&pbk=${TEST_PBK}&sid=1a2b&type=tcp#Reality`,
  vlessWsTls: `vless://${TEST_UUID}@cdn.example.com:443?encryption=none&security=tls&sni=cdn.example.com&type=ws&host=cdn.example.com&path=%2Fws#WS`,
  vlessGrpcReality: `vless://${TEST_UUID}@grpc.example.com:443?security=reality&sni=grpc.example.com&fp=firefox&pbk=${TEST_PBK}&sid=ab&type=grpc&serviceName=svc#gRPC`,
  vlessHttpUpgrade: `vless://${TEST_UUID}@hu.example.com:443?security=tls&sni=hu.example.com&type=httpupgrade&host=hu.example.com&path=%2Fup#HU`,
  vmessWsTls:
    'vmess://' +
    Buffer.from(
      JSON.stringify({
        v: '2',
        ps: 'VMess WS',
        add: 'vm.example.com',
        port: '443',
        id: TEST_UUID,
        aid: '0',
        scy: 'auto',
        net: 'ws',
        path: '/vm',
        host: 'vm.example.com',
        tls: 'tls',
        sni: 'vm.example.com',
        fp: 'chrome',
      }),
    ).toString('base64'),
  trojanGrpc: 'trojan://secret@trojan.example.com:8443?security=tls&sni=trojan.example.com&type=grpc&serviceName=svc#Trojan',
  shadowsocks: `ss://${Buffer.from('aes-256-gcm:secret').toString('base64url')}@ss.example.com:8388#SS`,
  hysteria2: 'hy2://secret@hy.example.com:8443?sni=hy.example.com&obfs=salamander&obfs-password=xyz#HY2',
  tuic: `tuic://${TEST_UUID}:secret@tuic.example.com:443?congestion_control=bbr&alpn=h3&sni=tuic.example.com#TUIC`,
};
