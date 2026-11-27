import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../httpError.js';
import {
  getSettings,
  rotateMcpToken,
  testGoogleConnection,
  updateSettings,
} from '../services/settings.js';

const updateSettingsSchema = z.object({
  googleClientId: z.string().max(255, 'Google Client ID는 255자 이하만 가능합니다.'),
  googleClientSecret: z.string().max(2000, '비밀 값은 2000자 이하만 가능합니다.').nullable().optional(),
  googleApiKey: z.string().max(2000, '비밀 값은 2000자 이하만 가능합니다.').nullable().optional(),
});
const googleTestSchema = z.object({
  googleUrl: z.string().min(1, '구글 문서 주소가 필요합니다.').max(1000, '구글 문서 주소가 너무 깁니다.'),
});

const router = Router();

router.get('/settings', asyncHandler(async (req, res) => {
  res.json(await getSettings(req.user.id));
}));

router.put('/settings', asyncHandler(async (req, res) => {
  const input = updateSettingsSchema.parse(req.body ?? {});
  res.json(await updateSettings(req.user.id, input));
}));

router.post('/settings/mcp-token/rotate', asyncHandler(async (req, res) => {
  res.json(await rotateMcpToken(req.user.id));
}));

router.post('/settings/google-test', asyncHandler(async (req, res) => {
  const input = googleTestSchema.parse(req.body ?? {});
  res.json(await testGoogleConnection(req.user.id, input.googleUrl));
}));

export default router;
