import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  readJsonBody,
  sendJsonResponse,
  verifyTeacherEmail,
} from '../../server/coachCore.ts';

export default async function handler(
  req: IncomingMessage & { body?: unknown; method?: string },
  res: ServerResponse & { status?: (code: number) => { json: (body: unknown) => void } }
) {
  if (req.method && req.method.toUpperCase() !== 'POST') {
    sendJsonResponse(res, 405, { error: 'METHOD_NOT_ALLOWED', message: 'Use POST.' });
    return;
  }

  const body = await readJsonBody(req);
  const result = verifyTeacherEmail(body.email);
  sendJsonResponse(res, result.status, result.body);
}
