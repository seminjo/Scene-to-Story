import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  processGetRecordsRequest,
  processPostRecordRequest,
  readJsonBody,
  sendJsonResponse,
} from '../server/coachCore.ts';

export default async function handler(
  req: IncomingMessage & {
    body?: unknown;
    method?: string;
    query?: Record<string, string | string[] | undefined>;
    url?: string;
  },
  res: ServerResponse & { status?: (code: number) => { json: (body: unknown) => void } }
) {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET') {
    const urlObj = new URL(req.url || '/api/records', 'http://localhost');
    const teacherToken =
      req.query?.teacherToken ?? urlObj.searchParams.get('teacherToken') ?? '';
    const studentId = req.query?.studentId ?? urlObj.searchParams.get('studentId') ?? '';
    const result = processGetRecordsRequest({
      teacherToken: Array.isArray(teacherToken) ? teacherToken[0] : teacherToken,
      studentId: Array.isArray(studentId) ? studentId[0] : studentId,
    });
    sendJsonResponse(res, result.status, result.body);
    return;
  }

  if (method === 'POST') {
    const body = await readJsonBody(req);
    const result = processPostRecordRequest(body);
    sendJsonResponse(res, result.status, result.body);
    return;
  }

  sendJsonResponse(res, 405, { error: 'METHOD_NOT_ALLOWED', message: 'Use GET or POST.' });
}
