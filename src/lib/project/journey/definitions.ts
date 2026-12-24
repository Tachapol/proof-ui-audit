import type { ProjectSnapshot } from '../backend/store';
import { fixtureRoute } from '../intent/fixtures';
import {
  CHECKOUT_JOURNEY_ID,
  DEFAULT_CHECKOUT_CLICK_BUDGET,
  DEFERRED_JOURNEY_METRICS,
  EMPTY_CART_STATE_ID,
  JOURNEY_CONTRACT_VERSION,
  prescribedJourneyViewports,
  type ApiJourneyManifestResponse,
  type BenchCartState,
  type JourneyActionType,
  type JourneySemanticRole,
} from './contract';

export interface ApprovedJourneyStepDefinition {
  stepNumber: number;
  stepId: string;
  filename: string;
  actionType: JourneyActionType;
  selector: string;
  expectedRole: JourneySemanticRole;
  expectedAccessibleName: string;
  actionLabel: string;
  expectsNavigation: boolean;
  expectedDestinationFilename: string;
  expectedTransition: string;
  postCheck: 'pdp_added_to_cart' | 'cart_loaded_with_item' | 'checkout_arrived_with_item';
}

export interface ApprovedJourneyDefinition {
  journeyId: string;
  benchmarkJourneyRef: string;
  manifestVersion: string;
  name: string;
  goal: string;
  startFilename: string;
  startQuery: string;
  initialStateId: typeof EMPTY_CART_STATE_ID;
  expectedInitialState: BenchCartState;
  expectedInitialProductTitle: string;
  defaultMaxIntentionalClicks: number;
  preconditions: string[];
  forbiddenSubmitSelectors: string[];
  steps: ApprovedJourneyStepDefinition[];
  goalCriteria: {
    destinationFilename: string;
    requiredVisibleSelectors: string[];
    summaryContainerSelector: string;
    expectedProductSku: string;
    expectedProductName: string;
    forbiddenConfirmationSelector: string;
    nonPaymentGuarantee: true;
  };
}

export const CHECKOUT_JOURNEY_DEFINITION: ApprovedJourneyDefinition = {
  journeyId: CHECKOUT_JOURNEY_ID,
  benchmarkJourneyRef: 'journey-checkout-v1',
  manifestVersion: '1.0.0',
  name: 'Product Detail to Simulated Checkout',
  goal: 'Add Kiln-Glazed Stoneware Mug from Product Detail and reach Simulated Checkout without submitting a reservation or payment.',
  startFilename: 'product-detail.html',
  startQuery: '?sku=lc-mug-01&reset=1&seed=empty',
  initialStateId: EMPTY_CART_STATE_ID,
  expectedInitialState: {
    version: '1.0.0',
    items: [],
    promoCode: '',
    shippingMethod: 'standard',
    lastOrderId: null,
  },
  expectedInitialProductTitle: 'Kiln-Glazed Stoneware Mug',
  defaultMaxIntentionalClicks: DEFAULT_CHECKOUT_CLICK_BUDGET,
  preconditions: [
    'Local cart state reset cleanly to empty via ?reset=1&seed=empty.',
    'Selected product lc-mug-01 (Kiln-Glazed Stoneware Mug, $34.00) is loaded on Product Detail.',
    'No payment gateway credentials or real transactions are permitted.',
  ],
  forbiddenSubmitSelectors: ['#checkout-submit-btn'],
  steps: [
    {
      stepNumber: 1,
      stepId: 'step-add-to-cart',
      filename: 'product-detail.html',
      actionType: 'click',
      selector: '#pdp-add-to-cart',
      expectedRole: 'button',
      expectedAccessibleName: 'Add to Cart',
      actionLabel: 'Add to Cart',
      expectsNavigation: false,
      expectedDestinationFilename: 'product-detail.html',
      expectedTransition:
        'Adds 1 Kiln-Glazed Stoneware Mug (Ochre Ash) to local state, updates #nav-cart-count to "1", and reveals #pdp-cart-feedback with #pdp-proceed-cart.',
      postCheck: 'pdp_added_to_cart',
    },
    {
      stepNumber: 2,
      stepId: 'step-proceed-to-cart',
      filename: 'product-detail.html',
      actionType: 'click',
      selector: '#pdp-proceed-cart',
      expectedRole: 'link',
      expectedAccessibleName: 'View Cart',
      actionLabel: 'Proceed to Cart',
      expectsNavigation: true,
      expectedDestinationFilename: 'cart.html',
      expectedTransition:
        'Navigates to cart.html with 1 × Kiln-Glazed Stoneware Mug rendered in #cart-items-container and #cart-proceed-checkout visible.',
      postCheck: 'cart_loaded_with_item',
    },
    {
      stepNumber: 3,
      stepId: 'step-proceed-to-checkout',
      filename: 'cart.html',
      actionType: 'click',
      selector: '#cart-proceed-checkout',
      expectedRole: 'link',
      expectedAccessibleName: 'Proceed to Checkout',
      actionLabel: 'Proceed to Checkout',
      expectsNavigation: true,
      expectedDestinationFilename: 'checkout.html',
      expectedTransition:
        'Navigates to checkout.html displaying Reservation Summary for Kiln-Glazed Stoneware Mug and #checkout-test-mode-notice without submitting reservation.',
      postCheck: 'checkout_arrived_with_item',
    },
  ],
  goalCriteria: {
    destinationFilename: 'checkout.html',
    requiredVisibleSelectors: [
      '#checkout-test-mode-notice',
      '#checkout-form',
      '#checkout-summary',
      '#checkout-submit-btn',
    ],
    summaryContainerSelector: '#checkout-line-items',
    expectedProductSku: 'lc-mug-01',
    expectedProductName: 'Kiln-Glazed Stoneware Mug',
    forbiddenConfirmationSelector: '#checkout-confirmation',
    nonPaymentGuarantee: true,
  },
};

