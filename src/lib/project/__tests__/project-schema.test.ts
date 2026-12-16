import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHECKLIST_METRICS, type BatchAuditReport, type ChecklistSummary } from '@/lib/checklist/types';
import type { AuditRun } from '@/lib/schema/ux-issue';
import {
  PROJECT_SCHEMA_VERSION,
  ProjectWorkspaceDocumentSchema,
  ProjectGraphSchema,
  DesignIntentProfileSchema,
  EvidenceRecordSchema,
  UserJourneyManifestSchema,
  UserJourneyEvaluationSchema,
  createDeterministicId,
  computeCacheKeyHash,
  adaptChecklistMetricDefinitions,
  adaptChecklistSummaryToEvidence,
  adaptLegacyAuditRunToProjectRecords,
  adaptBatchAuditReportToProjectSeed,
} from '../index';

function loadJson<T>(relPath: string): T {
  return JSON.parse(fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8')) as T;
}

describe('project-level v2.0.0 schemas and adapters', () => {
  const freezeManifest = loadJson<{
    fixtureId: string;
    version: string;
    bundleSha256: string;
    groundTruthSha256: string;
    pages: Array<{
      id: string;
      filename: string;
      title: string;
      bytes: number;
      sha256: string;
    }>;
  }>('artifacts/fixtures/ecommerce-bench-v1/fixture-freeze.json');

  const baselineReport = loadJson<{
    preservedRawAuditResults: {
      pages: Record<
        string,
        {
          counts: {
            passed: number;
            failed: number;
            needsReview: number;
            notApplicable: number;
            totalMetrics: number;
            passRate: number;
            ux: { passed: number; total: number };
            ui: { passed: number; total: number };
          };
          failedItems: Array<{
            id: string;
            priority: 'P0' | 'P1' | 'P2' | 'P3';
            affectedCount: number;
            measuredSummary: string;
            samples: string[];
          }>;
          needsReviewItems: Array<{
            id: string;
            priority: 'P0' | 'P1' | 'P2' | 'P3';
            affectedCount: number;
            measuredSummary: string;
            samples: string[];
          }>;
        }
      >;
    };
    workloadA_BlackBoxAuditOnly: {
      warmSummary: {
        totalWallMs: { median: number };
        timeToFirstResultMs: { median: number };
        peakServerRssMb: { median: number };
        peakTreeRssMb: { median: number };
        peakChildCount: { median: number };
      };
    };
    workloadB_InternalInstrumentation: {
      architecturePredictionsVsMeasured: {
        measuredPer5PageBatchWarmMedian: {
          browserLaunches: { median: number };
          contextsCreated: { median: number };
          pageNavigations: { median: number };
          screenshots: { median: number };
          tailwindCdnRequests: { median: number };
        };
      };
    };
  }>('docs/research/semester1-performance-baseline.json');

  const projectId = createDeterministicId('prj', 'ecommerce-bench-v1');
  const revisionId = createDeterministicId('rev', freezeManifest.bundleSha256);
  const ownership = {
    projectId,
    revisionId,
    ownerScope: 'workspace' as const,
    workspaceKey: 'loom-and-clay-ecommerce-bench',
  };
  const now = '2026-12-17T01:40:00.000Z';

  function buildPageId(filename: string) {
    return createDeterministicId('page', `${projectId}:${filename}`);
  }

  function buildRepresentativeWorkspace() {
    const homePageId = buildPageId('index.html');
    const productsPageId = buildPageId('products.html');
    const pdpPageId = buildPageId('product-detail.html');
    const cartPageId = buildPageId('cart.html');
    const checkoutPageId = buildPageId('checkout.html');

    const footerClusterId = createDeterministicId('comp', `${projectId}:footer`);
    const navClusterId = createDeterministicId('comp', `${projectId}:header_nav`);
    const primaryCtaRuleId = createDeterministicId('irule', `${projectId}:primary-cta-token`);
    const navContractEvidenceId = createDeterministicId('evd', `${revisionId}:nav-contract`);
    const footerEvidenceId = createDeterministicId('evd', `${revisionId}:footer-contrast`);
    const ctaDriftEvidenceId = createDeterministicId('evd', `${revisionId}:plp-cta-drift`);
    const checkoutJourneyId = createDeterministicId('jrn', `${projectId}:journey-checkout-v1`);
    const telemetryId = createDeterministicId('tel', `${revisionId}:s1-baseline-warm`);
    const jobId = createDeterministicId('job', `${revisionId}:full-audit-1`);
    const cartPopulatedStateId = createDeterministicId('state', `${pdpPageId}:cart-populated`);

    const footerFingerprint = crypto.createHash('sha256').update('footer.lc-footer').digest('hex');
    const navFingerprint = crypto.createHash('sha256').update('header.lc-header>nav.lc-nav').digest('hex');

    const cacheKey = computeCacheKeyHash({
      projectId,
      revisionId,
      contentHash: freezeManifest.pages[0].sha256,
      dependencyHashes: { [footerClusterId]: footerFingerprint },
      routeOrPageId: homePageId,
      viewportKey: '1280x800+320x640',
      browserEnvironment: 'chromium-153.0.8010.12',
      intentProfileVersion: 1,
      metricImplementationVersion: 'v1.0-semester1',
    });

    return {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      projectId,
      projectName: 'Loom & Clay (ecommerce-bench v1.0.0)',
      revision: {
        schemaVersion: PROJECT_SCHEMA_VERSION,
        projectId,
        revisionId,
        kind: 'baseline' as const,
        sourceMode: 'hybrid' as const,
        status: 'locked' as const,
        label: 'Frozen Baseline v1.0.0',
        createdAt: now,
        createdBy: 'research-benchmark',
        lockedAt: now,
        frozenFixtureRef: {
          fixtureId: freezeManifest.fixtureId,
          version: freezeManifest.version,
          bundleSha256: freezeManifest.bundleSha256,
          groundTruthSha256: freezeManifest.groundTruthSha256,
        },
        contentManifest: freezeManifest.pages.map((p) => ({
          pageId: buildPageId(p.filename),
          filename: p.filename,
          routePath: `/${p.filename}`,
          contentHash: p.sha256,
          byteLength: p.bytes,
        })),
        bundleSha256: freezeManifest.bundleSha256,
      },
      graph: {
        schemaVersion: PROJECT_SCHEMA_VERSION,
        ownership,
        graphVersion: 1,
        createdAt: now,
        updatedAt: now,
        entryPageId: homePageId,
        pages: freezeManifest.pages.map((p) => {
          const rawCounts = baselineReport.preservedRawAuditResults.pages[p.filename].counts;
          return {
            pageId: buildPageId(p.filename),
            routePath: `/${p.filename}`,
            canonicalFilename: p.filename,
            title: p.title,
            contentHash: p.sha256,
            sourceMode: 'static_bundle' as const,
            viewportsAudited: [
              { width: 1280, height: 800 },
              { width: 320, height: 640 },
            ],
            sharedComponentIds: [navClusterId, footerClusterId],
            legacyAuditRefs: {
              auditRunIds: [],
              checklistPageHint: p.filename,
            },
            coverage: {
              applicable: rawCounts.totalMetrics,
              passed: rawCounts.passed,
              failed: rawCounts.failed,
              needsReview: rawCounts.needsReview,
              notEvaluated: rawCounts.notApplicable,
              notApplicable: rawCounts.notApplicable,
            },
          };
        }),
        states: [
          {
            stateId: cartPopulatedStateId,
            parentPageId: pdpPageId,
            stateKind: 'cart_populated' as const,
            label: 'Added Kiln-Glazed Stoneware Mug to cart',
            triggerSelector: '#pdp-add-to-cart',
            preconditions: ['localStorage reset to empty'],
            provenance: {
              sourceKind: 'observed' as const,
              method: 'playwright_journey' as const,
              confidence: 1,
              producerVersion: 'ecommerce-bench-1.0.0',
              recordedAt: now,
            },
          },
        ],
        edges: [
          {
            edgeId: createDeterministicId('edge', `${homePageId}->${productsPageId}`),
            fromNodeId: homePageId,
            toNodeId: productsPageId,
            targetKind: 'internal_page' as const,
            actionLabel: 'Browse Collection',
            sourceSelector: '#home-primary-cta',
            hrefOrAction: 'products.html',
            prerequisites: [],
            discoveryStatus: 'statically_discovered' as const,
            verificationStatus: 'verified_reachable' as const,
            provenance: {
              sourceKind: 'observed' as const,
              method: 'static_html_parse' as const,
              confidence: 1,
              producerVersion: '1.0.0',
              recordedAt: now,
            },
          },
          {
            edgeId: createDeterministicId('edge', `${homePageId}->dead`),
            fromNodeId: homePageId,
            toNodeId: 'missing_kiln_notes',
            targetKind: 'missing_target' as const,
            actionLabel: 'read seasonal kiln notes',
            sourceSelector: '#home-lookbook-dead-link',
            hrefOrAction: '#',
            prerequisites: [],
            discoveryStatus: 'statically_discovered' as const,
            verificationStatus: 'confirmed_dead_end' as const,
            provenance: {
              sourceKind: 'observed' as const,
              method: 'static_html_parse' as const,
              confidence: 1,
              producerVersion: '1.0.0',
              recordedAt: now,
            },
          },
        ],
        dependencies: [
          {
            dependencyId: 'dep_footer_shared',
            fromEntityId: footerClusterId,
            toEntityId: homePageId,
            dependencyType: 'shared_component' as const,
            impactScope: 'project_wide' as const,
          },
        ],
      },
      intentProfile: {
        schemaVersion: PROJECT_SCHEMA_VERSION,
        ownership,
        intentProfileId: createDeterministicId('intent', projectId),
        intentVersion: 1,
        approvalStatus: 'approved' as const,
        constraintsOptimization: true,
        approvedBy: 'Lead UX Reviewer',
        approvedAt: now,
        updatedAt: now,
        globalIntent: {
          visualLanguage: 'Warm tactile ceramic studio storefront',
          brandKeywords: ['Handcrafted', 'Warm Alabaster', 'Terracotta'],
          targetAudience: 'Desktop and mobile shoppers browsing small-batch ceramics',
          businessGoals: ['Consistent catalog-to-checkout purchase flow'],
          devicePriorities: ['1280x800 desktop', '320x640 mobile'],
          tokens: [
            {
              ruleId: primaryCtaRuleId,
              category: 'color' as const,
              name: 'Primary CTA Fill',
              value: '#9E3F1C',
              isDeliberateIntent: true,
              provenance: {
                sourceKind: 'designer_approved' as const,
                method: 'designer_input' as const,
                confidence: 1,
                producerVersion: '1.0.0',
                recordedAt: now,
                reviewer: 'Lead UX Reviewer',
              },
              evidenceIds: [ctaDriftEvidenceId],
            },
          ],
          sharedNavigationContract: {
            expectedLabels: ['Home', 'Shop', 'Featured Mug', 'Cart'],
            orderMatters: true,
            provenance: {
              sourceKind: 'designer_approved' as const,
              method: 'designer_input' as const,
              confidence: 1,
              producerVersion: '1.0.0',
              recordedAt: now,
              reviewer: 'Lead UX Reviewer',
            },
            evidenceIds: [navContractEvidenceId],
          },
        },
        pageIntents: [
          {
            pageId: checkoutPageId,
            pageGoal: 'Confirm shipping details and place simulated studio reservation.',
            allowedDeviations: ['Focused summary sidebar without catalog promo distractions'],
            provenance: {
              sourceKind: 'designer_approved' as const,
              method: 'designer_input' as const,
              confidence: 1,
              producerVersion: '1.0.0',
              recordedAt: now,
              reviewer: 'Lead UX Reviewer',
            },
            evidenceIds: [],
          },
        ],
        exceptions: [
          {
            exceptionId: createDeterministicId('exc', `${projectId}:checkout-summary`),
            ruleId: primaryCtaRuleId,
            scopePageIds: [checkoutPageId],
            selector: '#checkout-submit-btn',
            rationale: 'Full-width CTA permitted on single checkout confirmation form.',
            approvedBy: 'Lead UX Reviewer',
            approvedAt: now,
          },
        ],
      },
      sharedComponents: [
        {
          schemaVersion: PROJECT_SCHEMA_VERSION,
          ownership,
          clusterId: footerClusterId,
          componentRole: 'footer' as const,
          label: 'Shared Studio Footer',
          structuralFingerprint: footerFingerprint,
          semanticSignature: 'footer.lc-footer > .lc-shell',
          canonicalTemplatePageId: homePageId,
          instances: freezeManifest.pages.map((p) => ({
            pageId: buildPageId(p.filename),
            selector: 'footer.lc-footer',
            domHash: footerFingerprint,
            styleSignature: { backgroundColor: '#FAF8F5', legalColor: '#B4ADA3' },
            matchesCanonical: true,
            driftNotes: [],
          })),
          provenance: {
            sourceKind: 'observed' as const,
            method: 'static_html_parse' as const,
            confidence: 1,
            producerVersion: '1.0.0',
            recordedAt: now,
          },
        },
        {
          schemaVersion: PROJECT_SCHEMA_VERSION,
          ownership,
          clusterId: navClusterId,
          componentRole: 'header_nav' as const,
          label: 'Shared Primary Header Nav',
          structuralFingerprint: navFingerprint,
          semanticSignature: 'header.lc-header nav.lc-nav',
          canonicalTemplatePageId: homePageId,
          instances: freezeManifest.pages.map((p) => ({
            pageId: buildPageId(p.filename),
            selector: 'header.lc-header nav.lc-nav',
            domHash: navFingerprint,
            styleSignature: { order: p.id === 'checkout' ? 'drifted' : 'canonical' },
            matchesCanonical: p.id !== 'checkout',
            driftNotes:
              p.id === 'checkout'
                ? ['Nav reorders Shop->Catalog first and appends Checkout']
                : [],
          })),
          provenance: {
            sourceKind: 'observed' as const,
            method: 'static_html_parse' as const,
            confidence: 1,
            producerVersion: '1.0.0',
            recordedAt: now,
          },
        },
      ],
      evidence: [
        {
          schemaVersion: PROJECT_SCHEMA_VERSION,
          ownership,
          evidenceId: footerEvidenceId,
          evidenceKind: 'wcag_rule' as const,
          pageId: homePageId,
          viewport: { width: 1280, height: 800 },
          selector: '#footer-legal-note',
          metricId: 'text-contrast',
          metricVersion: 'v1.0-semester1',
          status: 'failed' as const,
          applicability: 'applicable' as const,
          observed: { contrastRatio: 2.09, color: '#B4ADA3', backgroundColor: '#FAF8F5' },
          expected: { minRatio: 4.5 },
          measuredSummary: 'Low text contrast (2.09:1 < 4.5:1) in shared footer across all 5 pages.',
          artifactRefs: [],
          sandboxAnnotations: [],
          provenance: {
            sourceKind: 'observed' as const,
            method: 'deterministic_dom' as const,
            confidence: 1,
            producerVersion: 'v1.0-semester1',
            recordedAt: now,
          },
          cacheKey: {
            projectId,
            revisionId,
            contentHash: freezeManifest.pages[0].sha256,
            dependencyHashes: { [footerClusterId]: footerFingerprint },
            routeOrPageId: homePageId,
            viewportKey: '1280x800+320x640',
            browserEnvironment: 'chromium-153.0.8010.12',
            intentProfileVersion: 1,
            metricImplementationVersion: 'v1.0-semester1',
            cacheStatus: 'miss' as const,
            computedAt: now,
            cacheKey,
          },
        },
        {
          schemaVersion: PROJECT_SCHEMA_VERSION,
          ownership,
          evidenceId: ctaDriftEvidenceId,
          evidenceKind: 'style_token_diff' as const,
          pageId: productsPageId,
          viewport: { width: 1280, height: 800 },
          selector: '.plp-card-cta',
          metricId: 'cross-page-color-token',
          metricVersion: '2.0.0-draft',
          status: 'failed' as const,
          applicability: 'applicable' as const,
          observed: { backgroundColor: '#1D4ED8', borderRadius: '9999px' },
          expected: { backgroundColor: '#9E3F1C', borderRadius: '6px' },
          measuredSummary: 'Product listing primary CTA drifted to cobalt pill.',
          artifactRefs: [],
          sandboxAnnotations: [],
          provenance: {
            sourceKind: 'observed' as const,
            method: 'deterministic_dom' as const,
            confidence: 1,
            producerVersion: '2.0.0-schema-seed',
            recordedAt: now,
          },
        },
        {
          schemaVersion: PROJECT_SCHEMA_VERSION,
          ownership,
          evidenceId: navContractEvidenceId,
          evidenceKind: 'style_token_diff' as const,
          pageId: checkoutPageId,
          viewport: { width: 1280, height: 800 },
          selector: 'header.lc-header nav.lc-nav',
          metricId: 'cross-page-nav-consistency',
          metricVersion: '2.0.0-draft',
          status: 'failed' as const,
          applicability: 'applicable' as const,
          observed: { labels: ['Catalog', 'Home', 'Featured Mug', 'Cart', 'Checkout'] },
          expected: { labels: ['Home', 'Shop', 'Featured Mug', 'Cart'] },
          measuredSummary: 'Checkout header reordered and renamed Shop -> Catalog.',
          artifactRefs: [],
          sandboxAnnotations: [],
          provenance: {
            sourceKind: 'observed' as const,
            method: 'static_html_parse' as const,
            confidence: 1,
            producerVersion: '2.0.0-schema-seed',
            recordedAt: now,
          },
        },
      ],
      findings: [
        {
          schemaVersion: PROJECT_SCHEMA_VERSION,
          ownership,
          findingId: createDeterministicId('fnd', `${revisionId}:shared-footer-contrast`),
          findingScope: 'shared_component' as const,
          category: 'color',
          metricIds: ['text-contrast'],
          title: 'Shared footer legal notice fails WCAG text contrast across all 5 pages',
          description: 'Consolidated shared-component defect on #footer-legal-note.',
          status: 'failed' as const,
          applicability: 'applicable' as const,
          priority: 'P0' as const,
          priorityRationale: 'Repeated on every page inside shared footer.',
          affectedPageIds: [homePageId, productsPageId, pdpPageId, cartPageId, checkoutPageId],
          affectedStateIds: [],
          affectedJourneyIds: [checkoutJourneyId],
          componentClusterId: footerClusterId,
          evidenceIds: [footerEvidenceId],
          proposedFix: {
            summary: 'Darken #footer-legal-note from #B4ADA3 to #525B6C once in shared footer styles.',
            targetScope: 'shared_template' as const,
            recommendedCssOrPatch: '.lc-footer-legal { color: #525B6C; }',
            verificationStatus: 'unverified' as const,
          },
          provenance: {
            sourceKind: 'observed' as const,
            method: 'deterministic_dom' as const,
            confidence: 1,
            producerVersion: 'v1.0-semester1',
            recordedAt: now,
          },
          dependencyEntityIds: [footerClusterId, homePageId, productsPageId, pdpPageId, cartPageId, checkoutPageId],
        },
      ],
      journeyManifests: [
        {
          schemaVersion: PROJECT_SCHEMA_VERSION,
          ownership,
          journeyId: checkoutJourneyId,
          manifestVersion: '1.0.0',
          name: 'Product Detail to Simulated Checkout',
          goal: 'Add Kiln-Glazed Stoneware Mug and reach Simulated Checkout.',
          startPageId: pdpPageId,
          startUrl: '/fixtures/ecommerce-bench/product-detail.html?sku=lc-mug-01&reset=1&seed=empty',
          preconditions: ['Cart reset to empty before starting'],
          resetStrategy: 'query_param' as const,
          allowedActions: ['click', 'navigate'] as const,
          steps: [
            {
              stepNumber: 1,
              pageId: pdpPageId,
              actionType: 'click' as const,
              selector: '#pdp-add-to-cart',
              expectedTransition: 'Updates #nav-cart-count to 1 and reveals #pdp-proceed-cart.',
            },
            {
              stepNumber: 2,
              pageId: pdpPageId,
              actionType: 'click' as const,
              selector: '#pdp-proceed-cart',
              expectedTransition: 'Navigates to cart.html.',
            },
            {
              stepNumber: 3,
              pageId: cartPageId,
              actionType: 'click' as const,
              selector: '#cart-proceed-checkout',
              expectedTransition: 'Navigates to checkout.html.',
            },
          ],
          configurableThresholds: {
            maxIntentionalClicks: 3,
            note: 'Scenario target only; security/consent/accessibility take precedence.',
          },
          completionCriteria: {
            destinationPageId: checkoutPageId,
            requiredVisibleSelectors: ['#checkout-test-mode-notice', '#checkout-summary'],
            expectedAssertions: ['Kiln-Glazed Stoneware Mug visible in #checkout-summary'],
            nonPaymentGuarantee: true as const,
          },
          provenance: {
            sourceKind: 'designer_defined' as const,
            method: 'designer_input' as const,
            confidence: 1,
            producerVersion: '1.0.0',
            recordedAt: now,
          },
        },
      ],
      journeyEvaluations: [
        {
          schemaVersion: PROJECT_SCHEMA_VERSION,
          ownership,
          evaluationId: createDeterministicId('jeval', `${revisionId}:runnable`),
          journeyId: checkoutJourneyId,
          manifestVersion: '1.0.0',
          executionEnvironment: 'runnable_http' as const,
          evaluatedAt: now,
          overallStatus: 'passed' as const,
          taskCompleted: true,
          intentionalActionCounts: { clicks: 3, formEntries: 0, navigations: 2, total: 3 },
          pathEfficiencyRatio: 1,
          scriptedDurationMs: 415,
          isScriptedAutomationTiming: true as const,
          interactionMetrics: [
            {
              metricId: 'task-completion',
              status: 'passed' as const,
              applicability: 'applicable' as const,
              measured: { completed: true, clicks: 3 },
              threshold: { maxIntentionalClicks: 3 },
            },
          ],
          stepTraces: [
            {
              stepNumber: 1,
              pageId: pdpPageId,
              selector: '#pdp-add-to-cart',
              status: 'passed' as const,
              durationMs: 120,
            },
          ],
          blockers: [],
          evidenceIds: [],
          provenance: {
            sourceKind: 'observed' as const,
            method: 'playwright_journey' as const,
            confidence: 1,
            producerVersion: '1.0.0',
            recordedAt: now,
          },
        },
        {
          schemaVersion: PROJECT_SCHEMA_VERSION,
          ownership,
          evaluationId: createDeterministicId('jeval', `${revisionId}:snippet-unevaluated`),
          journeyId: checkoutJourneyId,
          manifestVersion: '1.0.0',
          executionEnvironment: 'static_snippet' as const,
          evaluatedAt: now,
          overallStatus: 'not_evaluated' as const,
          notEvaluatedReason:
            'Semester 1 /api/sandbox/render serves CSP sandbox allow-scripts and connect-src none; multi-page navigation and localStorage cannot execute.',
          taskCompleted: null,
          intentionalActionCounts: { clicks: 0, formEntries: 0, navigations: 0, total: 0 },
          pathEfficiencyRatio: null,
          scriptedDurationMs: null,
          isScriptedAutomationTiming: true as const,
          interactionMetrics: [
            {
              metricId: 'task-completion',
              status: 'not_evaluated' as const,
              applicability: 'unknown' as const,
              measured: {},
              notEvaluatedReason: 'Sandbox CSP blocks cross-page journey execution.',
            },
          ],
          stepTraces: [],
          blockers: [],
          evidenceIds: [],
          provenance: {
            sourceKind: 'observed' as const,
            method: 'playwright_journey' as const,
            confidence: 1,
            producerVersion: 'v1.0-semester1',
            recordedAt: now,
          },
        },
      ],
      jobs: [
        {
          schemaVersion: PROJECT_SCHEMA_VERSION,
          ownership,
          jobId,
          mode: 'full_project_audit' as const,
          scope: {
            targetType: 'project' as const,
            pageIds: [homePageId, productsPageId, pdpPageId, cartPageId, checkoutPageId],
            journeyIds: [checkoutJourneyId],
          },
          status: 'completed' as const,
          lockedRevisionId: revisionId,
          lockedIntentVersion: 1,
          idempotencyKey: `full_audit_${revisionId}_v1`,
          createdAt: now,
          startedAt: now,
          completedAt: now,
          tasks: [
            {
              taskId: 'task_build_graph',
              kind: 'build_graph' as const,
              targetId: projectId,
              dependsOnTaskIds: [],
              status: 'completed' as const,
              attemptCount: 1,
              maxAttempts: 2,
              cacheHit: false,
            },
            {
              taskId: 'task_cross_page_diff',
              kind: 'cross_page_diff' as const,
              targetId: projectId,
              dependsOnTaskIds: ['task_build_graph'],
              status: 'completed' as const,
              attemptCount: 1,
              maxAttempts: 2,
              cacheHit: false,
            },
          ],
          coverage: { totalTasks: 2, completedTasks: 2, failedTasks: 0, skippedTasks: 0 },
          telemetryId,
        },
      ],
      telemetry: [
        {
          schemaVersion: PROJECT_SCHEMA_VERSION,
          ownership,
          telemetryId,
          jobId,
          workloadKind: 's1_baseline_audit_only_5pages',
          condition: 'warm' as const,
          recordedAt: now,
          timing: {
            queueWaitMs: 0,
            captureAndAuditMs: baselineReport.workloadA_BlackBoxAuditOnly.warmSummary.totalWallMs.median,
            aiInferenceMs: 0,
            verificationMs: 0,
            totalWallMs: baselineReport.workloadA_BlackBoxAuditOnly.warmSummary.totalWallMs.median,
            timeToFirstResultMs:
              baselineReport.workloadA_BlackBoxAuditOnly.warmSummary.timeToFirstResultMs.median,
          },
          browser: {
            browserLaunches:
              baselineReport.workloadB_InternalInstrumentation.architecturePredictionsVsMeasured
                .measuredPer5PageBatchWarmMedian.browserLaunches.median,
            contextsCreated:
              baselineReport.workloadB_InternalInstrumentation.architecturePredictionsVsMeasured
                .measuredPer5PageBatchWarmMedian.contextsCreated.median,
            pageNavigations:
              baselineReport.workloadB_InternalInstrumentation.architecturePredictionsVsMeasured
                .measuredPer5PageBatchWarmMedian.pageNavigations.median,
            screenshotsCaptured:
              baselineReport.workloadB_InternalInstrumentation.architecturePredictionsVsMeasured
                .measuredPer5PageBatchWarmMedian.screenshots.median,
            externalCdnRequests:
              baselineReport.workloadB_InternalInstrumentation.architecturePredictionsVsMeasured
                .measuredPer5PageBatchWarmMedian.tailwindCdnRequests.median,
          },
          ai: {
            requestCount: 0,
            retryCount: 0,
            fallbackCount: 0,
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
            costUsd: 0,
          },
          cache: { hits: 0, misses: 5, invalidations: 0 },
          memory: {
            peakServerRssMb:
              baselineReport.workloadA_BlackBoxAuditOnly.warmSummary.peakServerRssMb.median,
            peakTreeRssMb:
              baselineReport.workloadA_BlackBoxAuditOnly.warmSummary.peakTreeRssMb.median,
            peakChildProcessCount:
              baselineReport.workloadA_BlackBoxAuditOnly.warmSummary.peakChildCount.median,
          },
          environmentSnapshot: {
            os: 'macOS 27.2.1',
            cpu: 'Apple M1',
            ramGb: 8,
            nodeVersion: 'v22.19.0',
            chromiumVersion: '153.0.8010.12',
          },
        },
      ],
    };
  }

  it('validates a complete ecommerce-bench v1.0.0 ProjectWorkspaceDocument with all 10 schemas', () => {
    const doc = buildRepresentativeWorkspace();
    const parsed = ProjectWorkspaceDocumentSchema.safeParse(doc);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.graph.pages).toHaveLength(5);
      expect(parsed.data.journeyEvaluations.map((j) => j.overallStatus)).toEqual([
        'passed',
        'not_evaluated',
      ]);
    }
  });

  it('rejects unapproved DesignIntentProfile when constraintsOptimization=true and enforces core invariants', () => {
    const doc = buildRepresentativeWorkspace();

    // 1. Unapproved intent cannot constrain optimization
    const badIntent = DesignIntentProfileSchema.safeParse({
      ...doc.intentProfile,
      approvalStatus: 'draft',
      constraintsOptimization: true,
    });
    expect(badIntent.success).toBe(false);

    // 2. not_evaluated journey requires notEvaluatedReason and taskCompleted=null
    const badJourneyEval = UserJourneyEvaluationSchema.safeParse({
      ...doc.journeyEvaluations[1],
      notEvaluatedReason: undefined,
      taskCompleted: false,
    });
    expect(badJourneyEval.success).toBe(false);

    // 3. Payment guarantee cannot be bypassed
    const badManifest = UserJourneyManifestSchema.safeParse({
      ...doc.journeyManifests[0],
      completionCriteria: {
        ...doc.journeyManifests[0].completionCriteria,
        nonPaymentGuarantee: false,
      },
    });
    expect(badManifest.success).toBe(false);

    // 4. Graph rejects dangling entryPageId
    const badGraph = ProjectGraphSchema.safeParse({
      ...doc.graph,
      entryPageId: 'page_nonexistent123',
    });
    expect(badGraph.success).toBe(false);

    // 5. EvidenceRecord rejects not_evaluated without reason when applicable
    const badEvidence = EvidenceRecordSchema.safeParse({
      ...doc.evidence[0],
      status: 'not_evaluated',
      applicability: 'applicable',
      notEvaluatedReason: undefined,
    });
    expect(badEvidence.success).toBe(false);

    // 6. Workspace rejects mismatched child projectId
    const badWorkspace = ProjectWorkspaceDocumentSchema.safeParse({
      ...doc,
      findings: [
        {
          ...doc.findings[0],
          ownership: { ...ownership, projectId: 'prj_otherproject1' },
        },
      ],
    });
    expect(badWorkspace.success).toBe(false);
  });

  it('adapts all 36 existing metrics, Track A BatchAuditReport, and Track B AuditRun cleanly', () => {
    // 1. 36-metric catalog adapter
    const metricsMeta = adaptChecklistMetricDefinitions();
    expect(metricsMeta).toHaveLength(CHECKLIST_METRICS.length);
    expect(metricsMeta).toHaveLength(36);
    expect(metricsMeta.find((m) => m.metricId === 'text-contrast')?.validationStatus).toBe(
      'wcag_standard'
    );
    expect(metricsMeta.find((m) => m.metricId === 'touch-target-spacing')?.validationStatus).toBe(
      'project_advisory'
    );

    // 2. Track A BatchAuditReport + ChecklistSummary adapter (covering all 4 statuses)
    const sampleSummary: ChecklistSummary = {
      totalPassed: 1,
      totalFailed: 1,
      totalNeedsReview: 1,
      totalNotApplicable: 1,
      totalMetrics: 3,
      passRate: 33,
      ux: { passed: 1, total: 2 },
      ui: { passed: 0, total: 1 },
      pillars: [],
      items: [
        {
          id: 'interactive-label',
          group: 'ux',
          pillar: 'accessibility',
          title: 'Interactive Labels',
          criterion: 'WCAG 2.2 SC 4.1.2',
          priority: 'P0',
          status: 'pass',
          viewport: '1280px',
          measuredSummary: 'All controls labeled',
          affectedCount: 0,
          samples: [],
          recommendation: 'Keep accessible names.',
        },
        {
          id: 'text-contrast',
          group: 'ui',
          pillar: 'color',
          title: 'Text Contrast',
          criterion: 'WCAG 2.2 SC 1.4.3',
          priority: 'P0',
          status: 'fail',
          viewport: '1280px + 320px',
          measuredSummary: 'Low contrast on #footer-legal-note',
          affectedCount: 1,
          samples: ['#footer-legal-note'],
          rawSelectors: ['#footer-legal-note'],
          recommendation: 'Increase foreground contrast.',
        },
        {
          id: 'heading-hierarchy',
          group: 'ux',
          pillar: 'structure',
          title: 'Heading Hierarchy',
          criterion: 'Project Advisory',
          priority: 'P2',
          status: 'needsReview',
          viewport: '1280px',
          measuredSummary: 'Skipped h1 -> h4',
          affectedCount: 1,
          samples: ['#plp-grid-heading'],
          recommendation: 'Review heading order.',
        },
        {
          id: 'modal-dismiss-affordance',
          group: 'ux',
          pillar: 'accessibility',
          title: 'Modal Dismiss Control',
          criterion: 'Nielsen H3: User Control',
          priority: 'P1',
          status: 'notApplicable',
          viewport: '1280px',
          measuredSummary: 'N/A (0 modals)',
          affectedCount: 0,
          samples: [],
          recommendation: 'Provide close button when modal exists.',
        },
      ],
      priorityList: [],
    };
    sampleSummary.priorityList = [sampleSummary.items[1], sampleSummary.items[2]];

    const checklistEvidence = adaptChecklistSummaryToEvidence({
      ownership,
      pageId: buildPageId('index.html'),
      summary: sampleSummary,
      recordedAt: now,
    });
    expect(checklistEvidence.map((e) => e.status)).toEqual([
      'passed',
      'failed',
      'needs_review',
      'not_evaluated',
    ]);
    expect(checklistEvidence[3].applicability).toBe('not_applicable');

    const batchReport: BatchAuditReport = {
      projectName: 'ecommerce-bench',
      auditedAt: now,
      totalPages: 1,
      completedPages: 1,
      aggregate: {
        avgPassRate: 33,
        minPassRate: 33,
        worstPage: 'index.html',
        totalPassed: 1,
        totalFailed: 1,
        totalNeedsReview: 1,
      },
      pages: [
        {
          page: 'index.html',
          result: { bestIteration: 0, stopReason: 'audit_only', iterations: [] },
          summary: sampleSummary,
          feedback: { summary: { totalFailing: 2 }, issues: [] },
          durationMs: 1331,
        },
      ],
      feedback: { summary: { totalFailing: 2 }, issues: [] },
    };

    const seed = adaptBatchAuditReportToProjectSeed({
      projectId,
      revisionId,
      report: batchReport,
      pageContentHashes: { 'index.html': freezeManifest.pages[0].sha256 },
    });
    expect(seed.graph.pages).toHaveLength(1);
    expect(seed.findings).toHaveLength(2);
    expect(seed.findings.map((f) => f.status)).toEqual(['failed', 'needs_review']);

    // 3. Track B AuditRun adapter preserving designer dispositions and skipped pilot metrics
    const legacyRun: AuditRun = {
      id: 'run-legacy-1',
      targetUrl: 'http://localhost:3123/fixtures/ecommerce-bench/index.html',
      timestamp: now,
      viewports: [{ width: 1280, height: 800 }],
      rawIssues: [],
      groupedIssues: [
        {
          fingerprint: 'fp_footer_contrast',
          rawOccurrencesCount: 1,
          status: 'candidateFail',
          initialPriority: 'P0',
          currentPriority: 'P0',
          reviewDisposition: 'confirmed_issue',
          reviewReason: 'Confirmed legibility deficit in footer.',
          reviewer: 'Lead UX Reviewer',
          reviewedAt: now,
          decisionHistory: [],
          representative: {
            id: 'issue_1',
            ruleId: 'text-contrast',
            wcagCriterion: 'WCAG 2.2 SC 1.4.3',
            status: 'candidateFail',
            title: 'Low text contrast',
            description: 'Contrast ratio 2.09:1 is below 4.5:1.',
            url: 'http://localhost:3123/fixtures/ecommerce-bench/index.html',
            viewport: { width: 1280, height: 800 },
            selector: '#footer-legal-note',
            element: 'p',
            measured: { contrastRatio: 2.09 },
            expected: { minRatio: 4.5 },
            initialPriority: 'P0',
            priorityRationale: 'SC 1.4.3 fail',
          },
          occurrences: [
            {
              id: 'issue_1',
              ruleId: 'text-contrast',
              wcagCriterion: 'WCAG 2.2 SC 1.4.3',
              status: 'candidateFail',
              title: 'Low text contrast',
              description: 'Contrast ratio 2.09:1 is below 4.5:1.',
              url: 'http://localhost:3123/fixtures/ecommerce-bench/index.html',
              viewport: { width: 1280, height: 800 },
              selector: '#footer-legal-note',
              element: 'p',
              measured: { contrastRatio: 2.09 },
              expected: { minRatio: 4.5 },
              initialPriority: 'P0',
              priorityRationale: 'SC 1.4.3 fail',
            },
          ],
        },
      ],
      metricResults: [
        {
          metricId: 'heading-hierarchy',
          metricVersion: '1.0.0',
          unit: 'heading level',
          executionStatus: 'skipped',
          applicability: 'unknown',
          basis: 'project-advisory',
          url: 'http://localhost:3123/fixtures/ecommerce-bench/index.html',
          viewport: { width: 1280, height: 800 },
          scopeSelector: null,
          outcome: null,
          reason: 'Parent context omitted',
          measurements: [],
          limitations: [],
        },
      ],
      summary: {
        totalRawFindings: 1,
        totalGroupedIssues: 1,
        passCount: 0,
        candidateFailCount: 1,
        needsReviewCount: 0,
      },
    };

    const adaptedLegacy = adaptLegacyAuditRunToProjectRecords({
      ownership,
      pageId: buildPageId('index.html'),
      run: legacyRun,
    });
    expect(adaptedLegacy.findings).toHaveLength(1);
    expect(adaptedLegacy.findings[0].designerReview?.disposition).toBe('confirmed_issue');
    expect(adaptedLegacy.evidence.map((e) => e.status)).toEqual(['failed', 'not_evaluated']);
  });

  it('produces deterministic cache keys that invalidate cleanly on dependency, intent, or content changes', () => {
    const baseInput = {
      projectId,
      revisionId,
      contentHash: freezeManifest.pages[0].sha256,
      dependencyHashes: { comp_a: 'a'.repeat(64), comp_b: 'b'.repeat(64) },
      routeOrPageId: buildPageId('index.html'),
      viewportKey: '1280x800+320x640',
      browserEnvironment: 'chromium-153.0.8010.12',
      intentProfileVersion: 1,
      metricImplementationVersion: 'v1.0-semester1',
    };

    const k1 = computeCacheKeyHash(baseInput);
    // Key ordering in dependencyHashes must not affect determinism
    const k2 = computeCacheKeyHash({
      ...baseInput,
      dependencyHashes: { comp_b: 'b'.repeat(64), comp_a: 'a'.repeat(64) },
    });
    expect(k1).toBe(k2);

    // Mutations must invalidate the cache key
    expect(computeCacheKeyHash({ ...baseInput, intentProfileVersion: 2 })).not.toBe(k1);
    expect(computeCacheKeyHash({ ...baseInput, viewportKey: '320x640' })).not.toBe(k1);
    expect(
      computeCacheKeyHash({
        ...baseInput,
        dependencyHashes: { comp_a: 'c'.repeat(64), comp_b: 'b'.repeat(64) },
      })
    ).not.toBe(k1);
  });
});
