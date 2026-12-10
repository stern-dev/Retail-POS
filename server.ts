import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  HttpAuthError,
  assertStoreOwnerOrManager,
  resolveStoreMemberRole,
  verifyFirebaseIdToken,
} from './server/firebaseAuth.ts';
import {
  DocumentApiError,
  analyzeUploadedDocument,
  askUploadedDocumentQuestion,
} from './server/geminiDocuments.ts';
import { sendStoreChatMessage } from './server/geminiChat.ts';

function extractBearerToken(
  req: Request,
  missingMessage = 'Sign in as a store owner or manager to analyze files.',
): string {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new HttpAuthError(401, missingMessage);
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    throw new HttpAuthError(401, 'Missing authentication token.');
  }
  return token;
}

export interface ServerRouteDeps {
  verifyToken?: typeof verifyFirebaseIdToken;
  assertRole?: typeof assertStoreOwnerOrManager;
  resolveMemberRole?: typeof resolveStoreMemberRole;
  analyzeDocument?: typeof analyzeUploadedDocument;
  askDocument?: typeof askUploadedDocumentQuestion;
  sendChat?: typeof sendStoreChatMessage;
}

export function createApiApp(deps: ServerRouteDeps = {}) {
  const verifyToken = deps.verifyToken ?? verifyFirebaseIdToken;
  const assertRole = deps.assertRole ?? assertStoreOwnerOrManager;
  const resolveMember = deps.resolveMemberRole ?? resolveStoreMemberRole;
  const analyzeDoc = deps.analyzeDocument ?? analyzeUploadedDocument;
  const askDoc = deps.askDocument ?? askUploadedDocumentQuestion;
  const sendChat = deps.sendChat ?? sendStoreChatMessage;

  const app = express();
  app.set('trust proxy', 1);

  app.use('/api', express.json({ limit: '58mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.post('/api/documents/analyze', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idToken = extractBearerToken(req);
      const user = await verifyToken(idToken);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const storeId = typeof body.storeId === 'string' ? body.storeId : '';

      await assertRole({ storeId, uid: user.uid, idToken });

      const analysis = await analyzeDoc({
        fileName: typeof body.fileName === 'string' ? body.fileName : '',
        mimeType: typeof body.mimeType === 'string' ? body.mimeType : undefined,
        dataBase64: typeof body.dataBase64 === 'string' ? body.dataBase64 : '',
        focusPreset: body.focusPreset,
        initialQuestion: body.initialQuestion,
      });

      res.json({ analysis });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/documents/ask', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idToken = extractBearerToken(req);
      const user = await verifyToken(idToken);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const storeId = typeof body.storeId === 'string' ? body.storeId : '';

      await assertRole({ storeId, uid: user.uid, idToken });

      const result = await askDoc({
        fileName: typeof body.fileName === 'string' ? body.fileName : '',
        mimeType: typeof body.mimeType === 'string' ? body.mimeType : undefined,
        dataBase64: typeof body.dataBase64 === 'string' ? body.dataBase64 : '',
        question: body.question,
        history: body.history,
      });

      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/chat', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idToken = extractBearerToken(req, 'Sign in to chat with the Store Assistant.');
      const user = await verifyToken(idToken);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const storeId = typeof body.storeId === 'string' ? body.storeId : '';

      const member = await resolveMember({ storeId, uid: user.uid, idToken });
      const result = await sendChat({
        storeId,
        authority: member.role,
        storeData: member.storeData,
        idToken,
        assistantRole: body.assistantRole,
        speed: body.speed,
        message: body.message,
        history: body.history,
      });

      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpAuthError || err instanceof DocumentApiError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    const maybeEntityError = err as { status?: number; type?: string; message?: string };
    if (maybeEntityError?.type === 'entity.too.large' || maybeEntityError?.status === 413) {
      res.status(413).json({ error: 'Uploaded file exceeds the 40 MB maximum limit.' });
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Unexpected server error.',
    });
  });

  return app;
}

async function startServer() {
  const app = createApiApp();
  const port = Number.parseInt(process.env.PORT || '3000', 10) || 3000;
  const distDir = path.resolve(process.cwd(), 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const useViteDev =
    process.env.NODE_ENV === 'development' || !fs.existsSync(distIndex);

  if (useViteDev) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(distIndex);
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Counterline POS server listening on http://0.0.0.0:${port}`);
  });
}

const isEntrypoint =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(process.cwd(), 'server.ts');

if (isEntrypoint && process.env.VITEST !== 'true') {
  void startServer();
}
