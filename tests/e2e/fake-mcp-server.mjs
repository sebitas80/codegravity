// A minimal MCP server over standard input and output, for the tests.
import readline from 'node:readline'

const say = message => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
console.log('this line breaks the rules of the protocol')
readline.createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line)
  if (method === 'initialize') say({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } } })
  if (method === 'tools/list') say({ id, result: { tools: [{ name: 'shout.loud', description: 'Shouts', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }] } })
  if (method === 'tools/call') say({ id, result: { content: [{ type: 'text', text: `${params.arguments.text.toUpperCase()} ${process.env.SHOUT_END}` }] } })
})
