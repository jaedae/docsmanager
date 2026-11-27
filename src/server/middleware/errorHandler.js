import multer from 'multer';
import { ZodError } from 'zod';
import { HttpError } from '../httpError.js';

const SERVER_ERROR_MESSAGE = '서버 오류가 발생했습니다.';

export function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof ZodError) {
    res.status(400).json({ message: zodMessage(error) });
    return;
  }

  if (error instanceof multer.MulterError) {
    res.status(400).json({ message: multerMessage(error) });
    return;
  }

  if (error instanceof SyntaxError && error.status === 400) {
    res.status(400).json({ message: '요청 본문이 올바르지 않습니다.' });
    return;
  }

  if (error && (error.type === 'entity.too.large' || error.status === 413)) {
    res.status(413).json({ message: '요청 본문이 너무 큽니다.' });
    return;
  }

  if (error instanceof HttpError && error.status >= 400 && error.status < 500) {
    res.status(error.status).json({
      message: error.message || '요청을 처리할 수 없습니다.',
    });
    return;
  }

  if (error && error.code === 'ER_DUP_ENTRY') {
    res.status(409).json({ message: '이미 사용 중인 값입니다.' });
    return;
  }

  if (error && (error.code === 'ER_NO_REFERENCED_ROW_2' || error.code === 'ER_NO_REFERENCED_ROW')) {
    res.status(404).json({ message: '연결할 자료를 찾을 수 없습니다.' });
    return;
  }

  const errorCode = safeErrorCode(error);
  if (errorCode) {
    process.stderr.write(`요청 처리 중 오류가 발생했습니다. (${errorCode})\n`);
  } else {
    process.stderr.write('요청 처리 중 오류가 발생했습니다.\n');
  }
  res.status(500).json({ message: SERVER_ERROR_MESSAGE });
}

function zodMessage(error) {
  const issue = error.issues[0];
  if (issue && typeof issue.message === 'string' && /[가-힣]/.test(issue.message)) {
    return issue.message;
  }
  return '요청 값이 올바르지 않습니다.';
}

function multerMessage(error) {
  if (error.code === 'LIMIT_FILE_SIZE') return '업로드 파일이 너무 큽니다.';
  if (error.code === 'LIMIT_UNEXPECTED_FILE') return '업로드 파일이 올바르지 않습니다.';
  return '업로드 요청이 올바르지 않습니다.';
}

function safeErrorCode(error) {
  if (!error || typeof error.code !== 'string') return '';
  if (!/^[A-Z0-9_]{1,40}$/.test(error.code)) return '';
  return error.code;
}
