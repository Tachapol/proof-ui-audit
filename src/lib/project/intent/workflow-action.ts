import { z } from 'zod';

export const WORKFLOW_MAPPING_VERSION = 'workflow-map/1.0.0' as const;

export const CanonicalWorkflowActionSchema = z.enum([
  'navigate_to_checkout',
  'submit_test_reservation',
  'browse_collection',
  'view_product_detail',
  'product_page_action',
]);
export type CanonicalWorkflowAction = z.infer<typeof CanonicalWorkflowActionSchema>;

export const NativeWorkflowActionSchema = z.enum(['navigate', 'submit', 'button_action']);
export type NativeWorkflowAction = z.infer<typeof NativeWorkflowActionSchema>;

export const BrowserRoleSchema = z.enum(['link', 'button']);
export type BrowserRole = z.infer<typeof BrowserRoleSchema>;

type WorkflowMappingEntry = {
  cohort: string;
  route: string;
  browserRole: BrowserRole;
  nativeAction: NativeWorkflowAction;
  workflowAction: CanonicalWorkflowAction;
};

const WORKFLOW_MAPPINGS: readonly WorkflowMappingEntry[] = [
  {
    cohort: 'checkout_progression',
    route: '/cart.html',
    browserRole: 'link',
    nativeAction: 'navigate',
    workflowAction: 'navigate_to_checkout',
  },
  {
    cohort: 'checkout_progression',
    route: '/checkout.html',
    browserRole: 'button',
    nativeAction: 'submit',
    workflowAction: 'submit_test_reservation',
  },
  {
    cohort: 'catalog_entry',
    route: '/index.html',
    browserRole: 'link',
    nativeAction: 'navigate',
    workflowAction: 'browse_collection',
  },
  {
    cohort: 'product_selection',
    route: '/products.html',
    browserRole: 'link',
    nativeAction: 'navigate',
    workflowAction: 'view_product_detail',
  },
  {
    cohort: 'product_actions',
    route: '/product-detail.html',
    browserRole: 'button',
    nativeAction: 'button_action',
    workflowAction: 'product_page_action',
  },
];

export function mapWorkflowAction(input: {
  route: string;
  cohort: string;
  browserRole: BrowserRole;
  nativeAction: NativeWorkflowAction;
}): CanonicalWorkflowAction | null {
  const match = WORKFLOW_MAPPINGS.find(
    (entry) =>
      entry.cohort === input.cohort &&
      entry.route === input.route &&
      entry.browserRole === input.browserRole &&
      entry.nativeAction === input.nativeAction,
  );
  return match ? match.workflowAction : null;
}

export function isValidCheckoutProgressionSlot(
  route: string,
  classification: {
    cohort: string;
    browserRole: BrowserRole;
    workflowAction: NativeWorkflowAction;
  } | null,
): boolean {
  if (!classification || classification.cohort !== 'checkout_progression') return false;
  const canonical = mapWorkflowAction({
    route,
    cohort: classification.cohort,
    browserRole: classification.browserRole,
    nativeAction: classification.workflowAction,
  });
  if (route === '/cart.html') {
    return (
      classification.browserRole === 'link' &&
      classification.workflowAction === 'navigate' &&
      canonical === 'navigate_to_checkout'
    );
  }
  if (route === '/checkout.html') {
    return (
      classification.browserRole === 'button' &&
      classification.workflowAction === 'submit' &&
      canonical === 'submit_test_reservation'
    );
  }
  return false;
}
