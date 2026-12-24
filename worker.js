import { createSession } from './src/session.js';

const session = createSession((msg, transfer) => self.postMessage(msg, transfer ?? []));
self.onmessage = (e) => session.handle(e.data);
