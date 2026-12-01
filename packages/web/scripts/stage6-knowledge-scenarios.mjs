import fs from 'node:fs';
import path from 'node:path';

export function turnRequest(stub, fromIndex, userText) {
  return stub.requests.slice(fromIndex).find((request) => (
    Array.isArray(request.tools) && request.messages?.some((message) => message.role === 'user' && JSON.stringify(message.content).includes(userText))
  ));
}

export function systemTextOf(request) {
  return request?.messages?.filter((message) => message.role === 'system').map((message) => message.content).join('\n') ?? '';
}

function declaredTools(stub, fromIndex) {
  return stub.requests.slice(fromIndex)
    .filter((request) => Array.isArray(request.tools))
    .flatMap((request) => request.tools.map((tool) => tool.function?.name));
}

function transcriptEntries(agentDir) {
  return fs.readdirSync(agentDir, { recursive: true })
    .map(String)
    .filter((file) => file.endsWith('.jsonl'))
    .flatMap((file) => fs.readFileSync(path.join(agentDir, file), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)));
}

function toolResultsOf(agentDir, toolName) {
  return transcriptEntries(agentDir).map((entry) => entry.message)
    .filter((message) => message?.role === 'toolResult' && message.toolName === toolName);
}

function customEntriesOf(agentDir, customType) {
  return transcriptEntries(agentDir)
    .filter((entry) => entry.type === 'custom' && entry.customType === customType)
    .map((entry) => entry.data);
}

export async function putSettings(context, changes) {
  const { port, cookie, httpRequest, jsonBody } = context;
  const saved = await httpRequest(port, '/api/config/settings', {
    method: 'PUT', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(changes),
  });
  if (saved.status !== 200) throw new Error(`settings PUT failed (${saved.status} ${saved.body.toString('utf8')})`);
  const read = jsonBody(await httpRequest(port, '/api/config/settings', { headers: { cookie } }));
  for (const [key, value] of Object.entries(changes)) {
    if (read[key] !== value) throw new Error(`settings did not keep ${key}=${String(value)}`);
  }
}

export async function transcriptText(agentDir) {
  return (await Promise.all(transcriptFilesOf(agentDir).map((file) => fs.promises.readFile(file, 'utf8')))).join('\n');
}

function transcriptFilesOf(agentDir) {
  return fs.readdirSync(agentDir, { recursive: true })
    .map(String)
    .filter((file) => file.endsWith('.jsonl'))
    .map((file) => path.join(agentDir, file));
}

export async function runKnowledgeToolScenarios(context) {
  const { stub, messages, socket, rpc, waitForEvent, check, projectContext, contextEvents } = context;
  const { port, cookie, projectId, projectDir, draftId, noteMarker, agentDir } = context;
  const prompt = async (text) => {
    await rpc(socket, messages, 'session.prompt', { sessionId: draftId, text });
    await waitForEvent(messages, draftId, 'agent_settled');
  };
  const knowledgeCall = (arguments_) => stub.setTool({ name: 'pialo_knowledge', arguments: arguments_ });

  const plansBefore = (await projectContext(port, cookie)).body.plans.length;
  knowledgeCall({ action: 'save', kind: 'plan', body: '# Stage 6 tool plan\n\nSTAGE6_TOOL_PLAN_MARKER tool plan body' });
  await prompt('write a plan');
  const afterPlan = await projectContext(port, cookie);
  const toolPlan = afterPlan.body.plans.find((entry) => entry.title === 'Stage 6 tool plan');
  check(afterPlan.body.plans.length === plansBefore + 1 && Boolean(toolPlan), 'pialo_knowledge creates a plan from a markdown body');
  const planSave = toolResultsOf(agentDir, 'pialo_knowledge').map((message) => message.details)
    .find((details) => details?.action === 'knowledge.save' && details.data?.plan);
  check(planSave?.ok === true && typeof planSave.data?.plan?.path === 'string' && planSave.data.plan.path.endsWith('.md')
    && typeof planSave.data?.warning === 'string',
  'a plan saved without a step checklist answers with its path and a warning');

  knowledgeCall({ action: 'show', kind: 'plan', id: toolPlan?.id });
  await prompt('show the plan');
  const shown = await contextEvents.next((event) => event?.type === 'pialo:plan-open-request').catch(() => null);
  check(shown?.properties?.projectId === projectId && shown?.properties?.planId === toolPlan?.id
    && shown?.properties?.sessionId === draftId && shown?.properties?.directory === projectDir
    && shown?.properties?.title === 'Stage 6 tool plan',
  'pialo_knowledge show publishes plan-open-request with the project, plan, session and directory');

  await putSettings(context, { agentKnowledgeToolEnabled: false });
  let from = stub.requests.length;
  await prompt('knowledge off');
  const offTools = declaredTools(stub, from);
  check(!offTools.includes('pialo_knowledge') && offTools.includes('read'),
    'turning the setting off takes pialo_knowledge off the model and leaves the other tools');
  check(systemTextOf(turnRequest(stub, from, 'knowledge off')).includes(noteMarker),
    'the pinned context still reaches the model while the tool setting is off');

  const todosBefore = (await projectContext(port, cookie)).body.todos.length;
  knowledgeCall({ action: 'save', kind: 'todo', body: 'Stale call while off' });
  from = stub.requests.length;
  await prompt('stale call');
  const refused = stub.requests.slice(from).some((request) => (
    request.messages?.some((message) => message.role === 'tool' && /turned off|not found/.test(String(message.content)))
  ));
  check(refused && (await projectContext(port, cookie)).body.todos.length === todosBefore,
    'a pialo_knowledge call that arrives while the setting is off is refused and writes nothing');
  const records = customEntriesOf(agentDir, 'pialo-knowledge-tools');
  check(JSON.stringify(records.at(-1)) === JSON.stringify({ suppressed: ['pialo_knowledge'] }),
    'taking the tool off records it on the session branch, where a reopened session reads it back');

  await putSettings(context, { agentKnowledgeToolEnabled: true });
  from = stub.requests.length;
  await prompt('knowledge on');
  const onTools = declaredTools(stub, from);
  check(onTools.includes('pialo_knowledge'), 'turning the setting back on restores pialo_knowledge in the same session');
  check(onTools.includes('pialo_schedule'), 'restoring one tool leaves the other tools declared');
}