export const APPROVED_JOURNEY_DEFINITIONS: Readonly<Record<string, ApprovedJourneyDefinition>> = {
  [CHECKOUT_JOURNEY_ID]: CHECKOUT_JOURNEY_DEFINITION,
};

export function getApprovedJourneyDefinition(journeyId: string): ApprovedJourneyDefinition | undefined {
  return APPROVED_JOURNEY_DEFINITIONS[journeyId];
}

export function resolvePageIdForFilename(snapshot: ProjectSnapshot, filename: string): string {
  const entry = snapshot.project.revision.contentManifest.find((item) => item.filename === filename);
  if (!entry) {
    throw new Error(`Revision ${snapshot.project.revision.revisionId} is missing page ${filename}.`);
  }
  return entry.pageId;
}

export function resolveJourneyManifestForRevision(
  snapshot: ProjectSnapshot,
  definition: ApprovedJourneyDefinition = CHECKOUT_JOURNEY_DEFINITION,
): ApiJourneyManifestResponse {
  const startPageId = resolvePageIdForFilename(snapshot, definition.startFilename);
  const destinationPageId = resolvePageIdForFilename(
    snapshot,
    definition.goalCriteria.destinationFilename,
  );
  return {
    contractVersion: JOURNEY_CONTRACT_VERSION,
    projectId: snapshot.project.projectId,
    revisionId: snapshot.project.revision.revisionId,
    journeyId: definition.journeyId,
    manifestVersion: definition.manifestVersion,
    name: definition.name,
    goal: definition.goal,
    startPageId,
    startFilename: definition.startFilename,
    startUrl: fixtureRoute + definition.startFilename + definition.startQuery,
    initialStateId: definition.initialStateId,
    defaultMaxIntentionalClicks: definition.defaultMaxIntentionalClicks,
    viewports: [...prescribedJourneyViewports],
    preconditions: [...definition.preconditions],
    steps: definition.steps.map((step) => ({
      stepNumber: step.stepNumber,
      stepId: step.stepId,
      pageId: resolvePageIdForFilename(snapshot, step.filename),
      filename: step.filename,
      actionType: step.actionType,
      selector: step.selector,
      expectedRole: step.expectedRole,
      expectedAccessibleName: step.expectedAccessibleName,
      actionLabel: step.actionLabel,
      expectedDestinationFilename: step.expectedDestinationFilename,
      expectsNavigation: step.expectsNavigation,
      expectedTransition: step.expectedTransition,
    })),
    goalCriteria: {
      destinationPageId,
      destinationFilename: definition.goalCriteria.destinationFilename,
      requiredVisibleSelectors: [...definition.goalCriteria.requiredVisibleSelectors],
      expectedProductSku: definition.goalCriteria.expectedProductSku,
      expectedProductName: definition.goalCriteria.expectedProductName,
      nonPaymentGuarantee: true,
    },
    deferredMetrics: [...DEFERRED_JOURNEY_METRICS],
  };
}
