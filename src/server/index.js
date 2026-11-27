import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { config } from './config.js';
import { errorHandler } from './middleware/errorHandler.js';
import { requireUser } from './middleware/requireUser.js';
import authRouter from './routes/auth.js';
import libraryRouter from './routes/library.js';
import settingsRouter from './routes/settings.js';
import meetingsRouter from './routes/meetings.js';
import { mountMcp } from './mcp/mount.js';

if (!config.jwtSecret) {
  throw new Error('JWT_SECRET 환경 변수가 필요합니다.');
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({
  crossOriginEmbedderPolicy: false,
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
      frameSrc: ["'self'", 'https://docs.google.com', 'https://drive.google.com'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'self'"],
    },
  },
}));
app.use(express.json({ limit: '8mb' }));
app.use(cookieParser());

app.get('/api/health', (req, res) => {
  res.json({ ok: true });
});
app.use('/api/auth', authRouter);
app.use('/api', requireUser);
app.use('/api', libraryRouter);
app.use('/api', settingsRouter);
app.use('/api', meetingsRouter);
app.use('/api', (req, res) => {
  res.status(404).json({ message: '요청한 주소를 찾을 수 없습니다.' });
});

mountMcp(app);

const distDirectory = path.join(config.projectRoot, 'dist');
const distIndexPath = path.join(distDirectory, 'index.html');
if (existsSync(distIndexPath)) {
  app.use(express.static(distDirectory, {
    index: false,
    fallthrough: true,
    setHeaders(res, filePath) {
      if (path.basename(filePath) === 'index.html') {
        res.setHeader('Cache-Control', 'no-cache');
      }
    },
  }));
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    if (req.path === '/api' || req.path.startsWith('/api/') || req.path === '/mcp' || req.path.startsWith('/mcp/')) {
      next();
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(distIndexPath, (error) => {
      if (error) next(error);
    });
  });
} else {
  app.get('/', (req, res) => {
    res.status(503).type('text/plain; charset=utf-8').send('화면 빌드가 필요합니다. npm run build 를 실행하세요.');
  });
}

app.use(errorHandler);

const server = app.listen(config.port, '127.0.0.1', () => {
  process.stdout.write(`docsmain이 127.0.0.1:${config.port} 에서 대기합니다.\n`);
});
server.on('error', (error) => {
  const errorCode = error && typeof error.code === 'string' ? error.code : 'LISTEN_ERROR';
  process.stderr.write(`서버를 시작하지 못했습니다. (${errorCode})\n`);
  process.exit(1);
});
