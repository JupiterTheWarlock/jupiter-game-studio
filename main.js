'use strict';

async function handleToolCall(msg) {
  const { callId, tool, args = {} } = msg;

  try {
    if (tool === 'studio_status') {
      const response = await cindy.node.request({
        method: 'studio/ensure',
        params: {},
        timeoutMs: 15000,
      });
      if (!response.ok) {
        return sendError(callId, response.message || 'Studio worker failed to start.');
      }
      const data = response.result || {};
      const count = Array.isArray(data.projects) ? data.projects.length : 0;
      return sendOk(callId, {
        content: [
          {
            type: 'text',
            text: `Jupiter Game Studio is running at ${data.url || 'http://127.0.0.1:60188/'} (${count} registered projects).`,
          },
        ],
        structuredContent: data,
      });
    }

    if (tool === 'studio_ping') {
      const response = await cindy.node.request({
        method: 'studio/ping',
        params: {},
        timeoutMs: 5000,
      });
      if (!response.ok) {
        return sendError(callId, response.message || 'Ping failed.');
      }
      return sendOk(callId, {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: response.result || { ok: true },
      });
    }

    if (tool === 'studio_pick_folder') {
      const picked = await cindy.pick({
        mode: 'directory',
        title: typeof args.title === 'string' && args.title.trim() ? args.title.trim().slice(0, 80) : 'Select project folder',
        callId,
      });
      if (!picked.ok) {
        return sendOk(callId, {
          content: [{ type: 'text', text: picked.message || 'Folder selection cancelled.' }],
          structuredContent: { ok: false, error: picked.errorCode || picked.message || 'CANCELLED' },
        });
      }
      return sendOk(callId, {
        content: [{ type: 'text', text: `Selected folder: ${picked.name || ''}` }],
        structuredContent: {
          ok: true,
          name: picked.name || '',
          path: picked.path || '',
        },
      });
    }

    if (tool === 'studio_register_project') {
      const response = await cindy.node.request({
        method: 'studio/register',
        params: {
          name: String(args.name || ''),
          root: String(args.root || ''),
          inspectFolders: Array.isArray(args.inspectFolders) ? args.inspectFolders : undefined,
          icon: typeof args.icon === 'string' ? args.icon : undefined,
        },
        timeoutMs: 15000,
      });
      if (!response.ok) {
        return sendError(callId, response.message || 'Failed to register project.');
      }
      const data = response.result || {};
      return sendOk(callId, {
        content: [
          {
            type: 'text',
            text: `Registered project "${data.project?.name || args.name}" (${data.project?.root || args.root}).`,
          },
        ],
        structuredContent: data,
      });
    }

    return sendError(callId, `Unknown tool: ${tool}`);
  } catch (err) {
    return sendError(callId, err?.message || 'Unexpected plugin error.');
  }
}

function sendOk(callId, result) {
  cindy.send({ type: 'tool-result', callId, ok: true, result });
}

function sendError(callId, text) {
  cindy.send({
    type: 'tool-result',
    callId,
    ok: true,
    result: {
      isError: true,
      content: [{ type: 'text', text: String(text || 'Request failed.') }],
    },
  });
}

cindy.onHostMessage((msg) => {
  if (msg.type === 'tool-call') {
    void handleToolCall(msg);
  }
});
