import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  processCoachFeedbackRequest,
  readJsonBody,
  sendJsonResponse,
} from '../server/coachCore.ts';

export default async function handler(
  req: IncomingMessage & { body?: unknown; method?: string },
  res: ServerResponse & { status?: (code: number) => { json: (body: unknown) => void } }
) {
  if (req.method && req.method.toUpperCase() !== 'POST') {
    sendJsonResponse(res, 405, { error: 'METHOD_NOT_ALLOWED', message: 'Use POST.' });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const result = await processCoachFeedbackRequest(body, '/api/coach-feedback');
    sendJsonResponse(res, result.status, result.body);
  } catch (error) {
    console.error('[CoachPic Error][/api/coach-feedback][UNHANDLED]', error);
    sendJsonResponse(res, 500, {
      success: false,
      errorType: 'UNKNOWN',
      message: 'Unexpected server error.',
      userMessage: 'Coach Pic could not load feedback right now. Your writing is safe.',
    });
  }
}
