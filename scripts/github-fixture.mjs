// A GitHub Actions REST fixture on 127.0.0.1 for DEP-0005 tests. It is not GitHub: it answers the few routes the app
// uses, for one fictional repository, and records every request and workflow start.
import http from 'node:http';

export async function startGithubFixture({ repository, token, revision = 'a'.repeat(40) }) {
  const requests = [];
  const dispatches = [];
  const page = `https://github.com/${repository}/actions/runs`;
  const workflows = [
    { id: 11, name: 'CI', path: '.github/workflows/ci.yml', state: 'active' },
    { id: 12, name: 'Release', path: '.github/workflows/release.yml', state: 'active' },
    { id: 13, name: 'Old', path: '.github/workflows/old.yml', state: 'disabled_manually' },
  ];
  const run = (id, fields) => ({ id, workflow_id: 11, name: 'CI', display_title: `Run ${id}`, head_branch: 'main', head_sha: 'b'.repeat(40), status: 'completed', conclusion: null, event: 'push', updated_at: '2026-12-18T00:00:00Z', html_url: `${page}/${id}`, ...fields });
  const runs = [
    run(103, { workflow_id: 12, name: 'Release', display_title: 'Publish site', status: 'waiting' }),
    run(102, { display_title: 'Add page', conclusion: 'success', head_sha: revision }),
    run(101, { display_title: 'Broken change', conclusion: 'failure', html_url: 'https://evil.test/phish' }),
  ];
  const server = http.createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const route = new URL(request.url, 'http://fixture').pathname;
    requests.push({ method: request.method, route });
    const send = (status, value) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(value === undefined ? undefined : JSON.stringify(value)); };
    if (request.headers.authorization && request.headers.authorization !== `Bearer ${token}`) return send(401, { message: 'Bad credentials' });
    const root = `/repos/${repository}/actions`;
    if (request.method === 'GET' && route === `${root}/workflows`) return send(200, { workflows });
    if (request.method === 'GET' && route === `${root}/runs`) return send(200, { workflow_runs: runs });
    const match = new RegExp(`^${root}/workflows/(\\d+)(/dispatches)?$`).exec(route);
    const workflow = match && workflows.find((entry) => entry.id === Number(match[1]));
    if (workflow && request.method === 'GET' && !match[2]) return send(200, workflow);
    if (workflow && request.method === 'POST' && match[2]) {
      if (workflow.id !== 11) return send(422, { message: "Workflow does not have 'workflow_dispatch' trigger" });
      const { ref } = JSON.parse(body);
      dispatches.push({ workflow: workflow.id, ref });
      runs.unshift(run(104, { display_title: 'Started by hand', event: 'workflow_dispatch', status: 'queued', head_branch: ref }));
      return send(204);
    }
    return send(404, { message: 'Not Found' });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`, requests, dispatches,
    async stop() { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); },
  };
}
