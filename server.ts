import 'dotenv/config';
import path from 'node:path';
import express from 'express';
import {
  GEMINI_TIMEOUT_MS,
  processCheckAgainRequest,
  processCoachFeedbackRequest,
  processFinalReviewRequest,
  processGetRecordsRequest,
  processPostRecordRequest,
  verifyTeacherEmail,
} from './server/coachCore.ts';

const PORT = Number(process.env.PORT || 3000);

console.log('[CoachPic] Server startup check -> GEMINI_API_KEY exists:', Boolean(process.env.GEMINI_API_KEY?.trim()));

export const app = express();
app.use(express.json({ limit: '1mb' }));

const handleCoachFeedback = async (req: express.Request, res: express.Response) => {
  res.setTimeout(GEMINI_TIMEOUT_MS + 5000);
  const result = await processCoachFeedbackRequest(
    (req.body ?? {}) as Record<string, unknown>,
    req.path
  );
  res.status(result.status).json(result.body);
};

app.post('/api/coach-feedback', handleCoachFeedback);
app.post('/api/coach/hint', handleCoachFeedback);

app.post('/api/coach/check-again', async (req, res) => {
  res.setTimeout(GEMINI_TIMEOUT_MS + 5000);
  const result = await processCheckAgainRequest((req.body ?? {}) as Record<string, unknown>);
  res.status(result.status).json(result.body);
});

app.post('/api/coach/final-review', async (req, res) => {
  res.setTimeout(GEMINI_TIMEOUT_MS + 5000);
  const result = await processFinalReviewRequest((req.body ?? {}) as Record<string, unknown>);
  res.status(result.status).json(result.body);
});

app.post('/api/teacher/verify', (req, res) => {
  const result = verifyTeacherEmail(req.body?.email);
  res.status(result.status).json(result.body);
});

app.get('/api/records', (req, res) => {
  const result = processGetRecordsRequest({
    teacherToken: req.query.teacherToken,
    studentId: req.query.studentId,
  });
  res.status(result.status).json(result.body);
});

app.post('/api/records', (req, res) => {
  const result = processPostRecordRequest((req.body ?? {}) as Record<string, unknown>);
  res.status(result.status).json(result.body);
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Scene to Story! server running at http://0.0.0.0:${PORT}`);
  });
}

if (!process.env.VERCEL) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

export default app;
