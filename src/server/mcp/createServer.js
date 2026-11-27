import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  createDocument,
  createFolder,
  getDocument,
  listChildren,
  listTree,
  moveDocumentToTrash,
  moveFolderToTrash,
  permanentlyDeleteDocument,
  permanentlyDeleteFolder,
  searchDocuments,
  updateDocument,
  updateFolder,
} from '../services/library.js';

const folderIdShape = z.number({ invalid_type_error: '폴더 번호가 올바르지 않습니다.' })
  .int()
  .positive()
  .nullable()
  .optional();
const positiveIdShape = z.number({ invalid_type_error: '번호가 올바르지 않습니다.' }).int().positive();
const folderNameShape = z.string().trim().min(1).max(200);
const titleShape = z.string().trim().min(1).max(300);

export function createDocsmainMcpServer(user) {
  const server = new McpServer({
    name: 'docsmain',
    version: '1.0.0',
  });

  server.tool(
    'list_document_tree',
    '삭제되지 않은 폴더와 문서 목록을 조회합니다. parentId가 없으면 전체, null이면 루트, 숫자면 그 폴더의 직계 자식입니다.',
    { parentId: folderIdShape },
    async (args) => {
      if (args.parentId === undefined) return textResult(await listTree(user.id));
      return textResult(await listChildren(user.id, args.parentId));
    },
  );

  server.tool(
    'create_folder',
    '폴더를 만듭니다.',
    { name: folderNameShape, parentId: folderIdShape },
    async (args) => textResult(await createFolder(user.id, args)),
  );

  server.tool(
    'update_folder',
    '폴더 이름 또는 위치를 수정합니다.',
    { id: positiveIdShape, name: folderNameShape.optional(), parentId: folderIdShape },
    async (args) => textResult(await updateFolder(user.id, args.id, args)),
  );

  server.tool(
    'delete_folder',
    '폴더를 휴지통으로 보내거나 영구 삭제합니다. permanent 기본값은 false입니다.',
    {
      id: positiveIdShape,
      permanent: z.boolean().optional(),
    },
    async (args) => {
      if (args.permanent === true) {
        await permanentlyDeleteFolder(user.id, args.id);
      } else {
        await moveFolderToTrash(user.id, args.id);
      }
      return textResult({ ok: true, permanent: args.permanent === true });
    },
  );

  server.tool(
    'create_document',
    '문서를 만듭니다. 구글 문서는 googleUrl이 필요합니다.',
    {
      title: titleShape,
      docType: z.enum([
        'markdown', 'note', 'html', 'google_doc', 'google_sheet', 'google_slide', 'google_file', 'pdf', 'image', 'file',
      ]),
      folderId: folderIdShape,
      contentText: z.string().max(1048576).nullable().optional(),
      googleUrl: z.string().max(1000).nullable().optional(),
    },
    async (args) => textResult(await createDocument(user.id, args)),
  );

  server.tool(
    'update_document',
    '문서 제목, 본문, 폴더, 즐겨찾기, 구글 주소를 수정합니다.',
    {
      id: positiveIdShape,
      title: titleShape.optional(),
      folderId: folderIdShape,
      contentText: z.string().max(1048576).nullable().optional(),
      googleUrl: z.string().max(1000).nullable().optional(),
      isFavorite: z.boolean().optional(),
    },
    async (args) => textResult(await updateDocument(user.id, args.id, args)),
  );

  server.tool(
    'delete_document',
    '문서를 휴지통으로 보내거나 영구 삭제합니다. permanent 기본값은 false입니다.',
    {
      id: positiveIdShape,
      permanent: z.boolean().optional(),
    },
    async (args) => {
      if (args.permanent === true) {
        await permanentlyDeleteDocument(user.id, args.id);
      } else {
        await moveDocumentToTrash(user.id, args.id);
      }
      return textResult({ ok: true, permanent: args.permanent === true });
    },
  );

  server.tool(
    'get_document',
    '문서 상세를 조회합니다.',
    { id: positiveIdShape },
    async (args) => textResult(await getDocument(user.id, args.id)),
  );

  server.tool(
    'search_documents',
    '제목과 본문에서 문서를 검색합니다.',
    { query: z.string().trim().min(1).max(200) },
    async (args) => textResult(await searchDocuments(user.id, args.query)),
  );

  return server;
}

function textResult(data) {
  return {
    content: [{ type: 'text', text: JSON.stringify(data) }],
  };
}
