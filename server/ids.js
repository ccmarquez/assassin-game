import crypto from 'node:crypto';

export const newId = (bytes = 6) => crypto.randomBytes(bytes).toString('hex');
