import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
export const health = Object.freeze({ service: 'bench402', benchId: 'bench402-01', recipe: 'ble.adv', hardwareDispatchAvailable: false });
export function createStatusServer() {
  return createServer((request, response) => {
    response.setHeader('content-type', 'application/json');
    response.setHeader('cache-control', 'no-store');
    if (request.method === 'GET' && request.url === '/health') {
      response.writeHead(200); response.end(JSON.stringify(health));
    } else { response.writeHead(404); response.end(JSON.stringify({ error: 'Not found' })); }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 4020);
  createStatusServer().listen(port, process.env.HOST ?? '127.0.0.1', () => console.log(`bench402 status listening on port ${port}`));
}
