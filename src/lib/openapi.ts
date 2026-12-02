export function buildOpenApiSpec(serverUrl = '') {
  return {
    openapi: '3.0.3',
    info: {
      title: 'ProofUI API',
      version: '0.1.0',
      description:
        'Evidence-based UX/UI audit, 36-metric checklist optimization, AI redesign, and report export API.',
    },
    servers: [
      {
        url: serverUrl || '/',
        description: 'Current ProofUI server',
      },
    ],
    tags: [
      { name: 'Checklist & Redesign', description: '36-metric checklist evaluation, optimization loop, and AI redesign' },
      { name: 'Context & Export', description: 'Page context auto-detection and report export' },
      { name: 'Audit & Decisions', description: 'Browser audit runs, grounded AI explanations, and designer decisions' },
      { name: 'Sandbox', description: 'HTML snippet rendering, sandbox audit, and multi-candidate iteration' },
      { name: 'Studio', description: 'Multi-role studio sessions' },
    ],
    paths: {
      '/api/checklist': {
        get: {
          tags: ['Checklist & Redesign'],
          summary: 'Load baseline page HTML and saved approval',
          parameters: [
            {
              name: 'page',
              in: 'query',
              required: false,
              schema: { type: 'string', default: 'index.html' },
              description: 'Baseline page filename to load.',
            },
          ],
          responses: {
            '200': { description: 'Baseline HTML, available page list, and saved approval metadata' },
            '404': { description: 'Baseline page not found' },
          },
        },
        post: {
          tags: ['Checklist & Redesign'],
          summary: 'Run deterministic checklist audit or iterative fix loop',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['html'],
                  properties: {
                    html: { type: 'string', description: 'HTML source code to audit/optimize' },
                    mode: { type: 'string', enum: ['audit', 'iterate'], default: 'iterate' },
                    maxIterations: { type: 'integer', minimum: 1, default: 3 },
                    prioritizedMetricIds: { type: 'array', items: { type: 'string' } },
                    pageHint: { type: 'string' },
                    stream: { type: 'boolean', description: 'Return NDJSON stream of iteration events' },
                    context: {
                      type: 'object',
                      properties: {
                        productGoal: { type: 'string' },
                        targetAudience: { type: 'string' },
                        theme: { type: 'string' },
                        customPrompt: { type: 'string' },
                      },
                    },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Audit/optimization result JSON or NDJSON stream' },
            '400': { description: 'Invalid request payload' },
            '500': { description: 'Checklist audit failed' },
          },
        },
        put: {
          tags: ['Checklist & Redesign'],
          summary: 'Save designer approval for a page iteration',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['page', 'iteration', 'label', 'score', 'html'],
                  properties: {
                    page: { type: 'string' },
                    iteration: { type: 'integer', minimum: 0 },
                    label: { type: 'string' },
                    score: { type: 'string' },
                    html: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Saved approval record' },
            '400': { description: 'Invalid approval payload' },
          },
        },
      },
      '/api/ai-redesign': {
        post: {
          tags: ['Checklist & Redesign'],
          summary: 'Run freeform AI HTML redesign with deterministic re-audit',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['html'],
                  properties: {
                    html: { type: 'string', minLength: 20 },
                    maxIterations: { type: 'integer', minimum: 1 },
                    enablePolishPass: { type: 'boolean', default: true },
                    startIterationNumber: { type: 'integer', minimum: 1, maximum: 20 },
                    stream: { type: 'boolean' },
                    context: {
                      type: 'object',
                      properties: {
                        productGoal: { type: 'string' },
                        targetAudience: { type: 'string' },
                        theme: { type: 'string' },
                        customPrompt: { type: 'string' },
                      },
                    },
                    focusMetrics: {
                      type: 'array',
                      items: {
                        type: 'object',
                        required: ['id', 'title'],
                        properties: {
                          id: { type: 'string' },
                          title: { type: 'string' },
                          priority: { type: 'string' },
                          measuredSummary: { type: 'string' },
                          recommendation: { type: 'string' },
                          samples: { type: 'array', items: { type: 'string' } },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'AI redesign iterations and final score (JSON or NDJSON stream)' },
            '400': { description: 'Invalid request payload' },
            '500': { description: 'AI redesign failed' },
          },
        },
      },
      '/api/context/detect': {
        post: {
          tags: ['Context & Export'],
          summary: 'Auto-detect product goal, brand keywords, palette, and audience from HTML or target URL',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    html: { type: 'string', description: 'HTML markup to inspect' },
                    target: { type: 'string', description: 'Target URL or fixture identifier' },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Detected product context and extracted theme palette' },
          },
        },
      },
      '/api/export': {
        get: {
          tags: ['Context & Export'],
          summary: 'Export a persisted audit run as JSON or Markdown',
          parameters: [
            {
              name: 'runId',
              in: 'query',
              required: true,
              schema: { type: 'string', pattern: '^[a-zA-Z0-9_-]+$' },
            },
            {
              name: 'format',
              in: 'query',
              required: true,
              schema: { type: 'string', enum: ['json', 'markdown', 'md'] },
            },
          ],
          responses: {
            '200': { description: 'Downloadable JSON or Markdown report' },
            '400': { description: 'Invalid export parameters' },
            '404': { description: 'Audit run not found' },
          },
        },
      },
      '/api/audit': {
        get: {
          tags: ['Audit & Decisions'],
          summary: 'Fetch a persisted audit run by ID or list recent runs',
          parameters: [
            {
              name: 'id',
              in: 'query',
              required: false,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Audit run or list of runs' },
            '404': { description: 'Audit run not found' },
          },
        },
        post: {
          tags: ['Audit & Decisions'],
          summary: 'Run a Playwright browser audit against a URL or HTML snippet',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    target: { type: 'string' },
                    html: { type: 'string' },
                    allowLocalhost: { type: 'boolean' },
                    productContext: { type: 'object' },
                    pilotScope: { type: 'object' },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Completed AuditRun payload' },
            '400': { description: 'Invalid target or payload' },
          },
        },
      },
      '/api/explain': {
        post: {
          tags: ['Audit & Decisions'],
          summary: 'Generate evidence-grounded AI explanation for a grouped UX issue',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['runId', 'fingerprint'],
                  properties: {
                    runId: { type: 'string' },
                    fingerprint: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Grounded AI explanation' },
            '400': { description: 'Invalid payload' },
            '404': { description: 'Run or issue not found' },
            '409': { description: 'Generation already in progress' },
          },
        },
      },
      '/api/decisions': {
        post: {
          tags: ['Audit & Decisions'],
          summary: 'Record a designer decision, review disposition, or proposed fix',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['runId', 'fingerprint'],
                  properties: {
                    runId: { type: 'string' },
                    fingerprint: { type: 'string' },
                    decision: { type: 'string' },
                    disposition: { type: 'string' },
                    reason: { type: 'string' },
                    proposal: { type: 'object' },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Updated issue group' },
            '400': { description: 'Validation error' },
            '404': { description: 'Run or issue not found' },
          },
        },
      },
      '/api/iteration': {
        post: {
          tags: ['Audit & Decisions'],
          summary: 'Execute an isolated candidate iteration proof',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['runId', 'fingerprint', 'overrideId'],
                  properties: {
                    runId: { type: 'string' },
                    fingerprint: { type: 'string' },
                    overrideId: { type: 'string' },
                    approvalReason: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Isolated before/after comparison' },
            '400': { description: 'Invalid request' },
            '404': { description: 'Not found' },
          },
        },
        patch: {
          tags: ['Audit & Decisions'],
          summary: 'Record final decision for an isolated candidate iteration',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['runId', 'fingerprint', 'finalDecision'],
                  properties: {
                    runId: { type: 'string' },
                    fingerprint: { type: 'string' },
                    finalDecision: { type: 'string' },
                    reason: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Updated comparison record' },
            '400': { description: 'Invalid payload' },
          },
        },
      },
      '/api/sandbox/render': {
        get: {
          tags: ['Sandbox'],
          summary: 'Render a stored HTML snippet by ID',
          parameters: [
            { name: 'id', in: 'query', required: true, schema: { type: 'string' } },
          ],
          responses: {
            '200': { description: 'Rendered HTML document' },
            '404': { description: 'Snippet not found' },
          },
        },
        post: {
          tags: ['Sandbox'],
          summary: 'Store an HTML snippet for sandbox rendering',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['html'],
                  properties: {
                    html: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Stored snippet ID and render URL' },
          },
        },
      },
      '/api/sandbox/audit': {
        post: {
          tags: ['Sandbox'],
          summary: 'Audit an HTML snippet across desktop and mobile viewports',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['html'],
                  properties: {
                    html: { type: 'string' },
                    priorRunId: { type: 'string' },
                    pilotScope: { type: 'object' },
                    canvasImport: { type: 'object' },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Sandbox audit run result' },
            '400': { description: 'Invalid HTML or options' },
          },
        },
      },
      '/api/sandbox/iterate': {
        post: {
          tags: ['Sandbox'],
          summary: 'Generate and verify multi-candidate fixes for sandbox HTML',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    html: { type: 'string' },
                    runId: { type: 'string' },
                    action: { type: 'string', enum: ['selectCandidate'] },
                    candidateId: { type: 'string' },
                    issues: { type: 'array', items: { type: 'object' } },
                    constraints: { type: 'array', items: { type: 'string' } },
                    customDirective: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Candidate iteration results or updated selection' },
            '400': { description: 'Invalid candidate or payload' },
          },
        },
      },
      '/api/studio': {
        get: {
          tags: ['Studio'],
          summary: 'List studio sessions or fetch a studio session by ID',
          parameters: [
            { name: 'id', in: 'query', required: false, schema: { type: 'string' } },
            { name: 'format', in: 'query', required: false, schema: { type: 'string' } },
          ],
          responses: {
            '200': { description: 'Session list or session details' },
          },
        },
        post: {
          tags: ['Studio'],
          summary: 'Create or advance a multi-role studio session',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object' },
              },
            },
          },
          responses: {
            '200': { description: 'Studio session response' },
          },
        },
      },
    },
  };
}
