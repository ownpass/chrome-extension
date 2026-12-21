import { describe, expect, it } from 'vitest';
import { ApiClient } from '@ownpass/web-core/api/client';
import { LocalDeviceStore, LoginFlow } from '@ownpass/web-core/auth/login';
import { register } from '@ownpass/web-core/auth/register';
import { Vault } from '@ownpass/web-core/vault/vault';

/** Fills an empty server for e2e/smoke.mjs: one account with one login. Skipped without E2E_API_URL. */
const url = process.env.E2E_API_URL;
const mailpit = process.env.E2E_MAILPIT_URL ?? '';

(url ? describe : describe.skip)('seed', () => {
    it('creates an account with a login for the test site', async () => {
        const email = 'ann@example.com';
        const password = 'correct horse battery';
        const api = new ApiClient((input, init) => fetch(`${url}${String(input)}`, init));
        await register(api, email, 'Ann', password);
        const flow = new LoginFlow(api, new LocalDeviceStore({ getItem: () => null, setItem: () => {}, removeItem: () => {} }));
        await flow.begin(email, password);
        const code = await flow.registerDevice('Seed');
        const list = await (await fetch(`${mailpit}/api/v1/messages`)).json() as { messages: { ID: string }[] };
        const mail = await (await fetch(`${mailpit}/api/v1/message/${list.messages[0]!.ID}`)).json() as { Text: string };
        const done = await flow.activate((code as { deviceId: string }).deviceId, mail.Text.match(/code is ([0-9]{6,8})/i)![1]!);
        if (done.kind !== 'done') throw new Error(done.kind);
        const vault = new Vault(api, done.unlocked, { load: () => ({}), save: () => {} });

        const item = await vault.create('login', 'Test site', { username: 'ann', password: 'hunter2-Hunter2', url: 'http://site.localhost:9000/login' });

        expect(item.name).toBe('Test site');
    });
});
