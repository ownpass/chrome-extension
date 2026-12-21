import { ApiError } from '@ownpass/web-core/api/client';
import type { LoginSteps } from '@ownpass/web-core/auth/login';
import type { Reply, Request, Responses } from '../messages';

/** Asks the service worker, and turns its error back into the one the screens of the web app understand. */
export async function ask<T extends Request>(request: T): Promise<Responses[T['type']]> {
    const reply = await chrome.runtime.sendMessage(request) as Reply | undefined;
    if (!reply) throw new Error('The extension did not answer. Open it again.');
    if (reply.ok) return reply.value as Responses[T['type']];
    const { message, status, code, errors } = reply.error;

    throw status === undefined ? new Error(message) : new ApiError(status, code ?? 'error', message, errors);
}

/** The login of the web app's screens, carried out in the service worker. */
export const remoteFlow = (): LoginSteps => ({
    begin: (email, password) => ask({ type: 'begin', email, password }),
    registerDevice: (name) => ask({ type: 'registerDevice', name }),
    resendCode: async (deviceId) => { await ask({ type: 'resendCode', deviceId }); },
    activate: (deviceId, code) => ask({ type: 'activate', deviceId, code }),
    verifyMfa: (code) => ask({ type: 'verifyMfa', code }),
});
