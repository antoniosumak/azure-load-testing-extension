// Saves and loads a baseline through the real SDK: only the Azure DevOps host on the other side of postMessage is a
// stand-in. Like the real one it exchanges JSON text, and it keeps documents as the UTF-8 bytes of a request body.
import type { TLoadTestResult } from '../shared/contract.types.ts';
import type { TBuildInfo } from '../src/ado/map.types.ts';

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

interface TMessage {
	handshakeToken?: string;
	id: number;
	methodName: string;
	params?: Array<string & { __etag?: number; id: string }>;
}

const user = { displayName: '' };
const stored = new Map<string, Buffer>();
const PROXIES = ['getExtensionDataManager', 'getDocuments', 'createDocument', 'setDocument'];
const proxy = (method: string) => ({ __proxyFunctionId: PROXIES.indexOf(method) + 1 });

function save(doc: { __etag?: number; id: string }) {
	const saved = { ...doc, __etag: (doc.__etag ?? 0) + 1 };
	stored.set(doc.id, Buffer.from(JSON.stringify(saved), 'utf8'));
	return { result: saved };
}

function answer({ methodName, params = [] }: TMessage) {
	const [, proxied] = methodName.split('proxy');
	switch (proxied ? PROXIES[Number(proxied) - 1] : methodName) {
		case 'initialHandshake':
			return {
				result: {
					context: { extension: { id: 'x.y' }, host: { name: 'org' }, user },
					contributionId: 'c'
				}
			};
		case 'getAccessToken':
			return { result: { token: 't' } };
		case 'getService':
			return { result: { getExtensionDataManager: proxy('getExtensionDataManager') } };
		case 'getExtensionDataManager':
			return {
				result: {
					createDocument: proxy('createDocument'),
					getDocuments: proxy('getDocuments'),
					setDocument: proxy('setDocument')
				}
			};
		case 'getDocuments':
			return stored.size
				? { result: [...stored.values()].map(bytes => JSON.parse(bytes.toString('utf8'))) }
				: { error: { status: 404 } };
		case 'createDocument':
		case 'setDocument':
			return save(params[1]);
		default:
			return { error: { message: `The host has no ${methodName}` } };
	}
}

const page = Object.assign(new EventTarget(), {
	parent: {
		postMessage(text: string) {
			const message: TMessage = JSON.parse(text);
			const { handshakeToken, id } = message;
			const data = JSON.stringify({ handshakeToken, id, ...answer(message) });
			queueMicrotask(() =>
				page.dispatchEvent(
					Object.assign(new Event('message'), { data, origin: 'https://host', source: page.parent })
				)
			);
		}
	}
});
Object.assign(globalThis, { Node: class {}, Window: class {}, window: page });

const { init } = await import('azure-devops-extension-sdk');
const { listBaselines, setBaseline } = await import('../src/data.ts');

const result: TLoadTestResult = JSON.parse(
	readFileSync(new URL('./fixtures/dashboard.rate.admin.json', import.meta.url), 'utf8')
);
const build = (id: number): TBuildInfo => ({
	buildNumber: `20261211.${id}`,
	definitionId: 7,
	heavy: false,
	id,
	requestedBy: 'Antonio Šumak',
	startedAt: '2026-12-11T10:00:00Z',
	status: 'completed',
	webUrl: ''
});

test('a baseline keeps the name of whoever set it, whatever the letters', async () => {
	const names = [
		'Antonio Šumak',
		'Čedomir Ćurić',
		'Đurđa Žužić',
		'Zoë Łukasz',
		'山田 太郎',
		'Ana 🚀'
	];
	for (const [i, name] of names.entries()) {
		user.displayName = name;
		await init();
		const saved = await setBaseline(build(i + 1), result);
		assert.equal(saved.setBy, name);
		const loaded = await listBaselines();
		assert.deepEqual(
			loaded.map(b => [b.buildId, b.setBy]),
			[[i + 1, name]]
		);
		assert.deepEqual(
			loaded[0].history.map(h => h.setBy),
			names.slice(0, i).reverse()
		);
	}
});
