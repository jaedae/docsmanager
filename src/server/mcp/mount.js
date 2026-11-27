import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createDocsmainMcpServer } from './createServer.js';
import { authenticateMcpBearer } from '../services/settings.js';

const MCP_AUTH_FAILED = { message: 'MCP 인증이 필요합니다.' };
const MCP_METHOD_NOT_ALLOWED = { message: '지원하지 않는 메서드입니다.' };

export function mountMcp(app) {
  app.post('/mcp', async (req, res, next) => {
    let closeTransport = () => {};
    try {
      const user = await authenticateMcpBearer(req.get('authorization'));
      if (!user) {
        res.status(401).json(MCP_AUTH_FAILED);
        return;
      }
      const server = createDocsmainMcpServer(user);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });
      let closed = false;
      closeTransport = () => {
        if (closed) return;
        closed = true;
        transport.close().catch(() => {});
        server.close().catch(() => {});
      };
      res.on('close', closeTransport);
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      closeTransport();
      if (!res.headersSent) next(error);
    }
  });

  app.get('/mcp', (req, res, next) => {
    rejectStatelessMethod(req, res).catch(next);
  });
  app.delete('/mcp', (req, res, next) => {
    rejectStatelessMethod(req, res).catch(next);
  });
}

async function rejectStatelessMethod(req, res) {
  const user = await authenticateMcpBearer(req.get('authorization'));
  if (!user) {
    res.status(401).json(MCP_AUTH_FAILED);
    return;
  }
  res.set('Allow', 'POST');
  res.status(405).json(MCP_METHOD_NOT_ALLOWED);
}
